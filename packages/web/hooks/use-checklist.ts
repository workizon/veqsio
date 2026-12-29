import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

export interface Person { id: number; displayName: string; avatarUrl?: string | null }
export interface ChecklistItem { id: number; text: string; required: boolean; done: boolean; doneAt: string | null; doneBy: Person | null; assignee: Person | null; canToggle: boolean }
export interface Checklist { canEdit: boolean; progress: { done: number; total: number; requiredOpen: number }; items: ChecklistItem[] }
export interface ChecklistTemplate { id: number; name: string; global: boolean; items: Array<{ text: string; required: boolean }> }
export interface ChecklistTemplates { templates: ChecklistTemplate[]; canManageProject: boolean; canManageGlobal: boolean }

async function api<T>(url: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(url, { method, credentials: 'include', ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) })
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    throw new Error(data.errorMessages?.[0] || `HTTP ${res.status}`)
  }
  return res.json()
}

const base = (issueKey: string) => `/rest/api/2/issue/${encodeURIComponent(issueKey)}/checklist`
const listKey = (issueKey: string) => ['issue', issueKey, 'checklist']
const templatesKey = (projectKey: string) => ['checklist-templates', projectKey]

export function useChecklist(issueKey: string, enabled: boolean) {
  return useQuery({ queryKey: listKey(issueKey), queryFn: () => api<Checklist>(base(issueKey)), enabled, retry: false })
}

export type ChecklistChange =
  | { type: 'add'; text: string }
  | { type: 'update'; id: number; patch: { text?: string; required?: boolean; assigneeId?: number | null; done?: boolean } }
  | { type: 'remove'; id: number }
  | { type: 'order'; ids: number[] }
  | { type: 'apply'; templateId: number }

/** Every change answers with the whole list, which replaces the cached one. */
export function useChecklistChange(issueKey: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (c: ChecklistChange) => {
      const url = base(issueKey)
      if (c.type === 'add') return api<Checklist>(url, 'POST', { text: c.text })
      if (c.type === 'update') return api<Checklist>(`${url}/${c.id}`, 'PUT', c.patch)
      if (c.type === 'remove') return api<Checklist>(`${url}/${c.id}`, 'DELETE')
      if (c.type === 'order') return api<Checklist>(`${url}/order`, 'PUT', { ids: c.ids })
      return api<Checklist>(`${url}/apply`, 'POST', { templateId: c.templateId })
    },
    onSuccess: (data) => qc.setQueryData(listKey(issueKey), data),
    onError: () => qc.invalidateQueries({ queryKey: listKey(issueKey) }),
  })
}

export function useChecklistTemplates(projectKey: string, enabled: boolean) {
  return useQuery({ queryKey: templatesKey(projectKey), queryFn: () => api<ChecklistTemplates>(`/rest/api/2/project/${encodeURIComponent(projectKey)}/checklist-template`), enabled, retry: false })
}

export function useTemplateChange(projectKey: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (c: { type: 'save'; id?: number; name: string; items: ChecklistTemplate['items']; global?: boolean } | { type: 'delete'; id: number }) => {
      if (c.type === 'delete') return api<unknown>(`/rest/api/2/checklist-template/${c.id}`, 'DELETE')
      const data = { name: c.name, items: c.items, ...(c.id ? {} : { global: !!c.global }) }
      return c.id
        ? api<unknown>(`/rest/api/2/checklist-template/${c.id}`, 'PUT', data)
        : api<unknown>(`/rest/api/2/project/${encodeURIComponent(projectKey)}/checklist-template`, 'POST', data)
    },
    // an instance-wide template shows in every project
    onSuccess: () => qc.invalidateQueries({ queryKey: ['checklist-templates'] }),
  })
}
