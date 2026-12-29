import { describe, test, expect, beforeAll, afterAll, beforeEach } from 'bun:test';
import { createTestSql, createTestDb, seedTestData, resetTestDb } from '../test-db';
import * as schema from '@veqsio/db';
import { eq } from 'drizzle-orm';
import app from '../../src/app';
import { setPushSender } from '../../src/services/push';

describe('Page watching and notifications', () => {
  let testSql: ReturnType<typeof createTestSql>;
  let db: ReturnType<typeof createTestDb>;
  const cookies: Record<string, string> = {};
  const ids: Record<string, number> = {};
  let pushed: { to: string; payload: any }[] = [];
  const call = (who: string, method: string, path: string, body?: unknown) =>
    app.request(path, { method, headers: { 'Content-Type': 'application/json', Cookie: cookies[who] }, body: body === undefined ? undefined : JSON.stringify(body) });
  const settle = () => new Promise((r) => setTimeout(r, 500));
  const create = async (who: string, body: Record<string, unknown>) => {
    const res = await call(who, 'POST', '/rest/api/2/pages', body);
    expect(res.status).toBe(201);
    return (await res.json()).id as number;
  };
  const save = async (who: string, id: number, body: string) => expect((await call(who, 'PUT', `/rest/api/2/pages/${id}`, { body })).status).toBe(200);
  const inbox = async (who: string) => (await db.select().from(schema.inboxNotifications).where(eq(schema.inboxNotifications.userId, ids[who])))
    .sort((a, b) => a.id - b.id).map((n) => ({ kind: n.kind, title: n.title, link: n.link }));
  const state = async (who: string, id: number) => (await call(who, 'GET', `/rest/api/2/pages/${id}/watch`)).json();

  beforeAll(async () => {
    testSql = createTestSql();
    const seeded = await seedTestData(testSql);
    db = createTestDb(testSql);
    const bcrypt = await import('bcryptjs');
    const hash = await bcrypt.hash('pw-123456', 4);
    await db.update(schema.users).set({ passwordHash: hash }).where(eq(schema.users.id, seeded.user.id));
    ids.admin = seeded.user.id;
    for (const u of ['alice', 'dave', 'bob', 'erin_x']) {
      const [row] = await db.insert(schema.users).values({ username: u, email: `${u}@example.com`, displayName: u, passwordHash: hash }).returning();
      ids[u] = row.id;
    }
    const [other] = await db.insert(schema.projects).values({ projectKey: 'OTHER', name: 'Other', leadId: seeded.user.id }).returning();
    const [scheme] = await db.insert(schema.permissionSchemes).values({ name: 'Other scheme' }).returning();
    await db.insert(schema.permissionSchemeAssociations).values({ projectId: other.id, schemeId: scheme.id });
    await db.insert(schema.permissionEntries).values(['alice', 'dave'].flatMap((u) => ['BROWSE_PROJECTS', 'EDIT_ISSUES', 'ADD_COMMENTS'].map((p) => ({ schemeId: scheme.id, permissionKey: p, userId: ids[u] }))));
    await db.insert(schema.pushSubscriptions).values(Object.entries(ids).map(([u, id]) => ({ userId: id, endpoint: `https://push.example/${u}`, p256dh: 'k', auth: 'a' })));
    setPushSender(async (sub, payload) => { pushed.push({ to: sub.endpoint.split('/').pop()!, payload: JSON.parse(payload) }); });
    for (const u of Object.keys(ids)) {
      const res = await app.request('/rest/auth/1/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'pw-123456' }) });
      cookies[u] = (res.headers.get('set-cookie') || '').split(';')[0];
    }
  });
  beforeEach(async () => { await settle(); await db.delete(schema.inboxNotifications); await db.delete(schema.emailQueue); pushed = []; });
  afterAll(async () => { setPushSender(null); await resetTestDb(testSql); await testSql.end(); });

  test('the author watches automatically; watch and unwatch', async () => {
    const id = await create('alice', { title: 'Runbook' });
    expect(await state('alice', id)).toEqual({ watching: true, count: 1 });
    expect(await state('bob', id)).toEqual({ watching: false, count: 1 });
    expect(await (await call('bob', 'PUT', `/rest/api/2/pages/${id}/watch`)).json()).toEqual({ watching: true, count: 2 });
    expect(await (await call('bob', 'PUT', `/rest/api/2/pages/${id}/watch`)).json()).toEqual({ watching: true, count: 2 });
    expect(await (await call('bob', 'DELETE', `/rest/api/2/pages/${id}/watch`)).json()).toEqual({ watching: false, count: 1 });
  });

  test('edits reach watchers once per editor and window, never the editor', async () => {
    const id = await create('alice', { title: 'Notes' });
    await call('bob', 'PUT', `/rest/api/2/pages/${id}/watch`);
    await save('admin', id, 'one');
    await save('admin', id, 'two');
    await settle();
    for (const who of ['alice', 'bob']) expect(await inbox(who)).toEqual([{ kind: 'update', title: 'Administrator edited the page "Notes"', link: `/pages/${id}?by=${ids.admin}` }]);
    expect(await inbox('admin')).toEqual([]);
    expect(pushed.map((p) => p.to).sort()).toEqual(['alice', 'bob']);
    expect((await db.select().from(schema.emailQueue)).map((m) => m.toAddress).sort()).toEqual(['alice@example.com', 'bob@example.com']);
    // once the window has passed, the next save is news again
    await db.update(schema.inboxNotifications).set({ createdAt: new Date(Date.now() - 11 * 60_000) });
    await save('admin', id, 'three');
    await settle();
    expect((await inbox('bob')).length).toBe(2);
  });

  test('only newly added mentions in the text notify', async () => {
    const id = await create('alice', { title: 'Mentions', body: 'hi @bob' });
    await settle();
    expect(await inbox('bob')).toEqual([{ kind: 'mention', title: 'alice mentioned you on the page "Mentions"', link: `/pages/${id}?by=${ids.alice}` }]);
    await db.delete(schema.inboxNotifications);
    await save('alice', id, 'hi @bob, and @erin\\_x');
    await settle();
    expect(await inbox('bob')).toEqual([]);
    expect((await inbox('erin_x')).map((n) => n.kind)).toEqual(['mention']);
  });

  test('comments: commenter starts watching, watchers and mentioned people are told once', async () => {
    const id = await create('alice', { title: 'Talk' });
    const r = await call('bob', 'POST', `/rest/api/2/pages/${id}/comments`, { body: 'see @dave' });
    expect(r.status).toBe(201);
    const cid = (await r.json()).id;
    expect((await state('bob', id)).watching).toBe(true);
    await settle();
    expect((await inbox('alice')).map((n) => n.kind)).toEqual(['comment']);
    expect((await inbox('dave')).map((n) => n.kind)).toEqual(['mention']);
    expect(await inbox('bob')).toEqual([]);
    await db.delete(schema.inboxNotifications);
    expect((await call('bob', 'PUT', `/rest/api/2/pages/${id}/comments/${cid}`, { body: 'see @dave and @alice' })).status).toBe(200);
    await settle();
    expect((await inbox('alice')).map((n) => n.kind)).toEqual(['mention']);
    expect(await inbox('dave')).toEqual([]);
  });

  test('nobody who cannot view the page is told anything', async () => {
    const parent = await create('alice', { title: 'Secret', projectKey: 'OTHER' });
    const child = await create('alice', { title: 'Child', projectKey: 'OTHER', parentId: parent });
    await call('dave', 'PUT', `/rest/api/2/pages/${child}/watch`);
    // bob has no project rights: cannot watch, and a mention stays silent
    expect((await call('bob', 'PUT', `/rest/api/2/pages/${child}/watch`)).status).toBe(404);
    expect((await call('bob', 'GET', `/rest/api/2/pages/${child}/watch`)).status).toBe(404);
    await save('alice', child, '@bob');
    await settle();
    expect(await inbox('bob')).toEqual([]);
    expect((await inbox('dave')).length).toBe(1);
    // a restriction on the parent is inherited: the watcher dave hears nothing more
    expect((await call('alice', 'PUT', `/rest/api/2/pages/${parent}/restrictions`, { view: [{ type: 'user', id: ids.alice }] })).status).toBe(200);
    await db.delete(schema.inboxNotifications);
    await db.delete(schema.emailQueue);
    pushed = [];
    await save('admin', child, '@bob @dave again');
    await call('admin', 'POST', `/rest/api/2/pages/${child}/comments`, { body: '@dave' });
    await settle();
    expect(await inbox('dave')).toEqual([]);
    expect(await inbox('bob')).toEqual([]);
    expect(pushed.filter((p) => p.to !== 'alice')).toEqual([]);
    expect((await db.select().from(schema.emailQueue)).filter((m) => m.toAddress !== 'alice@example.com')).toEqual([]);
  });
});
