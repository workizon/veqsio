import { randomBytes } from 'node:crypto'
import { Hono } from 'hono'
import { and, asc, eq } from 'drizzle-orm'
import * as schema from '@veqsio/db'
import { db } from '../db'
import { requireAuth, type AppContext } from '../auth/middleware'
import { checkProjectPermission, issueRefOf } from '../middleware/permissions'
import { canSeeIssue } from '../security/issue-security'
import { checkAttachmentPolicy } from '../settings/instance'
import { invalidateStorageUsage } from '../cloud/limits'
import { uploadFile, getSignedDownloadUrl, validateFileSize, generateThumbnail } from '../storage/service'
import { storageConfig } from '../storage/config'
import { featureOffFor } from '../checklists/gate'
import { hiddenDiagramIds } from '../diagrams/service'

/**
 * draw.io diagrams in issue descriptions and comments. A diagram is a PNG carrying its own source, stored as an ordinary
 * attachment of the issue (same storage, quota, permissions and security level) and marked in issue_diagrams so that
 * its visibility can follow internal notes.
 */
const app = new Hono<AppContext>()
const MAX_BYTES = 10 * 1024 * 1024
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const err = (c: any, status: number, message: string) => c.json({ errorMessages: [message] }, status)
const notFound = (c: any) => err(c, 404, 'Issue does not exist or you do not have permission to see it.')

async function load(c: any) {
  const user = c.get('user') as typeof schema.users.$inferSelect
  const ref = await issueRefOf(c.req.param('key'))
  if (!ref || !(await checkProjectPermission(user, ref.projectId, 'BROWSE_PROJECTS')) || !(await canSeeIssue(user.id, ref.id))) return notFound(c)
  if (await featureOffFor('diagrams', ref.projectId)) return err(c, 404, 'Diagrams are switched off')
  return { user, issueId: ref.id, projectId: ref.projectId }
}

const rowsOf = (issueId: number) => db.select({ id: schema.attachments.id, filename: schema.attachments.filename, storageKey: schema.attachments.storageKey })
  .from(schema.issueDiagrams).innerJoin(schema.attachments, eq(schema.attachments.id, schema.issueDiagrams.attachmentId))
  .where(eq(schema.attachments.issueId, issueId)).orderBy(asc(schema.attachments.id))

app.get('/rest/api/2/issue/:key/diagram', requireAuth, async (c) => {
  const x = await load(c)
  if (x instanceof Response) return x
  const hidden = await hiddenDiagramIds(x.user, x.issueId)
  const rows = (await rowsOf(x.issueId)).filter((r) => !hidden.has(r.id))
  return c.json({ diagrams: rows.map((r) => ({ id: r.id, filename: r.filename, url: `/rest/api/2/attachment/${r.id}` })) })
})

app.post('/rest/api/2/issue/:key/diagram', requireAuth, async (c) => {
  const x = await load(c)
  if (x instanceof Response) return x
  if (!(await checkProjectPermission(x.user, x.projectId, 'CREATE_ATTACHMENTS'))) return err(c, 403, 'Forbidden')
  if (Number(c.req.header('content-length')) > MAX_BYTES + 64 * 1024) return err(c, 413, 'File too large')
  const form = await c.req.formData().catch(() => null)
  const file = form?.get('file')
  if (!(file instanceof File) || file.size <= 0) return err(c, 400, 'A diagram file is required')
  if (file.size > MAX_BYTES || !validateFileSize(file.size)) return err(c, 413, 'File too large')
  const bytes = Buffer.from(await file.arrayBuffer())
  if (!PNG.every((b, i) => bytes[i] === b) || !bytes.includes('mxfile')) return err(c, 400, 'This is not a draw.io diagram')
  const name = `diagram-${Date.now()}-${randomBytes(4).toString('hex')}.png`
  const refused = await checkAttachmentPolicy(bytes.length, name, x.projectId)
  if (refused) return err(c, 400, refused)
  const [row] = await db.select({ project: schema.projects.projectKey, key: schema.issues.issueKey }).from(schema.issues)
    .innerJoin(schema.projects, eq(schema.projects.id, schema.issues.projectId)).where(eq(schema.issues.id, x.issueId)).limit(1)
  const stored = await uploadFile(row.project, row.key, bytes, name, 'image/png')
  const attachment = await db.transaction(async (tx) => {
    const [a] = await tx.insert(schema.attachments).values({
      issueId: x.issueId, filename: name, filesize: bytes.length, mimetype: 'image/png', storageKey: stored.storageKey, authorId: x.user.id,
    }).returning()
    await tx.insert(schema.issueDiagrams).values({ attachmentId: a.id })
    return a
  })
  invalidateStorageUsage()
  if (stored.thumbnailKey) await generateThumbnail(stored.storageKey).catch(() => {})
  return c.json({ id: attachment.id, filename: name, url: `/rest/api/2/attachment/${attachment.id}` }, 201)
})

/** The picture itself, for the editor: served by the API so that it works without CORS on the file storage. */
app.get('/rest/api/2/issue/:key/diagram/:id', requireAuth, async (c) => {
  const x = await load(c)
  if (x instanceof Response) return x
  const id = Number(c.req.param('id'))
  const hit = (await rowsOf(x.issueId)).find((r) => r.id === id)
  if (!hit || (await hiddenDiagramIds(x.user, x.issueId)).has(id)) return err(c, 404, 'Diagram not found')
  let data: BodyInit
  if (storageConfig.type === 'mock') {
    const f = Bun.file(`${process.env.MOCK_STORAGE_DIR || '/tmp/veqsio-attachments'}/${hit.storageKey}`)
    if (!(await f.exists())) return err(c, 404, 'Diagram not found')
    data = f
  } else {
    const r = await fetch(await getSignedDownloadUrl(hit.storageKey, 60))
    if (!r.ok || !r.body) return err(c, 404, 'Diagram not found')
    data = r.body
  }
  return new Response(data, { headers: { 'Content-Type': 'image/png', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' } })
})

export default app
