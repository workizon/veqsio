import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { createTestSql, createTestDb, seedTestData, resetTestDb } from '../test-db';
import * as schema from '@veqsio/db';
import { eq } from 'drizzle-orm';
import app from '../../src/app';
import { invalidatePermissionCache } from '../../src/rbac/service';
import { refreshSecurityLevelsFlag } from '../../src/security/issue-security';
import { BUILTIN_VIEWS } from '../../src/views/config';
import { setProviderOverride } from '../../src/ai/config';

/**
 * Sweep over the whole route table: no route may give away an issue that is hidden by its security level, or anything of a
 * project the caller cannot browse, however the identifier is written (key in lower case, id with leading zeros).
 * A new route is covered the moment it is mounted. The secrets carry a marker text; a response containing one is a leak.
 */
const HIDDEN = 'zqhiddenissue';
const PRIVATE = 'zqprivateproject';

describe('visibility sweep', () => {
  let testSql: ReturnType<typeof createTestSql>;
  let db: ReturnType<typeof createTestDb>;
  let seeded: any;
  let cookie = '', adminCookie = '';
  const ref: Record<string, { hidden: number; priv: number }> = {};
  let hiddenKey = '', privKey = '', projectKey = '';

  const get = (path: string, c = cookie) => app.request(path, { headers: { Cookie: c } });
  const write = (method: string, path: string, body?: unknown) =>
    app.request(path, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body === undefined ? undefined : JSON.stringify(body) });

  beforeAll(async () => {
    testSql = createTestSql();
    seeded = await seedTestData(testSql);
    db = createTestDb(testSql);
    projectKey = seeded.project.projectKey;
    const hash = await (await import('bcryptjs')).hash('pw-123456', 4);
    await db.update(schema.users).set({ passwordHash: hash }).where(eq(schema.users.id, seeded.user.id));
    const [eve] = await db.insert(schema.users).values({ username: 'eve', email: 'eve@example.com', displayName: 'eve', passwordHash: hash }).returning();
    // eve holds every project permission in the open project through a group, and nothing in the private one
    const [team] = await db.insert(schema.groups).values({ name: 'sweep-team' }).returning();
    await db.insert(schema.userGroups).values({ userId: eve.id, groupId: team.id });
    const perms = ['BROWSE_PROJECTS', 'PROJECT_ADMIN', 'ADMINISTER_PROJECTS', 'CREATE_ISSUES', 'EDIT_ISSUES', 'DELETE_ISSUES', 'ADD_COMMENTS', 'EDIT_OWN_COMMENTS', 'DELETE_OWN_COMMENTS', 'TRANSITION_ISSUES',
      'LINK_ISSUES', 'MANAGE_SPRINTS', 'WORK_ON_ISSUES', 'CREATE_ATTACHMENTS', 'VIEW_VOTERS_AND_WATCHERS', 'MANAGE_WATCHERS', 'BROWSE_USERS'];
    await db.insert(schema.permissionEntries).values(perms.map((permissionKey) => ({ schemeId: seeded.permScheme.id, permissionKey, groupId: team.id })));
    const [closed] = await db.insert(schema.permissionSchemes).values({ name: 'Closed scheme' }).returning();
    const [priv] = await db.insert(schema.projects).values({ projectKey: 'PRIV', name: `${PRIVATE} name`, description: PRIVATE, leadId: seeded.user.id }).returning();
    await db.insert(schema.permissionSchemeAssociations).values({ schemeId: closed.id, projectId: priv.id });

    const [scheme] = await db.insert(schema.issueSecuritySchemes).values({ name: 'S' }).returning();
    const [level] = await db.insert(schema.issueSecurityLevels).values({ schemeId: scheme.id, name: 'Secret' }).returning();
    await refreshSecurityLevelsFlag();

    const [epicType] = await db.insert(schema.issueTypes).values({ name: 'Epic' }).returning();
    const [version] = await db.insert(schema.versions).values({ projectId: seeded.project.id, name: 'v1' }).returning();
    const [milestone] = await db.insert(schema.milestones).values({ projectId: seeded.project.id, name: 'm1' }).returning();
    const [initiative] = await db.insert(schema.initiatives).values({ name: 'i1', ownerId: eve.id }).returning();
    const [customer] = await db.insert(schema.customers).values({ name: 'c1' }).returning();
    const [label] = await db.insert(schema.labels).values({ name: 'sweep' }).returning();
    const [agentUser] = await db.insert(schema.users).values({ username: 'agent-sweep', email: 'agent-sweep@example.com', displayName: 'Agent' }).returning();
    const [agent] = await db.insert(schema.agents).values({ userId: agentUser.id }).returning();
    const [linkType] = await db.insert(schema.linkTypes).values({ name: 'Relates', inward: 'relates to', outward: 'relates to' }).returning();
    const [openBoard] = await db.insert(schema.boards).values({ name: 'open board', type: 'scrum', projectId: seeded.project.id }).returning();
    const [openSprint] = await db.insert(schema.sprints).values({ name: 'open sprint', state: 'active', boardId: openBoard.id, startDate: new Date(Date.now() - 864e5), endDate: new Date(Date.now() + 864e5) }).returning();
    const base = { projectId: seeded.project.id, issueTypeId: epicType.id, statusId: seeded.status.id, reporterId: seeded.user.id, priorityId: seeded.priority?.id };
    const [open] = await db.insert(schema.issues).values({ ...base, issueKey: `${projectKey}-900`, summary: 'open' }).returning();
    const make = async (marker: string, o: { projectId: number; key: string; levelId: number | null; boardId: number; sprintId: number }) => {
      const dates = { dueDate: new Date() };
      const [i] = await db.insert(schema.issues).values({ ...base, ...dates, projectId: o.projectId, issueKey: o.key, summary: `${marker} summary`, description: marker, securityLevelId: o.levelId }).returning();
      const [c] = await db.insert(schema.comments).values({ issueId: i.id, body: `${marker} comment`, authorId: seeded.user.id }).returning();
      const [a] = await db.insert(schema.attachments).values({ issueId: i.id, filename: `${marker}.txt`, filesize: 3, mimetype: 'text/plain', storageKey: `sweep/${marker}.txt`, authorId: seeded.user.id }).returning();
      const [w] = await db.insert(schema.worklogs).values({ issueId: i.id, issueKey: o.key, authorId: seeded.user.id, authorName: 'x', description: `${marker} work`, timeSpentSeconds: 60, started: new Date() }).returning();
      const [l] = await db.insert(schema.issueLinks).values({ issueId: open.id, linkedIssueId: i.id, linkTypeId: linkType.id }).returning();
      const [ap] = await db.insert(schema.approvals).values({ issueId: i.id, name: `${marker} approval` }).returning();
      const [run] = await db.insert(schema.agentRuns).values({ agentId: agent.id, issueId: i.id, projectId: o.projectId, trigger: 'claim', status: 'queued', summary: `${marker} run` } as any).returning();
      await db.insert(schema.issueHistory).values({ issueId: i.id, fieldName: 'description', oldValue: marker, newValue: `${marker} 2`, authorId: seeded.user.id });
      await db.insert(schema.issueFixVersions).values({ issueId: i.id, versionId: version.id });
      await db.insert(schema.milestoneIssues).values({ issueId: i.id, milestoneId: milestone.id });
      await db.insert(schema.initiativeEpics).values({ issueId: i.id, initiativeId: initiative.id });
      await db.insert(schema.customerIssueLinks).values({ issueId: i.id, customerId: customer.id });
      await db.insert(schema.issueLabels).values({ issueId: i.id, labelId: label.id });
      await db.insert(schema.issueWebLinks).values({ issueId: i.id, url: `https://example.com/${marker}` });
      await db.insert(schema.issueChecklistItems).values({ issueId: i.id, text: marker });
      await db.insert(schema.votes).values({ issueId: i.id, userId: seeded.user.id });
      await db.insert(schema.sprintIssues).values({ issueId: i.id, sprintId: o.sprintId, sortOrder: 1 });
      return { issue: i.id, comment: c.id, attachment: a.id, worklog: w.id, issueLink: l.id, approval: ap.id, run: run.id };
    };
    const h = await make(HIDDEN, { projectId: seeded.project.id, key: `${projectKey}-901`, levelId: level.id, boardId: openBoard.id, sprintId: openSprint.id });
    const [pb] = await db.insert(schema.boards).values({ name: `${PRIVATE} board`, type: 'scrum', projectId: priv.id }).returning();
    const [ps] = await db.insert(schema.sprints).values({ name: `${PRIVATE} sprint`, goal: PRIVATE, state: 'active', boardId: pb.id }).returning();
    await db.insert(schema.versions).values({ projectId: priv.id, name: `${PRIVATE} version` });
    await db.insert(schema.components).values({ projectId: priv.id, name: `${PRIVATE} component` });
    const p = await make(PRIVATE, { projectId: priv.id, key: 'PRIV-1', levelId: null, boardId: pb.id, sprintId: ps.id });
    for (const k of Object.keys(h) as Array<keyof typeof h>) ref[k] = { hidden: h[k], priv: p[k] };
    ref.board = { hidden: openBoard.id, priv: pb.id };
    ref.sprint = { hidden: openSprint.id, priv: ps.id };
    ref.versions = { hidden: version.id, priv: version.id };
    ref.milestones = { hidden: milestone.id, priv: milestone.id };
    ref.initiatives = { hidden: initiative.id, priv: initiative.id };
    ref.customers = { hidden: customer.id, priv: customer.id };
    hiddenKey = `${projectKey}-901`; privKey = 'PRIV-1';
    await invalidatePermissionCache();
    const login = async (u: string) => (await app.request('/rest/auth/1/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: 'pw-123456' }) })).headers.get('set-cookie') || '';
    cookie = await login('eve'); adminCookie = await login(seeded.user.username);
  });
  afterAll(async () => { await resetTestDb(testSql); await testSql.end(); });

  const pad = (n: number) => String(n).padStart(10, '0');
  /** Every spelling a route parameter can take for the two secrets, chosen by the segment before it. */
  function values(prev: string, name: string): string[] {
    const spell = (key: string, id: number) => [key, key.toLowerCase(), String(id), pad(id)];
    if (['issue', 'issues', 'request', 'epics', 'epic'].includes(prev) || /issue/i.test(name)) return [...spell(hiddenKey, ref.issue.hidden), ...spell(privKey, ref.issue.priv)];
    if (name === 'builtin') return BUILTIN_VIEWS.map((v) => v.key);
    if (prev === 'project' || prev === 'projects' || name === 'projectKey') return [projectKey, 'PRIV', 'priv'];
    const kind: Record<string, string> = { 'agent-runs': 'run', approval: 'approval', attachment: 'attachment', worklog: 'worklog', comment: 'comment' };
    const r = ref[kind[prev] ?? prev];
    if (r) return [...new Set([String(r.hidden), pad(r.hidden), String(r.priv), pad(r.priv)])];
    return ['1'];
  }
  function expand(pattern: string): string[] {
    let out = [''];
    const seg = pattern.split('/').slice(1);
    seg.forEach((s, i) => {
      const vals = s.startsWith(':') ? values(seg[i - 1] ?? '', s.slice(1).replace(/[{?].*$/, '')) : [s];
      out = out.flatMap((p) => vals.map((v) => `${p}/${v}`));
    });
    return out;
  }
  const patterns = (method: string) => [...new Set(app.routes.filter((r) => r.method === method && !r.path.includes('*')).map((r) => r.path))];
  const query = () => `format=csv&projectKey=${projectKey}&project=${projectKey}&boardId=${ref.board.hidden}&sprintId=${ref.sprint.hidden}&versionId=${ref.versions.hidden}&epicKey=${hiddenKey}&issueKey=${hiddenKey}&jql=&q=zq&query=zq&text=zq&days=30&maxResults=100`;

  test('no GET route shows a hidden issue or a private project', async () => {
    const leaks = new Set<string>();
    let answered = 0;
    for (const pattern of patterns('GET')) {
      if (/event|stream|\/ws$|metrics/.test(pattern)) continue;
      for (const path of expand(pattern)) {
        for (const url of [path, `${path}?${query()}`]) {
          const r = await get(url);
          const text = (r.headers.get('location') ?? '') + (await r.text());
          if (r.status < 300) answered++;
          if (text.includes(HIDDEN) || new RegExp(`${hiddenKey}\\b`).test(text.replaceAll(url, ''))) leaks.add(`hidden issue: ${path} (${r.status})`);
          if (text.includes(PRIVATE)) leaks.add(`private project: ${path} (${r.status})`);
        }
      }
    }
    expect([...leaks]).toEqual([]);
    expect(answered).toBeGreaterThan(100); // the sweep really reached the handlers
    // and the markers are really there for somebody who may see them
    expect(await (await get('/rest/api/2/issue/PRIV-1', adminCookie)).text()).toContain(PRIVATE);
  }, 240_000);

  test('no GET route shows a hidden issue to an administrator who is not in its security level', async () => {
    const leaks = new Set<string>();
    for (const pattern of patterns('GET')) {
      if (/event|stream|\/ws$|metrics|backup|audit/.test(pattern)) continue;
      for (const path of expand(pattern)) {
        const url = `${path}?${query()}`;
        const r = await get(url, adminCookie);
        const text = (r.headers.get('location') ?? '') + (await r.text());
        if (text.includes(HIDDEN) || new RegExp(`${hiddenKey}\\b`).test(text.replaceAll(url, '').replaceAll(path, ''))) leaks.add(`${path} (${r.status})`);
      }
    }
    expect([...leaks]).toEqual([]);
  }, 240_000);

  test('ad-hoc views, their export and dashboard gadgets leave hidden issues out', async () => {
    const config = { ...BUILTIN_VIEWS[0].config, query: { jql: `project = ${projectKey}`, filters: {} } };
    for (const [path, body] of [
      ['/rest/api/2/views/execute', { config }],
      ['/rest/api/2/views/export', { config, format: 'csv' }],
      ['/rest/api/2/views/export', { config, format: 'json' }],
      ['/rest/api/2/dashboard/gadget-data', { type: 'recently_created', config: { jql: `project = ${projectKey}` } }],
    ] as const) {
      const r = await write('POST', path, body);
      const text = await r.text();
      if (path.includes('/views/')) { expect(r.status).toBe(200); expect(text).toContain(`${projectKey}-900`); }
      expect(text).not.toContain(HIDDEN);
      expect(text).not.toContain(hiddenKey);
      expect(text).not.toContain(PRIVATE);
    }
  });

  test('a board administrator cannot change a quick filter of another board through their own board', async () => {
    const [f] = await db.insert(schema.boardQuickFilters).values({ boardId: ref.board.priv, name: 'theirs', jql: 'x = 1', sortOrder: 0 }).returning();
    await write('PUT', `/rest/api/2/board/${ref.board.hidden}/quick-filters/${f.id}`, { name: 'mine', jql: 'y = 2', sortOrder: 0 });
    await write('DELETE', `/rest/api/2/board/${ref.board.hidden}/quick-filters/${f.id}`);
    const [after] = await db.select().from(schema.boardQuickFilters).where(eq(schema.boardQuickFilters.id, f.id));
    expect(after?.name).toBe('theirs');
  });

  test('Ask Veqsio and sprint suggestions neither show hidden issues nor send them to the model', async () => {
    const sent: string[] = [];
    setProviderOverride({ async complete(i: unknown) { sent.push(JSON.stringify(i)); return { text: '{"explanation":"all","filters":{"limit":50}}', tokensIn: 1, tokensOut: 1 }; } });
    try {
      const on = await app.request('/rest/api/2/admin/ai', { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({ enabled: true, provider: 'openai', model: 'fake', baseUrl: 'https://llm.example.com/v1', features: { ask_veqsio: true, backlog_insights: true } }) });
      expect(on.status).toBe(200);
      const ask = await write('POST', '/rest/api/2/ai/ask', { query: 'show all issues' });
      const text = await ask.text();
      expect(ask.status).toBe(200);
      expect(text).toContain(`${projectKey}-900`);
      expect(text).not.toContain(HIDDEN);
      await get(`/rest/api/2/admin/backlog/sprint-suggestions?projectKey=${projectKey}`);
      await get('/rest/api/2/admin/backlog/report', adminCookie);
      expect(sent.length).toBeGreaterThan(1);
      expect(sent.join()).not.toContain(HIDDEN);
    } finally { setProviderOverride(null); }
  });

  test('no write that names a secret in its path is accepted, however it is written', async () => {
    const accepted: string[] = [];
    for (const method of ['PUT', 'POST', 'DELETE']) {
      for (const pattern of patterns(method)) {
        if (!/\/(issues?|epics?|request|attachment|worklog|issueLink|approval|agent-runs|board|sprint|project)\/:/.test(pattern)) continue;
        for (const path of expand(pattern)) {
          const own = path.split('/');
          // paths that only name the open project, board or sprint are eve's to change
          const secret = own.some((s) => [hiddenKey, privKey, 'PRIV'].includes(s.toUpperCase())) || pattern.split('/').some((s, i, a) => {
            const k = ({ 'agent-runs': 'run' } as Record<string, string>)[a[i - 1]] ?? a[i - 1];
            if (!s.startsWith(':') || !ref[k]) return false;
            const n = Number(own[i]);
            return n === ref[k].priv && ref[k].priv !== ref[k].hidden || (n === ref[k].hidden && ['issue', 'attachment', 'worklog', 'issueLink', 'approval', 'run', 'comment'].includes(k));
          });
          if (!secret) continue;
          const r = await write(method, path, method === 'DELETE' ? undefined : {});
          // a validation error (400) after the visibility check would already confirm that the thing exists
          if (r.status < 300 || (r.status === 302)) accepted.push(`${method} ${path} (${r.status})`);
        }
      }
    }
    expect(accepted).toEqual([]);
  }, 240_000);
});
