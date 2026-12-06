# BlitzMaker — one-command reproducible build & evaluation.
# Zero third-party runtime dependencies: the only pinned input is the base image.
FROM node:22.11.0-alpine3.20

ENV NODE_ENV=production \
    TZ=Asia/Kolkata
WORKDIR /app

COPY package.json package-lock.json .nvmrc ./
RUN npm ci --ignore-scripts --omit=dev

COPY src/mm ./src/mm
COPY src/bench ./src/bench
COPY tests ./tests

RUN mkdir -p results && addgroup -S app && adduser -S app -G app && chown -R app:app /app
USER app

# 1) invariant + unit + adversarial test-suite  2) full out-of-sample benchmark
# Typical wall time: ~25 s on a laptop core (budget: 3 minutes).
CMD ["sh", "-c", "node --test tests/*.test.js && node src/bench/run.js"]
