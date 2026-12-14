# n8n-nodes-veqsio

n8n community nodes for Veqsio. Source only: not published to npm, not reviewed by n8n.

* **Veqsio** (regular node), resource Issue: Create, Get, Update, Search (JQL), Transition, Add Comment.
* **Veqsio Trigger**: registers an outgoing webhook in Veqsio when the workflow is activated, deletes it when it is deactivated, and checks `X-Veqsio-Signature` on every call (a call with a wrong or missing signature gets 401 and starts nothing). Events: issue created, updated, transitioned; comment added; sprint started, closed; SLA breached, warning; approval requested, decided; major incident.
* Credential **Veqsio API**: base URL and personal access token. "Test" calls `GET /rest/api/2/myself`.

## Status, honestly

* `npm install && npm run build` (TypeScript 5, `n8n-workflow` 3.x) compiles without errors. The signature helper was run against known inputs.
* **Not loaded into a running n8n and not run against a Veqsio instance.** The request bodies follow the Veqsio code and tests, but nobody has clicked through the nodes yet. Treat it as a first draft and test each operation.
* No linter (`@n8n/scan-community-package`, `eslint-plugin-n8n-nodes-base`) was run. n8n's verification for the community-nodes list has its own rules (for instance a verified node may not have runtime dependencies, which this one does not).

## Install (self-hosted n8n)

From a folder, to try it:

```bash
cd examples/connectors/n8n
npm install
npm run build
# link into n8n's custom folder (the folder is ~/.n8n/custom for a default install)
mkdir -p ~/.n8n/custom && cp -r . ~/.n8n/custom/n8n-nodes-veqsio   # or: npm link, then npm link n8n-nodes-veqsio in ~/.n8n/custom
```

Restart n8n. Once published to npm: Settings, Community nodes, Install, `n8n-nodes-veqsio`.

## Use

1. In Veqsio create a personal access token (Profile, Tokens). The `Veqsio` node needs `read:issues` and `write:issues`. The `Veqsio Trigger` registers a webhook, which only administrators may do: use an administrator's token with the `admin` scope for the trigger credential (a second, narrower credential for the action nodes is fine).
2. In n8n add the credential **Veqsio API** with your instance URL (no trailing slash) and the token, then press Test.
3. Trigger: pick the project (a webhook belongs to one project and only gets that project's events) and the events. "Listen for test event" registers a webhook with n8n's test URL; the workflow's production URL is registered when you activate the workflow. The secret is generated per webhook and kept in the workflow's static data.
4. To show n8n the data structure without waiting for a real event, an administrator can send a sample: `POST /rest/api/2/webhook/<id>/test` with `{"event":"issue.created"}` (the webhook id is in Veqsio under Administration, Webhooks, or `GET /rest/api/2/webhook`). Sample deliveries carry `"test": true`.

The trigger output is `{event, timestamp, payload, deliveryId}`; `payload` is described in [docs/automation-platforms.md](../../../docs/automation-platforms.md).

## Known limits

* The trigger needs n8n to hand the node the raw request body (`req.rawBody`). n8n does this for JSON webhooks; if it ever does not, the node refuses every call rather than skip the check.
* If the workflow is deactivated while Veqsio is unreachable, the webhook stays in Veqsio; delete it there (Veqsio switches a webhook off by itself after 10 failed deliveries).
* Project, issue type and transition lists are loaded with the credential's rights. Priority and assignee are numeric ids.
* `issue.deleted` is not offered: Veqsio does not deliver it.

## Publish (owner steps)

1. Pick the final package name and the author fields in `package.json`; `npm login`; `npm publish` (the `prepublishOnly` script builds). For n8n's verified list publish with provenance from GitHub Actions and follow n8n's current community-node guidelines, which change; read them first.
2. Test on a real n8n, including activate and deactivate of the trigger and a token with too few rights.
