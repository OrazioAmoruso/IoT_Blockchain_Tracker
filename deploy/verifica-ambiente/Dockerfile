# Verifica d'ambiente W01 dentro l'immagine Node di riferimento.
# Non è la demo integrata: controlla installazione pulita, typecheck, build,
# test, verifica d'ambiente e bundle della dashboard in un container Linux.
FROM node:24.22.3-bookworm-slim

WORKDIR /app
RUN chown node:node /app
USER node

# Solo manifest e lockfile, per riusare la cache quando cambia il codice.
COPY --chown=node:node package.json package-lock.json .npmrc ./
COPY --chown=node:node packages/node/package.json packages/node/
COPY --chown=node:node packages/dashboard/package.json packages/dashboard/
RUN npm ci --no-audit --no-fund

COPY --chown=node:node tsconfig.base.json ./
COPY --chown=node:node packages/ packages/
COPY --chown=node:node documentazione/specifiche/vettori_p04.json documentazione/specifiche/

CMD ["npm", "run", "verifica"]
