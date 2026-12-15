# The SlotWise API as one small image. Build from the repository root:
#   docker build -f apps/api/Dockerfile -t slotwise-api .
# Migrations are not run here: the deploy workflow applies them before a release.

FROM node:24-slim AS build
RUN npm install --global pnpm@12.11.2
WORKDIR /repo
COPY . .
# Install the API and the shared package only. allowBuilds in pnpm-workspace.yaml
# keeps install scripts off; argon2 ships a prebuilt binary.
RUN pnpm install --frozen-lockfile --filter api... \
  && pnpm --filter @slotwise/shared build \
  && pnpm --filter api build \
  && pnpm deploy --filter api --prod --legacy /out

FROM node:24-slim
# The commit this image was built from; GET /health reports it.
ARG GIT_SHA=dev
ENV NODE_ENV=production GIT_SHA=$GIT_SHA
WORKDIR /app
COPY --from=build --chown=node:node /out/package.json ./package.json
COPY --from=build --chown=node:node /out/node_modules ./node_modules
COPY --from=build --chown=node:node /out/dist ./dist
USER node
# Render sets PORT; 4000 is the local default in src/main.ts.
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 4000) + '/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "dist/main.js"]
