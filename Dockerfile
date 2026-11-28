FROM node:22-bookworm-slim

WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev

COPY src ./src

# Persistent data (guarded channel, hours, records): mount a volume here.
ENV NODE_ENV=production \
    DATA_DIR=/app/data
RUN mkdir -p /app/data && chown node:node /app/data
USER node

CMD ["node", "src/index.js"]
