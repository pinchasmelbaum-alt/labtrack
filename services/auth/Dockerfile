# Build context: repository root (see docker-compose.yml).
# Node 22 runs the TypeScript sources directly (type stripping), so there is no build step.
# Stage 0 has no runtime dependencies; later stages add a pnpm install step here.
FROM node:22-alpine

ENV NODE_ENV=production \
    PORT=3001
WORKDIR /app

COPY services/auth/package.json ./package.json
COPY services/auth/src ./src

USER node
EXPOSE 3001
CMD ["node", "src/server.ts"]
