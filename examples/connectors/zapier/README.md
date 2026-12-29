# Veqsio for Zapier

Source of a Zapier app (zapier-platform-core 19, plain JavaScript). Not registered, not pushed, never run on Zapier.

| | |
| --- | --- |
| Authentication | custom: Veqsio URL + personal access token (`Authorization: Bearer`); test = `GET /rest/api/2/myself` |
| Triggers (REST hooks) | New Issue (`issue.created`), Issue Updated (`issue.updated`), Issue Transitioned (`issue.transitioned`), New Comment (`comment.added`) |
| Actions | Create Issue, Add Comment, Transition Issue |
| Search | Find Issue by JQL |
| Hidden helpers | project list, issue type list, transition list (dropdowns) |

Every trigger asks for a project because a Veqsio webhook belongs to one project. Subscribing does `POST /rest/api/2/webhook` with Zapier's `targetUrl`, unsubscribing `DELETE /rest/api/2/webhook/{id}`. Both need an **administrator's token with the `admin` scope**; actions and the search work with `read:issues` + `write:issues`. Each trigger has sample data taken from the real payloads and a `performList` (recent issues or comments) for "Test trigger".

## What was checked

* `npm test`: signature logic, app definition shape, triggers, actions, search and dropdowns against a scripted `z.request`.
* `packages/api/tests/integration/connectors.api.ts`: connection test, dropdowns, create, comment, transition, search, subscribe/unsubscribe and trigger test data against the real Veqsio API.
* App definition validated locally with `zapier-platform-schema` and `zapier-platform validate --without-style`: no errors. The style checks run on Zapier's servers and were not repeated after the last changes.
* **Not checked:** anything on Zapier itself. How Zapier presents the hook request to `perform` was taken from its documentation, not observed.

## Signature check

Veqsio signs deliveries with the webhook secret. This app derives the secret from the access token (`HMAC-SHA256(token, "veqsio-zapier-webhook")`), because Zapier hands `perform` only `authData` and no data stored at subscribe time. `perform` checks `X-Veqsio-Signature` over `bundle.rawRequest.content`. If Zapier does not provide the headers or the raw body there, the check is skipped and the event is delivered anyway (the hook URL is unguessable); a wrong signature, when one is present, drops the event. Look at a real delivery in Zapier's request log and, if `rawRequest` has no headers, say so in the listing or remove the check.

A consequence: rotating the token changes the secret, so existing Zaps must be turned off and on (this re-subscribes).

## Steps for the owner

1. Create a Zapier developer account (free) and install the CLI: `npm install` here, then `npx zapier-platform login`.
2. `npx zapier-platform register "Veqsio"` creates the app and writes `.zapierapprc` (see `.zapierapprc.example`). The name must be unique on Zapier; the app name and logo should respect the Veqsio trademark policy.
3. Replace the placeholder `logo.png` (256x256) with your logo.
4. `npx zapier-platform validate`, then `npx zapier-platform push`. The version is private to you.
5. Try it: make a Zap with Veqsio as trigger, connect with an administrator token, press "Test trigger", create an issue, see it arrive. Try every action. Check that turning the Zap off deletes the webhook in Veqsio (`GET /rest/api/2/webhook`).
6. Share: `npx zapier-platform invite someone@example.com` for individual testers, or `zapier-platform users:add` / `promote` and a shareable invite link for a private integration; neither needs Zapier's review.
7. Public listing is a separate process: Zapier reviews the integration (the style warnings above, a working public demo instance or test account for their reviewers, an app description, support contact, privacy policy). Zapier states the current requirements and the review time on its platform documentation; read them before you start. Until then the app is invite-only.

Note for self-hosted users of a listed app: Veqsio must be reachable from the internet for Zapier, and Veqsio must reach `hooks.zapier.com`.
