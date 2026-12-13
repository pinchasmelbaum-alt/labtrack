# Build context: repository root (see docker-compose.yml).
# Stage 1 builds the React app; stage 2 is Caddy serving it and routing /api/* to the services.
FROM node:22-alpine AS web
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/web/package.json apps/web/
COPY services/auth/package.json services/auth/
COPY services/results/package.json services/results/
COPY services/ai/package.json services/ai/
RUN pnpm install --frozen-lockfile --filter @labtrack/web
COPY apps/web apps/web
RUN pnpm --filter @labtrack/web build

FROM caddy:2-alpine
COPY infra/gateway/Caddyfile /etc/caddy/Caddyfile
COPY --from=web /app/apps/web/dist /srv
