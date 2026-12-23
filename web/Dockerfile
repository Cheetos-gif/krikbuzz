# syntax=docker/dockerfile:1

# ---- build the site -----------------------------------------------------------------------------
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# No backend address is baked in: it is read at start-up from API_URL and WS_URL (see docker/).
RUN npm run build

# ---- serve it -----------------------------------------------------------------------------------
# The "unprivileged" nginx runs as a non-root user and listens on 8080.
FROM nginxinc/nginx-unprivileged:1.31-alpine
# Apply security patches released after the base image was built, then drop back to the unprivileged user.
USER root
RUN apk upgrade --no-cache
USER 101
LABEL org.opencontainers.image.title="krikbuzz-web" \
      org.opencontainers.image.description="Krikbuzz Live website (static files served by nginx)" \
      org.opencontainers.image.source="https://github.com/Cheetos-gif/krikbuzz" \
      org.opencontainers.image.licenses="UNLICENSED"
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --chmod=0755 docker/40-runtime-config.sh /docker-entrypoint.d/40-runtime-config.sh
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
