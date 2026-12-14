/**
 * Two-way Slack: the slash command `/veqsio`. Slack signs every request (v0 HMAC over "v0:<timestamp>:<raw body>"); a Slack person
 * is linked to a Veqsio user with a one-time code made in the profile, and every command then runs with that user's permissions.
 *   /veqsio link <code> | unlink | create PROJ summary | KEY-123 | help
 */
import { createHash, createHmac, randomBytes } from 'crypto';
import { and, eq, gt, lt } from 'drizzle-orm';
import * as schema from '@veqsio/db';
import { db } from '../db';
import { decryptSecret, encryptSecret } from '../auth/secrets';
import { checkProjectPermission } from '../middleware/permissions';
import { canSeeIssue } from '../security/issue-security';
import { createIssueAsUser } from '../issues/create-as-user';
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

async function consumeLinkCode(code: string): Promise<number | null> {
  const [row] = await db.select().from(schema.slackLinkCodes).where(and(eq(schema.slackLinkCodes.codeHash, hashCode(code)), gt(schema.slackLinkCodes.expiresAt, new Date()))).limit(1);
  if (!row) return null;
  await db.delete(schema.slackLinkCodes).where(eq(schema.slackLinkCodes.id, row.id));
  return row.userId;
}

/* -------------------------------- commands -------------------------------- */

export interface SlackReply { response_type: 'ephemeral'; text: string }
const reply = (text: string): SlackReply => ({ response_type: 'ephemeral', text });
const HELP = 'Veqsio commands:\n• `/veqsio create PROJ Summary of the issue`: create an issue\n• `/veqsio PROJ-123`: show an issue\n• `/veqsio link <code>`: link this Slack account (get the code in your Veqsio profile)\n• `/veqsio unlink`: remove the link';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const baseUrl = () => (process.env.PUBLIC_URL || process.env.BASE_URL || '').replace(/\/+$/, '');

export async function handleSlackCommand(form: { team_id?: string; user_id?: string; text?: string }): Promise<SlackReply> {
  const team = form.team_id ?? '', slackUser = form.user_id ?? '';
  const text = (form.text ?? '').trim();
  if (!team || !slackUser) return reply('Unrecognised request.');
  const [cmd = '', ...rest] = text.split(/\s+/);
  const arg = rest.join(' ').trim();

  const [link] = await db.select().from(schema.slackUserLinks).where(and(eq(schema.slackUserLinks.slackTeamId, team), eq(schema.slackUserLinks.slackUserId, slackUser))).limit(1);

  if (cmd.toLowerCase() === 'link') {
    if (!arg) return reply('Add the code from your Veqsio profile: `/veqsio link ABCDEFGH23`');
    const userId = await consumeLinkCode(arg);
    if (!userId) return reply('That code is wrong or has expired. Make a new one in your Veqsio profile.');
    await db.delete(schema.slackUserLinks).where(eq(schema.slackUserLinks.userId, userId));
    await db.delete(schema.slackUserLinks).where(and(eq(schema.slackUserLinks.slackTeamId, team), eq(schema.slackUserLinks.slackUserId, slackUser)));
    await db.insert(schema.slackUserLinks).values({ userId, slackTeamId: team, slackUserId: slackUser });
    return reply('Linked. You can now create and look up issues from Slack.');
  }
  if (!cmd || cmd.toLowerCase() === 'help') return reply(HELP);
  if (!link) return reply('This Slack account is not linked to Veqsio yet. Create a code in your Veqsio profile, then run `/veqsio link <code>`.');

  const [user] = await db.select().from(schema.users).where(and(eq(schema.users.id, link.userId), eq(schema.users.active, true))).limit(1);
  if (!user) return reply('Your Veqsio account is not active.');

  if (cmd.toLowerCase() === 'unlink') {
    await db.delete(schema.slackUserLinks).where(eq(schema.slackUserLinks.id, link.id));
    return reply('Unlinked.');
  }

  if (cmd.toLowerCase() === 'create') {
    const [key = '', ...words] = rest;
    const summary = words.join(' ').trim();
    if (!/^[A-Za-z][A-Za-z0-9]*$/.test(key) || !summary) return reply('Use: `/veqsio create PROJ Summary of the issue`');
    const [project] = await db.select().from(schema.projects).where(eq(schema.projects.projectKey, key.toUpperCase())).limit(1);
    // the same answer for "no such project" and "may not see it", so project keys are not revealed
    if (!project || !(await checkProjectPermission(user as never, project.id, 'BROWSE_PROJECTS'))) return reply(`There is no project ${esc(key.toUpperCase())} you can use.`);
    const r = await createIssueAsUser(user, { projectId: project.id, summary, description: 'Created from Slack.' });
    if (!r.ok) return reply(r.reason);
    return reply(`Created <${baseUrl()}/issues/${r.key}|${r.key}>: ${esc(summary)}`);
  }

  if (/^[A-Za-z][A-Za-z0-9]*-\d+$/.test(cmd)) {
    const key = cmd.toUpperCase();
    const [row] = await db.select({ i: schema.issues, status: schema.statuses.name, priority: schema.priorities.name }).from(schema.issues)
      .leftJoin(schema.statuses, eq(schema.statuses.id, schema.issues.statusId)).leftJoin(schema.priorities, eq(schema.priorities.id, schema.issues.priorityId))
      .where(eq(schema.issues.issueKey, key)).limit(1);
    const none = reply(`There is no issue ${esc(key)} you can see.`);
    if (!row || !(await checkProjectPermission(user as never, row.i.projectId, 'BROWSE_PROJECTS')) || !(await canSeeIssue(user.id, row.i.id))) return none;
    let assignee = 'Unassigned';
    if (row.i.assigneeId) { const [a] = await db.select({ n: schema.users.displayName }).from(schema.users).where(eq(schema.users.id, row.i.assigneeId)).limit(1); if (a?.n) assignee = a.n; }
    return reply(`*<${baseUrl()}/issues/${row.i.issueKey}|${row.i.issueKey}>* ${esc(row.i.summary ?? '')}\nStatus: ${esc(row.status ?? '-')} · Priority: ${esc(row.priority ?? '-')} · Assignee: ${esc(assignee)}`);
  }
  return reply(HELP);
}
