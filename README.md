<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/veqsio-logo-dark.png">
    <img src="docs/assets/veqsio-logo-light.png" alt="Veqsio" width="360">
  </picture>
</p>

<p align="center">
  <b>Open-source, self-hosted work management.</b><br>
  Plan sprints, support customers and automate workflows on your own infrastructure.<br>
  An alternative to Jira Software and Jira Service Management, with migration from Jira.
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-blue"></a>
  <a href="https://github.com/workizon/veqsio/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/workizon/veqsio?label=release"></a>
  <a href="https://github.com/workizon/veqsio/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/workizon/veqsio/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://demo.veqsio.com"><img alt="Live demo" src="https://img.shields.io/badge/demo-demo.veqsio.com-2F6BFF"></a>
  <a href="https://veqsio.com/docs/"><img alt="Documentation" src="https://img.shields.io/badge/docs-veqsio.com-38BDF8"></a>
</p>

<p align="center">
  <a href="https://demo.veqsio.com"><b>Live demo</b></a> &middot;
  <a href="https://cloud.veqsio.com/register"><b>Veqsio Cloud</b></a> &middot;
  <a href="https://veqsio.com/docs/">Documentation</a> &middot;
  <a href="#install-on-a-server-one-command">Install</a> &middot;
  <a href="docs/jira-parity.md">Compared with Jira</a> &middot;
  <a href="https://veqsio.com/pricing">Pricing</a>
</p>

<p align="center">
  If Veqsio is useful to you, a ⭐ on GitHub helps other teams find it.
</p>

<p align="center">
  <a href="https://demo.veqsio.com">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/board-dark.webp">
      <img src="docs/screenshots/board.webp" alt="Veqsio Scrum board with To Do, In Progress and Done columns" width="900">
    </picture>
  </a>
</p>

## Why Veqsio

- **Your data, your server.** Install it on a clean Linux server with one command; PostgreSQL and Valkey stay private and your issues are stored on your server. Data goes out only through what you connect (for example an external AI provider, e-mail, webhooks or integrations) and the anonymous usage count, which you can switch off. With an AI feature enabled, the text it needs is sent to the provider you configured; a self-hosted model keeps it in your network.
- **Familiar if you come from Jira.** JQL search, workflows, boards, sprints, a Jira-compatible REST API (v2 endpoints) and a live import from Jira Cloud, Server and Data Center that keeps your issue keys.
- **Service desk included.** Customer portal, request types, queues and SLAs are part of the community edition.
- **A free core.** AGPL-3.0 with no limit on users, projects or issues. Paid modules (Timesheets, Plans, ITSM, Assets/CMDB) and the Enterprise identity features (SAML, OpenID Connect, SCIM, LDAP) are licensed separately, and open-source projects get all of them free ([Veqsio for Open Source](#veqsio-for-open-source)).
- **Thirteen interface languages:** English, Deutsch, Español, Français, Português (Brasil), Русский, 简体中文, 日本語, Italiano, Polski, 한국어, Türkçe and हिन्दी; e-mails are sent in the recipient's language.

## What you can do

| Area | Included |
| --- | --- |
| **Work management** | Projects, Scrum and Kanban boards, backlog and sprints, workflow designer, automation, JQL, dashboards and agile reports, roadmap, planning poker, team wiki with live co-editing |
| **Service desk** | Customer portal, request types, queues, SLAs, approvals |
| **Migration** | Live import from Jira Cloud, Server and Data Center that keeps issue keys; imports from other tools |
| **Administration** | Permission schemes, access reviews, audit log, backups and restore checks, metrics, multi-node operation |
| **Extensibility** | Jira-compatible REST API, webhooks, Git and chat integrations, plug-ins, MCP server, AI agents |

The complete list: [docs/features.md](docs/features.md).

| | |
| --- | --- |
| **Backlog and sprint planning**<br>![Backlog](docs/screenshots/backlog.webp) | **Dashboards**<br>![Dashboard](docs/screenshots/dashboard.webp) |
| **Service desk queues with live SLA timers**<br>![Service desk queues](docs/screenshots/servicedesk-queues.webp) | **Workflow designer**<br>![Workflow designer](docs/screenshots/workflow-designer.webp) |

[More screenshots](docs/features.md#screenshots).

## AI and customer signals

- **Ask Veqsio:** describe the issues you want in plain language. Results are limited to what you may browse.
- **Sprint suggestions and backlog insights:** proposed issues for the next sprint, with a reason for each.
- **Issue assist:** thread summaries, triage suggestions, release notes, similar issues.
- **Backlog Doctor:** a weekly report of stale, unassigned, unprioritised and duplicate-looking issues. Works without a model.
- **Customer Signal Intelligence:** which open issues affect the most customers, and which customers are at risk. Works without a model.

Model-backed features are off until an administrator configures a provider: a self-hosted model (Ollama, vLLM, LM Studio) or an API provider. An external provider receives the data needed for the request. Natural-language search, issue summaries, triage, sprint suggestions, automation rule drafts and release notes have been tried with `gpt-oss-120b` on Groq; other models and providers have not been tried yet. Details: [AI features](https://veqsio.com/docs/ai) and [setup](docs/features.md#ai-assist-setup).

## Editions

| | Community | Paid |
| --- | :---: | :---: |
| Unlimited users, projects and issues | yes | per licence |
| Boards, sprints, workflows, JQL, reports, wiki | yes | yes |
| Service desk with portal and SLAs | yes | yes |
| Jira import, REST API, AI features | yes | yes |
| Timesheets, Plans, ITSM, Assets/CMDB modules | | yes |
| Microsoft Entra ID sign-in | yes | yes |
| SAML, generic OpenID Connect, SCIM, LDAP | | Enterprise |
| Issue security levels, audit export and retention, IP allow-list | | Enterprise |

Open-source projects get the paid features free ([Veqsio for Open Source](#veqsio-for-open-source)). Prices: [veqsio.com/pricing](https://veqsio.com/pricing).

## Performance

Measured on one server (AMD Ryzen 9 3900) with 100,000 issues and 1,001 users, one action per user every 5 seconds, no errors in any run:

| Concurrent users | API processes | Requests/s | Median | 95th percentile |
|---|---|---|---|---|
| 500 | 1 | 150 | 22 ms | 121 ms |
| 1,000 | 2 | 292 | 62 ms | 344 ms |

Treat these as a best case: the load generator ran on the same machine, so there is no network latency. Issue security levels cost a lot of throughput (in the same test, 1,000 users with two processes dropped from 287 to 121 requests/s). Setup, limits and sizing: [Performance & sizing](https://veqsio.com/docs/performance).

## Try it

- **Online:** [demo.veqsio.com](https://demo.veqsio.com) is open to everyone (the sign-in page shows the demo account) and is reset on a schedule.
- **On your own server** (clean Ubuntu, Debian or Rocky Linux, about 2 GB RAM):

  ```bash
  curl -fsSL https://raw.githubusercontent.com/workizon/veqsio/main/install.sh | sudo bash
  ```

  The installer sends a once-a-day anonymous usage count; switch it off with `--no-telemetry` ([what is sent](docs/telemetry.md)). All options and tested platforms: [Install on a server](#install-on-a-server-one-command).

Veqsio is developed and maintained by [Workizon Ltd](https://workizon.ltd) together with the open-source community. Status: active development.

## Install on a server (one command)

On a clean Ubuntu, Debian or RHEL-family server (x86_64 or arm64, about 2 GB RAM, 10 GB disk, ports 80/443 open):

```bash
curl -fsSL https://raw.githubusercontent.com/workizon/veqsio/main/install.sh | sudo bash
```

With your own domain, the installer also gets and renews a Let's Encrypt certificate (the DNS record must already point at the server):

```bash
curl -fsSL https://raw.githubusercontent.com/workizon/veqsio/main/install.sh \
  | sudo bash -s -- --domain support.example.com --email admin@example.com
```

The installer detects the OS, installs git, Docker and the Compose plugin if they are missing, downloads Veqsio to `/opt/veqsio`, generates all secrets, builds the images, applies the database migrations, creates the first administrator (random password, printed once) and starts PostgreSQL, Redis, the API, the web app and Caddy. Only Caddy listens on a public port; databases are never exposed.

Run it again to **upgrade** (the database is dumped to `/opt/veqsio/backups` first; existing secrets are kept). Useful options: `--dir`, `--ref <branch|tag>`, `--http-port`, `--https-port`, `--admin-email`, `--admin-password`, `--license-key` (Enterprise licence), `--demo-data` (sample data for a demo or trial; on a terminal the installer also asks, default no), `--swap` (adds swap on small servers), `--no-telemetry` (see below), `--update-source`, `--dry-run`. `./install.sh --help` lists everything. If you cloned the repository, run `sudo ./install.sh` from the checkout.

**Usage statistics.** Once a day a self-hosted Veqsio sends the project an anonymous count: a random id, the version, the edition, how it is deployed and a rough range of users. No names, e-mail addresses, host names or content. It is on by default, the installer prints this at the end, and you can switch it off with `--no-telemetry`, `VEQSIO_TELEMETRY=off` in `.env`, or under Administration, Instance settings, Updates. Exactly what is sent: [`docs/telemetry.md`](docs/telemetry.md). Veqsio Cloud and the public demo never send it.

**Redis became Valkey.** The Compose files use Valkey 8 (BSD-licensed, protocol-compatible) with a new `valkey_data` volume; people sign in once more after upgrading from 1.2.0 or earlier.

After the first sign-in: change the administrator password, configure the mail server (Admin > System), and read [docs/deployment.md](docs/deployment.md) for backups, monitoring and object storage. The installer script itself is covered by offline checks (`scripts/test-installer.sh`).

**Tested platforms.** The installer was run end to end on clean servers (2 vCPU, 4 GB RAM, x86_64, plain HTTP on the server IP, `--swap`) on 2026-11-13:

| OS | Result |
|---|---|
| Ubuntu 24.04 | passed |
| Debian 12 | passed |
| Rocky Linux 9.8 | passed (the RHEL family is installed from the Docker CE repository for RHEL 9) |

On each one the install, a re-run (secrets kept, database backed up first), a reboot (all containers restart by themselves), the `/health`, `/login` and sign-in checks, the published ports (only 22, 80 and 443) and creating and reading an issue through the API passed. A first install builds the images on the server and takes about 5 minutes.

**Not tested yet:** arm64, Ubuntu 22.04, a custom domain with Let's Encrypt, `--demo-data` on a fresh server, upgrading from an older release, AlmaLinux, CentOS Stream, Fedora and Amazon Linux (they are accepted by the installer but have not been run).

## Stack

Bun + Hono API, Next.js 15 web app, Drizzle ORM, PostgreSQL 15+, Valkey 8 (or another Redis-compatible server).

```
packages/
  api/     Hono REST API (Bun)
  web/     Next.js frontend
  db/      Drizzle schema, migrations, seed
  shared/  shared types
docs/      design specs, plans, deployment guide, todo
```

## Quick start (development)

Requirements: [Bun](https://bun.sh) 1.1+, Docker (for PostgreSQL and Redis).

```bash
cp .env.example .env
docker compose up -d
bun install
```

Create the schema and seed demo data:

```bash
cd packages/db && bun migrate.ts && bun seed.ts
```

Run the API and the web app (in two terminals):

```bash
cd packages/api && bun run dev
```

```bash
cd packages/web && bun run dev
```

Optional demo data for a public demo or the screenshots above: 10 extra users, 4 projects (scrum and kanban) with about 85 issues, epics, sprints (closed, active, future), versions, components, labels, comments, worklogs, links, saved filters and two dashboards. It is deterministic, only adds rows and refuses to run on a database that already has issues. All demo users share the password `demo12345` (set `DEMO_PASSWORD` to change it); never run it on production data.

```bash
cd packages/db && bun run seed:demo
# optional, needs the API running: adds an IT service desk with 10 customer requests
API_URL=http://localhost:3040 bun scripts/demo/seed-servicedesk.ts
```

Open http://localhost:3001 and sign in with the seeded administrator (`admin` / `admin123`). **Change this password immediately on any shared environment.**

## Tests

The API tests need PostgreSQL and use in-memory Redis:

```bash
cd packages/api
REDIS_URL=memory: \
TEST_DATABASE_URL=postgresql://veqsio:veqsio@localhost:5460/veqsio_test \
DATABASE_URL=postgresql://veqsio:veqsio@localhost:5460/veqsio_test \
bun test src/**/*.test.ts tests/integration/all.test.ts
```

Create the `veqsio_test` database and apply the migrations to it (`DATABASE_URL=... bun migrate.ts` in `packages/db`) before the first run. Use `REDIS_URL=memory:` so the suite does not share Redis with anything else. End-to-end tests: `cd packages/web && npx playwright test`.

## Migrating from Jira

| Source | Where | Notes |
| --- | --- | --- |
| Jira Data Center XML backup | Admin → Import from other tools → Jira backup file | dry-run, conflict resolution, pause/resume |
| Live Jira (Cloud or Server/DC) | Admin → Import from other tools → Jira (live, REST) | API token / PAT; projects, issues, comments, worklogs, links, attachments, history, custom fields, boards, sprints; re-runnable |
| CSV (Jira export compatible) | Admin → Import from other tools → CSV file | column mapping, validation before import |
| Linear, Asana, ClickUp, JSON file | Admin → Import from other tools | token or file; preview first, then one click; see [docs/migration-other-tools.md](docs/migration-other-tools.md) |
| Redmine | Admin → Import from other tools → Redmine | API key; preview first; see [docs/migration-redmine.md](docs/migration-redmine.md) |
| Confluence space (XML export), XWiki (XAR) | Admin → Import from other tools → Confluence and XWiki (Pages) | file; preview first; page tree, formatting, tables, code, panels, pictures; see [docs/migration-wiki.md](docs/migration-wiki.md) |

Enter the Jira URL and a token, press **Import everything now**, and keep pulling changes with **Sync changes from Jira** until you switch teams over. Workflows are migrated too: real workflows are read from Jira Cloud when available, otherwise a workflow per project and issue type is inferred from the status history of the imported issues (conditions, validators and post-functions are not carried over). A workflow scheme is created per project and only assigned if the project has none yet. Not migrated yet: permission and notification schemes (configure them in the admin screens or use the XML backup import). Credentials entered for the REST import are used only for the running import and are never stored.

## Service Desk

Create a service desk project at `/servicedesk/new` (pick a template, optionally create the backing project, choose public signup or invited customers; or use `POST /rest/servicedeskapi/servicedesk`), then configure it under `/servicedesk/<id>/settings`: details, request types with a visual form builder (field types, conditional fields, validation, mapping to issue fields, internal-only fields, live preview), portal groups, customers and organizations, queues and knowledge base. Share `/portal/<slug>` with customers. Set `publicSignup` to let any signed-in user raise requests. Agents work from `/servicedesk` (queues with live SLA timers, reports) and can leave internal notes that customers never see; SLA breaches trigger an email to the assignee and a `sla.breached` webhook.

**SLAs and calendars.** Desk admins configure calendars at `/servicedesk/<id>/calendars` (time zone, several working intervals per weekday, holidays, a "test your calendar" due-time calculator; "24/7" and "Sample 9-5 Calendar" are built in) and SLA metrics at `/servicedesk/<id>/sla`: when the clock starts, pauses and stops (issue created, status entered/exited, public comment by customer or agent, resolution, assignee, priority, "Waiting for customer"), optional restart, and an ordered goal table (priority / issue type / request type / JQL, duration like `4h 30m`, calendar) ending in "All remaining issues". SLAs created before calendars existed keep working unchanged.

**Email channel.** Desk admins can enable an inbound email channel at `/servicedesk/<id>/email`. Point a mail gateway (Mailgun, SendGrid, Postmark or a forwarder script) at `POST /rest/servicedeskapi/inbound-email/<slug>` with the header `X-Veqsio-Inbound-Secret` (shown once, rotatable) and a JSON body `{ messageId, from, subject, text, headers? }`. New emails become requests via the default request type; replies with the request key in the subject (`Re: [ABC-123] ...`) from the requester or a participant become public comments. Quoted text and signatures are stripped, auto-replies and duplicate message ids are ignored, and unknown senders only get an account when public signup is on. **Sender and aliases.** On the same page a desk can get its own From name and address, or its own SMTP server (the password is stored encrypted; "Send test e-mail" checks it); without it the desk uses the instance mail settings. Extra addresses that reach the polled mailbox (matched on To, Cc, Delivered-To and X-Original-To) create requests of a chosen request type.

## Deployment

See [`docs/deployment.md`](docs/deployment.md) and `docker-compose.prod.yml`.

## License

Veqsio is developed and maintained by **[Workizon Ltd](https://workizon.ltd)**, which is the licensor and the contracting party for the CLA, the commercial licence and the trademark.

- **Community edition:** [AGPL-3.0](LICENSE). Free to use, modify and self-host, including commercially. If you modify Veqsio and offer it to others over a network, you must publish your modifications under the same licence.
- **Enterprise features and paid modules** (Timesheets, Plans, ITSM, Assets/CMDB and more) are **not part of this repository**. They are delivered separately to licence holders under the Veqsio Enterprise License and are unlocked by an offline licence key; the licence verification code in this repository is AGPL. Your data always stays readable when a licence ends.
- **Commercial licence** for organisations that cannot use the AGPL: see [COMMERCIAL-LICENSE.md](COMMERCIAL-LICENSE.md).
- The name and logo are trademarks: see [TRADEMARK.md](TRADEMARK.md). External contributions are not open yet (see [Contributing](#contributing)).

Which features are free and which need a licence: [docs/editions-and-switches.md](docs/editions-and-switches.md).

## Veqsio for Open Source

Open-source projects get every paid feature, including the Enterprise modules, free for the project's own work (unlimited users, renewed yearly). Conditions and how to apply: [`docs/open-source-program.md`](docs/open-source-program.md) and https://veqsio.com/docs/open-source-program.

## Contributing

**External pull requests are not accepted yet** while the Contributor License Agreement is being finalised. Bug reports and feature ideas are welcome in [GitHub Issues](https://github.com/workizon/veqsio/issues); support and private questions go by e-mail (see [veqsio.com/sla](https://veqsio.com/sla)). See [`CONTRIBUTING.md`](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md). Security: see [`SECURITY.md`](SECURITY.md) (report vulnerabilities privately) and [`docs/security.md`](docs/security.md) for the security model.

## Enterprise SSO & provisioning

Besides Microsoft Entra ID, with an Enterprise licence any OpenID Connect provider (Okta, Keycloak, Google Workspace, Auth0, Authentik) can be configured under Admin > OIDC, with PKCE, domain restrictions, optional auto-provisioning, group sync and an enforce-SSO switch. Client secrets are encrypted at rest: set `SECRETS_ENCRYPTION_KEY` (`openssl rand -base64 32`), which is mandatory in production. SCIM 2.0 (Enterprise; `/scim/v2`, Users and Groups, authenticated by a dedicated token from Admin > SCIM) lets your identity provider create, update and deactivate accounts; deprovisioning also revokes sessions and API tokens. Personal access tokens have scopes (`read:*`, `write:issues`, `admin`, ...) and always expire (default 90 days, max 365). Details and the threat model are in [docs/security.md](docs/security.md).

## Plugins

Veqsio is extended by out-of-process plugins: external HTTP services described by a manifest. Veqsio sends them HMAC-signed webhook events (with retries and a circuit breaker), they call the REST API with a scoped token that an administrator grants explicitly, and they can show declarative panels in sandboxed iframes on the issue page. Third-party code never runs inside the API. Install and manage plugins under Admin > Plugins; the manifest reference, signature verification snippets (JS and Python) and security model are in [docs/plugins.md](docs/plugins.md), with a ~60 line example in [`examples/hello-plugin`](examples/hello-plugin).

