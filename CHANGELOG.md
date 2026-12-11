# Changelog

All notable changes to Veqsio (community edition). The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the
version numbers follow [Semantic Versioning](https://semver.org/). Every `## [x.y.z]` section is published as the notes of the GitHub
release `vx.y.z` (see `scripts/release.sh`). The enterprise edition (`veqsio-ee`) uses the same version numbers.

## [Unreleased]

### Changed
- Import from Redmine: private issues and private notes are now **skipped by default** and listed in the report (before, private notes were imported as normal comments with a marker, which could show confidential text to people who could not see it in Redmine). A new option "Also import private issues and private notes" brings them across: private notes become internal comments (hidden from portal customers, visible to every agent) and private issues become normal issues labelled `redmine-private`.

### Fixed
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
