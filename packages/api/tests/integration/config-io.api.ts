import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { createTestSql, createTestDb, seedTestData, resetTestDb } from '../test-db';
import * as schema from '@veqsio/db';
import { eq } from 'drizzle-orm';
import app from '../../src/app';
import { invalidateInstanceSettings } from '../../src/settings/instance';
import { invalidateFeatures, invalidateProjectFeatures } from '../../src/features';

describe('Configuration as code', () => {
  let cookie: string;
  let testSql: ReturnType<typeof createTestSql>;
  const call = (method: string, path: string, body?: unknown) =>
    app.request(path, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  const clean = async () => { await testSql`DELETE FROM system_settings WHERE key LIKE 'instance.%' OR key = 'features.disabled'`; invalidateInstanceSettings(); invalidateFeatures(); invalidateProjectFeatures(); };

  beforeAll(async () => {
    testSql = createTestSql();
    await clean();
    const seeded = await seedTestData(testSql);
    const db = createTestDb(testSql);
    const bcrypt = await import('bcryptjs');
    await db.update(schema.users).set({ passwordHash: await bcrypt.hash('admin123', 12) }).where(eq(schema.users.id, seeded.user.id));
    const login = await app.request('/rest/auth/1/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) });
    cookie = login.headers.get('set-cookie') || '';
  });
  afterAll(async () => { await clean(); await resetTestDb(testSql); await testSql.end(); });

  test('needs an administrator', async () => {
    expect((await app.request('/rest/api/2/admin/config/export')).status).toBe(401);
    expect((await app.request('/rest/api/2/admin/config/import', { method: 'POST', body: '{}' })).status).toBe(401);
  });

  test('export is a versioned document and round-trips as a no-op', async () => {
    const doc = await (await call('GET', '/rest/api/2/admin/config/export')).json();
    expect(doc.version).toBe(2);
    expect(doc.settings.passwordMinLength).toBe(8);
    expect(doc.projects.find((p: any) => p.key === 'TEST')).toBeTruthy();
    const res = await (await call('POST', '/rest/api/2/admin/config/import?dryRun=true', doc)).json();
    expect(res.errors).toEqual([]);
    expect(res.changes).toEqual([]);
  });

  test('dry run reports changes without applying them; apply is idempotent', async () => {
    const doc = await (await call('GET', '/rest/api/2/admin/config/export')).json();
    doc.settings.passwordMinLength = 14;
    doc.disabledFeatures = ['dashboards'];
    const t = doc.projects.find((p: any) => p.key === 'TEST');
    t.components = [{ name: 'Backend', description: 'API' }];
    t.versions = [{ name: '2.0', releaseDate: '2027-01-31' }];
    t.disabledFeatures = ['approvals'];
    const dry = await (await call('POST', '/rest/api/2/admin/config/import?dryRun=true', doc)).json();
    expect(dry.applied).toBe(false);
    expect(dry.changes.length).toBeGreaterThanOrEqual(5);
    invalidateInstanceSettings();
    expect((await (await call('GET', '/rest/api/2/admin/settings')).json()).settings.find((s: any) => s.key === 'passwordMinLength').value).toBe(8);

    const applied = await (await call('POST', '/rest/api/2/admin/config/import', doc)).json();
    expect(applied.applied).toBe(true);
    invalidateInstanceSettings(); invalidateFeatures(); invalidateProjectFeatures();
    expect((await call('GET', '/rest/api/2/dashboard')).status).toBe(404);
    const again = await (await call('POST', '/rest/api/2/admin/config/import', doc)).json();
    expect(again.changes).toEqual([]);
    const after = await (await call('GET', '/rest/api/2/admin/config/export')).json();
    expect(after.projects.find((p: any) => p.key === 'TEST').components.map((c: any) => c.name)).toContain('Backend');
  });

  test('errors apply nothing', async () => {
    const bad = { version: 1, settings: { passwordMinLength: 2 }, disabledFeatures: ['nope'], projects: [{ key: 'TEST', disabledFeatures: ['dashboards'] }, { key: 'GONE' }] };
    const res = await call('POST', '/rest/api/2/admin/config/import', bad);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.applied).toBe(false);
    expect(body.errors.length).toBeGreaterThanOrEqual(3);
    expect(body.warnings.join(' ')).toContain('GONE');
    expect((await call('POST', '/rest/api/2/admin/config/import', { version: 3 })).status).toBe(400);
    expect((await call('POST', '/rest/api/2/admin/config/import', { version: 1 })).status).toBe(200); // old documents still work
    expect((await call('POST', '/rest/api/2/admin/config/import', null)).status).toBe(400);
  });

  describe('schema part: types, statuses, workflows, schemes, custom fields', () => {
    const importDoc = (doc: unknown, dry = false) => call('POST', `/rest/api/2/admin/config/import${dry ? '?dryRun=true' : ''}`, doc);
    const modelling = () => ({
      version: 2,
      issueTypes: [{ name: 'Incident', description: 'Something broke', color: '#d04437' }],
      priorities: [{ name: 'Blocker', color: '#ff0000', sortOrder: 0 }],
      statuses: [
        { name: 'Triage', category: 'to_do', color: '#999999' },
        { name: 'Investigating', category: 'in_progress' },
        { name: 'Resolved', category: 'done' },
      ],
      resolutions: [{ name: 'Mitigated' }],
      workflows: [{
        name: 'Incident flow',
        statuses: [{ name: 'Triage', category: 'to_do' }, { name: 'Investigating', category: 'in_progress' }, { name: 'Resolved', category: 'done' }],
        transitions: [
          { name: 'Create', from: null, to: 'Triage' },
          { name: 'Start', from: 'Triage', to: 'Investigating', validators: [{ type: 'field_required', field: 'assignee' }] },
          { name: 'Resolve', from: 'Investigating', to: 'Resolved', postFunctions: [{ type: 'set_resolution', resolution: 'Mitigated' }] },
        ],
      }],
      workflowSchemes: [{ name: 'Incident scheme', items: [{ issueType: 'Incident', workflow: 'Incident flow' }] }],
      customFields: [{
        name: 'Impact', type: 'select', contexts: [{ project: 'TEST', issueType: 'Incident', options: [{ value: 'Low' }, { value: 'High', color: '#ff0000' }] }],
      }],
      projectWorkflowSchemes: { TEST: 'Incident scheme' },
    });

    test('preview lists everything, apply creates it in dependency order, a second apply changes nothing', async () => {
      const dry = await (await importDoc(modelling(), true)).json();
      expect(dry.errors).toEqual([]);
      expect(dry.changes).toEqual(expect.arrayContaining(['issue type Incident (new)', 'status Triage (new)', 'resolution Mitigated (new)', 'workflow Incident flow (new, 3 transitions)', 'workflow scheme Incident scheme (new, 1 items)', 'TEST: workflow scheme Incident scheme']));
      expect(await testSql`SELECT 1 FROM workflows WHERE name = 'Incident flow'`).toHaveLength(0); // preview writes nothing

      const applied = await (await importDoc(modelling())).json();
      expect(applied.errors).toEqual([]);
      expect(applied.applied).toBe(true);
      const [wf] = await testSql`SELECT id FROM workflows WHERE name = 'Incident flow'`;
      const tr = await testSql`SELECT name, post_functions, validators FROM workflow_transitions WHERE workflow_id = ${wf.id} ORDER BY id`;
      expect(tr.map((t: any) => t.name)).toEqual(['Create', 'Start', 'Resolve']);
      expect(JSON.stringify(tr[2].post_functions)).toContain('resolution_id'); // the name became this server's id
      const opts = await testSql`SELECT o.value FROM custom_field_options o JOIN custom_fields f ON f.id = o.custom_field_id WHERE f.name = 'Impact' ORDER BY o.sort_order`;
      expect(opts.map((o: any) => o.value)).toEqual(['Low', 'High']);
      const assoc = await testSql`SELECT s.name FROM workflow_scheme_associations a JOIN workflow_schemes s ON s.id = a.scheme_id JOIN projects p ON p.id = a.project_id WHERE p.project_key = 'TEST'`;
      expect(assoc[0].name).toBe('Incident scheme');

      const again = await (await importDoc(modelling())).json();
      expect(again.errors).toEqual([]);
      expect(again.changes).toEqual([]);
      expect(again.warnings.join(' ')).toContain('Incident flow'); // existing workflows are reported, never changed
    });

    test('export carries the new parts and importing it back is a no-op', async () => {
      const doc = await (await call('GET', '/rest/api/2/admin/config/export')).json();
      expect(doc.issueTypes.map((t: any) => t.name)).toContain('Incident');
      const wf = doc.workflows.find((w: any) => w.name === 'Incident flow');
      expect(wf.transitions.find((t: any) => t.name === 'Resolve').postFunctions).toEqual([{ type: 'set_resolution', resolution: 'Mitigated' }]); // names, not ids
      expect(doc.projectWorkflowSchemes.TEST).toBe('Incident scheme');
      expect(doc.customFields.find((f: any) => f.name === 'Impact').contexts[0]).toMatchObject({ project: 'TEST', issueType: 'Incident' });
      const res = await (await importDoc(doc, true)).json();
      expect(res.errors).toEqual([]);
      expect(res.changes).toEqual([]);
    });

    test('updates existing simple entries but never deletes', async () => {
      const doc = modelling();
      doc.issueTypes[0].color = '#00aa00';
      doc.statuses.push({ name: 'Archived', category: 'done' } as never);
      const res = await (await importDoc(doc)).json();
      expect(res.changes).toEqual(expect.arrayContaining(['issue type Incident: color', 'status Archived (new)']));
      expect((await testSql`SELECT color FROM issue_types WHERE name = 'Incident'`)[0].color).toBe('#00aa00');
      const slim = { version: 2, issueTypes: [] as unknown[] };
      await importDoc(slim);
      expect(await testSql`SELECT 1 FROM issue_types WHERE name = 'Incident'`).toHaveLength(1);
    });

    test('references that cannot be resolved stop the whole import', async () => {
      const bad = modelling();
      bad.workflowSchemes[0].items.push({ issueType: 'Nope', workflow: 'Incident flow' });
      bad.workflows[0].name = 'Other flow';
      bad.workflows[0].transitions[1].validators = [{ type: 'field_required', field: 'assignee' }];
      bad.workflows[0].transitions[0] = { name: 'Create', from: null, to: 'Triage', conditions: [{ type: 'user_in_project_role', role: 'No such role' }] } as never;
      const res = await importDoc(bad);
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.applied).toBe(false);
      expect(body.errors.join(' ')).toContain('Nope');
      expect(body.errors.join(' ')).toContain('No such role');
      expect(await testSql`SELECT 1 FROM workflows WHERE name = 'Other flow'`).toHaveLength(0);
      const dup = modelling();
      dup.workflows.push({ ...dup.workflows[0], name: 'Incident flow' });
      dup.workflows[0].name = 'Fresh flow';
      dup.workflows[1].name = 'Fresh flow';
      expect((await (await importDoc(dup, true)).json()).errors.join(' ')).toContain('listed twice');
      const types = { version: 2, statuses: [{ name: 'X', category: 'weird' }], issueTypes: [{ name: 'Y', color: 'red' }] };
      const t = await (await importDoc(types, true)).json();
      expect(t.errors.length).toBe(2);
    });
  });
});
