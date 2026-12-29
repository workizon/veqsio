# Publishing checklist (owner, with your own accounts)

Nothing has been published and no Zapier, n8n, Make, Slack or Microsoft account was used. Platform rules change: read each platform's current requirements before you submit.

## Before any of them
- [ ] A public Veqsio over https with a test account and sample data for reviewers (not the public demo: it refuses webhooks).
- [ ] Privacy policy, terms and support addresses on your site.
- [ ] Your real logo (256x256 for Zapier; 192x192 and 32x32 for Teams). The PNG files in the repository are placeholders.
- [ ] Decide the licence of the connectors: they declare MIT, the main repository is AGPL.

## n8n (`n8n/`)
- [ ] `npm install && npm test`
- [ ] Try it on a real n8n: credential test, each operation, activate and deactivate the trigger.
- [ ] Add `repository` (public Git URL) and `author.email` to `package.json`; check the name `n8n-nodes-veqsio` is free.
- [ ] `npm login`, then `npm publish`. For n8n's verified list, publish from GitHub Actions with provenance and submit in n8n's creator portal.

## Zapier (`zapier/`)
- [ ] `npm install && npm test`
- [ ] Developer account, `npx zapier-platform login`, `npx zapier-platform register "Veqsio"`.
- [ ] `npx zapier-platform validate` (sends the definition to Zapier for the style checks), then `push`.
- [ ] Make real Zaps with every trigger and action. Look in the request log whether the hook request carries headers and raw body (needed for the signature check, see README).
- [ ] Public listing: submit for Zapier's review with the reviewer account; until then share by invite link.

## Make (`make/app/`)
- [ ] Create a custom app in Make, paste the blocks, test connection, trigger and each module.
- [ ] Add dropdowns (RPCs) for project, issue type and transition if you want to submit it for review.
- [ ] Request review in Make only after that; until then share the invite link.

## Slack and Teams (`../chat-apps/`)
Installing into your own workspace or organisation needs no review (see `../chat-apps/README.md`).
- [ ] Try both against a real workspace and tenant: link, every command, link previews.
- [ ] A listing in Slack Marketplace would additionally need OAuth installation for many workspaces, which is **not built** (one bot token and one signing secret per Veqsio instance).
- [ ] A Teams Store listing would need a multi-organisation bot, also **not built** (one tenant).
