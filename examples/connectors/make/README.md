# Make (Integromat) recipe for Veqsio

There is no published Make app. This is the recipe with Make's built-in modules, nothing to install; `app/` holds a draft custom app definition (see below). Not run on a live Make account: module names and options are from Make's documentation, check them in the editor.

Background, events and payloads: [docs/automation-platforms.md](../../../docs/automation-platforms.md).

## Trigger: Veqsio event starts a scenario

1. New scenario, first module **Webhooks, Custom webhook**. Add a webhook, name it, copy the address (`https://hook.<zone>.make.com/...`). Optionally switch on **Get request headers** and **JSON pass-through** if you want to verify the signature (below).
2. Press **Run once** so Make waits for data.
3. In Veqsio (administrator): register a webhook for the project with that address.

   ```bash
   curl -X POST "$VEQSIO/rest/api/2/webhook" -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
     -d '{"url":"https://hook.eu1.make.com/xxxx","projectId":1,"events":["issue.created"],"secret":"long-random-string"}'
   ```
4. Send a sample so Make learns the fields: `POST $VEQSIO/rest/api/2/webhook/<id>/test` with `{"event":"issue.created"}`. Make shows "Successfully determined". The fields are `event`, `timestamp` and `payload.*` (`payload.issueKey`, `payload.summary`, ...).
5. Make receives only the events you listed. One Veqsio webhook can list several events; add a **Router** or a filter on `event` to branch.

Make answers 200 "Accepted" at once, so Veqsio's 30 s timeout and retries are not a problem. A scenario that is switched off makes Make answer an error; after 10 failed deliveries in a row Veqsio switches the webhook off (`PUT /rest/api/2/webhook/<id>` with `{"active":true}` to resume).

### Optional: check the signature

With "Get request headers" and "JSON pass-through" on, add a filter after the webhook: the header `x-veqsio-signature` must equal `sha256=` + `sha256(<raw data>; hex; <secret>)` (Make's `sha256` function with a key computes an HMAC). We did not try this in Make. If it does not work out, the long random webhook address is the only protection; do not put the scenario's address anywhere public.

## Action: Veqsio from a scenario

Module **HTTP, Make a request** (use *Make a request*, not the OAuth variants). Common settings: header `Authorization` = `Bearer <personal access token>`, `Content-Type` = `application/json`, **Parse response** = Yes, **Evaluate all states as errors** (so a 4xx stops the scenario and shows Veqsio's `errorMessages`). Store the token in a Make keychain entry or a data store variable rather than in every module. Token scopes: `read:issues` for search, `write:issues` for the rest.

| Action | URL | Method | Body type, body |
| --- | --- | --- | --- |
| Create issue | `https://veqsio.example.com/rest/api/2/issue` | POST | Raw, JSON: `{"fields":{"project":{"id":1},"issuetype":{"id":1},"summary":"{{1.payload.summary}}"}}` |
| Add comment | `.../rest/api/2/issue/{{key}}/comment` | POST | Raw, JSON: `{"body":"text"}` |
| List transitions | `.../rest/api/2/issue/{{key}}/transitions` | GET | none; result `transitions[].id` and `.name` |
| Transition | `.../rest/api/2/issue/{{key}}/transitions` | POST | Raw, JSON: `{"transition":{"id":"1"},"comment":"optional"}` (answers `{}`) |
| Search (JQL) | `.../rest/api/2/search` | GET | Query string: `jql`, `maxResults`, `startAt` (let Make encode it) |
| Get issue | `.../rest/api/2/issue/{{key}}` | GET | none |

Notes:

* `project.id` and `issuetype.id` are numbers, not keys. `GET /rest/api/2/project` and `/issuetype` list them. In Raw JSON bodies map text with the **JSON** helper (or escape quotes), or a summary with a quote in it breaks the body.
* Search returns `issues[]`; Make shows them as a bundle array, use an **Iterator** or *Array aggregator* as needed. Paging: repeat with `startAt` until `startAt >= total`.
* Transition ids depend on the project's workflow. Look them up with *List transitions* first when the project is not fixed.

## Custom app definition (`app/`)

A draft of a Make custom app: `base.json`, `connection.json`, `webhook.json` (instant trigger that registers and removes the Veqsio webhook) and four modules (create issue, add comment, transition, search). Each file holds the blocks to paste into the matching tabs of Make's app editor. The block layout was written from knowledge of Make's format and **has never been loaded into Make**; expect to adjust names there. The requests themselves are run against the Veqsio API by `packages/api/tests/integration/connectors.api.ts`.

Limits: ids are typed by hand (no dropdown RPCs), and the webhook trigger does not check `X-Veqsio-Signature`, so the Make hook address is its only protection. Publishing steps: [../PUBLISHING.md](../PUBLISHING.md).
