'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Check, Coffee } from 'lucide-react'
import { Avatar } from '@/components/avatar'
import { RichText } from '@/components/rich-text'
import { Skeleton } from '@/components/skeleton'
import { toast } from '@/components/toast'
import { usePokerSession, type PokerState } from '@/hooks/use-poker'
import { useI18n } from '@/hooks/use-i18n'
import { cardPoints, nextUnestimated, suggestedPoints } from '@/lib/poker'

export function PokerSkeleton() {
  const { tr } = useI18n()
  return (
    <div role="status" aria-label={tr('Loading…')} className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="space-y-4">
        <Skeleton className="h-6 w-2/3" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-4/5" />
        <div className="flex flex-wrap gap-2 pt-4">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-16 w-11" />)}</div>
      </div>
      <div className="space-y-3">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-5 w-full" />)}</div>
    </div>
  )
}

function CardFace({ card }: { card: string }) {
  const { tr } = useI18n()
  return card === 'coffee' ? <Coffee className="w-5 h-5" role="img" aria-label={tr('Coffee break')} /> : <>{card}</>
}

export function PokerTable({ id }: { id: number }) {
  const { tr } = useI18n()
  const { query, present, act } = usePokerSession(id)
  const s = query.data

  if (query.isLoading) return <PokerSkeleton />
  if (!s) return <p role="alert" className="text-body text-[var(--text-secondary)]">{query.error?.message}</p>

  const send = (action: Parameters<typeof act.mutate>[0]['action'], body?: object) =>
    act.mutateAsync({ action, body }).catch((e) => { toast((e as Error).message, 'error'); throw e })
  const run = (action: Parameters<typeof act.mutate>[0]['action'], body?: object) => void send(action, body).catch(() => {})

  if (s.closed) {
    return (
      <div className="space-y-3">
        <p className="text-body text-[var(--text-secondary)]">{tr('This planning poker session is closed.')}</p>
        <Link href={`/backlog/poker?board=${s.board.id}`} className="veqsio-btn-primary inline-block">{tr('Start session')}</Link>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-body-sm text-[var(--text-secondary)]">
          {s.board.name} · {s.sprint ? s.sprint.name : tr('Backlog')}
          {s.facilitator && <> · {tr('Facilitator: {name}', { name: s.facilitator.displayName })}</>}
        </p>
        {s.me.canControl && <button type="button" className="veqsio-btn-ghost" onClick={() => run('close')}>{tr('Close session')}</button>}
      </div>
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-6">
          <Stage s={s} send={send} run={run} busy={act.isPending} />
          <People s={s} present={present} />
        </div>
        <IssueList s={s} onPick={(issueKey) => run('issue', { issueKey })} />
      </div>
    </div>
  )
}

type Action = 'issue' | 'vote' | 'reveal' | 'revote' | 'apply' | 'close'

function Stage({ s, send, run, busy }: { s: PokerState; send: (a: Action, b?: object) => Promise<void>; run: (a: Action, b?: object) => void; busy: boolean }) {
  const { tr } = useI18n()
  const suggestion = s.revealed ? suggestedPoints(s.votes.map((v) => v.value)) : null
  const [chosen, setChosen] = useState('')
  useEffect(() => setChosen(suggestion === null ? '' : String(suggestion)), [s.round, suggestion])

  if (s.hidden) return <p className="text-body text-[var(--text-secondary)]">{tr('The group is estimating an issue you do not have access to.')}</p>
  if (!s.issue) {
    return <p className="text-body text-[var(--text-secondary)]">{s.me.canControl ? tr('Pick an issue from the list to start voting.') : tr('Waiting for the facilitator to pick an issue.')}</p>
  }
  const issue = s.issue
  const seen = { issueKey: issue.key, round: s.round }
  const next = nextUnestimated(s.issues, issue.key)
  const apply = async () => {
    await send('apply', { ...seen, value: Number(chosen) })
    toast(tr('Story points of {key} set to {points}', { key: issue.key, points: chosen }), 'success')
    if (next) await send('issue', { issueKey: next })
  }

  return (
    <section aria-label={issue.key} className="space-y-4">
      <div>
        <p className="text-body-sm text-[var(--text-secondary)]">
          <Link href={`/issues/${issue.key}`} target="_blank" className="text-[var(--brand-600)] hover:underline">{issue.key}</Link>
          {' · '}{issue.typeName}
          {issue.storyPoints !== null && <> · {tr('Story points: {points}', { points: issue.storyPoints })}</>}
        </p>
        <h2 className="text-heading-2 text-[var(--text-primary)] break-words">{issue.summary}</h2>
        {issue.description && <div className="mt-2 max-h-48 overflow-y-auto"><RichText value={issue.description} /></div>}
      </div>

      {s.me.canVote && !s.revealed && (
        <div role="group" aria-label={tr('Your card')} className="flex flex-wrap gap-2">
          {s.cards.map((card) => {
            const mine = s.me.vote === card
            return (
              <button key={card} type="button" aria-pressed={mine} disabled={busy}
                onClick={() => run('vote', { ...seen, value: mine ? null : card })}
                className={`h-16 w-11 inline-flex items-center justify-center rounded border text-body font-semibold ${mine ? 'bg-[var(--brand-600)] border-[var(--brand-600)] text-white' : 'border-[var(--surface-4)] text-[var(--text-primary)] hover:bg-[var(--surface-2)]'}`}>
                <CardFace card={card} />
              </button>
            )
          })}
        </div>
      )}

      {s.me.canControl && (
        <div className="flex flex-wrap items-center gap-2">
          {!s.revealed ? (
            <button type="button" className="veqsio-btn-primary" disabled={busy || s.votes.length === 0} onClick={() => run('reveal', seen)}>{tr('Reveal cards')}</button>
          ) : (
            <>
              {issue.canEdit ? (
                <>
                  <select aria-label={tr('Final estimate')} className="veqsio-input !w-auto" value={chosen} onChange={(e) => setChosen(e.target.value)}>
                    <option value="">{tr('Final estimate')}</option>
                    {s.cards.filter((c) => cardPoints(c) !== null).map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                  <button type="button" className="veqsio-btn-primary" disabled={busy || chosen === ''} onClick={() => void apply().catch(() => {})}>{next ? tr('Apply and next') : tr('Apply')}</button>
                </>
              ) : (
                <p className="text-body-sm text-[var(--text-secondary)]">{tr('You cannot edit this issue, so the estimate cannot be saved.')}</p>
              )}
              <button type="button" className="veqsio-btn-secondary" disabled={busy} onClick={() => run('revote', seen)}>{tr('Vote again')}</button>
            </>
          )}
          {next && <button type="button" className="veqsio-btn-ghost" disabled={busy} onClick={() => run('issue', { issueKey: next })}>{tr('Skip to next issue')}</button>}
        </div>
      )}
    </section>
  )
}

function People({ s, present }: { s: PokerState; present: Array<{ id: number; displayName: string; avatarUrl: string | null }> }) {
  const { tr } = useI18n()
  const voted = new Map(s.votes.map((v) => [v.userId, v]))
  const people = [...s.votes.map((v) => ({ id: v.userId, displayName: v.displayName, avatarUrl: v.avatarUrl })), ...present.filter((p) => !voted.has(p.id))]
  if (!people.length) return null
  return (
    <section aria-label={tr('Participants')}>
      <h3 className="text-heading-3 text-[var(--text-primary)] mb-2">{tr('Participants')}</h3>
      <ul className="divide-y divide-[var(--surface-3)]">
        {people.map((p) => {
          const vote = voted.get(p.id)
          return (
            <li key={p.id} className="flex items-center gap-3 py-2">
              <Avatar name={p.displayName} src={p.avatarUrl} size="sm" />
              <span className="flex-1 truncate text-body-sm text-[var(--text-primary)]">{p.displayName}</span>
              <span className="text-body-sm font-semibold text-[var(--text-primary)]">
                {vote && s.revealed && vote.value !== null ? <CardFace card={vote.value} />
                  : vote ? <Check className="w-4 h-4 text-[var(--brand-600)]" role="img" aria-label={tr('Voted')} />
                  : s.issue && <span className="font-normal text-[var(--text-tertiary)]">{tr('Not voted')}</span>}
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function IssueList({ s, onPick }: { s: PokerState; onPick: (key: string) => void }) {
  const { tr } = useI18n()
  return (
    <aside aria-label={tr('Issues')} className="min-w-0">
      <h3 className="text-heading-3 text-[var(--text-primary)] mb-2">{tr('Issues')}</h3>
      {s.issues.length === 0 && <p className="text-body-sm text-[var(--text-secondary)]">{tr('There are no issues to estimate here.')}</p>}
      <ul className="max-h-[70vh] overflow-y-auto divide-y divide-[var(--surface-3)]">
        {s.issues.map((i) => {
          const current = s.issue?.key === i.key
          const row = (
            <>
              <span className="shrink-0 text-body-sm text-[var(--text-secondary)]">{i.key}</span>
              <span className="flex-1 truncate text-body-sm text-[var(--text-primary)]">{i.summary}</span>
              <span className="shrink-0 text-body-sm font-semibold text-[var(--text-primary)]">{i.storyPoints ?? '–'}</span>
            </>
          )
          const cls = `w-full flex items-center gap-2 px-2 py-2 text-left ${current ? 'bg-[var(--surface-2)]' : ''}`
          return (
            <li key={i.key} aria-current={current || undefined}>
              {s.me.canControl
                ? <button type="button" className={`${cls} hover:bg-[var(--surface-2)]`} onClick={() => onPick(i.key)}>{row}</button>
                : <div className={cls}>{row}</div>}
            </li>
          )
        })}
      </ul>
    </aside>
  )
}
