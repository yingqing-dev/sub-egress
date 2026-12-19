ARG NODE_IMAGE=node:24-alpine
FROM ${NODE_IMAGE}
WORKDIR /app
RUN npm install -g pnpm@9.15.5
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/builders/package.json packages/builders/
COPY packages/contracts/package.json packages/contracts/
COPY packages/core/package.json packages/core/
COPY packages/database/package.json packages/database/
COPY packages/parsers/package.json packages/parsers/
COPY packages/ui/package.json packages/ui/
RUN pnpm install --frozen-lockfile
COPY apps apps
COPY packages packages
RUN pnpm build
ENV NODE_ENV=production
USER node
EXPOSE 8000
CMD ["node", "--import", "tsx", "apps/api/src/production.ts"]
