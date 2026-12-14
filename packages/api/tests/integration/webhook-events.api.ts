import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { createHmac } from 'node:crypto';
import { createTestSql, createTestDb, seedTestData, resetTestDb } from '../test-db';
import * as schema from '@veqsio/db';
import { eq } from 'drizzle-orm';
import app from '../../src/app';
import { ALL_EVENTS, SAMPLE_PAYLOADS } from '../../src/services/webhooks';

describe('Webhook events: registration, sample test deliveries, transition event', () => {
  let seeded: any;
  let cookie = '';
  let testSql: ReturnType<typeof createTestSql>;
  let db: ReturnType<typeof createTestDb>;
  let server: ReturnType<typeof Bun.serve>;
  const received: Array<{ headers: Headers; raw: string }> = [];
  const saved: Record<string, string | undefined> = {};

  const call = (method: string, path: string, body?: unknown) =>
    app.request(path, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  const waitFor = async (pred: () => boolean, ms = 5000) => {
    const end = Date.now() + ms;
    while (!pred() && Date.now() < end) await new Promise((r) => setTimeout(r, 25));
  };

  beforeAll(async () => {
    saved.VEQSIO_BLOCK_PRIVATE_EGRESS = process.env.VEQSIO_BLOCK_PRIVATE_EGRESS;
    delete process.env.VEQSIO_BLOCK_PRIVATE_EGRESS;
    testSql = createTestSql();
    seeded = await seedTestData(testSql);
    db = createTestDb(testSql);
    const bcrypt = await import('bcryptjs');
    await db.update(schema.users).set({ passwordHash: await bcrypt.hash('admin123', 12) }).where(eq(schema.users.id, seeded.user.id));
    const login = await app.request('/rest/auth/1/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) });
    cookie = login.headers.get('set-cookie') || '';
    server = Bun.serve({ port: 0, fetch: async (req) => { received.push({ headers: req.headers, raw: await req.text() }); return new Response('ok'); } });
  }, 60000);
  afterAll(async () => {
    server.stop(true);
    if (saved.VEQSIO_BLOCK_PRIVATE_EGRESS !== undefined) process.env.VEQSIO_BLOCK_PRIVATE_EGRESS = saved.VEQSIO_BLOCK_PRIVATE_EGRESS;
    await resetTestDb(testSql);
    await testSql.end();
  }, 60000);

  const url = () => `http://127.0.0.1:${server.port}/hook`;

  test('every event the dispatcher knows can be subscribed to over REST, and a sample exists for each delivered one', async () => {
    const res = await call('POST', '/rest/api/2/webhook', { url: url(), projectId: seeded.project.id, events: ALL_EVENTS, secret: 's3cret' });
    expect(res.status).toBe(201);
    const { id } = await res.json();
    const list = await (await call('GET', '/rest/api/2/webhook')).json();
    expect(list.webhooks.find((w: any) => w.id === id).events).toEqual(ALL_EVENTS);
    expect((await call('POST', '/rest/api/2/webhook', { url: url(), events: ['nope.event'] })).status).toBe(400);
    for (const e of ALL_EVENTS) expect(SAMPLE_PAYLOADS[e]).toBeDefined();
    await call('DELETE', `/rest/api/2/webhook/${id}`);
  });

  test('the test delivery is a ping by default and a signed sample of the event when asked', async () => {
    const { id } = await (await call('POST', '/rest/api/2/webhook', { url: url(), projectId: seeded.project.id, events: ['issue.created'], secret: 's3cret' })).json();
    received.length = 0;
    expect((await call('POST', `/rest/api/2/webhook/${id}/test`)).status).toBe(200);
    expect(JSON.parse(received[0].raw)).toMatchObject({ event: 'ping', payload: { test: true } });

    received.length = 0;
    const res = await call('POST', `/rest/api/2/webhook/${id}/test`, { event: 'issue.created' });
    expect(res.status).toBe(200);
    const got = received[0];
    expect(got.headers.get('x-veqsio-event')).toBe('issue.created');
    expect(got.headers.get('x-veqsio-signature')).toBe(`sha256=${createHmac('sha256', 's3cret').update(got.raw).digest('hex')}`);
    expect(JSON.parse(got.raw).payload).toMatchObject({ issueKey: 'DEMO-1', summary: expect.any(String), projectId: expect.any(Number), issueId: expect.any(Number), test: true });

    expect((await call('POST', `/rest/api/2/webhook/${id}/test`, { event: 'issue.deleted' })).status).toBe(200);
    expect((await call('POST', `/rest/api/2/webhook/${id}/test`, { event: 'nope.event' })).status).toBe(400);
    await call('DELETE', `/rest/api/2/webhook/${id}`);
  });

  test('a transition through POST /transitions fires issue.transitioned, and the real payload has the sample field names', async () => {
    const { id } = await (await call('POST', '/rest/api/2/webhook', { url: url(), projectId: seeded.project.id, events: ['issue.created', 'issue.transitioned'] })).json();
    received.length = 0;
    const created = await (await call('POST', '/rest/api/2/issue', { fields: { project: { id: seeded.project.id }, issuetype: { id: seeded.issueType.id }, summary: 'Webhook me' } })).json();
    await waitFor(() => received.some((r) => JSON.parse(r.raw).event === 'issue.created'));
    const createdBody = JSON.parse(received.find((r) => JSON.parse(r.raw).event === 'issue.created')!.raw);
    // priority and assignee are left out of the JSON when the issue has none
    for (const k of Object.keys(SAMPLE_PAYLOADS['issue.created']!).filter((k) => k !== 'priority' && k !== 'assignee')) expect(Object.keys(createdBody.payload)).toContain(k);

    const trs = (await (await call('GET', `/rest/api/2/issue/${created.key}/transitions`)).json()).transitions;
    expect((await call('POST', `/rest/api/2/issue/${created.key}/transitions`, { transition: { id: String(trs[0].id) } })).status).toBe(200);
    await waitFor(() => received.some((r) => JSON.parse(r.raw).event === 'issue.transitioned'));
    const body = JSON.parse(received.find((r) => JSON.parse(r.raw).event === 'issue.transitioned')!.raw);
    expect(body.payload).toMatchObject({ issueKey: created.key, changes: [{ field: 'status', oldValue: 'To Do', newValue: 'In Progress' }], projectId: seeded.project.id });
    for (const k of Object.keys(SAMPLE_PAYLOADS['issue.transitioned']!)) expect(Object.keys(body.payload)).toContain(k);
    await call('DELETE', `/rest/api/2/webhook/${id}`);
  });

  test('deleting an issue fires issue.deleted with the sample field names; a hook without that event hears nothing', async () => {
    const { id } = await (await call('POST', '/rest/api/2/webhook', { url: url(), projectId: seeded.project.id, events: ['issue.deleted'] })).json();
    const other = await (await call('POST', '/rest/api/2/webhook', { url: url(), projectId: seeded.project.id, events: ['issue.updated'] })).json();
    const created = await (await call('POST', '/rest/api/2/issue', { fields: { project: { id: seeded.project.id }, issuetype: { id: seeded.issueType.id }, summary: 'Delete me please' } })).json();
    received.length = 0;
    expect((await call('DELETE', `/rest/api/2/issue/${created.key}`)).status).toBe(200);
    await waitFor(() => received.some((r) => JSON.parse(r.raw).event === 'issue.deleted'));
    const hits = received.filter((r) => JSON.parse(r.raw).event === 'issue.deleted');
    expect(hits).toHaveLength(1); // only the hook that asked for it
    const body = JSON.parse(hits[0].raw);
    expect(body.payload).toMatchObject({ issueKey: created.key, summary: 'Delete me please', projectId: seeded.project.id, issueId: created.id });
    for (const k of Object.keys(SAMPLE_PAYLOADS['issue.deleted']!)) expect(Object.keys(body.payload)).toContain(k);
    expect(received.filter((r) => JSON.parse(r.raw).event !== 'issue.deleted')).toHaveLength(0);
    await call('DELETE', `/rest/api/2/webhook/${id}`);
    await call('DELETE', `/rest/api/2/webhook/${other.id}`);
  });
});
