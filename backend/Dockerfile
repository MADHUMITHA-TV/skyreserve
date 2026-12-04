# ---------- Stage 1: build ----------
# Full toolchain stage. It has dev dependencies, which we need because the
# Prisma CLI (used to generate the database client) lives in devDependencies.
FROM node:22-bookworm-slim AS build
WORKDIR /app

# Prisma needs openssl; the slim image does not include it.
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Skip the large test-only MongoDB binary download during install.
ENV MONGOMS_DISABLE_POSTINSTALL=1
ENV ONNXRUNTIME_NODE_INSTALL_CUDA=skip
ENV NPM_CONFIG_FETCH_RETRIES=5
ENV NPM_CONFIG_FETCH_RETRY_MINTIMEOUT=20000
ENV NPM_CONFIG_FETCH_RETRY_MAXTIMEOUT=120000
ENV NPM_CONFIG_FETCH_TIMEOUT=300000
# Copy only the dependency files first, so Docker caches this layer
# and does not reinstall when only source code changes.
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci

# Generate the Prisma client, then remove dev dependencies.
COPY prisma ./prisma
RUN npx prisma generate
RUN npm prune --omit=dev

# ---------- Stage 2: runtime ----------
# Small final image: no build tools, no dev dependencies.
FROM node:22-bookworm-slim
WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
ENV PORT=5000

# --chown gives the non-root "node" user ownership. This also lets the
# policy assistant write its model cache under node_modules at runtime.
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json ./
COPY --chown=node:node prisma ./prisma
COPY --chown=node:node src ./src
COPY --chown=node:node docs ./docs
COPY --chown=node:node scripts ./scripts
COPY --chown=node:node policies ./policies

# Never run as root inside the container.
USER node
EXPOSE 5000

# Docker marks the container "healthy" only if /api/health answers 200.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:5000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/server.js"]