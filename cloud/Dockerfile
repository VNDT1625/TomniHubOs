FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY src ./src
COPY runtime/worker-client.mjs ./runtime/worker-client.mjs
COPY runtime/token-stream.mjs ./runtime/token-stream.mjs
COPY migrations ./migrations
COPY web ./web
USER node
EXPOSE 8080
CMD ["node","src/server.mjs"]
