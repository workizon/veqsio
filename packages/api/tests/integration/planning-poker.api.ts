import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { createTestSql, createTestDb, seedTestData, resetTestDb } from '../test-db';
import * as schema from '@veqsio/db';
import { eq } from 'drizzle-orm';
import app from '../../src/app';
import { invalidatePermissionCache } from '../../src/rbac/service';
import { invalidateFeatures, invalidateProjectFeatures } from '../../src/features';
import { hub } from '../../src/realtime/hub';
import { authorizeSubscribe } from '../../src/realtime/server';

describe('Planning poker', () => {
  let testSql: ReturnType<typeof createTestSql>;
  let db: ReturnType<typeof createTestDb>;
  let seeded: any;
  const cookies: Record<string, string> = {};
  const ids: Record<string, number> = {};
  let boardId = 0, sprintId = 0, session = 0, secretId = 0;

  const call = (who: string, method: string, path: string, body?: unknown) =>
    app.request(path, { method, headers: { 'Content-Type': 'application/json', ...(who === 'anon' ? {} : { Cookie: cookies[who] }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const base = () => `/rest/agile/1.0/poker/${session}`;
  const state = async (who: string) => { const r = await call(who, 'GET', base()); expect(r.status).toBe(200); return r.json(); };
  const pick = (who: string, issueKey: string | null) => call(who, 'POST', `${base()}/issue`, { issueKey });
  const points = async (key: string) => (await db.select({ p: schema.issues.storyPoints }).from(schema.issues).where(eq(schema.issues.issueKey, key)))[0].p;

  beforeAll(async () => {
    testSql = createTestSql();
    seeded = await seedTestData(testSql);
    db = createTestDb(testSql);
    const bcrypt = await import('bcryptjs');
    const hash = await bcrypt.hash('pw-123456', 4);
    await db.update(schema.users).set({ passwordHash: hash }).where(eq(schema.users.id, seeded.user.id));
    ids.admin = seeded.user.id;
    // fac: facilitator (edit); dev: edit; talker: comment only; viewer: browse only; outsider: nothing
    for (const n of ['fac', 'dev', 'talker', 'viewer', 'outsider']) {
      const [u] = await db.insert(schema.users).values({ username: n, email: `${n}@example.com`, displayName: n, passwordHash: hash }).returning();
      ids[n] = u.id;
    }
    const grant = (who: string, ...keys: string[]) => db.insert(schema.permissionEntries).values(keys.map((permissionKey) => ({ schemeId: seeded.permScheme.id, permissionKey, userId: ids[who] })));
    await grant('fac', 'BROWSE_PROJECTS', 'EDIT_ISSUES');
    await grant('dev', 'BROWSE_PROJECTS', 'EDIT_ISSUES');
    await grant('talker', 'BROWSE_PROJECTS', 'ADD_COMMENTS');
    await grant('viewer', 'BROWSE_PROJECTS');
    await invalidatePermissionCache();
    for (const n of ['admin', 'fac', 'dev', 'talker', 'viewer', 'outsider']) {
      cookies[n] = (await app.request('/rest/auth/1/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: n, password: 'pw-123456' }) })).headers.get('set-cookie') || '';
    }
    // a security level only fac belongs to
    let r = await call('admin', 'POST', '/rest/api/2/admin/issuesecurity', { name: 'S' });
    const schemeId = (await r.json()).id;
    r = await call('admin', 'POST', `/rest/api/2/admin/issuesecurity/${schemeId}/level`, { name: 'Secret' });
    const levelId = (await r.json()).id;
    expect((await call('admin', 'POST', `/rest/api/2/admin/issuesecurity/${schemeId}/level/${levelId}/member`, { type: 'user', userId: ids.fac })).status).toBe(201);
    expect((await call('admin', 'PUT', `/rest/api/2/admin/issuesecurity/project/${seeded.project.id}`, { schemeId })).status).toBe(200);
    const mk = async (key: string, extra: any = {}) => (await db.insert(schema.issues).values({ issueKey: key, projectId: seeded.project.id, issueTypeId: seeded.issueType.id, statusId: seeded.status.id, summary: `${key} summary`, reporterId: ids.admin, ...extra }).returning())[0];
    const a = await mk('TEST-1');
    const b = await mk('TEST-2', { securityLevelId: levelId, summary: 'Hidden launch plan' });
    secretId = b.id;
    await mk('TEST-3'); // backlog only
    const [board] = await db.insert(schema.boards).values({ name: 'B', type: 'scrum', projectId: seeded.project.id }).returning();
    boardId = board.id;
    const [sprint] = await db.insert(schema.sprints).values({ name: 'S1', state: 'active', boardId }).returning();
    sprintId = sprint.id;
    await db.insert(schema.sprintIssues).values([{ sprintId, issueId: a.id, sortOrder: 0 }, { sprintId, issueId: b.id, sortOrder: 1 }]);
  });
  afterAll(async () => {
    await testSql`DELETE FROM system_settings WHERE key = 'features.disabled'`;
    invalidateFeatures(); invalidateProjectFeatures();
    await resetTestDb(testSql); await testSql.end();
  });

  test('starting needs edit permission; a second start joins the open session', async () => {
    const url = `/rest/agile/1.0/board/${boardId}/poker`;
    expect((await call('anon', 'GET', url)).status).toBe(401);
    expect((await call('outsider', 'GET', url)).status).toBe(404);
    expect((await call('outsider', 'POST', url, { sprintId })).status).toBe(404);
    expect((await call('viewer', 'POST', url, { sprintId })).status).toBe(403);
    const first = await call('fac', 'POST', url, { sprintId });
    expect(first.status).toBe(201);
    session = (await first.json()).id;
    const again = await call('dev', 'POST', url, { sprintId });
    expect(again.status).toBe(200);
    expect((await again.json()).id).toBe(session);
    expect((await call('outsider', 'GET', base())).status).toBe(404);
  });

  test('only the facilitator runs the table; scope and security limit what can be picked', async () => {
    expect((await pick('dev', 'TEST-1')).status).toBe(403);
    expect((await pick('fac', 'TEST-3')).status).toBe(404); // not in the sprint
    expect((await pick('fac', 'TEST-1')).status).toBe(204);
    const s = await state('dev');
    expect(s.issue.key).toBe('TEST-1');
    expect(s.issues.map((i: any) => i.key)).toEqual(['TEST-1']); // TEST-2 is secured
    expect(JSON.stringify(s)).not.toContain('Hidden launch plan');
  });

  test('cards stay on the server until the reveal', async () => {
    const seen: string[] = [];
    hub.addConnection({ id: 'spy', userId: ids.viewer, user: { id: ids.viewer, displayName: 'viewer', avatarUrl: null, color: '#000' }, send: (d) => seen.push(d), close: () => {} });
    hub.subscribe('spy', `poker:${session}`, seeded.project.id);
    const { round } = await state('fac');
    const vote = (who: string, value: string | null, r = round) => call(who, 'POST', `${base()}/vote`, { issueKey: 'TEST-1', round: r, value });
    expect((await vote('viewer', '5')).status).toBe(403);
    expect((await vote('outsider', '5')).status).toBe(404);
    expect((await vote('dev', '4')).status).toBe(400); // not a card
    expect((await vote('dev', '13')).status).toBe(204);
    expect((await vote('talker', '8')).status).toBe(204);
    expect((await vote('talker', 'coffee')).status).toBe(204); // change of mind
    for (const who of ['fac', 'viewer', 'talker']) {
      const s = await state(who);
      expect(s.votes.map((v: any) => [v.displayName, v.value])).toEqual([['dev', null], ['talker', null]]);
      expect(JSON.stringify(s.votes)).not.toContain('13');
      expect(s.me.vote).toBe(who === 'talker' ? 'coffee' : null);
    }
    expect((await state('dev')).me.vote).toBe('13');
    const events = seen.filter((m) => m.includes('"event"'));
    expect(events.length).toBeGreaterThanOrEqual(3);
    for (const m of events) expect(Object.keys(JSON.parse(m).event).sort()).toEqual(['actorId', 'at', 'key', 'projectId', 'type']);
    hub.removeConnection('spy');

    expect((await call('fac', 'POST', `${base()}/apply`, { issueKey: 'TEST-1', round, value: 8 })).status).toBe(409); // not revealed
    expect((await call('dev', 'POST', `${base()}/reveal`, { issueKey: 'TEST-1', round })).status).toBe(403);
    expect((await call('fac', 'POST', `${base()}/reveal`, { issueKey: 'TEST-1', round })).status).toBe(204);
    expect((await state('viewer')).votes.map((v: any) => v.value)).toEqual(['13', 'coffee']);
    expect((await vote('dev', '5')).status).toBe(409); // table is open, no more cards

    expect((await call('fac', 'POST', `${base()}/revote`, { issueKey: 'TEST-1', round })).status).toBe(204);
    const s = await state('fac');
    expect(s.revealed).toBe(false);
    expect(s.votes).toEqual([]);
    expect(s.round).toBe(round + 1);
    expect((await vote('dev', '5')).status).toBe(409); // a card from the previous round
    expect((await vote('dev', '5', s.round)).status).toBe(204);
  });

  test('applying writes the story points, with history', async () => {
    const { round } = await state('fac');
    expect((await call('fac', 'POST', `${base()}/reveal`, { issueKey: 'TEST-1', round })).status).toBe(204);
    expect((await call('dev', 'POST', `${base()}/apply`, { issueKey: 'TEST-1', round, value: 5 })).status).toBe(403);
    expect((await call('fac', 'POST', `${base()}/apply`, { issueKey: 'TEST-1', round, value: 5 })).status).toBe(204);
    expect(Number(await points('TEST-1'))).toBe(5);
    expect((await state('dev')).issue.storyPoints).toBe(5);
    const history = await db.select().from(schema.issueHistory);
    expect(history.some((h) => h.fieldName === 'storypoints' && h.newValue === '5' && h.authorId === ids.fac)).toBe(true);
  });

  test('an issue the participant cannot see is not disclosed', async () => {
    expect((await pick('fac', 'TEST-2')).status).toBe(204);
    const { round } = await state('fac');
    expect((await call('fac', 'POST', `${base()}/vote`, { issueKey: 'TEST-2', round, value: '8' })).status).toBe(204);
    const s = await state('dev');
    expect(s).toMatchObject({ hidden: true, issue: null, votes: [], me: { canVote: false, vote: null } });
    expect(JSON.stringify(s)).not.toContain('TEST-2');
    expect(JSON.stringify(s)).not.toContain('Hidden launch plan');
    const guess = await call('dev', 'POST', `${base()}/vote`, { issueKey: 'TEST-2', round, value: '8' });
    expect(guess.status).toBe(409);
  });

  test('applying needs edit permission on the issue, even for a sprint manager', async () => {
    await db.insert(schema.permissionEntries).values({ schemeId: seeded.permScheme.id, permissionKey: 'MANAGE_SPRINTS', userId: ids.talker });
    await invalidatePermissionCache();
    expect((await pick('talker', 'TEST-1')).status).toBe(204);
    const { round } = await state('talker');
    expect((await call('talker', 'POST', `${base()}/reveal`, { issueKey: 'TEST-1', round })).status).toBe(204);
    expect((await call('talker', 'POST', `${base()}/apply`, { issueKey: 'TEST-1', round, value: 21 })).status).toBe(403);
    expect(Number(await points('TEST-1'))).toBe(5);
    expect(secretId).toBeGreaterThan(0);
  });

  test('switched off (instance or project): API 404, channel refused, data kept', async () => {
    const [talker] = await db.select().from(schema.users).where(eq(schema.users.id, ids.talker));
    const channel = `poker:${session}`;
    expect(await authorizeSubscribe(talker, channel)).toBe(seeded.project.id);
    const urls = () => Promise.all([call('fac', 'GET', base()), call('fac', 'GET', `/rest/agile/1.0/board/${boardId}/poker`), call('fac', 'POST', `${base()}/close`)]);

    expect((await call('admin', 'PUT', '/rest/api/2/admin/features/poker', { enabled: false })).status).toBe(200);
    invalidateFeatures();
    expect((await urls()).map((r) => r.status)).toEqual([404, 404, 404]);
    expect(await authorizeSubscribe(talker, channel)).toBeNull();
    expect((await call('admin', 'PUT', '/rest/api/2/admin/features/poker', { enabled: true })).status).toBe(200);
    invalidateFeatures();

    await db.update(schema.projects).set({ disabledFeatures: ['poker'] }).where(eq(schema.projects.id, seeded.project.id));
    invalidateProjectFeatures();
    expect((await urls()).map((r) => r.status)).toEqual([404, 404, 404]);
    expect(await authorizeSubscribe(talker, channel)).toBeNull();
    await db.update(schema.projects).set({ disabledFeatures: [] }).where(eq(schema.projects.id, seeded.project.id));
    invalidateProjectFeatures();
    expect((await state('fac')).issue.key).toBe('TEST-1');
  });

  test('a closed session takes no more cards', async () => {
    const { round } = await state('fac');
    expect((await call('fac', 'POST', `${base()}/close`)).status).toBe(204);
    expect((await call('dev', 'POST', `${base()}/vote`, { issueKey: 'TEST-1', round, value: '5' })).status).toBe(409);
    expect(await state('dev')).toMatchObject({ closed: true, issue: null, votes: [] });
  });
});
