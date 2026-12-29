/**
 * Slack app events and the Microsoft Teams bot, their administration and the Teams profile link. Switched off by
 * "Integrations" and by "Chat apps" (features/index.ts), so these paths answer 404 while either is off.
 */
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
import { createLinkCode, getSlackCommandSettings, loadSigningSecret, verifySlackSignature } from '../integrations/slack-commands';
import { hasSlackBotToken, saveSlackBotToken, slackManifest, unfurlLinks } from '../integrations/slack-app';
import { getTeamsSettings, handleActivity, saveTeamsSettings, verifyActivity, type Activity } from '../integrations/teams';
import { forwardedHeaders } from '../integrations/chat-ops';

const app = new Hono<AppContext>();
const publicBase = (c: any) => (process.env.PUBLIC_URL || process.env.BASE_URL || new URL(c.req.url).origin).replace(/\/+$/, '');
const unauthorized = { errorMessages: ['Unauthorized'] };

/** Unfurls still running (Slack wants its answer within 3 seconds); tests wait for them. */
export const pendingUnfurls = new Set<Promise<unknown>>();

// Public: authenticated by Slack's signature alone.
app.post('/rest/api/2/integrations/slack/events', async (c) => {
  const secret = (await getSlackCommandSettings()).enabled ? await loadSigningSecret() : null;
  const raw = secret ? await readCapped(c, 100_000) : null;
  if (!secret || raw === null || !verifySlackSignature(secret, c.req.header('x-slack-request-timestamp'), raw, c.req.header('x-slack-signature'))) return c.json(unauthorized, 401);
  let body: any;
  try { body = JSON.parse(raw); } catch { return c.json({ errorMessages: ['Invalid JSON body'] }, 400); }
  if (body?.type === 'url_verification') return c.json({ challenge: String(body.challenge ?? '') });
  if (body?.type === 'event_callback' && body.event?.type === 'link_shared') {
    // Slack repeats events it thinks were not received
    const first = !body.event_id || (await redis.set(`veqsio:chat:slackevent:${String(body.event_id).slice(0, 80)}`, '1', 'EX', 600, 'NX'));
    if (first) {
      const job: Promise<unknown> = unfurlLinks(String(body.team_id ?? ''), body.event).catch((e) => console.error('[slack] unfurl failed', e)).finally(() => pendingUnfurls.delete(job));
      pendingUnfurls.add(job);
    }
  }
  return c.json({});
});

// Public: authenticated by the Microsoft-signed token alone.
app.post('/rest/api/2/integrations/teams/messages', async (c) => {
  const settings = await getTeamsSettings();
  if (!settings.enabled) return c.json(unauthorized, 401);
  const raw = await readCapped(c, 100_000);
  if (raw === null) return c.json({ errorMessages: ['Request body too large'] }, 413);
  let activity: Activity;
  try { activity = JSON.parse(raw); } catch { return c.json({ errorMessages: ['Invalid JSON body'] }, 400); }
  if (!activity || !(await verifyActivity(c.req.header('authorization'), activity, settings.appId))) return c.json(unauthorized, 401);
  try { return c.json(await handleActivity(settings, activity, forwardedHeaders((n) => c.req.header(n)))); }
  catch (e) { console.error('[teams] activity failed', e); return c.json({}); }
});

const admin = [requireAuth, requireGlobalPermission('SYSTEM_ADMIN')] as const;
const view = async (c: any) => {
  const base = publicBase(c);
  return {
    slack: { hasBotToken: await hasSlackBotToken(), eventsUrl: `${base}/rest/api/2/integrations/slack/events`, manifest: slackManifest(base) },
    teams: { ...(await getTeamsSettings()), messagingUrl: `${base}/rest/api/2/integrations/teams/messages` },
  };
};
app.get('/rest/api/2/admin/chat-apps', ...admin, async (c) => c.json(await view(c)));

const guid = z.string().trim().regex(/^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$/, 'Expected an id like 00000000-0000-0000-0000-000000000000');
app.put('/rest/api/2/admin/chat-apps', ...admin, async (c) => {
  const p = z.object({
    slackBotToken: z.union([z.literal(''), z.string().trim().regex(/^xoxb-[A-Za-z0-9-]{10,200}$/, 'A Slack bot token starts with xoxb-')]).optional(),
    teams: z.object({ enabled: z.boolean().optional(), appId: guid.optional(), tenantId: guid.optional(), clientSecret: z.string().trim().min(8).max(300).optional() }).strict().optional(),
  }).strict().safeParse(await c.req.json().catch(() => null));
  if (!p.success) return c.json({ errorMessages: p.error.issues.map((i) => i.message) }, 400);
  const { slackBotToken, teams } = p.data;
  if ((slackBotToken || teams?.clientSecret) && !secretsConfigured()) return c.json({ errorMessages: ['SECRETS_ENCRYPTION_KEY is not set, so secrets cannot be stored'] }, 400);
  if (teams?.enabled) {
    const cur = await getTeamsSettings();
    if (!(teams.appId || cur.appId) || !(teams.tenantId || cur.tenantId) || !(teams.clientSecret || cur.hasSecret)) return c.json({ errorMessages: ['Enter the app id, tenant id and client secret first'] }, 400);
  }
  if (slackBotToken !== undefined) await saveSlackBotToken(slackBotToken);
  if (teams) await saveTeamsSettings(teams);
  return c.json(await view(c));
});

app.get('/rest/api/2/user/teams-link', requireAuth, async (c) => {
  const [l] = await db.select().from(schema.teamsUserLinks).where(eq(schema.teamsUserLinks.userId, c.get('user')!.id)).limit(1);
  return c.json({ available: (await getTeamsSettings()).enabled, linked: !!l });
});
app.post('/rest/api/2/user/teams-link-code', requireAuth, async (c) => {
  if (!(await getTeamsSettings()).enabled) return c.json({ errorMessages: ['The Teams app is not turned on'] }, 404);
  const r = await createLinkCode(c.get('user')!.id);
  return c.json({ code: r.code, expiresAt: r.expiresAt }, 201);
});
app.delete('/rest/api/2/user/teams-link', requireAuth, async (c) => {
  await db.delete(schema.teamsUserLinks).where(eq(schema.teamsUserLinks.userId, c.get('user')!.id));
  return c.json({});
});

export default app;
