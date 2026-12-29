'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRealtimeChannel, useRealtimeStatus } from '@/hooks/use-realtime'
import type { PresenceUser } from '@/lib/realtime'
import { trNow } from '@/lib/tr'

const BASE = '/rest/agile/1.0'

async function api<T>(url: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  const res = await fetch(`${BASE}${url}`, {
    method,
    credentials: 'include',
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    throw new Error(data.errorMessages?.[0] || trNow('Request failed (HTTP {status})', { status: res.status }))
  }
  return res.status === 204 ? (undefined as T) : res.json()
}

export interface PokerBoard {
  board: { id: number; name: string }
  sessions: Array<{ id: number; sprintId: number | null; facilitator: string | null }>
  sprints: Array<{ id: number; name: string; state: string }>
  canStart: boolean
  decks: Record<string, string[]>
}

export interface PokerState {
  id: number
  board: { id: number; name: string }
  sprint: { id: number; name: string } | null
  closed: boolean
  revealed: boolean
  round: number
  cards: string[]
  facilitator: { id: number; displayName: string } | null
  me: { id: number; canVote: boolean; canControl: boolean; vote: string | null }
  hidden: boolean
  issue: { key: string; summary: string; description: string | null; typeName: string; storyPoints: number | null; canEdit: boolean } | null
  votes: Array<{ userId: number; displayName: string; avatarUrl: string | null; value: string | null }>
  issues: Array<{ key: string; summary: string; storyPoints: number | null }>
}

/** Open sessions of a board; fails (404) when planning poker is switched off. */
export function usePokerBoard(boardId: string | number | null, enabled = true) {
  return useQuery<PokerBoard, Error>({ queryKey: ['poker-board', String(boardId)], enabled: enabled && !!boardId, retry: false, staleTime: 15_000, queryFn: () => api(`/board/${boardId}/poker`) })
}

export function useStartPoker(boardId: string | number) {
  return useMutation({ mutationFn: (v: { sprintId: number | null; deck: string }) => api<{ id: number }>(`/board/${boardId}/poker`, v) })
}

/** One session, kept live: events only say "something changed", the state is refetched with the viewer's own rights. */
export function usePokerSession(id: number) {
  const qc = useQueryClient()
  const status = useRealtimeStatus()
  const [present, setPresent] = useState<PresenceUser[]>([])
  const key = ['poker', id]
  const query = useQuery<PokerState, Error>({
    queryKey: key,
    queryFn: () => api(`/poker/${id}`),
    retry: false,
    refetchInterval: (q) => (q.state.data?.closed ? false : status === 'connected' ? 30_000 : 4_000),
  })
  useRealtimeChannel(`poker:${id}`, (m) => {
    if (m.type === 'presence') setPresent(m.users)
    else if (m.type === 'event' || m.type === 'subscribed') void qc.invalidateQueries({ queryKey: key })
  })
  const act = useMutation({
    mutationFn: (v: { action: 'issue' | 'vote' | 'reveal' | 'revote' | 'apply' | 'close'; body?: object }) => api<void>(`/poker/${id}/${v.action}`, v.body ?? {}),
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  })
  return { query, present, act }
}
