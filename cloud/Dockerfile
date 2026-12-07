FROM oven/bun:1.3.9-alpine AS dependencies
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --production --frozen-lockfile --ignore-scripts

FROM node:22-alpine
WORKDIR /app
COPY --from=dependencies /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY runtime/worker-client.mjs ./runtime/worker-client.mjs
COPY runtime/token-stream.mjs ./runtime/token-stream.mjs
COPY migrations ./migrations
COPY web ./web
USER node
EXPOSE 8080
CMD ["node","src/server.mjs"]
