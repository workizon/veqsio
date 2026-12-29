# Veqsio Helm chart

Deploys Veqsio on Kubernetes: API replicas (`VEQSIO_ROLE=web`), one background worker (`VEQSIO_ROLE=worker`), the Next.js web app, an Ingress and a migration Job that runs before every install and upgrade.

**Status: installed and tested once, on a single-node throwaway cluster (kind, Kubernetes 1.37, Helm 4.3, ingress-nginx 1.15.1 with a self-signed certificate, PostgreSQL 15, Valkey 8, SeaweedFS as the S3 store, locally built images).** What was checked: install with the migration hook and first administrator; all pods Ready; sign-in, project, issue and comments through the Ingress; a 3 MiB attachment uploaded and downloaded through its signed URL (byte-identical) and a 20 MiB upload; `/ws` live events across both API pods, an idle socket kept past 60 s, and the `/ws/collab` handshake; worker jobs running; `helm upgrade` with a new image tag and with a changed secret; deleting API pods one at a time without failed requests; an install with `existingSecret`. **Not tested:** a multi-node cluster or node failure, managed PostgreSQL/Valkey/S3, TLS to them, cert-manager, other ingress controllers, autoscaling under load (the HPA was only created; it needs metrics-server), SMTP, a schema-changing upgrade, `helm rollback`, load. Treat your first install as a rehearsal on a copy.

## You provide
- PostgreSQL 15+ and Redis/Valkey (managed services or operators). They are not part of the chart.
- S3-compatible object storage (`storage.type: s3|r2`) with the bucket already created. `mock` (local disk) does not work with several replicas. Downloads redirect the browser to a signed URL on `storage.endpoint`, so **users' browsers must reach that address** (an in-cluster Service name only works inside the cluster).
- An ingress controller, and a TLS certificate if you enable `ingress.tls`.
- **Images. No public images are published**: the default `ghcr.io/veqsio/...` names in `values.yaml` are placeholders. Build both from the repository root, push them to your registry and set `image.api`, `image.web`, `image.tag` (a digest `sha256:...` is accepted, but one value serves both images, so use a tag unless the digests match):
```
docker build -f packages/api/Dockerfile -t registry.example.com/veqsio-api:1.0 .
docker build -f packages/web/Dockerfile -t registry.example.com/veqsio-web:1.0 .
```

## Install
Put your settings in a values file of your own (`my-values.yaml`: `image`, `publicUrl`, `ingress`, `storage`, `secrets`, `admin`) and keep it private, or use `existingSecret`:
```
helm install veqsio deploy/helm/veqsio -n veqsio --create-namespace -f my-values.yaml \
  --set secrets.databaseUrl='postgresql://veqsio:PASS@db:5432/veqsio' \
  --set secrets.redisUrl='redis://redis:6379' \
  --set secrets.secretsEncryptionKey="$(openssl rand -hex 32)" \
  --set secrets.storageAccessKeyId=... --set secrets.storageSecretAccessKey=... \
  --set admin.password='a-long-password-of-your-own'
```
**First administrator.** On an empty database the migration Job creates the base data, a `DEMO` project and the user `admin` with `admin.password` (e-mail `admin.email`). Without a password the Job, and so the install, fails: `kubectl -n veqsio logs job/veqsio-migrate`, then `helm uninstall` and install again. With `existingSecret`, put `ADMIN_PASSWORD` (optionally `ADMIN_EMAIL`) into that Secret. The password is not used again once users exist; change it after the first sign-in.

**Save `SECRETS_ENCRYPTION_KEY`**: it is the same on every pod and cannot be changed afterwards. The chart-managed Secret (`<release>-secrets`) stays after `helm uninstall`.

## Upgrade
Back up the database, then
```
helm upgrade veqsio deploy/helm/veqsio -n veqsio --reset-then-reuse-values --set image.tag=NEW
```
(or pass all your values again with `-f`; a bare `--set` without either drops the earlier settings and the upgrade fails). The migration Job (Helm hook) runs first; migrations are additive, so old pods keep working during the rolling update (`maxUnavailable: 0`). Pods restart by themselves when a value of the chart-managed Secret changes; with `existingSecret` run `kubectl rollout restart deployment`. The admin "Upgrade" button is for Docker Compose installs and is not used on Kubernetes.

## Design notes
- Ingress routes `/rest`, `/scim`, `/auth`, `/ws`, `/health` to the API and everything else to web. WebSockets need long timeouts (the default annotations are for ingress-nginx; set the equivalents for other controllers).
- Readiness uses `/ready` (database, Redis, schema, not draining), liveness `/health`. `terminationGracePeriodSeconds: 40` covers the graceful drain.
- The worker runs jobs; they are lock-protected, so extra workers never double-run, but one is enough.
- `/metrics` is not routed through the Ingress; scrape pods on the cluster network with `secrets.metricsToken`.
- Jira/XML imports keep their upload on the pod that received it (`MIGRATION_UPLOAD_DIR`); see [multi-node](../../../docs/multi-node.md).

See [docs/multi-node.md](../../../docs/multi-node.md) for the full list of what is shared between nodes and the verification checklist.
