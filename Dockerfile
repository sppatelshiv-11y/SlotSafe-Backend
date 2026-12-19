FROM node:22-bookworm-slim AS base
WORKDIR /app
COPY package*.json ./

FROM base AS test
RUN npm ci --no-audit --no-fund
COPY --chown=node:node . .
USER node
CMD ["npm","test"]

FROM base AS runtime
RUN npm ci --omit=dev --no-audit --no-fund
COPY --chown=node:node . .
RUN chown node:node /app
USER node
EXPOSE 5000
CMD ["npm","start"]
