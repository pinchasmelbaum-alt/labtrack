# Build context: repository root (see docker-compose.yml).
# Stage 0 serves a static placeholder page; stage 1 adds a build step for the React app.
FROM caddy:2-alpine
COPY infra/gateway/Caddyfile /etc/caddy/Caddyfile
COPY apps/web/ /srv/
