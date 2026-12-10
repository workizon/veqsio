'use client'

import { useEffect, useState } from 'react'
import { useI18n } from '@/hooks/use-i18n'
import { toast } from '@/components/toast'
import { useUpdateEmailChannel, useTestSend, useDeskRequestTypes, type EmailChannel } from '@/hooks/use-servicedesk-email'

const looksLikeEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim())

/** Outgoing sender of a desk and the extra addresses that route inbound mail to request types (admin only; the API enforces it). */
export function SenderSettings({ deskId, channel }: { deskId: number; channel: EmailChannel }) {
  const { tr } = useI18n()
  const update = useUpdateEmailChannel(deskId)
  const test = useTestSend(deskId)
  const types = useDeskRequestTypes(deskId)
  const [fromName, setFromName] = useState(channel.fromName ?? '')
  const [fromAddress, setFromAddress] = useState(channel.fromAddress ?? '')
  const [own, setOwn] = useState(!!channel.smtp.host)
  const [host, setHost] = useState(channel.smtp.host)
  const [port, setPort] = useState(String(channel.smtp.port))
  const [tls, setTls] = useState(channel.smtp.tls ?? false)
  const [user, setUser] = useState(channel.smtp.user)
  const [password, setPassword] = useState('')
  const [routes, setRoutes] = useState(channel.routes)
  const [error, setError] = useState('')
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    setFromName(channel.fromName ?? ''); setFromAddress(channel.fromAddress ?? '')
    setOwn(!!channel.smtp.host); setHost(channel.smtp.host); setPort(String(channel.smtp.port)); setTls(channel.smtp.tls ?? false)
    setUser(channel.smtp.user); setPassword(''); setRoutes(channel.routes)
  }, [channel])

  const typeList = (types.data?.values ?? []).filter((t) => t.enabled)
  const mode = channel.senderMode
  const modeText = mode === 'own-smtp'
    ? tr('Mail of this desk leaves through its own mail server.')
    : mode === 'own-from'
      ? tr('Mail of this desk leaves through the instance mail server, with its own From address.')
      : tr('Mail of this desk uses the instance mail settings (the shared mailbox).')

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    if (fromAddress.trim() && !looksLikeEmail(fromAddress)) return setError(tr('Enter a valid email address'))
    if (own && (!host.trim() || !fromAddress.trim())) return setError(tr('An own mail server needs a host and a From address'))
    if (routes.some((r) => !looksLikeEmail(r.address) || !r.requestTypeId)) return setError(tr('Every alias needs a valid address and a request type'))
    try {
      await update.mutateAsync({
        fromAddress: fromAddress.trim() || null,
        fromName: fromName.trim() || null,
        smtp: own
          ? { host: host.trim(), port: Number(port) || 587, tls, user: user.trim() || null, ...(password ? { password } : {}) }
          : { host: null, user: null, password: null },
        routes: routes.map((r) => ({ address: r.address.trim().toLowerCase(), requestTypeId: r.requestTypeId })),
      })
      toast(tr('Sender settings saved'), 'success')
    } catch (err) {
      setError((err as Error).message)
    }
  }

  async function sendTest() {
    setTestResult(null)
    const r = await test.mutateAsync().catch((err: Error) => ({ ok: false, error: err.message }))
    setTestResult(r.ok ? { ok: true, text: tr('Test e-mail sent to your address.') } : { ok: false, text: r.error ?? '' })
  }

  const input = 'veqsio-input w-full'
  return (
    <section className="veqsio-card p-4 space-y-4" aria-labelledby="sender-h">
      <div>
        <h2 id="sender-h" className="text-heading-2">{tr('Sender and addresses')}</h2>
        <p className="text-sm text-[var(--text-secondary)]">
          {tr('By default all desks send through the instance mail server. Set a From address, or a whole mail server, to give this desk its own sender. Save before sending a test.')}
        </p>
        <p className="mt-1 text-sm font-medium" role="status">{modeText}</p>
      </div>
      <form onSubmit={save} noValidate className="space-y-4" aria-label={tr('Sender settings')}>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor="from-name" className="block font-medium text-body-sm">{tr('From name')}</label>
            <input id="from-name" className={input} placeholder="Acme Support" value={fromName} onChange={(e) => setFromName(e.target.value)} />
          </div>
          <div className="space-y-1">
            <label htmlFor="from-address" className="block font-medium text-body-sm">{tr('From address')}</label>
            <input id="from-address" className={input} placeholder={tr('support@example.com')} value={fromAddress} onChange={(e) => setFromAddress(e.target.value)} />
          </div>
        </div>

        <label className="flex items-center gap-2">
          <input type="checkbox" role="switch" checked={own} onChange={(e) => setOwn(e.target.checked)} />
          <span>{tr('Use an own mail server (SMTP) for this desk')}</span>
        </label>
        {own && (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1"><label htmlFor="smtp-host" className="block font-medium text-body-sm">{tr('SMTP host')}</label>
              <input id="smtp-host" className={input} placeholder="smtp.example.com" autoComplete="off" value={host} onChange={(e) => setHost(e.target.value)} /></div>
            <div className="space-y-1"><label htmlFor="smtp-port" className="block font-medium text-body-sm">{tr('Port')}</label>
              <input id="smtp-port" className={input} inputMode="numeric" value={port} onChange={(e) => setPort(e.target.value)} /></div>
            <div className="space-y-1"><label htmlFor="smtp-user" className="block font-medium text-body-sm">{tr('User')}</label>
              <input id="smtp-user" className={input} autoComplete="off" value={user} onChange={(e) => setUser(e.target.value)} /></div>
            <div className="space-y-1"><label htmlFor="smtp-pass" className="block font-medium text-body-sm">{tr('Password')}</label>
              <input id="smtp-pass" type="password" className={input} autoComplete="new-password"
                placeholder={channel.smtp.passwordSet ? tr('Stored, leave empty to keep') : ''} value={password} onChange={(e) => setPassword(e.target.value)} />
              <p className="text-caption text-[var(--text-tertiary)]">{tr('Stored encrypted and never shown again.')}</p></div>
            <label className="flex items-center gap-2 sm:col-span-2">
              <input type="checkbox" checked={tls} onChange={(e) => setTls(e.target.checked)} />
              <span>{tr('Use TLS (implicit, usually port 465)')}</span>
            </label>
          </div>
        )}

        <div className="space-y-2">
          <h3 className="font-medium">{tr('Extra addresses')}</h3>
          <p className="text-sm text-[var(--text-secondary)]">{tr('Mail sent to one of these addresses (they must reach the polled mailbox, e.g. as aliases) creates a request of the chosen type.')}</p>
          {routes.map((r, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <input aria-label={tr('Alias address')} className="veqsio-input w-64" placeholder={tr('billing@example.com')} value={r.address}
                onChange={(e) => setRoutes((rs) => rs.map((x, j) => (j === i ? { ...x, address: e.target.value } : x)))} />
              <select aria-label={tr('Request type')} className="veqsio-input" value={r.requestTypeId || ''}
                onChange={(e) => setRoutes((rs) => rs.map((x, j) => (j === i ? { ...x, requestTypeId: Number(e.target.value) } : x)))}>
                <option value="">{tr('Request type')}</option>
                {typeList.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
              <button type="button" className="veqsio-btn-secondary" onClick={() => setRoutes((rs) => rs.filter((_, j) => j !== i))}>{tr('Remove')}</button>
            </div>
          ))}
          <button type="button" className="veqsio-btn-secondary" onClick={() => setRoutes((rs) => [...rs, { address: '', requestTypeId: 0 }])}>{tr('Add address')}</button>
        </div>

        {error && <p role="alert" className="text-sm text-[var(--error)]">{error}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <button type="submit" className="veqsio-btn-primary" disabled={update.isPending}>{tr('Save')}</button>
          <button type="button" className="veqsio-btn-secondary" onClick={sendTest} disabled={test.isPending}>{test.isPending ? tr('Sending…') : tr('Send test e-mail')}</button>
        </div>
        {testResult && (
          <p role="status" className={`text-sm ${testResult.ok ? 'text-[var(--success)]' : 'text-[var(--error)]'}`}>
            {testResult.ok ? tr('Success.') : tr('Failed.')} {testResult.text}
          </p>
        )}
      </form>
    </section>
  )
}
