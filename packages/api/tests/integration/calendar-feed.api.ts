import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { createTestSql, createTestDb, seedTestData, resetTestDb } from '../test-db';
import * as schema from '@veqsio/db';
import { eq } from 'drizzle-orm';
import app from '../../src/app';

describe('Calendar feed (iCalendar subscription)', () => {
  let testSql: ReturnType<typeof createTestSql>;
  let db: ReturnType<typeof createTestDb>;
  let admin = '';
  let bob = '';
  let bobId = 0;
  let adminId = 0;
  let feedUrl = '';
  const login = async (username: string) => (await app.request('/rest/auth/1/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: 'pw-123456' }) })).headers.get('set-cookie') || '';
  const call = (cookie: string, method: string, path: string) => app.request(path, { method, headers: { Cookie: cookie } });
  const pathOf = (url: string) => { const u = new URL(url); return u.pathname + u.search; };
  const unfold = (s: string) => s.replace(/\r\n /g, '');

  beforeAll(async () => {
    testSql = createTestSql();
    const seeded = await seedTestData(testSql);
    db = createTestDb(testSql);
    adminId = seeded.user.id;
    const bcrypt = await import('bcryptjs');
    const hash = await bcrypt.hash('pw-123456', 4);
    await db.update(schema.users).set({ passwordHash: hash }).where(eq(schema.users.id, seeded.user.id));
    const [b] = await db.insert(schema.users).values({ username: 'bob', email: 'bob@veqsio.local', displayName: 'Bob', passwordHash: hash }).returning();
    bobId = b.id;
    // TEST is open to any signed-in user; OTHER only to the administrator.
    await db.insert(schema.permissionEntries).values({ schemeId: seeded.permScheme.id, permissionKey: 'BROWSE_PROJECTS', anyUser: true });
    const [other] = await db.insert(schema.projects).values({ projectKey: 'OTHER', name: 'Other', leadId: seeded.user.id }).returning();
    const [closed] = await db.insert(schema.permissionSchemes).values({ name: 'Closed scheme' }).returning();
    await db.insert(schema.permissionSchemeAssociations).values({ projectId: other.id, schemeId: closed.id });
    const [done] = await db.insert(schema.resolutions).values({ name: 'Done' }).returning();
    const base = { issueTypeId: seeded.issueType.id, statusId: seeded.status.id, priorityId: seeded.priority.id, reporterId: seeded.user.id } as any;
    const due = (s: string) => new Date(`${s}T00:00:00Z`);
    await db.insert(schema.issues).values([
      { ...base, projectId: seeded.project.id, issueKey: 'TEST-1', issueNumber: 1, summary: 'Fix login, now; please', assigneeId: bobId, dueDate: due('2026-12-31') },
      { ...base, projectId: seeded.project.id, issueKey: 'TEST-2', issueNumber: 2, summary: 'No due date', assigneeId: bobId },
      { ...base, projectId: seeded.project.id, issueKey: 'TEST-3', issueNumber: 3, summary: 'Already done', assigneeId: bobId, dueDate: due('2026-12-20'), resolutionId: done.id },
      { ...base, projectId: seeded.project.id, issueKey: 'TEST-4', issueNumber: 4, summary: 'Assigned to admin', assigneeId: adminId, dueDate: due('2027-01-15') },
      { ...base, projectId: other.id, issueKey: 'OTHER-1', issueNumber: 1, summary: 'Hidden from bob', assigneeId: bobId, dueDate: due('2026-12-25') },
    ] as any);
    admin = await login('admin');
    bob = await login('bob');
  }, 60000);
  afterAll(async () => { await resetTestDb(testSql); await testSql.end(); }, 60000);

  test('management needs a session; nothing exists at first', async () => {
    expect((await app.request('/rest/api/2/calendar/feed')).status).toBe(401);
    expect((await app.request('/rest/api/2/calendar/feed', { method: 'POST' })).status).toBe(401);
    expect(await (await call(bob, 'GET', '/rest/api/2/calendar/feed')).json()).toEqual({ enabled: false });
  });

  test('creating a feed returns a private URL that can be shown again', async () => {
    const r = await call(bob, 'POST', '/rest/api/2/calendar/feed');
    expect(r.status).toBe(201);
    feedUrl = (await r.json()).url;
    expect(feedUrl).toMatch(/\/rest\/api\/2\/calendar\/feed\/[A-Za-z0-9_-]{43}\.ics$/);
    const again = await (await call(bob, 'GET', '/rest/api/2/calendar/feed')).json();
    expect(again).toMatchObject({ enabled: true, url: feedUrl });
    // only the hash is searchable; the token itself is not in the table in the clear
    const [row] = await testSql`SELECT token_hash, token_enc FROM calendar_feeds WHERE user_id = ${bobId}`;
    expect(feedUrl).not.toContain(row.token_hash);
    expect(row.token_enc).not.toContain(feedUrl.split('/').pop()!.slice(0, 43));
  });

  test('the feed needs no session and lists the open issues assigned to the person that have a due date', async () => {
    const r = await app.request(pathOf(feedUrl));
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toContain('text/calendar');
    expect(r.headers.get('cache-control')).toContain('no-store');
    const ics = unfold(await r.text());
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(ics).toContain('SUMMARY:TEST-1: Fix login\\, now\\; please');
    expect(ics).toContain('DTSTART;VALUE=DATE:20261231');
    expect(ics).toContain('DTEND;VALUE=DATE:20270101');
    expect(ics).toContain('/issues/TEST-1');
    expect(ics).not.toContain('TEST-2'); // no due date
    expect(ics).not.toContain('TEST-3'); // resolved
    expect(ics).not.toContain('TEST-4'); // somebody else's
    expect(ics).not.toContain('OTHER-1'); // a project bob may not browse
    expect(ics.match(/BEGIN:VEVENT/g)?.length).toBe(1);
  });

  test('last use is recorded', async () => {
    const info = await (await call(bob, 'GET', '/rest/api/2/calendar/feed')).json();
    expect(info.lastUsedAt).not.toBeNull();
  });

  test('a saved filter can be the source; a filter the person cannot see is a 404', async () => {
    const [mine] = await db.insert(schema.filters).values({ name: 'Admin work', jql: 'assignee = admin', authorId: adminId } as any).returning();
    const [shared] = await db.insert(schema.filters).values({ name: 'Bob only', jql: 'assignee = currentUser()', authorId: bobId } as any).returning();
    expect((await app.request(`${pathOf(feedUrl)}?filter=${mine.id}`)).status).toBe(404); // owned by admin, not shared
    const ok = await app.request(`${pathOf(feedUrl)}?filter=${shared.id}`);
    expect(ok.status).toBe(200);
    const ics = unfold(await ok.text());
    expect(ics).toContain('X-WR-CALNAME:Veqsio: Bob only');
    expect(ics).toContain('TEST-1');
    expect((await app.request(`${pathOf(feedUrl)}?filter=abc`)).status).toBe(404);
  });

  test('absences parameter is validated', async () => {
    expect((await app.request(`${pathOf(feedUrl)}?absences=everyone`)).status).toBe(400);
    for (const v of ['own', 'all', 'none']) expect((await app.request(`${pathOf(feedUrl)}?absences=${v}`)).status).toBe(200);
  });

  test('a wrong, malformed or foreign-looking token is a plain 404', async () => {
    for (const p of ['/rest/api/2/calendar/feed/nope.ics', `/rest/api/2/calendar/feed/${'A'.repeat(43)}.ics`, `/rest/api/2/calendar/feed/${feedUrl.split('/').pop()!.slice(0, 43)}`, '/rest/api/2/calendar/feed/.ics']) {
      expect((await app.request(p)).status, p).toBe(404);
    }
  });

  test('regenerating replaces the token: the old URL stops working at once', async () => {
    const r = await (await call(bob, 'POST', '/rest/api/2/calendar/feed')).json();
    expect(r.url).not.toBe(feedUrl);
    expect((await app.request(pathOf(feedUrl))).status).toBe(404);
    expect((await app.request(pathOf(r.url))).status).toBe(200);
    feedUrl = r.url;
  });

  test('every person has their own feed; the administrator sees their own issue, not bob\'s', async () => {
    const mine = (await (await call(admin, 'POST', '/rest/api/2/calendar/feed')).json()).url;
    const ics = unfold(await (await app.request(pathOf(mine))).text());
    expect(ics).toContain('TEST-4');
    expect(ics).not.toContain('TEST-1');
  });

  test('a disabled account stops serving its feed', async () => {
    await db.update(schema.users).set({ active: false }).where(eq(schema.users.id, bobId));
    expect((await app.request(pathOf(feedUrl))).status).toBe(404);
    await db.update(schema.users).set({ active: true }).where(eq(schema.users.id, bobId));
    expect((await app.request(pathOf(feedUrl))).status).toBe(200);
  });

  test('revoking ends the subscription', async () => {
    expect((await call(bob, 'DELETE', '/rest/api/2/calendar/feed')).status).toBe(200);
    expect((await app.request(pathOf(feedUrl))).status).toBe(404);
    expect(await (await call(bob, 'GET', '/rest/api/2/calendar/feed')).json()).toEqual({ enabled: false });
  });

  test('the "Calendar subscription" switch closes the settings and every subscription address, and keeps the address', async () => {
    const put = (enabled: boolean) => app.request('/rest/api/2/admin/features/calendar', { method: 'PUT', headers: { Cookie: admin, 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }) });
    const { invalidateFeatures } = await import('../../src/features');
    const created = await (await call(bob, 'POST', '/rest/api/2/calendar/feed')).json();
    expect(created.url).toBeTruthy();
    expect((await app.request(pathOf(created.url))).status).toBe(200);
    expect((await put(false)).status).toBe(200); invalidateFeatures();
    expect((await call(bob, 'GET', '/rest/api/2/calendar/feed')).status).toBe(404);
    expect((await app.request(pathOf(created.url))).status).toBe(404); // calendars that already subscribed stop getting events
    expect((await put(true)).status).toBe(200); invalidateFeatures();
    expect((await app.request(pathOf(created.url))).status).toBe(200); // switching back on restores it
    await call(bob, 'DELETE', '/rest/api/2/calendar/feed');
  });
});
