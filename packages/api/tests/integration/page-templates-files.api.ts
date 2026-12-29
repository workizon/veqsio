import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { createTestSql, createTestDb, seedTestData, resetTestDb } from '../test-db';
import * as schema from '@veqsio/db';
import { eq } from 'drizzle-orm';
import app from '../../src/app';
import { invalidateFeatures } from '../../src/features';

describe('Wiki / Pages: templates and file attachments', () => {
  let seeded: any;
  let testSql: ReturnType<typeof createTestSql>;
  let db: ReturnType<typeof createTestDb>;
  const cookies: Record<string, string> = {};
  const call = (who: string | null, method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(who ? { Cookie: cookies[who] } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const create = async (who: string, body: Record<string, unknown>) => {
    const res = await call(who, 'POST', '/rest/api/2/pages', body);
    expect(res.status).toBe(201);
    return (await res.json()).id as number;
  };
  const login = async (username: string) => {
    const res = await app.request('/rest/auth/1/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: 'pw-123456' }) });
    cookies[username] = (res.headers.get('set-cookie') || '').split(';')[0];
  };

  beforeAll(async () => {
    testSql = createTestSql();
    seeded = await seedTestData(testSql);
    db = createTestDb(testSql);
    const bcrypt = await import('bcryptjs');
    const hash = await bcrypt.hash('pw-123456', 4);
    await db.update(schema.users).set({ passwordHash: hash }).where(eq(schema.users.id, seeded.user.id));
    const mk = async (username: string) => (await db.insert(schema.users).values({ username, email: `${username}@example.com`, displayName: username, passwordHash: hash }).returning())[0];
    const alice = await mk('alice'); // developer in OTHER
    const dave = await mk('dave'); // developer in OTHER
    const carol = await mk('carol'); // only browses OTHER
    await mk('bob'); // no project rights at all

    const [other] = await db.insert(schema.projects).values({ projectKey: 'OTHER', name: 'Other', leadId: seeded.user.id }).returning();
    const [scheme] = await db.insert(schema.permissionSchemes).values({ name: 'Other scheme' }).returning();
    await db.insert(schema.permissionSchemeAssociations).values({ projectId: other.id, schemeId: scheme.id });
    const dev = ['BROWSE_PROJECTS', 'CREATE_ISSUES', 'EDIT_ISSUES', 'ADD_COMMENTS'];
    await db.insert(schema.permissionEntries).values([
      ...[alice, dave].flatMap((u) => dev.map((p) => ({ schemeId: scheme.id, permissionKey: p, userId: u.id }))),
      { schemeId: scheme.id, permissionKey: 'BROWSE_PROJECTS', userId: carol.id },
    ]);
    const [wfAssoc] = await db.select().from(schema.workflowSchemeAssociations).limit(1);
    await db.insert(schema.workflowSchemeAssociations).values({ projectId: other.id, schemeId: wfAssoc.schemeId });

    for (const u of ['admin', 'alice', 'dave', 'carol', 'bob']) await login(u);
  });
  afterAll(async () => { await resetTestDb(testSql); await testSql.end(); });


  const upload = (who: string, pageId: number, name: string, content: Uint8Array | string, type = 'application/octet-stream') => {
    const form = new FormData();
    form.append('file', new File([content as BlobPart], name, { type }));
    return app.request(`/rest/api/2/pages/${pageId}/attachments`, { method: 'POST', headers: { Cookie: cookies[who] }, body: form });
  };
  const list = async (who: string, pageId: number) => (await (await call(who, 'GET', `/rest/api/2/pages/${pageId}/attachments`)).json()).attachments;

  describe('attachments', () => {
    let page: number;
    let fileId: number;
    test('an editor uploads; readers list and download with a safe disposition', async () => {
      page = await create('alice', { title: 'Files', projectKey: 'OTHER' });
      const res = await upload('alice', page, 'Отчёт (1).html', '<script>alert(1)</script>', 'text/html');
      expect(res.status).toBe(201);
      const a = await res.json();
      fileId = a.id;
      expect(a).toMatchObject({ filename: 'Отчёт (1).html', mimeType: 'application/octet-stream', size: 25 });
      expect((await list('carol', page)).length).toBe(1);
      const dl = await call('carol', 'GET', a.url);
      expect(dl.status).toBe(200);
      expect(dl.headers.get('content-type')).toBe('application/octet-stream');
      expect(dl.headers.get('content-disposition')).toStartWith('attachment; filename="');
      expect(dl.headers.get('content-disposition')).toContain("filename*=UTF-8''");
      expect(dl.headers.get('x-content-type-options')).toBe('nosniff');
      expect(await dl.text()).toBe('<script>alert(1)</script>');
    });
    test('no session, no project access or another page: nothing', async () => {
      const url = `/rest/api/2/pages/${page}/attachments/${fileId}`;
      expect((await call(null, 'GET', url)).status).toBe(401);
      expect((await call('bob', 'GET', url)).status).toBe(404);
      expect((await call('bob', 'GET', `/rest/api/2/pages/${page}/attachments`)).status).toBe(404);
      expect((await upload('bob', page, 'a.txt', 'x')).status).toBe(404);
      const open = await create('bob', { title: 'Open' });
      expect((await call('bob', 'GET', `/rest/api/2/pages/${open}/attachments/${fileId}`)).status).toBe(404);
      expect((await call('bob', 'DELETE', `/rest/api/2/pages/${open}/attachments/${fileId}`)).status).toBe(404);
      expect((await call('bob', 'GET', `/rest/api/2/pages/${open}/attachments/abc`)).status).toBe(404);
    });
    test('a reader cannot upload or delete; executables and archived pages are refused', async () => {
      expect((await upload('carol', page, 'a.txt', 'x')).status).toBe(403);
      expect((await call('carol', 'DELETE', `/rest/api/2/pages/${page}/attachments/${fileId}`)).status).toBe(403);
      expect((await upload('alice', page, 'a.pdf', new Uint8Array([0x4d, 0x5a, 1, 2]))).status).toBe(400);
      expect((await upload('alice', page, 'empty.txt', '')).status).toBe(400);
      await call('alice', 'POST', `/rest/api/2/pages/${page}/archive`);
      expect((await upload('alice', page, 'a.txt', 'x')).status).toBe(403);
      await call('alice', 'POST', `/rest/api/2/pages/${page}/unarchive`);
    });
    test('the instance size limit applies', async () => {
      await db.insert(schema.systemSettings).values({ key: 'instance.attachmentMaxMb', value: '1' });
      const { invalidateInstanceSettings } = await import('../../src/settings/instance');
      invalidateInstanceSettings();
      expect((await upload('alice', page, 'big.bin', new Uint8Array(1024 * 1024 + 1))).status).toBe(413);
    });
    test('a view restriction on a parent hides the files too', async () => {
      const child = await create('alice', { title: 'Child', projectKey: 'OTHER', parentId: page });
      const a = await (await upload('alice', child, 'c.txt', 'secret')).json();
      expect((await call('dave', 'GET', a.url)).status).toBe(200);
      const [alice] = await db.select().from(schema.users).where(eq(schema.users.username, 'alice'));
      expect((await call('alice', 'PUT', `/rest/api/2/pages/${page}/restrictions`, { view: [{ type: 'user', id: alice.id }] })).status).toBe(200);
      expect((await call('dave', 'GET', a.url)).status).toBe(404);
      expect((await call('dave', 'GET', `/rest/api/2/pages/${child}/attachments`)).status).toBe(404);
    });
    test('delete removes it', async () => {
      expect((await call('alice', 'DELETE', `/rest/api/2/pages/${page}/attachments/${fileId}`)).status).toBe(200);
      expect((await call('alice', 'GET', `/rest/api/2/pages/${page}/attachments/${fileId}`)).status).toBe(404);
      expect(await list('alice', page)).toEqual([]);
    });
    test('switched off with the pages feature', async () => {
      await db.delete(schema.systemSettings).where(eq(schema.systemSettings.key, 'features.disabled')); // another file may have left one
      await db.insert(schema.systemSettings).values({ key: 'features.disabled', value: '["pages"]' });
      invalidateFeatures();
      expect((await call('alice', 'GET', `/rest/api/2/pages/${page}/attachments`)).status).toBe(404);
      expect((await call('alice', 'GET', '/rest/api/2/pages/templates')).status).toBe(404);
      await db.delete(schema.systemSettings).where(eq(schema.systemSettings.key, 'features.disabled'));
      invalidateFeatures();
    });
  });

  describe('templates', () => {
    const T = '/rest/api/2/pages/templates';
    const names = async (who: string, q = '') => (await (await call(who, 'GET', T + q)).json()).templates.map((t: any) => t.name);
    let ws: number;
    let pr: number;
    test('needs a session', async () => {
      expect((await call(null, 'GET', T)).status).toBe(401);
      expect((await call(null, 'POST', T, {})).status).toBe(401);
    });
    test('workspace templates are offered everywhere, project templates only there', async () => {
      const a = await call('bob', 'POST', T, { name: 'Weekly', body: '# Weekly' });
      expect(a.status).toBe(201);
      ws = (await a.json()).id;
      const b = await call('alice', 'POST', T, { name: 'Incident', body: 'steps', projectKey: 'OTHER' });
      expect(b.status).toBe(201);
      pr = (await b.json()).id;
      expect(await names('carol')).toEqual(['Weekly']);
      expect(await names('carol', '?project=OTHER')).toEqual(['Incident', 'Weekly']);
      expect((await call('bob', 'GET', `${T}?project=OTHER`)).status).toBe(404);
    });
    test('who may create, change and delete', async () => {
      expect((await call('carol', 'POST', T, { name: 'x', body: '', projectKey: 'OTHER' })).status).toBe(403);
      expect((await call('bob', 'POST', T, { name: 'x', body: '', projectKey: 'OTHER' })).status).toBe(404);
      expect((await call('bob', 'PUT', `${T}/${pr}`, { name: 'hack' })).status).toBe(404);
      expect((await call('bob', 'DELETE', `${T}/${pr}`)).status).toBe(404);
      expect((await call('dave', 'PUT', `${T}/${pr}`, { name: 'hack' })).status).toBe(403);
      expect((await call('alice', 'DELETE', `${T}/${ws}`)).status).toBe(403);
      expect((await call('bob', 'PUT', `${T}/${ws}`, { name: 'Weekly sync' })).status).toBe(200);
      expect((await call('bob', 'PUT', `${T}/${ws}`, { projectKey: 'OTHER' })).status).toBe(400);
      expect((await call('bob', 'POST', T, { name: '', body: '' })).status).toBe(400);
      expect((await call('bob', 'DELETE', `${T}/abc`)).status).toBe(404);
      expect((await call('admin', 'DELETE', `${T}/${pr}`)).status).toBe(200);
      expect((await call('bob', 'DELETE', `${T}/${ws}`)).status).toBe(200);
      expect(await names('carol', '?project=OTHER')).toEqual([]);
    });
  });
});
