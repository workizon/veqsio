import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

export type OAuthProvider = 'github' | 'gitlab' | 'gitea' | 'bitbucket'
export interface ScmAccount { id: number; provider: string; baseUrl: string; kind: 'oauth' | 'pat'; account: string | null; createdAt: string }
export interface ScmAccounts { accounts: ScmAccount[]; oauthApps: Array<{ provider: OAuthProvider; baseUrl: string }> }
export interface ScmOauthApps { redirectUri: string; apps: Array<{ id: number; provider: OAuthProvider; baseUrl: string; clientId: string }> }

async function api<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...options, credentials: 'include', headers: { 'Content-Type': 'application/json', ...(options?.headers ?? {}) } })
  if (!res.ok) {
    let msg = res.statusText
    try { msg = (await res.json()).errorMessages?.join(', ') || msg } catch {}
    throw Object.assign(new Error(msg), { status: res.status })
  }
  return res.json()
}

const MINE = ['scm-accounts']
const APPS = ['scm-oauth-apps']

export const useScmAccounts = () => useQuery({ queryKey: MINE, queryFn: () => api<ScmAccounts>('/rest/api/2/user/scm-accounts') })

export function useSaveScmToken() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: (b: { provider: string; baseUrl?: string; token: string }) => api('/rest/api/2/user/scm-accounts/token', { method: 'POST', body: JSON.stringify(b) }), onSuccess: () => qc.invalidateQueries({ queryKey: MINE }) })
}

export function useDisconnectScm() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: (id: number) => api(`/rest/api/2/user/scm-accounts/${id}`, { method: 'DELETE' }), onSuccess: () => qc.invalidateQueries({ queryKey: MINE }) })
}

export const startScmOAuth = (b: { provider: OAuthProvider; baseUrl?: string }) =>
  api<{ url: string }>('/rest/api/2/user/scm-accounts/oauth/start', { method: 'POST', body: JSON.stringify(b) })

export const useScmOauthApps = () => useQuery({ queryKey: APPS, queryFn: () => api<ScmOauthApps>('/rest/api/2/admin/scm-oauth-apps') })

export function useSaveScmOauthApp() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: (b: { provider: OAuthProvider; baseUrl?: string; clientId: string; clientSecret: string }) => api('/rest/api/2/admin/scm-oauth-apps', { method: 'PUT', body: JSON.stringify(b) }), onSuccess: () => qc.invalidateQueries({ queryKey: APPS }) })
}

export function useDeleteScmOauthApp() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: (id: number) => api(`/rest/api/2/admin/scm-oauth-apps/${id}`, { method: 'DELETE' }), onSuccess: () => qc.invalidateQueries({ queryKey: APPS }) })
}
