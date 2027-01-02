# The whole budget in one container for nodbox (README.md, «Публикация на nodbox»):
# PocketBase with the static app, its hooks and migrations, and the MCP server next to it.
# The database is on the disk mounted at /pb/data.
FROM node:24-alpine AS build
WORKDIR /src
COPY package.json package-lock.json ./
# Nuxt prepares its types from the sources, which are copied later.
RUN npm ci --no-audit --no-fund --ignore-scripts
COPY mcp/package.json mcp/package-lock.json mcp/
RUN npm --prefix mcp ci --no-audit --no-fund
COPY . .
RUN npm run generate && npm --prefix mcp run build

FROM alpine:3.22 AS pocketbase
ENV PB_VERSION=0.40.6
RUN set -eu; \
    case "$(uname -m)" in \
      x86_64) arch=amd64; sum=0e1f609158ed945f809f8a02ae012aa0427129c66ebb63c1aee76f2c0309373f ;; \
      aarch64) arch=arm64; sum=d22c66ceb67ca92b7d767f36d826e848a276bcfa3c197ead20bf87c42208984f ;; \
      *) echo "Unsupported CPU: $(uname -m)" >&2; exit 1 ;; \
    esac; \
    wget -q -O /tmp/pb.zip "https://github.com/pocketbase/pocketbase/releases/download/v${PB_VERSION}/pocketbase_${PB_VERSION}_linux_${arch}.zip"; \
    echo "${sum}  /tmp/pb.zip" | sha256sum -c -; \
    unzip -q /tmp/pb.zip pocketbase -d /out

FROM node:24-alpine
RUN apk add --no-cache su-exec
WORKDIR /app
COPY --from=pocketbase /out/pocketbase /usr/local/bin/pocketbase
COPY --from=build /src/.output/public public
COPY --from=build /src/mcp/dist/server.mjs mcp/server.mjs
COPY pocketbase/pb_migrations pb_migrations
COPY pocketbase/pb_hooks pb_hooks
COPY deploy/nodbox/start.sh deploy/nodbox/import.mjs ./
ENV NODE_ENV=production PORT=8090 FAMILY_HIDE_ADMIN=1
EXPOSE 8090
CMD ["sh", "/app/start.sh"]
