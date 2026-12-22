import { db } from '../db';
import { outboundFetch } from '../security/outbound';
import * as schema from '@veqsio/db';
import { eq, and, desc, isNull, or } from 'drizzle-orm';
import { dispatchPluginEvent } from '../plugins/events';
import { dispatchChatNotification } from '../integrations/notify';
import { webhookDeliveries as webhookDeliveryCounter } from '../ops/metrics';
import { encryptSecret, decryptSecret } from '../auth/secrets';

export type WebhookEvent =
  | 'issue.created'
  | 'issue.updated'
  | 'issue.deleted'
  | 'comment.added'
  | 'issue.transitioned'
  | 'sprint.started'
  | 'sprint.closed'
  | 'sla.breached'
  | 'sla.warning'
  | 'approval.requested'
  | 'approval.decided'
  | 'incident.major';

export const ALL_EVENTS: WebhookEvent[] = [
  'issue.created',
  'sla.breached',
  'sla.warning',
  'issue.updated',
  'issue.deleted',
  'comment.added',
  'issue.transitioned',
  'sprint.started',
  'sprint.closed',
  'approval.requested',
  'approval.decided',
  'incident.major',
];

export async function registerWebhook(
  projectId: number | null,
  url: string,
  events: WebhookEvent[],
  secret?: string
): Promise<typeof schema.webhooks.$inferSelect> {
  const filtered = events.filter((e) => ALL_EVENTS.includes(e));
  const [webhook] = await db
    .insert(schema.webhooks)
    .values({
      projectId,
      url,
      secretEnc: secret ? encryptSecret(secret) : null,
      events: filtered,
      active: true,
      failureCount: 0,
    })
    .returning();
  return webhook;
}

export async function unregisterWebhook(id: number): Promise<void> {
  await db.delete(schema.webhooks).where(eq(schema.webhooks.id, id));
}

export async function updateWebhook(
  id: number,
  data: Partial<Pick<typeof schema.webhooks.$inferInsert, 'url' | 'events' | 'secret' | 'active'>>
): Promise<typeof schema.webhooks.$inferSelect | null> {
  const existing = await db.select().from(schema.webhooks).where(eq(schema.webhooks.id, id)).limit(1);
  if (existing.length === 0) return null;

  const update: Partial<typeof schema.webhooks.$inferInsert> = { updatedAt: new Date() };
  if (data.url !== undefined) update.url = data.url;
  if (data.events != null && Array.isArray(data.events)) {
    update.events = data.events.filter((e: string) => ALL_EVENTS.includes(e as WebhookEvent));
  }
  if (data.secret !== undefined) { update.secretEnc = data.secret ? encryptSecret(data.secret) : null; update.secret = null; }
  if (data.active !== undefined) {
    update.active = data.active;
    if (data.active) update.failureCount = 0;
  }

  const [updated] = await db.update(schema.webhooks).set(update).where(eq(schema.webhooks.id, id)).returning();
  return updated;
}

export async function getWebhooks(projectId?: number): Promise<typeof schema.webhooks.$inferSelect[]> {
  if (projectId !== undefined) {
    return db
      .select()
      .from(schema.webhooks)
      .where(eq(schema.webhooks.projectId, projectId))
      .orderBy(desc(schema.webhooks.createdAt));
  }
  return db.select().from(schema.webhooks).orderBy(desc(schema.webhooks.createdAt));
}

export async function getWebhookById(id: number): Promise<typeof schema.webhooks.$inferSelect | null> {
  const rows = await db.select().from(schema.webhooks).where(eq(schema.webhooks.id, id)).limit(1);
  return rows[0] || null;
}

export async function getWebhookDeliveries(
  webhookId: number,
  limit = 50
): Promise<typeof schema.webhookDeliveries.$inferSelect[]> {
  return db
    .select()
    .from(schema.webhookDeliveries)
    .where(eq(schema.webhookDeliveries.webhookId, webhookId))
    .orderBy(desc(schema.webhookDeliveries.createdAt))
    .limit(limit);
}

function resolveWebhookSecret(hook: typeof schema.webhooks.$inferSelect): string | null {
  if (hook.secretEnc) return decryptSecret(hook.secretEnc);
  return hook.secret ?? null; // legacy plaintext — still readable during migration
}

const RESPONSE_BODY_LIMIT = 10_240; // 10 KiB — enough for any error message; prevents memory exhaustion

async function generateHmacSignature(payload: string, secret: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(payload));
  return Array.from(new Uint8Array(signature))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function deliverWebhook(event: WebhookEvent, payload: Record<string, any>): Promise<void> {
  // An issue under a security level is visible to a few people only. Webhooks, chat channels and plugins cannot tell who is in
  // the room, so nothing about such an issue leaves (e-mail, push and the inbox are filtered per person elsewhere).
  if (typeof payload.issueId === 'number' && event !== 'issue.deleted') {
    const [lv] = await db.select({ l: schema.issues.securityLevelId }).from(schema.issues).where(eq(schema.issues.id, payload.issueId)).limit(1);
    if (lv && lv.l !== null) return;
  }
  dispatchPluginEvent(event, payload); // out-of-process plugins (non-blocking, never throws)
  dispatchChatNotification(event, payload); // Slack / Teams channels (non-blocking, never throws)

  // Internal notes on service requests are staff-only. A webhook goes to a third-party system and carries the note text, so it never
  // announces one (plugins and chat channels apply the same rule). A comment that cannot be found is treated as internal: fail closed.
  if (event === 'comment.added') {
    if (!payload.commentId) return;
    const [cm] = await db.select({ internal: schema.comments.isInternal }).from(schema.comments).where(eq(schema.comments.id, payload.commentId)).limit(1);
    if (!cm || cm.internal) return;
  }

  const projectId = payload.projectId ?? payload.project?.id ?? null;

  const conditions = [eq(schema.webhooks.active, true)];
  // A hook of one project hears that project; a hook without a project (registered with projectId null) hears every project.
  if (projectId !== null) {
    conditions.push(or(eq(schema.webhooks.projectId, projectId), isNull(schema.webhooks.projectId))!);
  } else {
    conditions.push(isNull(schema.webhooks.projectId));
  }

  const webhooks = await db
    .select()
    .from(schema.webhooks)
    .where(and(...conditions));

  const allHooks = webhooks.filter((w) => {
    const events = w.events as string[];
    return events.includes(event);
  });

  for (const hook of allHooks) {
    const timestamp = new Date().toISOString();
    const body = JSON.stringify({ event, timestamp, payload });
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'User-Agent': 'Veqsio-Webhook/1.0',
      'X-Veqsio-Event': event,
      'X-Veqsio-Delivery': crypto.randomUUID(),
      'X-Veqsio-Timestamp': timestamp,
    };

    const secret = resolveWebhookSecret(hook);
    if (secret) {
      const signature = await generateHmacSignature(body, secret);
      headers['X-Veqsio-Signature'] = `sha256=${signature}`;
    }

    let success = false;
    let responseStatus: number | null = null;
    let responseBody = '';
    const start = Date.now();

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await outboundFetch(hook.url, {
          method: 'POST',
          headers,
          body,
          // @ts-ignore
          signal: AbortSignal.timeout(30000),
        });
        responseStatus = res.status;
        const raw = await res.text();
        responseBody = raw.length > RESPONSE_BODY_LIMIT ? raw.slice(0, RESPONSE_BODY_LIMIT) + '…' : raw;
        if (res.ok) {
          success = true;
          break;
        }
      } catch (err) {
        responseBody = err instanceof Error ? err.message : String(err);
      }

      if (attempt < 2) {
        const delay = Math.pow(2, attempt) * 1000; // 1s, 2s
        await sleep(delay);
      }
    }

    const duration = Date.now() - start;
    webhookDeliveryCounter.inc({ result: success ? 'success' : 'failure' });

    await db.insert(schema.webhookDeliveries).values({
      webhookId: hook.id,
      event,
      payload: { event, payload },
      responseStatus: responseStatus ?? 0,
      responseBody,
      success,
      durationMs: duration,
    });

    if (!success) {
      const newFailureCount = (hook.failureCount || 0) + 1;
      const update: Partial<typeof schema.webhooks.$inferInsert> = {
        failureCount: newFailureCount,
        updatedAt: new Date(),
      };
      if (newFailureCount >= 10) {
        update.active = false;
      }
      await db.update(schema.webhooks).set(update).where(eq(schema.webhooks.id, hook.id));
    } else if (hook.failureCount && hook.failureCount > 0) {
      await db
        .update(schema.webhooks)
        .set({ failureCount: 0, updatedAt: new Date() })
        .where(eq(schema.webhooks.id, hook.id));
    }
  }
}

/**
 * Sample payloads for the test delivery, one per event, with the field names the real deliveries use (see the senders in
 * services/notifications.ts, servicedesk/breach.ts, approvals/service.ts and ee/modules/itsm). Automation platforms
 * (Zapier, Make, n8n) learn the data structure from the first delivery, so the sample must look like the real thing.
 */
export const SAMPLE_PAYLOADS: Partial<Record<WebhookEvent, Record<string, unknown>>> = (() => {
  const issue = { issueKey: 'DEMO-1', summary: 'Sample issue', projectName: 'Demo', issueUrl: 'https://veqsio.example.com/issues/DEMO-1', projectId: 1, issueId: 1 };
  const sla = { ...issue, slaName: 'Time to resolution', targetText: '4 hours', slaId: 1 };
  return {
    'issue.created': { ...issue, reporterName: 'Alex Example', priority: 'High', assignee: 'Sam Example' },
    'issue.updated': { ...issue, authorName: 'Alex Example', changes: [{ field: 'priority', oldValue: 'Medium', newValue: 'High' }] },
    'issue.transitioned': { ...issue, authorName: 'Alex Example', changes: [{ field: 'status', oldValue: 'To Do', newValue: 'In Progress' }] },
    'issue.deleted': { issueKey: 'DEMO-1', summary: 'Sample issue', projectName: 'Demo', authorName: 'Alex Example', projectId: 1, issueId: 1 },
    'comment.added': { ...issue, authorName: 'Alex Example', commentBody: 'Sample comment', issueUrl: `${issue.issueUrl}?comment=1`, commentId: 1 },
    'sprint.started': { sprintName: 'Sprint 1', goal: 'Sample goal', boardName: 'Demo board', startDate: '12/1/2026', endDate: '12/15/2026', sprintUrl: 'https://veqsio.example.com/boards/1', sprintId: 1, boardId: 1, projectId: 1 },
    'sprint.closed': { sprintName: 'Sprint 1', goal: 'Sample goal', boardName: 'Demo board', completedIssues: 5, totalIssues: 5, sprintUrl: 'https://veqsio.example.com/boards/1', sprintId: 1, boardId: 1, projectId: 1 },
    'sla.breached': sla,
    'sla.warning': { ...sla, remainingText: '30 minutes' },
    'approval.requested': { projectId: 1, issueId: 1, issueKey: 'DEMO-1', approvalId: 1, name: 'Sample approval', rule: 'all', approverIds: [2], requestedBy: 1 },
    'approval.decided': { projectId: 1, issueId: 1, issueKey: 'DEMO-1', approvalId: 1, name: 'Sample approval', status: 'approved', completedBy: 'decisions' },
    'incident.major': { projectId: 1, issueKey: 'DEMO-1', summary: 'Sample incident', priority: 'Highest', declaredBy: 'Alex Example', message: null, url: 'https://veqsio.example.com/issues/DEMO-1' },
  };
})();

/** `event` omitted: a bare ping. An event name: a sample delivery of that event (marked `test: true`, so a receiver can tell). */
export async function testWebhook(id: number, event?: string): Promise<{ success: boolean; responseStatus?: number; responseBody?: string; error?: string }> {
  const hook = await getWebhookById(id);
  if (!hook) return { success: false, error: 'Webhook not found' };
  if (event !== undefined && !SAMPLE_PAYLOADS[event as WebhookEvent]) return { success: false, error: `No sample for event ${event}` };

  const sent = event ?? 'ping';
  const timestamp = new Date().toISOString();
  const body = JSON.stringify({ event: sent, timestamp, payload: event ? { ...SAMPLE_PAYLOADS[event as WebhookEvent], test: true } : { test: true } });
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'Veqsio-Webhook/1.0',
    'X-Veqsio-Event': sent,
    'X-Veqsio-Delivery': crypto.randomUUID(),
    'X-Veqsio-Timestamp': timestamp,
  };

  const secret = resolveWebhookSecret(hook);
  if (secret) {
    const signature = await generateHmacSignature(body, secret);
    headers['X-Veqsio-Signature'] = `sha256=${signature}`;
  }

  try {
    const res = await outboundFetch(hook.url, {
      method: 'POST',
      headers,
      body,
      // @ts-ignore
      signal: AbortSignal.timeout(30000),
    });
    const raw = await res.text();
    const responseBody = raw.length > RESPONSE_BODY_LIMIT ? raw.slice(0, RESPONSE_BODY_LIMIT) + '…' : raw;
    return { success: res.ok, responseStatus: res.status, responseBody };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}
