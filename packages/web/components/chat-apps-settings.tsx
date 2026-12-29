'use client'

import { useState } from 'react'
import { MessageSquare } from 'lucide-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useI18n } from '@/hooks/use-i18n'
import { toast } from './toast'

async function api<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...options, credentials: 'include', headers: { 'Content-Type': 'application/json' } })
  if (!res.ok) {
    let msg = res.statusText
    try { msg = (await res.json()).errorMessages?.join(', ') || msg } catch {}
    throw new Error(msg)
  }
  return res.json()
}

interface Admin {
  slack: { hasBotToken: boolean; eventsUrl: string; manifest: unknown }
  teams: { enabled: boolean; appId: string; tenantId: string; hasSecret: boolean; messagingUrl: string }
}
interface Patch { slackBotToken?: string; teams?: { enabled?: boolean; appId?: string; tenantId?: string; clientSecret?: string } }
const ADMIN = ['chat-apps-admin']
const MINE = ['teams-link']

/** Admin: Slack app (manifest, bot token for link previews) and the Microsoft Teams bot. */
export function ChatAppsAdminPanel() {
  const { tr } = useI18n()
  const qc = useQueryClient()
  const { data } = useQuery({ queryKey: ADMIN, queryFn: () => api<Admin>('/rest/api/2/admin/chat-apps') })
  const save = useMutation({ mutationFn: (b: Patch) => api<Admin>('/rest/api/2/admin/chat-apps', { method: 'PUT', body: JSON.stringify(b) }), onSuccess: () => { qc.invalidateQueries({ queryKey: ADMIN }); qc.invalidateQueries({ queryKey: MINE }) } })
  const [token, setToken] = useState('')
  const [form, setForm] = useState<{ appId?: string; tenantId?: string; clientSecret?: string }>({})
  if (!data) return null
  const run = async (b: Patch) => {
    try { await save.mutateAsync(b); setToken(''); setForm({}); toast(tr('Saved'), 'success') } catch (e: any) { toast(e?.message || tr('Failed to save'), 'error') }
  }
  const t = data.teams
  const filled = Object.fromEntries(Object.entries(form).filter(([, v]) => v)) as Patch['teams']
  const field = (label: string, key: 'appId' | 'tenantId' | 'clientSecret', value: string, secret = false) => (
    <label className="text-body-sm block">{label} {secret && t.hasSecret && <span className="text-[var(--text-tertiary)]">({tr('saved, enter a new one to replace it')})</span>}
      <input className="veqsio-input mt-1 block w-full max-w-md" type={secret ? 'password' : 'text'} autoComplete="off" value={value} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    </label>
  )
  return (
    <div className="space-y-4" data-testid="chat-apps-admin">
      <div className="space-y-2">
        <p className="text-body-sm text-[var(--text-secondary)]">{tr('Create the Slack app from this manifest, save its signing secret above and its bot token here (needed for link previews).')}</p>
        <details className="text-body-sm"><summary className="cursor-pointer">{tr('Slack app manifest')}</summary>
          <pre className="mt-2 overflow-x-auto text-caption">{JSON.stringify(data.slack.manifest, null, 2)}</pre>
          <button type="button" className="veqsio-btn-secondary text-sm" onClick={async () => { await navigator.clipboard.writeText(JSON.stringify(data.slack.manifest, null, 2)); toast(tr('Copied'), 'success') }}>{tr('Copy')}</button>
        </details>
        <label className="text-body-sm block">{tr('Bot token')} {data.slack.hasBotToken && <span className="text-[var(--text-tertiary)]">({tr('saved, enter a new one to replace it')})</span>}
          <input className="veqsio-input mt-1 block w-full max-w-md" type="password" autoComplete="off" placeholder="xoxb-" value={token} onChange={(e) => setToken(e.target.value)} />
        </label>
        <button type="button" className="veqsio-btn-secondary text-sm" disabled={!token || save.isPending} onClick={() => run({ slackBotToken: token })}>{tr('Save')}</button>
      </div>
      <div className="space-y-2">
        <h3 className="text-heading-3">Microsoft Teams</h3>
        <p className="text-body-sm text-[var(--text-secondary)]">{tr('Register a bot in Azure with this messaging endpoint, then build the Teams app package (examples/chat-apps).')} <code className="break-all">{t.messagingUrl}</code></p>
        {field(tr('Bot (application) ID'), 'appId', form.appId ?? t.appId)}
        {field(tr('Tenant ID'), 'tenantId', form.tenantId ?? t.tenantId)}
        {field(tr('Client secret'), 'clientSecret', form.clientSecret ?? '', true)}
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="veqsio-btn-secondary text-sm" disabled={!Object.keys(filled ?? {}).length || save.isPending} onClick={() => run({ teams: filled })}>{tr('Save')}</button>
          <label className="flex items-center gap-2 text-body-sm"><input type="checkbox" checked={t.enabled} disabled={save.isPending} onChange={(e) => run({ teams: { ...filled, enabled: e.target.checked } })} />{tr('Allow the Teams app')}</label>
        </div>
      </div>
    </div>
  )
}

/** Profile card: link your Teams account with a one-time code. Only shown once an administrator set the app up. */
export function TeamsLinkSettings() {
  const { tr } = useI18n()
  const qc = useQueryClient()
  const { data } = useQuery({ queryKey: MINE, queryFn: () => api<{ available: boolean; linked: boolean }>('/rest/api/2/user/teams-link') })
  const [code, setCode] = useState('')
  if (!data?.available) return null
  return (
    <div className="veqsio-card" data-testid="teams-link-settings">
      <h2 className="text-heading-2 text-[var(--text-primary)] flex items-center gap-2"><MessageSquare className="w-5 h-5 text-[var(--text-tertiary)]" aria-hidden="true" />Microsoft Teams</h2>
      <p className="text-body-sm text-[var(--text-secondary)] mt-1">{tr('Work with issues from Teams. Commands run with your own permissions.')}</p>
      {data.linked ? (
        <div className="mt-3 flex items-center gap-3 text-body-sm"><span>{tr('Your Teams account is linked.')}</span>
          <button type="button" className="text-caption text-[var(--error)] hover:underline" onClick={async () => { try { await api('/rest/api/2/user/teams-link', { method: 'DELETE' }); setCode(''); qc.invalidateQueries({ queryKey: MINE }) } catch (e: any) { toast(e?.message, 'error') } }}>{tr('Disconnect')}</button></div>
      ) : (
        <div className="mt-3 space-y-2 text-body-sm">
          <button type="button" className="veqsio-btn-secondary text-sm" onClick={async () => { try { setCode((await api<{ code: string }>('/rest/api/2/user/teams-link-code', { method: 'POST' })).code) } catch (e: any) { toast(e?.message, 'error') } }}>{tr('Create a link code')}</button>
          {code && <p>{tr('Send this to the Veqsio bot in a 1:1 chat:')} <code>link {code}</code> <span className="text-[var(--text-tertiary)]">({tr('valid for 10 minutes')})</span></p>}
        </div>
      )}
    </div>
  )
}
