# SGAMMER image: the server + the built client in one container (docs/deployment.md).
# Built and published by GitHub Actions (.github/workflows/deploy.yml); the database runs next to it
# (deploy/compose.yml). By hand: docker build -t sgammer .

FROM node:24-bookworm-slim AS build
RUN apt-get update -q && apt-get install -y -q --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# prisma generate only reads the schema; the address is a placeholder.
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build npx prisma generate && npx vite build

FROM node:24-bookworm-slim
RUN apt-get update -q && apt-get install -y -q --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production PORT=4000 HOME=/tmp
WORKDIR /app
COPY --from=build /app /app
USER node
EXPOSE 4000
HEALTHCHECK --interval=10s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Bring the schema up to date (refuses changes that would delete data), then start the one global game.
CMD ["sh", "-c", "node_modules/.bin/prisma db push && exec node_modules/.bin/tsx server/index.ts"]
