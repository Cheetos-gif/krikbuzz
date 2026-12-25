# syntax=docker/dockerfile:1
#
# BUILD FROM THE REPOSITORY ROOT:  docker build -f server/Dockerfile -t krikbuzz-server .
# The image carries the built website as well as the server, so one address serves the page, /api and /ws.
# That needs both folders (web/ and server/), which is why the build context is the root, not server/.

# ---- build the website --------------------------------------------------------------------------
FROM node:22-alpine AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci && npm cache clean --force
COPY web/ ./
# Built WITHOUT VITE_API_URL / VITE_WS_URL on purpose: this copy of the site talks to the address it is served
# from. (The Vercel build sets those two variables and talks to the API host instead.)
RUN npm run build

# ---- install production dependencies only -------------------------------------------------------
FROM node:22-alpine AS deps
WORKDIR /app
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# ---- the image that runs ------------------------------------------------------------------------
FROM node:22-alpine
# tini is a tiny init process: it forwards SIGTERM to Node and reaps stray children, so "docker stop"
# and Kubernetes rolling updates shut the server down cleanly instead of killing it after a timeout.
# "apk upgrade" pulls security patches released after the base image was built (the scanner flagged busybox).
# npm, npx, corepack and yarn ship inside the Node image but the server never runs them: the dependencies are
# already installed. Deleting them removes the many vulnerabilities that live inside the npm tool itself.
RUN apk upgrade --no-cache \
 && apk add --no-cache tini \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*
LABEL org.opencontainers.image.title="krikbuzz-server" \
      org.opencontainers.image.description="Krikbuzz Live: API, WebSocket hub, match simulator and the website" \
      org.opencontainers.image.source="https://github.com/Cheetos-gif/krikbuzz" \
      org.opencontainers.image.licenses="UNLICENSED"
# WEB_DIR tells the server where the built website is. Unset it (or point it nowhere) for an API-only server.
ENV NODE_ENV=production PORT=3000 WEB_DIR=/app/public
WORKDIR /app
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node server/package.json ./
COPY --chown=node:node server/src ./src
COPY --from=web --chown=node:node /web/dist ./public
# Runs as the unprivileged "node" user (uid 1000). The app writes nothing to disk, so the file system can
# be mounted read-only.
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/sbin/tini", "--"]
# Settings come from the environment (see deploy/.env.example), not from a file baked into the image.
CMD ["node", "src/index.js"]
