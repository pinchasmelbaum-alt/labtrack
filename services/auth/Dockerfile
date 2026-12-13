# Build context: repository root (see docker-compose.yml).
# Node 22 runs the TypeScript sources directly (type stripping), so there is no build step,
# only the production dependencies to install.
FROM node:22-alpine AS deps
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/web/package.json apps/web/
COPY services/auth/package.json services/auth/
COPY services/results/package.json services/results/
COPY services/ai/package.json services/ai/
RUN pnpm install --frozen-lockfile --prod --filter @labtrack/auth-service

FROM node:22-alpine
ENV NODE_ENV=production \
    PORT=3001
WORKDIR /app/services/auth
COPY --from=deps /app/node_modules /app/node_modules
COPY --from=deps /app/services/auth/node_modules ./node_modules
COPY services/auth/package.json ./package.json
COPY services/auth/src ./src

USER node
EXPOSE 3001
CMD ["node", "src/server.ts"]
