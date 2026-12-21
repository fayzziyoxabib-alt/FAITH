# syntax=docker/dockerfile:1.7
# One image, three roles: the API, the web app and the worker share the built workspace.
# Build from the repository root:  docker build -f infrastructure/docker/Dockerfile -t faith .
#
# Layers go from what changes least to what changes most: a push that touches no dependency reuses
# the big package layer, and images of successive releases share it on disk.

FROM node:24-bookworm-slim
ENV PNPM_HOME=/pnpm COREPACK_HOME=/corepack PATH=/pnpm:$PATH CI=true NEXT_TELEMETRY_DISABLED=1
RUN corepack enable \
  && apt-get update && apt-get install -y --no-install-recommends ca-certificates openssl \
  && rm -rf /var/lib/apt/lists/* \
  && useradd --system --uid 10001 --create-home faith \
  && mkdir -p /data/storage /repo && chown faith /data/storage
WORKDIR /repo

# Dependencies, from the lockfile alone.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN --mount=type=cache,id=pnpm-store,target=/pnpm-store pnpm fetch --store-dir /pnpm-store

COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/pnpm-store \
  pnpm install --offline --frozen-lockfile --store-dir /pnpm-store
RUN pnpm run build:packages && pnpm --filter @faith/api --filter @faith/worker run build

# Next writes these into the web build (rewrites, links that leave the site, the security policy),
# so they are fixed at build time.
ARG INTERNAL_API_URL=http://api:4000
ARG NEXT_PUBLIC_SITE_URL=http://localhost:3000
ARG MEDIA_ORIGIN=
RUN --mount=type=cache,id=next-cache,target=/repo/apps/web/.next/cache \
  INTERNAL_API_URL="$INTERNAL_API_URL" NEXT_PUBLIC_SITE_URL="$NEXT_PUBLIC_SITE_URL" MEDIA_ORIGIN="$MEDIA_ORIGIN" \
  pnpm --filter @faith/web run build
# The running web app keeps its page cache under .next, and the local stack its files under .dev.
RUN mkdir -p .dev/storage apps/web/.next/cache && chown -R faith .dev apps/web/.next

USER faith
EXPOSE 3000 4000
CMD ["node", "apps/api/dist/main.js"]
