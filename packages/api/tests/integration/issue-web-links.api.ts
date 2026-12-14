import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { createTestSql, createTestDb, seedTestData, resetTestDb } from '../test-db';
import * as schema from '@veqsio/db';
import { eq } from 'drizzle-orm';
import app from '../../src/app';

describe('Web links on an issue', () => {
  let testSql: ReturnType<typeof createTestSql>;
  let db: ReturnType<typeof createTestDb>;
  let admin = '';
  let bob = '';
  const login = async (username: string) => (await app.request('/rest/auth/1/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: 'pw-123456' }) })).headers.get('set-cookie') || '';
  const call = (cookie: string, method: string, path: string, body?: unknown) =>
    app.request(path, { method, headers: { Cookie: cookie, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const CONF = 'https://acme.atlassian.net/wiki/spaces/ENG/pages/123456/Release+plan+Q3';

  beforeAll(async () => {
    testSql = createTestSql();
    const seeded = await seedTestData(testSql);
    db = createTestDb(testSql);
    const bcrypt = await import('bcryptjs');
    const hash = await bcrypt.hash('pw-123456', 4);
    await db.update(schema.users).set({ passwordHash: hash }).where(eq(schema.users.id, seeded.user.id));
    await db.insert(schema.users).values({ username: 'bob', email: 'bob@veqsio.local', displayName: 'Bob', passwordHash: hash });
    // TEST: any signed-in user may browse (but not link). OTHER: nobody but the administrator can browse.
    await db.insert(schema.permissionEntries).values({ schemeId: seeded.permScheme.id, permissionKey: 'BROWSE_PROJECTS', anyUser: true });
    const [other] = await db.insert(schema.projects).values({ projectKey: 'OTHER', name: 'Other', leadId: seeded.user.id }).returning();
    const [scheme2] = await db.insert(schema.permissionSchemes).values({ name: 'Closed scheme' }).returning();
    await db.insert(schema.permissionSchemeAssociations).values({ projectId: other.id, schemeId: scheme2.id });
    for (const [p, key] of [[seeded.project.id, 'TEST-1'], [other.id, 'OTHER-1']] as const) {
      await db.insert(schema.issues).values({ projectId: p, issueKey: key, issueNumber: 1, summary: `Issue ${key}`, issueTypeId: seeded.issueType.id, statusId: seeded.status.id, priorityId: seeded.priority.id, reporterId: seeded.user.id } as any);
    }
    admin = await login('admin');
    bob = await login('bob');
  }, 60000);
  afterAll(async () => { await resetTestDb(testSql); await testSql.end(); }, 60000);

  test('needs a session', async () => {
    expect((await app.request('/rest/api/2/issue/TEST-1/weblink')).status).toBe(401);
    expect((await app.request('/rest/api/2/issue/TEST-1/weblink', { method: 'POST' })).status).toBe(401);
  });

  test('starts empty; adds a Confluence link with a title worked out from the address', async () => {
    expect(await (await call(admin, 'GET', '/rest/api/2/issue/TEST-1/weblink')).json()).toEqual({ values: [] });
    const r = await call(admin, 'POST', '/rest/api/2/issue/TEST-1/weblink', { url: CONF });
    expect(r.status).toBe(201);
    const l = await r.json();
    expect(l).toMatchObject({ url: CONF, provider: 'confluence', kind: 'confluence-page', product: 'Confluence', label: 'Page', title: 'Release plan Q3', host: 'acme.atlassian.net' });
    const list = (await (await call(admin, 'GET', '/rest/api/2/issue/TEST-1/weblink')).json()).values;
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe(l.id);
  });

  test('a title typed by the person wins; Google and Figma are recognised', async () => {
    const g = await (await call(admin, 'POST', '/rest/api/2/issue/TEST-1/weblink', { url: 'https://docs.google.com/spreadsheets/d/1AbC/edit#gid=0', title: '  Budget   2027 ' })).json();
    expect(g).toMatchObject({ provider: 'google', kind: 'google-sheet', product: 'Google Sheets', title: 'Budget 2027' });
    const f = await (await call(admin, 'POST', '/rest/api/2/issue/TEST-1/weblink', { url: 'https://www.figma.com/design/AbC123/Checkout-redesign?node-id=1-2' })).json();
    expect(f).toMatchObject({ provider: 'figma', kind: 'figma-design', title: 'Checkout redesign' });
  });

  test('refuses unsafe or malformed addresses', async () => {
    for (const url of ['javascript:alert(1)', 'data:text/html,<script>1</script>', 'file:///etc/passwd', 'not a url', '', 'https://user:pw@example.com/x', 'https://example.com/' + 'a'.repeat(2100)]) {
      const r = await call(admin, 'POST', '/rest/api/2/issue/TEST-1/weblink', { url });
      expect(r.status, url.slice(0, 40)).toBe(400);
    }
    expect((await call(admin, 'POST', '/rest/api/2/issue/TEST-1/weblink', { url: 'https://example.com', title: 5 })).status).toBe(400);
    expect((await call(admin, 'POST', '/rest/api/2/issue/TEST-1/weblink', [])).status).toBe(400);
  });

  test('the same address twice gives 409', async () => {
    expect((await call(admin, 'POST', '/rest/api/2/issue/TEST-1/weblink', { url: CONF })).status).toBe(409);
  });

  test('somebody who may only browse can read but not add or remove', async () => {
    const list = (await (await call(bob, 'GET', '/rest/api/2/issue/TEST-1/weblink')).json()).values;
    expect(list.length).toBeGreaterThanOrEqual(3);
    expect((await call(bob, 'POST', '/rest/api/2/issue/TEST-1/weblink', { url: 'https://example.com/x' })).status).toBe(403);
    expect((await call(bob, 'DELETE', `/rest/api/2/issue/TEST-1/weblink/${list[0].id}`)).status).toBe(403);
  });

  test('an issue the caller cannot see does not reveal its links (404)', async () => {
    expect((await call(admin, 'POST', '/rest/api/2/issue/OTHER-1/weblink', { url: 'https://example.com/secret' })).status).toBe(201);
    expect((await call(bob, 'GET', '/rest/api/2/issue/OTHER-1/weblink')).status).toBe(404);
    expect((await call(admin, 'GET', '/rest/api/2/issue/NOPE-9/weblink')).status).toBe(404);
  });

  test('removing a link; a link of another issue cannot be removed through this one', async () => {
    const other = (await (await call(admin, 'GET', '/rest/api/2/issue/OTHER-1/weblink')).json()).values[0];
    expect((await call(admin, 'DELETE', `/rest/api/2/issue/TEST-1/weblink/${other.id}`)).status).toBe(404);
    const mine = (await (await call(admin, 'GET', '/rest/api/2/issue/TEST-1/weblink')).json()).values;
    expect((await call(admin, 'DELETE', `/rest/api/2/issue/TEST-1/weblink/${mine[0].id}`)).status).toBe(200);
    expect((await (await call(admin, 'GET', '/rest/api/2/issue/TEST-1/weblink')).json()).values).toHaveLength(mine.length - 1);
    expect((await call(admin, 'DELETE', `/rest/api/2/issue/TEST-1/weblink/${mine[0].id}`)).status).toBe(404);
  });

  test('at most 50 links per issue', async () => {
    const have = (await (await call(admin, 'GET', '/rest/api/2/issue/TEST-1/weblink')).json()).values.length;
    for (let i = 0; i < 50 - have; i++) expect((await call(admin, 'POST', '/rest/api/2/issue/TEST-1/weblink', { url: `https://example.com/p/${i}` })).status).toBe(201);
    const r = await call(admin, 'POST', '/rest/api/2/issue/TEST-1/weblink', { url: 'https://example.com/one-too-many' });
    expect(r.status).toBe(400);
    expect((await r.json()).errorMessages[0]).toContain('50');
  });

  test('the "Web links" switch under Administration > Features closes the routes and keeps the data', async () => {
    const put = (enabled: boolean) => app.request('/rest/api/2/admin/features/weblinks', { method: 'PUT', headers: { Cookie: admin, 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }) });
    const before = (await (await call(admin, 'GET', '/rest/api/2/issue/TEST-1/weblink')).json()).values.length;
    expect((await put(false)).status).toBe(200);
    const { invalidateFeatures } = await import('../../src/features');
    invalidateFeatures();
    expect((await call(admin, 'GET', '/rest/api/2/issue/TEST-1/weblink')).status).toBe(404);
    expect((await call(admin, 'POST', '/rest/api/2/issue/TEST-1/weblink', { url: 'https://example.com/x' })).status).toBe(404);
    expect((await put(true)).status).toBe(200);
    invalidateFeatures();
    expect((await (await call(admin, 'GET', '/rest/api/2/issue/TEST-1/weblink')).json()).values.length).toBe(before); // nothing was lost
  });
});
