import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { createTestSql, createTestDb, seedTestData, resetTestDb } from '../test-db';
import * as schema from '@veqsio/db';
import { eq } from 'drizzle-orm';
import app from '../../src/app';
import { invalidateInstanceSettings } from '../../src/settings/instance';
import { invalidateFeatures } from '../../src/features';

describe('Pages: anchored comments, move before a sibling, publishing', () => {
  let testSql: ReturnType<typeof createTestSql>;
  let db: ReturnType<typeof createTestDb>;
  let seeded: any;
  const cookies: Record<string, string> = {};
  const userIds: Record<string, number> = {};
  const call = (who: string | null, method: string, path: string, body?: unknown) =>
    app.request(path, { method, headers: { 'Content-Type': 'application/json', ...(who ? { Cookie: cookies[who] } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const anon = (path: string) => app.request(path); // no cookie at all
  const create = async (who: string, body: Record<string, unknown>) => {
    const res = await call(who, 'POST', '/rest/api/2/pages', body);
    expect(res.status).toBe(201);
    return (await res.json()).id as number;
  };
  const publish = (who: string, id: number, on = true) => call(who, 'PUT', `/rest/api/2/pages/${id}/public`, { public: on });
  const restrict = (id: number, view: unknown[], edit: unknown[] = []) => call('admin', 'PUT', `/rest/api/2/pages/${id}/restrictions`, { view, edit });
  const pub = async (id: number, key = 'WIKI') => (await anon(`/rest/public/projects/${key}/pages/${id}`)).status;
  const published = async () => ((await (await anon('/rest/public/projects/WIKI/pages')).json()).pages as Array<{ id: number; parentId: number | null; title: string }>);
  const clean = async () => { await testSql`DELETE FROM system_settings WHERE key LIKE 'instance.%' OR key = 'features.disabled'`; invalidateInstanceSettings(); invalidateFeatures(); };
  const instancePublic = async (on: boolean) => { expect((await call('admin', 'PUT', '/rest/api/2/admin/settings', { publicProjectsEnabled: on })).status).toBe(200); invalidateInstanceSettings(); };
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1]);
  const upload = async (id: number) => {
    const form = new FormData();
    form.append('file', new File([png], 'a.png', { type: 'image/png' }));
    const res = await app.request(`/rest/api/2/pages/${id}/images`, { method: 'POST', headers: { Cookie: cookies.admin }, body: form });
    expect(res.status).toBe(201);
    return (await res.json()).url as string;
  };

  beforeAll(async () => {
    testSql = createTestSql();
    await clean();
    seeded = await seedTestData(testSql);
    db = createTestDb(testSql);
    const bcrypt = await import('bcryptjs');
    const hash = await bcrypt.hash('pw-123456', 4);
    await db.update(schema.users).set({ passwordHash: hash }).where(eq(schema.users.id, seeded.user.id));
    const mk = async (username: string) => (await db.insert(schema.users).values({ username, email: `${username}@example.com`, displayName: username, passwordHash: hash }).returning())[0];
    const lead = await mk('lead'); // project administrator of WIKI
    const dev = await mk('dev'); // edits and comments
    const reader = await mk('reader'); // browses only
    await mk('outsider');
    userIds.lead = lead.id;
    const [wiki] = await db.insert(schema.projects).values({ projectKey: 'WIKI', name: 'Wiki project', leadId: seeded.user.id }).returning();
    const [scheme] = await db.insert(schema.permissionSchemes).values({ name: 'Wiki scheme' }).returning();
    await db.insert(schema.permissionSchemeAssociations).values({ projectId: wiki.id, schemeId: scheme.id });
    const perms = ['BROWSE_PROJECTS', 'EDIT_ISSUES', 'ADD_COMMENTS'];
    await db.insert(schema.permissionEntries).values([
      ...[...perms, 'PROJECT_ADMIN'].map((p) => ({ schemeId: scheme.id, permissionKey: p, userId: lead.id })),
      ...perms.map((p) => ({ schemeId: scheme.id, permissionKey: p, userId: dev.id })),
      { schemeId: scheme.id, permissionKey: 'BROWSE_PROJECTS', userId: reader.id },
    ]);
    for (const u of ['admin', 'lead', 'dev', 'reader', 'outsider']) {
      const res = await app.request('/rest/auth/1/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'pw-123456' }) });
      cookies[u] = (res.headers.get('set-cookie') || '').split(';')[0];
    }
  });
  afterAll(async () => { await clean(); await resetTestDb(testSql); await testSql.end(); });

  test('comments keep their anchor and can be resolved and reopened', async () => {
    const id = await create('dev', { title: 'Anchors', body: 'one two three', projectKey: 'WIKI' });
    const made = await call('dev', 'POST', `/rest/api/2/pages/${id}/comments`, { body: 'why two?', quote: 'two', anchorPrefix: 'one ', anchorSuffix: ' three' });
    expect(made.status).toBe(201);
    const cid = (await made.json()).id;
    const reply = (await (await call('dev', 'POST', `/rest/api/2/pages/${id}/comments`, { body: 'because', parentId: cid })).json()).id;
    const list = async () => (await (await call('reader', 'GET', `/rest/api/2/pages/${id}/comments`)).json()).comments;
    expect((await list())[0]).toMatchObject({ quote: 'two', anchorPrefix: 'one ', anchorSuffix: ' three', resolvedAt: null });
    const resolve = (who: string | null, comment: number, resolved: unknown) => call(who, 'POST', `/rest/api/2/pages/${id}/comments/${comment}/resolve`, { resolved });
    expect((await resolve(null, cid, true)).status).toBe(401);
    expect((await resolve('outsider', cid, true)).status).toBe(404);
    expect((await resolve('reader', cid, true)).status).toBe(403);
    expect((await resolve('dev', reply, true)).status).toBe(400);
    expect((await resolve('dev', cid, 'yes')).status).toBe(400);
    expect((await resolve('dev', 999999, true)).status).toBe(404);
    expect((await resolve('lead', cid, true)).status).toBe(200);
    expect((await list())[0].resolvedAt).toBeTruthy();
    expect((await resolve('dev', cid, false)).status).toBe(200);
    expect((await list())[0].resolvedAt).toBeNull();
  });

  test('move with beforeId puts the page before that sibling', async () => {
    const root = await create('dev', { title: 'Order', projectKey: 'WIKI' });
    const a = await create('dev', { title: 'a', parentId: root, projectKey: 'WIKI' });
    const b = await create('dev', { title: 'b', parentId: root, projectKey: 'WIKI' });
    const c = await create('dev', { title: 'c', parentId: root, projectKey: 'WIKI' });
    const order = async () => ((await (await call('dev', 'GET', '/rest/api/2/pages?project=WIKI')).json()).pages as any[]).filter((p) => p.parentId === root).sort((x, y) => x.position - y.position).map((p) => p.id);
    expect((await call('dev', 'POST', `/rest/api/2/pages/${c}/move`, { parentId: root, beforeId: a })).status).toBe(200);
    expect(await order()).toEqual([c, a, b]);
    expect((await call('dev', 'POST', `/rest/api/2/pages/${c}/move`, { parentId: root, beforeId: b })).status).toBe(200);
    expect(await order()).toEqual([a, c, b]);
    expect((await call('reader', 'POST', `/rest/api/2/pages/${c}/move`, { parentId: null })).status).toBe(403);
  });

  test('publishing: who may, and when it is possible', async () => {
    const id = await create('dev', { title: 'Handbook', body: 'Hello **world**', projectKey: 'WIKI' });
    const workspace = await create('admin', { title: 'Company', body: 'internal' });
    expect((await publish('lead', id)).status).toBe(400); // instance switch off
    expect(await pub(id)).toBe(404);
    await instancePublic(true);
    expect((await publish('lead', id)).status).toBe(400); // project not public
    expect((await call('admin', 'PUT', '/rest/api/2/project/WIKI', { isPublic: true })).status).toBe(200);
    expect(await pub(id)).toBe(404); // a public project alone publishes nothing
    expect((await published())).toEqual([]);
    expect((await call(null, 'PUT', `/rest/api/2/pages/${id}/public`, { public: true })).status).toBe(401);
    expect((await publish('dev', id)).status).toBe(403);
    expect((await publish('reader', id)).status).toBe(403);
    expect((await publish('outsider', id)).status).toBe(404);
    expect((await publish('admin', workspace)).status).toBe(400);
    expect((await publish('lead', id)).status).toBe(200);
    expect((await (await call('reader', 'GET', `/rest/api/2/pages/${id}/public`)).json())).toMatchObject({ published: true, canPublish: false, url: `/p/WIKI/pages/${id}` });
    const res = await anon(`/rest/public/projects/wiki/pages/${id}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const data = await res.json();
    expect(data).toMatchObject({ title: 'Handbook', body: 'Hello **world**' });
    expect(Object.keys(data).sort()).toEqual(['ancestors', 'body', 'children', 'id', 'indexable', 'project', 'title', 'updated']);
    // another project's address does not serve it, and the signed-in API stays closed
    expect((await anon(`/rest/public/projects/TEST/pages/${id}`)).status).toBe(404);
    expect((await anon(`/rest/api/2/pages/${id}`)).status).toBe(401);
    expect((await publish('lead', id, false)).status).toBe(200);
    expect(await pub(id)).toBe(404);
  });

  test('unpublished parents never show, restrictions and the archive hide the branch and withdraw the flag', async () => {
    const top = await create('dev', { title: 'Secret parent title', projectKey: 'WIKI' });
    const child = await create('dev', { title: 'Child', body: 'c', parentId: top, projectKey: 'WIKI' });
    const grand = await create('dev', { title: 'Grandchild', body: 'g', parentId: child, projectKey: 'WIKI' });
    expect((await publish('lead', child)).status).toBe(200);
    expect((await publish('lead', grand)).status).toBe(200);
    const one = await (await anon(`/rest/public/projects/WIKI/pages/${child}`)).text();
    expect(one).not.toContain('Secret parent title');
    expect(JSON.parse(one).ancestors).toEqual([]);
    expect((await published()).find((p) => p.id === child)!.parentId).toBeNull();
    expect((await (await anon(`/rest/public/projects/WIKI/pages/${grand}`)).json()).ancestors).toEqual([{ id: child, title: 'Child' }]);

    for (const [view, edit] of [[[{ type: 'user', id: userIds.lead }], []], [[], [{ type: 'user', id: userIds.lead }]]] as const) {
      await db.update(schema.pages).set({ isPublic: true }).where(eq(schema.pages.id, child));
      await db.update(schema.pages).set({ isPublic: true }).where(eq(schema.pages.id, grand));
      // a restriction that reaches the database some other way (no flag cleanup) still hides the branch
      await db.insert(schema.pageRestrictions).values([...view.map((x) => ({ pageId: top, kind: 'view', subjectType: x.type, subjectId: x.id })), ...edit.map((x) => ({ pageId: top, kind: 'edit', subjectType: x.type, subjectId: x.id }))]);
      expect(await pub(child)).toBe(404);
      expect(await pub(grand)).toBe(404);
      expect((await published()).map((p) => p.id)).not.toContain(child);
      expect((await publish('lead', child)).status).toBe(400);
      expect((await restrict(top, [...view], [...edit])).status).toBe(200);
      expect((await restrict(top, [], [])).status).toBe(200);
      expect(await pub(child)).toBe(404); // lifting the restriction does not publish again
      expect(await pub(grand)).toBe(404);
    }

    // archive
    expect((await publish('lead', child)).status).toBe(200);
    expect((await call('dev', 'POST', `/rest/api/2/pages/${top}/archive`)).status).toBe(200);
    expect(await pub(child)).toBe(404);
    expect((await publish('lead', child)).status).toBe(400);
    expect((await call('dev', 'POST', `/rest/api/2/pages/${top}/unarchive`)).status).toBe(200);
    expect(await pub(child)).toBe(404);

    // moving below a restricted page
    const closed = await create('dev', { title: 'Closed', projectKey: 'WIKI' });
    expect((await restrict(closed, [{ type: 'user', id: userIds.lead }])).status).toBe(200);
    expect((await publish('lead', child)).status).toBe(200);
    expect((await call('lead', 'POST', `/rest/api/2/pages/${child}/move`, { parentId: closed })).status).toBe(200);
    expect(await pub(child)).toBe(404);
    expect((await call('lead', 'POST', `/rest/api/2/pages/${child}/move`, { parentId: null })).status).toBe(200);
    expect(await pub(child)).toBe(404);
  });

  test('a public page shows names, not login names', async () => {
    await db.update(schema.users).set({ displayName: 'Lee Lead' }).where(eq(schema.users.id, userIds.lead));
    const body = 'Ask @lead. Wiki [~lead], unknown @nobody, mail a@lead.test, code `@lead`';
    const id = await create('dev', { title: 'Mentions', body, projectKey: 'WIKI' });
    expect((await publish('lead', id)).status).toBe(200);
    const page = await (await anon(`/rest/public/projects/WIKI/pages/${id}`)).json();
    expect(page.body).toBe('Ask Lee Lead. Wiki Lee Lead, unknown @nobody, mail a@lead.test, code `@lead`');
  });

  test('pictures: only those the published text shows', async () => {
    const id = await create('dev', { title: 'Pictures', projectKey: 'WIKI' });
    const other = await create('dev', { title: 'Not published', projectKey: 'WIKI' });
    const shown = await upload(id);
    const commentOnly = await upload(id);
    const hidden = await upload(other);
    await call('dev', 'PUT', `/rest/api/2/pages/${id}`, { body: `![a](${shown}) ![b](${hidden})` });
    await call('dev', 'PUT', `/rest/api/2/pages/${other}`, { body: `![b](${hidden})` });
    await call('dev', 'POST', `/rest/api/2/pages/${id}/comments`, { body: `![c](${commentOnly})` });
    const asPublic = (url: string) => url.replace('/rest/api/2/pages/', '/rest/public/pages/');
    expect((await anon(asPublic(shown))).status).toBe(404); // not published yet
    expect((await publish('lead', id)).status).toBe(200);
    const page = await (await anon(`/rest/public/projects/WIKI/pages/${id}`)).json();
    expect(page.body).toContain(asPublic(shown));
    const ok = await anon(asPublic(shown));
    expect(ok.status).toBe(302);
    expect(ok.headers.get('cache-control')).toBe('no-store');
    expect((await anon(asPublic(commentOnly))).status).toBe(404);
    expect((await anon(asPublic(hidden))).status).toBe(404); // belongs to an unpublished page
    expect((await anon(asPublic(hidden).replace(`/pages/${other}/`, `/pages/${id}/`))).status).toBe(404);
    expect((await anon(shown)).status).toBe(401);
    expect((await restrict(id, [{ type: 'user', id: userIds.lead }])).status).toBe(200);
    expect((await anon(asPublic(shown))).status).toBe(404);
    expect((await restrict(id, [])).status).toBe(200);
  });

  test('switching off the project, the instance or the feature closes everything at once', async () => {
    const id = await create('dev', { title: 'Switches', body: 'x', projectKey: 'WIKI' });
    expect((await publish('lead', id)).status).toBe(200);
    expect(await pub(id)).toBe(200);
    expect((await call('admin', 'PUT', '/rest/api/2/project/WIKI', { isPublic: false })).status).toBe(200);
    expect(await pub(id)).toBe(404);
    expect((await anon('/rest/public/projects/WIKI/pages')).status).toBe(404);
    expect((await call('admin', 'PUT', '/rest/api/2/project/WIKI', { isPublic: true })).status).toBe(200);
    await instancePublic(false);
    expect(await pub(id)).toBe(404);
    await instancePublic(true);
    expect((await call('admin', 'PUT', '/rest/api/2/admin/features/pages', { enabled: false })).status).toBe(200);
    expect(await pub(id)).toBe(404);
    expect((await call('admin', 'PUT', '/rest/api/2/admin/features/pages', { enabled: true })).status).toBe(200);
    expect(await pub(id)).toBe(200);
  });
});
