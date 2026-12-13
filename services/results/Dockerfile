# Build context: repository root (see docker-compose.yml).
# Node 22 runs the TypeScript sources directly (type stripping), so there is no build step.
# Stage 0 has no runtime dependencies; later stages add a pnpm install step here.
FROM node:22-alpine

ENV NODE_ENV=production \
    PORT=3002
WORKDIR /app

COPY services/results/package.json ./package.json
COPY services/results/src ./src

USER node
EXPOSE 3002
CMD ["node", "src/server.ts"]
