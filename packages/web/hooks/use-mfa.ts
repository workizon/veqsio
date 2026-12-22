import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'

async function fetchJson<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...options, credentials: 'include' })
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    throw new Error(data.errorMessages?.[0] || `HTTP ${res.status}`)
  }
  return res.json()
}

const post = (body?: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
})

export interface MfaStatus { enabled: boolean; recoveryCodesLeft: number; enabledAt: string | null; hasPassword: boolean }
export interface MfaSetup { secret: string; otpauthUri: string }

export function useMfaStatus() {
  return useQuery({ queryKey: ['mfa'], queryFn: () => fetchJson<MfaStatus>('/rest/auth/1/mfa') })
}

export function useMfaSetup() {
  return useMutation({ mutationFn: () => fetchJson<MfaSetup>('/rest/auth/1/mfa/setup', post()) })
}

export function useMfaEnable() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (v: { code: string; password: string }) => fetchJson<{ recoveryCodes: string[] }>('/rest/auth/1/mfa/enable', post(v)),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['mfa'] }),
  })
}

export function useMfaRecoveryCodes() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (v: { code: string; password: string }) => fetchJson<{ recoveryCodes: string[] }>('/rest/auth/1/mfa/recovery-codes', post(v)),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['mfa'] }),
  })
}

export function useMfaDisable() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (v: { password: string; code: string }) => fetchJson<unknown>('/rest/auth/1/mfa/disable', post(v)),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['mfa'] }),
  })
}
