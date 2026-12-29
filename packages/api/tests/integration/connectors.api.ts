/**
 * The Zapier app and the n8n nodes of examples/connectors, run against the real API: their request bodies, paths and the
 * way they read the answers. Nothing is sent to Zapier or n8n; the two libraries they need at run time are replaced.
 */
import { describe, test, expect, beforeAll, afterAll, mock } from 'bun:test';
import { createHash, randomBytes } from 'crypto';
import { createTestSql, createTestDb, seedTestData, resetTestDb } from '../test-db';
import * as schema from '@veqsio/db';
import { eq } from 'drizzle-orm';
import app from '../../src/app';
import { invalidateIssueCache } from '../../src/middleware/cache';
import { invalidateIssueKeyCache } from '../../src/issues/service';

mock.module('n8n-workflow', () => ({ NodeOperationError: class extends Error { constructor(_node: unknown, message: string) { super(message); } } }));
const dir = '../../../../examples/connectors';

describe('Connectors against the API', () => {
  let seeded: any;
  let testSql: ReturnType<typeof createTestSql>;
  let db: ReturnType<typeof createTestDb>;
  let token = '';
  const BASE = 'https://veqsio.example';
  const HOOK = 'https://203.0.113.10/hook';

  const http = async (method: string, url: string, body?: unknown, qs?: Record<string, unknown>) => {
    const u = new URL(url);
    for (const [k, v] of Object.entries(qs ?? {})) u.searchParams.set(k, String(v));
    const res = await app.request(u.pathname + u.search, { method, headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data: any = await res.json().catch(() => null);
    return { status: res.status, data };
  };

  beforeAll(async () => {
    testSql = createTestSql();
    seeded = await seedTestData(testSql);
    // ids restart with every suite of a combined run, cached answers of an earlier one must not be served
    await invalidateIssueCache();
    for (let n = 1; n <= 20; n++) { await invalidateIssueCache(`TEST-${n}`); await invalidateIssueKeyCache(`TEST-${n}`); }
    db = createTestDb(testSql);
    for (const permissionKey of ['BROWSE_PROJECTS', 'CREATE_ISSUES', 'EDIT_ISSUES', 'ADD_COMMENTS', 'TRANSITION_ISSUES']) await db.insert(schema.permissionEntries).values({ schemeId: seeded.permScheme.id, permissionKey, anyUser: true });
    token = `veqsio_${randomBytes(32).toString('hex')}`;
    await db.insert(schema.personalAccessTokens).values({ userId: seeded.user.id, name: 'connectors', tokenHash: createHash('sha256').update(token).digest('hex'), scopes: ['*'] });
  }, 60000);
  afterAll(async () => { await resetTestDb(testSql); await testSql.end(); }, 60000);

  test('Zapier: connection, dropdowns, create, comment, transition, search, subscribe and unsubscribe', async () => {
    const at = (p: string) => require(`${dir}/zapier/${p}`);
    const { addAuth, handleErrors } = at('lib/middleware.js');
    const z: any = {
      errors: { Error: class extends Error {} },
      request: async (r: any) => {
        const bundle = { authData: { accessToken: token } };
        addAuth(r, z, bundle);
        const res = await http(r.method ?? 'GET', r.url, r.body, r.params);
        return handleErrors({ ...res, request: r }, z);
      },
    };
    const bundle = (inputData: Record<string, unknown> = {}, extra = {}) => ({ authData: { baseUrl: BASE, accessToken: token }, inputData, ...extra });
    const me = await at('authentication.js').test(z, bundle());
    expect(me.name).toBeTruthy();
    expect(me.emailAddress).toBe('admin@veqsio.local');

    const helpers = at('triggers/helpers.js');
    const projects = await at('triggers/project.js').operation.perform(z, bundle());
    const types = await helpers.issueType.operation.perform(z, bundle());
    const priorities = await helpers.priority.operation.perform(z, bundle());
    const users = await helpers.user.operation.perform(z, bundle());
    expect([projects[0].id, types[0].id, priorities[0].id, users[0].id]).toEqual([seeded.project.id, seeded.issueType.id, seeded.priority.id, seeded.user.id]);

    const made = await at('creates/createIssue.js').operation.perform(z, bundle({ projectId: projects[0].id, issueTypeId: types[0].id, summary: 'From Zapier', description: 'd', labels: ['zap'], priorityId: priorities[0].id, assigneeId: users[0].id }));
    expect(made).toMatchObject({ summary: 'From Zapier', priority: 'Medium', assignee: 'Administrator', labels: ['zap'] });
    expect((await at('creates/addComment.js').operation.perform(z, bundle({ issueKey: made.issueKey, body: 'hello' }))).body).toBe('hello');
    const moves = await helpers.issueTransition.operation.perform(z, bundle({ issueKey: made.issueKey }));
    await at('creates/transitionIssue.js').operation.perform(z, bundle({ issueKey: made.issueKey, transitionId: moves[0].id, comment: 'moving' }));
    const [found] = await at('searches/findIssue.js').operation.perform(z, bundle({ jql: `key = ${made.issueKey}` }));
    expect(found.status).toBe('In Progress');

    const hooks = at('triggers/hooks.js');
    for (const t of [hooks.newIssue, hooks.issueUpdated, hooks.issueTransitioned, hooks.newComment]) {
      const input = { projectId: seeded.project.id };
      const samples = await t.operation.performList(z, bundle(input));
      expect(samples.length, t.key).toBeGreaterThan(0);
      const sub = await t.operation.performSubscribe(z, bundle(input, { targetUrl: HOOK }));
      expect((await db.select().from(schema.webhooks).where(eq(schema.webhooks.id, sub.id))).length, t.key).toBe(1);
      await t.operation.performUnsubscribe(z, bundle(input, { subscribeData: sub }));
      expect((await db.select().from(schema.webhooks)).length).toBe(0);
      await t.operation.performUnsubscribe(z, bundle(input, { subscribeData: sub })); // already gone
    }
    await expect(at('creates/addComment.js').operation.perform(z, bundle({ issueKey: 'TEST-999', body: 'x' }))).rejects.toThrow();
  }, 60000);

  test('n8n: every operation of the node, and the trigger registration', async () => {
    const { Veqsio } = await import(`${dir}/n8n/nodes/Veqsio/Veqsio.node`);
    const { VeqsioTrigger } = await import(`${dir}/n8n/nodes/VeqsioTrigger/VeqsioTrigger.node`);
    const context = (params: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
      getInputData: () => [{ json: {} }],
      getNodeParameter: (n: string) => params[n],
      getCurrentNodeParameter: (n: string) => params[n],
      getCredentials: async () => ({ baseUrl: `${BASE}/`, accessToken: token }),
      getNode: () => ({ name: 'Veqsio' }),
      continueOnFail: () => false,
      helpers: {
        httpRequestWithAuthentication: async (_name: string, o: any) => {
          const res = await http(o.method, o.url, o.body, o.qs);
          if (res.status >= 400) throw Object.assign(new Error(res.data?.errorMessages?.join(' ') ?? 'failed'), { httpCode: String(res.status) });
          return res.data;
        },
        returnJsonArray: (o: unknown) => [{ json: o }],
      },
      ...extra,
    });
    const node = new Veqsio();
    const run = async (params: Record<string, unknown>) => (await node.execute.call(context(params) as any))[0].map((r: any) => r.json);
    const projects = await node.methods.loadOptions.getProjects.call(context({}) as any);
    const types = await node.methods.loadOptions.getIssueTypes.call(context({}) as any);

    const [made] = await run({ operation: 'create', projectId: projects[0].value, issueTypeId: types[0].value, summary: 'From n8n', additionalFields: { labels: 'a, b', description: 'd' } });
    const key = made.key as string;
    expect((await run({ operation: 'get', issueKey: key }))[0].fields.summary).toBe('From n8n');
    expect((await run({ operation: 'update', issueKey: key, updateFields: { summary: 'Renamed', priorityId: seeded.priority.id } }))[0].fields.summary).toBe('Renamed');
    expect((await run({ operation: 'addComment', issueKey: key, commentBody: 'from n8n' }))[0].body).toBe('from n8n');
    const moves = await node.methods.loadOptions.getTransitions.call(context({ issueKey: key }) as any);
    expect((await run({ operation: 'transition', issueKey: key, transitionId: moves[0].value, transitionComment: '' }))[0].success).toBe(true);
    const all = await run({ operation: 'search', jql: 'project = TEST', returnAll: true });
    expect(all.length).toBeGreaterThan(1);
    expect((await run({ operation: 'search', jql: 'project = TEST', returnAll: false, limit: 1 })).length).toBe(1);

    const trigger = new VeqsioTrigger();
    const staticData: any = {};
    const ctx = context({ projectId: seeded.project.id, events: ['issue.created', 'issue.transitioned', 'comment.added', 'issue.updated', 'sprint.started', 'sprint.closed', 'sla.breached', 'sla.warning', 'approval.requested', 'approval.decided', 'incident.major'] }, { getWorkflowStaticData: () => staticData, getNodeWebhookUrl: () => HOOK }) as any;
    await trigger.webhookMethods.default.create.call(ctx);
    expect(await trigger.webhookMethods.default.checkExists.call(ctx)).toBe(true);
    await trigger.webhookMethods.default.delete.call(ctx);
    expect((await db.select().from(schema.webhooks)).length).toBe(0);
  }, 60000);

  test('Make: the requests of the draft app definition', async () => {
    const load = (n: string) => require(`${dir}/make/app/${n}.json`);
    // only the plain {{a.b}} substitutions the definition's requests use; a whole-string placeholder keeps its type
    const fill = (value: any, scope: any): any => {
      const get = (path: string) => path.split('.').reduce((o, k) => o?.[k], scope);
      if (typeof value === 'string') {
        const whole = /^\{\{([\w.]+)\}\}$/.exec(value);
        return whole ? get(whole[1]) : value.replace(/\{\{([\w.]+)\}\}/g, (_, p) => String(get(p)));
      }
      if (Array.isArray(value)) return value;
      if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v, scope)]));
      return value;
    };
    const connection = { url: BASE, token };
    const send = async (c: any, parameters: Record<string, unknown>, webhook = {}) => {
      const scope = { connection, parameters, webhook };
      const res = await http(c.method ?? 'GET', `${BASE}/rest/api/2${fill(c.url, scope)}`, c.body && fill(c.body, scope), c.qs && fill(c.qs, scope));
      expect(res.status, c.url).toBeLessThan(300);
      return res.data;
    };
    expect((await http('GET', fill(load('connection').communication.url, { parameters: connection }))).data.emailAddress).toBe('admin@veqsio.local');
    const made = await send(load('module-create-issue').communication, { projectId: seeded.project.id, issueTypeId: seeded.issueType.id, summary: 'From Make', description: 'd' });
    await send(load('module-add-comment').communication, { issueKey: made.key, body: 'hi' });
    const moves = (await http('GET', `${BASE}/rest/api/2/issue/${made.key}/transitions`)).data.transitions;
    await send(load('module-transition-issue').communication, { issueKey: made.key, transitionId: String(moves[0].id) });
    expect((await send(load('module-search-issues').communication, { jql: `key = ${made.key}`, limit: 5 })).issues.length).toBe(1);
    const hook = load('webhook');
    const created = await send(hook.attach, { projectId: seeded.project.id, events: ['issue.created'] }, { url: HOOK });
    await send(hook.detach, {}, { externalHookId: created.id });
    expect((await db.select().from(schema.webhooks)).length).toBe(0);
  }, 60000);
});
