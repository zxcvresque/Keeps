# Keeps in a container: builds the UI, then runs the Bun server.
# Your Telegram session, settings and index live on the /data volume, never in the image.
FROM oven/bun:1 AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN bun x vite build

FROM oven/bun:1-slim
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=5317 \
    DATA_DIR=/data \
    ENV_FILE=/data/.env
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production && mkdir -p /data && chown -R bun:bun /data
COPY --from=build /app/dist ./dist
COPY server ./server
USER bun
VOLUME /data
EXPOSE 5317
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD bun -e "fetch('http://127.0.0.1:5317/').then(r=>process.exit(r.status<500?0:1)).catch(()=>process.exit(1))"
CMD ["bun", "run", "server/main.ts", "--no-open"]
