# Calendar subscription and web links

## Calendar subscription (iCalendar)

Profile > **Calendar subscription** gives you a private address that Google Calendar, Outlook and Apple Calendar can subscribe to. It lists, as all-day entries with a link back to the issue:

- the **due dates of your open issues** (assigned to you, no resolution, with a due date). With `?filter=<id>` the source is one of your saved filters instead (open issues of that filter that have a due date);
- with the **Plans module**: absences. `?absences=own` (default) shows your own leave, `all` adds everybody in the plans you may see, `none` leaves them out.

Settings are part of the address, so the profile card builds it for you: `https://<host>/rest/api/2/calendar/feed/<token>.ics?filter=12&absences=all`.

**Privacy.** A calendar app cannot sign in, so the token in the address is the credential. Anybody who has the address can read the feed, so treat it like a password. It never contains more than you could see in the app: it is computed as you at every request, with your project permissions and issue security levels. Tokens are stored hashed (for lookup) and encrypted (so the profile can show the address again). "Create a new address" replaces the token and the old address stops at once; "Turn off" removes it. A disabled account stops serving its feed. A wrong token, a revoked one and an unknown filter all answer the same 404.

**Limits and behaviour.**
- Up to 2000 issues per feed. Due dates are taken as calendar days in UTC.
- Entries are marked transparent: they do not make you "busy" in free/busy views.
- Calendars poll on their own schedule; Google Calendar refreshes subscribed calendars only every few hours, so a new due date can take that long to appear.
- A hosted calendar (Google) fetches the feed from the internet. If the **IP allow-list** is on (docs/security.md), those requests are refused like any other from outside the list; Outlook or Apple Calendar on a listed network still work.
- API: `GET/POST/DELETE /rest/api/2/calendar/feed` (session or a full-access token). Scoped personal access tokens cannot use it.

**For module authors.** `hooks.calendarEvents(input, ctx)` in the SDK lets a module add entries to the feed (`input.userId`, a `from`/`to` window and `scope: 'own' | 'all'`). Return only what that person may see; a failure is logged and the feed is served without it.

## Web links on issues

Issue header > **Web link** (or the command palette: "Add web link") adds a link to a Confluence page, a Google Docs, Sheets, Slides, Forms or Drive item, a Figma file or any other web address. It appears as a card under the linked issues: product, kind of document and a title.

The title is taken from the **address**: Confluence and Figma put the page or file name in the path. A title you type always wins. Google addresses carry no title, so those cards show the kind ("Spreadsheet") unless you type one.

**No fetching.** The server never requests the linked address. Confluence, Google and Figma documents are private in practice (a request would get a sign-in page), and fetching user-supplied addresses from the server would be an SSRF risk. The cost is that cards cannot show a thumbnail or the real title of a Google document.

**Rules.** Only `http://` and `https://` addresses, no embedded user name or password, at most 2000 characters, the same address once per issue (409), at most 50 per issue. Adding and removing needs the **Link issues** permission; reading needs access to the issue. Links open in a new tab with `noopener`. Not shown on the customer portal.

API: `GET/POST /rest/api/2/issue/{key}/weblink`, `DELETE /rest/api/2/issue/{key}/weblink/{id}` (scoped tokens need `read:issues` / `write:issues`).
