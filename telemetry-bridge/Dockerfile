FROM node:22-alpine
WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund && chown -R node:node /app

COPY --chown=node:node bridge.mjs ./

USER node
CMD ["node", "bridge.mjs"]
