import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { createTestSql, createTestDb, seedTestData, resetTestDb } from '../test-db';
import * as schema from '@veqsio/db';
import { and, eq } from 'drizzle-orm';
import app from '../../src/app';
import { redis } from '../../src/services/cache';
import { buildTimeline } from '../../src/servicedesk/sla-timeline';

/** Regression tests for the logic review of 1.8.2: each test names a wrong result an earlier version gave. */
describe('Logic review 1.8.2', () => {
  let seeded: any;
  let cookie = '';
  let testSql: ReturnType<typeof createTestSql>;
  let db: ReturnType<typeof createTestDb>;
  let doneId: number, fixedId: number, startId: number, resolveId: number, reopenId: number, foreignId: number;

  const call = (method: string, url: string, body?: unknown) =>
    app.request(url, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  const mk = async (summary: string, extra: Record<string, unknown> = {}) => {
    const res = await call('POST', '/rest/api/2/issue', { fields: { project: { id: seeded.project.id }, issuetype: { id: seeded.issueType.id }, summary, ...extra } });
    expect(res.status).toBe(201);
    return (await res.json()) as { id: number; key: string };
  };
  const get = async (key: string) => ((await (await call('GET', `/rest/api/2/issue/${key}`)).json()) as any).fields;
  const move = (key: string, id: number, fields?: Record<string, unknown>) => call('POST', `/rest/api/2/issue/${key}/transitions`, { transition: { id }, ...(fields ? { fields } : {}) });
  const search = async (jql: string) => {
    const res = await call('GET', `/rest/api/2/search?maxResults=100&jql=${encodeURIComponent(jql)}`);
    const body = (await res.json()) as any;
    if (res.status !== 200) throw new Error(`${jql}: ${res.status} ${JSON.stringify(body)}`);
    return (body.issues as any[]).map((i) => i.key as string).sort();
  };

  beforeAll(async () => {
    const keys = await redis.keys('veqsio:ratelimit:*');
    if (keys.length) await redis.del(...keys);
    testSql = createTestSql();
    seeded = await seedTestData(testSql);
    db = createTestDb(testSql);
    const bcrypt = await import('bcryptjs');
    await db.update(schema.users).set({ passwordHash: await bcrypt.hash('admin123', 4) }).where(eq(schema.users.id, seeded.user.id));
    const login = await app.request('/rest/auth/1/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) });
    cookie = login.headers.get('set-cookie') || '';

    doneId = (await db.insert(schema.statuses).values({ name: 'Done', category: 'done', color: '#16A06A' }).returning())[0].id;
    fixedId = (await db.insert(schema.resolutions).values({ name: 'Fixed' }).returning())[0].id;
    const wf = seeded.workflow.id;
    startId = (await db.select().from(schema.workflowTransitions).where(eq(schema.workflowTransitions.workflowId, wf)))[0].id;
    const tr = async (workflowId: number, name: string, from: number, to: number) => (await db.insert(schema.workflowTransitions).values({
      workflowId, name, fromStatusId: from, toStatusId: to, conditions: [{ type: 'always_true' }], validators: [], postFunctions: [],
    }).returning())[0].id;
    resolveId = await tr(wf, 'Resolve', seeded.status2.id, doneId);
    reopenId = await tr(wf, 'Reopen', doneId, seeded.status2.id);
    const [other] = await db.insert(schema.workflows).values({ name: 'Other workflow' }).returning();
    foreignId = await tr(other.id, 'Shortcut', seeded.status.id, doneId);
  });
  afterAll(async () => { await resetTestDb(testSql); await testSql.end(); });

  test('a transition of another workflow is refused and changes nothing', async () => {
    const i = await mk('foreign');
    const res = await move(i.key, foreignId);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    expect((await get(i.key)).status.id).toBe(seeded.status.id);
  });

  test('a resolution is set, survives an ordinary save, and null clears it', async () => {
    const i = await mk('resolution');
    await move(i.key, startId);
    expect((await move(i.key, resolveId, { resolution: { id: fixedId } })).status).toBe(200);
    expect((await get(i.key)).resolution.id).toBe(fixedId);
    await call('PUT', `/rest/api/2/issue/${i.key}`, { fields: { summary: 'resolution kept' } });
    expect((await get(i.key)).resolution.id).toBe(fixedId);
    const rows = await db.select().from(schema.issueHistory).where(and(eq(schema.issueHistory.issueId, i.id), eq(schema.issueHistory.fieldName, 'resolution')));
    expect(rows.map((r) => r.newValue)).toEqual(['Fixed']);
    expect((await call('PUT', `/rest/api/2/issue/${i.key}`, { fields: { resolution: null } })).status).toBeLessThan(300);
    expect((await get(i.key)).resolution ?? null).toBeNull();
  });

  test('bulk undo gives every issue its own old value back', async () => {
    const [a, b] = [await mk('u1', { duedate: '2030-01-01' }), await mk('u2', { duedate: '2030-02-02' })];
    const r = (await (await call('POST', '/rest/api/2/bulk/issues', { issueKeys: [a.key, b.key], operation: 'edit', params: { fields: { duedate: '2031-03-03' } } })).json()) as any;
    expect(r.succeeded).toEqual([a.key, b.key]);
    expect(r.undo).toHaveLength(2);
    for (const g of r.undo) await call('POST', '/rest/api/2/bulk/issues', { issueKeys: g.issueKeys, operation: g.operation, params: g.params });
    expect((await get(a.key)).duedate).toBe('2030-01-01');
    expect((await get(b.key)).duedate).toBe('2030-02-02');
  });

  test('a failed create or update leaves nothing behind', async () => {
    const count = async () => (await db.select({ id: schema.issues.id }).from(schema.issues)).length;
    const before = await count();
    const res = await call('POST', '/rest/api/2/issue', { fields: { project: { id: seeded.project.id }, issuetype: { id: seeded.issueType.id }, summary: 'half', components: [{ id: 999999 }] } });
    if (res.status >= 400) expect(await count()).toBe(before);
    const i = await mk('whole');
    const put = await call('PUT', `/rest/api/2/issue/${i.key}`, { fields: { summary: 'changed', components: [{ id: 999999 }] } });
    expect(put.status).toBeGreaterThanOrEqual(400);
    expect((await get(i.key)).summary).toBe('whole');
  });

  test('worklogs follow a moved issue and the total stays right', async () => {
    const [p2] = await db.insert(schema.projects).values({ projectKey: 'MOV', name: 'Moved', leadId: seeded.user.id }).returning();
    const [ws] = await db.select().from(schema.workflowSchemeAssociations).limit(1);
    await db.insert(schema.workflowSchemeAssociations).values({ projectId: p2.id, schemeId: ws.schemeId });
    const i = await mk('with time');
    expect((await call('POST', `/rest/api/2/issue/${i.key}/worklog`, { issueId: i.id, issueKey: i.key, timeSpentSeconds: 3600 })).status).toBe(201);
    const moved = (await (await call('POST', `/rest/api/2/issue/${i.key}/move`, { projectId: p2.id })).json()) as any;
    expect(moved.key).toStartWith('MOV-');
    const logs = await db.select().from(schema.worklogs).where(eq(schema.worklogs.issueId, i.id));
    expect(logs.map((l) => l.issueKey)).toEqual([moved.key]);
    expect((await call('POST', `/rest/api/2/issue/${moved.key}/worklog`, { issueId: i.id, issueKey: moved.key, timeSpentSeconds: 1800 })).status).toBe(201);
    expect((await db.select({ t: schema.issues.timeSpent }).from(schema.issues).where(eq(schema.issues.id, i.id)))[0].t).toBe(5400);
  });

  test('an automation rule does not start itself again', async () => {
    const [rule] = await db.insert(schema.automationRules).values({ name: 'toggle', projectId: seeded.project.id, createdBy: seeded.user.id }).returning();
    await db.insert(schema.automationTriggers).values({ ruleId: rule.id, triggerType: 'issue_updated', config: {} });
    await db.insert(schema.automationActions).values([
      { ruleId: rule.id, actionType: 'update_field', config: { field: 'environment', value: 'one' }, position: 0 },
      { ruleId: rule.id, actionType: 'update_field', config: { field: 'environment', value: 'two' }, position: 1 },
    ]);
    const i = await mk('loop');
    await call('PUT', `/rest/api/2/issue/${i.key}`, { fields: { summary: 'loop 2' } });
    await Bun.sleep(500);
    const runs = await db.select().from(schema.automationExecutions).where(and(eq(schema.automationExecutions.ruleId, rule.id), eq(schema.automationExecutions.triggerIssueKey, i.key)));
    expect(runs).toHaveLength(1);
    await db.delete(schema.automationRules).where(eq(schema.automationRules.id, rule.id));
  });

  test('an issue cannot become its own ancestor', async () => {
    const [a, b, c] = [await mk('p1'), await mk('p2'), await mk('p3')];
    const parent = (k: string, id: number) => call('PUT', `/rest/api/2/issue/${k}`, { fields: { parent: { id } } });
    expect((await parent(b.key, a.id)).status).toBeLessThan(300);
    expect((await parent(c.key, b.id)).status).toBeLessThan(300);
    expect((await parent(a.key, c.id)).status).toBe(400);
    expect((await parent(a.key, a.id)).status).toBe(400);
    expect((await get(a.key)).parent ?? null).toBeNull();
  });

  test('board columns: bad input is refused and the old columns stay', async () => {
    const [board] = await db.insert(schema.boards).values({ name: 'B', type: 'kanban', projectId: seeded.project.id }).returning();
    const url = `/rest/api/2/board/${board.id}/columns`;
    expect((await call('PUT', url, { columns: [{ name: 'Open', statusId: seeded.status.id }] })).status).toBe(200);
    expect((await call('PUT', url, { columns: [{ name: 'Nope', statusId: 999999 }] })).status).toBe(400);
    expect((await call('PUT', url, { columns: 'x' })).status).toBe(400);
    expect((await call('PUT', url, { columns: [{ name: 'Open', statusId: seeded.status.id, max: -1 }] })).status).toBe(400);
    expect((await db.select().from(schema.boardColumns).where(eq(schema.boardColumns.boardId, board.id))).map((x) => x.name)).toEqual(['Open']);
  });

  describe('JQL', () => {
    let a: string, b: string, c: string;
    const only = (jql: string) => search(`(${jql}) AND summary ~ "jqlprobe"`);
    beforeAll(async () => {
      const [ia, ib, ic] = [await mk('jqlprobe a'), await mk('jqlprobe b'), await mk('jqlprobe c')];
      [a, b, c] = [ia.key, ib.key, ic.key];
      for (const k of [b, c]) await move(k, startId);
      await move(c, resolveId, { resolution: { id: fixedId } });
      await move(c, reopenId);
      await call('PUT', `/rest/api/2/issue/${a}`, { fields: { assignee: { id: seeded.user.id } } });
      await db.update(schema.issues).set({ createdAt: new Date(Date.now() - 10 * 86400_000) }).where(eq(schema.issues.id, ia.id));
      const [g] = await db.insert(schema.groups).values({ name: 'Dev Team' }).returning();
      await db.insert(schema.userGroups).values({ groupId: g.id, userId: seeded.user.id });
      const [board] = await db.insert(schema.boards).values({ name: 'S', type: 'scrum', projectId: seeded.project.id }).returning();
      const [s1, s2] = await db.insert(schema.sprints).values([{ name: 'Now', state: 'active', boardId: board.id }, { name: 'Past', state: 'closed', boardId: board.id }]).returning();
      await db.insert(schema.sprintIssues).values([{ sprintId: s1.id, issueId: ia.id }, { sprintId: s2.id, issueId: ib.id }]);
      const [text, num] = await db.insert(schema.customFields).values([{ name: 'Vendor', fieldType: 'text' }, { name: 'Impact', fieldType: 'number' }]).returning();
      await db.insert(schema.customFieldValues).values([
        { issueId: ia.id, customFieldId: text.id, textValue: 'Acme 100% Ltd' }, { issueId: ib.id, customFieldId: text.id, textValue: 'Globex' },
        { issueId: ia.id, customFieldId: num.id, numberValue: '3' }, { issueId: ib.id, customFieldId: num.id, numberValue: '8' },
      ]);
    });

    test('WAS looks at the present and the past value', async () => {
      expect(await only('status WAS Done')).toEqual([c]);
      expect(await only('status WAS NOT Done')).toEqual([a, b].sort());
      expect(await only('status WAS "In Progress"')).toEqual([b, c].sort());
      expect(await only('status WAS IN (Done, "In Progress")')).toEqual([b, c].sort());
      expect(await only('status WAS NOT IN (Done, "In Progress")')).toEqual([a]);
    });
    test('CHANGED with FROM, TO, BY and dates', async () => {
      expect(await only('status CHANGED')).toEqual([b, c].sort());
      expect(await only('status CHANGED FROM Done TO "In Progress"')).toEqual([c]);
      expect(await only('status CHANGED AFTER startOfYear(1)')).toEqual([]);
      expect(await only('status CHANGED AFTER now(-1h)')).toEqual([b, c].sort());
      expect(await only('status CHANGED BY currentUser()')).toEqual([b, c].sort());
    });
    test('offsets in date functions', async () => {
      expect(await only('created < startOfDay(-5)')).toEqual([a]);
      expect(await only('created < startOfDay(-5d)')).toEqual([a]);
      expect(await only('created >= startOfDay(-20d)')).toEqual([a, b, c].sort());
    });
    test('group and sprint functions, Unresolved and EMPTY in a list', async () => {
      expect(await only('assignee in membersOf("dev team")')).toEqual([a]);
      expect(await only('sprint in openSprints()')).toEqual([a]);
      expect(await only('sprint in closedSprints()')).toEqual([b]);
      expect(await only('sprint in (EMPTY, Past)')).toEqual([b, c].sort());
      expect(await only('resolution in (Unresolved)')).toContain(a);
      expect(await only('assignee in (EMPTY)')).toEqual([b, c].sort());
      expect(await only(`assignee in (EMPTY, currentUser())`)).toEqual([a, b, c].sort());
      expect(await only('assignee = EMPTY')).toEqual([b, c].sort());
      expect(await only('labels in (EMPTY, nosuch)')).toEqual([a, b, c].sort());
      expect(await only('labels not in (EMPTY)')).toEqual([]);
      expect(await only('description !~ "zzz"')).toEqual([a, b, c].sort());
    });
    test('custom fields: text search, lists and comparisons', async () => {
      expect(await only('Vendor ~ "acme"')).toEqual([a]);
      expect(await only('Vendor ~ "100%"')).toEqual([a]);
      expect(await only('Vendor !~ "acme"')).toEqual([b, c].sort());
      expect(await only('Vendor = Globex')).toEqual([b]);
      expect(await only('Vendor in (Globex, "Acme 100% Ltd")')).toEqual([a, b].sort());
      expect(await only('Vendor is EMPTY')).toEqual([c]);
      expect(await only('Vendor is not EMPTY')).toEqual([a, b].sort());
      expect(await only('Impact in (3, 5)')).toEqual([a]);
      expect(await only('Impact not in (3, 5)')).toEqual([b, c].sort());
      expect(await only('Impact > 3')).toEqual([b]);
      expect(await only('Impact >= 3')).toEqual([a, b].sort());
      expect(await only('Impact = 8')).toEqual([b]);
    });
  });

  test("a participant's comment does not count as the first answer of the desk", () => {
    const kinds = buildTimeline({
      issue: { createdAt: 1, statusId: 1, assigneeId: null, reporterId: 10, resolved: false, resolvedAt: null, updatedAt: null },
      history: [], comments: [{ at: 2, authorId: 10 }, { at: 3, authorId: 11 }, { at: 4, authorId: 12 }], customerIds: new Set([11]), statusIdByName: () => null,
    }).slice(1).map((e) => e.kind);
    expect(kinds).toEqual(['comment_customer', 'comment_customer', 'comment_agent']);
  });
});
