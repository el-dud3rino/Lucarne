# Lucarne: one Node process + one SQLite file. Data lives in /app/data (mount a volume there).

# ---- build: compile the web app and server ----
FROM node:24-bookworm-slim AS build
WORKDIR /app
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# ---- runtime: production dependencies + built output only ----
FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3001 \
    DATA_DIR=/app/data
# Optional Google Keep sync: Python + the keep-bridge venv at the path the server looks for.
COPY keep-bridge/requirements.txt keep-bridge/
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-venv \
 && rm -rf /var/lib/apt/lists/* \
 && python3 -m venv keep-bridge/.venv \
 && keep-bridge/.venv/bin/pip install --no-cache-dir --disable-pip-version-check -q -r keep-bridge/requirements.txt
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY keep-bridge/keep_bridge.py keep-bridge/login.py keep-bridge/
COPY scripts/keep-login.mjs scripts/
COPY themes ./themes
COPY .env.example README.md LICENSE ./
RUN mkdir -p /app/data && chown -R node:node /app/data
USER node
VOLUME ["/app/data"]
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3001)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--no-warnings", "dist/server/server/index.js"]
