# Upgrading from the administration

Administration > Licence > Version shows the installed version and, when the signed release list has a newer one, **Back up and upgrade to X**. The button needs the separate **updater service**; without it the panel says so and the usual way (`git pull` and `deploy.sh`, see [deployment.md](deployment.md)) still works.

## What happens

1. The API checks the version is in the signed release list (`VEQSIO_RELEASES_URL`, Ed25519 signature), is newer than the installed one, does not need an intermediate version, and lists container images pinned by digest. Anything else is refused.
2. Maintenance mode is switched on (everybody except system administrators gets a "back soon" answer).
3. The API sends a signed request to the updater (HMAC-SHA256 over timestamp and body with a shared secret, valid for two minutes).
4. The updater: records the images running now, makes a **verified** database dump in `backups/` (custom format, read back with `pg_restore --list`), pulls the new images **by digest**, runs the database migrations from the new image, writes a compose override with the new images and starts `api` and `web`, then waits until `/rest/api/2/serverInfo` answers with the new version.
5. If the new version does not become healthy, the updater starts the previous images again. The database is **not** restored automatically: migrations only move forward and a restore would lose everything written since the backup. The result names the dump so an administrator decides.
6. The result (success, failed, rolled back, rollback failed) is written to the audit log (`update.start`, `update.succeeded`, `update.failed`, ...) and maintenance mode is switched off by the first API that sees the upgrade finished (the API restarts in the middle of an upgrade).

## Why a separate service

The updater needs the Docker socket, which is root on the host. The API is the part of Veqsio that faces users, so it never gets the socket: it can only ask. The updater accepts only signed requests, only images from one registry prefix, only digests (never a movable tag like `latest`), and runs programs with argument lists, never through a shell. Keep it off public networks (no published port).

## Setting it up

1. Release list: the manifest gains an `images` object per release (`{"api": "registry/path@sha256:...", "web": "..."}`). A release without it can only be installed by hand. See `updates/releases.ts` for the format.
2. Set on the API: `VEQSIO_UPDATER_URL=http://updater:3050` and `VEQSIO_UPDATER_SECRET=<32+ random characters>`.
3. Start the updater: `docker compose -f docker-compose.prod.yml -f docker-compose.updater.yml up -d updater` with `VEQSIO_UPDATER_SECRET` and `VEQSIO_UPDATER_REGISTRY` (for example `ghcr.io/veqsio/`) in `.env`.
4. The compose project must be mounted where the updater expects it (`/srv/veqsio` in `docker-compose.updater.yml`) so it can run `docker compose` against the same files and containers (`veqsio-api`, `veqsio-web`, `veqsio-postgres`).

## Status of this feature

Written and tested **without a real host**: the sequence, the rollback decisions, the request signing and the HTTP surface have unit tests against a fake Docker (`packages/updater/src`, `packages/api/src/updates`), and the administration panel was checked in a browser against the real updater code with a simulated host. It has **not** been run against real Docker, real registry images or a real migration. Before relying on it: publish images, put their digests into the signed manifest, and rehearse an upgrade and a rollback on a copy of the installation. Kubernetes installations upgrade through their own tooling (Helm or GitOps), not this button.
