# Importing a wiki into Pages (Confluence, XWiki, MediaWiki, DokuWiki, Markdown)

For Confluence use **Administration → Import and migration → Confluence** (XML space export or a live Confluence Cloud
connection, attachments, restrictions, re-runnable): see [pages.md](pages.md#import-from-confluence). The page below
describes the generic file import.

Admin → **Import from other tools → Confluence and XWiki (Pages)**, or `POST /rest/api/2/migration/wiki/import` (multipart, administrators only).

| Field | Meaning |
|---|---|
| `source` | `confluence`, `xwiki`, `markdown`, `mediawiki` or `dokuwiki` |
| `file` | the export file (ZIP, XAR, or the XML itself for MediaWiki), up to 512 MB |
| `projectKey` | optional: import as pages of this project; empty = workspace pages |
| `parentId` | optional: put the imported tree under this existing page |
| `dryRun` | `true` converts everything and returns the report without writing anything |

Run the **preview** first. The report lists the pages found, the pictures, the files that cannot be stored on a page and every macro or syntax
that had no equivalent. Nothing is written by a preview.

## How to get the export

- **Confluence** (Cloud or Data Center): Space settings → Content tools → Export → **XML**. The ZIP contains `entities.xml` and the attachments.
- **XWiki**: Administer Wiki → Content → Export → **XAR** (a ZIP with `package.xml` and one XML file per page).
- **Markdown**: zip a folder of `.md` files: exports of Outline, BookStack, Wiki.js, GitBook or Notion (Markdown & CSV), an Obsidian vault, a docs folder.
- **MediaWiki**: Special:Export (or `dumpBackup.php`), the XML file or a ZIP that holds it.
- **DokuWiki**: a ZIP of the `data/pages` folder, with `data/media` next to it if you want the pictures.

## What is imported

| | Confluence | XWiki |
|---|---|---|
| Page tree | parent/child pages | `<Space>.WebHome` is the parent of the pages in its space |
| Versions | only the current version | only the current version |
| Headings, bold, italic, strike, lists, tables, links, quotes, rules | yes | yes |
| Code | `code` and `noformat` macros → fenced blocks (with language) | `{{code}}` → fenced block |
| Panels | `info`, `note`, `warning`, `tip`, `success`, `panel` → panels; `expand` → collapsible | `{{info}}`, `{{warning}}`, `{{error}}`, `{{success}}` |
| Links to other pages | by title → link to the imported page (plain text if the page is not in the export) | by page name |
| Pictures | attached PNG/JPEG/GIF/WebP become page pictures (private, follow the page's restrictions) | same, from the attachments in the XAR |
| Other attachments | listed in the report, **not** imported | listed in the report, not imported |
| Status macro, Jira issue key | status → bold text, `jira` key → the key as text | – |
| Task lists | → checkbox lists | – |

Not imported: page history, comments, labels, page restrictions, user mentions (shown as `@user`), dynamic macros (table of contents, children lists,
page trees, includes, draw.io/Gliffy diagrams, Jira issue lists). Each of them is named in the report so nothing disappears silently. Pages are
created by the administrator who runs the import; authors and dates are not carried over.

## Limits

- The whole file is read in one request (512 MB at most). Larger spaces: export them in parts.
- ZIP64 and encrypted archives are refused.
- The import is **not** idempotent: running it twice creates the pages twice (use a preview to check before importing, or import under a dedicated parent with `parentId`).
- Verified with synthetic exports (unit tests, `src/migration/wiki/wiki.test.ts`, and an end-to-end run); not yet with a large real Confluence or XWiki space.

## Markdown, MediaWiki and DokuWiki

| | Markdown folder | MediaWiki | DokuWiki |
|---|---|---|---|
| Page tree | folders; `Folder.md` or `Folder/index.md` (also README.md, `_index.md`) is the page of its folder; a folder without one becomes an empty page listing its children | a slash in a title (`A/B`) makes `B` a child of `A` | namespaces; `ns:start` or the page named like the namespace is the parent; a namespace without one becomes an empty page listing its children |
| Title | front matter `title:`, else the first `# heading`, else the file name (Notion's 32-character id suffix is removed) | the page title | the first heading, else the page name |
| Text | kept as it is | headings, bold/italic, lists, definition lists, preformatted text, `<pre>`, tables (without merged cells), external and internal links, `<nowiki>` | headings, bold/italic/mono/strike, lists, tables, `<code>`/`<file>`, indented code, quotes, links, images, footnotes (as a parenthesis) |
| Links between pages | relative links to `.md` files and Obsidian `[[wiki links]]` | `[[Page]]`, `[[Page\|label]]`, `[[Page#Section]]` | `[[ns:page\|label]]` (relative to the current namespace; `[[:ns:page]]` is absolute) |
| Pictures | relative image files (and Obsidian `![[file]]`) | not in an XML export: replaced by an `[image: caption]` note | `{{ns:file.png?200\|title}}` from `data/media` |
| Not converted | non-image files that are linked (listed in the report) | templates and magic words (named in the report), footnotes, galleries, merged table cells, namespaces other than the main one, redirects | `<html>`/`<php>` blocks, plugin syntax, rowspan |

The syntax rules were checked against the MediaWiki help pages (Formatting, Links, Tables, Images, Export), DokuWiki's own `wiki:syntax`
page and the XWiki rendering test files. Two things the vendors do not document publicly and that were built from the known formats:
the layout of Confluence's `entities.xml` export and the attachment elements in an XWiki XML file. They are covered by synthetic test files only.

The outline of a page ("On this page") is generated by Veqsio, so table-of-contents macros (`toc`, `__TOC__`, `~~NOTOC~~`) are dropped without
a warning; child-page macros (Confluence `children`/`pagetree`, XWiki `children`/`documentTree`) become a list of links to the imported child pages.

## Why attachments other than pictures are not imported

A page can hold pictures only (they are stored privately next to the page and follow its restrictions). Documents such as PDF or Office files have no
place on a page yet, so they are listed in the report instead of being silently dropped. Page attachments are a feature of their own and are
listed in docs/todo.md (item 1b).
