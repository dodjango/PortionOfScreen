FROM node:22-bookworm-slim AS base

# Install system dependencies for better-sqlite3 and git (needed by Claude Code)
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    make \
    g++ \
    git \
    curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# --- Build stage ---
FROM base AS build

COPY package.json ./
RUN npm install

COPY tsconfig.json ./
COPY src/ ./src/

RUN npm run build

# --- Production stage ---
FROM base AS production

# Install Claude Code CLI globally (provides the SDK and underlying tools)
RUN npm install -g @anthropic-ai/claude-code

COPY package.json ./
RUN npm install --omit=dev

COPY --from=build /app/dist ./dist

# Create data directory
RUN mkdir -p /data/files

# Create default projects mount point
RUN mkdir -p /projects

# Non-root user for security (but needs access to bind mounts)
RUN groupadd -r botuser && useradd -r -g botuser -s /bin/bash botuser
RUN chown -R botuser:botuser /app /data /projects

USER botuser

ENV NODE_ENV=production

CMD ["node", "dist/index.js"]
