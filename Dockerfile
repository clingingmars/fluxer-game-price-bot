FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm install --omit=dev
COPY src ./src

ENV NODE_ENV=production
ENV DATA_DIR=/data

RUN mkdir -p /data && chown -R node:node /app /data

USER node
CMD ["node", "src/index.js"]
