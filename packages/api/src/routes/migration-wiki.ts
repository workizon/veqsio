import { Hono } from 'hono'
import { z } from 'zod'
import { eq } from 'drizzle-orm'
import * as schema from '@veqsio/db'
import { db } from '../db'
import { sessionMiddleware, requireAuth } from '../auth/middleware'
import type { AppContext } from '../auth/middleware'
import { requireGlobalPermission } from '../rbac/middleware'
import { readConfluenceExport } from '../migration/wiki/confluence'
import { readXWikiExport } from '../migration/wiki/xwiki'
import { readMarkdownExport } from '../migration/wiki/markdown'
import { readMediaWikiExport } from '../migration/wiki/mediawiki'
import { readDokuWikiExport } from '../migration/wiki/dokuwiki'
import { importWiki } from '../migration/wiki/import'
import { ZipError } from '../migration/wiki/zip'
import type { WikiExport } from '../migration/wiki/model'

/**
 * Import of a wiki export (Confluence space XML export, XWiki XAR, a ZIP of Markdown files, MediaWiki XML, DokuWiki pages) into Pages. Administrators only. `dryRun=true` converts everything and
 * returns the report without writing anything. The whole file is read in one request (up to 512 MB).
 */
const app = new Hono<AppContext>()
const MAX_BYTES = 512 * 1024 * 1024
app.use('/rest/api/2/migration/wiki/*', sessionMiddleware)

const form = z.object({ source: z.enum(['confluence', 'xwiki', 'markdown', 'mediawiki', 'dokuwiki']), projectKey: z.string().max(50).optional(), parentId: z.coerce.number().int().positive().optional(), dryRun: z.enum(['true', 'false']).optional() })

app.post('/rest/api/2/migration/wiki/import', requireAuth, requireGlobalPermission('SYSTEM_ADMIN'), async (c) => {
  const user = c.get('user')!
  const fd = await c.req.formData().catch(() => null)
  const file = fd?.get('file')
  if (!(file instanceof File)) return c.json({ errorMessages: ['No file provided'] }, 400)
  if (file.size > MAX_BYTES) return c.json({ errorMessages: ['The export is too large (512 MB at most)'] }, 400)
  const parsed = form.safeParse(Object.fromEntries([...(fd as FormData).entries()].filter(([, v]) => typeof v === 'string')))
  if (!parsed.success) return c.json({ errorMessages: ['Invalid import settings'] }, 400)
  const o = parsed.data
  let projectId: number | null = null
  if (o.projectKey) {
    const [p] = await db.select({ id: schema.projects.id }).from(schema.projects).where(eq(schema.projects.projectKey, o.projectKey)).limit(1)
    if (!p) return c.json({ errorMessages: ['Project not found'] }, 404)
    projectId = p.id
  }
  if (o.parentId) {
    const [par] = await db.select({ projectId: schema.pages.projectId }).from(schema.pages).where(eq(schema.pages.id, o.parentId)).limit(1)
    if (!par) return c.json({ errorMessages: ['Parent page not found'] }, 400)
    if (par.projectId !== projectId) return c.json({ errorMessages: ['The parent must be in the same project (or the workspace)'] }, 400)
  }
  let exp: WikiExport
  try {
    const bytes = Buffer.from(await file.arrayBuffer())
    exp = o.source === 'confluence' ? readConfluenceExport(bytes)
      : o.source === 'xwiki' ? readXWikiExport(bytes)
      : o.source === 'markdown' ? readMarkdownExport(bytes)
      : o.source === 'mediawiki' ? readMediaWikiExport(bytes)
      : readDokuWikiExport(bytes)
  } catch (e) {
    if (e instanceof ZipError) return c.json({ errorMessages: [e.message] }, 400)
    return c.json({ errorMessages: ['The export could not be read'] }, 400)
  }
  // Confluence exports have stable ids: the preview says what a repeated import would change
  if (o.dryRun === 'true' && exp.refSpace) return c.json({ dryRun: true, ...(await importWiki(exp, { userId: user.id, projectId, parentId: o.parentId ?? null, dryRun: true })) })
  if (o.dryRun === 'true') {
    return c.json({
      dryRun: true, source: exp.source, pages: exp.pages.length,
      pictures: exp.pages.reduce((n, p) => n + p.pictures.length, 0),
      skippedFiles: exp.pages.flatMap((p) => p.skippedFiles.map((f) => ({ page: p.title, file: f }))),
      warnings: exp.pages.flatMap((p) => p.warnings.map((m) => ({ page: p.title, message: m }))),
      notes: exp.notes ?? [],
      titles: exp.pages.slice(0, 50).map((p) => p.title),
    })
  }
  const report = await importWiki(exp, { userId: user.id, projectId, parentId: o.parentId ?? null })
  return c.json({ dryRun: false, ...report }, 201)
})

export default app
