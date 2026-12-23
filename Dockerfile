# syntax=docker/dockerfile:1
# Build on the native platform: the output (dist/*.mjs + production
# node_modules) is pure JavaScript/WASM, so it is identical for every target.
FROM --platform=$BUILDPLATFORM node:24-bookworm-slim@sha256:0e0ff40c39bc087845bfb27465a0df4ea419520094bc35842ff83dd8cbe6f9b6 AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# Fetch the checksum-pinned Super Productivity source, bundle, then drop dev deps.
RUN npm run setup && npm run build && npm prune --omit=dev --no-audit --no-fund

FROM node:24-bookworm-slim@sha256:0e0ff40c39bc087845bfb27465a0df4ea419520094bc35842ff83dd8cbe6f9b6
ENV NODE_ENV=production \
    PORT=1901 \
    MCP_DATA_DIR=/data
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/upstream.json /app/LICENSE /app/THIRD_PARTY_NOTICES.md ./
COPY --from=build /app/licenses ./licenses
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 1901
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD ["node","-e","fetch('http://127.0.0.1:'+(process.env.PORT||1901)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node","dist/server.mjs"]
