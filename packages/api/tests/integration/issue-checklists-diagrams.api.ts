import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { createTestSql, createTestDb, seedTestData, resetTestDb } from '../test-db';
import * as schema from '@veqsio/db';
import { eq } from 'drizzle-orm';
import app from '../../src/app';
import { invalidatePermissionCache } from '../../src/rbac/service';
import { invalidateFeatures, invalidateProjectFeatures } from '../../src/features';
import { doTransition } from '../../src/workflow/engine';
import { updateIssue } from '../../src/issues/service';

describe('Issue checklists and diagrams', () => {
  let testSql: ReturnType<typeof createTestSql>;
  let db: ReturnType<typeof createTestDb>;
  let seeded: any;
  const cookies: Record<string, string> = {};
  const ids: Record<string, number> = {};
  let done = 0, toDone = 0, deskId = 0;

  const call = (who: string, method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      headers: { ...(body instanceof FormData ? {} : { 'Content-Type': 'application/json' }), ...(who === 'anon' ? {} : { Cookie: cookies[who] }) },
      body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
    });
  const list = (key: string) => `/rest/api/2/issue/${key}/checklist`;
  const statusOf = async (key: string) => (await db.select({ s: schema.issues.statusId }).from(schema.issues).where(eq(schema.issues.issueKey, key)))[0]?.s;
  const issueId = async (key: string) => (await db.select({ id: schema.issues.id }).from(schema.issues).where(eq(schema.issues.issueKey, key)))[0].id;
  const png = (extra = 'mxfile') => {
    const f = new FormData();
    f.append('file', new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), extra], 'd.png', { type: 'image/png' }));
    return f;
  };

  beforeAll(async () => {
    testSql = createTestSql();
    seeded = await seedTestData(testSql);
    await testSql`DELETE FROM checklist_templates`;
    db = createTestDb(testSql);
    const bcrypt = await import('bcryptjs');
    const hash = await bcrypt.hash('pw-123456', 4);
    await db.update(schema.users).set({ passwordHash: hash }).where(eq(schema.users.id, seeded.user.id));
    ids.admin = seeded.user.id;
    for (const n of ['editor', 'viewer', 'helper', 'outsider']) {
      const [u] = await db.insert(schema.users).values({ username: n, email: `${n}@example.com`, displayName: n, passwordHash: hash }).returning();
      ids[n] = u.id;
    }
    const grant = (who: string, ...keys: string[]) => db.insert(schema.permissionEntries).values(keys.map((permissionKey) => ({ schemeId: seeded.permScheme.id, permissionKey, userId: ids[who] })));
    await grant('editor', 'BROWSE_PROJECTS', 'EDIT_ISSUES', 'TRANSITION_ISSUES', 'ADD_COMMENTS', 'CREATE_ATTACHMENTS', 'CREATE_ISSUES');
    await grant('viewer', 'BROWSE_PROJECTS');
    await grant('helper', 'BROWSE_PROJECTS');
    await invalidatePermissionCache();
    for (const n of ['admin', 'editor', 'viewer', 'helper', 'outsider']) {
      cookies[n] = (await app.request('/rest/auth/1/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: n, password: 'pw-123456' }) })).headers.get('set-cookie') || '';
    }
    const [d] = await db.insert(schema.statuses).values({ name: 'Done', category: 'done', color: '#00aa00' }).returning();
    done = d.id;
    const [t] = await db.insert(schema.workflowTransitions).values({ workflowId: seeded.workflow.id, name: 'Finish', fromStatusId: null, toStatusId: done, conditions: [], validators: [], postFunctions: [] }).returning();
    toDone = t.id;
    for (const key of ['TEST-901', 'TEST-902', 'TEST-903', 'TEST-904']) {
      await db.insert(schema.issues).values({ issueKey: key, projectId: seeded.project.id, issueTypeId: seeded.issueType.id, statusId: seeded.status.id, summary: key, reporterId: ids.admin });
    }
  });
  afterAll(async () => {
    await testSql`DELETE FROM system_settings WHERE key = 'features.disabled'`;
    await testSql`DELETE FROM checklist_templates`;
    invalidateFeatures(); invalidateProjectFeatures();
    await resetTestDb(testSql); await testSql.end();
  });

  let required = 0, optional = 0;

  test('items: permissions, assignee, order and progress', async () => {
    expect((await call('anon', 'GET', list('TEST-901'))).status).toBe(401);
    expect((await call('outsider', 'GET', list('TEST-901'))).status).toBe(404);
    expect((await call('viewer', 'POST', list('TEST-901'), { text: 'x' })).status).toBe(403);
    expect((await call('editor', 'POST', list('TEST-901'), { text: '   ' })).status).toBe(400);
    expect((await call('editor', 'POST', list('TEST-901'), { text: 'x', assigneeId: ids.outsider })).status).toBe(400);
    let r = await call('editor', 'POST', list('TEST-901'), { text: 'Write tests', required: true });
    expect(r.status).toBe(201);
    required = (await r.json()).items[0].id;
    r = await call('editor', 'POST', list('TEST-901'), { text: 'Tell marketing', assigneeId: ids.helper });
    optional = (await r.json()).items[1].id;
    r = await call('editor', 'PUT', `${list('TEST-901')}/order`, { ids: [optional, required] });
    expect((await r.json()).items.map((i: any) => i.id)).toEqual([optional, required]);
    expect((await call('editor', 'PUT', `${list('TEST-901')}/order`, { ids: [optional] })).status).toBe(409);
    // the assignee may tick their own item and nothing else
    r = await call('helper', 'PUT', `${list('TEST-901')}/${optional}`, { done: true });
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body.progress).toEqual({ done: 1, total: 2, requiredOpen: 1 });
    expect(body.items[0].doneBy.displayName).toBe('helper');
    expect((await call('helper', 'PUT', `${list('TEST-901')}/${required}`, { done: true })).status).toBe(403);
    expect((await call('helper', 'PUT', `${list('TEST-901')}/${optional}`, { text: 'mine' })).status).toBe(403);
    expect((await call('editor', 'PUT', `${list('TEST-902')}/${required}`, { done: true })).status).toBe(404);
  });

  test('a required open item blocks every way into Done', async () => {
    const t = await call('editor', 'POST', '/rest/api/2/issue/TEST-901/transitions', { transition: { id: toDone } });
    expect(t.status).toBe(400);
    expect((await t.json()).errorMessages[0]).toContain('Required checklist items are not done (1)');
    const put = await call('editor', 'PUT', '/rest/api/2/issue/TEST-901', { fields: { status: { id: done } } });
    expect(put.status).toBe(400);
    const id = await issueId('TEST-901');
    await expect(doTransition(id, toDone, ids.admin, {}, { system: true })).rejects.toThrow('Required checklist items');
    await expect(updateIssue(id, { statusId: done }, ids.admin)).rejects.toThrow('Required checklist items');
    const preview = await (await call('editor', 'POST', '/rest/api/2/bulk/issues?preview=true', { issueKeys: ['TEST-901'], operation: 'transition', params: { transitionId: toDone } })).json();
    expect(JSON.stringify(preview.failed)).toContain('Required checklist items');
    const bulk = await (await call('editor', 'POST', '/rest/api/2/bulk/issues', { issueKeys: ['TEST-901', 'TEST-902'], operation: 'transition', params: { transitionId: toDone } })).json();
    expect(JSON.stringify(bulk.failed)).toContain('TEST-901');
    expect(JSON.stringify(bulk.succeeded)).toContain('TEST-902');
    expect(await statusOf('TEST-901')).toBe(seeded.status.id);
    // a move that is not into Done stays free
    expect((await call('editor', 'PUT', '/rest/api/2/issue/TEST-901', { fields: { status: { id: seeded.status2.id } } })).status).toBe(200);
  });

  test('moving to another project with a status mapping to Done is blocked too', async () => {
    const [p] = await db.insert(schema.projects).values({ projectKey: 'OTHER', name: 'Other', leadId: ids.admin }).returning();
    const [wf] = await db.insert(schema.workflows).values({ name: 'Short' }).returning();
    await db.insert(schema.workflowTransitions).values([
      { workflowId: wf.id, name: 'Create', fromStatusId: null, toStatusId: seeded.status.id, conditions: [], validators: [], postFunctions: [] },
      { workflowId: wf.id, name: 'Finish', fromStatusId: seeded.status.id, toStatusId: done, conditions: [], validators: [], postFunctions: [] },
    ]);
    const [scheme] = await db.insert(schema.workflowSchemes).values({ name: 'Short' }).returning();
    await db.insert(schema.workflowSchemeItems).values({ schemeId: scheme.id, issueTypeId: seeded.issueType.id, workflowId: wf.id });
    await db.insert(schema.workflowSchemeAssociations).values({ projectId: p.id, schemeId: scheme.id });
    const r = await call('admin', 'POST', '/rest/api/2/issue/TEST-901/move', { projectId: p.id, statusId: done });
    expect(r.status).toBe(409);
    expect((await r.json()).errorMessages[0]).toContain('Required checklist items');
  });

  test('switched off: API 404, nothing blocked, data kept', async () => {
    await db.update(schema.projects).set({ disabledFeatures: ['checklists', 'diagrams'] }).where(eq(schema.projects.id, seeded.project.id));
    invalidateProjectFeatures();
    expect((await call('editor', 'GET', list('TEST-901'))).status).toBe(404);
    expect((await call('editor', 'GET', list(String(await issueId('TEST-901'))))).status).toBe(404);
    expect((await call('editor', 'GET', '/rest/api/2/project/TEST/checklist-template')).status).toBe(404);
    expect((await call('editor', 'POST', '/rest/api/2/issue/TEST-901/diagram', png())).status).toBe(404);
    await db.update(schema.projects).set({ disabledFeatures: [] }).where(eq(schema.projects.id, seeded.project.id));
    invalidateProjectFeatures();
    expect((await call('admin', 'PUT', '/rest/api/2/admin/features/checklists', { enabled: false })).status).toBe(200);
    expect((await call('editor', 'GET', list('TEST-901'))).status).toBe(404);
    expect((await call('editor', 'PUT', '/rest/api/2/issue/TEST-901', { fields: { status: { id: done } } })).status).toBe(200);
    expect((await call('admin', 'PUT', '/rest/api/2/admin/features/checklists', { enabled: true })).status).toBe(200);
    expect((await (await call('editor', 'GET', list('TEST-901'))).json()).items.length).toBe(2);
    // ticked: the move goes through
    await db.update(schema.issues).set({ statusId: seeded.status.id }).where(eq(schema.issues.issueKey, 'TEST-901'));
    await call('editor', 'PUT', `${list('TEST-901')}/${required}`, { done: true });
    expect((await call('editor', 'POST', '/rest/api/2/issue/TEST-901/transitions', { transition: { id: toDone } })).status).toBe(200);
  });

  test('templates: project and instance scope', async () => {
    const url = '/rest/api/2/project/TEST/checklist-template';
    const items = [{ text: 'Review', required: true }, { text: 'Deploy', required: false }];
    expect((await call('editor', 'POST', url, { name: 'Release', items })).status).toBe(403);
    const own = await (await call('admin', 'POST', url, { name: 'Release', items })).json();
    const global = await (await call('admin', 'POST', url, { name: 'Anywhere', items, global: true })).json();
    const seen = await (await call('viewer', 'GET', url)).json();
    expect(seen.templates.map((t: any) => [t.name, t.global])).toEqual([['Anywhere', true], ['Release', false]]);
    expect(seen.canManageProject).toBe(false);
    expect((await call('outsider', 'GET', url)).status).toBe(404);
    expect((await (await call('admin', 'GET', '/rest/api/2/project/OTHER/checklist-template')).json()).templates.map((t: any) => t.name)).toEqual(['Anywhere']);
    const applied = await (await call('editor', 'POST', `${list('TEST-903')}/apply`, { templateId: own.id })).json();
    expect(applied.items.map((i: any) => [i.text, i.required, i.done])).toEqual([['Review', true, false], ['Deploy', false, false]]);
    expect((await call('editor', 'PUT', `/rest/api/2/checklist-template/${global.id}`, { name: 'x', items })).status).toBe(403);
    expect((await call('editor', 'DELETE', `/rest/api/2/checklist-template/${own.id}`)).status).toBe(403);
    expect((await call('admin', 'DELETE', `/rest/api/2/checklist-template/${own.id}`)).status).toBe(200);
  });

  test('diagrams are attachments of the issue and follow internal notes on service requests', async () => {
    const url = '/rest/api/2/issue/TEST-904/diagram';
    expect((await call('viewer', 'POST', url, png())).status).toBe(403);
    expect((await call('editor', 'POST', url, png('nothing'))).status).toBe(400);
    const draw = async (who: string) => { const r = await call(who, 'POST', url, png()); expect(r.status).toBe(201); return (await r.json()).id as number; };
    const shown = await draw('admin'), secret = await draw('admin');
    const visibleTo = async (who: string) => (await (await call(who, 'GET', '/rest/api/2/issue/TEST-904/attachments')).json()).map((a: any) => Number(a.id)).sort();
    // an ordinary issue: everybody who browses it sees every diagram
    expect(await visibleTo('viewer')).toEqual([shown, secret]);
    expect((await call('viewer', 'GET', `${url}/${secret}`)).headers.get('content-type')).toBe('image/png');

    const [desk] = await db.insert(schema.serviceDesks).values({ projectId: seeded.project.id, name: 'Desk', slug: 'desk' }).returning();
    deskId = desk.id;
    const id = await issueId('TEST-904');
    await db.insert(schema.serviceRequests).values({ issueId: id, serviceDeskId: deskId, customerId: ids.outsider });
    await db.update(schema.issues).set({ description: `![a](/rest/api/2/attachment/${shown})` }).where(eq(schema.issues.id, id));
    await db.insert(schema.comments).values({ issueId: id, authorId: ids.admin, isInternal: true, body: `![b](/rest/api/2/attachment/${secret})` });
    expect(await visibleTo('viewer')).toEqual([shown]);
    expect(await visibleTo('admin')).toEqual([shown, secret]);
    expect((await call('viewer', 'GET', `/rest/api/2/attachment/${secret}`)).status).toBe(404);
    expect((await call('viewer', 'GET', `${url}/${secret}`)).status).toBe(404);
    expect((await call('viewer', 'GET', `/rest/api/2/attachment/${shown}`)).status).toBe(302);
    expect((await (await call('viewer', 'GET', url)).json()).diagrams.map((x: any) => x.id)).toEqual([shown]);
    // the diagrams switch never reveals anything
    await call('admin', 'PUT', '/rest/api/2/admin/features/diagrams', { enabled: false });
    expect(await visibleTo('viewer')).toEqual([shown]);
    await call('admin', 'PUT', '/rest/api/2/admin/features/diagrams', { enabled: true });
    // checklists of service requests are for desk staff
    expect((await call('viewer', 'GET', list('TEST-904'))).status).toBe(404);
    expect((await call('admin', 'GET', list('TEST-904'))).status).toBe(200);
  });
});
