FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit
COPY frontend ./frontend
COPY shared ./shared
COPY vite.config.ts tsconfig.json ./
RUN npm run build

FROM node:24-bookworm-slim AS runtime-dependencies
WORKDIR /sdk
COPY backend/aws-sdk.package.json ./package.json
RUN npm install --omit=dev --no-audit --no-fund

FROM node:24-bookworm-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4173 DATA_DIR=/data
WORKDIR /app
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=runtime-dependencies --chown=node:node /sdk/node_modules ./node_modules
COPY --chown=node:node backend ./backend
COPY --chown=node:node shared ./shared
COPY --chown=node:node server.mjs package.json ./
RUN rm -rf /usr/local/lib/node_modules/npm \
    && rm -f /usr/local/bin/npm /usr/local/bin/npx \
    && install -d -o node -g node /data
USER node
EXPOSE 4173
HEALTHCHECK --interval=30s --timeout=3s CMD ["node","-e","fetch('http://127.0.0.1:4173/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node","server.mjs"]
