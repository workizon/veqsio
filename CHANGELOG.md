# Changelog

All notable changes to Veqsio (community edition). The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the
version numbers follow [Semantic Versioning](https://semver.org/). Every `## [x.y.z]` section is published as the notes of the GitHub
release `vx.y.z` (see `scripts/release.sh`). The enterprise edition (`veqsio-ee`) uses the same version numbers.

## [1.8.2] - 2026-12-30

[security]
min-from: 1.8.0

If you use issue security levels, or give people access to single projects, install this version; 1.8.1 fixes only the first of these problems.

### Security

After the report behind 1.8.1 we checked every route of the API for the same kind of mistake and fixed what we found. Thank you, Ugur Celik (@ucsurf), for the report that started this.

- **Issues hidden by a security level** were still shown to people who can browse the project in: the "All work" and other views and their CSV, Excel and JSON exports, Ask Veqsio and the AI sprint suggestions (which also sent them to the configured AI provider), the backlog health report, releases, milestones, initiatives, customer signals, time in status, agent runs, automation runs, inbound integration deliveries, intake and sprint planning. Some of these also let such a person change the link to the hidden issue or stop its agent run.
- **Projects a person cannot browse:** when an id was written with leading zeros, the permission check could not find the project and used the global permission instead. Someone holding the permission in another project could then download attachments and read, change or delete boards and sprints. An id or key that names nothing now answers 404 and never falls back to the global permission.
- Links, parents and sub-tasks no longer show the key and summary of issues in projects you cannot browse.
- Quick filters could be changed or deleted through the address of another board.
- Ids with leading zeros are now refused everywhere (404). Issue and project keys work in any letter case.

A new test calls every route of the API with a hidden issue and a private project, in every spelling, so a new route is checked as soon as it exists.

### Fixed

- Narrow phones: checklist items, link types, workflows, plugins, automation rules, service desk queues and insights, email settings, customers and the issue filters no longer squeeze text into a few characters per line or run off the screen.

We also reviewed how the application counts, saves and searches, and fixed the wrong results we found:

- **Issues:** creating or changing an issue is saved completely or not at all; a wrong component or label no longer leaves a half-saved issue. An ordinary workflow step no longer erases the resolution, and setting or clearing a resolution is recorded in the history. A transition of another workflow is refused. An issue can no longer become its own parent through other issues.
- **Bulk changes:** "Undo" gives every issue its own previous values back. Earlier it could write the values of one issue to all of them.
- **Time tracking:** logged time follows an issue that moves to another project, and the total stays right.
- **Automation:** a rule no longer starts itself again, directly or through other rules, and saving without a change no longer starts rules.
- **Search (JQL):** `WAS`, `WAS NOT`, `WAS IN`, `CHANGED FROM / TO / BY / AFTER / BEFORE / DURING`, date offsets such as `startOfDay(-7d)`, `startOfYear()`, `openSprints()`, `closedSprints()`, `EMPTY` and `Unresolved` inside a list, and `~`, lists and comparisons on custom fields now give the right issues. `membersOf()` ignores letter case, and `!~` also finds issues where the field is empty. See `docs/jql.md`.
- **Service desk:** a comment by a request participant or another customer no longer counts as the first answer of the team.
- **Boards and reports:** sprint totals count the right story points, reports for a past date no longer use today's data, a renamed status keeps its place in reports, and invalid board columns are refused instead of emptying the board.

## [1.8.1] - 2026-12-30

[security]
min-from: 1.8.0

### Security

- Fixed an authorization bypass in the issue security guard. The guard parsed identifiers by its own rules (at most 9 digits, issue keys compared case-sensitively) while the handlers resolved up to 10-digit zero-padded ids and upper-case keys. When the two disagreed the guard found no issue and skipped the security-level check, so a signed-in user excluded from an issue's level could reach it through its attachment, worklog, approval or issue-link routes. The guard now uses the same identifier rule as the handlers (shared `issueIdOf` helper) and resolves issue keys case-insensitively. Reported by Ugur Celik (@ucsurf).

## [1.8.0] - 2026-12-29

### Added

- **Pages:** visual editor with slash commands and live co-editing, page templates, file attachments, drag and drop in the tree, comments anchored to text, watching and @mention notifications, publishing read-only on public projects, and import from Confluence.
- **Planning poker:** estimate a sprint or the backlog together with hidden cards and save the result to story points.
- **Checklists and draw.io diagrams on issues.**
- **Forms** (Enterprise module): reusable form templates with conditional fields, attached by hand or automatically, optionally required before an issue is done.
- **Email rules** (Enterprise module): ordered rules for inbound mail with a dry run, a processing log and hourly limits.
- **Two-way Slack and Microsoft Teams apps** you install in your own workspace; source for Zapier, n8n and Make connectors in `examples/connectors`.
- **Template import:** create the missing project roles and groups, or leave the items out, in one click.
- Names of the people who liked a comment, shown on hover.

Planning poker, checklists, diagrams, chat apps and the new modules each have their own switch under Administration → Features and modules.

### Changed

- The same page headers and loading placeholders across the app, flatter sidebars, full-width settings forms.

### Fixed

- The Helm chart (`deploy/helm/veqsio`) could not be read by Helm. It now passes `helm lint` and was installed once on a single-node test cluster (kind). The migration job now creates the administrator account from `admin.password` and `admin.email`, and pods restart when the secret changes.
- Pausing, resuming and reading the status and logs of a Jira backup migration always answered "Invalid session ID".
- The preview of a template from the catalog appeared far below the button, so it looked as if nothing happened.
- Tooltips on dashboard charts were hidden behind neighbouring gadgets.
- Issue history showed "Unknown" as the author of some changes.
- Image thumbnails were missing in the Docker image because the image library was not installed correctly.
- Automation rule lists showed wrong counts.
- Creating an issue with a `{key}` project reference through the API now works.
- Several screens overflowed on narrow phones.
- The demo seed script now fails loudly instead of reporting success.

### Security

- Patterns in form fields and workflow validators now run on RE2, so a crafted pattern can no longer stall the server. Look-ahead, look-behind and back-references are no longer supported.
- The public demo refuses changes to instance settings, two-step sign-in setup and wiki uploads and publishing.

## [1.7.1] - 2026-12-28

### Fixed

- **Ask Veqsio** ignored the status category, so a question about open or in-progress issues also returned resolved and closed ones. A model reply without the expected JSON now shows an error instead of listing every issue.
- **Anthropic provider:** requests no longer send `temperature`, which current Claude models reject, and leave room in `max_tokens` for the model's thinking.
- **AI settings:** the switches for Ask Veqsio and AI backlog insights were missing under Administration → AI assist, and the Ask button was shown while the feature was off.
- **Rate limiter:** rejecting a request could also discard other requests of the same millisecond, so a fast burst could pass the limit.
- **Phones:** buttons that should be hidden on narrow screens appeared on touch devices and pushed the account menu off the screen. Ask Veqsio is now in the account menu on phones.
- **Phones:** Backlog Health and Customer Signal Intelligence no longer widen the page or hide columns.
- **Desktop:** top menu items no longer wrap onto two lines.

### Changed

- The README is shorter; the feature catalogue moved to `docs/features.md`.

## [1.7.0] - 2026-12-28

### Added

- **Backlog Doctor** – weekly automated backlog health scan. Administrators receive an inbox notification and can open the full report at Administration → Backlog Health. The report lists stale issues (no activity beyond a configurable threshold), unassigned issues, issues without priority and clusters of potential duplicates (Dice-coefficient similarity ≥ 0.6, up to 300 candidates). Four new settings control the feature: enabled, stale threshold (days), day of week and hour (UTC). The job runs every 30 minutes and uses a database advisory claim so it fires only once per configured window, even in a multi-node setup.
- **AI backlog insights** (`backlog_insights` AI feature) – when AI is configured, the Backlog Doctor report includes a 3–5 sentence executive summary plus four numbered action items generated from the scan data. The model never receives issue content; it receives only aggregate counts and the top-N issue keys and titles already present in the report.
- **Sprint planning suggestions** (`backlog_insights` AI feature) – on the Backlog Health page, an administrator enters a project key and receives a ranked list of up to 10 backlog issues suggested for the next sprint. The model weighs priority, customer impact (from the Customers module) and time in backlog; only issues the caller can browse are considered.
- **Ask Veqsio** (`ask_veqsio` AI feature) – natural-language issue search, accessible from the ✦ button in the top navigation bar. The model receives the user's query together with an anonymised context (project keys and names, priority names, issue type names and status names) and returns a structured filter that is executed server-side. Results include only issues the caller has permission to browse. Can be enabled or disabled independently in AI settings.
- **Customer Signal Intelligence** (Administration → Customer Signal Intelligence) – a dashboard for teams using the Customers module. Shows the open issues with the highest customer count, customers at risk (linked to two or more open high-priority issues), and the top customers by open-issue count. The page also surfaces a customer count badge on individual issues via a new `GET /rest/api/2/issue/:key/customer-count` endpoint.
- Translations for all new UI strings in German, Spanish, Russian, French, Italian, Polish, Portuguese, Turkish, Japanese, Korean, Chinese and Hindi.
- Mobile search bar: the search icon is now vertically centred correctly on small screens.

## [1.6.2] - 2026-12-22

### Security

- **Outgoing webhook secrets are now encrypted at rest** (AES-256-GCM, same envelope as SCM and inbound-source secrets). Existing webhooks with a plaintext secret continue to work and are re-encrypted automatically on the next secret update. Migration: `0059_webhook_secret_enc`.
- **Outgoing webhook deliveries include a `X-Veqsio-Timestamp` header** with the ISO-8601 timestamp of the delivery. Receivers can use it to reject replays without first parsing the JSON body.
- **Outgoing webhook response bodies are limited to 10 KiB** when logged; previously an unbounded `res.text()` read was made, which could exhaust memory if a target server returned a very large body.
- **`outboundFetch` no longer forwards `Authorization`, `Cookie` and similar credential headers to redirect destinations**, preventing token leakage when a webhook target redirects to a third-party host.

### Added

- **Sentry as a built-in inbound webhook source type.** Create an inbound source of type `sentry` and point a Sentry internal integration or alert rule action at the displayed URL. The signature (`Sentry-Hook-Signature`, HMAC-SHA256) is verified automatically. Issue webhooks (`created`, `resolved`, `unresolved`) and issue alert notifications are both understood: title, culprit, level, project, environment and platform are written into the issue description; Sentry severity is mapped to a Veqsio priority (`fatal` → Highest … `debug` → Lowest, overridable with `priorityMap`); a `resolved` alert closes the issue; re-opens deduplicate by Sentry issue id. The source shows the expected signature header in the UI.
- **`resolvedWhen` condition for inbound webhook source mappings.** A generic source mapping can now declare when a payload means "resolved": `resolvedWhen: { path: "status", equals: ["resolved", "ok"] }`. When matched the source closes the linked issue (same deduplication as the `dedupKey` template); case-insensitive, accepts a single string or a list. Previously only the Sentry source could close issues automatically.
- MFA enable and recovery-code regeneration now require the user's password when the account has one; SSO-only accounts (no local password) are unaffected.
- Config-as-code import: `auditRetentionDays` above the community limit is now rejected on dry-run just as `PUT /admin/settings` rejects it; the `dryRun` parameter defaults to `true` on both the server and in the import UI.
- Inbound webhook sources: `actorUserId` is now validated to be a member of the target project with the Create Issue permission, preventing privilege escalation via the mapping.
- Template catalog signature now covers a `publishedAt` timestamp; the product rejects a catalog whose timestamp predates the currently cached one (rollback protection). Existing catalogs without a timestamp are still accepted (backward compatible).

## [1.6.1] - 2026-12-15

[security]

### Fixed

- **Purchased licence keys were rejected on self-hosted installs.** The licence public key (`2026a`) was missing from `packages/api/src/license/public-keys.ts`, so an instance without `VEQSIO_LICENSE_PUBLIC_KEYS` treated every key as invalid and ran as the community edition. The public key is now built in (a public key is not a secret); extra keys can still be added with `VEQSIO_LICENSE_PUBLIC_KEYS`.

### Security

Findings of an internal security review. None needed prior access beyond the privileges named.

- **IP allow-list now covers the live-updates WebSocket** (`/ws`); before, a caller outside the list could still open it with a valid session.
- **Two-step sign-in guesses are counted atomically**: parallel requests can no longer exceed the five tries per sign-in, and a per-user limit (15 wrong codes per 15 minutes) also covers recovery-code regeneration, disabling and enrolment.
- **Resetting a system administrator's two-step sign-in now needs a system administrator**, and nobody can reset their own through the administrator route.
- **Issues under a security level no longer reach outgoing webhooks, chat channels or plugins.**
- **Redmine importer**: the address check could be bypassed with an IPv4-mapped IPv6 address (`[::ffff:7f00:1]`); it is now refused, and on managed deployments the importer follows the same outbound rules as webhooks.
- **Git integrations no longer trust the commit author's e-mail.** Smart commits (`#comment`, `#done`), `#new-issue` and "status changes from pull requests" now act for the Git account that pushed or opened the pull request (as reported by the provider), mapped to the person who connected that account under Profile > Git accounts; a push from an account nobody connected is linked but acts for nobody. Before, anyone able to push a commit could type an administrator's e-mail and act as them, and a stranger's pull request moved issues as whoever linked the repository. These actions also respect issue security levels now. **Upgrade note:** people who use smart commits must connect their GitHub, GitLab, Gitea/Forgejo or Bitbucket account once (a pasted token records the account name too). For Azure DevOps and Bitbucket Server, which have no account connection, set `SCM_TRUST_COMMIT_EMAIL=1` to keep the old e-mail match, only if every committer is trusted.
- Inbound mapping sources ignore inherited object keys (`constructor`, `__proto__`) in priority maps; Git repository names with `.` or `..` segments are rejected.
- Calendar feeds escaped `;` incorrectly in text fields (iCalendar requires a backslash before it).

### Added

- **Groups in the user administration**: the user list shows each user's groups, and the edit dialog adds or removes groups, like in Jira. Group names are sent to administrators only, in the user list and on a single user (`groups`).

## [1.6.0] - 2026-12-14

### Added

- **Azure DevOps** as a Git provider (service hooks for pushes, pull requests and builds, branch creation with a personal access token, Azure DevOps Server supported) and **Forgejo** (the Gitea provider, Forgejo-named headers accepted).
- **Status changes from pull requests** (opt-in per repository): opened and merged can move the issue, as the person who linked the repository and only along the workflow. Migration 0058.
- **Two-way Slack**: a `/veqsio` slash command (`create PROJ summary`, `PROJ-123`, `link`, `unlink`). Signed requests only, off until an administrator enables it, people link their account with a one-time code from the profile, and every command runs with that person's permissions and issue security. Migration 0057; under the `integrations` switch.
- **Your own Git account** (Profile → Git accounts): sign in with GitHub, GitLab, Gitea or Bitbucket Cloud (administrator registers the OAuth app under Admin → Integrations) or paste a personal access token (all providers); "Create branch" then acts as the person and falls back to the project token. Tokens encrypted, OAuth tokens refreshed. Migration 0056; under the `git` switch.
- **Bitbucket Server / Data Center as a Git provider** (signed webhooks, pushes and pull requests, branch creation, commit messages read through the repository token). Repository settings can now be changed with `PUT /rest/api/2/project/:key/repositories/:id`.
- **Issues from commits** (opt-in per repository): a commit message line `#new-issue Summary` creates an issue as the commit author; max 5 per delivery, idempotent. Migration 0055.
- **Chat notification channels for Discord, Mattermost and Telegram** (next to Slack and Teams, same events, same SSRF guard, log and rate limit). Discord gets an embed that cannot ping anybody, Mattermost gets Markdown with mentions broken, Telegram goes through the bot API with a chat id; user text is escaped for each format. Covered by the existing **Integrations** switch.
- **Two new feature switches** (Administration > Features and modules): **Web links on issues** and **Calendar subscription**. Off means the API answers 404 and the web app hides the button, section or card; data and subscription addresses are kept and work again when the switch is turned back on.
- **Configuration as code now covers how work is modelled** (document version 2; version 1 still imports): issue types, priorities, statuses, resolutions, workflows with their rules, workflow schemes, custom fields with contexts and options, and each project's workflow scheme. Matched by name, adds and updates but never deletes, existing workflows are left untouched and reported, the preview lists every change and an error applies nothing. The workflow creation code is shared with the template import.
- **Plans: warning when applying a scenario over newer edits.** A draft remembers the values it was based on. If someone changed the issue's dates, assignee, team or sprint since, applying asks first (the screen lists the issues; the API answers 409 with `conflicts` until `force: true`). `GET /plans/:id/scenarios/:sid/conflicts` shows the list.
- **Two-step sign-in (TOTP), free in the community edition.** Everyone can turn it on in the profile (Profile > Two-step sign-in): scan a QR code (or type the key) in any authenticator app, confirm with a code, and keep the ten one-time recovery codes. After that the password alone does not start a session: `POST /rest/auth/1/session` answers `{ mfaRequired, mfaToken }` and the session starts at `POST /rest/auth/1/session/mfa` with the code (or a recovery code). A pending sign-in lives 5 minutes and ends after 5 wrong codes; failed codes also count towards the normal login throttle; a code works once. Secrets are encrypted at rest (`SECRETS_ENCRYPTION_KEY`). Turning it off needs the password and a code; an administrator can reset someone who lost both (button in Administration > Users, or `DELETE /rest/auth/1/mfa/users/:id`; also ends that person's sessions). Enable, disable, new codes, recovery-code use and admin reset are written to the audit log. Applies to password and directory (LDAP) sign-in; SSO users use the identity provider's own second factor. Migration `0052_user_mfa`. Enforcing it by policy and passkeys are not part of this change.
- **Workflow templates (import).** `POST /rest/api/2/admin/templates/workflow/import` takes a `veqsio-template` bundle (format v1, see the veqsio-marketplace repository) and shows a preview first: which statuses are reused or created, the transitions, and anything that stops the import. Roles, groups and resolutions are matched by name; a missing one blocks the import unless you choose to leave that item out. An existing workflow is never overwritten (the new one gets a `(2)` suffix). Admin only, one transaction, recorded in the workflow history. In Administration > Workflows, the "Import template" button opens the preview screen. **Export:** the workflow page has "Export as template": it writes the workflow as a `veqsio-template` file (roles, groups and resolutions by name; screens and user references left out and listed; a reference to something deleted stops the export instead of weakening the template).

- **Signed template catalog.** The catalog index (`catalog/index.json` in the veqsio-marketplace repository) now carries an Ed25519 signature over its listings (id, kind, name, description, tags, version, path, sha256). The server checks it against a built-in public key (`packages/api/src/templates/catalog-keys.ts`, more keys through `VEQSIO_CATALOG_PUBLIC_KEYS`): a valid signature marks the catalog as verified, a wrong or unknown one refuses the whole catalog, and an unsigned one is refused for the official catalog and when `MARKETPLACE_REQUIRE_SIGNATURE=1` (a self-hosted catalog you point `MARKETPLACE_CATALOG_URL` at may stay unsigned and is shown as "not signed"). The import page shows the state, and each listing now shows its description and tags. The catalog holds six workflow templates: bug triage, software development flow, IT service request, content approval, simple kanban and employee onboarding.

- **Docs:** new [docs/template-marketplace.md](docs/template-marketplace.md) (what the catalog contains, how imports behave, signature, settings, API); README and security notes link to it.
- **Canned response and saved filter templates (import).** `POST /rest/api/2/admin/templates/canned-responses/import` (needs `projectKey`: the service desk of that project) and `POST /rest/api/2/admin/templates/filters/import` take a `veqsio-template` bundle (or a catalog id) and show a preview first. Responses are appended to the desk; filters are created **private** (not shared, not starred) and owned by the importing administrator, and their JQL is syntax-checked. A taken title or name gets a `(2)` suffix; nothing is overwritten. Admin only, one transaction. Pages: Filters > Import template (`/admin/filter-templates`), Service desk > Canned responses > Import template (`/admin/canned-templates`).
- **Automation rule templates (import).** `POST /rest/api/2/admin/templates/automation/import` takes a `veqsio-template` bundle of kind `automation` (or a catalog id) and shows a preview first. A bundle holds up to 10 rules; issue types, priorities, statuses and resolutions are written by name and resolved here. Only what travels between instances is accepted: no assigning people, creating or linking issues, workflow transitions, webhooks or e-mail. A name that does not exist is an error (a missing condition would make the rule fire more often than intended); with "leave out" the whole rule is left out. Imported rules **always arrive disabled**, global or scoped to one project, and a taken name gets a `(2)` suffix. Admin only, one transaction. Page: Automation > Import template (`/admin/automation-templates`). The catalog has two such templates (bug intake rules, closing housekeeping).

- **IP allow-list (Enterprise, `advanced_permissions`).** Administration > Settings > Security: restrict the web app, sign-in and API (tokens included) to listed IPv4/IPv6 addresses and CIDR ranges; everybody else gets 403. Health checks, metrics, inbound webhooks and the public intake form stay open. Cannot be turned on from an address that is not in the list, needs a licence, is not enforced after a licence lapses, and `IP_ALLOWLIST_DISABLE=1` is the way back in. Left out of configuration-as-code export and import on purpose. Not used on Veqsio Cloud (per-workspace access list there). See docs/security.md.

- **Calendar subscription (iCalendar).** Profile > Calendar subscription gives each person a private address for Google Calendar, Outlook or Apple Calendar with the due dates of their open issues (all-day entries, with a link to the issue). Computed as that person at every request: same project permissions and issue security levels as the app. Options in the address: `?filter=<id>` uses a saved filter instead of "assigned to me", `?absences=own|all|none` controls absences. With the Plans module, absences of the plans you may see are added (your own by default). The address can be shown again, replaced (the old one stops at once) or turned off; a disabled account stops serving it. Tokens are stored hashed and encrypted. API: `/rest/api/2/calendar/feed`. Calendars that fetch from the internet (Google) cannot reach it while the IP allow-list is on. Module extension point `hooks.calendarEvents` in the SDK.
- **Web links on issues with previews.** Add a Confluence page, Google Docs/Sheets/Slides/Forms/Drive file, Figma file or any address to an issue (issue header: "Web link"). The card shows the product, the kind of document and a title taken from the address (Confluence and Figma put it in the path); a typed title wins. The server never requests the target (private documents would only return a sign-in page, and fetching user-supplied addresses is an SSRF risk). Only http(s) addresses without credentials, up to 50 per issue; adding and removing needs Link issues. API: `/rest/api/2/issue/{key}/weblink`. Migrations `0053`, `0054`.

### Changed
- Import from Redmine: private issues and private notes are now **skipped by default** and listed in the report (before, private notes were imported as normal comments with a marker, which could show confidential text to people who could not see it in Redmine). A new option "Also import private issues and private notes" brings them across: private notes become internal comments (hidden from portal customers, visible to every agent) and private issues become normal issues labelled `redmine-private`.

### Fixed
- A webhook registered without a project now receives the events of every project. Before, it matched no project event at all, so it never fired.
- **`issue.deleted` is now delivered** to outgoing webhooks (key, summary, project, who deleted it). Before, the event could be subscribed to but nothing ever sent it. It has a sample for the test delivery too.
- **Faster counts and lists on instances with issue security levels.** The API now turns PostgreSQL's JIT compiler off on its request connections: on 300,000 issues (30% under a security level) the count of visible issues dropped from about 590 ms to 318 ms, because JIT spent about 400 ms compiling the per-row sub-plans. `DB_JIT=on` keeps the server's setting (needed behind a connection pooler that refuses startup parameters). Measurements in `docs/performance.md`.
- **Veqsio Cloud: mail and directory servers could point inside the network.** The service desk SMTP and IMAP hosts and the LDAP address were only checked for metadata addresses. On Cloud they now also refuse loopback, private ranges and internal names, and the name is resolved and every address checked when saving, testing, polling, sending and signing in (a public name that points inside is refused). Self-hosted installs keep LAN mail servers and directories; metadata and link-local addresses are refused everywhere. The Microsoft sign-in tenant id is validated before it is put into the discovery URL.
- Outgoing webhooks no longer announce **internal notes** of service requests. `comment.added` went to every subscribed webhook, with the note text, whenever the assignee was notified of an internal note; plugins and chat channels already skipped such notes, webhooks did not. A comment that cannot be found is treated as internal (fail closed).
- The lockfile now lists the updater workspace, so `bun install --frozen-lockfile` works again (the continuous-integration run of 1.5.0 failed on it), and the integration test of the import sources knows about Redmine.

## [1.5.0] - 2026-12-11

### Added
- **Import from Redmine** (Administration > Import from other tools > Redmine). Reads Redmine over its REST API with an API key and changes nothing in Redmine: projects and subprojects, issues (trackers, statuses, priorities, categories as components, target versions as fix versions, estimates), comments and change history from the journals, attachments, time entries as worklogs, relations as links, watchers, users matched by e-mail, groups with members, and each project's wiki as pages. Textile and Markdown are converted; custom fields and the done ratio are added to the issue description as a table. Preview first, re-runnable without duplicates. The address is checked (http or https only, no redirects, loopback and link-local addresses refused). See `docs/migration-redmine.md`.
- **Wiki import into Pages** (Administration > Import from other tools > Confluence and XWiki): Confluence (XML export), XWiki (XAR), MediaWiki (XML), DokuWiki (ZIP of the data folder) and a ZIP of Markdown files (Outline, BookStack, Wiki.js, GitBook, Notion, Obsidian). Page trees, internal links and pictures come across, and every construct without an equivalent is listed in the preview. See `docs/migration-wiki.md`.
- **Page restrictions** in Pages: a view list and an edit list per page (people and groups). A restriction applies to the whole branch below the page, a page below can narrow it but never widen it, a hidden page is missing from the tree, search and history, and a change that would lock you out is refused. Migration `0049_page_restrictions`. See `docs/pages.md`.
- **Pages editor:** paste pictures into pages and page comments (private, they follow the page's view restrictions); draw.io diagrams in a dialog (saved as a PNG that carries its own XML, the editor address can be set in the instance settings to use your own draw.io); Mermaid diagrams from fenced blocks; sortable and filterable tables in pages, comments and issues; export of a page to Word (.doc), PDF (print) and Markdown.
- **Permission review and access reviews** (Administration > Security): who has access to which project and how they got it, with findings, a matrix per project and CSV export; sign-off campaigns where a reviewer decides Keep or Revoke for each person, with a closed, exportable decision log and entries in the audit log. Other reports: access of one person, groups, inactive accounts, restricted pages. Migration `0051_access_reviews`. See `docs/permission-review.md`.
- **Upgrade from the administration** (Administration > Licence > Version): "Back up and upgrade" with a separate updater service that makes a verified database dump, pulls signed releases by digest, runs the migrations and starts the new version, and starts the previous images again if the new one does not become healthy. Requests to the updater are signed, and only the updater (not the API) has access to the Docker socket. Written and tested against a simulated host only, not yet on a real installation. See `docs/updates.md`.
- **Helm chart** (`deploy/helm/veqsio`) for Kubernetes: web, API, secrets, ingress and a migration job. Not yet rendered or installed in a real cluster (no `helm` binary was available when it was written).
- **Service desk:** logo and banner pictures for the portal are uploaded in the portal settings (migration `0050_portal_banner`); pictures can be pasted into canned responses.
- **Drafts:** forms for new issues, requests, intake and the portal autosave a draft in the browser (kept per user, never shared on a shared computer) and offer to restore it; pictures pasted into a form that has no item yet are attached after it is created.

### Changed
- README screenshots were retaken (WebP) and cover the newest features.

### Fixed
- The account button in the top bar shows your profile picture (it always showed a generic icon), and its menu shows your own name and e-mail address instead of a fixed "Administrator".

## [1.4.1] - 2026-12-10

### Added
- Service desk: every desk can have its own mail sender. On the desk's E-mail page set a From name and address, or a whole mail server (SMTP host, port, TLS, user, password; the password is stored encrypted). Customer mail of that desk leaves through it; desks without these settings keep using the instance mail settings (nothing changes by default). A "Send test e-mail" button sends a message to your own address through the desk sender. API: `fromAddress`, `fromName`, `smtp` and `routes` on `PUT /rest/servicedeskapi/servicedesk/{id}/email-channel`, and `POST .../email-channel/test-send`. Private and local mail server hosts are refused.
- Service desk: extra addresses (aliases) per desk. Mail sent to an alias that reaches the polled mailbox (matched on the To, Cc, Delivered-To and X-Original-To headers) creates a request of the request type chosen for that address, so one mailbox can serve billing@, support@ and so on.
- Profile pictures: everyone can upload or remove their own photo on the profile page (PNG, JPEG, GIF or WebP, up to 2 MB; the file type is checked by its contents, SVG is not accepted). The photo is shown next to the assignee and reporter of issues, comment authors, watchers, board cards and the backlog, the issue sidebar, project roles, the dashboard, the user picker and the customer portal menu; a picture that cannot be loaded falls back to the initials. API: `POST` and `DELETE /rest/api/2/myself/avatar`, and `GET /rest/api/2/myself` now returns `avatarUrls`; comment authors, watchers and project role members carry `avatarUrl`.
- Interface languages: Italian, Polish, Korean, Turkish and Hindi.
- E-mails (notifications, approvals, SLA, sprint, intake, service desk updates, password reset) are sent in the recipient's language, in all 13 interface languages. The language comes from the personal choice in the app (stored on the account), else the instance default language.
- Demo data: portraits for the demo users (`packages/web/public/demo-avatars`), and a new script `scripts/demo/seed-gaps.ts` that fills the areas the other seeds left empty (automation rules, initiatives, milestones, intake, saved views and filters, teamspaces, status updates, recurring issues, git links, inbound sources, webhooks, customers and organisations, canned responses, knowledge base, on-call, e-mail channel).

### Changed
- Several small interface texts (such as "of", "by", "or", "at") were hard-coded English and are translated now.

### Database
- Migrations `0047_user_locale` (the language choice on the account) and `0048_sd_email_sender` (new columns for the desk sender, the table `sd_email_routes`). They run on start-up.

## [1.4.0] - 2026-12-07

### Changed
- Licensed seats: service-desk customers who only use the customer portal are no longer counted as users.
- About page: clearer wording about the open-source core and the paid modules, in every interface language.

## [1.3.1] - 2026-11-24

[security]

### Security
- Session and single sign-on cookies are marked `Secure` again on HTTPS installations. The API bundle had fixed `NODE_ENV` at build time, which also switched off the production checks for SAML (browser binding of the login), LDAP (no plain-text bind) and the OIDC/SAML redirect addresses. The build now keeps it a runtime setting and fails if it does not. Installations served over plain `http://` keep working without the flag; `COOKIE_SECURE=true|false` overrides the choice.
- Portal-only customers can no longer list or look up the users of the organisation (`/rest/api/2/user`, `/rest/api/2/user/search`, which returned names and e-mail addresses) or read the internal wiki (`/rest/api/2/pages`). They still see their own profile.
- The web app no longer sends the `X-Powered-By` header.

### Fixed
- Background jobs could exhaust the database connection pool and stall every request (each job held one connection for its lock and waited for a second one). Job locks now use their own small pool (`DB_JOB_LOCK_POOL_MAX`, default 16).
- `SERVERINFO_HIDE_VERSION=1` leaves the version out of the public `serverInfo` response.
- Integration tests: hooks get the same 30 s timeout as tests (random failures on slow CI runners).

## [1.3.0] - 2026-11-20

### Added
- Veqsio for Open Source: open-source projects get a free licence with every paid feature (see `docs/open-source-program.md`).
- Interface language for dates, numbers and relative times ("5 minutes ago", "in 2 days") follows the chosen language with the correct plural forms, and the page language (`<html lang>`) is set on every page.
- About 700 more interface texts are translated into German, Spanish, Russian, French, Portuguese, Chinese and Japanese: messages built in code, board and service desk screens, confirmations, tooltips, the Administration overview, the names and descriptions of settings and features, standard status and priority names, and the weekday names in the calendar.
- `THIRD-PARTY-NOTICES.md` and a `licenses/` folder; the Docker images contain `/licenses` (the licence, `NOTICE`, the third-party notices and the licence of the Geist font).
- Installer: `--no-telemetry`, and it prints what the anonymous usage statistics contain and how to switch them off.

### Changed
- Anonymous usage statistics stay on by default (a daily count with a random id, the version, the edition and a rough size, nothing else; see `docs/telemetry.md`), and this is now stated openly in the installer, the documentation and on the web site.
- `LICENSE` is the verbatim text of the GNU AGPL-3.0 from gnu.org (three links used `http://`).
- Documentation brought up to date: README and the site docs (installer options, usage statistics, the notification bell, the Valkey upgrade note, tested platforms).

### Fixed
- `VEQSIO_TELEMETRY=off` in `.env` did not reach the API container of the Docker Compose installation (the variable was not in the Compose file), so the documented off-switch only worked through the setting.
- The calendar showed English weekday names, and English was shown for relative times and for the greeting on the dashboard in every other language.

## [1.2.3] - 2026-11-20

### Fixed
- About 600 interface texts (messages built in code, board and service desk screens, confirmations, tooltips) were passed through the translation function but had no
  translation and showed in English. They are now translated into German, Spanish, Russian, French, Portuguese, Chinese and Japanese.

## [1.2.2] - 2026-11-20

### Fixed
- The calendar showed English weekday names; they now follow the interface language. The Administration overview and its menu now translate the section descriptions and hints.
- Installation with a domain and automatic HTTPS (Let's Encrypt) was tested on a clean server together with the upgrade path.

## [1.2.1] - 2026-11-20

### Fixed
- Upgrading from 1.2.0 or earlier: Valkey 8 cannot read the data file of Redis 7.4 (RDB format 12) and stopped in a restart loop. The Compose files now use a new volume
  (`valkey_data`), so the old file is simply ignored. Only sessions and caches are lost, so people sign in once more. The old `redis_data` volume can be removed
  after the upgrade (`docker volume rm <project>_redis_data`).

## [1.2.0] - 2026-11-20

### Changed
- Valkey 8 (BSD-3-Clause) replaces Redis 7 in the Docker Compose files, the installer, CI and Veqsio Cloud: Redis 7.4 and later are no longer under an
  open-source licence. The protocol is the same and no configuration changes. Redis only holds sessions and caches; if an upgrade cannot read the old
  data, people simply sign in again.
- The copyright notice names Workizon Ltd and the Veqsio contributors, and every package declares `AGPL-3.0-only` (the SDK, the MCP server, the client and the
  example module said `AGPL-3.0-or-later`).

### Added
- `THIRD-PARTY-NOTICES.md` (generated by `scripts/gen-third-party-notices.ts`): the open-source packages, fonts and images Veqsio is built from, with their licences.

## [1.1.1] - 2026-11-20

### Fixed
- `install.sh` failed without `--domain` ("VEQSIO_DOMAIN is missing a value") because every `docker compose` command expanded the certbot service. Installations
  with and without a domain, and upgrades, were tested on a clean server.
- A React hydration error (#418) in the console of browsers whose language is not English.

## [1.1.0] - 2026-11-20

### Added
- In-app notification inbox: the bell in the header shows a real, per-user list (assignments, mentions, comments, updates, new issues and
  sprint events) with an unread counter, mark-as-read and links to the issue. Only people who can see an issue are notified about it.
- Interface translations for German, Spanish, Russian, French, Portuguese (Brazil), Simplified Chinese and Japanese, including menus,
  tooltips, placeholders, toasts and dialogs.
- Optional anonymous usage statistics (setting `shareUsageStats`, see `docs/telemetry.md`).

### Changed
- Dates and numbers follow the interface language instead of the browser language; the page language (`<html lang>`) is set on every page.

### Fixed
- The notification bell showed placeholder items that linked to issues that do not exist.
- The public demo banner showed a half-translated sentence.

## [1.0.0] - 2026-11-13

- First version: issue tracking, boards and backlogs, workflows, permissions and issue security, service desk, pages, automation,
  integrations, import from other tools.
