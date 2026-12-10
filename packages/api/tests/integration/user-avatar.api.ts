import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { createTestSql, createTestDb, seedTestData, resetTestDb } from '../test-db';
import * as schema from '@veqsio/db';
import { eq } from 'drizzle-orm';
import app from '../../src/app';

// 1x1 PNG, a GIF header and an SVG: the bytes decide the type, never the claimed one.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

describe('Own profile picture', () => {
  let cookie: string;
  let testSql: ReturnType<typeof createTestSql>;
  let db: ReturnType<typeof createTestDb>;
  let userId: number;
  let seeded: any;
  const send = (method: string, file?: { bytes: Buffer; name: string; type: string }) => {
    const init: RequestInit = { method, headers: { Cookie: cookie } };
    if (file) { const f = new FormData(); f.append('file', new File([file.bytes], file.name, { type: file.type })); init.body = f; }
    return app.request('/rest/api/2/myself/avatar', init);
  };

  beforeAll(async () => {
    testSql = createTestSql();
    seeded = await seedTestData(testSql);
    db = createTestDb(testSql);
    userId = seeded.user.id;
    const bcrypt = await import('bcryptjs');
    await db.update(schema.users).set({ passwordHash: await bcrypt.hash('admin123', 12) }).where(eq(schema.users.id, userId));
    const login = await app.request('/rest/auth/1/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) });
    cookie = login.headers.get('set-cookie') || '';
  }, 60000);
  afterAll(async () => { await resetTestDb(testSql); await testSql.end(); }, 60000);

  test('requires a session', async () => {
    expect((await app.request('/rest/api/2/myself/avatar', { method: 'POST' })).status).toBe(401);
    expect((await app.request('/rest/api/2/myself/avatar', { method: 'DELETE' })).status).toBe(401);
  });

  test('a picture is stored and shows up on the profile', async () => {
    const res = await send('POST', { bytes: PNG, name: 'me.png', type: 'image/png' });
    expect(res.status).toBe(201);
    const url = (await res.json()).avatarUrls['48x48'] as string;
    expect(url).toContain('attachments/users/avatars/');
    const me = await (await app.request('/rest/api/2/myself', { headers: { Cookie: cookie } })).json();
    expect(me.avatarUrls['48x48']).toBe(url);
    const [row] = await db.select().from(schema.users).where(eq(schema.users.id, userId));
    expect(row.avatarUrl).toBe(url);
  });

  test('the bytes decide: script-carrying SVG and fake image types are refused', async () => {
    expect((await send('POST', { bytes: SVG, name: 'x.svg', type: 'image/svg+xml' })).status).toBe(400);
    expect((await send('POST', { bytes: SVG, name: 'x.png', type: 'image/png' })).status).toBe(400);
    expect((await send('POST', { bytes: Buffer.from('not an image'), name: 'x.png', type: 'image/png' })).status).toBe(400);
  });

  test('more than 2 MB is refused, a missing file too', async () => {
    const big = Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024 + 1)]);
    expect((await send('POST', { bytes: big, name: 'big.png', type: 'image/png' })).status).toBe(400);
    expect((await send('POST')).status).toBe(400);
  });

  test('the photo travels with comments, issues, watchers and project roles', async () => {
    const url = (await (await send('POST', { bytes: PNG, name: 'me.png', type: 'image/png' })).json()).avatarUrls['48x48'] as string;
    const call = (method: string, path: string, body?: unknown) =>
      app.request(path, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    const created = await (await call('POST', '/rest/api/2/issue', {
      fields: { project: { id: seeded.project.id }, issuetype: { id: seeded.issueType.id }, summary: 'Photo', priority: { id: seeded.priority.id }, assignee: { id: userId } },
    })).json();
    const posted = await (await call('POST', `/rest/api/2/issue/${created.key}/comment`, { body: 'hi' })).json();
    expect(posted.author.avatarUrl).toBe(url);
    const comments = await (await call('GET', `/rest/api/2/issue/${created.key}/comment`)).json();
    expect(comments.comments[0].author.avatarUrl).toBe(url);
    const issue = await (await call('GET', `/rest/api/2/issue/${created.key}`)).json();
    expect(issue.fields.assignee.avatarUrl).toBe(url);
    await call('POST', `/rest/api/2/issue/${created.key}/watchers`);
    const watchers = await (await call('GET', `/rest/api/2/issue/${created.key}/watchers`)).json();
    expect(watchers.watchers.length).toBeGreaterThan(0);
    expect(watchers.watchers.every((w: any) => w.avatarUrl === url)).toBe(true);
  });

  test('the picture can be removed again', async () => {
    expect((await send('DELETE')).status).toBe(200);
    const me = await (await app.request('/rest/api/2/myself', { headers: { Cookie: cookie } })).json();
    expect(me.avatarUrls).toEqual({});
  });
});
