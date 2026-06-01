# syntax=docker/dockerfile:1.7

FROM node:22-slim AS builder
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        build-essential \
        python3 \
        pkg-config \
        ca-certificates \
    && rm -rf /var/lib/apt/lists/*

RUN corepack enable
WORKDIR /app

# Workspace manifests first so the frozen install resolves both packages (root + web).
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY web/package.json ./web/package.json
RUN corepack prepare "$(node -e "process.stdout.write(require('./package.json').packageManager)")" --activate \
    && pnpm install --frozen-lockfile

# Sources for both the server and the HR web app.
COPY tsconfig.json ./
COPY src ./src
COPY web ./web

# Build the backend (-> dist) and the HR web app (-> web/dist).
RUN pnpm build \
    && pnpm -C web build

# Drop dev dependencies; web/dist is already built and is served as static files.
# CI=true so pnpm prunes node_modules non-interactively (no TTY in the build).
RUN CI=true pnpm prune --prod

FROM node:22-slim AS runtime
ENV NODE_ENV=production
ENV PORT=3000
ENV WEB_DIST_PATH=/app/web/dist

RUN groupadd --system --gid 10001 app \
    && useradd --system --uid 10001 --gid app --home-dir /app --shell /usr/sbin/nologin app \
    && mkdir -p /data \
    && chown -R app:app /data

WORKDIR /app
COPY --from=builder --chown=app:app /app/node_modules ./node_modules
COPY --from=builder --chown=app:app /app/dist ./dist
COPY --from=builder --chown=app:app /app/web/dist ./web/dist
COPY --from=builder --chown=app:app /app/package.json ./package.json

USER app
EXPOSE 3000
VOLUME ["/data"]

CMD ["node", "dist/index.js"]
