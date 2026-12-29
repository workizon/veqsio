import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

async function api<T>(url: string, options?: RequestInit): Promise<T> {
  // a FormData body brings its own multipart content type
  const json = typeof options?.body === 'string' ? { 'Content-Type': 'application/json' } : undefined
  const res = await fetch(url, { ...options, credentials: 'include', headers: json })
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    throw new Error(data.errorMessages?.join(', ') || res.statusText)
  }
  return res.json()
}

/* ---------- file attachments ---------- */

export interface PageAttachment {
  id: number; filename: string; size: number; mimeType: string; createdAt: string
  author: { id: number; displayName: string | null } | null; url: string
}

const filesKey = (pageId: number) => ['page-attachments', pageId]

export function usePageAttachments(pageId: number) {
  return useQuery({ queryKey: filesKey(pageId), queryFn: () => api<{ attachments: PageAttachment[]; maxBytes: number }>(`/rest/api/2/pages/${pageId}/attachments`) })
}

export function usePageAttachmentActions(pageId: number) {
  const qc = useQueryClient()
  const done = () => qc.invalidateQueries({ queryKey: filesKey(pageId) })
  return {
    upload: useMutation({
      mutationFn: (file: File) => {
        const form = new FormData()
        form.append('file', file)
        return api<PageAttachment>(`/rest/api/2/pages/${pageId}/attachments`, { method: 'POST', body: form })
      },
      onSettled: done,
    }),
    remove: useMutation({
      mutationFn: (id: number) => api<unknown>(`/rest/api/2/pages/${pageId}/attachments/${id}`, { method: 'DELETE' }),
      onSettled: done,
    }),
  }
}

/* ---------- templates saved by users ---------- */

export interface PageTemplate { id: number; name: string; description: string; body: string; projectKey: string | null; canManage: boolean }
export interface PageTemplateList { templates: PageTemplate[]; canCreate: { workspace: boolean; project: boolean } }

/** `scope`: a project key, or null for the workspace. A project also gets the workspace templates. */
export function usePageTemplates(scope: string | null) {
  return useQuery({
    queryKey: ['page-templates', scope ?? '__workspace'],
    queryFn: () => api<PageTemplateList>(`/rest/api/2/pages/templates${scope ? `?project=${encodeURIComponent(scope)}` : ''}`),
  })
}

export function usePageTemplateActions() {
  const qc = useQueryClient()
  const done = () => qc.invalidateQueries({ queryKey: ['page-templates'] })
  return {
    create: useMutation({
      mutationFn: (b: { name: string; description: string; body: string; projectKey: string | null }) => api<PageTemplate>('/rest/api/2/pages/templates', { method: 'POST', body: JSON.stringify(b) }),
      onSuccess: done,
    }),
    update: useMutation({
      mutationFn: ({ id, ...b }: { id: number; name: string; description: string; body: string }) => api<PageTemplate>(`/rest/api/2/pages/templates/${id}`, { method: 'PUT', body: JSON.stringify(b) }),
      onSuccess: done,
    }),
    remove: useMutation({
      mutationFn: (id: number) => api<unknown>(`/rest/api/2/pages/templates/${id}`, { method: 'DELETE' }),
      onSuccess: done,
    }),
  }
}
