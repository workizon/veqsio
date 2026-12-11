# Importing from Redmine

Admin page: **Administration → Import from other tools → Redmine** (`/admin/migration/redmine`). Only system administrators can use it. The importer reads Redmine over its REST API and never changes Redmine.

## Connect

1. In Redmine enable **Administration → Settings → API → Enable REST web service**.
2. Copy your API key (**My account → API access key**). An **administrator's key** is recommended: users, groups and custom fields are admin-only endpoints. With a normal key those parts are skipped and the report says so.
3. In Veqsio enter the address of Redmine (for example `https://redmine.example.com`, a sub-path such as `/redmine` works) and the key.

The key is sent only to that address, from the Veqsio server, is used for the running job and is never stored, logged or returned.

Address rules (SSRF protection): only `http` and `https`, no user name or password in the address, redirects are never followed, and addresses that resolve to loopback, link-local or unspecified addresses are refused. Private network addresses (10.x, 192.168.x and so on) are allowed, because Redmine often runs inside the company network.

## Options

| Option | Default | Meaning |
|---|---|---|
| Wiki | on | import each project's wiki into Pages (see [migration-wiki.md](migration-wiki.md)) |
| Attachments | on | download issue attachments (up to 25 MB each) and wiki pictures |
| History | on | import journal changes as issue history |
| Text format | auto | `auto`, `textile` or `markdown`: how descriptions, notes and wiki text are written. `auto` detects Textile |

Run a **preview** (dry run) first: it lists counts, warnings and everything that cannot be represented.

## Mapping

| Redmine | Veqsio |
|---|---|
| Project | Project (key suggested from the identifier, you can change it) |
| Subproject | separate project; the parent is noted in the description |
| Issue | Issue; parent issue becomes a sub-task |
| Tracker | Issue type |
| Status | Status (the "closed" flag decides the category) |
| Priority | Low, Normal → Medium; High → High; Urgent, Immediate → Highest |
| Category | Component |
| Target version | Fix version; versions keep dates and released state |
| Estimated hours | Original estimate |
| Time entry | Worklog (entries without an issue are counted as unsupported) |
| Journal note | Comment |
| Journal changes | Issue history |
| Attachment | Attachment |
| Relation | Issue link (blocks, duplicates, relates, precedes, copied to) |
| Watcher | Watcher |
| User | User, matched by e-mail |
| Group | Group with members |
| Custom fields, % done | "From Redmine" table at the end of the description |
| Wiki page | Page (tree, links, pictures; `{{child_pages}}` becomes a list of subpages) |

Textile and Markdown are converted (headings, lists, tables, code, images, links, quotes, colour, `{{collapse}}`). `{{toc}}` is dropped because Veqsio shows "On this page" itself. Other macros are reported.

## Not imported yet

Roles, permissions and workflow transitions; private issues (private notes are imported as visible comments with a prefix and counted in the report); repositories and changeset links; custom fields as real fields; wiki page history; plugins and their data; passwords (people sign in through SSO or the password reset).

## Running it again

Re-running updates what was imported before instead of duplicating it: issues, comments, worklogs, attachments, history and links are matched by their Redmine ids. The wiki of a project is imported once per project; a second run skips it with a warning.

## Testing

The importer is tested against a fixture that follows the response shapes in the official Redmine REST API documentation (`packages/api/src/migration/tools/redmine.test.ts`, `tests/fixtures/fake-redmine.ts`). It has not yet been run against a large production Redmine: try it on a copy first.
