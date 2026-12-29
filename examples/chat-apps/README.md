# Veqsio chat apps: Slack and Microsoft Teams

Two-way apps you install in your own Slack workspace or Microsoft 365 organisation and point at your own Veqsio. Nothing here is listed in a store. **Tested with the automated tests of Veqsio only (signed requests made by the tests), never against a live Slack workspace or Teams tenant.**

Both need: Veqsio reachable over public https, `PUBLIC_URL` set, `SECRETS_ENCRYPTION_KEY` set, and the switches **Integrations** and **Chat apps** on (Administration, Features and modules; also per project). The settings are under Administration, Integrations. If the Enterprise IP allow-list is on, the addresses of Slack or Microsoft must be on it.

Each person links their chat account once (Profile, create a code, then `link CODE`). Every action runs with that person's Veqsio permissions, including issue security levels.

## What can be done

| Command (Slack: after `/veqsio `) | |
| --- | --- |
| `help` | list of commands |
| `create PROJ Summary` | new issue |
| `PROJ-1` | show |
| `search words` or `search <JQL>` | up to 5 results |
| `comment PROJ-1 text` | on a service desk request this is always an internal note |
| `assign PROJ-1 me / none / @person / username / e-mail` | |
| `transition PROJ-1 In Progress` (or `move`) | status or transition name; a screen with required fields sends you to the web |
| `link CODE`, `unlink` | |

Link previews: a pasted issue address is shown with summary, status, priority and assignee, using the rights of the person who pasted it. Issues with a security level are never previewed.

Slack answers are visible only to the person who typed the command. Teams bot answers are visible to everyone in that chat or channel; restricted issues are only shown in a 1:1 chat.

## Slack

1. api.slack.com/apps, **Create New App**, **From a manifest**. Paste the manifest shown in Veqsio (Administration, Integrations, Chat apps), which already has your address, or `slack/manifest.json` after replacing `veqsio.example.com`.
2. Copy **Signing Secret** (Basic Information) into Veqsio under Slack commands and tick *Allow the /veqsio command*.
3. **Install to Workspace**, copy the **Bot User OAuth Token** (`xoxb-...`) into Veqsio under Chat apps (only needed for link previews).
4. In Slack's **Event Subscriptions** page press **Retry** for the request URL: it can only be verified after step 2.
5. Invite the app to channels where you want previews.

## Microsoft Teams

You need an Azure subscription and permission to upload custom Teams apps.

1. In Azure create an **Azure Bot** of type **single tenant**. Note the Microsoft App ID and tenant ID and create a client secret for the app registration.
2. In the bot set **Messaging endpoint** to `https://<your Veqsio>/rest/api/2/integrations/teams/messages` and add the **Microsoft Teams** channel.
3. In Veqsio (Administration, Integrations, Chat apps) enter app id, tenant id and secret, tick *Allow the Teams app*.
4. Build the package: `node teams/build.js --url https://<your Veqsio> --app-id <app id> --developer "Your company" --privacy-url ... --terms-url ...`
5. Teams admin centre, **Manage apps**, **Upload new app** (or **Upload a custom app** in the Teams client).

`teams/color.png` and `teams/outline.png` are plain placeholders; replace them with your logo (192x192, and 32x32 white on transparent).

Veqsio calls only `login.botframework.com` (signing keys), `login.microsoftonline.com` (token), the Teams service address inside a verified request, and `slack.com/api/chat.unfurl`.
