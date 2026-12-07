# The prototype as one container: Next.js standalone server + Litestream backing up the SQLite
# database to S3. Build:  docker build -t prototype .
# Run and deploy: docs/deploy-linux-litestream.md

ARG NODE_VERSION=22
ARG LITESTREAM_VERSION=0.5.18

# ---- dependencies (better-sqlite3 is native: build tools in case no prebuilt binary fits) ----
FROM node:${NODE_VERSION}-bookworm-slim AS deps
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci

# ---- build ----
FROM node:${NODE_VERSION}-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

# ---- Litestream binary ----
FROM debian:bookworm-slim AS litestream
ARG LITESTREAM_VERSION
ARG TARGETARCH
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl \
  && arch="$([ "$TARGETARCH" = "arm64" ] && echo arm64 || echo x86_64)" \
  && curl -fsSL -o /tmp/litestream.tar.gz \
     "https://github.com/benbjohnson/litestream/releases/download/v${LITESTREAM_VERSION}/litestream-${LITESTREAM_VERSION}-linux-${arch}.tar.gz" \
  && tar -xzf /tmp/litestream.tar.gz -C /usr/local/bin litestream \
  && /usr/local/bin/litestream version

# ---- runtime ----
FROM node:${NODE_VERSION}-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    DATABASE_PATH=/data/app.db
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/*

COPY --from=litestream /usr/local/bin/litestream /usr/local/bin/litestream
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/drizzle ./drizzle
COPY docker/litestream.yml /etc/litestream.yml
COPY --chmod=755 docker/entrypoint.sh /usr/local/bin/entrypoint.sh

# The SQLite file lives on a volume, never in the image.
RUN mkdir -p /data && chown node:node /data
VOLUME /data
USER node
EXPOSE 3000
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
