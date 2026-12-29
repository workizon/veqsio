import { createHash } from 'crypto';
import { Hono } from 'hono';
import { readCapped } from '../lib/read-capped';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import * as schema from '@veqsio/db';
import { db } from '../db';
import { requireAuth, type AppContext } from '../auth/middleware';
import { requireGlobalPermission } from '../rbac/middleware';
import { secretsConfigured } from '../auth/secrets';
import { redis } from '../services/cache';
import { forwardedHeaders } from '../integrations/chat-ops';
import { createLinkCode, getSlackCommandSettings, handleSlackCommand, loadSigningSecret, saveSlackCommandSettings, verifySlackSignature } from '../integrations/slack-commands';

/** Two-way Slack (slash command). Covered by the `integrations` switch; off until an administrator enables it and enters the signing secret. */
const app = new Hono<AppContext>();
const publicBase = (c: any) => (process.env.PUBLIC_URL || process.env.BASE_URL || new URL(c.req.url).origin).replace(/\/+$/, '');

// Public: authenticated by Slack's signature alone. Every refusal looks the same so nothing is revealed to a stranger.
app.post('/rest/api/2/integrations/slack/command', async (c) => {
  const settings = await getSlackCommandSettings();
  const secret = settings.enabled ? await loadSigningSecret() : null;
  const raw = secret ? await readCapped(c, 20_000) : null;
  if (!secret || raw === null || !verifySlackSignature(secret, c.req.header('x-slack-request-timestamp'), raw, c.req.header('x-slack-signature'))) return c.json({ errorMessages: ['Unauthorized'] }, 401);
  const form = Object.fromEntries(new URLSearchParams(raw)) as Record<string, string>;
  // a captured request cannot be sent again within the signature's time window (trigger_id is unique per real command)
  if (form.trigger_id && !(await redis.set(`veqsio:chat:slacksig:${createHash('sha256').update(`${c.req.header('x-slack-request-timestamp')}:${raw}`).digest('hex')}`, '1', 'EX', 600, 'NX'))) return c.json({ errorMessages: ['Unauthorized'] }, 401);
  try { return c.json(await handleSlackCommand(form, forwardedHeaders((n) => c.req.header(n)))); } catch (e) { console.error('[slack] command failed', e); return c.json({ response_type: 'ephemeral', text: 'Something went wrong. Try again later.' }); }
});

const admin = [requireAuth, requireGlobalPermission('SYSTEM_ADMIN')] as const;
app.get('/rest/api/2/admin/slack-commands', ...admin, async (c) => c.json({ ...(await getSlackCommandSettings()), commandUrl: `${publicBase(c)}/rest/api/2/integrations/slack/command` }));
app.put('/rest/api/2/admin/slack-commands', ...admin, async (c) => {
  const p = z.object({ enabled: z.boolean().optional(), signingSecret: z.string().trim().min(8).max(200).optional() }).strict().safeParse(await c.req.json().catch(() => null));
  if (!p.success) return c.json({ errorMessages: p.error.issues.map((i) => i.message) }, 400);
  if (p.data.signingSecret && !secretsConfigured()) return c.json({ errorMessages: ['SECRETS_ENCRYPTION_KEY is not set, so the signing secret cannot be stored'] }, 400);
  // validate first: a refused request must not change anything
  if (p.data.enabled && !p.data.signingSecret && !(await getSlackCommandSettings()).hasSecret) return c.json({ errorMessages: ['Enter the signing secret first'] }, 400);
  await saveSlackCommandSettings(p.data);
  const s = await getSlackCommandSettings();
  return c.json({ ...s, commandUrl: `${publicBase(c)}/rest/api/2/integrations/slack/command` });
});

app.get('/rest/api/2/user/slack-link', requireAuth, async (c) => {
  const [l] = await db.select().from(schema.slackUserLinks).where(eq(schema.slackUserLinks.userId, c.get('user')!.id)).limit(1);
  return c.json({ available: (await getSlackCommandSettings()).enabled, linked: !!l });
});
app.post('/rest/api/2/user/slack-link-code', requireAuth, async (c) => {
  if (!(await getSlackCommandSettings()).enabled) return c.json({ errorMessages: ['Slack commands are not turned on'] }, 404);
  const r = await createLinkCode(c.get('user')!.id);
  return c.json({ code: r.code, expiresAt: r.expiresAt }, 201);
});
app.delete('/rest/api/2/user/slack-link', requireAuth, async (c) => {
  await db.delete(schema.slackUserLinks).where(eq(schema.slackUserLinks.userId, c.get('user')!.id));
  return c.json({});
});

export default app;
