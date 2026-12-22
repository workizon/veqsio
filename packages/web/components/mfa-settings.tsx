'use client'

import { useMemo, useState } from 'react'
import qrcode from 'qrcode-generator'
import { ShieldCheck, ShieldOff, Copy, Download } from 'lucide-react'
import { useI18n } from '@/hooks/use-i18n'
import { toast } from './toast'
import { useMfaStatus, useMfaSetup, useMfaEnable, useMfaRecoveryCodes, useMfaDisable, type MfaSetup } from '@/hooks/use-mfa'

/** Profile card: two-step sign-in with an authenticator app (TOTP) and recovery codes. */
export function MfaSettings() {
  const { tr } = useI18n()
  const { data: status, isLoading } = useMfaStatus()
  const setupM = useMfaSetup()
  const enableM = useMfaEnable()
  const codesM = useMfaRecoveryCodes()
  const disableM = useMfaDisable()

  const [setup, setSetup] = useState<MfaSetup | null>(null)
  const [code, setCode] = useState('')
  const [codes, setCodes] = useState<string[] | null>(null)
  const [mode, setMode] = useState<null | 'regenerate' | 'disable'>(null)
  const [password, setPassword] = useState('')

  const qrSrc = useMemo(() => {
    if (!setup) return null
    const qr = qrcode(0, 'M')
    qr.addData(setup.otpauthUri)
    qr.make()
    return qr.createDataURL(5, 8)
  }, [setup])

  if (isLoading || !status) return null

  const start = async () => {
    try { setSetup(await setupM.mutateAsync()); setCode('') } catch (e: any) { toast(e?.message || tr('Could not start the setup'), 'error') }
  }
  const enable = async () => {
    try {
      const r = await enableM.mutateAsync({ code, password })
      setCodes(r.recoveryCodes); setSetup(null); setCode(''); setPassword('')
      toast(tr('Two-step sign-in is on'), 'success')
    } catch (e: any) { toast(e?.message || tr('The password or the code is not valid'), 'error') }
  }
  const regenerate = async () => {
    try { const r = await codesM.mutateAsync({ code, password }); setCodes(r.recoveryCodes); setMode(null); setCode(''); setPassword('') }
    catch (e: any) { toast(e?.message || tr('The password or the code is not valid'), 'error') }
  }
  const disable = async () => {
    try { await disableM.mutateAsync({ password, code }); setMode(null); setCode(''); setPassword(''); toast(tr('Two-step sign-in is off'), 'success') }
    catch (e: any) { toast(e?.message || tr('The password or the code is not valid'), 'error') }
  }
  const copyCodes = async () => { try { await navigator.clipboard.writeText(codes!.join('\n')); toast(tr('Copied'), 'success') } catch { /* clipboard blocked */ } }
  const downloadCodes = () => {
    const url = URL.createObjectURL(new Blob([codes!.join('\n') + '\n'], { type: 'text/plain' }))
    const a = document.createElement('a'); a.href = url; a.download = 'recovery-codes.txt'; a.click(); URL.revokeObjectURL(url)
  }
  const codeInput = (
    <input
      type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={32}
      className="veqsio-input w-48" placeholder={tr('Code from the app')} aria-label={tr('Code from the app')}
      value={code} onChange={(e) => setCode(e.target.value)}
    />
  )

  return (
    <div className="veqsio-card" data-testid="mfa-settings">
      <h2 className="text-heading-2 text-[var(--text-primary)] flex items-center gap-2">
        {status.enabled ? <ShieldCheck className="w-5 h-5 text-green-600" /> : <ShieldOff className="w-5 h-5 text-[var(--text-tertiary)]" />}
        {tr('Two-step sign-in')}
      </h2>
      <p className="text-body-sm text-[var(--text-secondary)] mt-1">
        {tr('Besides your password, signing in needs a 6-digit code from an authenticator app on your phone.')}
      </p>

      {codes && (
        <div className="mt-4 rounded-lg border border-[var(--surface-3)] bg-[var(--surface-1)] p-4" role="alert">
          <p className="text-body-sm font-medium text-[var(--text-primary)]">{tr('Recovery codes')}</p>
          <p className="text-body-sm text-[var(--text-secondary)] mb-3">{tr('Keep these somewhere safe. Each works once if you lose your phone. They are shown only now.')}</p>
          <ul className="grid grid-cols-2 gap-x-6 gap-y-1 font-mono text-sm max-w-xs">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
          <div className="flex gap-2 mt-3">
            <button type="button" onClick={copyCodes} className="veqsio-btn-secondary flex items-center gap-1 text-xs"><Copy className="w-3.5 h-3.5" />{tr('Copy')}</button>
            <button type="button" onClick={downloadCodes} className="veqsio-btn-secondary flex items-center gap-1 text-xs"><Download className="w-3.5 h-3.5" />{tr('Download')}</button>
            <button type="button" onClick={() => setCodes(null)} className="veqsio-btn-primary text-xs">{tr('I saved them')}</button>
          </div>
        </div>
      )}

      {!status.enabled && !setup && (
        <button type="button" onClick={start} disabled={setupM.isPending} className="veqsio-btn-primary mt-4 disabled:opacity-60">{tr('Set up two-step sign-in')}</button>
      )}

      {!status.enabled && setup && (
        <div className="mt-4 space-y-3 max-w-md">
          <p className="text-body-sm text-[var(--text-secondary)]">
            {tr('1. In your authenticator app (Google Authenticator, Microsoft Authenticator, 1Password, Authy…) add an account: scan this code or enter the key.')}
          </p>
          {qrSrc && <img src={qrSrc} alt={tr('QR code for the authenticator app')} width={200} height={200} className="rounded border border-[var(--surface-3)] bg-white" data-testid="mfa-qr" />}
          <code className="block select-all break-all rounded bg-[var(--surface-1)] px-3 py-2 font-mono text-sm tracking-wider" data-testid="mfa-secret">
            {setup.secret.match(/.{1,4}/g)?.join(' ')}
          </code>
          <p className="text-body-sm text-[var(--text-secondary)]">
            {tr('On a phone you can also')} <a href={setup.otpauthUri} className="text-[var(--brand-500)] hover:underline">{tr('open it in the app directly')}</a>.
          </p>
          <p className="text-body-sm text-[var(--text-secondary)]">{tr('2. Enter the 6-digit code the app shows:')}</p>
          <div className="flex flex-wrap gap-2 items-center">
            {status.hasPassword && <input type="password" autoComplete="current-password" className="veqsio-input w-48" placeholder={tr('Password')} aria-label={tr('Password')} value={password} onChange={(e) => setPassword(e.target.value)} />}
            {codeInput}
            <button type="button" onClick={enable} disabled={enableM.isPending || code.trim().length < 6 || (status.hasPassword && !password)} className="veqsio-btn-primary disabled:opacity-60">{tr('Turn on')}</button>
            <button type="button" onClick={() => { setSetup(null); setCode(''); setPassword('') }} className="veqsio-btn-secondary">{tr('Cancel')}</button>
          </div>
        </div>
      )}

      {status.enabled && (
        <div className="mt-4 space-y-3">
          <p className="text-body-sm text-[var(--text-secondary)]">
            {tr('On.')} {tr('Unused recovery codes:')} <strong>{status.recoveryCodesLeft}</strong>
          </p>
          {mode === null && (
            <div className="flex gap-2">
              <button type="button" onClick={() => { setMode('regenerate'); setCode('') }} className="veqsio-btn-secondary">{tr('New recovery codes')}</button>
              <button type="button" onClick={() => { setMode('disable'); setCode(''); setPassword('') }} className="veqsio-btn-secondary">{tr('Turn off')}</button>
            </div>
          )}
          {mode === 'regenerate' && (
            <div className="flex flex-wrap gap-2 items-center">
              {status.hasPassword && <input type="password" autoComplete="current-password" className="veqsio-input w-48" placeholder={tr('Password')} aria-label={tr('Password')} value={password} onChange={(e) => setPassword(e.target.value)} />}
              {codeInput}
              <button type="button" onClick={regenerate} disabled={codesM.isPending || !code.trim() || (status.hasPassword && !password)} className="veqsio-btn-primary disabled:opacity-60">{tr('Create new codes')}</button>
              <button type="button" onClick={() => { setMode(null); setPassword('') }} className="veqsio-btn-secondary">{tr('Cancel')}</button>
            </div>
          )}
          {mode === 'disable' && (
            <div className="flex flex-wrap gap-2 items-center">
              <input type="password" autoComplete="current-password" className="veqsio-input w-48" placeholder={tr('Password')} aria-label={tr('Password')} value={password} onChange={(e) => setPassword(e.target.value)} />
              {codeInput}
              <button type="button" onClick={disable} disabled={disableM.isPending || !code.trim()} className="veqsio-btn-primary disabled:opacity-60">{tr('Turn off')}</button>
              <button type="button" onClick={() => setMode(null)} className="veqsio-btn-secondary">{tr('Cancel')}</button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
