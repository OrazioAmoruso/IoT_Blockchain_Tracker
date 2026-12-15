FROM node:24-bookworm-slim

# Toolchain minima nel caso better-sqlite3 debba compilare su Linux/ARM
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copia manifest dei workspace per sfruttare la cache Docker
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/node/package.json packages/node/
COPY packages/gateway/package.json packages/gateway/
COPY packages/simulator/package.json packages/simulator/
COPY packages/dashboard/package.json packages/dashboard/

RUN npm ci --ignore-scripts=false

# Copia sorgenti e compila tutti i workspace (TS + build Vite dashboard)
COPY tsconfig*.json package.json ./
COPY packages ./packages

RUN npm run build

# Directory dati SQLite scrivibile
RUN mkdir -p /data