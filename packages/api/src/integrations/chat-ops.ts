/**
 * What a linked person can do from a chat (Slack, Microsoft Teams): show, search, create, comment, assign, transition.
 * Nothing here reimplements a rule: creating uses createIssueAsUser; comment, assign, transition and search are the matching REST endpoint, called in-process with a
 * session that exists only for that one call, so permissions, issue security, workflow conditions, field rules, history,
 * notifications, automation, audit and webhooks are those of the same action in the web app.
 */
import { eq, sql } from 'drizzle-orm';
import * as schema from '@veqsio/db';
import { db } from '../db';
import { createSession, deleteSession } from '../auth/session';
import { disabledFeatures, projectDisabledFeatures } from '../features';
import { internalHeaders } from '../middleware/internal-request';
import { checkProjectPermission } from '../middleware/permissions';
import { isAllowed } from '../middleware/rate-limit';
import { canSeeIssue } from '../security/issue-security';
import { issueDeskAccess } from '../servicedesk/service';
import { createIssueAsUser } from '../issues/create-as-user';

const ratePerMinute = () => Number(process.env.CHAT_RATE_PER_MINUTE) || 30;
const ISSUE_KEY = /^[A-Za-z][A-Za-z0-9_]*-\d+$/;

export type ChatUser = typeof schema.users.$inferSelect;

/** How one chat platform writes text. */
export interface ChatFormat {
  esc(text: string): string;
  link(url: string, label: string): string;
  bold(text: string): string;
  /** how a command is typed there, e.g. "/veqsio " */
  prefix: string;
  newline: string;
}

export interface ChatContext {
  user: ChatUser;
  format: ChatFormat;
  /** the answer is visible only to the person (ephemeral or a 1:1 chat) */
  isPrivate: boolean;
  /** client address headers of the chat platform's request, so that address rules apply to the replayed calls too */
  forwarded: Record<string, string>;
  /** turns a platform mention into a Veqsio user id; undefined = not a mention, null = that person is not linked */
  resolveMention?: (token: string) => Promise<number | null | undefined>;
}

export const baseUrl = () => (process.env.PUBLIC_URL || process.env.BASE_URL || process.env.WEB_URL || '').replace(/\/+$/, '');

export const forwardedHeaders = (get: (name: string) => string | undefined): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const h of ['x-forwarded-for', 'x-real-ip']) { const v = get(h); if (v) out[h] = v; }
  return out;
};

/** The two-way actions beyond show/create are switched by "Chat apps" (and, like all of chat, by "Integrations"). */
export async function chatAppsOff(projectKey?: string): Promise<boolean> {
  const off = await disabledFeatures();
  if (off.has('integrations') || off.has('chat-apps')) return true;
  if (!projectKey) return false;
  const p = await projectDisabledFeatures(projectKey);
  return p.has('integrations') || p.has('chat-apps');
}
const integrationsOff = async (projectKey: string) => (await projectDisabledFeatures(projectKey)).has('integrations');

export async function underChatRateLimit(key: string, max = ratePerMinute()): Promise<boolean> {
  return (await isAllowed(`veqsio:ratelimit:chat:${key}`, { maxRequests: max, windowMs: 60_000 })).allowed;
}

/** One REST call as `userId`. */
export async function callAs(ctx: ChatContext, method: string, path: string, body?: unknown): Promise<{ ok: boolean; status: number; data: any; error: string }> {
  const { default: app } = await import('../app');
  const session = await createSession(ctx.user.id);
  try {
    const headers: Record<string, string> = { ...ctx.forwarded, ...internalHeaders(), cookie: `session=${session}` };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await app.fetch(new Request(`http://veqsio.internal${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
    let data: any = null;
    try { data = await res.json(); } catch { /* empty */ }
    const error = res.ok ? '' : (Array.isArray(data?.errorMessages) && data.errorMessages.join(' ')) || `Veqsio answered ${res.status}`;
    return { ok: res.ok, status: res.status, data, error };
  } finally {
    await deleteSession(session);
  }
}

export interface VisibleIssue {
  id: number; key: string; projectId: number; projectKey: string; summary: string;
  status: string | null; priority: string | null; assignee: string | null; restricted: boolean;
}

/** The issue as far as this person may see it; null for both "no such issue" and "not yours to see". */
export async function visibleIssue(user: ChatUser, key: string): Promise<VisibleIssue | null> {
  if (!ISSUE_KEY.test(key)) return null;
  const [row] = await db.select({ i: schema.issues, projectKey: schema.projects.projectKey, status: schema.statuses.name, priority: schema.priorities.name, assignee: schema.users.displayName })
    .from(schema.issues)
    .innerJoin(schema.projects, eq(schema.projects.id, schema.issues.projectId))
    .leftJoin(schema.statuses, eq(schema.statuses.id, schema.issues.statusId))
    .leftJoin(schema.priorities, eq(schema.priorities.id, schema.issues.priorityId))
    .leftJoin(schema.users, eq(schema.users.id, schema.issues.assigneeId))
    .where(eq(schema.issues.issueKey, key.toUpperCase())).limit(1);
  if (!row || !(await checkProjectPermission(user as never, row.i.projectId, 'BROWSE_PROJECTS')) || !(await canSeeIssue(user.id, row.i.id))) return null;
  return {
    id: row.i.id, key: row.i.issueKey!, projectId: row.i.projectId, projectKey: row.projectKey, summary: row.i.summary ?? '',
    status: row.status, priority: row.priority, assignee: row.assignee, restricted: row.i.securityLevelId != null,
  };
}

/** Like visibleIssue, for showing to other people too: the chat switches must be on and the issue not restricted. */
export async function shareableIssue(user: ChatUser, key: string): Promise<VisibleIssue | null> {
  const issue = await visibleIssue(user, key);
  if (!issue || issue.restricted || (await chatAppsOff(issue.projectKey))) return null;
  return issue;
}

/** Issue key of a link to this Veqsio (its own address only), else null. */
export function issueKeyOfUrl(raw: string): string | null {
  let u: URL, base: URL;
  try { u = new URL(raw); base = new URL(baseUrl()); } catch { return null; }
  if (u.host !== base.host) return null;
  const m = /\/issues\/([A-Za-z][A-Za-z0-9_]*-\d+)\/?$/.exec(u.pathname);
  const key = m?.[1] ?? u.searchParams.get('peek');
  return key && ISSUE_KEY.test(key) ? key.toUpperCase() : null;
}

export const issueUrl = (key: string) => `${baseUrl()}/issues/${key}`;

export function helpText(f: ChatFormat, extended: boolean): string {
  const lines: [string, string][] = [['create PROJ Summary of the issue', 'create an issue'], ['PROJ-123', 'show an issue']];
  if (extended) lines.push(
    ['search words or JQL', 'find issues'],
    ['comment PROJ-123 your text', 'add a comment'],
    ['assign PROJ-123 me | none | username | e-mail', 'assign an issue'],
    ['transition PROJ-123 In Progress', 'move an issue to another status'],
  );
  lines.push(['link CODE', 'link this chat account (get the code in your Veqsio profile)'], ['unlink', 'remove the link']);
  return ['Veqsio commands:', ...lines.map(([c, d]) => `• \`${f.prefix}${c}\`: ${d}`)].join(f.newline);
}

const statusLine = (f: ChatFormat, i: VisibleIssue) => `Status: ${f.esc(i.status ?? '-')} · Priority: ${f.esc(i.priority ?? '-')} · Assignee: ${f.esc(i.assignee ?? 'Unassigned')}`;

async function findAssignee(ctx: ChatContext, token: string): Promise<{ id: number | null } | { error: string }> {
  const word = token.trim();
  if (/^me$/i.test(word)) return { id: ctx.user.id };
  if (/^(none|nobody|unassigned)$/i.test(word)) return { id: null };
  const mentioned = await ctx.resolveMention?.(word);
  if (mentioned === null) return { error: 'That person has not linked their chat account to Veqsio yet. Use their username or e-mail.' };
  if (mentioned !== undefined) return { id: mentioned };
  const q = word.replace(/^@/, '').toLowerCase();
  // exact matches only: chat is not a user directory
  const found = await db.select({ id: schema.users.id, username: schema.users.username, email: schema.users.email }).from(schema.users)
    .where(sql`${schema.users.active} = true and (lower(${schema.users.username}) = ${q} or lower(${schema.users.email}) = ${q} or lower(${schema.users.displayName}) = ${q})`).limit(5);
  const hit = found.find((u) => u.username.toLowerCase() === q || u.email?.toLowerCase() === q) ?? (found.length === 1 ? found[0] : null);
  return hit ? { id: hit.id } : { error: `No single active user matches "${word}". Use their username or e-mail.` };
}

/** `text` is everything after the command name, without link/unlink (those depend on the platform). */
export async function runChatCommand(ctx: ChatContext, text: string): Promise<string> {
  const f = ctx.format;
  const [cmd = '', ...rest] = text.trim().split(/\s+/);
  const verb = cmd.toLowerCase();
  if (!(await underChatRateLimit(`user:${ctx.user.id}`))) return 'Too many commands. Try again in a minute.';
  const extended = !(await chatAppsOff());
  if (!verb || verb === 'help') return helpText(f, extended);
  const link = (key: string) => f.link(issueUrl(key), key);
  const noIssue = (key: string) => `There is no issue ${f.esc(key.toUpperCase())} you can see.`;
  const chatOff = 'Chat actions are switched off.';

  if (verb === 'create') {
    const [key = '', ...words] = rest;
    const summary = words.join(' ').replace(/\s+/g, ' ').trim().slice(0, 255);
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(key) || !summary) return `Use: \`${f.prefix}create PROJ Summary of the issue\``;
    const [project] = await db.select().from(schema.projects).where(eq(schema.projects.projectKey, key.toUpperCase())).limit(1);
    // the same answer for "no such project" and "may not see it", so project keys are not revealed
    if (!project || !(await checkProjectPermission(ctx.user as never, project.id, 'BROWSE_PROJECTS'))) return `There is no project ${f.esc(key.toUpperCase())} you can use.`;
    if (await integrationsOff(project.projectKey)) return 'Integrations are switched off for this project.';
    if (project.archivedAt) return 'This project is archived and read-only.';
    const r = await createIssueAsUser(ctx.user, { projectId: project.id, summary, description: 'Created from chat.' });
    if (!r.ok) return f.esc(r.reason);
    return `Created ${link(r.key)}: ${f.esc(summary)}`;
  }

  const show = ISSUE_KEY.test(cmd) ? cmd : verb === 'show' && rest[0] ? rest[0] : null;
  if (show) {
    const issue = await visibleIssue(ctx.user, show);
    if (!issue) return noIssue(show);
    if (await integrationsOff(issue.projectKey)) return 'Integrations are switched off for this project.';
    if (issue.restricted && !ctx.isPrivate) return `${f.esc(issue.key)} is restricted. Ask me in a private chat.`;
    return `${f.bold(link(issue.key))} ${f.esc(issue.summary)}${f.newline}${statusLine(f, issue)}`;
  }

  if (verb === 'search') {
    if (!extended) return chatOff;
    const q = rest.join(' ').trim();
    if (!q) return `Use: \`${f.prefix}search words or JQL\``;
    const isJql = /[=~<>]|\border\s+by\b|\b(in|is)\s+(\(|not\b|empty\b|null\b)/i.test(q);
    const jql = isJql ? q : `text ~ "${q.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}" ORDER BY updated DESC`;
    const r = await callAs(ctx, 'GET', `/rest/api/2/search?maxResults=25&jql=${encodeURIComponent(jql)}`);
    if (!r.ok) return f.esc(r.error);
    const lines: string[] = [];
    for (const hit of r.data.issues ?? []) {
      const issue = await visibleIssue(ctx.user, hit.key);
      if (!issue || (await chatAppsOff(issue.projectKey)) || (issue.restricted && !ctx.isPrivate)) continue;
      lines.push(`• ${link(issue.key)} ${f.esc(issue.summary)} (${f.esc(issue.status ?? '-')})`);
      if (lines.length === 5) break;
    }
    return lines.length ? lines.join(f.newline) : 'Nothing found.';
  }

  if (verb === 'comment' || verb === 'assign' || verb === 'transition' || verb === 'move') {
    if (!extended) return chatOff;
    const [key = '', ...words] = rest;
    // the comment keeps its own line breaks
    const value = verb === 'comment' ? text.trim().replace(/^\S+\s+\S+\s*/, '').trim() : words.join(' ').trim();
    if (!ISSUE_KEY.test(key) || !value) return helpText(f, true);
    const issue = await visibleIssue(ctx.user, key);
    if (!issue) return noIssue(key);
    if (await chatAppsOff(issue.projectKey)) return 'Chat actions are switched off for this project.';
    const path = `/rest/api/2/issue/${encodeURIComponent(issue.key)}`;

    if (verb === 'comment') {
      // A public reply on a service request is mailed to the customer: from chat it is always an internal note.
      const desk = await issueDeskAccess(ctx.user, issue.id);
      const internal = desk.isRequest && desk.staff;
      const r = await callAs(ctx, 'POST', `${path}/comment`, { body: value, ...(internal ? { internal: true } : {}) });
      if (!r.ok) return f.esc(r.error);
      return `${internal ? 'Internal note' : 'Comment'} added to ${link(issue.key)}.`;
    }

    if (verb === 'assign') {
      const who = await findAssignee(ctx, value);
      if ('error' in who) return f.esc(who.error);
      const r = await callAs(ctx, 'PUT', path, { fields: { assignee: who.id === null ? null : { id: who.id } } });
      if (!r.ok) return f.esc(r.error);
      const after = await visibleIssue(ctx.user, issue.key);
      return `${link(issue.key)} is now ${after?.assignee ? `assigned to ${f.esc(after.assignee)}` : 'unassigned'}.`;
    }

    const list = await callAs(ctx, 'GET', `${path}/transitions`);
    if (!list.ok) return f.esc(list.error);
    const all: Array<{ id: number | string; name: string; to: { name: string } }> = list.data.transitions ?? [];
    const want = value.toLowerCase();
    let match = all.filter((t) => t.name.toLowerCase() === want);
    if (!match.length) match = all.filter((t) => t.to?.name?.toLowerCase() === want);
    if (match.length !== 1) {
      const options = all.map((t) => `${t.name} (to ${t.to?.name})`).join(', ');
      return options ? `Choose one of: ${f.esc(options)}` : `There is no move available for ${link(issue.key)}.`;
    }
    const r = await callAs(ctx, 'POST', `${path}/transitions`, { transition: { id: match[0].id } });
    if (!r.ok) return `${f.esc(r.error)}${f.newline}Open ${link(issue.key)} to fill in what is missing.`;
    return `${link(issue.key)} moved to ${f.esc(match[0].to.name)}.`;
  }
  return helpText(f, extended);
}
