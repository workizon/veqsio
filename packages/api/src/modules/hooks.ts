/**
 * Core extension point: veto hooks that modules register for core operations (currently worklogs).
 * Core services call `runWorklogGuards` before they write. A guard that throws vetoes the change (fail closed).
 */
import type { WorklogChange, WorklogVeto, CalendarFeedInput, CalendarFeedEvent, InboundMailInfo, InboundMailDecision } from '@veqsio/sdk'
import { unregisterDeskTemplates } from '../servicedesk/template-registry'

export type WorklogGuard = (change: WorklogChange) => void | WorklogVeto | Promise<void | WorklogVeto>

const worklogGuards = new Map<string, WorklogGuard>()

/** One guard per owner (module id); registering again replaces the previous one. */
export function registerWorklogGuard(owner: string, guard: WorklogGuard): () => void {
  worklogGuards.set(owner, guard)
  return () => { if (worklogGuards.get(owner) === guard) worklogGuards.delete(owner) }
}

export function unregisterHooks(owner: string): void {
  worklogGuards.delete(owner)
  doneChecks.delete(owner)
  transitionHooks.delete(owner)
  unregisterTransitionChecks(owner)
  unregisterRequestCreatedHook(owner)
  unregisterCalendarSource(owner)
  unregisterDeskTemplates(owner)
  inboundMailHooks.delete(owner)
}

/**
 * Called before a transaction that may run module checks: the host refreshes what it knows about installed modules, so the
 * checks do not need a second database connection while the transaction holds one.
 */
let prepare: (() => Promise<void>) | null = null
export function setHookPreparation(fn: () => Promise<void>): void { prepare = fn }
export async function prepareHooks(): Promise<void> { await prepare?.() }

export interface TransitionInfo { issueId: number; fromStatusName: string; toStatusName: string; userId: number | null }
const transitionHooks = new Map<string, (info: TransitionInfo) => void | Promise<void>>()
export function registerTransitionHook(owner: string, hook: (info: TransitionInfo) => void | Promise<void>): void { transitionHooks.set(owner, hook) }
/** Runs after a transition was committed. Failures are logged. */
export async function runTransitionHooks(info: TransitionInfo): Promise<void> {
  for (const [owner, hook] of transitionHooks) {
    try { await hook(info) } catch (err) { console.error(`[modules] transition hook of ${owner} failed:`, err) }
  }
}

export function worklogGuardCount(): number {
  return worklogGuards.size
}

/** Returns the first veto, or null when every guard allows the change. */
export async function runWorklogGuards(change: WorklogChange): Promise<{ message: string; status: 403 | 409 | 423 } | null> {
  for (const [owner, guard] of worklogGuards) {
    try {
      const r = await guard(change)
      if (r && r.allow === false) return { message: r.message, status: r.status ?? 423 }
    } catch (e) {
      console.error(`[modules] worklog guard of ${owner} failed:`, e)
      return { message: 'The worklog change could not be verified and was refused. Try again later.', status: 409 }
    }
  }
  return null
}

/* ------------------------------------------------------------------ */
/*  Transition checks: named validators a module provides              */
/* ------------------------------------------------------------------ */

/** What a check sees: the transition about to run, inside its database transaction (`tx` is a drizzle transaction). */
export interface TransitionCheckInput {
  issueId: number
  issueKey: string
  projectId: number
  transitionId: number
  fromStatusId: number
  toStatusId: number
  toStatusName: string
  tx: unknown
}
/** Return an error message to refuse the transition, or nothing to allow it. */
export type TransitionCheck = (input: TransitionCheckInput) => string | null | undefined | Promise<string | null | undefined>

const transitionChecks = new Map<string, { owner: string; check: TransitionCheck }>()

/**
 * Workflow validators of type `module_check` name a check, e.g. `itsm.postmortem`. A check that is not registered
 * (module missing, disabled or unlicensed) is skipped: licence lapse switches paid behaviour off, never locks issues.
 * A check that throws refuses the transition (fail closed).
 */
export function registerTransitionCheck(owner: string, name: string, check: TransitionCheck): void {
  transitionChecks.set(name, { owner, check })
}

export function unregisterTransitionChecks(owner: string): void {
  for (const [name, e] of transitionChecks) if (e.owner === owner) transitionChecks.delete(name)
}

export function hasTransitionCheck(name: string): boolean {
  return transitionChecks.has(name)
}

export async function runTransitionCheck(name: string, input: TransitionCheckInput): Promise<string | null> {
  const e = transitionChecks.get(name)
  if (!e) return null
  try {
    return (await e.check(input)) || null
  } catch (err) {
    console.error(`[modules] transition check ${name} of ${e.owner} failed:`, err)
    return 'This transition could not be verified and was refused. Try again later.'
  }
}

/* ------------------------------------------------------------------ */
/*  Done checks: asked whenever an issue enters a done status          */
/* ------------------------------------------------------------------ */

export type DoneCheck = (input: { issueId: number; tx: unknown }) => string | null | undefined | Promise<string | null | undefined>
const doneChecks = new Map<string, DoneCheck>()

export function registerDoneCheck(owner: string, check: DoneCheck): void {
  doneChecks.set(owner, check)
}

/** The first refusal, or null. A check that throws refuses (fail closed). */
export async function runDoneChecks(input: { issueId: number; tx: unknown }): Promise<string | null> {
  for (const [owner, check] of doneChecks) {
    try {
      const msg = await check(input)
      if (msg) return msg
    } catch (err) {
      console.error(`[modules] done check of ${owner} failed:`, err)
      return 'The issue could not be checked and was not closed. Try again later.'
    }
  }
  return null
}

/* ------------------------------------------------------------------ */
/*  Service request created                                            */
/* ------------------------------------------------------------------ */

export interface RequestCreatedInfo {
  issueId: number
  issueKey: string
  deskId: number
  requestTypeId: number | null
  fieldValues: Record<string, unknown>
}
export type RequestCreatedHook = (info: RequestCreatedInfo) => void | Promise<void>

const requestCreatedHooks = new Map<string, RequestCreatedHook>()

export function registerRequestCreatedHook(owner: string, hook: RequestCreatedHook): void {
  requestCreatedHooks.set(owner, hook)
}

export function unregisterRequestCreatedHook(owner: string): void {
  requestCreatedHooks.delete(owner)
}

/** Runs after a portal request was stored. Failures are logged and never fail the request. */
export async function runRequestCreatedHooks(info: RequestCreatedInfo): Promise<void> {
  for (const [owner, hook] of requestCreatedHooks) {
    try { await hook(info) } catch (err) { console.error(`[modules] request hook of ${owner} failed:`, err) }
  }
}

/* ------------------------------------------------------------------ */
/*  Calendar feed sources: entries a module adds to a person's feed    */
/* ------------------------------------------------------------------ */

export type CalendarSource = (input: CalendarFeedInput) => CalendarFeedEvent[] | Promise<CalendarFeedEvent[]>
const calendarSources = new Map<string, CalendarSource>()

export function registerCalendarSource(owner: string, source: CalendarSource): void {
  calendarSources.set(owner, source)
}

export function unregisterCalendarSource(owner: string): void {
  calendarSources.delete(owner)
}

/** Entries from every source. A failing source is logged and skipped: the feed must still be served. */
export async function runCalendarSources(input: CalendarFeedInput): Promise<CalendarFeedEvent[]> {
  const out: CalendarFeedEvent[] = []
  for (const [owner, source] of calendarSources) {
    try { out.push(...(await source(input))) } catch (err) { console.error(`[modules] calendar source of ${owner} failed:`, err) }
  }
  return out
}

/* ------------------------------------------------------------------ */
/*  Inbound e-mail: a module may decide what happens to a message      */
/* ------------------------------------------------------------------ */

export type InboundMailHook = (info: InboundMailInfo) => InboundMailDecision | null | Promise<InboundMailDecision | null>
const inboundMailHooks = new Map<string, InboundMailHook>()

export function registerInboundMailHook(owner: string, hook: InboundMailHook): void {
  inboundMailHooks.set(owner, hook)
}

export function hasInboundMailHooks(): boolean {
  return inboundMailHooks.size > 0
}

/** First decision wins. A failing hook is logged and skipped: mail is then handled as without the module. */
export async function runInboundMailHooks(info: InboundMailInfo): Promise<InboundMailDecision | null> {
  for (const [owner, hook] of inboundMailHooks) {
    try {
      const d = await hook(info)
      if (d) return d
    } catch (err) { console.error(`[modules] inbound mail hook of ${owner} failed:`, (err as Error)?.message) }
  }
  return null
}
