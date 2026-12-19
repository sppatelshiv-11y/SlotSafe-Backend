FROM node:22-bookworm-slim AS ui-build
WORKDIR /ui
COPY frontend/package*.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

FROM node:22-bookworm-slim AS base
WORKDIR /app
COPY package*.json ./

FROM base AS test
RUN npm ci --no-audit --no-fund
COPY --chown=node:node . .
COPY --from=ui-build --chown=node:node /ui/dist ./frontend/dist
USER node
CMD ["npm","test"]

FROM base AS runtime
RUN npm ci --omit=dev --no-audit --no-fund
COPY --chown=node:node . .
COPY --from=ui-build --chown=node:node /ui/dist ./frontend/dist
RUN chown node:node /app
USER node
EXPOSE 5000
CMD ["npm","start"]
