/**
 * Microsoft Teams bot (Bot Framework). Every incoming activity carries a JWT signed by Microsoft; it is verified against
 * the published keys, the bot's app id, the signed service URL and the configured tenant before anything is read from it.
 * A Teams person is linked to a Veqsio user with the same one-time code as Slack.
 */
import { createPublicKey, verify as cryptoVerify, type JsonWebKey } from 'crypto';
import { and, eq } from 'drizzle-orm';
import * as schema from '@veqsio/db';
import { db } from '../db';
import { decryptSecret, encryptSecret } from '../auth/secrets';
import { chatAppsOff, helpText, issueKeyOfUrl, issueUrl, runChatCommand, shareableIssue, underChatRateLimit, type ChatFormat, type ChatUser } from './chat-ops';
import { consumeLinkCode } from './slack-commands';
import { chatHttp, getSetting, putSetting } from './chat-store';

const OPENID_URL = 'https://login.botframework.com/v1/.well-known/openidconfiguration';
const ISSUER = 'https://api.botframework.com';
const SKEW_S = 300;
const K = { enabled: 'teams.bot.enabled', appId: 'teams.bot.appId', tenantId: 'teams.bot.tenantId', secret: 'teams.bot.secretEnc' };

export interface TeamsSettings { enabled: boolean; appId: string; tenantId: string; hasSecret: boolean }
export async function getTeamsSettings(): Promise<TeamsSettings> {
  return { enabled: (await getSetting(K.enabled)) === 'true', appId: (await getSetting(K.appId)) ?? '', tenantId: (await getSetting(K.tenantId)) ?? '', hasSecret: !!(await getSetting(K.secret)) };
}
export async function saveTeamsSettings(v: { enabled?: boolean; appId?: string; tenantId?: string; clientSecret?: string }) {
  if (v.appId !== undefined) await putSetting(K.appId, v.appId.toLowerCase());
  if (v.tenantId !== undefined) await putSetting(K.tenantId, v.tenantId.toLowerCase());
  if (v.clientSecret) await putSetting(K.secret, encryptSecret(v.clientSecret));
  if (v.enabled !== undefined) await putSetting(K.enabled, String(v.enabled));
  tokenCache = null;
}

/* ------------------------------ incoming: JWT ------------------------------ */

type Jwk = JsonWebKey & { kid?: string; endorsements?: string[] };
let keyCache: { at: number; keys: Jwk[] } | null = null;
let tokenCache: { key: string; token: string; until: number } | null = null;
export function resetTeamsCaches() { keyCache = null; tokenCache = null; }

async function getJson(url: string): Promise<any> {
  const res = await chatHttp.fetch(url, { redirect: 'error', signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
  return res.json();
}

async function signingKey(kid: string): Promise<Jwk | null> {
  const fresh = keyCache && Date.now() - keyCache.at < 24 * 3600_000;
  let hit = fresh ? keyCache!.keys.find((k) => k.kid === kid) : undefined;
  // unknown kid: Microsoft rotated the keys (but do not let forged tokens make us refetch all the time)
  if (!hit && (!fresh || Date.now() - keyCache!.at > 5 * 60_000)) {
    const conf = await getJson(OPENID_URL);
    const uri = new URL(String(conf.jwks_uri));
    if (uri.protocol !== 'https:' || uri.hostname !== 'login.botframework.com') throw new Error('Unexpected jwks_uri');
    const set = await getJson(uri.href);
    keyCache = { at: Date.now(), keys: Array.isArray(set.keys) ? set.keys : [] };
    hit = keyCache.keys.find((k) => k.kid === kid);
  }
  return hit ?? null;
}

/** Hosts Teams sends activities from; replies (with the bot's token) go nowhere else. */
export function allowedServiceUrl(raw: unknown): URL | null {
  if (typeof raw !== 'string') return null;
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  const host = u.hostname.toLowerCase();
  const ok = u.protocol === 'https:' && !u.username && !u.password && !u.port &&
    (host === 'smba.trafficmanager.net' || host.endsWith('.botframework.com') || host.endsWith('.teams.microsoft.com'));
  return ok ? u : null;
}

export interface Activity {
  type?: string; id?: string; name?: string; text?: string; channelId?: string; serviceUrl?: string;
  from?: { id?: string; aadObjectId?: string };
  recipient?: { id?: string };
  conversation?: { id?: string; conversationType?: string; tenantId?: string };
  channelData?: { tenant?: { id?: string } };
  entities?: Array<{ type?: string; text?: string; mentioned?: { id?: string; aadObjectId?: string } }>;
  value?: { url?: string };
}

const decode = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));

export async function verifyActivity(authorization: string | undefined, activity: Activity, appId: string, nowMs = Date.now()): Promise<boolean> {
  try {
    const token = /^Bearer\s+([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(authorization ?? '')?.[1];
    if (!token || !appId) return false;
    // only Teams: other channels of the same bot (Web Chat, Direct Line) let the client choose who it says it is
    if (activity.channelId !== 'msteams') return false;
    const [h, p, sig] = token.split('.');
    const header = decode(h), claims = decode(p);
    if (header.alg !== 'RS256' || typeof header.kid !== 'string') return false;
    const now = nowMs / 1000;
    if (claims.iss !== ISSUER || String(claims.aud).toLowerCase() !== appId.toLowerCase()) return false;
    if (typeof claims.exp !== 'number' || claims.exp < now - SKEW_S || (typeof claims.nbf === 'number' && claims.nbf > now + SKEW_S)) return false;
    const service = claims.serviceurl ?? claims.serviceUrl;
    if (typeof service !== 'string' || service !== activity.serviceUrl || !allowedServiceUrl(service)) return false;
    const jwk = await signingKey(header.kid);
    if (!jwk || (Array.isArray(jwk.endorsements) && !jwk.endorsements.includes(String(activity.channelId)))) return false;
    return cryptoVerify('RSA-SHA256', Buffer.from(`${h}.${p}`), createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(sig, 'base64url'));
  } catch (e) {
    console.error('[teams] token check failed:', e instanceof Error ? e.message : e);
    return false;
  }
}

/* ------------------------------ outgoing ------------------------------ */

async function botAccessToken(s: TeamsSettings): Promise<string | null> {
  const key = `${s.appId}:${s.tenantId}`;
  if (tokenCache && tokenCache.key === key && tokenCache.until > Date.now()) return tokenCache.token;
  const enc = await getSetting(K.secret);
  if (!enc) return null;
  const res = await chatHttp.fetch(`https://login.microsoftonline.com/${encodeURIComponent(s.tenantId)}/oauth2/v2.0/token`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: s.appId, client_secret: decryptSecret(enc), scope: 'https://api.botframework.com/.default' }).toString(),
  });
  const data: any = await res.json().catch(() => null);
  if (!res.ok || !data?.access_token) { console.error('[teams] no access token:', data?.error ?? res.status); return null; }
  tokenCache = { key, token: data.access_token, until: Date.now() + Math.max(60, Number(data.expires_in ?? 3600) - 120) * 1000 };
  return tokenCache.token;
}

async function sendReply(s: TeamsSettings, activity: Activity, text: string) {
  const service = allowedServiceUrl(activity.serviceUrl);
  const token = service && activity.conversation?.id ? await botAccessToken(s) : null;
  if (!service || !token) return;
  const path = `v3/conversations/${encodeURIComponent(activity.conversation!.id!)}/activities${activity.id ? `/${encodeURIComponent(activity.id)}` : ''}`;
  const res = await chatHttp.fetch(`${service.href.replace(/\/+$/, '')}/${path}`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ type: 'message', textFormat: 'markdown', text, replyToId: activity.id }),
  });
  if (!res.ok) console.error('[teams] reply failed:', res.status);
}

/* ------------------------------ commands ------------------------------ */

export const teamsFormat: ChatFormat = {
  // no markdown, links or HTML from issue text
  esc: (s) => s.replace(/[\r\n]+/g, ' ').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\\`*_[\]()#~|!]/g, '\\$&'),
  link: (url, label) => `[${label}](${url})`,
  bold: (s) => `**${s}**`,
  prefix: '',
  newline: '\n\n',
};

/** The message without the mention of the bot; mentions of other people become "<at:ID>". */
export function commandText(a: Activity): string {
  let text = a.text ?? '';
  for (const e of a.entities ?? []) {
    if (e.type !== 'mention' || !e.text) continue;
    const id = e.mentioned?.id === a.recipient?.id ? '' : `<at:${e.mentioned?.aadObjectId ?? e.mentioned?.id ?? ''}>`;
    text = text.split(e.text).join(id);
  }
  return text.replace(/<at[\s>][\s\S]*?<\/at>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').trim();
}

async function linkedUser(tenant: string, teamsUser: string): Promise<{ userId: number; user: ChatUser | null } | null> {
  const [link] = await db.select().from(schema.teamsUserLinks).where(and(eq(schema.teamsUserLinks.tenantId, tenant), eq(schema.teamsUserLinks.teamsUserId, teamsUser))).limit(1);
  if (!link) return null;
  const [user] = await db.select().from(schema.users).where(and(eq(schema.users.id, link.userId), eq(schema.users.active, true))).limit(1);
  return { userId: link.userId, user: user ?? null };
}

const NOT_LINKED = 'This Teams account is not linked to Veqsio yet. Create a code in your Veqsio profile, then send me `link <code>` in a 1:1 chat.';

async function answer(tenant: string, teamsUser: string, a: Activity, forwarded: Record<string, string>): Promise<string> {
  const text = commandText(a);
  const isPrivate = a.conversation?.conversationType === 'personal';
  const [cmd = '', arg = ''] = text.split(/\s+/);
  const verb = cmd.toLowerCase();
  if (verb === 'link') {
    if (!isPrivate) return 'Send the link code to me in a 1:1 chat.';
    if (!arg) return 'Add the code from your Veqsio profile: `link ABCDEFGH23`';
    if (!(await underChatRateLimit(`link:teams:${tenant}:${teamsUser}`, 10))) return 'Too many attempts. Try again in a minute.';
    const userId = await consumeLinkCode(arg);
    if (!userId) return 'That code is wrong or has expired. Make a new one in your Veqsio profile.';
    await db.delete(schema.teamsUserLinks).where(eq(schema.teamsUserLinks.userId, userId));
    await db.delete(schema.teamsUserLinks).where(and(eq(schema.teamsUserLinks.tenantId, tenant), eq(schema.teamsUserLinks.teamsUserId, teamsUser)));
    await db.insert(schema.teamsUserLinks).values({ userId, tenantId: tenant, teamsUserId: teamsUser });
    return 'Linked. You can now work with issues from Teams. Send `help` to see how.';
  }
  if (!verb || verb === 'help') return helpText(teamsFormat, true);
  const link = await linkedUser(tenant, teamsUser);
  if (!link) return NOT_LINKED;
  if (!link.user) return 'Your Veqsio account is not active.';
  if (verb === 'unlink') {
    await db.delete(schema.teamsUserLinks).where(eq(schema.teamsUserLinks.userId, link.userId));
    return 'Unlinked.';
  }
  return runChatCommand({
    user: link.user, format: teamsFormat, isPrivate, forwarded,
    resolveMention: async (token) => {
      const m = /^<at:([^>]*)>$/.exec(token);
      return m ? (await linkedUser(tenant, m[1]))?.userId ?? null : undefined;
    },
  }, text);
}

/** Link unfurling: the card shown under a pasted Veqsio link. */
async function queryLink(tenant: string, teamsUser: string, url: string): Promise<Record<string, unknown>> {
  const note = (text: string) => ({ composeExtension: { type: 'message', text } });
  const key = issueKeyOfUrl(url);
  if (!key) return {};
  const link = await linkedUser(tenant, teamsUser);
  if (!link?.user) return note(NOT_LINKED);
  if (!(await underChatRateLimit(`user:${link.userId}`))) return note('Too many requests. Try again in a minute.');
  const i = await shareableIssue(link.user, key);
  if (!i) return {};
  const facts = [['Status', i.status ?? '-'], ['Priority', i.priority ?? '-'], ['Assignee', i.assignee ?? 'Unassigned']].map(([title, value]) => ({ title, value }));
  const title = `${i.key} ${i.summary}`;
  return { composeExtension: { type: 'result', attachmentLayout: 'list', attachments: [{
    contentType: 'application/vnd.microsoft.card.adaptive',
    content: {
      type: 'AdaptiveCard', version: '1.4', $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
      // TextRun is plain text: an issue title cannot add links or mentions
      body: [{ type: 'RichTextBlock', inlines: [{ type: 'TextRun', text: title, weight: 'Bolder' }] }, { type: 'FactSet', facts }],
      actions: [{ type: 'Action.OpenUrl', title: 'Open in Veqsio', url: issueUrl(i.key) }],
    },
    preview: { contentType: 'application/vnd.microsoft.card.thumbnail', content: { title, text: facts.map((x) => `${x.title}: ${x.value}`).join(' · ') } },
  }] } };
}

/** The activity has been verified. Returns the body of the HTTP answer. */
export async function handleActivity(s: TeamsSettings, a: Activity, forwarded: Record<string, string>): Promise<Record<string, unknown>> {
  const tenant = (a.conversation?.tenantId ?? a.channelData?.tenant?.id ?? '').toLowerCase();
  const teamsUser = a.from?.aadObjectId ?? a.from?.id ?? '';
  // one organisation only: a bot registration can be reached from elsewhere
  if (!teamsUser || !tenant || tenant !== s.tenantId) return {};
  if (a.type === 'invoke' && a.name === 'composeExtension/queryLink') return (await chatAppsOff()) ? {} : queryLink(tenant, teamsUser, a.value?.url ?? '');
  if (a.type === 'message') await sendReply(s, a, await answer(tenant, teamsUser, a, forwarded));
  return {};
}
