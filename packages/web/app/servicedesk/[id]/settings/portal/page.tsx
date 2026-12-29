'use client'


import { ListSkeleton } from '@/components/skeleton'
import { useI18n } from '@/hooks/use-i18n'
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react'
import { toast } from '@/components/toast'
import { useDesk, useDeskAdmin, usePortalSettings, useRemovePortalImage, useSavePortalSettings, useUpdateDesk, useUploadPortalImage, type PortalImageSlot } from '@/hooks/use-servicedesk-admin'

interface GroupRow { name: string; original?: string; count: number }

/** Project settings > Portal settings */
export default function PortalSettingsPage() {
  const { tr } = useI18n();

  const id = Number(useParams<{ id: string }>().id)
  const desk = useDesk(id)
  const settings = usePortalSettings(id)
  const { isAdmin } = useDeskAdmin(id)
  const updateDesk = useUpdateDesk(id)
  const save = useSavePortalSettings(id)
  const upload = useUploadPortalImage(id)
  const removeImage = useRemovePortalImage(id)
  const logoInput = useRef<HTMLInputElement>(null)
  const bannerInput = useRef<HTMLInputElement>(null)
  const pick = (slot: PortalImageSlot, file: File | undefined) => {
    if (!file) return
    upload.mutate({ slot, file }, { onSuccess: () => toast(tr('Picture saved'), 'success'), onError: (e) => toast(e.message, 'error') })
  }
  const drop = (slot: PortalImageSlot) => removeImage.mutate(slot, { onSuccess: () => toast(tr('Picture removed'), 'success'), onError: (e) => toast(e.message, 'error') })

  const [title, setTitle] = useState('')
  const [intro, setIntro] = useState('')
  const [groups, setGroups] = useState<GroupRow[]>([])
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!settings.data) return
    setTitle(settings.data.portalTitle ?? ''); setIntro(settings.data.introduction ?? '')
    setGroups(settings.data.groups.map((g) => ({ name: g.name, original: g.name, count: g.requestTypeCount })))
  }, [settings.data])

  const move = (i: number, d: -1 | 1) => setGroups((g) => {
    const j = i + d
    if (j < 0 || j >= g.length) return g
    const n = [...g]; [n[i], n[j]] = [n[j], n[i]]; return n
  })
  const names = groups.map((g) => g.name.trim().toLowerCase())
  const dup = names.some((n, i) => !n || names.indexOf(n) !== i)

  async function onSave(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    if (dup) { setError('Group names must be unique and not empty'); return }
    try {
      await save.mutateAsync({
        portalTitle: title.trim() || null, introduction: intro.trim() || null,
        groups: groups.map((g) => ({ name: g.name.trim(), ...(g.original && g.original !== g.name.trim() ? { renamedFrom: g.original } : {}) })),
      })
      toast(tr('Portal settings saved'), 'success')
    } catch (err) { setError((err as Error).message) }
  }

  if (!desk.data || !settings.data) return <ListSkeleton />
  return (
    <div className="divide-y divide-[var(--surface-3)] [&>*]:py-6 [&>*:first-child]:pt-0">
      <section className="space-y-3" aria-labelledby="avail">
        <h2 id="avail" className="text-heading-2">{tr('Availability')}</h2>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" disabled={!isAdmin || updateDesk.isPending} checked={desk.data.enabled} onChange={(e) => updateDesk.mutate({ enabled: e.target.checked }, { onError: (er) => toast(er.message, 'error') })} />
          <span><span className="font-medium">{tr('Portal enabled')}</span><br /><span className="text-[var(--text-secondary)]">{tr('When off, customers get a “not available” page. Agents keep working in the queues.')}</span></span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" disabled={!isAdmin || updateDesk.isPending} checked={desk.data.publicSignup} onChange={(e) => updateDesk.mutate({ publicSignup: e.target.checked }, { onError: (er) => toast(er.message, 'error') })} />
          <span><span className="font-medium">{tr('Anyone with an account can sign up')}</span><br /><span className="text-[var(--text-secondary)]">{tr('Off: only customers you invite can raise requests.')}</span></span>
        </label>
        <p className="text-sm">{tr('Portal address:')} <Link className="text-[var(--brand-500)] hover:underline font-mono" href={`/portal/${desk.data.slug}`}>/portal/{desk.data.slug}</Link></p>
      </section>

      <section className="space-y-4" aria-labelledby="pictures">
        <h2 id="pictures" className="text-heading-2">{tr('Logo and banner')}</h2>
        <p className="text-xs text-[var(--text-tertiary)]">{tr('PNG, JPEG, GIF or WebP, up to 2 MB. The logo appears in the portal header, the banner across the top of the portal home page.')}</p>
        {([
          { slot: 'logo' as const, title: tr('Logo'), url: settings.data.logoUrl, ref: logoInput, cls: 'h-12 w-auto max-w-[200px] object-contain' },
          { slot: 'banner' as const, title: tr('Banner'), url: settings.data.bannerUrl, ref: bannerInput, cls: 'h-24 w-full object-cover rounded-lg' },
        ]).map((p) => (
          <div key={p.slot} className="space-y-2">
            <h3 className="text-sm font-medium">{p.title}</h3>
            {p.url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={p.url} alt={tr('Current {name}', { name: p.title.toLowerCase() })} className={p.cls} />
            ) : (
              <p className="text-sm text-[var(--text-tertiary)]">{tr('Not set')}</p>
            )}
            {isAdmin && (
              <div className="flex gap-2">
                <input ref={p.ref} type="file" accept="image/png,image/jpeg,image/gif,image/webp" className="sr-only" aria-label={tr('Choose a picture for the {name}', { name: p.title.toLowerCase() })}
                  onChange={(e) => { pick(p.slot, e.target.files?.[0]); e.target.value = '' }} />
                <button type="button" className="veqsio-btn-secondary text-sm" disabled={upload.isPending} onClick={() => p.ref.current?.click()}>{p.url ? tr('Replace') : tr('Upload')}</button>
                {p.url && <button type="button" className="veqsio-btn-ghost text-sm" disabled={removeImage.isPending} onClick={() => drop(p.slot)}>{tr('Remove')}</button>}
              </div>
            )}
          </div>
        ))}
      </section>

      <form onSubmit={onSave} className="space-y-4" aria-label={tr('Portal content')}>
        <h2 className="text-heading-2">{tr('Portal content')}</h2>
        <fieldset disabled={!isAdmin} className="space-y-4">
          <label className="block space-y-1">
            <span className="text-sm font-medium">{tr('Portal title')}</span>
            <input className="veqsio-input w-full" maxLength={255} placeholder={desk.data.name} value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className="block space-y-1">
            <span className="text-sm font-medium">{tr('Introduction')}</span>
            <textarea rows={3} maxLength={5000} className="veqsio-input w-full" value={intro} onChange={(e) => setIntro(e.target.value)} />
          </label>

          <div className="space-y-2">
            <h3 className="text-sm font-medium" id="groups-h">{tr('Request type groups')}</h3>
            <p className="text-xs text-[var(--text-tertiary)]">{tr('Groups appear in this order on the portal. Assign request types to a group in the request type settings; order inside a group follows the request type list.')}</p>
            <ul aria-labelledby="groups-h" className="space-y-2">
              {groups.length === 0 && <li className="text-sm text-[var(--text-tertiary)]">{tr('No groups yet. Request types without a group appear under “General”.')}</li>}
              {groups.map((g, i) => (
                <li key={g.original ?? `new-${i}`} className="flex items-center gap-2">
                  <input aria-label={tr('Group {n} name', { n: i + 1 })} className="veqsio-input flex-1" maxLength={100} value={g.name} onChange={(e) => setGroups((all) => all.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                  <span className="text-xs text-[var(--text-tertiary)] w-20 text-right">{g.count} type{g.count === 1 ? '' : 's'}</span>
                  <button type="button" className="veqsio-btn-ghost p-1.5" aria-label={tr('Move {name} up', { name: g.name || tr('group') })} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="w-4 h-4" /></button>
                  <button type="button" className="veqsio-btn-ghost p-1.5" aria-label={tr('Move {name} down', { name: g.name || tr('group') })} disabled={i === groups.length - 1} onClick={() => move(i, 1)}><ArrowDown className="w-4 h-4" /></button>
                  <button type="button" className="veqsio-btn-ghost p-1.5 text-[var(--error)]" aria-label={tr('Remove {name}', { name: g.name || tr('group') })} disabled={g.count > 0} title={g.count > 0 ? tr('Move its request types to another group first') : tr('Remove group')} onClick={() => setGroups((all) => all.filter((_, j) => j !== i))}><Trash2 className="w-4 h-4" /></button>
                </li>
              ))}
            </ul>
            <button type="button" className="veqsio-btn-secondary text-sm inline-flex items-center gap-1" onClick={() => setGroups((g) => [...g, { name: '', count: 0 }])}><Plus className="w-3.5 h-3.5" aria-hidden />{tr('Add group')}</button>
          </div>
        </fieldset>
        {error && <p role="alert" className="text-sm text-[var(--error)]">{error}</p>}
        {isAdmin && <button type="submit" className="veqsio-btn-primary" disabled={save.isPending}>{save.isPending ? tr('Saving…') : tr('Save portal settings')}</button>}
        <p className="text-xs text-[var(--text-tertiary)]">{tr('Logo and accent colour are under')} <Link className="text-[var(--brand-500)] hover:underline" href={`/servicedesk/${id}/settings`}>{tr('Details')}</Link>. {tr('Request types are managed under')} <Link className="text-[var(--brand-500)] hover:underline" href={`/servicedesk/${id}/settings/request-types`}>{tr('Request types')}</Link>.</p>
      </form>
    </div>
  )
}
