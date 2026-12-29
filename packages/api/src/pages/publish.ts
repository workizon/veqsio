/**
 * Publishing a page read-only on the public pages (`/p`). A page is public only while ALL of this holds, checked on every
 * request: public projects are enabled for the instance, the project is public and not a service desk, the page was
 * published (`pages.is_public`), and neither the page nor any page above it is archived or carries a restriction (view or
 * edit). Anything unclear (a chain that cannot be walked to its top) counts as not public.
 */
import { inArray, sql } from 'drizzle-orm';
import * as schema from '@veqsio/db';
import { eq } from 'drizzle-orm';
import { db } from '../db';
import { getInstanceSettings } from '../settings/instance';

export interface PublishedPage { id: number; parentId: number | null; title: string; body: string; position: number; updatedAt: string }

/** Why the project cannot publish pages; null when it can. */
export async function projectPublishBlock(projectId: number): Promise<'instance' | 'project' | 'servicedesk' | null> {
  if (!(await getInstanceSettings()).publicProjectsEnabled) return 'instance';
  const [p] = await db.select({ isPublic: schema.projects.isPublic }).from(schema.projects).where(eq(schema.projects.id, projectId)).limit(1);
  if (!p?.isPublic) return 'project';
  const [desk] = await db.select({ id: schema.serviceDesks.projectId }).from(schema.serviceDesks).where(eq(schema.serviceDesks.projectId, projectId)).limit(1);
  return desk ? 'servicedesk' : null;
}

/** True when the page, or a page above it, is archived or restricted (or the chain is too deep / broken to tell). */
export async function hasHiddenChain(pageId: number): Promise<boolean> {
  const rows = (await db.execute(sql`
    WITH RECURSIVE up AS (
      SELECT id, parent_id, archived_at, 1 AS depth FROM pages WHERE id = ${pageId}
      UNION
      SELECT p.id, p.parent_id, p.archived_at, up.depth + 1 FROM pages p JOIN up ON p.id = up.parent_id WHERE up.depth < 100
    )
    SELECT 1 FROM up
    WHERE up.archived_at IS NOT NULL
      OR (up.depth >= 100 AND up.parent_id IS NOT NULL)
      OR EXISTS (SELECT 1 FROM page_restrictions r WHERE r.page_id = up.id)
    LIMIT 1
  `)) as unknown as unknown[];
  return rows.length > 0;
}

/**
 * The published pages of a project that may be shown right now (optionally just one). Callers must have checked
 * `projectPublishBlock` first.
 */
export async function publishedPages(projectId: number, onlyId?: number, withBody = true): Promise<PublishedPage[]> {
  const only = onlyId === undefined ? sql`` : sql`AND id = ${onlyId}`;
  const rows = (await db.execute(sql`
    WITH RECURSIVE up AS (
      SELECT id AS root, id, parent_id, archived_at, 1 AS depth FROM pages WHERE project_id = ${projectId} AND is_public = TRUE ${only}
      UNION
      SELECT up.root, p.id, p.parent_id, p.archived_at, up.depth + 1 FROM pages p JOIN up ON p.id = up.parent_id WHERE up.depth < 100
    )
    SELECT p.id, p.parent_id, p.title, ${withBody ? sql`p.body` : sql`'' AS body`}, p.position, p.updated_at
    FROM pages p
    WHERE p.id IN (SELECT root FROM up)
      AND NOT EXISTS (
        SELECT 1 FROM up u WHERE u.root = p.id AND (
          u.archived_at IS NOT NULL
          OR (u.depth >= 100 AND u.parent_id IS NOT NULL)
          OR EXISTS (SELECT 1 FROM page_restrictions r WHERE r.page_id = u.id))
      )
    ORDER BY p.position, p.title, p.id
    LIMIT 2000
  `)) as unknown as Array<{ id: number; parent_id: number | null; title: string; body: string; position: number; updated_at: string }>;
  return rows.map((r) => ({ id: r.id, parentId: r.parent_id, title: r.title, body: r.body, position: r.position, updatedAt: new Date(r.updated_at).toISOString() }));
}

/**
 * Withdraws publication from a page and the pages below it that are now restricted or archived. The read side checks this
 * anyway; clearing the flag makes sure that lifting the restriction later does not silently publish them again.
 * Called after changing restrictions, archiving and moving.
 */
export async function unpublishHidden(pageId: number): Promise<void> {
  await db.execute(sql`
    WITH RECURSIVE down AS (
      SELECT id, 1 AS depth FROM pages WHERE id = ${pageId}
      UNION
      SELECT p.id, down.depth + 1 FROM pages p JOIN down ON p.parent_id = down.id WHERE down.depth < 100
    ), up AS (
      SELECT p.id AS root, p.id, p.parent_id, p.archived_at, 1 AS depth FROM pages p WHERE p.id IN (SELECT id FROM down) AND p.is_public = TRUE
      UNION
      SELECT up.root, p.id, p.parent_id, p.archived_at, up.depth + 1 FROM pages p JOIN up ON p.id = up.parent_id WHERE up.depth < 100
    )
    UPDATE pages SET is_public = FALSE WHERE id IN (
      SELECT up.root FROM up WHERE up.archived_at IS NOT NULL OR EXISTS (SELECT 1 FROM page_restrictions r WHERE r.page_id = up.id)
    )
  `);
}

const imagePrefix = (pageId: number) => `/rest/api/2/pages/${pageId}/images/`;

/** The page text as anonymous visitors get it: its own pictures point at the public picture route. */
export function publicBody(pageId: number, body: string): string {
  return body.split(imagePrefix(pageId)).join(`/rest/public/pages/${pageId}/images/`);
}

/** Only pictures that the published text itself shows are served (the page's folder also holds pictures of comments). */
export function bodyShowsImage(pageId: number, body: string, name: string): boolean {
  return body.includes(`${imagePrefix(pageId)}${name}`);
}

/**
 * Mentions on a public page: `@login` (and the wiki form `[~login]`) of a real account is shown as the person's name,
 * because the public API never gives out login names. Code blocks and unknown names stay as written.
 */
export async function publicMentions(body: string): Promise<string> {
  const MENTION = /(^|[^\w@.])@([A-Za-z0-9][A-Za-z0-9._-]{0,63})|\[~([^\]\n]{1,64})\]/gm;
  if (!MENTION.test(body)) return body;
  const logins = [...new Set([...body.matchAll(MENTION)].map((m) => (m[3] ?? m[2].replace(/\.+$/, '')).toLowerCase()))].slice(0, 500);
  MENTION.lastIndex = 0;
  if (!logins.length) return body;
  const users = await db.select({ username: schema.users.username, name: schema.users.displayName }).from(schema.users)
    .where(inArray(sql`lower(${schema.users.username})`, logins));
  const names = new Map(users.map((u) => [u.username.toLowerCase(), u.name.replace(/[\\`*_\[\]<>|~#]/g, '\\$&')]));
  const replace = (text: string) => text.replace(MENTION, (all, before: string | undefined, at: string | undefined, wiki: string | undefined) => {
    if (wiki !== undefined) return names.get(wiki.toLowerCase()) ?? all;
    const login = at!.replace(/\.+$/, '');
    const name = names.get(login.toLowerCase());
    return name === undefined ? all : `${before}${name}${at!.slice(login.length)}`;
  });
  return body.split(/(```[\s\S]*?```|`[^`\n]*`)/).map((part, i) => (i % 2 ? part : replace(part))).join('');
}
