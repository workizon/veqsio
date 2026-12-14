# Configuration as code

Administration → Instance settings → **Configuration as code**, or the API:

```bash
curl -b cookies -o veqsio-config.json https://your-host/rest/api/2/admin/config/export
curl -b cookies -X POST -H 'Content-Type: application/json' --data @veqsio-config.json 'https://your-host/rest/api/2/admin/config/import?dryRun=true'
```

The document (`version: 2`; version 1 documents are still accepted) holds instance settings, switched-off features and, per project key: public flag, switched-off project features, components and versions. Since version 2 it also holds how work is modelled: issue types, priorities, statuses, resolutions, workflows, workflow schemes, custom fields (with contexts and options) and the workflow scheme of each project (`projectWorkflowSchemes`). Importing:
- validates everything first and applies **nothing** when there is an error;
- `?dryRun=true` (and the UI preview) lists the changes without applying;
- is idempotent: components and versions are matched by name and only added, nothing is deleted or renamed;
- matches everything by name, so ids never travel; the rules of a workflow (conditions, validators, post-functions) travel in the portable template form and refer to roles, groups and resolutions by name, which must exist on the target (or be in the same document), otherwise the import stops;
- **adds and updates, never deletes**: a missing issue type, status, priority, resolution, workflow, scheme or custom field is created, simple attributes of existing ones (colour, description, status category, ...) are updated, missing options and scheme items are added. An **existing workflow is never changed** (it is reported in the warnings): a half-applied change to a running workflow is worse than none;
- skips projects that do not exist (with a warning) and refuses to make a service desk project public.

Needs the System Administrator permission. The format is JSON; YAML is not supported yet. Workflow screens, rules that are not portable (reported in `notes` on export) and the workflow's default flag are not exported. Not covered: screens, field configurations, issue type and priority schemes, boards, roles and permission schemes. Operations run one after another, not in one transaction: if the server stops halfway, run the same import again, it picks up where it stopped.

The IP allow-list settings (`ipAllowlistEnabled`, `ipAllowlist`) are never exported and are ignored on import: a document applied from another address could lock everybody out.
