/**
 * Import of a Confluence space into Pages: an uploaded XML export (sent in chunks, so that large spaces pass every proxy)
 * or a live Confluence Cloud site. Runs as a background job recorded in `migration_sessions`; SYSTEM_ADMIN only.
 * The API token is used while the request or job runs and is never stored, logged or echoed.
 *
 *   POST /confluence/upload {filename,size}             start an upload
 *   POST /confluence/upload/:upload (multipart)         one chunk: `offset`, `chunk`
 *   POST /confluence/spaces {site,email,token}          the spaces the token can see
 *   POST /confluence/run {uploadId|live, projectKey?, parentId?, dryRun}   -> 202 {sessionId}
 *   GET  /confluence/sessions/:sessionId                progress and report
 *   POST /confluence/sessions/:sessionId/cancel
 */
import { Hono } from 'hono'
import { z } from 'zod'
import { and, eq, gt, sql } from 'drizzle-orm'
import { mkdir, readdir, readFile, rm, stat } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import * as schema from '@veqsio/db'
import { db } from '../db'
import { sessionMiddleware, requireAuth, type AppContext } from '../auth/middleware'
import { requireGlobalPermission } from '../rbac/middleware'
import { CHUNK_MAX_BYTES, ChunkUploads, UploadError } from '../migration/chunk-upload'
import { cancelMigration, clearCancellation, isCancelled } from '../migration/service'
import { redact } from '../migration/tools'
import { readConfluenceExport } from '../migration/wiki/confluence'
import { ConfluenceClient, ConfluenceError } from '../migration/wiki/confluence-live'
import { importWiki, type WikiImportReport } from '../migration/wiki/import'
import { ZipError } from '../migration/wiki/zip'

const BASE = '/rest/api/2/migration/confluence'
const MAX_FILE_BYTES = 512 * 1024 * 1024
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
// On cloud nodes MIGRATION_UPLOAD_DIR sits on the data volume (which grows with use and leaves `migrations/` out of backups),
// so a large export never lands on the server's own disk.
const DIR = process.env.CONFLUENCE_UPLOAD_DIR
  || (process.env.MIGRATION_UPLOAD_DIR ? join(process.env.MIGRATION_UPLOAD_DIR, 'confluence') : join(tmpdir(), 'veqsio-confluence'))
const uploads = new ChunkUploads(DIR, MAX_FILE_BYTES)

const app = new Hono<AppContext>()
app.use(`${BASE}/*`, sessionMiddleware)
const guards = [requireAuth, requireGlobalPermission('SYSTEM_ADMIN')] as const

const credentials = { site: z.string().min(3).max(300), email: z.string().email().max(255), token: z.string().min(6).max(1000) }
const runSchema = z.object({
  uploadId: z.string().regex(UUID).optional(),
  live: z.object({ ...credentials, spaceKey: z.string().min(1).max(255) }).strict().optional(),
  projectKey: z.string().max(50).optional(),
  parentId: z.number().int().positive().max(2147483647).optional(),
  dryRun: z.boolean().default(true),
}).strict().refine((v) => !!v.uploadId !== !!v.live, 'Give either an uploaded file or a live site')

const fileOf = (uploadId: string, userId: number) => join(DIR, `${uploadId}.u${userId}.zip`)

/** Finished uploads that were only previewed must not fill the disk. */
async function dropOldFiles() {
  for (const f of await readdir(DIR).catch(() => [] as string[])) {
    if (!f.endsWith('.zip')) continue
    const s = await stat(join(DIR, f)).catch(() => null)
    if (s && Date.now() - s.mtimeMs > 24 * 3600_000) await rm(join(DIR, f), { force: true })
  }
}

app.post(`${BASE}/upload`, ...guards, async (c) => {
  const b = await c.req.json().catch(() => ({}))
  await mkdir(DIR, { recursive: true })
  await dropOldFiles()
  try { return c.json(await uploads.init(String(c.get('user')!.id), String(b.filename || 'space.zip'), Number(b.size))) }
  catch (e) { if (e instanceof UploadError) return c.json({ errorMessages: [e.message] }, e.status as 400); throw e }
})

app.post(`${BASE}/upload/:upload`, ...guards, async (c) => {
  if (Number(c.req.header('content-length') || 0) > CHUNK_MAX_BYTES + 64 * 1024) return c.json({ errorMessages: ['The chunk is too large'] }, 413)
  const form = await c.req.formData().catch(() => null)
  const chunk = form?.get('chunk')
  if (!(chunk instanceof File)) return c.json({ errorMessages: ['No chunk provided'] }, 400)
  try {
    return c.json(await uploads.append(c.req.param('upload'), String(c.get('user')!.id), Number(form!.get('offset')), new Uint8Array(await chunk.arrayBuffer())))
  } catch (e) {
    if (e instanceof UploadError) return c.json({ errorMessages: [e.message], received: e.received }, e.status as 400)
    throw e
  }
})

app.post(`${BASE}/spaces`, ...guards, async (c) => {
  const parsed = z.object(credentials).strict().safeParse(await c.req.json().catch(() => null))
  if (!parsed.success) return c.json({ errorMessages: ['Give the site address, your e-mail address and an API token'] }, 400)
  try { return c.json({ spaces: await new ConfluenceClient(parsed.data).spaces() }) }
  catch (e) { return c.json({ errorMessages: [redact(e instanceof Error ? e.message : 'Unknown error', [parsed.data.token])] }, 400) }
})

app.post(`${BASE}/run`, ...guards, async (c) => {
  const user = c.get('user')!
  const parsed = runSchema.safeParse(await c.req.json().catch(() => null))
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
    if (!par || par.projectId !== projectId) return c.json({ errorMessages: ['The parent must be a page in the same project (or the workspace)'] }, 400)
  }

  let client: ConfluenceClient | null = null
  let path = ''
  if (o.live) {
    try { client = new ConfluenceClient(o.live) } catch (e) { return c.json({ errorMessages: [(e as Error).message] }, 400) }
  } else {
    path = fileOf(o.uploadId!, user.id)
    if (!(await stat(path).catch(() => null))) {
      try { await uploads.complete(o.uploadId!, String(user.id), `${o.uploadId}.u${user.id}.zip`) }
      catch (e) { if (e instanceof UploadError) return c.json({ errorMessages: [e.message] }, e.status as 400); throw e }
    }
  }

  // two imports at once would both miss what the other is creating
  if (!o.dryRun) {
    const [busy] = await db.select({ id: schema.migrationSessions.id }).from(schema.migrationSessions)
      .where(and(eq(schema.migrationSessions.status, 'running'), gt(schema.migrationSessions.startedAt, new Date(Date.now() - 6 * 3600_000)),
        sql`${schema.migrationSessions.options}->>'confluenceImport' = 'true'`, sql`${schema.migrationSessions.options}->>'dryRun' = 'false'`)).limit(1)
    if (busy) return c.json({ errorMessages: ['A Confluence import is already running'], sessionId: busy.id }, 409)
  }

  const stored = { confluenceImport: true, dryRun: o.dryRun, projectKey: o.projectKey ?? null, spaceKey: o.live?.spaceKey ?? null }
  const [session] = await db.insert(schema.migrationSessions).values({ status: 'running', backupPath: o.live ? 'confluence:live' : 'confluence:file', options: stored, createdBy: user.id }).returning()
  const progress = async (done: number, total: number) => {
    await db.update(schema.migrationSessions).set({ processedEntities: done, totalEntities: total }).where(eq(schema.migrationSessions.id, session.id))
  }
  const target = { userId: user.id, projectId, parentId: o.parentId ?? null }
  const token = o.live?.token
  const spaceKey = o.live?.spaceKey

  void (async () => {
    try {
      const exp = client ? await client.readSpace(spaceKey!, progress) : readConfluenceExport(await readFile(path))
      const report = await importWiki(exp, { ...target, dryRun: o.dryRun, onProgress: o.dryRun ? undefined : progress, isCancelled: () => isCancelled(session.id) })
      await db.update(schema.migrationSessions).set({
        status: report.cancelled ? 'cancelled' : 'completed', completedAt: new Date(), totalEntities: exp.pages.length, processedEntities: report.pages,
        options: { ...stored, report: capped(report) },
      }).where(eq(schema.migrationSessions.id, session.id))
      if (path && !o.dryRun && !report.cancelled) await rm(path, { force: true })
    } catch (e) {
      const known = e instanceof ConfluenceError || e instanceof ZipError
      if (!known) console.error('[confluence import]', redact(String((e as Error)?.stack ?? e), token ? [token] : []))
      await db.update(schema.migrationSessions).set({ status: 'failed', completedAt: new Date(), errors: [known ? redact((e as Error).message, token ? [token] : []) : 'The import failed'] })
        .where(eq(schema.migrationSessions.id, session.id))
    } finally {
      await clearCancellation(session.id).catch(() => {})
    }
  })().catch((e) => console.error('[confluence import] could not record the result:', (e as Error).message))

  return c.json({ sessionId: session.id }, 202)
})

const capped = (r: WikiImportReport) => ({ ...r, warnings: r.warnings.slice(0, 1000), skippedFiles: r.skippedFiles.slice(0, 1000), warningCount: r.warnings.length })

async function sessionOf(id: number) {
  const [row] = Number.isInteger(id) ? await db.select().from(schema.migrationSessions).where(eq(schema.migrationSessions.id, id)).limit(1) : []
  return row && (row.options as any)?.confluenceImport === true ? row : null
}

app.get(`${BASE}/sessions/:sessionId`, ...guards, async (c) => {
  const row = await sessionOf(Number(c.req.param('sessionId')))
  if (!row) return c.json({ errorMessages: ['Session not found'] }, 404)
  const options = row.options as any
  return c.json({ id: row.id, status: row.status, dryRun: options.dryRun, processed: row.processedEntities, total: row.totalEntities, errors: row.errors, report: options.report ?? null })
})

app.post(`${BASE}/sessions/:sessionId/cancel`, ...guards, async (c) => {
  const row = await sessionOf(Number(c.req.param('sessionId')))
  if (!row) return c.json({ errorMessages: ['Session not found'] }, 404)
  if (row.status !== 'running') return c.json({ errorMessages: ['The import is not running'] }, 409)
  await cancelMigration(row.id)
  return c.json({ ok: true })
})

export default app
