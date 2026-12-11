# Veqsio Helm chart

Deploys Veqsio on Kubernetes: API replicas (`VEQSIO_ROLE=web`), one background worker (`VEQSIO_ROLE=worker`), the Next.js web app, an Ingress and a migration Job that runs before every install and upgrade.

**Status: written but not rendered or installed.** `helm lint`, `helm template` and a real cluster install have not been run (no Helm binary or cluster in the build environment). Run `helm lint` and `helm template` first and treat the first install as a rehearsal on a copy.

## You provide
- PostgreSQL 15+ and Redis/Valkey (managed services or operators). They are not part of the chart.
- S3-compatible object storage (`storage.type: s3|r2`). `mock` (local disk) does not work with several replicas.
- Images built from `packages/api/Dockerfile` and `packages/web/Dockerfile` (build from the repository root) and pushed to your registry; set `image.api`, `image.web`, `image.tag` (a digest `sha256:...` is accepted).

## Install
```
helm install veqsio deploy/helm/veqsio -n veqsio --create-namespace \
  --set publicUrl=https://veqsio.example.com --set ingress.host=veqsio.example.com \
  --set secrets.databaseUrl='postgresql://veqsio:PASS@db:5432/veqsio' \
  --set secrets.redisUrl='redis://redis:6379' \
  --set secrets.secretsEncryptionKey="$(openssl rand -hex 32)" \
  --set storage.endpoint=https://s3.example.com --set secrets.storageAccessKeyId=... --set secrets.storageSecretAccessKey=...
```
Better: keep the secrets in your own Secret (`existingSecret`) or a secret manager. **Save `SECRETS_ENCRYPTION_KEY`**: it is the same on every pod and cannot be changed afterwards.

## Upgrade
`helm upgrade veqsio deploy/helm/veqsio -n veqsio --set image.tag=NEW`. The migration Job (Helm hook) runs once first; migrations are additive, so old pods keep working during the rolling update (`maxUnavailable: 0`). Back up the database before upgrading. The admin "Upgrade" button is for Docker Compose installs and is not used on Kubernetes.

## Design notes
- Ingress routes `/rest`, `/scim`, `/auth`, `/ws`, `/health` to the API and everything else to web. WebSockets need long timeouts (the default annotations are for ingress-nginx; set the equivalents for other controllers).
- Readiness uses `/ready` (database, Redis, schema, not draining), liveness `/health`. `terminationGracePeriodSeconds: 40` covers the graceful drain.
- The worker runs jobs; they are lock-protected, so extra workers never double-run, but one is enough.
- `/metrics` is not routed through the Ingress; scrape pods on the cluster network with `secrets.metricsToken`.
- Jira/XML imports keep their upload on the pod that received it (`MIGRATION_UPLOAD_DIR`); see [multi-node](../../../docs/multi-node.md).

See [docs/multi-node.md](../../../docs/multi-node.md) for the full list of what is shared between nodes and the verification checklist.
