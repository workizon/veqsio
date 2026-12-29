import { eq } from 'drizzle-orm'
import * as schema from '@veqsio/db'
import { db } from '../db'
import { issueDeskAccess } from '../servicedesk/service'

type User = typeof schema.users.$inferSelect

const refersTo = (text: string, d: { id: number; filename: string }) =>
  new RegExp(`/attachment/${d.id}(?![0-9])`).test(text) || text.includes(d.filename)

/**
 * Diagrams of the issue that this person must not get, because they follow the texts they stand in: on a service request,
 * somebody who is not desk staff gets a diagram only when the description or a public comment shows it (or they drew it
 * themselves, before saving the text), and never when an internal note shows it. Elsewhere nothing is hidden.
 * Applies whether or not the diagrams feature is switched on: switching it off must not reveal anything.
 */
export async function hiddenDiagramIds(user: User, issueId: number): Promise<Set<number>> {
  const diagrams = await db.select({ id: schema.attachments.id, filename: schema.attachments.filename, authorId: schema.attachments.authorId })
    .from(schema.issueDiagrams).innerJoin(schema.attachments, eq(schema.attachments.id, schema.issueDiagrams.attachmentId))
    .where(eq(schema.attachments.issueId, issueId))
  if (diagrams.length === 0 || (await issueDeskAccess(user, issueId)).staff) return new Set()
  const [issue] = await db.select({ description: schema.issues.description }).from(schema.issues).where(eq(schema.issues.id, issueId)).limit(1)
  const comments = await db.select({ body: schema.comments.body, internal: schema.comments.isInternal, authorId: schema.comments.authorId }).from(schema.comments)
    .where(eq(schema.comments.issueId, issueId))
  // only desk staff can "show" a diagram: a comment by anyone else naming its number must not reveal it
  const staffAuthors = new Set<number>()
  for (const id of new Set(comments.filter((c) => !c.internal && c.authorId !== null).map((c) => c.authorId!))) {
    const [author] = await db.select().from(schema.users).where(eq(schema.users.id, id)).limit(1)
    if (author && (await issueDeskAccess(author, issueId)).staff) staffAuthors.add(id)
  }
  const hidden = new Set<number>()
  for (const d of diagrams) {
    if (comments.some((c) => c.internal && refersTo(c.body, d))) { hidden.add(d.id); continue }
    const shown = refersTo(issue?.description ?? '', d) || comments.some((c) => !c.internal && c.authorId !== null && staffAuthors.has(c.authorId) && refersTo(c.body, d))
    if (!shown && d.authorId !== user.id) hidden.add(d.id)
  }
  return hidden
}

export async function isHiddenDiagram(user: User, attachmentId: number, issueId: number): Promise<boolean> {
  return (await hiddenDiagramIds(user, issueId)).has(attachmentId)
}
