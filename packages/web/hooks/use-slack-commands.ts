import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

async function api<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...options, credentials: 'include', headers: { 'Content-Type': 'application/json', ...(options?.headers ?? {}) } })
  if (!res.ok) {
    let msg = res.statusText
    try { msg = (await res.json()).errorMessages?.join(', ') || msg } catch {}
    throw Object.assign(new Error(msg), { status: res.status })
  }
  return res.json()
}

export interface SlackAdmin { enabled: boolean; hasSecret: boolean; commandUrl: string }
const ADMIN = ['slack-commands-admin']
const MINE = ['slack-link']

export const useSlackAdmin = () => useQuery({ queryKey: ADMIN, queryFn: () => api<SlackAdmin>('/rest/api/2/admin/slack-commands') })
export function useSaveSlackAdmin() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: (b: { enabled?: boolean; signingSecret?: string }) => api<SlackAdmin>('/rest/api/2/admin/slack-commands', { method: 'PUT', body: JSON.stringify(b) }), onSuccess: () => { qc.invalidateQueries({ queryKey: ADMIN }); qc.invalidateQueries({ queryKey: MINE }) } })
}
export const useSlackLink = () => useQuery({ queryKey: MINE, queryFn: () => api<{ available: boolean; linked: boolean }>('/rest/api/2/user/slack-link') })
export const useSlackLinkCode = () => useMutation({ mutationFn: () => api<{ code: string }>('/rest/api/2/user/slack-link-code', { method: 'POST' }) })
export function useSlackUnlink() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: () => api('/rest/api/2/user/slack-link', { method: 'DELETE' }), onSuccess: () => qc.invalidateQueries({ queryKey: MINE }) })
}
