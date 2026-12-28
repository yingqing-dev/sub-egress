ARG BUN_IMAGE=oven/bun:1.5.0
FROM ${BUN_IMAGE} AS workspace
WORKDIR /app
COPY package.json bun.lock tsconfig.json ./
COPY apps/cli/package.json apps/cli/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/builders/package.json packages/builders/
COPY packages/contracts/package.json packages/contracts/
COPY packages/core/package.json packages/core/
COPY packages/database/package.json packages/database/
COPY packages/parsers/package.json packages/parsers/
COPY packages/ui/package.json packages/ui/

FROM workspace AS build
RUN bun install --frozen-lockfile
COPY scripts/install.ps1 scripts/
COPY apps apps
COPY packages packages
RUN bun run build

FROM workspace
ENV NODE_ENV=production SUB_EGRESS_CONTAINER=1
RUN mkdir -p /app/data && chown bun:bun /app/data && chmod 700 /app/data
RUN bun install --frozen-lockfile --production --filter @egress/api
COPY apps/api/src apps/api/src
COPY packages packages
COPY --from=build /app/apps/web/dist apps/web/dist
USER bun
EXPOSE 8000
CMD ["bun", "apps/api/src/production.ts"]
