'use client'

import { useState } from 'react'
import { useI18n } from '@/hooks/use-i18n'
import { toast } from './toast'
import { confirmDialog } from './dialogs'
import { useDeleteScmOauthApp, useSaveScmOauthApp, useScmOauthApps, type OAuthProvider } from '@/hooks/use-scm-accounts'

const LABEL: Record<OAuthProvider, string> = { github: 'GitHub', gitlab: 'GitLab', gitea: 'Gitea', bitbucket: 'Bitbucket Cloud' }

/** Admin: OAuth apps registered at the Git providers, so people can sign in to their own Git accounts. */
export function GitOauthAppsPanel() {
  const { tr } = useI18n()
  const { data } = useScmOauthApps()
  const save = useSaveScmOauthApp()
  const del = useDeleteScmOauthApp()
  const [provider, setProvider] = useState<OAuthProvider>('github')
  const [baseUrl, setBaseUrl] = useState('')
  const [clientId, setClientId] = useState('')
  const [secret, setSecret] = useState('')
  if (!data) return null
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    try { await save.mutateAsync({ provider, baseUrl: baseUrl.trim(), clientId: clientId.trim(), clientSecret: secret }); setSecret(''); setClientId(''); toast(tr('OAuth app saved'), 'success') } catch (err: any) { toast(err?.message || tr('Failed to save'), 'error') }
  }
  return (
    <div className="space-y-3" data-testid="git-oauth-apps">
      <p className="text-body-sm text-[var(--text-secondary)]">{tr('Register an OAuth application at your Git provider with this callback address, then enter its client id and secret here.')} <code className="break-all">{data.redirectUri}</code></p>
      <ul className="divide-y divide-[var(--surface-3)] text-body-sm">
        {data.apps.map((a) => (
          <li key={a.id} className="flex items-center gap-3 py-2">
            <span className="font-medium">{LABEL[a.provider]}</span>
            <span className="flex-1 truncate text-[var(--text-secondary)]">{a.baseUrl || tr('public service')} · {a.clientId}</span>
            <button type="button" className="text-caption text-[var(--error)] hover:underline" onClick={async () => { if (await confirmDialog(tr('Remove this OAuth app? People connected through it keep their tokens until they expire.'))) del.mutate(a.id) }}>{tr('Remove')}</button>
          </li>
        ))}
      </ul>
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <label className="text-body-sm">{tr('Provider')}
          <select className="veqsio-input mt-1 block w-full max-w-md" value={provider} onChange={(e) => setProvider(e.target.value as OAuthProvider)}>
            {(Object.keys(LABEL) as OAuthProvider[]).map((p) => <option key={p} value={p}>{LABEL[p]}</option>)}
          </select>
        </label>
        {provider !== 'bitbucket' && (
          <label className="text-body-sm">{tr('Server URL')} {provider === 'gitea' ? tr('(required)') : tr('(self-hosted only)')}
            <input className="veqsio-input mt-1 block w-full max-w-md" type="url" required={provider === 'gitea'} value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://git.example.com" />
          </label>
        )}
        <label className="text-body-sm">{tr('Client id')}<input className="veqsio-input mt-1 block w-full max-w-md" required value={clientId} onChange={(e) => setClientId(e.target.value)} /></label>
        <label className="text-body-sm">{tr('Client secret')}<input className="veqsio-input mt-1 block w-full max-w-md" type="password" autoComplete="off" required value={secret} onChange={(e) => setSecret(e.target.value)} /></label>
        <div className="sm:col-span-2"><button type="submit" className="veqsio-btn-primary text-sm" disabled={save.isPending}>{tr('Save')}</button></div>
      </form>
    </div>
  )
}
