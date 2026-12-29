# Wiki / Pages

Pages are Markdown documents (Jira wiki markup is rendered too) that live in the workspace or in a project: documentation,
decisions, meeting notes, runbooks. They sit under **More → Pages** (`/pages`, and `/projects/KEY/pages` for one project).
Administrators can switch the feature off under Administration → Features and modules (id `pages`): the menu entry disappears,
the API answers 404, and nothing is deleted.

## Spaces and permissions

| | Workspace page | Project page |
| --- | --- | --- |
| Who can see it | every signed-in user | users with **Browse projects** on the project |
| Create | every signed-in user | **Edit issues** on the project |
| Edit, move, archive | the author and administrators | **Edit issues** on the project |
| Edit when locked | the author and administrators (locking changes nothing here, the page is already author-only) | the author (still needs Edit issues), project administrators and administrators |
| Lock / unlock | the author and administrators | the author, project administrators and administrators |
| Comment | every signed-in user | **Add comments** on the project |
| Delete someone else's comment | administrators | administrators and project administrators |

"Administrator" means the `admin` user or a global **Administer** grant. Anything a user may not see answers **404** (not 403):
a project page, its versions and comments, the project's page list and search results never reveal that they exist. A user who
cannot browse a project cannot learn that it exists by trying to create a page in it either.

## Writing

* Pages are edited **visually** (the default) or as **Markdown**, one click apart; the text is always stored as Markdown.
  In the visual editor `/` opens the commands (headings, lists, tables, task lists, panels, Mermaid, pictures, draw.io)
  and `@` mentions a person. A page the visual editor cannot keep exactly (Jira wiki markup, reference links, mixed line
  endings) opens in Markdown mode. Blocks you did not touch are saved byte for byte.
* **Editing together:** people editing visually see each other's changes and cursors. Unsaved text is a shared draft that
  any of them can save (history names the person who saved). A change from outside the session (API, restore, Markdown
  mode) ends it; each editor keeps their text and Save answers 409. Only people who may edit can join, and restrictions,
  lock, archive, permissions and the Pages switch apply to the live channel. It uses `/ws/collab` (covered by the existing
  `location /ws` of the shipped nginx configuration).
* Pages nest: choose a parent when creating, drag a page in the tree to reorder or nest it (keyboard users use **Move**),
  or use the **+** next to a page. A page cannot be moved below itself or into another space.
* **Table of contents:** the right-hand panel lists the headings of the page and jumps to them.
* **Issue keys:** `PROJ-123` in the text becomes a link to the issue (only for keys of projects that exist, so `UTF-8` stays text;
  not inside code or existing links). The key is not checked against your permissions; the issue page does that.
* **Focus mode:** hides the page tree and the details panel; `Esc` or *Exit focus* brings them back.
* **Archive** hides a page and the pages below it from the tree and from search; they stay readable by direct link and can be
  restored. Archived pages are read-only.
* **Lock** a page so that only its author and administrators can change it.

## Templates

**New page** offers Meeting notes, Decision record, Runbook, How-to and saved templates. **Save as template** on a page, or
**Manage templates**, creates them for all spaces or one project; the creator, project administrators and administrators can
change them. A saved template is a copy of the page text that everyone who can use the template can read, even when the page
is restricted.

## Attachments

Files of any type except executables are listed in the page details. People who can view the page download them, people who
can edit it upload and delete them. The instance attachment limits and the project storage quota apply.

## Watching and mentions

**Watch** on a page tells you about edits and new comments; creating or commenting on a page starts watching it. Watchers get
an inbox entry, a browser push and an e-mail; repeated saves by one person are reported once per 10 minutes. `@username` in a
page or a comment notifies that person when the mention is newly added. Nobody is told about a page they cannot view.

## Publishing

Project administrators can publish a page of a [public project](public-projects.md) (**Publish**): its title, text and
pictures appear at `/p/KEY/pages`. Restricted or archived pages (inherited too) are never public, and restricting, archiving
or moving a page under a restriction withdraws it. Once published, later edits are public at once. Mentions show the person's
name, not the login.

## Import from Confluence

**Administration > Import and migration > Confluence:** upload a space XML export or connect to Confluence Cloud with an API
token, and run **Preview** first. Page tree, formatting, links, pictures and attachments are imported; running it again
updates pages without duplicating them and keeps pages edited in Veqsio. Pages restricted in Confluence are visible only to
administrators until you set restrictions again. Space permissions, blog posts, comments, history and HTML exports are not
imported. The live import has so far been tested against recorded formats, not against a real site.

## Version history

Every save that changes the title or the text stores a new version (identical saves store nothing; moving, locking and archiving are
not versions). **History** opens a drawer with all versions (author, time, `+3 -1 lines`), the changes of the selected version
against the previous one or against the current page, and **Restore this version**, which writes the old text as a *new* version
(history is append-only, a restore can itself be restored).

Saving from the page sends the version that was edited; if someone else saved in between, the API answers 409 instead of
overwriting. There is no merge: the second person has to copy their text, reload and apply it again (people editing visually share one text instead).

## Comments

Comment on a page, reply (one level), edit your own comments, and quote highlighted text in a comment (**Comment on this**).
Comments are not versioned. A comment on selected text stays highlighted there and can be resolved and reopened; when the text is gone the comment says so.

## Convert highlighted text to an issue

Select text in a page, choose **Create issue**, pick a project, edit the summary and description, and the issue is created
(requires **Create issues** in that project). The description holds the selected text and a link back to the page; the page's
side panel lists the issue under **Linked issues**. People who can read the page but cannot browse the issue's project do not see
that link.

## Search

The search box above the tree and the command palette (`Ctrl/Cmd+K`) search titles and text of pages the user may see
(PostgreSQL full text search with word-prefix matching plus a title substring match, GIN index; archived pages are excluded).
Results show a snippet with the matches marked.

## REST API

All under `/rest/api/2/pages`, session or token authenticated, JSON bodies validated strictly.

| Request | Purpose |
| --- | --- |
| `GET /pages?project=KEY` / `?workspace=true` / no filter / `&archived=true` | flat list (no bodies) of one space or of everything the caller may see |
| `GET /pages/search?q=&project=` | full text search, up to 30 results with `snippet` (`[[match]]`) |
| `POST /pages` `{title, body?, parentId?, projectKey?}` | create (no `projectKey` = workspace page) |
| `GET /pages/:id` | page with body, ancestors, linked issues and the caller's permissions |
| `PUT /pages/:id` `{title?, body?, locked?, expectedVersion?}` | save (409 + `currentVersion` when `expectedVersion` is stale) |
| `POST /pages/:id/move` `{parentId, index?, beforeId?}` | change parent and position |
| `POST /pages/:id/archive`, `/unarchive` | archive or restore the page and the pages archived with it |
| `GET /pages/:id/versions`, `GET /pages/:id/versions/:n[?compare=current]` | history list; one version with its diff |
| `POST /pages/:id/versions/:n/restore` | restore version number `n` as a new version |
| `GET/POST /pages/:id/comments`, `PUT/DELETE /pages/:id/comments/:commentId` | comments (`anchorPrefix`, `anchorSuffix` place a quote) |
| `POST /pages/:id/comments/:commentId/resolve` `{resolved}` | resolve or reopen a thread |
| `GET/PUT/DELETE /pages/:id/watch` | watching |
| `GET/POST /pages/templates[?project=KEY]`, `PUT/DELETE /pages/templates/:id` | templates |
| `GET/POST /pages/:id/attachments` (multipart `file`), `GET/DELETE /pages/:id/attachments/:attachmentId` | files |
| `GET/PUT /pages/:id/public` `{public}` | publishing |
| `POST /pages/:id/convert-to-issue` `{projectKey, text, summary?, issueTypeId?, priorityId?}` | create and link an issue |

Personal access tokens need a `*`, `read:*` or `write:*` scope (pages are not part of the `issues` or `projects` scope families).

## Not built

Permanent deletion of pages (archive only), import of Confluence comments, history and space permissions, sitemap entries for
published pages, and co-editing in Markdown mode.

## Keyboard shortcuts
On a page (not while typing): **E** edit, **Shift+L** lock or unlock, **Shift+R** archive or restore (archiving asks for confirmation). **Esc** leaves focus mode.

## Page restrictions

A page can carry restrictions on top of the rules above. They only narrow what the space already allows, except on workspace
pages, where the edit list is what grants the right to edit.

* **View list:** if it is not empty, only the people and groups named in it, the author and administrators see the page. For
  everyone else it is missing from the tree, search and history and answers 404. Anyone named in the edit list sees it too.
* **Edit list:** if it is not empty, only the people and groups named in it, the author, project administrators and
  administrators can edit. In a project the people named still need **Edit issues**. A lock keeps working on top of this.
* **Who changes them:** the author, project administrators and administrators, while they can see the page. A change that would
  take away your own access is refused.
* **Dialog:** the **Restrictions** button in the page toolbar (shown to people who may change them) opens two lists, *Who can view* and
  *Who can edit*, with a search box for people and groups.
* `GET /pages/:id/restrictions` (names, for people who may change them; others only learn whether the page is restricted) and
  `PUT /pages/:id/restrictions` with `{ "view": [{ "type": "user" | "group", "id": 1 }], "edit": [...] }`, which replaces both lists.
* **Inheritance:** a restriction applies to every page below it. A page below can narrow it further but never widen it: a person
  named only on the child still cannot see or edit it if the parent hides it from them, and being the author of the child does
  not help. The author of the parent, the people named on it and administrators pass it. A restricted branch is therefore
  invisible as a whole, so a visible page never shows a hidden parent in its breadcrumb.
* **Moving** a page below a parent you cannot see is refused. Moving it under a restricted parent restricts it.
* On a workspace page an edit list grants the right only on that page; to let a team edit a whole branch, name them on each page.


## Pictures

Paste a picture (Ctrl/Cmd+V) into the page editor or a page comment: it is uploaded to `POST /rest/api/2/pages/:id/images` (needs edit or comment rights, PNG/JPEG/GIF/WebP, 10 MB) and the Markdown gets a site-relative link. Pictures are not public: `GET /rest/api/2/pages/:id/images/:name` checks that the caller may view the page (view restrictions included) and redirects to a short-lived signed link.

## Panels and diagrams

Available wherever Markdown is rendered (pages, comments, issues).

Panels:

```
:::info Optional title
Text with **Markdown** inside.
:::
```

Kinds: `info`, `note`, `warning`, `success`, `error`, and `expand` (collapsible; the title is the clickable line). Panels do not nest.

Diagrams: a fenced block with the language `mermaid` is drawn in the browser (flowchart, sequence, Gantt, class, state, ER, ...). The library is loaded only when a text contains such a block, runs in Mermaid's `strict` security mode, and a broken diagram stays visible as its source.

## Diagrams (draw.io)

In the page editor, **Diagram** opens the draw.io editor in a dialog. Saving stores the diagram as a PNG with its own XML inside (a page picture, so it is private and follows the page's view restrictions) and appends `![Diagram](...)` to the text. In view mode, click a diagram to edit it: the editor opens with the same drawing, and saving replaces the picture in the page and creates a new page version.

The editor is the open draw.io web app, loaded in an iframe from `https://embed.diagrams.net`; the drawing stays in the browser and is sent to Veqsio only when you save. To keep even the editor files inside your network, run your own draw.io (the `jgraph/drawio` image, Apache-2.0) and enter its address under **Administration > Instance settings > Pages > draw.io editor address** (`https://drawio.example.com`; plain `http://` only for localhost). The setting applies within a few seconds, no rebuild; `NEXT_PUBLIC_DRAWIO_URL` stays as the default at build time. Veqsio checks that messages come from exactly that address.

## Tables and export

**Tables.** In a page (and in comments and issues) a table can be sorted: click a column header (ascending, descending, original order; click again). Numbers (`1,234.5`, `12%`, `$5`), dates (`2026-12-11`) and text sort as what they are, empty cells stay last. A table with six or more rows also gets a filter box above it (every word must appear in the row). Sorting and filtering only change what is shown; the text of the page is untouched.

**Export.** The **Export** menu on a page offers:
- **PDF (print)**: a clean copy opens in a new window and the print dialog appears; choose "Save as PDF". Browsers that block pop-ups need the site allowed.
- **Word (.doc)**: a Word-readable file with the page as shown (panels, tables, pictures embedded). Diagrams drawn from Mermaid code are vector images that Word may not show; the PDF route keeps them.
- **Markdown (.md)**: the page text as it is stored.

Exports always contain every table row (a filter in use is ignored), open collapsible sections, and leave the page controls out.

## Demo data

`packages/db/seed-demo-pages.ts` adds four demo pages (Team handbook, Formatting showcase with panels, Mermaid diagrams and a sortable table, Leadership notes restricted to administrators, and Budget 2027 under it that inherits the restriction). `seed-demo.ts` calls it; on a demo database seeded earlier run `bun run seed:demo-pages` in `packages/db` (safe to repeat).
