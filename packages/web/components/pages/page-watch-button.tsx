'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Eye, EyeOff } from 'lucide-react'
import { toast } from '@/components/toast'
import { useI18n } from '@/hooks/use-i18n'

interface WatchState { watching: boolean; count: number }

async function call(pageId: number, method: 'GET' | 'PUT' | 'DELETE'): Promise<WatchState> {
  const res = await fetch(`/rest/api/2/pages/${pageId}/watch`, { method, credentials: 'include' })
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    throw new Error(data.errorMessages?.join(', ') || res.statusText)
  }
  return res.json()
}

/** Watch / stop watching a page: watchers are told about edits and new comments. */
export function PageWatchButton({ pageId }: { pageId: number }) {
  const { tr } = useI18n()
  const qc = useQueryClient()
  const key = ['page-watch', pageId]
  const state = useQuery({ queryKey: key, queryFn: () => call(pageId, 'GET'), retry: false })
  const toggle = useMutation({
    mutationFn: (watch: boolean) => call(pageId, watch ? 'PUT' : 'DELETE'),
    onSuccess: (s) => qc.setQueryData(key, s),
    onError: (e: Error) => toast(e.message, 'error'),
  })
  if (!state.data) return null
  const { watching, count } = state.data
  return (
    <button type="button" className="veqsio-btn-ghost" disabled={toggle.isPending} onClick={() => toggle.mutate(!watching)}>
      {watching ? <><EyeOff className="w-4 h-4" aria-hidden /> {tr('Stop watching')}</> : <><Eye className="w-4 h-4" aria-hidden /> {tr('Watch')}</>}
      {count > 0 && <span className="ml-1 rounded bg-[var(--surface-3)] px-1.5 text-xs" aria-label={`${tr('Watchers')}: ${count}`}>{count}</span>}
    </button>
  )
}
