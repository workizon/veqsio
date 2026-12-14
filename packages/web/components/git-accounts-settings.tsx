'use client'

import { useState } from 'react'
import { GitBranch } from 'lucide-react'
import { useI18n } from '@/hooks/use-i18n'
import { toast } from './toast'
import { startScmOAuth, useDisconnectScm, useSaveScmToken, useScmAccounts, type OAuthProvider } from '@/hooks/use-scm-accounts'

const LABEL: Record<string, string> = { github: 'GitHub', gitlab: 'GitLab', gitea: 'Gitea', bitbucket: 'Bitbucket Cloud', bitbucket_server: 'Bitbucket Server' }

/** Profile card: your own Git accounts. "Create branch" on an issue then acts as you and falls back to the project token. */
export function GitAccountsSettings() {
  const { tr } = useI18n()
  const { data } = useScmAccounts()
  const save = useSaveScmToken()
  const disconnect = useDisconnectScm()
  const [provider, setProvider] = useState('github')
  const [baseUrl, setBaseUrl] = useState('')
  const [token, setToken] = useState('')
  if (!data) return null

  const needsUrl = provider === 'gitea' || provider === 'bitbucket_server'
  const selfHostable = provider !== 'bitbucket'
  const connect = async (p: OAuthProvider, b: string) => {
    try { window.location.href = (await startScmOAuth({ provider: p, baseUrl: b })).url } catch (e: any) { toast(e?.message || tr('Failed to connect'), 'error') }
  }
  const paste = async (e: React.FormEvent) => {
    e.preventDefault()
    try { await save.mutateAsync({ provider, baseUrl: baseUrl.trim(), token }); setToken(''); toast(tr('Git account saved'), 'success') } catch (err: any) { toast(err?.message || tr('Failed to save'), 'error') }
  }

  return (
    <div className="veqsio-card" data-testid="git-accounts-settings">
      <h2 className="text-heading-2 text-[var(--text-primary)] flex items-center gap-2">
        <GitBranch className="w-5 h-5 text-[var(--text-tertiary)]" aria-hidden="true" />
        {tr('Git accounts')}
      </h2>
      <p className="text-body-sm text-[var(--text-secondary)] mt-1">{tr('Connect your own account to create branches as yourself. Without one, the project token is used.')}</p>

      <ul className="mt-3 divide-y divide-[var(--border-subtle)] text-body-sm">
        {data.accounts.map((a) => (
          <li key={a.id} className="flex items-center gap-3 py-2">
            <span className="font-medium">{LABEL[a.provider] ?? a.provider}</span>
            <span className="flex-1 truncate text-[var(--text-secondary)]">{a.account ? `@${a.account}` : ''}{a.baseUrl ? ` · ${a.baseUrl}` : ''} · {a.kind === 'oauth' ? tr('signed in') : tr('access token')}</span>
            <button type="button" className="text-caption text-[var(--error)] hover:underline" onClick={() => disconnect.mutate(a.id)}>{tr('Disconnect')}</button>
          </li>
        ))}
        {data.accounts.length === 0 && <li className="py-2 text-[var(--text-tertiary)]">{tr('No Git accounts connected.')}</li>}
      </ul>

      {data.oauthApps.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {data.oauthApps.map((a) => (
            <button key={`${a.provider}${a.baseUrl}`} type="button" className="veqsio-btn-secondary text-sm" onClick={() => connect(a.provider, a.baseUrl)}>
              {tr('Sign in with')} {LABEL[a.provider]}{a.baseUrl ? ` (${a.baseUrl.replace(/^https?:\/\//, '')})` : ''}
            </button>
          ))}
        </div>
      )}

      <form onSubmit={paste} className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="text-body-sm">{tr('Provider')}
          <select className="veqsio-input mt-1" value={provider} onChange={(e) => setProvider(e.target.value)}>
            {Object.keys(LABEL).map((p) => <option key={p} value={p}>{LABEL[p]}</option>)}
          </select>
        </label>
        {selfHostable && (
          <label className="text-body-sm">{tr('Server URL')} {needsUrl ? tr('(required)') : tr('(self-hosted only)')}
            <input className="veqsio-input mt-1" type="url" required={needsUrl} value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://git.example.com" />
          </label>
        )}
        <label className="text-body-sm sm:col-span-2">{tr('Personal access token')}
          <input className="veqsio-input mt-1" type="password" autoComplete="off" required minLength={8} value={token} onChange={(e) => setToken(e.target.value)} />
        </label>
        <div className="sm:col-span-2"><button type="submit" className="veqsio-btn-primary text-sm" disabled={save.isPending}>{tr('Save token')}</button></div>
      </form>
    </div>
  )
}
