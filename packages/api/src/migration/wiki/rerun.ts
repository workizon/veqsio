/**
 * What makes a wiki import repeatable: every imported page, picture and file is remembered in `migration_external_refs`
 * (external id = target space, source space and the id in the source). Also the two things that depend on it: attaching
 * files to pages and hiding pages that were restricted in the source.
 */
import { and, count, eq, inArray } from 'drizzle-orm'
import * as schema from '@veqsio/db'
import { db } from '../../db'
import { deleteFile, uploadFile, validateFileSize } from '../../storage/service'
import { storageConfig } from '../../storage/config'
import { checkAttachmentPolicy, getInstanceSettings } from '../../settings/instance'
import { invalidateStorageUsage } from '../../cloud/limits'
import { checkPageFile, MAX_PAGE_ATTACHMENTS, pageFileScope } from '../../pages/attachments'
import type { WikiFile } from './model'

type Executor = Pick<typeof db, 'select' | 'insert' | 'update' | 'delete'>
type RefType = 'wiki_page' | 'wiki_image' | 'wiki_file'
const refId = (id: string) => id.slice(0, 255)

/** `externalKey` of a page: the version the import left behind, and whether it restricted the page. */
export const adopt = (version: number, restricted: boolean) => `${version}:${restricted ? 'r' : 'o'}`

export async function saveRef(tx: Executor, source: string, entityType: RefType, externalId: string, localId: number, externalKey: string): Promise<void> {
  await tx.insert(schema.migrationExternalRefs).values({ source, entityType, externalId: refId(externalId), localId, externalKey })
    .onConflictDoUpdate({ target: [schema.migrationExternalRefs.source, schema.migrationExternalRefs.entityType, schema.migrationExternalRefs.externalId], set: { localId, externalKey, updatedAt: new Date() } })
}

async function oneRef(source: string, entityType: RefType, externalId: string) {
  const [r] = await db.select().from(schema.migrationExternalRefs)
    .where(and(eq(schema.migrationExternalRefs.source, source), eq(schema.migrationExternalRefs.entityType, entityType), eq(schema.migrationExternalRefs.externalId, refId(externalId)))).limit(1)
  return r
}

export interface ExistingPage { id: number; importedVersion: number; restricted: boolean; edited: boolean; archived: boolean }

/** Pages of an earlier import that still exist in the same space, by their id in the source. */
export async function findRefs(source: string, ns: string, keys: string[], projectId: number | null): Promise<Map<string, ExistingPage>> {
  const out = new Map<string, ExistingPage>()
  for (let i = 0; i < keys.length; i += 500) {
    const byExternal = new Map(keys.slice(i, i + 500).map((k) => [refId(`${ns}:${k}`), k]))
    const rows = await db.select({ externalId: schema.migrationExternalRefs.externalId, externalKey: schema.migrationExternalRefs.externalKey, id: schema.pages.id, version: schema.pages.version, projectId: schema.pages.projectId, archivedAt: schema.pages.archivedAt })
      .from(schema.migrationExternalRefs)
      .innerJoin(schema.pages, eq(schema.pages.id, schema.migrationExternalRefs.localId))
      .where(and(eq(schema.migrationExternalRefs.source, source), eq(schema.migrationExternalRefs.entityType, 'wiki_page'), inArray(schema.migrationExternalRefs.externalId, [...byExternal.keys()])))
    for (const r of rows) {
      if (r.projectId !== projectId) continue
      const [v, flag] = (r.externalKey ?? '').split(':')
      out.set(byExternal.get(r.externalId)!, { id: r.id, importedVersion: Number(v), restricted: flag === 'r', edited: r.version !== Number(v), archived: !!r.archivedAt })
    }
  }
  return out
}

/** A view list with only the importer on it: the author and administrators see the page, nobody else. */
export async function restrictToImporter(tx: Executor, pageId: number, userId: number): Promise<void> {
  const [has] = await tx.select({ id: schema.pageRestrictions.id }).from(schema.pageRestrictions)
    .where(and(eq(schema.pageRestrictions.pageId, pageId), eq(schema.pageRestrictions.kind, 'view'))).limit(1)
  if (!has) await tx.insert(schema.pageRestrictions).values({ pageId, kind: 'view', subjectType: 'user', subjectId: userId, createdBy: userId })
}

/** The name of a picture that an earlier import already stored on this page. */
export async function imageRef(source: string, externalId: string, pageId: number): Promise<string | null> {
  const r = await oneRef(source, 'wiki_image', externalId)
  return r && r.localId === pageId ? r.externalKey : null
}

/** Stores the files of a page as attachments; a file that is already there in the same version is not copied again. */
export async function addAttachments(o: { source: string; ns: string | null; pageId: number; projectId: number | null; userId: number; files: WikiFile[] }) {
  const out = { added: 0, urls: new Map<string, string>(), warnings: [] as string[] }
  const max = Math.min(((await getInstanceSettings()).attachmentMaxMb as number) * 1024 * 1024, storageConfig.maxFileSize)
  const url = (id: number) => `/rest/api/2/pages/${o.pageId}/attachments/${id}`
  for (const f of o.files) {
    const externalId = o.ns ? `${o.ns}:${o.pageId}:${f.key}` : null
    const ref = externalId ? await oneRef(o.source, 'wiki_file', externalId) : undefined
    const [old] = ref ? await db.select().from(schema.pageAttachments).where(and(eq(schema.pageAttachments.id, ref.localId), eq(schema.pageAttachments.pageId, o.pageId))).limit(1) : []
    if (old && ref!.externalKey === String(f.version)) { out.urls.set(f.name, url(old.id)); continue }
    const skip = (why: string) => { out.warnings.push(`The file "${f.name}" was not attached: ${why}`); if (old) out.urls.set(f.name, url(old.id)) }
    if (f.size > max || !validateFileSize(f.size)) { skip(`larger than ${Math.floor(max / 1048576)} MB`); continue }
    let bytes: Buffer
    try { bytes = await f.load() } catch (e) { skip(e instanceof Error ? e.message.slice(0, 200) : 'it could not be read'); continue }
    if (!bytes.length || bytes.length > max) { skip('it is empty or too large'); continue }
    const check = checkPageFile(f.name, bytes.subarray(0, 16))
    if (!check.ok) { skip(check.error); continue }
    const refusal = await checkAttachmentPolicy(bytes.length, check.filename, o.projectId ?? undefined)
    if (refusal) { skip(refusal); continue }
    const [{ n }] = await db.select({ n: count() }).from(schema.pageAttachments).where(eq(schema.pageAttachments.pageId, o.pageId))
    if (!old && Number(n) >= MAX_PAGE_ATTACHMENTS) { skip(`a page holds at most ${MAX_PAGE_ATTACHMENTS} files`); continue }
    const stored = await uploadFile(pageFileScope(o.pageId), 'files', bytes, check.filename, check.mime).catch(() => null)
    if (!stored) { skip('it could not be stored'); continue }
    const values = { pageId: o.pageId, filename: check.filename, mimeType: check.mime, size: bytes.length, storageKey: stored.storageKey, uploadedBy: o.userId }
    let id: number
    if (old) {
      // a newer version of the file: the row (and with it every link to it) stays
      await db.update(schema.pageAttachments).set(values).where(eq(schema.pageAttachments.id, old.id))
      id = old.id
      await deleteFile(old.storageKey).catch(() => {})
    } else {
      id = (await db.insert(schema.pageAttachments).values(values).returning({ id: schema.pageAttachments.id }))[0].id
    }
    if (externalId) await saveRef(db, o.source, 'wiki_file', externalId, id, String(f.version))
    invalidateStorageUsage()
    out.urls.set(f.name, url(id))
    out.added++
  }
  return out
}
