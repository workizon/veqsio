# Features

Everything below is implemented. Items marked "Enterprise module" are paid modules that are **not part of this
repository** (see [License](../README.md#license)); the rest is in this repository under the AGPL. The comparison with Jira is in
[`docs/jira-parity.md`](jira-parity.md).

### Work management
- **Projects and issues:** issue types (incl. sub-tasks and epics), statuses with categories, priorities, resolutions, labels, components, versions (fix/affects), issue links, watchers, votes, attachments (with thumbnails and signed URLs), change history, clone and move, bulk operations, CSV export, per-project issue keys.
- **Custom fields** (text, number, date, user, select, multi-select, checkbox, URL) with contexts, field configurations, screens and screen schemes.
- **Story points and time tracking:** story points on issues, original/remaining estimates, worklogs with reports.
- **Issue view like Jira:** status button with every workflow transition, resolve dialog, details panel, inline editing, child issues, linked issues, keyboard shortcuts, quick operations.
- **Issue list panel (like Jira):** the page of an issue shows the list you came from on the left (or the project's latest issues), with a searchable "Order by" menu and a collapse button, and the project menu beside it, also collapsible.
- **Create issue dialog:** a Jira-style window (labels on the left, reporter, attachments by drag and drop, "Assign to me", "Create another") whose fields follow the project: its issue types, priorities, components and **custom fields by type, project and context**; "Configure fields" hides the ones you do not use.
- **Custom fields on the issue view:** shown and editable in the details panel, for the project and issue type of the issue.
- **Move with a workflow check:** moving an issue to another project checks the issue type, the workflow (and asks for a status when the current one does not exist there), custom fields, components, versions, sprints and the security level, and shows the result before anything changes ([docs/moving-issues.md](moving-issues.md)).
- **Tables:** click a Name/Summary header to sort, drag a column border to resize (remembered per table); lists that can hold many rows (groups, users, group members) page and search on the server.
- **Dashboards:** 20+ gadget kinds including number tiles, charts, workload, two-dimensional tables, heat map, sprint and flow charts, service desk gadgets and notes; choose a **default dashboard** that opens first after sign-in.
- **Rich text:** Markdown editor with preview, @mentions, task lists, paste of tables and formatted text from Excel/Sheets/Jira/web pages (converted to Markdown tables), paste of screenshots, Jira wiki markup rendered safely, threaded comments.
- **Workflows:** visual workflow designer with transitions, conditions, validators and post-functions; workflow schemes; transition screens.
- **Issue history depth:** time in status per issue (Transitions tab) and an Average time in status report per project, board or sprint; description version history with diff and restore; work item type switch with preview (fields the new type lacks go into the description with a warning, status mapping, sub-task rules); workflow governance (statuses closed for new issues, workflow change history, `workflowGovernance` any / constrained) ([docs/issue-history.md](issue-history.md)).
- **Search:** JQL parser with autocomplete and validation, `LIMIT n` and relation functions (`linkedIssues`, `blockedBy`, `blocking`, `subtasksOf`, [docs/jql.md](jql.md)), relative dates, sprint/parent fields, saved and favourite filters, sharing by user/group/project/everyone, email subscriptions (daily/weekly digests), PostgreSQL full-text search.
- **Sprint automation:** completing a sprint can create the next one and carry unfinished issues over (board setting in the backlog).
- **Boards and sprints:** Kanban and Scrum boards with swimlanes, quick filters, WIP limits, drag and drop; backlog with real sprint planning (create, start, complete, move issues).
- **Initiatives, milestones and releases:** workspace-level initiatives group epics and projects with rolled-up progress (cancelled work excluded), health updates and a timeline strip, trimmed to what each viewer can browse; per-project milestones with linked issues, roadmap markers, an issue sidebar field and JQL `milestone`; a Releases page per project with progress, release notes and "Mark released" ([docs/initiatives-and-milestones.md](initiatives-and-milestones.md)).
- **Reports:** burndown, velocity, sprint report, cumulative flow, control chart, epic report (units: issues, hours or story points), plus **Roadmap** with epics, releases, dependencies and drag-to-reschedule.
- **Dashboards:** configurable gadgets (pie charts, assigned to me, filter results, activity stream, created vs resolved, average age, resolution time, sprint health).
- **Templates, recurring issues and project lifecycle:** issue templates (per project or global, summary placeholders, "Create from template" in the create dialog), recurring issues on a schedule (daily, weekdays, monthly; time zones; idempotent per slot; run log), project templates (Software, Kanban, Business, Bug tracking) and copy-settings-from-a-project with preview, project archive and restore (read-only, hidden from lists and default searches) and delete only for archived projects with typed confirmation, and a terminology option (call issues issues, work items, tickets or tasks) ([docs/templates-and-lifecycle.md](templates-and-lifecycle.md)).
- **Template marketplace:** import ready-made configuration from a signed, free catalog at [marketplace.veqsio.com](https://marketplace.veqsio.com/) (workflows, automation rules, canned responses, saved filters) or from a `.json` file. Preview first, nothing is overwritten, references are resolved by name, imported rules arrive switched off and filters arrive private. The catalog signature (Ed25519) and the hash of every file are checked before anything is shown or imported ([docs/template-marketplace.md](template-marketplace.md)).
- **Approvals:** multi-approver approvals on issues and service requests (all / any / n of m / percentage), templates per project, reminders, expiry, auto-approve rules, workflow gating and auto-transitions, customer approvers on the portal ([docs/approvals.md](approvals.md)).
- **Timesheets (Enterprise module):** Tempo-like weekly timesheets on the core worklogs, submit and approve with locking, teams with leads and approvers, accounts, billable flag and effective-dated rates, work attributes, per-cell week-grid editing, planned hours per person and week against actual, utilisation reports with CSV export, reminder emails.
- **Plans (Enterprise module):** Advanced-Roadmaps-like planning: cross-project plans (projects, boards, filters) with sharing and per-viewer permission trimming, a configurable hierarchy above the epic with roll-ups, a timeline with sprints, releases and dependency warnings, team capacity versus load, what-if scenarios that can be applied to the real issues with per-issue results, and Auto-schedule (earliest-deadline-first that respects Blocks dependencies and per-person capacity, saved as a scenario you review before applying).
- **ITSM (Enterprise module, [docs](https://veqsio.com/docs/itsm)):** incident, problem and change management on the service desk: impact x urgency priority matrix, acknowledge (MTTA), major incidents with stakeholder e-mail and the `incident.major` event, one incident timeline, postmortems, known errors with workarounds, scored change risk assessment, CAB and ECAB approvals on the approvals engine, a change calendar with conflict detection and maintenance windows, mandatory post-implementation review, MTTA/MTTR/volume/breach reports.
- **Assets / CMDB (Enterprise module, [docs](https://veqsio.com/docs/assets)):** schemas, types and typed attributes, objects with a lifecycle status and change history, a dependency graph (impact and needs), a query language, CSV or JSON import with a dry run, and links from objects to issues.
- **Automation:** rules with triggers, conditions and actions, execution history.
- **Notifications:** email (SMTP) with notification schemes, outgoing webhooks (HMAC-signed, retries, delivery log), browser push, and an in-app notification inbox (the bell in the header: assignments, @mentions, comments, updates and sprint events, with an unread counter).
- **Interface languages:** English, Deutsch, Español, Français, Português (Brasil), Русский, 简体中文, 日本語, Italiano, Polski, 한국어, Türkçe and हिन्दी; dates and numbers follow the chosen language.
- **Real time:** live refresh of boards and issues, presence ("also viewing") and typing indicators over authorized WebSocket channels.
- **Git integrations:** link GitHub, GitLab, Gitea, Forgejo, Bitbucket Cloud, Bitbucket Server / Data Center and Azure DevOps repositories to a project (self-hosted too); webhooks put branches, commits and pull requests on the issue by issue key, build status for GitHub, GitLab and Azure DevOps, smart commits (`PROJ-1 #comment ... #done`), create a branch from an issue, release notes per version. Forgejo and Azure DevOps have not yet been tried against a live server ([docs/git-integrations.md](git-integrations.md)).
- **Feature and module switches:** Administration → Features and modules turns Service Desk, Dashboards, Automation, Approvals, Roadmap, Time tracking, Git integrations, Integrations, Intake, Wiki / Pages, Status updates, Views and Comment reactions on or off for the whole instance (menus hide, API answers 404, data is kept), and enables/disables the installed modules.
- **Intake / triage:** per-project intake queue where submissions are not issues until accepted: accept (creates the issue), decline, snooze (returns automatically), mark duplicate, bulk actions, requester emails; sources are an in-app form, an unguessable public form (honeypot, rate limits, size limits), an inbound email webhook and the REST API (`docs/intake.md`).
- **Public projects and SEO:** projects can be made readable without signing in (read-only, no emails or internal comments, service desk excluded). Server-rendered pages with canonical URLs, Open Graph, JSON-LD, sitemap.xml and robots.txt, an indexing policy (all / search engines only / none) and `llms.txt` plus a Markdown view of every issue for LLM tools (`docs/public-projects.md`).
- **Instance settings:** password policy, attachment size and blocked file types, and an announcement banner, editable at runtime under Administration → Instance settings.
- **Relations and dependencies:** relates to, blocks, duplicates, implements and clones links that show on both issues, custom link types for administrators, and Starts before / Finishes before dependencies (one per pair, no cycles) with date-conflict warnings and arrows on the roadmap ([docs/relations-and-status-updates.md](relations-and-status-updates.md)).
- **Status groups:** Backlog, To do, In progress, Done and Cancelled; Cancelled closes an issue but is left out of progress, velocity and burndown. A status in use cannot be deleted and exactly one workflow is the default.
- **Project status updates:** On track / At risk / Off track posts with history and a badge on the project page and the projects list; per-project switch `updates`.
- **Wiki / Pages:** workspace and project pages with nesting, Markdown editor, table of contents, version history with diff and restore, comments, page locking, full-text search (also in the command palette), issue key links and "convert highlighted text to issue" with a link back ([docs/pages.md](pages.md)).
- **Comment reactions, backlog ranking, bulk create and createmeta** in the issue UI and REST API.

### Service Desk
- **Customer portal** (`/portal/<slug>`): request catalog, dynamic request forms (form builder with field types, visibility and mapping), knowledge-base suggestions while typing, my requests, comments, attachments, participants, CSAT.
- **Agent workspace:** queues with live SLA timers, internal notes hidden from customers, canned responses, SLA badges on the issue view, reports (created vs resolved, workload, CSAT, SLA compliance).
- **SLAs modelled on Jira Service Management:** calendars with time zones, working intervals and holidays; start/pause/stop conditions; goals with criteria; near-breach warnings and breach notifications (email and webhook).
- **Service desk projects from the UI:** creation wizard with templates (IT support), per-desk settings, organisations, public signup or invited customers.
- **Inbound email channel:** mail gateways post emails to a secured endpoint; new mail becomes a request, replies become public comments. Each desk can have its own sender (From address or its own SMTP server, with a test button), and extra addresses that route to request types.
- **Knowledge base:** articles, search, helpfulness votes.

### Migration from Jira
- **XML backup** (Data Center) with dry-run, conflict resolution, pause/resume.
- **Live import over REST** from Jira Cloud and Server/Data Center: projects, issues with original keys, comments, worklogs, links, sub-tasks, labels, components, versions, history, attachments, custom fields, workflows, boards with columns, sprints. One click, re-runnable, with **Sync changes from Jira** until cutover.
- **CSV import** (Jira export compatible) with column mapping and a validation dry-run.
- **Import from other tools**: live import from **Linear**, **Asana**, **ClickUp** and **Redmine** (projects, issues, history, time entries, versions, wiki) with a token or API key, plus a documented **JSON file** import. Preview (dry run) with counts and warnings, people matched by e-mail (optional placeholder users), unsupported fields reported, progress, error log and cancel, re-runnable without duplicates ([docs/migration-other-tools.md](migration-other-tools.md)).

### Administration and security
- Users, groups, project roles, global and project **permission schemes**, notification schemes, issue type / screen / field configuration / workflow schemes.
- **Project settings like Jira:** the project menu groups General, Issues, Structure, Access and Integrations; **Permissions** (grant and remove, switch scheme, permission helper), **Users and roles**, **Issue security**, **Notifications**, project **Audit log** and **Re-index** ([docs/permission-review.md](permission-review.md)).
- **Permission review for administrators:** who has access to which project, through roles, groups or directly, with findings for audits and CSV export (`/admin/permission-review`).
- **SLAs like Jira:** list of SLAs on the left; the selected one shows its start, pause and stop conditions and its goals with calendar.
- **Audit log** with filters and CSV export; **configuration health check** (`/admin/health`); backup/restore, mail server and general settings; system info.
- **Identity:** local accounts, password reset, SSO with Microsoft Entra ID (PKCE, domain restrictions, group sync, enforce-SSO), personal access tokens with scopes and expiry.
- **Administration is organised in sections** (User management, Projects, Issues, Security, Apps and integrations, Import and migration, System) with a sidebar and a home page; the gear menu follows the same grouping.
- **Who can do what:** a permission scheme grants a permission to a user, a group, a project role, the **project lead**, any logged-in user or anyone; a ready-made **role-based scheme** (Viewers, Commenters, Developers, Administrators) can be created in one click; Edit All / Delete All Worklogs for team leads ([docs/security.md](security.md)).
- **Enterprise identity (licence feature):** SAML 2.0 and generic OpenID Connect SSO, **SCIM 2.0** provisioning and LDAP / Active Directory sign-in and sync; **issue security levels** that hide issues from everyone outside the level.
- **Sign-in and sessions:** password policy, failed-sign-in lock (threshold and window), inactivity sign-out and maximum session length, all in Instance settings.
- **Custom fields:** values with colour, description and archive (a value that issues carry is archived, not deleted).
- **Configuration as code:** export and import of instance settings, switches and per-project configuration as JSON with a preview ([docs/config-as-code.md](config-as-code.md)).
- **Performance:** load-test and index tooling for 100k and 1M issues in `loadtest/` and `scripts/perf/`.
- **Security by default:** deny-by-default authorization, strict input validation, escaped notifications, rate limits, upload content sniffing, security headers, published threat model ([docs/security.md](security.md)).
- **Open core:** AGPL-3.0 community edition plus paid, licence-gated modules that are delivered separately (offline licence keys). See [License](../README.md#license).

### Progressive web app
- Installable on a phone or desktop (web app manifest with the instance name, icons), offline page when the network is down; no API data or user pages are cached.
- Browser push notifications (Web Push, VAPID keys generated per instance): assignments, @mentions, comments on issues you follow and on-call pages; turn on under Personal settings, choose which events you want and set quiet hours with your time zone (on-call pages still get through unless you switch them off).
- Swipe on the board (touch screens only): swipe a card to move it to the previous or next column; the card menu offers the same moves without gestures.
- On-call schedules with alert ingestion: rotations, overrides for leave, who is on call now, alerts from monitoring tools (deduplicated, acknowledge/close, push to the person on call).  Administration → On-call schedules.
- Teamspaces: a team, its projects and one view of its open work (Projects → Teamspaces).
- Customers linked to issues, with importance and revenue (Projects → Customers, panel on every issue).

### Extensibility and AI
- **MCP server and REST client:** a Model Context Protocol server (`packages/mcp`, stdio) lets Claude and other assistants search with JQL, read, create, comment on, assign, link and transition issues and read sprints and release notes. It talks to the REST API with a personal access token, so permissions and token scopes apply; read-only by default; user text is labelled as untrusted data. Includes a typed TypeScript client (`packages/client`) ([docs/mcp.md](mcp.md)).
- **Integrations:** per-project inbound webhooks (Grafana, GitHub Actions, scripts) with their own secret, a safe JSON-path template mapping, HMAC or shared-secret auth, rate and size limits, idempotency keys, dedup keys (repeat = comment, "resolved" = transition to done), a dry-run test and a redacted delivery log; a ready-made Sentry source (`Sentry-Hook-Signature`, level to priority); outgoing Slack (blocks), Microsoft Teams (adaptive card / MessageCard), Discord, Mattermost and Telegram notifications per project and as instance default, SSRF-guarded, encrypted, rate limited, with retries and a log. Plus **Copy as prompt** in the issue menu and a **peek view** (`?peek=KEY`) on the issue list, boards and backlog ([docs/integrations.md](integrations.md)). Zapier, Make and n8n connect through outgoing webhooks and the REST API; an n8n node and a Zapier app are included as source, unpublished ([docs/automation-platforms.md](automation-platforms.md)).
- **AI agents as users:** agent service accounts you can assign issues to and @mention, with signed webhook triggers, short-lived scoped run tokens, a per-issue run log with a Stop button, rate and loop limits ([docs/agents.md](agents.md)).
- **Plugins:** out-of-process plugins described by a manifest, signed webhook events, scoped API tokens, sandboxed iframe panels ([docs/plugins.md](plugins.md)).
- **Optional AI assist** (off by default, self-hostable models): similar-issue detection (works without any model), thread summaries, triage suggestions, release-note drafts.
- **Jira REST API v2 compatible** endpoints and Jira-style agile API.

### Operations
One-command installer for a clean server (Docker, secrets, migrations, HTTPS via Caddy, upgrades with automatic database backup), Docker Compose production stack, Nginx, Let's Encrypt scripts, Prometheus and Grafana, optional OpenTelemetry traces (OTLP/HTTP, standard `OTEL_*` variables, nothing sent unless you set an endpoint; see [docs/observability.md](observability.md)), structured JSON logs with request ids, a token-protected `/metrics` endpoint, `/health` and `/ready` probes, job heartbeats ([docs/observability.md](observability.md)), multi-node operation with `VEQSIO_ROLE` and advisory-locked jobs ([docs/multi-node.md](multi-node.md)), tested backup and restore-verification scripts ([docs/backup-and-recovery.md](backup-and-recovery.md)), an OpenAPI 3.1 REST reference at `/api-docs` ([docs/api.md](api.md)), versioned database migrations with a startup schema guard, backups, log rotation, deployment guide ([docs/deployment.md](deployment.md)).

### Public demo

`demo.veqsio.com` runs the Enterprise edition with rich seeded data (own issue types and workflow, custom fields, dashboards, service desk, screenshots), is reset every hour (with a countdown in the banner) and refuses outgoing and system functions.

## AI assist setup

Off by default, and Veqsio is fully usable without it. Under **Admin > AI assist** (`/admin/ai`) a system administrator can connect any OpenAI-compatible endpoint (OpenAI, Ollama, vLLM, LM Studio, llama.cpp, gateways) or the Anthropic API, and toggle features: summarize a thread, suggest type/priority/labels on the create page, draft release notes from a fix version, and re-rank duplicate candidates. "Similar issues" works without any model (PostgreSQL full-text). Suggestions are never applied automatically, every answer is labelled as AI-generated, and each feature only sees data the requesting user may see (internal service-desk notes only for desk staff).

For a fully self-hosted setup run a local model server, set `AI_ALLOW_PRIVATE_HOSTS=true` on the API and use a base URL such as `http://ollama:11434/v1`; otherwise base URLs must be https. The key is stored encrypted, so set `SECRETS_ENCRYPTION_KEY` in production. Optional tuning: `AI_MAX_CONCURRENT` (default 4) and `AI_BURST_PER_MINUTE` (default 20); the per-user daily limit and input cap are set on the admin page. Prompts and answers are never logged or stored. See [docs/security.md](security.md#ai-assist-threat-model). Tested with a fake provider only, not yet against real models.

## Screenshots

Seeded demo data (`bun seed-demo.ts`, see below). Images are 2x so they stay sharp on high-density displays.

| | |
| --- | --- |
| **Your work: stats, assigned issues, projects**<br>![Your work](screenshots/home.webp) | **Scrum board with an active sprint**<br>![Board](screenshots/board.webp) |
| **Backlog and sprint planning**<br>![Backlog](screenshots/backlog.webp) | **Issue view with details, activity and comments**<br>![Issue view](screenshots/issue-view.webp) |
| **JQL with autocomplete**<br>![JQL autocomplete](screenshots/jql-autocomplete.webp) | **Dashboards with charts and gadgets**<br>![Dashboard](screenshots/dashboard.webp) |
| **Agile reports: burndown, velocity, cumulative flow**<br>![Reports](screenshots/reports.webp) | **Workflow designer: statuses, transitions, conditions, validators**<br>![Workflow designer](screenshots/workflow-designer.webp) |
| **Service desk queues with live SLA timers**<br>![Service desk queues](screenshots/servicedesk-queues.webp) | **Service desk reports: created vs resolved, workload, CSAT, SLA**<br>![Service desk reports](screenshots/servicedesk-reports.webp) |
| **Customer portal: search and request types**<br>![Customer portal](screenshots/customer-portal.webp) | **Portal: request with conversation and details**<br>![Portal request](screenshots/portal-request.webp) |
| **Plan timeline with hierarchy, sprints and dependencies**<br>![Plan timeline](screenshots/plans-timeline.webp) | **Timesheets (module): weekly grid with submit and approve**<br>![Timesheets](screenshots/timesheets.webp) |
| **Pages: team wiki with history, comments and issue links**<br>![Wiki page](screenshots/wiki-page.webp) | **Pages: showcase of rich content**<br>![Pages showcase](screenshots/pages-showcase.webp) |
| **Pages: restrictions by person or group**<br>![Page restrictions](screenshots/pages-restrictions.webp) | **ITSM (module): incidents, problems, changes**<br>![ITSM incidents](screenshots/itsm-incidents.webp) |
| **Access reviews**<br>![Access reviews](screenshots/access-reviews.webp) | **Administration: features and editions**<br>![Admin features](screenshots/admin-features.webp) |
| **Administration: upgrade check**<br>![Admin upgrade](screenshots/admin-upgrade.webp) | **Dark theme: dashboard**<br>![Dark dashboard](screenshots/dashboard-dark.webp) |
| **Dark theme: board**<br>![Dark board](screenshots/board-dark.webp) | **Mobile**: the board on a phone<br><img src="screenshots/mobile-board.webp" alt="Mobile board" width="260"> |
