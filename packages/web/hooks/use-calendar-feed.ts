import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

export interface CalendarFeed { enabled: boolean; url?: string; createdAt?: string; lastUsedAt?: string | null }

async function api<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...options, credentials: 'include', headers: { 'Content-Type': 'application/json', ...(options?.headers ?? {}) } })
  if (!res.ok) {
    let msg = res.statusText
    try { msg = (await res.json()).errorMessages?.join(', ') || msg } catch {}
    throw Object.assign(new Error(msg), { status: res.status })
  }
  return res.json()
}

const KEY = ['calendar-feed']

export function useCalendarFeed() {
  return useQuery({ queryKey: KEY, queryFn: () => api<CalendarFeed>('/rest/api/2/calendar/feed') })
}

export function useCreateCalendarFeed() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: () => api<CalendarFeed>('/rest/api/2/calendar/feed', { method: 'POST' }), onSuccess: (d) => qc.setQueryData(KEY, d) })
}

export function useRevokeCalendarFeed() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: () => api<unknown>('/rest/api/2/calendar/feed', { method: 'DELETE' }), onSuccess: () => qc.setQueryData(KEY, { enabled: false }) })
}

export function useMyFilters() {
  return useQuery({ queryKey: ['calendar-feed-filters'], queryFn: () => api<Array<{ id: string | number; name: string }>>('/rest/api/2/filter') })
}
