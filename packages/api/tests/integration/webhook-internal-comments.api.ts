import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { createTestSql, createTestDb, seedTestData, resetTestDb } from '../test-db';
import * as schema from '@veqsio/db';
import app from '../../src/app';
import { deliverWebhook } from '../../src/services/webhooks';

describe('Outgoing webhooks never announce internal notes', () => {
  let seeded: any;
  let testSql: ReturnType<typeof createTestSql>;
  let db: ReturnType<typeof createTestDb>;
  let server: ReturnType<typeof Bun.serve>;
  const received: string[] = [];
  const saved = process.env.VEQSIO_BLOCK_PRIVATE_EGRESS;
  let issueId = 0;
  const commentIds: Record<string, number> = {};
  void app;

  beforeAll(async () => {
    delete process.env.VEQSIO_BLOCK_PRIVATE_EGRESS;
    testSql = createTestSql();
    seeded = await seedTestData(testSql);
    db = createTestDb(testSql);
    const [i] = await db.insert(schema.issues).values({ projectId: seeded.project.id, issueKey: 'TEST-1', issueNumber: 1, summary: 'A request', issueTypeId: seeded.issueType.id, statusId: seeded.status.id, priorityId: seeded.priority.id, reporterId: seeded.user.id } as any).returning();
    issueId = i.id;
    const [pub] = await db.insert(schema.comments).values({ issueId, body: 'Public reply', authorId: seeded.user.id, isInternal: false }).returning();
    const [internal] = await db.insert(schema.comments).values({ issueId, body: 'SECRET internal note', authorId: seeded.user.id, isInternal: true }).returning();
    commentIds.public = pub.id; commentIds.internal = internal.id;
    server = Bun.serve({ port: 0, fetch: async (req) => { received.push(await req.text()); return new Response('ok'); } });
    await db.insert(schema.webhooks).values({ projectId: seeded.project.id, url: `http://127.0.0.1:${server.port}/hook`, events: ['comment.added', 'issue.updated'], active: true });
  }, 60000);
  afterAll(async () => {
    server.stop(true);
    if (saved !== undefined) process.env.VEQSIO_BLOCK_PRIVATE_EGRESS = saved;
    await resetTestDb(testSql); await testSql.end();
  }, 60000);

  const payload = (commentId: number | undefined, body: string) => ({ projectId: seeded.project.id, issueId, issueKey: 'TEST-1', commentBody: body, ...(commentId === undefined ? {} : { commentId }) });
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  test('a public comment is delivered', async () => {
    received.length = 0;
    await deliverWebhook('comment.added', payload(commentIds.public, 'Public reply'));
    await wait(100);
    expect(received).toHaveLength(1);
    expect(JSON.parse(received[0]).payload.commentBody).toBe('Public reply');
  });

  test('an internal note is not delivered, and its text appears nowhere', async () => {
    received.length = 0;
    await deliverWebhook('comment.added', payload(commentIds.internal, 'SECRET internal note'));
    await wait(300);
    expect(received).toHaveLength(0);
  });

  test('a comment that cannot be found, or an event without a comment id, is not delivered either (fail closed)', async () => {
    received.length = 0;
    await deliverWebhook('comment.added', payload(999999, 'ghost'));
    await deliverWebhook('comment.added', payload(undefined, 'no id'));
    await wait(300);
    expect(received).toHaveLength(0);
  });

  test('other events are not affected', async () => {
    received.length = 0;
    await deliverWebhook('issue.updated', { projectId: seeded.project.id, issueId, issueKey: 'TEST-1' });
    await wait(100);
    expect(received).toHaveLength(1);
  });

  test('a webhook without a project hears every project; a hook of another project does not', async () => {
    const [other] = await db.insert(schema.projects).values({ projectKey: 'ELSE', name: 'Else', leadId: seeded.user.id }).returning();
    const mk = async (projectId: number | null) => { const hits: string[] = []; const srv = Bun.serve({ port: 0, fetch: async (req) => { hits.push(await req.text()); return new Response('ok'); } }); await db.insert(schema.webhooks).values({ projectId, url: `http://127.0.0.1:${srv.port}/h`, events: ['issue.updated'], active: true }); return { hits, srv }; };
    const global = await mk(null);
    const mine = await mk(other.id);
    const foreign = await mk(seeded.project.id);
    received.length = 0;
    await deliverWebhook('issue.updated', { projectId: other.id, issueId, issueKey: 'ELSE-1' });
    await wait(400);
    expect(global.hits).toHaveLength(1);
    expect(mine.hits).toHaveLength(1);
    expect(foreign.hits).toHaveLength(0);
    for (const x of [global, mine, foreign]) x.srv.stop(true);
  });
});
