# Git integrations

Veqsio links issues to GitHub, GitLab, Gitea and Forgejo (self-hosted), Bitbucket Cloud, Bitbucket Server / Data Center and Azure DevOps. Open **Project settings → Repositories** (needs the Administer Project permission).

## Set-up
1. Link a repository (`owner/name`, optional server URL for self-hosted GitLab / Gitea / GitHub Enterprise, default branch, optional access token).
2. Copy the payload URL and secret shown once into the provider's webhook settings (`POST /rest/webhooks/scm/<id>`):
   - GitHub / Gitea: content type `application/json`, secret = the one shown. Events: push, pull requests, workflow runs (GitHub) / push, pull requests (Gitea).
   - GitLab: "Secret token" = the secret. Triggers: push, merge request, pipeline.
   - Bitbucket Server / Data Center: name the repository `PROJECTKEY/slug`, give the server URL, paste the secret into the webhook's "Secret" (deliveries are signed with `X-Hub-Signature: sha256=`). Events: Repository push, Pull request. Push events carry no commit messages, so Veqsio reads them through the repository's HTTP access token (up to 25 per push); without a token the branch is still linked.
   - Forgejo: choose "Gitea / Forgejo" (Forgejo is a Gitea fork with the same API and webhooks; the Forgejo-named signature and event headers are accepted too). Not yet tried against a live Forgejo.
   - Azure DevOps: name the repository `Organization/Project/Repository` (spaces in the project name are fine), or `Project/Repository` with the server address for Azure DevOps Server. Service hooks cannot sign deliveries, so the URL carries `?token=<secret>`: keep it private. Under Project settings → Service hooks create Web Hooks for *Code pushed*, *Pull request created*, *Pull request updated*, *Pull request merge attempted* and *Build completed*. The access token is a personal access token with Code (read & write). A build that finishes "partially succeeded" counts as successful.
   - Bitbucket Cloud: deliveries are not signed, so the URL itself carries `?token=<secret>`; keep it private.
3. A new secret can be issued at any time ("New secret").

Deliveries are authenticated per repository (HMAC-SHA256 or token, constant-time compare, secret encrypted at rest with the instance key). Retries are idempotent.

## What is linked
Any branch name, commit message, pull/merge request title, branch or description containing an issue key of **the repository's project** (`PROJ-123`, case-insensitive in branch names). The issue shows a **Development** panel: pull requests with status (open / merged / closed), branches, commits and the latest build state (GitHub workflow runs and status events, GitLab pipelines).

## Smart commits
`PROJ-123 #comment text #done` — adds a comment and/or runs a transition whose name (or target status) matches the word (`#in-progress` → "in progress"; `#done` falls back to any transition into a Done-category status). It acts for the Git account that **pushed** (as the provider reports it), mapped to the person who connected that account in Profile > Git accounts. It only runs when that person has the Add Comments / Transition Issues permission and may see the issue (security levels apply), and only once per commit. The commit author's e-mail is not used: it is whatever the committer typed. A push from an account nobody connected is linked but does nothing. For Azure DevOps and Bitbucket Server (no account connection) `SCM_TRUST_COMMIT_EMAIL=1` restores the e-mail match; use it only when every committer is trusted.

## Create a branch from an issue
With an access token on the repository, **Create branch** on the issue creates `PROJ-123-summary-slug` (or a name you type) from the default branch through the provider's API. Tokens are stored encrypted; the server URL passes the same SSRF guard as plugins.

## Release notes
`GET /rest/api/2/project/<KEY>/versions/<id>/release-notes` returns Markdown grouped by issue type (`?format=json` for JSON) for the issues of a fix version.

## Create issues from commits
Off by default, per repository (checkbox "Create issues from commits", or `createIssues` in the API). A commit message line `#new-issue Summary` (or `#create-issue`) creates an issue in the project. The pushing Git account must be connected to an active user who may create issues there (see above); at most 5 issues per delivery; the commit is linked to the new issue and a repeated delivery creates nothing twice.

## Status changes from pull requests
Off by default, per repository (Project settings → Repositories → *Status rules*). Give a transition or target status name for **pull request opened** (e.g. `In Review`) and/or **merged** (e.g. `Done`; `done` also picks any transition that lands in a done status). The move happens once per change of the pull request's state (a retried delivery does nothing), runs as the person whose connected Git account opened or merged the pull request (their permissions and issue security levels apply; a pull request from an account nobody connected moves nothing) and only if the issue's workflow allows that move from its current status; otherwise the issue stays where it is. A pull request closed without merging never moves anything.

## Your own Git account (creating branches as yourself)
"Create branch" can act as the person instead of the project token. Each person connects an account in **Profile → Git accounts**:
- **Sign in with GitHub / GitLab / Gitea / Bitbucket Cloud** once an administrator has registered an OAuth app (below), or
- **paste a personal access token** (any provider, including Bitbucket Server and Azure DevOps, which have no OAuth sign-in here).

The person's token is used for the matching provider and server; without one the project token is used, and if neither exists the button explains what to do. Tokens are encrypted like the project tokens; expired OAuth tokens are refreshed (GitLab, Gitea, Bitbucket). Disconnecting deletes the token. This is covered by the `git` switch.

**Administrator set-up** (**Admin → Integrations → Git sign-in**): register an OAuth application at the provider with the callback address shown there (`<your address>/rest/api/2/scm-oauth/callback`), then enter its client id and secret. Scopes requested: GitHub `repo`, GitLab `api`; Gitea and Bitbucket use the app's own settings (Bitbucket: repositories write). The secret is stored encrypted and never shown again. All provider addresses go through the same SSRF guard as the rest of the Git integration.

## Not built
Deployments, syncing provider releases and tags, pull request review state, CI status for Gitea and Bitbucket.
