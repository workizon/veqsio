/**
 * Two-way Slack: the slash command `/veqsio`. Slack signs every request (v0 HMAC over "v0:<timestamp>:<raw body>"); a Slack person
 * is linked to a Veqsio user with a one-time code made in the profile, and every command then runs with that user's permissions.
 *   /veqsio link <code> | unlink | help, and everything in chat-ops.ts (create, show, search, comment, assign, transition)
 */
import { createHash, createHmac, randomBytes } from 'crypto';
import { and, eq, gt, lt } from 'drizzle-orm';
import * as schema from '@veqsio/db';
import { db } from '../db';
import { decryptSecret, encryptSecret } from '../auth/secrets';
import { helpText, runChatCommand, chatAppsOff, underChatRateLimit, type ChatFormat } from './chat-ops';
import { safeEqual } from './verify';

const K_ENABLED = 'slack.commands.enabled';
const K_SECRET = 'slack.commands.signingSecretEnc';
export const MAX_SKEW_S = 300;
export const CODE_TTL_MS = 10 * 60_000;

async function getSetting(key: string): Promise<string | null> {
  const [r] = await db.select().from(schema.systemSettings).where(eq(schema.systemSettings.key, key)).limit(1);
  return r?.value ?? null;
}
async function putSetting(key: string, value: string) {
  const [r] = await db.select({ id: schema.systemSettings.id }).from(schema.systemSettings).where(eq(schema.systemSettings.key, key)).limit(1);
  if (r) await db.update(schema.systemSettings).set({ value, updatedAt: new Date() }).where(eq(schema.systemSettings.id, r.id));
  else await db.insert(schema.systemSettings).values({ key, value });
}

export async function getSlackCommandSettings() {
  return { enabled: (await getSetting(K_ENABLED)) === 'true', hasSecret: !!(await getSetting(K_SECRET)) };
}
export async function saveSlackCommandSettings(v: { enabled?: boolean; signingSecret?: string }) {
  if (v.signingSecret) await putSetting(K_SECRET, encryptSecret(v.signingSecret));
  if (v.enabled !== undefined) await putSetting(K_ENABLED, String(v.enabled));
}
export async function loadSigningSecret(): Promise<string | null> {
  const enc = await getSetting(K_SECRET);
  if (!enc) return null;
  try { return decryptSecret(enc); } catch { return null; }
}

/** Slack's request signature, with the replay window. */
export function verifySlackSignature(secret: string, timestamp: string | undefined, rawBody: string, signature: string | undefined, nowMs = Date.now()): boolean {
  if (!timestamp || !signature || !/^\d{9,12}$/.test(timestamp)) return false;
  if (Math.abs(nowMs / 1000 - Number(timestamp)) > MAX_SKEW_S) return false;
  const want = `v0=${createHmac('sha256', secret).update(`v0:${timestamp}:${rawBody}`).digest('hex')}`;
  return safeEqual(want, signature.trim().toLowerCase());
}

/* ------------------------------ link codes ------------------------------ */

const hashCode = (c: string) => createHash('sha256').update(c.trim().toUpperCase()).digest('hex');
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export async function createLinkCode(userId: number): Promise<{ code: string; expiresAt: Date }> {
  await db.delete(schema.slackLinkCodes).where(lt(schema.slackLinkCodes.expiresAt, new Date()));
  await db.delete(schema.slackLinkCodes).where(eq(schema.slackLinkCodes.userId, userId));
  const bytes = randomBytes(10);
  const code = Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
  const expiresAt = new Date(Date.now() + CODE_TTL_MS);
  await db.insert(schema.slackLinkCodes).values({ userId, codeHash: hashCode(code), expiresAt });
  return { code, expiresAt };
}

export async function consumeLinkCode(code: string): Promise<number | null> {
  const [row] = await db.select().from(schema.slackLinkCodes).where(and(eq(schema.slackLinkCodes.codeHash, hashCode(code)), gt(schema.slackLinkCodes.expiresAt, new Date()))).limit(1);
  if (!row) return null;
  await db.delete(schema.slackLinkCodes).where(eq(schema.slackLinkCodes.id, row.id));
  return row.userId;
}

/* -------------------------------- commands -------------------------------- */

export interface SlackReply { response_type: 'ephemeral'; text: string }
const reply = (text: string): SlackReply => ({ response_type: 'ephemeral', text });

export const slackFormat: ChatFormat = {
  esc: (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
  link: (url, label) => `<${url}|${label}>`,
  bold: (s) => `*${s}*`,
  prefix: '/veqsio ',
  newline: '\n',
};

/** The Veqsio user id linked to a Slack person, or null. */
export async function slackLinkedUserId(team: string, slackUser: string): Promise<number | null> {
  const [link] = await db.select({ userId: schema.slackUserLinks.userId }).from(schema.slackUserLinks).where(and(eq(schema.slackUserLinks.slackTeamId, team), eq(schema.slackUserLinks.slackUserId, slackUser))).limit(1);
  return link?.userId ?? null;
}

export async function handleSlackCommand(form: { team_id?: string; user_id?: string; text?: string }, forwarded: Record<string, string> = {}): Promise<SlackReply> {
  const team = form.team_id ?? '', slackUser = form.user_id ?? '';
  const text = (form.text ?? '').trim();
  if (!team || !slackUser) return reply('Unrecognised request.');
  const [cmd = '', ...rest] = text.split(/\s+/);
  const arg = rest.join(' ').trim();

  if (cmd.toLowerCase() === 'link') {
    if (!arg) return reply('Add the code from your Veqsio profile: `/veqsio link ABCDEFGH23`');
    if (!(await underChatRateLimit(`link:slack:${team}:${slackUser}`, 10))) return reply('Too many attempts. Try again in a minute.');
    const userId = await consumeLinkCode(arg);
    if (!userId) return reply('That code is wrong or has expired. Make a new one in your Veqsio profile.');
    await db.delete(schema.slackUserLinks).where(eq(schema.slackUserLinks.userId, userId));
    await db.delete(schema.slackUserLinks).where(and(eq(schema.slackUserLinks.slackTeamId, team), eq(schema.slackUserLinks.slackUserId, slackUser)));
    await db.insert(schema.slackUserLinks).values({ userId, slackTeamId: team, slackUserId: slackUser });
    return reply('Linked. You can now work with issues from Slack. Try `/veqsio help`.');
  }
  if (!cmd || cmd.toLowerCase() === 'help') return reply(helpText(slackFormat, !(await chatAppsOff())));
  const userId = await slackLinkedUserId(team, slackUser);
  if (!userId) return reply('This Slack account is not linked to Veqsio yet. Create a code in your Veqsio profile, then run `/veqsio link <code>`.');

  const [user] = await db.select().from(schema.users).where(and(eq(schema.users.id, userId), eq(schema.users.active, true))).limit(1);
  if (!user) return reply('Your Veqsio account is not active.');

  if (cmd.toLowerCase() === 'unlink') {
    await db.delete(schema.slackUserLinks).where(eq(schema.slackUserLinks.userId, userId));
    return reply('Unlinked.');
  }

  return reply(await runChatCommand({
    user, format: slackFormat, isPrivate: true, forwarded,
    // "<@U123|name>" when the command has "Escape channels, users and links" on
    resolveMention: async (token) => {
      const m = /^<@([A-Z0-9]+)(?:\|[^>]*)?>$/.exec(token);
      return m ? slackLinkedUserId(team, m[1]) : undefined;
    },
  }, text));
}
