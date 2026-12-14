import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

export interface WebLink {
  id: number
  url: string
  title: string | null
  provider: 'confluence' | 'google' | 'figma' | 'generic'
  kind: string
  product: string
  label: string
  host: string
  createdAt: string
}

async function api<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...options, credentials: 'include', headers: { 'Content-Type': 'application/json', ...(options?.headers ?? {}) } })
  if (!res.ok) {
    let msg = res.statusText
    try { msg = (await res.json()).errorMessages?.join(', ') || msg } catch {}
    throw Object.assign(new Error(msg), { status: res.status })
  }
  return res.json()
}

const key = (issueKey: string) => ['web-links', issueKey]

export function useWebLinks(issueKey: string) {
  return useQuery({ queryKey: key(issueKey), queryFn: async () => (await api<{ values: WebLink[] }>(`/rest/api/2/issue/${encodeURIComponent(issueKey)}/weblink`)).values })
}

export function useAddWebLink(issueKey: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: { url: string; title?: string }) => api<WebLink>(`/rest/api/2/issue/${encodeURIComponent(issueKey)}/weblink`, { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: key(issueKey) }),
  })
}

export function useRemoveWebLink(issueKey: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => api<unknown>(`/rest/api/2/issue/${encodeURIComponent(issueKey)}/weblink/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: key(issueKey) }),
  })
}
