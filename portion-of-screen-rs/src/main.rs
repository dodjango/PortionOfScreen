#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::cell::Cell;
use std::mem;
use std::ptr;

use windows_sys::Win32::Foundation::*;
use windows_sys::Win32::Graphics::Gdi::*;
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::System::Registry::*;
use windows_sys::Win32::System::SystemServices::SS_CENTER;
use windows_sys::Win32::UI::Controls::BST_CHECKED;
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    EnableWindow, RegisterHotKey, SetFocus, UnregisterHotKey, MOD_CONTROL, MOD_SHIFT,
};
use windows_sys::Win32::UI::WindowsAndMessaging::*;

const IDT_REDRAW: usize = 101;
const IDC_OPTIONS: u32 = 1100;
const POS_MIN_WIDTH: i32 = 320;
const POS_MIN_HEIGHT: i32 = 200;

// Hotkey ID for Ctrl+Shift+P (pause toggle)
const HOTKEY_PAUSE: i32 = 1;
const VK_P: u32 = 0x50;

// Global state — same approach as the C++ original (single-threaded Win32 app)
thread_local! {
    static FOCUS_MODE: Cell<bool> = const { Cell::new(true) };
    static DEFAULT_POS: Cell<RECT> = const { Cell::new(RECT { left: 100, top: 100, right: 900, bottom: 700 }) };
    static MOVE_TO_DEFAULT: Cell<bool> = const { Cell::new(false) };
    static NEW_FOCUS_HWND: Cell<HWND> = const { Cell::new(ptr::null_mut()) };
    static FOCUS_TIME: Cell<u32> = const { Cell::new(0) };
    static DIALOG_OPEN: Cell<bool> = const { Cell::new(false) };

    // Pause state
    static PAUSED: Cell<bool> = const { Cell::new(false) };
    static PAUSE_BLUR: Cell<bool> = const { Cell::new(true) }; // true = blur, false = freeze
    static CACHED_DC: Cell<HDC> = const { Cell::new(ptr::null_mut()) };
    static CACHED_OLD_BMP: Cell<HGDIOBJ> = const { Cell::new(ptr::null_mut()) };
    static CACHED_WIDTH: Cell<i32> = const { Cell::new(0) };
    static CACHED_HEIGHT: Cell<i32> = const { Cell::new(0) };
}

/// Encode a &str as a null-terminated wide string (UTF-16).
fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn main() {
    unsafe {
        SetProcessDPIAware();

        let instance = GetModuleHandleW(ptr::null());

        register_class(instance);
        load_settings();

        if !init_instance(instance) {
            return;
        }

        let mut msg: MSG = mem::zeroed();
        while GetMessageW(&mut msg, ptr::null_mut(), 0, 0) > 0 {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    }
}

unsafe fn register_class(instance: HINSTANCE) {
    let class_name = wide("PORTIONOFSCREEN");

    let icon = LoadImageW(
        instance, 1 as *const u16, IMAGE_ICON, 0, 0, LR_DEFAULTSIZE,
    ) as HICON;

    let wc = WNDCLASSEXW {
        cbSize: mem::size_of::<WNDCLASSEXW>() as u32,
        style: CS_HREDRAW | CS_VREDRAW,
        lpfnWndProc: Some(wnd_proc),
        cbClsExtra: 0,
        cbWndExtra: 0,
        hInstance: instance,
        hIcon: icon,
        hCursor: LoadCursorW(0 as HINSTANCE, IDC_ARROW),
        hbrBackground: (COLOR_WINDOW + 1) as HBRUSH,
        lpszMenuName: ptr::null(),
        lpszClassName: class_name.as_ptr(),
        hIconSm: icon,
    };
    RegisterClassExW(&wc);
}

unsafe fn init_instance(instance: HINSTANCE) -> bool {
    let class_name = wide("PORTIONOFSCREEN");
    let title = wide("Portion of Screen");

    let pos = DEFAULT_POS.get();

    let hwnd = CreateWindowExW(
        WS_EX_LAYERED | WS_EX_TOPMOST | WS_EX_TRANSPARENT,
        class_name.as_ptr(),
        title.as_ptr(),
        WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU | WS_THICKFRAME | WS_MAXIMIZEBOX,
        pos.left,
        pos.top,
        pos.right - pos.left,
        pos.bottom - pos.top,
        ptr::null_mut(),
        ptr::null_mut(),
        instance,
        ptr::null(),
    );

    if hwnd.is_null() {
        return false;
    }

    // Add "Options" to system menu
    let sys_menu = GetSystemMenu(hwnd, FALSE);
    let options_text = wide("Options");
    AppendMenuW(sys_menu, MF_SEPARATOR, 0, ptr::null());
    AppendMenuW(sys_menu, MF_STRING, IDC_OPTIONS as usize, options_text.as_ptr());

    ShowWindow(hwnd, SW_SHOW);
    SetLayeredWindowAttributes(hwnd, 0x00FFFFFF, 128, LWA_ALPHA);
    UpdateWindow(hwnd);

    SetTimer(hwnd, IDT_REDRAW, 200, None);

    // Register global hotkey: Ctrl+Shift+P to toggle pause
    RegisterHotKey(hwnd, HOTKEY_PAUSE, (MOD_CONTROL | MOD_SHIFT) as u32, VK_P);

    true
}

unsafe extern "system" fn wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    match msg {
        WM_HOTKEY => {
            if wparam as i32 == HOTKEY_PAUSE {
                toggle_pause(hwnd);
            }
            0
        }

        WM_LBUTTONUP => {
            SetWindowPos(
                hwnd,
                HWND_BOTTOM,
                0, 0, 0, 0,
                SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE,
            );
            0
        }

        WM_SETFOCUS => {
            let focus_mode = FOCUS_MODE.get();
            let pos = DEFAULT_POS.get();

            if focus_mode && !PAUSED.get() {
                SetWindowPos(
                    hwnd,
                    HWND_TOPMOST,
                    pos.left, pos.top,
                    pos.right - pos.left, 0,
                    0,
                );
            } else if MOVE_TO_DEFAULT.get() {
                SetWindowPos(
                    hwnd,
                    HWND_TOPMOST,
                    pos.left, pos.top,
                    pos.right - pos.left, pos.bottom - pos.top,
                    0,
                );
                MOVE_TO_DEFAULT.set(false);
            }

            SetLayeredWindowAttributes(hwnd, 0x00FFFFFF, 128, LWA_ALPHA);
            SetWindowLongW(hwnd, GWL_EXSTYLE,
                (WS_EX_LAYERED | WS_EX_TOPMOST) as i32);
            DefWindowProcW(hwnd, msg, wparam, lparam)
        }

        WM_KILLFOCUS => {
            SetLayeredWindowAttributes(hwnd, 0x00FFFFFF, 0, LWA_ALPHA);
            SetWindowLongW(hwnd, GWL_EXSTYLE,
                (WS_EX_LAYERED | WS_EX_TOPMOST | WS_EX_TRANSPARENT) as i32);
            DefWindowProcW(hwnd, msg, wparam, lparam)
        }

        WM_SIZE | WM_MOVE => {
            let result = DefWindowProcW(hwnd, msg, wparam, lparam);

            if GetForegroundWindow() == hwnd {
                let prev_bottom = DEFAULT_POS.get().bottom;
                let mut rect: RECT = mem::zeroed();
                GetWindowRect(hwnd, &mut rect);
                if FOCUS_MODE.get() {
                    rect.bottom = prev_bottom;
                }
                DEFAULT_POS.set(rect);
            }

            result
        }

        WM_TIMER => {
            if wparam == IDT_REDRAW {
                // When paused, skip focus-following and live repainting
                if PAUSED.get() {
                    return 0;
                }

                if FOCUS_MODE.get() {
                    let fg = GetForegroundWindow();
                    if fg != hwnd {
                        let new_focus = NEW_FOCUS_HWND.get();
                        if new_focus != fg {
                            NEW_FOCUS_HWND.set(fg);
                            FOCUS_TIME.set(0);
                        } else {
                            FOCUS_TIME.set(FOCUS_TIME.get() + 1);
                        }

                        if FOCUS_TIME.get() < 3 {
                            return 0;
                        }

                        let mut rect_fg: RECT = mem::zeroed();
                        GetWindowRect(fg, &mut rect_fg);

                        let mut rect_pos: RECT = mem::zeroed();
                        GetWindowRect(hwnd, &mut rect_pos);

                        if rect_pos.left != rect_fg.left
                            || rect_pos.top != rect_fg.top
                            || rect_pos.right != rect_fg.right
                            || rect_pos.bottom != rect_fg.bottom
                        {
                            SetWindowPos(
                                hwnd,
                                HWND_TOPMOST,
                                rect_fg.left, rect_fg.top,
                                rect_fg.right - rect_fg.left,
                                rect_fg.bottom - rect_fg.top,
                                SWP_NOACTIVATE,
                            );
                        }
                    }
                }

                InvalidateRect(hwnd, ptr::null(), TRUE);
            }
            0
        }

        WM_ERASEBKGND => 0,

        WM_PAINT => {
            let mut ps: PAINTSTRUCT = mem::zeroed();
            let hdc = BeginPaint(hwnd, &mut ps);

            if PAUSED.get() {
                // Draw from cached bitmap
                let cached_dc = CACHED_DC.get();
                if !cached_dc.is_null() {
                    let w = CACHED_WIDTH.get();
                    let h = CACHED_HEIGHT.get();
                    BitBlt(hdc, 0, 0, w, h, cached_dc, 0, 0, SRCCOPY);
                }
            } else {
                // Live capture from desktop
                let mut rect: RECT = mem::zeroed();
                GetWindowRect(hwnd, &mut rect);

                let desktop = GetDesktopWindow();
                let hdc_desktop = GetWindowDC(desktop);

                let mut client_point = POINT { x: 0, y: 0 };
                ClientToScreen(hwnd, &mut client_point);

                BitBlt(
                    hdc,
                    0, 0,
                    rect.right - rect.left + 1,
                    rect.bottom - rect.top + 1,
                    hdc_desktop,
                    client_point.x,
                    client_point.y,
                    SRCCOPY,
                );

                ReleaseDC(desktop, hdc_desktop);
            }

            EndPaint(hwnd, &ps);
            0
        }

        WM_GETMINMAXINFO => {
            let mmi = &mut *(lparam as *mut MINMAXINFO);
            mmi.ptMinTrackSize.x = POS_MIN_WIDTH;

            if FOCUS_MODE.get() {
                let caption_height = GetSystemMetrics(SM_CYCAPTION);
                mmi.ptMinTrackSize.y = caption_height;
                if hwnd == GetForegroundWindow() {
                    mmi.ptMaxTrackSize.y = caption_height;
                }
            } else {
                mmi.ptMinTrackSize.y = POS_MIN_HEIGHT;
            }

            0
        }

        WM_DESTROY => {
            UnregisterHotKey(hwnd, HOTKEY_PAUSE);
            free_cached_frame();
            save_settings();
            PostQuitMessage(0);
            0
        }

        WM_SYSCOMMAND => {
            if wparam as u32 == IDC_OPTIONS {
                show_options_dialog(hwnd);
                0
            } else {
                DefWindowProcW(hwnd, msg, wparam, lparam)
            }
        }

        _ => DefWindowProcW(hwnd, msg, wparam, lparam),
    }
}

// ── Pause / freeze / blur ────────────────────────────────────────────────

unsafe fn toggle_pause(hwnd: HWND) {
    if PAUSED.get() {
        // Unpause
        PAUSED.set(false);
        free_cached_frame();

        let title = wide("Portion of Screen");
        SetWindowTextW(hwnd, title.as_ptr());

        // Trigger an immediate repaint with live content
        InvalidateRect(hwnd, ptr::null(), TRUE);
    } else {
        // Pause — capture the current frame
        capture_frame(hwnd);
        PAUSED.set(true);

        let title = if PAUSE_BLUR.get() {
            wide("Portion of Screen [Paused - Blurred]")
        } else {
            wide("Portion of Screen [Paused]")
        };
        SetWindowTextW(hwnd, title.as_ptr());

        // Repaint once with the cached frame
        InvalidateRect(hwnd, ptr::null(), TRUE);
    }
}

unsafe fn capture_frame(hwnd: HWND) {
    free_cached_frame();

    let mut client_rect: RECT = mem::zeroed();
    GetClientRect(hwnd, &mut client_rect);
    let width = client_rect.right;
    let height = client_rect.bottom;

    if width <= 0 || height <= 0 {
        return;
    }

    let desktop = GetDesktopWindow();
    let hdc_desktop = GetWindowDC(desktop);

    let mut client_point = POINT { x: 0, y: 0 };
    ClientToScreen(hwnd, &mut client_point);

    // Create a memory DC with the current desktop content at our position
    let mem_dc = CreateCompatibleDC(hdc_desktop);
    let mem_bmp = CreateCompatibleBitmap(hdc_desktop, width, height);
    let old_bmp = SelectObject(mem_dc, mem_bmp);

    BitBlt(mem_dc, 0, 0, width, height, hdc_desktop, client_point.x, client_point.y, SRCCOPY);

    ReleaseDC(desktop, hdc_desktop);

    // Apply blur if configured
    if PAUSE_BLUR.get() {
        blur_dc(mem_dc, width, height);
    }

    CACHED_DC.set(mem_dc);
    CACHED_OLD_BMP.set(old_bmp);
    CACHED_WIDTH.set(width);
    CACHED_HEIGHT.set(height);
}

unsafe fn blur_dc(dc: HDC, width: i32, height: i32) {
    // Blur by shrinking to 1/10 size and stretching back with HALFTONE interpolation.
    // Two passes for a stronger blur effect.
    let small_w = (width / 10).max(1);
    let small_h = (height / 10).max(1);

    let small_dc = CreateCompatibleDC(dc);
    let small_bmp = CreateCompatibleBitmap(dc, small_w, small_h);
    let old_small = SelectObject(small_dc, small_bmp);

    SetStretchBltMode(small_dc, HALFTONE as i32);
    SetStretchBltMode(dc, HALFTONE as i32);

    // Pass 1: shrink then stretch
    StretchBlt(small_dc, 0, 0, small_w, small_h, dc, 0, 0, width, height, SRCCOPY);
    StretchBlt(dc, 0, 0, width, height, small_dc, 0, 0, small_w, small_h, SRCCOPY);

    // Pass 2: repeat for stronger blur
    StretchBlt(small_dc, 0, 0, small_w, small_h, dc, 0, 0, width, height, SRCCOPY);
    StretchBlt(dc, 0, 0, width, height, small_dc, 0, 0, small_w, small_h, SRCCOPY);

    SelectObject(small_dc, old_small);
    DeleteObject(small_bmp);
    DeleteDC(small_dc);
}

unsafe fn free_cached_frame() {
    let dc = CACHED_DC.get();
    if !dc.is_null() {
        let old_bmp = CACHED_OLD_BMP.get();
        if !old_bmp.is_null() {
            // Restore original bitmap, get back the cached one for deletion
            let cached_bmp = SelectObject(dc, old_bmp);
            DeleteObject(cached_bmp);
        }
        DeleteDC(dc);
        CACHED_DC.set(ptr::null_mut());
        CACHED_OLD_BMP.set(ptr::null_mut());
        CACHED_WIDTH.set(0);
        CACHED_HEIGHT.set(0);
    }
}

// ── Options dialog (built programmatically, no .rc file needed) ──────────

const ID_FOCUS_RADIO: i32 = 2001;
const ID_FIXED_RADIO: i32 = 2002;
const ID_OK_BTN: i32 = 2003;
const ID_BLUR_CHECK: i32 = 2004;

unsafe fn show_options_dialog(parent: HWND) {
    let instance = GetModuleHandleW(ptr::null());

    // Register dialog window class
    let dlg_class = wide("PoSOptionsDialog");
    let wc = WNDCLASSEXW {
        cbSize: mem::size_of::<WNDCLASSEXW>() as u32,
        style: CS_HREDRAW | CS_VREDRAW,
        lpfnWndProc: Some(dialog_proc),
        cbClsExtra: 0,
        cbWndExtra: 0,
        hInstance: instance,
        hIcon: 0 as HICON,
        hCursor: LoadCursorW(0 as HINSTANCE, IDC_ARROW),
        hbrBackground: (COLOR_BTNFACE + 1) as HBRUSH,
        lpszMenuName: ptr::null(),
        lpszClassName: dlg_class.as_ptr(),
        hIconSm: 0 as HICON,
    };
    RegisterClassExW(&wc);

    let dlg_title = wide("About Portion of Screen");
    let dlg = CreateWindowExW(
        WS_EX_DLGMODALFRAME,
        dlg_class.as_ptr(),
        dlg_title.as_ptr(),
        WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU | WS_VISIBLE,
        CW_USEDEFAULT, CW_USEDEFAULT,
        480, 430,
        parent,
        ptr::null_mut(),
        instance,
        ptr::null(),
    );

    if dlg.is_null() {
        return;
    }

    let font = GetStockObject(DEFAULT_GUI_FONT);

    // Helper: create a static text control
    fn create_static(
        instance: HINSTANCE, parent: HWND, text: &str,
        x: i32, y: i32, w: i32, h: i32, style: u32, font: HGDIOBJ,
    ) -> HWND {
        unsafe {
            let cls = wide("STATIC");
            let txt = wide(text);
            let hwnd = CreateWindowExW(
                0, cls.as_ptr(), txt.as_ptr(),
                WS_CHILD | WS_VISIBLE | style,
                x, y, w, h,
                parent, ptr::null_mut(), instance, ptr::null(),
            );
            SendMessageW(hwnd, WM_SETFONT, font as WPARAM, 1);
            hwnd
        }
    }

    // Title
    create_static(instance, dlg,
        "Portion of Screen, version 1.2\r\n\r\nShare a portion of your screen in Teams",
        16, 12, 430, 44, SS_CENTER, font);

    // Usage
    create_static(instance, dlg,
        "Usage\r\n- Start Portion of Screen.\r\n- In Teams, select Share > Window > Portion of Screen.",
        16, 56, 430, 44, 0, font);

    let btn_cls = wide("BUTTON");

    // Focus Mode radio button
    let focus_text = wide("Focus Mode");
    let focus_radio = CreateWindowExW(
        0, btn_cls.as_ptr(), focus_text.as_ptr(),
        WS_CHILD | WS_VISIBLE | BS_AUTORADIOBUTTON as u32,
        16, 108, 430, 18,
        dlg, ID_FOCUS_RADIO as HMENU, instance, ptr::null(),
    );
    SendMessageW(focus_radio, WM_SETFONT, font as WPARAM, 1);

    // Focus description
    create_static(instance, dlg,
        "When Focus Mode is enabled, the window that currently has the focus will automatically be shared.",
        32, 128, 410, 30, 0, font);

    // Fixed Mode radio button
    let fixed_text = wide("Fixed Mode");
    let fixed_radio = CreateWindowExW(
        0, btn_cls.as_ptr(), fixed_text.as_ptr(),
        WS_CHILD | WS_VISIBLE | BS_AUTORADIOBUTTON as u32,
        16, 164, 430, 18,
        dlg, ID_FIXED_RADIO as HMENU, instance, ptr::null(),
    );
    SendMessageW(fixed_radio, WM_SETFONT, font as WPARAM, 1);

    // Fixed description
    create_static(instance, dlg,
        "Only the area defined by the Portion of Screen window will be shared. You can resize and move this window while presenting. Send the window to the background by left clicking it.",
        32, 184, 410, 40, 0, font);

    // ── Pause section ──
    create_static(instance, dlg,
        "Pause (Ctrl+Shift+P)",
        16, 232, 430, 16, 0, font);

    let blur_text = wide("Blur when paused (otherwise freeze last frame)");
    let blur_check = CreateWindowExW(
        0, btn_cls.as_ptr(), blur_text.as_ptr(),
        WS_CHILD | WS_VISIBLE | BS_AUTOCHECKBOX as u32,
        32, 252, 410, 18,
        dlg, ID_BLUR_CHECK as HMENU, instance, ptr::null(),
    );
    SendMessageW(blur_check, WM_SETFONT, font as WPARAM, 1);

    // Notes
    create_static(instance, dlg,
        "Notes\r\n- You won't see the Portion of Screen window if it doesn't have the focus, but your audience will see its caption.\r\n- Close the Portion of Screen window to automatically stop sharing.",
        16, 282, 430, 56, 0, font);

    // Latest version link
    create_static(instance, dlg,
        "Latest version: https://github.com/egonl/PortionOfScreen/releases",
        16, 345, 430, 16, 0, font);

    // OK button
    let ok_text = wide("OK");
    let ok_btn = CreateWindowExW(
        0, btn_cls.as_ptr(), ok_text.as_ptr(),
        WS_CHILD | WS_VISIBLE | BS_DEFPUSHBUTTON as u32,
        380, 370, 75, 25,
        dlg, ID_OK_BTN as HMENU, instance, ptr::null(),
    );
    SendMessageW(ok_btn, WM_SETFONT, font as WPARAM, 1);

    // Set initial control states
    if FOCUS_MODE.get() {
        SendMessageW(focus_radio, BM_SETCHECK, BST_CHECKED as WPARAM, 0);
    } else {
        SendMessageW(fixed_radio, BM_SETCHECK, BST_CHECKED as WPARAM, 0);
    }
    if PAUSE_BLUR.get() {
        SendMessageW(blur_check, BM_SETCHECK, BST_CHECKED as WPARAM, 0);
    }

    // Simple modal loop: disable parent, run message loop until dialog closes
    EnableWindow(parent, FALSE);
    DIALOG_OPEN.set(true);

    let mut msg: MSG = mem::zeroed();
    while DIALOG_OPEN.get() && GetMessageW(&mut msg, ptr::null_mut(), 0, 0) > 0 {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }

    EnableWindow(parent, TRUE);
    SetFocus(parent);
}

unsafe extern "system" fn dialog_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    match msg {
        WM_COMMAND => {
            let id = (wparam & 0xFFFF) as i32;
            let notification = ((wparam >> 16) & 0xFFFF) as u32;
            match id {
                ID_FOCUS_RADIO => {
                    FOCUS_MODE.set(true);
                    0
                }
                ID_FIXED_RADIO => {
                    FOCUS_MODE.set(false);
                    0
                }
                ID_BLUR_CHECK => {
                    if notification == BN_CLICKED {
                        // Toggle: read current check state
                        let state = SendMessageW(
                            GetDlgItem(hwnd, ID_BLUR_CHECK),
                            BM_GETCHECK, 0, 0,
                        );
                        PAUSE_BLUR.set(state == BST_CHECKED as isize);
                    }
                    0
                }
                ID_OK_BTN => {
                    if !FOCUS_MODE.get() {
                        MOVE_TO_DEFAULT.set(true);
                    }
                    DestroyWindow(hwnd);
                    0
                }
                _ => DefWindowProcW(hwnd, msg, wparam, lparam),
            }
        }
        WM_CLOSE => {
            if !FOCUS_MODE.get() {
                MOVE_TO_DEFAULT.set(true);
            }
            DestroyWindow(hwnd);
            0
        }
        WM_DESTROY => {
            DIALOG_OPEN.set(false);
            0
        }
        _ => DefWindowProcW(hwnd, msg, wparam, lparam),
    }
}

// ── Registry settings ────────────────────────────────────────────────────

unsafe fn load_settings() {
    let key_path = wide("SOFTWARE\\PortionOfScreen");
    let mut hkey: HKEY = ptr::null_mut();
    let result = RegOpenKeyExW(HKEY_CURRENT_USER, key_path.as_ptr(), 0, KEY_READ, &mut hkey);
    if result != 0 {
        DEFAULT_POS.set(RECT { left: 100, top: 100, right: 900, bottom: 700 });
        FOCUS_MODE.set(true);
        PAUSE_BLUR.set(true);
        return;
    }

    let left = reg_get_dword(hkey, "Left").unwrap_or(100);
    let top = reg_get_dword(hkey, "Top").unwrap_or(100);
    let right = reg_get_dword(hkey, "Right").unwrap_or(900);
    let bottom = reg_get_dword(hkey, "Bottom").unwrap_or(700);
    let focus = reg_get_dword(hkey, "FocusMode").unwrap_or(1);
    let pause_blur = reg_get_dword(hkey, "PauseBlur").unwrap_or(1);

    DEFAULT_POS.set(RECT {
        left: left as i32,
        top: top as i32,
        right: right as i32,
        bottom: bottom as i32,
    });
    FOCUS_MODE.set(focus != 0);
    PAUSE_BLUR.set(pause_blur != 0);

    RegCloseKey(hkey);
}

unsafe fn save_settings() {
    let key_path = wide("SOFTWARE\\PortionOfScreen");
    let mut hkey: HKEY = ptr::null_mut();
    let mut disposition: u32 = 0;
    let result = RegCreateKeyExW(
        HKEY_CURRENT_USER,
        key_path.as_ptr(),
        0,
        ptr::null(),
        REG_OPTION_NON_VOLATILE,
        KEY_WRITE,
        ptr::null(),
        &mut hkey,
        &mut disposition,
    );
    if result != 0 {
        return;
    }

    let pos = DEFAULT_POS.get();
    reg_set_dword(hkey, "Left", pos.left as u32);
    reg_set_dword(hkey, "Top", pos.top as u32);
    reg_set_dword(hkey, "Right", pos.right as u32);
    reg_set_dword(hkey, "Bottom", pos.bottom as u32);
    reg_set_dword(hkey, "FocusMode", if FOCUS_MODE.get() { 1 } else { 0 });
    reg_set_dword(hkey, "PauseBlur", if PAUSE_BLUR.get() { 1 } else { 0 });

    RegCloseKey(hkey);
}

unsafe fn reg_get_dword(hkey: HKEY, name: &str) -> Option<u32> {
    let name_wide = wide(name);
    let mut data: u32 = 0;
    let mut size = mem::size_of::<u32>() as u32;
    let mut reg_type: u32 = 0;
    let result = RegQueryValueExW(
        hkey,
        name_wide.as_ptr(),
        ptr::null(),
        &mut reg_type,
        &mut data as *mut u32 as *mut u8,
        &mut size,
    );
    if result == 0 && reg_type == REG_DWORD {
        Some(data)
    } else {
        None
    }
}

unsafe fn reg_set_dword(hkey: HKEY, name: &str, value: u32) {
    let name_wide = wide(name);
    RegSetValueExW(
        hkey,
        name_wide.as_ptr(),
        0,
        REG_DWORD,
        &value as *const u32 as *const u8,
        mem::size_of::<u32>() as u32,
    );
}
