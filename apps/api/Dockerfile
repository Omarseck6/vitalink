# VitaLink API. Build context: the repository root (npm workspaces).
#   docker compose up --build    (see docker-compose.yml)

FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/contracts/package.json packages/contracts/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --no-fund --no-audit
COPY packages/contracts packages/contracts
COPY apps/api apps/api
RUN npm run build -w @starter/api

FROM node:24-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/contracts packages/contracts
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
# Runtime dependencies of the API only (none of them needs an install script).
RUN npm ci --omit=dev --workspace @starter/api --ignore-scripts --no-fund --no-audit && npm cache clean --force
COPY --from=build /app/apps/api/dist apps/api/dist
# SQL migrations, applied by the API at startup.
COPY apps/api/drizzle apps/api/drizzle
WORKDIR /app/apps/api
USER node
EXPOSE 3000
HEALTHCHECK --interval=5s --timeout=3s --start-period=10s --retries=10 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "dist/main.js"]
