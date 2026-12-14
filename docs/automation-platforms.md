# Connecting Veqsio to Zapier, Make and n8n

Veqsio has no listed app on Zapier, Make or n8n yet. What works today, with nothing to install, is the generic webhook and HTTP modules of each platform:

* **Veqsio to the platform:** an outgoing webhook ([Webhooks](#outgoing-webhooks)) posts every event as JSON to the platform's webhook URL.
* **Platform to Veqsio:** the platform's HTTP module calls the REST API with a personal access token ([Calling Veqsio](#calling-veqsio-from-the-platform)).

Source for an n8n community node and a Zapier app is in `examples/connectors/` (not published, see their READMEs). For Make there is a recipe, no packaged app ([examples/connectors/make/README.md](../examples/connectors/make/README.md)).

Status: everything below was checked against the code and the automated tests of Veqsio. None of it was run against a live Zapier, Make or n8n account. Where a platform behaviour is from memory of its documentation, the text says so.

## Outgoing webhooks

Webhook registration is **administrator only**:

* the user needs the global permission `ADMINISTER`, and
* a personal access token must have the scope `admin` (or `*`). A token with only `write:issues` gets 403 on `/rest/api/2/webhook`.

So a Zap, scenario or workflow that registers the webhook itself (the n8n trigger and the Zapier triggers in `examples/connectors/` do) needs an administrator's token. If you do not want to hand that out, an administrator registers the webhook once with `curl` or in the UI and pastes the platform's URL.

```bash
curl -X POST "$VEQSIO/rest/api/2/webhook" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"url":"https://hooks.example.com/abc","projectId":1,"events":["issue.created","comment.added"],"secret":"choose-a-long-random-string"}'
# 201 {"id":7,"self":"/rest/api/2/webhook/7"}
```

Things that are easy to miss:

* **Project or everything.** A webhook with a `projectId` receives the events of that project only. A webhook registered without a project (`projectId` null or left out) receives the events of **every** project. The connectors in `examples/connectors` ask for a project, which is what you usually want for a trigger.
* `events` must be non-empty. Accepted: every name in the table below, including `issue.deleted`.
* Delivery: `POST`, 30 s timeout, up to 3 attempts (waits of 1 s and 2 s), any 2xx counts as delivered. After 10 deliveries in a row that failed the hook is switched off; `PUT /rest/api/2/webhook/{id}` with `{"active":true}` switches it on again. `GET /rest/api/2/webhook/{id}/delivery` lists the recent attempts with the response of the receiver. Answer quickly and do the work afterwards.
* Veqsio must be able to reach the platform. On Veqsio Cloud and with `VEQSIO_BLOCK_PRIVATE_EGRESS=1` private addresses are refused, so a self-hosted n8n on a private IP needs the guard off (it is off by default on self-hosted installs).
* `GET /rest/api/2/webhook` never returns the secret, only `hasSecret`.

### What a delivery looks like

Headers: `Content-Type: application/json`, `User-Agent: Veqsio-Webhook/1.0`, `X-Veqsio-Event: <event>`, `X-Veqsio-Delivery: <uuid>` and, when the webhook has a secret, `X-Veqsio-Signature: sha256=<hex>`.

Body: `{"event": "...", "timestamp": "<ISO 8601>", "payload": {...}}`. `payload` is event specific (table below). `priority` and `assignee` are left out when empty.

### Verifying the signature

`X-Veqsio-Signature` is `sha256=` followed by the hex HMAC-SHA256 of the **raw request body** with the webhook secret as key. Compute it over the bytes you received, not over re-serialised JSON.

```js
const crypto = require('crypto');
const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
const ok = header.length === expected.length && crypto.timingSafeEqual(Buffer.from(header), Buffer.from(expected));
```

Whether you can do this depends on the platform:

| Platform | Signature check |
| --- | --- |
| n8n | Yes. The `Veqsio Trigger` node in `examples/connectors/n8n` does it. With the plain Webhook node: set option **Raw Body**, add a Code node using `crypto` (the n8n environment must allow it: `NODE_FUNCTION_ALLOW_BUILTIN=crypto`) and read the header from `$json.headers`. |
| Make | The custom webhook can show the request headers ("Get request headers") and pass the JSON through unparsed ("JSON pass-through"); then compute `sha256(<raw>; hex; <secret>)` in a filter. Not tried by us. If that is too fiddly, rely on the unguessable webhook URL. |
| Zapier | "Webhooks by Zapier" Catch Hook does not expose request headers, so the signature cannot be checked there; the hook URL is the secret. The Zapier app in `examples/connectors/zapier` checks it when Zapier hands the headers to the code (see its README). |

### Let the platform learn the data structure

The platforms build their field mapping from the first delivery they see.

1. Create the trigger in the platform and copy its webhook URL (n8n: "Listen for test event", Make: "Run once", Zapier: "Test trigger").
2. Register the webhook in Veqsio with that URL.
3. Send a test delivery of the event you care about:

```bash
curl -X POST "$VEQSIO/rest/api/2/webhook/7/test" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"event":"issue.transitioned"}'
```

The body is a sample with the real field names (`"test": true` is added so you can tell it from a real event) and is signed like a real delivery. Without a body you get a bare `{"event":"ping","payload":{"test":true}}`, which teaches the platform nothing about the payload.

You can also trigger the real event (create an issue); the platform then learns the real shape, including `priority` and `assignee` when they are set.

### Events

All payloads also carry what is listed in the sample; `projectId` and `issueId` are numeric ids. Samples are shortened; the full set of fields is `SAMPLE_PAYLOADS` in `packages/api/src/services/webhooks.ts`, which is what the test delivery sends.

| Event | When | Sample payload |
| --- | --- | --- |
| `issue.created` | an issue is created (REST, UI, templates) | `{"issueKey":"DEMO-1","summary":"...","projectName":"Demo","reporterName":"Alex","priority":"High","assignee":"Sam","issueUrl":"...","projectId":1,"issueId":1}` |
| `issue.updated` | fields are edited, or an issue is assigned | `{"issueKey":"DEMO-1",...,"authorName":"Alex","changes":[{"field":"priority","oldValue":"Medium","newValue":"High"}],...}` (an assignment sends `assignerName` and `assignedTo` instead of `changes`) |
| `issue.transitioned` | the status changes, through a workflow transition or a status edit | `{"issueKey":"DEMO-1",...,"changes":[{"field":"status","oldValue":"To Do","newValue":"In Progress"}],...}` |
| `comment.added` | a comment is added | `{"issueKey":"DEMO-1",...,"authorName":"Alex","commentBody":"...","issueUrl":".../issues/DEMO-1?comment=1","commentId":1,...}` |
| `sprint.started` | a sprint is started | `{"sprintName":"Sprint 1","goal":"...","boardName":"...","startDate":"12/1/2026","endDate":"12/15/2026","sprintUrl":"...","sprintId":1,"boardId":1,"projectId":1}` |
| `sprint.closed` | a sprint is completed | `{"sprintName":"Sprint 1","goal":"...","boardName":"...","completedIssues":5,"totalIssues":5,"sprintUrl":"...","sprintId":1,"boardId":1,"projectId":1}` |
| `sla.breached` | a service desk SLA target is missed | `{"issueKey":"DEMO-1","summary":"...","projectName":"...","slaName":"Time to resolution","targetText":"4 hours","issueUrl":"...","projectId":1,"issueId":1,"slaId":1}` |
| `sla.warning` | a service desk SLA is about to be missed | as `sla.breached` plus `"remainingText":"30 minutes"` |
| `approval.requested` | an approval is requested (not for reminders) | `{"projectId":1,"issueId":1,"issueKey":"DEMO-1","approvalId":1,"name":"...","rule":"all","approverIds":[2],"requestedBy":1}` |
| `approval.decided` | an approval is completed (approved, declined, expired or auto-approved; `completedBy` is `decisions`, `expiry` or `auto_rule`) | `{"projectId":1,"issueId":1,"issueKey":"DEMO-1","approvalId":1,"name":"...","status":"approved","completedBy":"decisions"}` |
| `incident.major` | a major incident is declared (ITSM module) | `{"projectId":1,"issueKey":"DEMO-1","summary":"...","priority":"Highest","declaredBy":"Alex","message":null,"url":"..."}` |
| `issue.deleted` | when an issue is deleted through the API or the web app (not when a whole project is deleted) | `issueKey`, `summary`, `projectName`, `authorName`, `projectId`, `issueId` |

Notes on what the payload does not contain:

* There is no actor id and no full issue. For the whole issue call `GET /rest/api/2/issue/{issueKey}` with the token.
* `comment.added` is never delivered for internal notes of service requests (staff-only), the same rule as for plugins and chat channels. Public comments carry the comment text, so point webhooks only at platforms where that is acceptable.
* `issue.transitioned` is delivered for transitions made through `POST /rest/api/2/issue/{key}/transitions` and for a status edit through `PUT /rest/api/2/issue/{key}`. Transitions done by automation rules, by an approval's automatic transition and in bulk were not checked.
* A transition through the transitions endpoint (what the board and most scripts use) sent no `issue.transitioned` event at all. It does now (change made together with this document); older instances do not.

## Calling Veqsio from the platform

Use the platform's HTTP module with the header `Authorization: Bearer <personal access token>` and `Content-Type: application/json`. Create the token under Profile, Tokens.

Recommended scopes, smallest first:

| Use | Scope |
| --- | --- |
| search, read issues and comments | `read:issues` (and `read:projects` to list projects) |
| create, update, comment, transition | `write:issues` (implies `read:issues`) |
| register and delete webhooks (the n8n trigger, the Zapier triggers) | `admin`, of an administrator |
| `GET /rest/api/2/myself` (connection test) | any scope |

Create a **dedicated user** for the platform (so the history shows who acted and the permissions are explicit) and give it only the projects it needs. Tokens expire; the platform fails with 401 when it does, so note the date. The token acts with the permissions of its user: a transition that the user may not do answers 400/403 with `{"errorMessages":[...]}`.

### Create an issue

`projectId` and `issuetype` are **numeric ids** (a project key is not accepted). Find them with `GET /rest/api/2/project` and `GET /rest/api/2/issuetype`.

```
POST /rest/api/2/issue
{"fields":{"project":{"id":1},"issuetype":{"id":1},"summary":"Printer on fire","description":"Third floor","priority":{"id":2},"assignee":{"id":3},"labels":["ops"]}}
-> 201 {"id":42,"key":"DEMO-42","self":"/rest/api/2/issue/DEMO-42"}
```

### Add a comment

```
POST /rest/api/2/issue/DEMO-42/comment
{"body":"Seen by the on-call engineer"}
-> 201 {"id":"7","author":{...},"body":"...","internal":false,"created":"..."}
```

### Transition an issue

First read the transitions the token's user may use now, then post one:

```
GET  /rest/api/2/issue/DEMO-42/transitions   -> {"transitions":[{"id":1,"name":"Start Progress","to":{"name":"In Progress"}, ...}]}
POST /rest/api/2/issue/DEMO-42/transitions
{"transition":{"id":"1"},"comment":"Starting"}      -> 200 {}
```

The ids belong to the workflow of the issue's project; do not hard-code them across projects.

### Search with JQL

```
GET /rest/api/2/search?jql=project%20%3D%20DEMO%20AND%20status%20%3D%20%22In%20Progress%22%20ORDER%20BY%20updated%20DESC&maxResults=50&startAt=0
-> {"startAt":0,"maxResults":50,"total":12,"issues":[{"id":42,"key":"DEMO-42","fields":{"summary":"...","status":{"name":"..."},...}}]}
```

JQL syntax: [jql.md](jql.md). Only issues the token's user may see are returned. `maxResults` is capped at 1000; page with `startAt` until `startAt >= total`.

### Update an issue

`PUT /rest/api/2/issue/DEMO-42` with `{"fields":{"summary":"New title","priority":{"id":1}}}` answers the updated issue.

## Per platform

**Zapier.** Today: *Webhooks by Zapier* "Catch Hook" as the trigger (copy its URL into the Veqsio webhook), and "Webhooks by Zapier" custom request actions (POST/GET/PUT with the header above) for create, comment, transition and search. A Zapier app with proper triggers and actions: `examples/connectors/zapier`.

**Make.** Trigger: module *Webhooks, Custom webhook*; the URL goes into the Veqsio webhook; send a test delivery so "Determine data structure" sees the fields. Actions: module *HTTP, Make a request*. Step by step: [examples/connectors/make/README.md](../examples/connectors/make/README.md). A packaged Make custom app was not built.

**n8n.** Trigger: *Webhook* node (URL goes into the Veqsio webhook) or the community node `Veqsio Trigger`; actions: *HTTP Request* node with a "Header Auth" credential (`Authorization` = `Bearer <token>`) or the community node `Veqsio`. Source and install steps: `examples/connectors/n8n`.
