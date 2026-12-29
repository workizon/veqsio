import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { MoveRequest } from '@/lib/page-dnd'

async function api<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...options, credentials: 'include', headers: { 'Content-Type': 'application/json' } })
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    throw new Error(data.errorMessages?.join(', ') || res.statusText)
  }
  return res.json()
}

/** Moves any page of the tree (drag and drop). */
export function useDragMove() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...body }: MoveRequest & { id: number }) => api<unknown>(`/rest/api/2/pages/${id}/move`, { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: (_r, { id }) => {
      qc.invalidateQueries({ queryKey: ['pages'] })
      qc.invalidateQueries({ queryKey: ['page', id] })
    },
  })
}

export function useResolveComment(pageId: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (b: { commentId: number; resolved: boolean }) => api<unknown>(`/rest/api/2/pages/${pageId}/comments/${b.commentId}/resolve`, { method: 'POST', body: JSON.stringify({ resolved: b.resolved }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['page-comments', pageId] }),
  })
}

export interface Publication {
  published: boolean
  canPublish: boolean
  block: 'workspace' | 'instance' | 'project' | 'servicedesk' | 'hidden' | null
  url: string | null
}

// under ['page', id] so that saving, moving, archiving and restricting the page refresh it
export function usePublication(pageId: number, enabled: boolean) {
  return useQuery({ queryKey: ['page', pageId, 'public'], enabled, retry: false, queryFn: () => api<Publication>(`/rest/api/2/pages/${pageId}/public`) })
}

export function useSetPublication(pageId: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (on: boolean) => api<Publication>(`/rest/api/2/pages/${pageId}/public`, { method: 'PUT', body: JSON.stringify({ public: on }) }),
    onSuccess: (data) => qc.setQueryData(['page', pageId, 'public'], data),
  })
}
