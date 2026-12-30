/**
 * One request guard for the issue security rule: every URL that names an issue (directly by key or id, or through an
 * attachment, worklog, issue link or service request) answers 404 when the caller is logged in and the issue's security
 * level hides it from them. Mounted once in app.ts, before the routes, so no route can forget it.
 * (Lists and aggregates do not go through here: they add `issueVisibleSql` to their own query.)
 */
import type { MiddlewareHandler } from 'hono';
import { sql } from 'drizzle-orm';
import { db } from '../db';
import type { AppContext } from '../auth/middleware';
import { issueVisibleSql } from './issue-security';
import { issueIdOf, normalizeIssueKey } from './issue-ref';

const NOT_FOUND = { errorMessages: ['Issue does not exist or you do not have permission to see it.'] };
/** /issue/<segment> values that are not issue references. */
const RESERVED = new Set(['createmeta', 'bulk', 'import', 'similar', 'ai', 'search']);

type Target = { kind: 'issue'; ref: string } | { kind: 'attachment' | 'worklog' | 'link' | 'approval'; id: number };

export function targetsOfPath(path: string): Target[] {
  const out: Target[] = [];
  for (const m of path.matchAll(/\/(?:issues?|request)\/([^/]+)/g)) {
    let ref = m[1];
    try { ref = decodeURIComponent(ref); } catch { /* keep raw */ }
    if (!RESERVED.has(ref)) out.push({ kind: 'issue', ref });
  }
  const kinds = [['attachment', 'attachment'], ['worklog', 'worklog'], ['approval', 'approval'], ['issueLink', 'link']] as const;
  for (const [segment, kind] of kinds) {
    const raw = new RegExp(`/${segment}/(\\d+)`).exec(path)?.[1];
    const id = raw === undefined ? null : issueIdOf(raw);
    if (id !== null) out.push({ kind, id });
  }
  return out;
}

async function hidden(userId: number, t: Target): Promise<boolean> {
  const vis = issueVisibleSql(userId, 'i');
  let rows: Array<{ ok: boolean }>;
  if (t.kind === 'issue') {
    // Handlers take a key in any letter case and an id with leading zeros, so match every reading of the segment.
    // Only an existing issue can be hidden; unknown references fall through to the route's own 404.
    const ref = t.ref.trim();
    const id = issueIdOf(ref);
    const byKey = sql`i.issue_key IN (${ref}, ${normalizeIssueKey(ref)})`;
    rows = (await db.execute(sql`SELECT (${vis}) AS ok FROM issues i WHERE ${id !== null ? sql`i.id = ${id} OR ${byKey}` : byKey}`)) as any;
  } else if (t.kind === 'attachment') {
    rows = (await db.execute(sql`SELECT (${vis}) AS ok FROM attachments a JOIN issues i ON i.id = a.issue_id WHERE a.id = ${t.id} LIMIT 1`)) as any;
  } else if (t.kind === 'approval') {
    rows = (await db.execute(sql`SELECT (${vis}) AS ok FROM approvals a JOIN issues i ON i.id = a.issue_id WHERE a.id = ${t.id} LIMIT 1`)) as any;
  } else if (t.kind === 'worklog') {
    rows = (await db.execute(sql`SELECT (${vis}) AS ok FROM worklogs w JOIN issues i ON i.id = w.issue_id WHERE w.id = ${t.id} LIMIT 1`)) as any;
  } else {
    // A link is hidden when either end is hidden.
    rows = (await db.execute(sql`SELECT (${vis}) AS ok FROM issue_links l JOIN issues i ON i.id IN (l.issue_id, l.linked_issue_id) WHERE l.id = ${t.id}`)) as any;
  }
  return rows.some((r) => r.ok === false);
}

export function issueSecurityGuard(): MiddlewareHandler<AppContext> {
  return async (c, next) => {
    const user = c.get('user');
    if (!user) return next();
    const targets = targetsOfPath(c.req.path);
    for (const t of targets) {
      if (await hidden(user.id, t)) return c.json(NOT_FOUND, 404);
    }
    return next();
  };
}
