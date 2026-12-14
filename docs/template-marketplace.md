# Template marketplace

Ready-made configuration you import in a few clicks instead of building it by hand. The free catalog is at <https://marketplace.veqsio.com/> (filter by type and tag). Every template is licensed CC0. Source and format: the `veqsio-marketplace` repository (`docs/FORMAT.md`).

## What is in it

| Kind | What it contains | Where to import it | Arrives |
| --- | --- | --- | --- |
| `workflow` | Statuses, transitions, conditions, validators, post functions | Administration > Workflows > Import template | as a new workflow |
| `automation` | Up to 10 cooperating rules | Automation > Import template | **switched off**, global or in one project |
| `canned-responses` | Reply texts for one service desk | Service desk > Canned responses > Import template | appended to the desk's list |
| `filters` | Saved JQL searches | Filters > Import template | **private** to the importing administrator, not starred |

Only system administrators can import.

## How an import behaves

- **Preview first.** You see exactly what will be created. Nothing is written until you confirm; any error means nothing is applied. One transaction.
- **Nothing is overwritten, deleted or renamed.** A taken name gets a `(2)` suffix.
- **References are names, not ids.** Issue types, priorities, statuses, resolutions, roles and groups are written by name and resolved on your instance. A name that does not exist is an error, because dropping just that condition would change what the template does. With "leave out items that refer to missing things" the whole rule or transition is left out instead and listed as a warning. Many workflows refer to project roles, groups and approval templates (for example *Change Managers*, *Security Team*); create them first or use the leave-out option.
- **Nothing that reaches outside.** Automation bundles cannot assign people, create or link issues, run transitions, call webhooks or send e-mail. No bundle contains code, links or secrets.
- **Filters** are syntax-checked as JQL on import; names inside them (statuses, projects, users) are resolved when the filter runs, so check the results before sharing.

## Signature and trust

The catalog (`catalog/index.json`) is signed with Ed25519. The signed message is `VQC1.` followed by the normalized list of listings (id, kind, name, description, tags, version, path, sha256), so file layout does not matter. Veqsio checks:

1. the signature against the built-in public key (`catalog-2026a`) or a key you add with `VEQSIO_CATALOG_PUBLIC_KEYS` (a JSON array of `{kid, pem}`);
2. the SHA-256 of every template file against the hash in the catalog, before it is shown or imported.

A bad signature or an unknown key is refused. The default catalog is refused when unsigned. The import page shows a *signed* or *not signed* note.

## Settings

| Variable | Effect |
| --- | --- |
| `MARKETPLACE_CATALOG_URL` | Use your own catalog (for example an internal mirror). It may be unsigned; the page then says it is not verified. |
| `MARKETPLACE_REQUIRE_SIGNATURE=1` | Refuse any unsigned catalog, also a custom one. |
| `VEQSIO_CATALOG_PUBLIC_KEYS` | Extra trusted public keys for a private catalog. |

Server-side requests to the catalog go through the same SSRF guard as other outgoing requests.

## API

All admin only, `dryRun` defaults to `true`:

```
GET  /rest/api/2/admin/templates/catalog
POST /rest/api/2/admin/templates/workflow/import          {bundle | catalogId, dryRun?, dropMissing?}
POST /rest/api/2/admin/templates/automation/import        {bundle | catalogId, dryRun?, dropMissing?, projectKey?}
POST /rest/api/2/admin/templates/canned-responses/import  {bundle | catalogId, dryRun?, projectKey}
POST /rest/api/2/admin/templates/filters/import           {bundle | catalogId, dryRun?}
POST /rest/api/2/admin/templates/workflow/:id/export      {author, license, description?}
```

Bundles are limited to 256 KB. You can export a workflow of your own as a bundle and share it.
