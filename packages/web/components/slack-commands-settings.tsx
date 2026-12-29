'use client'

import { useState } from 'react'
import { MessageSquare } from 'lucide-react'
import { useI18n } from '@/hooks/use-i18n'
import { toast } from './toast'
import { useSaveSlackAdmin, useSlackAdmin, useSlackLink, useSlackLinkCode, useSlackUnlink } from '@/hooks/use-slack-commands'

/** Admin: turn the /veqsio Slack command on and keep its signing secret. */
export function SlackCommandsAdminPanel() {
  const { tr } = useI18n()
  const { data } = useSlackAdmin()
  const save = useSaveSlackAdmin()
  const [secret, setSecret] = useState('')
  if (!data) return null
  const run = async (b: { enabled?: boolean; signingSecret?: string }, ok: string) => {
    try { await save.mutateAsync(b); setSecret(''); toast(ok, 'success') } catch (e: any) { toast(e?.message || tr('Failed to save'), 'error') }
  }
  return (
    <div className="space-y-3" data-testid="slack-commands-admin">
      <p className="text-body-sm text-[var(--text-secondary)]">{tr('Create a Slack app with a slash command /veqsio and this request URL, then paste the app’s signing secret. People link their Slack account from their profile.')} <code className="break-all">{data.commandUrl}</code></p>
      <label className="text-body-sm block">{tr('Signing secret')} {data.hasSecret && <span className="text-[var(--text-tertiary)]">({tr('saved, enter a new one to replace it')})</span>}
        <input className="veqsio-input mt-1 block w-full max-w-md" type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="veqsio-btn-secondary text-sm" disabled={!secret || save.isPending} onClick={() => run({ signingSecret: secret }, tr('Signing secret saved'))}>{tr('Save secret')}</button>
        <label className="flex items-center gap-2 text-body-sm"><input type="checkbox" checked={data.enabled} disabled={save.isPending || (!data.hasSecret && !secret)} onChange={(e) => run({ enabled: e.target.checked, ...(secret ? { signingSecret: secret } : {}) }, e.target.checked ? tr('Slack commands are on') : tr('Slack commands are off'))} />{tr('Allow the /veqsio command')}</label>
      </div>
    </div>
  )
}

/** Profile card: link your Slack account with a one-time code. Only shown once an administrator turned the command on. */
export function SlackLinkSettings() {
  const { tr } = useI18n()
  const { data } = useSlackLink()
  const makeCode = useSlackLinkCode()
  const unlink = useSlackUnlink()
  const [code, setCode] = useState('')
  if (!data?.available) return null
  return (
    <div className="veqsio-card" data-testid="slack-link-settings">
      <h2 className="text-heading-2 text-[var(--text-primary)] flex items-center gap-2"><MessageSquare className="w-5 h-5 text-[var(--text-tertiary)]" aria-hidden="true" />{tr('Slack')}</h2>
      <p className="text-body-sm text-[var(--text-secondary)] mt-1">{tr('Create and look up issues from Slack with /veqsio. Commands run with your own permissions.')}</p>
      {data.linked ? (
        <div className="mt-3 flex items-center gap-3 text-body-sm"><span>{tr('Your Slack account is linked.')}</span>
          <button type="button" className="text-caption text-[var(--error)] hover:underline" onClick={async () => { try { await unlink.mutateAsync(); setCode('') } catch (e: any) { toast(e?.message, 'error') } }}>{tr('Disconnect')}</button></div>
      ) : (
        <div className="mt-3 space-y-2 text-body-sm">
          <button type="button" className="veqsio-btn-secondary text-sm" disabled={makeCode.isPending} onClick={async () => { try { setCode((await makeCode.mutateAsync()).code) } catch (e: any) { toast(e?.message, 'error') } }}>{tr('Create a link code')}</button>
          {code && <p>{tr('In Slack run:')} <code>/veqsio link {code}</code> <span className="text-[var(--text-tertiary)]">({tr('valid for 10 minutes')})</span></p>}
        </div>
      )}
    </div>
  )
}
