# Build context: <repo>/src  (see platform/docker-compose.yml) so the
# market-making engine (src/mm) can be bundled next to the API server.
FROM node:22.11.0-alpine3.20
WORKDIR /app

# Sharp needs these for its prebuilt binaries on alpine
RUN apk add --no-cache vips-dev

COPY platform/backend/package*.json ./
RUN npm ci --omit=dev

COPY platform/backend/ ./
COPY mm ./mm
RUN mkdir -p uploads

EXPOSE 5000
CMD ["node", "server.js"]
