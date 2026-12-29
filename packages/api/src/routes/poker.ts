import { Hono } from 'hono'
import { z } from 'zod'
import { and, asc, desc, eq, inArray, isNull, ne } from 'drizzle-orm'
import * as schema from '@veqsio/db'
import { db } from '../db'
import { requireAuth, type AppContext } from '../auth/middleware'
import { checkProjectPermission } from '../middleware/permissions'
import { canSeeIssue, issueVisibleSql } from '../security/issue-security'
import { archivedAmong, ARCHIVED_MESSAGE } from '../projects/archive-guard'
import { pointsByIssue } from '../agile/points'
import { invalidateAgileCaches, invalidateAgileReports } from '../agile/cache'
import { invalidateIssueCache } from '../middleware/cache'
import { getIssue, updateIssue } from '../issues/service'
import { publish } from '../realtime/hub'
import { publishIssue } from '../realtime/publish'
import { backlogWhere, BACKLOG_ORDER } from './sprint-planning'
import { pokerOff } from '../agile/poker-switch'

/**
 * Planning poker: a board's team estimates the issues of a sprint or of the backlog with hidden cards.
 *
 * Secrecy: a card value leaves the database only for its owner, or for everybody once the session is revealed.
 * Realtime events carry just the session id; clients refetch through GET /poker/:id, which applies these rules
 * and issue security per viewer (an issue the viewer cannot see is reported as `hidden`, without key or title).
 *
 * See the session: BROWSE_PROJECTS (otherwise 404). Vote: ADD_COMMENTS or EDIT_ISSUES. Start: EDIT_ISSUES.
 * Run the table (pick, reveal, re-vote, close): the facilitator, or MANAGE_SPRINTS. Writing the estimate
 * additionally needs EDIT_ISSUES on that issue.
 */
const app = new Hono<AppContext>()

export const DECKS = {
  fibonacci: ['0', '1', '2', '3', '5', '8', '13', '21', '?', 'coffee'],
  modified: ['0', '0.5', '1', '2', '3', '5', '8', '13', '20', '40', '100', '?', 'coffee'],
} as const
type DeckId = keyof typeof DECKS
const deckOf = (d: string): readonly string[] => DECKS[d as DeckId] ?? DECKS.fibonacci

const LIST_LIMIT = 500
const BASE = '/rest/agile/1.0'

type Session = typeof schema.pokerSessions.$inferSelect
type Board = typeof schema.boards.$inferSelect
type User = typeof schema.users.$inferSelect

const err = (c: any, status: number, message: string) => c.json({ errorMessages: [message] }, status)
const notFound = (c: any) => err(c, 404, 'Planning poker session not found')
const touched = (sessionId: number, projectId: number, actorId: number) => publish('poker.updated', { key: sessionId, projectId, actorId })

async function body<T extends z.ZodTypeAny>(c: any, parser: T): Promise<z.infer<T> | null> {
  const parsed = parser.safeParse(await c.req.json().catch(() => ({})))
  return parsed.success ? parsed.data : null
}

const can = (user: User, projectId: number, permission: string) => checkProjectPermission(user, projectId, permission)
const canVote = async (user: User, projectId: number) => (await can(user, projectId, 'ADD_COMMENTS')) || (await can(user, projectId, 'EDIT_ISSUES'))

interface Ctx { session: Session; board: Board; projectId: number; user: User }

async function load(c: any): Promise<Ctx | Response> {
  const id = Number(c.req.param('id'))
  const user = c.get('user') as User
  const [row] = await db.select({ session: schema.pokerSessions, board: schema.boards }).from(schema.pokerSessions)
    .innerJoin(schema.boards, eq(schema.boards.id, schema.pokerSessions.boardId))
    .where(eq(schema.pokerSessions.id, id)).limit(1)
  if (!row || !row.board.projectId || !(await can(user, row.board.projectId, 'BROWSE_PROJECTS'))) return notFound(c)
  if (await pokerOff(row.board.projectId)) return notFound(c)
  return { session: row.session, board: row.board, projectId: row.board.projectId, user }
}

/** For writes: the session is open and its project is not archived. */
async function loadOpen(c: any): Promise<Ctx | Response> {
  const ctx = await load(c)
  if (ctx instanceof Response) return ctx
  if (await archivedAmong([ctx.projectId])) return err(c, 409, ARCHIVED_MESSAGE)
  if (ctx.session.closedAt) return err(c, 409, 'This planning poker session is closed')
  return ctx
}

const controls = async (x: Ctx) =>
  (await can(x.user, x.projectId, 'MANAGE_SPRINTS')) ||
  (x.session.facilitatorId === x.user.id && (await can(x.user, x.projectId, 'EDIT_ISSUES')))

async function loadControlled(c: any): Promise<Ctx | Response> {
  const ctx = await loadOpen(c)
  if (ctx instanceof Response) return ctx
  return (await controls(ctx)) ? ctx : err(c, 403, 'Only the facilitator can do this')
}

/** Ids of the session's scope that the viewer may see, in planning order. */
async function scopeIssueIds(x: Ctx, onlyIssue?: number): Promise<number[]> {
  const viewer = x.user.id
  if (x.session.sprintId) {
    const rows = await db.select({ id: schema.issues.id }).from(schema.sprintIssues)
      .innerJoin(schema.issues, eq(schema.issues.id, schema.sprintIssues.issueId))
      .where(and(eq(schema.sprintIssues.sprintId, x.session.sprintId), eq(schema.issues.projectId, x.projectId), issueVisibleSql(viewer),
        onlyIssue ? eq(schema.issues.id, onlyIssue) : undefined))
      .orderBy(asc(schema.sprintIssues.sortOrder), asc(schema.sprintIssues.issueId)).limit(LIST_LIMIT)
    return rows.map((r) => r.id)
  }
  const rows = await db.select({ id: schema.issues.id }).from(schema.issues)
    .innerJoin(schema.statuses, eq(schema.statuses.id, schema.issues.statusId))
    .leftJoin(schema.priorities, eq(schema.priorities.id, schema.issues.priorityId))
    .where(and(backlogWhere(x.projectId, undefined, false, viewer), onlyIssue ? eq(schema.issues.id, onlyIssue) : undefined))
    .orderBy(...BACKLOG_ORDER).limit(LIST_LIMIT)
  return rows.map((r) => r.id)
}

/** The issue on the table, or why the viewer gets none. */
async function currentIssue(x: Ctx) {
  const id = x.session.currentIssueId
  if (!id) return { row: null, hidden: false }
  const [row] = await db.select({
    id: schema.issues.id, key: schema.issues.issueKey, projectId: schema.issues.projectId, summary: schema.issues.summary,
    description: schema.issues.description, typeName: schema.issueTypes.name,
  }).from(schema.issues).innerJoin(schema.issueTypes, eq(schema.issueTypes.id, schema.issues.issueTypeId))
    .where(eq(schema.issues.id, id)).limit(1)
  if (!row) return { row: null, hidden: false }
  // moved to another project since it was picked, or secured: tell nothing about it
  if (row.projectId !== x.projectId || !(await canSeeIssue(x.user.id, id))) return { row: null, hidden: true }
  return { row, hidden: false }
}

/* ---------------------------------------------------------------- per board ---- */

async function boardOf(c: any): Promise<{ board: Board; projectId: number } | null> {
  const [board] = await db.select().from(schema.boards).where(eq(schema.boards.id, Number(c.req.param('boardId')))).limit(1)
  if (!board?.projectId || !(await can(c.get('user'), board.projectId, 'BROWSE_PROJECTS'))) return null
  if (await pokerOff(board.projectId)) return null
  return { board, projectId: board.projectId }
}

/** Open sessions of a board and what a new one can be started for. */
app.get(`${BASE}/board/:boardId/poker`, requireAuth, async (c) => {
  const found = await boardOf(c)
  if (!found) return err(c, 404, 'Board not found')
  const { board, projectId } = found
  const [sessions, sprints, canStart] = await Promise.all([
    db.select({ id: schema.pokerSessions.id, sprintId: schema.pokerSessions.sprintId, createdAt: schema.pokerSessions.createdAt, facilitator: schema.users.displayName })
      .from(schema.pokerSessions).leftJoin(schema.users, eq(schema.users.id, schema.pokerSessions.facilitatorId))
      .where(and(eq(schema.pokerSessions.boardId, board.id), isNull(schema.pokerSessions.closedAt)))
      .orderBy(desc(schema.pokerSessions.id)),
    db.select({ id: schema.sprints.id, name: schema.sprints.name, state: schema.sprints.state }).from(schema.sprints)
      .where(and(eq(schema.sprints.boardId, board.id), ne(schema.sprints.state, 'closed'))).orderBy(asc(schema.sprints.id)),
    can(c.get('user')!, projectId, 'EDIT_ISSUES'),
  ])
  return c.json({ board: { id: board.id, name: board.name }, sessions, sprints, canStart, decks: DECKS })
})

const startBody = z.object({ sprintId: z.number().int().positive().max(2147483647).nullable(), deck: z.enum(['fibonacci', 'modified']).default('fibonacci') })

/** Start a session, or join the one already open for the same sprint / backlog. */
app.post(`${BASE}/board/:boardId/poker`, requireAuth, async (c) => {
  const found = await boardOf(c)
  if (!found) return err(c, 404, 'Board not found')
  const { board, projectId } = found
  const user = c.get('user')!
  if (!(await can(user, projectId, 'EDIT_ISSUES'))) return err(c, 403, 'Forbidden')
  if (await archivedAmong([projectId])) return err(c, 409, ARCHIVED_MESSAGE)
  const data = await body(c, startBody)
  if (!data) return err(c, 400, 'Invalid request')
  if (data.sprintId !== null) {
    const [s] = await db.select().from(schema.sprints).where(eq(schema.sprints.id, data.sprintId)).limit(1)
    if (!s || s.boardId !== board.id) return err(c, 404, 'Sprint not found')
    if (s.state === 'closed') return err(c, 400, 'A closed sprint cannot be estimated')
  }
  const result = await db.transaction(async (tx) => {
    // the board row serialises two people pressing "start" at once
    await tx.select({ id: schema.boards.id }).from(schema.boards).where(eq(schema.boards.id, board.id)).for('update')
    const [open] = await tx.select({ id: schema.pokerSessions.id }).from(schema.pokerSessions).where(and(
      eq(schema.pokerSessions.boardId, board.id), isNull(schema.pokerSessions.closedAt),
      data.sprintId === null ? isNull(schema.pokerSessions.sprintId) : eq(schema.pokerSessions.sprintId, data.sprintId))).limit(1)
    if (open) return { id: open.id, created: false }
    const [s] = await tx.insert(schema.pokerSessions)
      .values({ boardId: board.id, sprintId: data.sprintId, facilitatorId: user.id, deck: data.deck }).returning({ id: schema.pokerSessions.id })
    return { id: s.id, created: true }
  })
  return c.json({ id: result.id }, result.created ? 201 : 200)
})

/* -------------------------------------------------------------- one session ---- */

app.get(`${BASE}/poker/:id`, requireAuth, async (c) => {
  const x = await load(c)
  if (x instanceof Response) return x
  const { session, board, user } = x
  const [ids, current, voteRows, control, vote, facilitator, sprint] = await Promise.all([
    scopeIssueIds(x),
    currentIssue(x),
    db.select({ userId: schema.pokerVotes.userId, value: schema.pokerVotes.value, displayName: schema.users.displayName, avatarUrl: schema.users.avatarUrl })
      .from(schema.pokerVotes).innerJoin(schema.users, eq(schema.users.id, schema.pokerVotes.userId))
      .where(eq(schema.pokerVotes.sessionId, session.id)).orderBy(asc(schema.users.displayName), asc(schema.users.id)),
    controls(x),
    canVote(user, x.projectId),
    session.facilitatorId ? db.select({ id: schema.users.id, displayName: schema.users.displayName }).from(schema.users).where(eq(schema.users.id, session.facilitatorId)).limit(1).then((r) => r[0] ?? null) : null,
    session.sprintId ? db.select({ name: schema.sprints.name }).from(schema.sprints).where(eq(schema.sprints.id, session.sprintId)).limit(1).then((r) => r[0] ?? null) : null,
  ])
  const onTable = current.row
  const wanted = onTable && !ids.includes(onTable.id) ? [...ids, onTable.id] : ids
  const [rows, points, canEdit] = await Promise.all([
    wanted.length ? db.select({ id: schema.issues.id, key: schema.issues.issueKey, summary: schema.issues.summary }).from(schema.issues).where(inArray(schema.issues.id, wanted)) : [],
    pointsByIssue(wanted),
    onTable ? can(user, x.projectId, 'EDIT_ISSUES') : false,
  ])
  const byId = new Map(rows.map((r) => [r.id, r]))
  // no issue for this viewer: no cards either
  const votes = onTable ? voteRows : []
  return c.json({
    id: session.id,
    board: { id: board.id, name: board.name },
    sprint: session.sprintId ? { id: session.sprintId, name: sprint?.name ?? '' } : null,
    closed: !!session.closedAt,
    revealed: session.revealed,
    round: session.round,
    cards: deckOf(session.deck),
    facilitator,
    me: { id: user.id, canVote: vote && !!onTable, canControl: control, vote: votes.find((v) => v.userId === user.id)?.value ?? null },
    hidden: current.hidden,
    issue: onTable ? { key: onTable.key, summary: onTable.summary, description: onTable.description, typeName: onTable.typeName, storyPoints: points.get(onTable.id) ?? null, canEdit } : null,
    votes: votes.map((v) => ({ userId: v.userId, displayName: v.displayName, avatarUrl: v.avatarUrl, value: session.revealed ? v.value : null })),
    issues: ids.flatMap((id) => {
      const r = byId.get(id)
      return r ? [{ key: r.key, summary: r.summary, storyPoints: points.get(id) ?? null }] : []
    }),
  })
})

const pickBody = z.object({ issueKey: z.string().min(1).max(100).nullable() })

app.post(`${BASE}/poker/:id/issue`, requireAuth, async (c) => {
  const x = await loadControlled(c)
  if (x instanceof Response) return x
  const data = await body(c, pickBody)
  if (!data) return err(c, 400, 'Invalid request')
  let issueId: number | null = null
  if (data.issueKey !== null) {
    const [i] = await db.select({ id: schema.issues.id }).from(schema.issues).where(eq(schema.issues.issueKey, data.issueKey.trim().toUpperCase())).limit(1)
    // only what is in the scope and visible to the facilitator; anything else looks like a missing issue
    if (!i || !(await scopeIssueIds(x, i.id)).length) return err(c, 404, 'Issue not found in this session')
    issueId = i.id
  }
  if (issueId !== x.session.currentIssueId) {
    await db.transaction(async (tx) => {
      await tx.update(schema.pokerSessions).set({ currentIssueId: issueId, revealed: false, round: x.session.round + 1 }).where(eq(schema.pokerSessions.id, x.session.id))
      await tx.delete(schema.pokerVotes).where(eq(schema.pokerVotes.sessionId, x.session.id))
    })
    touched(x.session.id, x.projectId, x.user.id)
  }
  return c.body(null, 204)
})

/** What the client was looking at, so a slow request never acts on the next issue or round. */
const seen = { issueKey: z.string().min(1).max(100), round: z.number().int().positive() }

/** Locks the session and checks that the table is still the one the client saw; returns the locked row. */
async function lockTable(tx: any, sessionId: number, issueKey: string, round: number): Promise<Session | null> {
  const [s] = await tx.select().from(schema.pokerSessions).where(eq(schema.pokerSessions.id, sessionId)).for('update')
  if (!s || s.closedAt || !s.currentIssueId || s.round !== round) return null
  const [i] = await tx.select({ key: schema.issues.issueKey }).from(schema.issues).where(eq(schema.issues.id, s.currentIssueId)).limit(1)
  return i && i.key === issueKey ? s : null
}
const moved = (c: any) => err(c, 409, 'The table has changed. Please try again.')

const voteBody = z.object({ ...seen, value: z.string().max(8).nullable() })

app.post(`${BASE}/poker/:id/vote`, requireAuth, async (c) => {
  const x = await loadOpen(c)
  if (x instanceof Response) return x
  if (!(await canVote(x.user, x.projectId))) return err(c, 403, 'Forbidden')
  const data = await body(c, voteBody)
  if (!data || (data.value !== null && !deckOf(x.session.deck).includes(data.value))) return err(c, 400, 'Invalid card')
  if (!(await currentIssue(x)).row) return moved(c)
  const ok = await db.transaction(async (tx) => {
    const s = await lockTable(tx, x.session.id, data.issueKey, data.round)
    if (!s || s.revealed) return false
    if (data.value === null) {
      await tx.delete(schema.pokerVotes).where(and(eq(schema.pokerVotes.sessionId, s.id), eq(schema.pokerVotes.userId, x.user.id)))
    } else {
      await tx.insert(schema.pokerVotes).values({ sessionId: s.id, userId: x.user.id, value: data.value })
        .onConflictDoUpdate({ target: [schema.pokerVotes.sessionId, schema.pokerVotes.userId], set: { value: data.value } })
    }
    return true
  })
  if (!ok) return moved(c)
  touched(x.session.id, x.projectId, x.user.id)
  return c.body(null, 204)
})

app.post(`${BASE}/poker/:id/reveal`, requireAuth, async (c) => {
  const x = await loadControlled(c)
  if (x instanceof Response) return x
  const data = await body(c, z.object(seen))
  if (!data) return err(c, 400, 'Invalid request')
  const ok = await db.transaction(async (tx) => {
    const s = await lockTable(tx, x.session.id, data.issueKey, data.round)
    if (!s) return false
    await tx.update(schema.pokerSessions).set({ revealed: true }).where(eq(schema.pokerSessions.id, s.id))
    return true
  })
  if (!ok) return moved(c)
  touched(x.session.id, x.projectId, x.user.id)
  return c.body(null, 204)
})

app.post(`${BASE}/poker/:id/revote`, requireAuth, async (c) => {
  const x = await loadControlled(c)
  if (x instanceof Response) return x
  const data = await body(c, z.object(seen))
  if (!data) return err(c, 400, 'Invalid request')
  const ok = await db.transaction(async (tx) => {
    const s = await lockTable(tx, x.session.id, data.issueKey, data.round)
    if (!s) return false
    await tx.update(schema.pokerSessions).set({ revealed: false, round: s.round + 1 }).where(eq(schema.pokerSessions.id, s.id))
    await tx.delete(schema.pokerVotes).where(eq(schema.pokerVotes.sessionId, s.id))
    return true
  })
  if (!ok) return moved(c)
  touched(x.session.id, x.projectId, x.user.id)
  return c.body(null, 204)
})

const applyBody = z.object({ ...seen, value: z.number().min(0).max(1000) })

/** Write the agreed estimate to the issue's story points. */
app.post(`${BASE}/poker/:id/apply`, requireAuth, async (c) => {
  const x = await loadControlled(c)
  if (x instanceof Response) return x
  const data = await body(c, applyBody)
  if (!data) return err(c, 400, 'Invalid request')
  const current = (await currentIssue(x)).row
  if (!current || current.key !== data.issueKey || x.session.round !== data.round) return moved(c)
  if (!x.session.revealed) return err(c, 409, 'Reveal the cards first')
  if (!(await can(x.user, x.projectId, 'EDIT_ISSUES'))) return err(c, 403, 'You do not have permission to edit this issue')
  const issue = await getIssue(current.key)
  if (!issue) return moved(c)
  let updated
  try {
    updated = await updateIssue(issue.id, { storyPoints: data.value }, x.user.id)
  } catch (e) {
    return err(c, 400, (e as Error).message || 'Failed to update issue')
  }
  await invalidateIssueCache(issue.key)
  await invalidateAgileReports()
  await invalidateAgileCaches([issue.key])
  publishIssue('issue.updated', updated, x.user.id)
  touched(x.session.id, x.projectId, x.user.id)
  return c.body(null, 204)
})

app.post(`${BASE}/poker/:id/close`, requireAuth, async (c) => {
  const x = await loadControlled(c)
  if (x instanceof Response) return x
  await db.transaction(async (tx) => {
    await tx.update(schema.pokerSessions).set({ closedAt: new Date(), currentIssueId: null, revealed: false }).where(eq(schema.pokerSessions.id, x.session.id))
    await tx.delete(schema.pokerVotes).where(eq(schema.pokerVotes.sessionId, x.session.id))
  })
  touched(x.session.id, x.projectId, x.user.id)
  return c.body(null, 204)
})

export default app
