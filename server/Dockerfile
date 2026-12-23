# syntax=docker/dockerfile:1

# ---- install production dependencies only -------------------------------------------------------
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# ---- the image that runs ------------------------------------------------------------------------
FROM node:22-alpine
# tini is a tiny init process: it forwards SIGTERM to Node and reaps stray children, so "docker stop"
# and Kubernetes rolling updates shut the server down cleanly instead of killing it after a timeout.
RUN apk add --no-cache tini
LABEL org.opencontainers.image.title="krikbuzz-server" \
      org.opencontainers.image.description="Krikbuzz Live backend: API, WebSocket hub and match simulator" \
      org.opencontainers.image.source="https://github.com/Cheetos-gif/krikbuzz" \
      org.opencontainers.image.licenses="UNLICENSED"
ENV NODE_ENV=production PORT=3000
WORKDIR /app
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json ./
COPY --chown=node:node src ./src
# Runs as the unprivileged "node" user (uid 1000). The app writes nothing to disk, so the file system can
# be mounted read-only.
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/sbin/tini", "--"]
# Settings come from the environment (see deploy/.env.example), not from a file baked into the image.
CMD ["node", "src/index.js"]
