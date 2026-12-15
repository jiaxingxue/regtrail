# RegTrail gateway image. Build context = REPO ROOT:
#   docker build -f services/gateway/Dockerfile .
#   fly deploy --config services/gateway/fly.toml --dockerfile services/gateway/Dockerfile .

# ---------------------------------------------------------------- build: compile TS, then install prod deps only
FROM node:24-slim AS build
WORKDIR /repo
# Toolchain for native modules (better-sqlite3 falls back to node-gyp when no prebuilt binary matches).
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ ca-certificates \
  && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json tsconfig.json tsconfig.base.json ./
COPY contracts/ contracts/
COPY packages/rules/ packages/rules/
COPY packages/runner/ packages/runner/
COPY services/gateway/ services/gateway/
# The app workspace is part of the lockfile; only its manifest is needed for npm ci.
COPY app/package.json app/
RUN npm ci --no-audit --no-fund
RUN npx tsc -b
# Fresh production-only install for the gateway and the workspaces it depends on (no Forge/dev deps).
RUN rm -rf node_modules \
  && npm ci --omit=dev --no-audit --no-fund \
     --workspace=services/gateway --workspace=packages/runner --workspace=packages/rules --workspace=contracts \
  && node -e "require('better-sqlite3')(':memory:').prepare('select 1').get()" \
  && node -e "import('@duckdb/node-api').then(() => console.log('duckdb ok'))"

# ---------------------------------------------------------------- runtime
FROM node:24-slim AS runtime
ENV NODE_ENV=production \
    PORT=8080 \
    DATA_DIR=/data
WORKDIR /srv
COPY --from=build /repo/package.json ./
COPY --from=build /repo/node_modules ./node_modules
COPY --from=build /repo/contracts/package.json /repo/contracts/sql-schema.sql ./contracts/
COPY --from=build /repo/contracts/dist ./contracts/dist
COPY --from=build /repo/packages/rules/package.json ./packages/rules/
COPY --from=build /repo/packages/rules/dist ./packages/rules/dist
COPY --from=build /repo/packages/runner/package.json ./packages/runner/
COPY --from=build /repo/packages/runner/dist ./packages/runner/dist
COPY --from=build /repo/services/gateway/package.json ./services/gateway/
COPY --from=build /repo/services/gateway/dist ./services/gateway/dist
COPY services/gateway/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN sed -i 's/\r$//' /usr/local/bin/docker-entrypoint.sh && chmod 0755 /usr/local/bin/docker-entrypoint.sh && mkdir -p /data && chown node:node /data
EXPOSE 8080
# The entrypoint fixes ownership of the Fly volume (mounted root-owned) and drops to the non-root `node` user.
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
CMD ["node", "services/gateway/dist/src/server.js"]
