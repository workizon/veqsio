'use client'

import { Suspense, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { AppLayout } from '@/components/app-layout'
import { PageHeader } from '@/components/page-header'
import { PokerTable, PokerSkeleton } from '@/components/poker/poker-table'
import { toast } from '@/components/toast'
import { usePokerBoard, useStartPoker } from '@/hooks/use-poker'
import { useI18n } from '@/hooks/use-i18n'

const num = (v: string | null) => (v && /^\d{1,9}$/.test(v) ? Number(v) : null)

function StartPanel({ boardId }: { boardId: number }) {
  const { tr } = useI18n()
  const router = useRouter()
  const board = usePokerBoard(boardId)
  const start = useStartPoker(boardId)
  const [scope, setScope] = useState<string | null>(null)
  const [deck, setDeck] = useState('fibonacci')

  const active = board.data?.sprints.find((s) => s.state === 'active')
  useEffect(() => { if (board.data && scope === null) setScope(active ? String(active.id) : 'backlog') }, [board.data, scope, active])

  if (board.isLoading) return <PokerSkeleton />
  if (!board.data) return <p role="alert" className="text-body text-[var(--text-secondary)]">{board.error?.message}</p>
  const sprintId = scope && scope !== 'backlog' ? Number(scope) : null
  const open = board.data.sessions.find((s) => s.sprintId === sprintId)
  const go = (id: number) => router.push(`/backlog/poker?session=${id}`)

  return (
    <div className="max-w-md space-y-4">
      <label className="block">
        <span className="block text-body-sm font-medium text-[var(--text-primary)] mb-1">{tr('What to estimate')}</span>
        <select className="veqsio-input" value={scope ?? 'backlog'} onChange={(e) => setScope(e.target.value)}>
          <option value="backlog">{tr('Backlog')}</option>
          {board.data.sprints.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </label>
      {!open && board.data.canStart && (
        <label className="block">
          <span className="block text-body-sm font-medium text-[var(--text-primary)] mb-1">{tr('Cards')}</span>
          <select className="veqsio-input" value={deck} onChange={(e) => setDeck(e.target.value)}>
            {Object.entries(board.data.decks).map(([id, cards]) => <option key={id} value={id}>{cards.filter((c) => c !== 'coffee').join(', ')}</option>)}
          </select>
        </label>
      )}
      {open ? (
        <>
          {open.facilitator && <p className="text-body-sm text-[var(--text-secondary)]">{tr('Facilitator: {name}', { name: open.facilitator })}</p>}
          <button type="button" className="veqsio-btn-primary" onClick={() => go(open.id)}>{tr('Join session')}</button>
        </>
      ) : board.data.canStart ? (
        <button type="button" className="veqsio-btn-primary" disabled={start.isPending}
          onClick={() => start.mutate({ sprintId, deck }, { onSuccess: (r) => go(r.id), onError: (e) => toast((e as Error).message, 'error') })}>
          {tr('Start session')}
        </button>
      ) : (
        <p className="text-body-sm text-[var(--text-secondary)]">{tr('No session is open. Someone who can edit issues has to start one.')}</p>
      )}
    </div>
  )
}

function Poker() {
  const { tr } = useI18n()
  const params = useSearchParams()
  const sessionId = num(params.get('session'))
  const boardId = num(params.get('board'))
  return (
    <>
      <PageHeader
        title={tr('Planning poker')}
        description={tr('Estimate story points together: everyone picks a card, then all cards are turned over at once.')}
        actions={<Link href="/backlog" className="veqsio-btn-secondary">{tr('Back to backlog')}</Link>}
      />
      {sessionId ? <PokerTable key={sessionId} id={sessionId} /> : boardId ? <StartPanel boardId={boardId} /> : (
        <p className="text-body text-[var(--text-secondary)]">{tr('Open planning poker from the backlog of a board.')}</p>
      )}
    </>
  )
}

export default function PokerPage() {
  return (
    <AppLayout>
      <Suspense fallback={<PokerSkeleton />}><Poker /></Suspense>
    </AppLayout>
  )
}
