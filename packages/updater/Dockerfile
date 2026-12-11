# Veqsio updater: the only container that talks to Docker. Not part of the default stack: see docker-compose.updater.yml.
FROM oven/bun:1-alpine
RUN apk add --no-cache docker-cli docker-cli-compose
WORKDIR /app
COPY packages/updater/package.json packages/updater/package.json
COPY packages/updater/src packages/updater/src
USER root
EXPOSE 3050
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:3050/healthz || exit 1
CMD ["bun", "packages/updater/src/index.ts"]
