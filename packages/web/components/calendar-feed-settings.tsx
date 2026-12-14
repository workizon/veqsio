'use client'

import { useState } from 'react'
import { CalendarDays, Copy } from 'lucide-react'
import { useI18n } from '@/hooks/use-i18n'
import { toast } from './toast'
import { useCalendarFeed, useCreateCalendarFeed, useMyFilters, useRevokeCalendarFeed } from '@/hooks/use-calendar-feed'

/** Profile card: a private calendar subscription (iCalendar) with the due dates of your issues and, with the Plans module, absences. */
export function CalendarFeedSettings() {
  const { tr } = useI18n()
  const { data: feed, isLoading } = useCalendarFeed()
  const { data: filters } = useMyFilters()
  const create = useCreateCalendarFeed()
  const revoke = useRevokeCalendarFeed()
  const [filterId, setFilterId] = useState('')
  const [absences, setAbsences] = useState<'own' | 'all' | 'none'>('own')
  const [confirm, setConfirm] = useState<null | 'replace' | 'revoke'>(null)

  if (isLoading || !feed) return null

  const params = new URLSearchParams()
  if (filterId) params.set('filter', filterId)
  if (absences !== 'own') params.set('absences', absences)
  const query = params.toString()
  const url = feed.url ? feed.url + (query ? `?${query}` : '') : ''
  const webcal = url.replace(/^https?:\/\//, 'webcal://')

  const turnOn = async () => { try { await create.mutateAsync(); toast(tr('Calendar subscription is on'), 'success') } catch (e: any) { toast(e?.message || tr('Failed to create the subscription'), 'error') } }
  const replace = async () => { try { await create.mutateAsync(); setConfirm(null); toast(tr('New address created, the old one no longer works'), 'success') } catch (e: any) { toast(e?.message || tr('Failed to create the subscription'), 'error') } }
  const turnOff = async () => { try { await revoke.mutateAsync(); setConfirm(null); toast(tr('Calendar subscription is off'), 'success') } catch (e: any) { toast(e?.message || tr('Failed to turn the subscription off'), 'error') } }
  const copy = async () => { try { await navigator.clipboard.writeText(url); toast(tr('Copied'), 'success') } catch { /* clipboard blocked */ } }

  return (
    <div className="veqsio-card" data-testid="calendar-feed-settings">
      <h2 className="text-heading-2 text-[var(--text-primary)] flex items-center gap-2">
        <CalendarDays className="w-5 h-5 text-[var(--text-tertiary)]" aria-hidden="true" />
        {tr('Calendar subscription')}
      </h2>
      <p className="text-body-sm text-[var(--text-secondary)] mt-1">
        {tr('Show the due dates of your open issues, and your absences from Plans, in Google Calendar, Outlook or Apple Calendar.')}
      </p>

      {!feed.enabled ? (
        <button type="button" onClick={turnOn} disabled={create.isPending} className="veqsio-btn-primary mt-4 disabled:opacity-60">{tr('Turn on')}</button>
      ) : (
        <div className="mt-4 space-y-4 max-w-2xl">
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="cal-source" className="text-caption text-[var(--text-secondary)] block mb-1">{tr('Issues to show')}</label>
              <select id="cal-source" className="veqsio-input w-full text-sm" value={filterId} onChange={(e) => setFilterId(e.target.value)}>
                <option value="">{tr('Assigned to me')}</option>
                {(filters ?? []).map((f) => <option key={f.id} value={String(f.id)}>{tr('Filter: {name}', { name: f.name })}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="cal-absences" className="text-caption text-[var(--text-secondary)] block mb-1">{tr('Absences (Plans module)')}</label>
              <select id="cal-absences" className="veqsio-input w-full text-sm" value={absences} onChange={(e) => setAbsences(e.target.value as 'own' | 'all' | 'none')}>
                <option value="own">{tr('Mine only')}</option>
                <option value="all">{tr('Everyone in plans I can see')}</option>
                <option value="none">{tr('None')}</option>
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="cal-url" className="text-caption text-[var(--text-secondary)] block mb-1">{tr('Subscription address')}</label>
            <div className="flex gap-2">
              <input id="cal-url" readOnly value={url} onFocus={(e) => e.currentTarget.select()} className="veqsio-input flex-1 font-mono text-xs" />
              <button type="button" onClick={copy} className="veqsio-btn-secondary flex items-center gap-1 text-sm"><Copy className="w-3.5 h-3.5" aria-hidden="true" />{tr('Copy')}</button>
              <a href={webcal} className="veqsio-btn-secondary text-sm inline-flex items-center">{tr('Open in calendar app')}</a>
            </div>
            <p className="text-caption text-[var(--text-tertiary)] mt-1">
              {tr('Anyone with this address can read the feed, so keep it private. Google Calendar: Other calendars, From URL. Outlook: Add calendar, Subscribe from web. Apple Calendar: File, New Calendar Subscription. Calendars refresh by themselves, Google only every few hours.')}
            </p>
            {feed.lastUsedAt && <p className="text-caption text-[var(--text-tertiary)]">{tr('Last used: {when}', { when: new Date(feed.lastUsedAt).toLocaleString() })}</p>}
          </div>

          {confirm === null && (
            <div className="flex gap-2">
              <button type="button" onClick={() => setConfirm('replace')} className="veqsio-btn-secondary">{tr('Create a new address')}</button>
              <button type="button" onClick={() => setConfirm('revoke')} className="veqsio-btn-secondary">{tr('Turn off')}</button>
            </div>
          )}
          {confirm !== null && (
            <div className="flex flex-wrap items-center gap-2" role="alert">
              <span className="text-body-sm text-[var(--text-secondary)]">{confirm === 'replace' ? tr('The current address stops working at once. Continue?') : tr('Calendars that use the address stop updating. Continue?')}</span>
              <button type="button" onClick={confirm === 'replace' ? replace : turnOff} disabled={create.isPending || revoke.isPending} className="veqsio-btn-primary disabled:opacity-60">{tr('Yes')}</button>
              <button type="button" onClick={() => setConfirm(null)} className="veqsio-btn-secondary">{tr('Cancel')}</button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
