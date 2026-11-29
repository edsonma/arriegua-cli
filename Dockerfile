# ── Stage 1: build the web frontend ──────────────────────────────────────
FROM node:22-alpine AS web-builder

WORKDIR /build

# Copy dependency manifests first (better layer caching)
COPY web/package.json web/package-lock.json ./web/

# Install dependencies
RUN cd web && npm ci

# Copy slang data and web source
COPY slang.json ./
COPY web/ ./web/

# Build the production bundle
RUN cd web && npm run build

# ── Stage 2: serve the static site with Caddy ────────────────────────────
FROM caddy:2-alpine

# Non-root user for security
RUN addgroup -g 10001 -S caddy-app && \
    adduser -u 10001 -S caddy-app -G caddy-app

# Caddyfile from project
COPY web/deploy/Caddyfile /etc/caddy/Caddyfile

# Copy built site
COPY --from=web-builder /build/web/dist /srv/arriegua

# Caddy needs to write its data/config dirs
RUN mkdir -p /data /config && \
    chown -R caddy-app:caddy-app /data /config /srv/arriegua

USER caddy-app

# Railway sets $PORT; Caddyfile reads it at runtime
ENV PORT=8080
EXPOSE 8080

CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]
