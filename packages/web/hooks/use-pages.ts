import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { PageSummary } from '@/lib/pages'

async function api<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...options, credentials: 'include', headers: { 'Content-Type': 'application/json', ...(options?.headers ?? {}) } })
  if (!res.ok) {
    let data: any = {}
    try { data = await res.json() } catch {}
    throw Object.assign(new Error(data.errorMessages?.join(', ') || res.statusText), { status: res.status, currentVersion: data.currentVersion as number | undefined })
  }
  return res.json()
}

/** Uploads a picture pasted into a page or one of its comments; returns the Markdown-ready, access-checked address. */
export async function uploadPageImage(pageId: number, file: File): Promise<{ url: string; name: string }> {
  const form = new FormData()
  form.append('file', file)
  const res = await fetch(`/rest/api/2/pages/${pageId}/images`, { method: 'POST', credentials: 'include', body: form })
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    throw new Error(data.errorMessages?.[0] || `Upload failed (HTTP ${res.status})`)
  }
  return res.json()
}

export interface PageDetail extends PageSummary {
  body: string
  projectName: string | null
  ancestors: Array<{ id: number; title: string }>
  linkedIssues: Array<{ id: number; issueKey: string; summary: string; status: string | null; quote: string | null; createdAt: string }>
  permissions: { canEdit: boolean; canLock: boolean; canComment: boolean; canModerate: boolean; canManageRestrictions?: boolean }
  /** the page has a view and/or an edit restriction (who is named is only returned to people who may change it) */
  restricted?: { view: boolean; edit: boolean }
}
export interface PageVersionRow {
  version: number; title: string; author: { id: number; displayName: string | null } | null
  added: number; removed: number; restoredFrom: number | null; createdAt: string; size: number
}
export type HunkItem = { type: 'eq' | 'add' | 'del'; text: string } | { type: 'skip'; count: number }
export interface PageVersionDetail {
  version: number; title: string; body: string; createdAt: string; restoredFrom: number | null; isCurrent: boolean
  compared: string; titleChanged: { from: string; to: string } | null; summary: { added: number; removed: number }; diff: HunkItem[]
}
export interface PageComment {
  id: number; parentId: number | null; body: string; quote: string | null; createdAt: string; updatedAt: string
  anchorPrefix?: string | null; anchorSuffix?: string | null; resolvedAt?: string | null
  author: { id: number; displayName: string | null } | null; canEdit: boolean; canDelete: boolean
}
export interface PageSearchHit { id: number; title: string; projectKey: string | null; updatedAt: string; snippet: string }

/** `scope`: a project key, or null for the workspace pages. */
export const pagesKey = (scope: string | null, archived = false) => ['pages', scope ?? '__workspace', archived]
const q = encodeURIComponent

export function usePages(scope: string | null, archived = false) {
  const url = scope ? `/rest/api/2/pages?project=${q(scope)}` : '/rest/api/2/pages?workspace=true'
  return useQuery({ queryKey: pagesKey(scope, archived), queryFn: () => api<{ pages: PageSummary[] }>(`${url}${archived ? '&archived=true' : ''}`).then((r) => r.pages) })
}

export function usePage(id: number | null) {
  return useQuery({ queryKey: ['page', id], enabled: id !== null, queryFn: () => api<PageDetail>(`/rest/api/2/pages/${id}`), retry: false })
}

export function usePageSearch(text: string, project?: string | null) {
  const term = text.trim()
  return useQuery({
    queryKey: ['page-search', term, project ?? null],
    enabled: term.length >= 2,
    queryFn: () => api<{ results: PageSearchHit[] }>(`/rest/api/2/pages/search?q=${q(term)}${project ? `&project=${q(project)}` : ''}`).then((r) => r.results),
    staleTime: 15_000,
  })
}

function useInvalidate() {
  const qc = useQueryClient()
  return (id?: number) => {
    qc.invalidateQueries({ queryKey: ['pages'] })
    qc.invalidateQueries({ queryKey: ['page-search'] })
    if (id !== undefined) {
      qc.invalidateQueries({ queryKey: ['page', id] })
      qc.invalidateQueries({ queryKey: ['page-versions', id] })
    }
  }
}

export function useCreatePage() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (body: { title: string; body?: string; parentId?: number | null; projectKey?: string | null }) =>
      api<{ id: number }>('/rest/api/2/pages', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => invalidate(),
  })
}

export function useUpdatePage(id: number) {
  const invalidate = useInvalidate()
  return useMutation({
    // collabEpoch: the save comes from that live editing session (see components/pages/page-editor.tsx)
    mutationFn: ({ collabEpoch, ...body }: { title?: string; body?: string; locked?: boolean; expectedVersion?: number; collabEpoch?: string }) =>
      api<{ id: number; version: number; changed: boolean }>(`/rest/api/2/pages/${id}`, { method: 'PUT', body: JSON.stringify(body), headers: collabEpoch ? { 'X-Collab-Epoch': collabEpoch } : undefined }),
    onSuccess: () => invalidate(id),
  })
}

export function useMovePage(id: number) {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (body: { parentId: number | null; index?: number }) => api<unknown>(`/rest/api/2/pages/${id}/move`, { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => invalidate(id),
  })
}

export function useArchivePage(id: number) {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (archive: boolean) => api<unknown>(`/rest/api/2/pages/${id}/${archive ? 'archive' : 'unarchive'}`, { method: 'POST' }),
    onSuccess: () => invalidate(id),
  })
}

export function usePageVersions(id: number, enabled = true) {
  return useQuery({ queryKey: ['page-versions', id], enabled, queryFn: () => api<{ current: number; versions: PageVersionRow[] }>(`/rest/api/2/pages/${id}/versions`) })
}

export function usePageVersion(id: number, version: number | null, compare: 'previous' | 'current') {
  return useQuery({
    queryKey: ['page-version', id, version, compare],
    enabled: version !== null,
    queryFn: () => api<PageVersionDetail>(`/rest/api/2/pages/${id}/versions/${version}${compare === 'current' ? '?compare=current' : ''}`),
  })
}

export function useRestoreVersion(id: number) {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (version: number) => api<{ version: number; changed: boolean }>(`/rest/api/2/pages/${id}/versions/${version}/restore`, { method: 'POST' }),
    onSuccess: () => invalidate(id),
  })
}

export function usePageComments(id: number) {
  return useQuery({ queryKey: ['page-comments', id], queryFn: () => api<{ comments: PageComment[] }>(`/rest/api/2/pages/${id}/comments`).then((r) => r.comments) })
}

export function usePageCommentActions(id: number) {
  const qc = useQueryClient()
  const done = () => qc.invalidateQueries({ queryKey: ['page-comments', id] })
  return {
    add: useMutation({
      mutationFn: (b: { body: string; parentId?: number | null; quote?: string | null; anchorPrefix?: string | null; anchorSuffix?: string | null }) => api<unknown>(`/rest/api/2/pages/${id}/comments`, { method: 'POST', body: JSON.stringify(b) }),
      // commenting starts watching the page
      onSuccess: () => { done(); qc.invalidateQueries({ queryKey: ['page-watch', id] }) },
    }),
    edit: useMutation({
      mutationFn: (b: { commentId: number; body: string }) => api<unknown>(`/rest/api/2/pages/${id}/comments/${b.commentId}`, { method: 'PUT', body: JSON.stringify({ body: b.body }) }),
      onSuccess: done,
    }),
    remove: useMutation({
      mutationFn: (commentId: number) => api<unknown>(`/rest/api/2/pages/${id}/comments/${commentId}`, { method: 'DELETE' }),
      onSuccess: done,
    }),
  }
}

export function useConvertToIssue(id: number) {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (b: { projectKey: string; text: string; summary?: string; issueTypeId?: number }) =>
      api<{ issue: { id: number; key: string } }>(`/rest/api/2/pages/${id}/convert-to-issue`, { method: 'POST', body: JSON.stringify(b) }),
    onSuccess: () => invalidate(id),
  })
}

export interface RestrictionSubject { type: 'user' | 'group'; id: number; name?: string | null }
/** A page above this one that carries a restriction; it applies to this page too. */
export interface InheritedRestriction { id: number; title: string; view: boolean; edit: boolean }
export interface PageRestrictions { view: RestrictionSubject[]; edit: RestrictionSubject[]; inherited: InheritedRestriction[]; canManage: boolean }

/** Named restrictions of a page; only people who may change them get the lists. */
export function usePageRestrictions(id: number, enabled = true) {
  return useQuery({
    queryKey: ['page-restrictions', id], enabled, retry: false,
    queryFn: () => api<Partial<PageRestrictions>>(`/rest/api/2/pages/${id}/restrictions`).then((r) => ({ view: r.view ?? [], edit: r.edit ?? [], inherited: r.inherited ?? [], canManage: Boolean(r.canManage) })),
  })
}

export function useSetPageRestrictions(id: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: { view: Array<Pick<RestrictionSubject, 'type' | 'id'>>; edit: Array<Pick<RestrictionSubject, 'type' | 'id'>> }) =>
      api<unknown>(`/rest/api/2/pages/${id}/restrictions`, { method: 'PUT', body: JSON.stringify(body) }),
    onSuccess: () => {
      // Hiding or showing a page changes the tree, the search and the page itself.
      qc.invalidateQueries({ queryKey: ['page-restrictions', id] })
      qc.invalidateQueries({ queryKey: ['pages'] })
      qc.invalidateQueries({ queryKey: ['page-search'] })
      qc.invalidateQueries({ queryKey: ['page', id] })
    },
  })
}
