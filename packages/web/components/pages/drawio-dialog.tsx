'use client'

import { useEffect, useRef, useState } from 'react'
import { Modal } from '@/components/modal'
import { Spinner } from '@/components/spinner'
import { useI18n } from '@/hooks/use-i18n'
import { usePublicSettings } from '@/hooks/use-instance-settings'
import { DRAWIO_URL, dataUriToFile, drawioFrameUrl, parseDrawioMessage } from '@/lib/drawio'

/**
 * The draw.io editor in a dialog. `initialPng` (a data URI of a diagram PNG) opens an existing diagram, nothing starts a new one.
 * `onSave` gets the exported PNG (with the diagram inside) and returns when the caller has stored it.
 */
export function DrawioDialog(props: { initialPng?: string; onSave: (file: File) => Promise<void>; onClose: () => void; /** where the diagram ends up, when not in a page */ note?: string }) {
  // the editor address is an instance setting: wait for it, so the frame is started once with the right address
  const settings = usePublicSettings()
  const { tr } = useI18n()
  if (settings.isLoading) return <Modal isOpen onClose={props.onClose} title={tr('New diagram')} size="xl"><div className="flex h-40 items-center justify-center"><Spinner /></div></Modal>
  return <DrawioEditor {...props} base={(settings.data?.drawioUrl || DRAWIO_URL).replace(/\/+$/, '')} />
}

function DrawioEditor({ initialPng, onSave, onClose, base, note }: { initialPng?: string; onSave: (file: File) => Promise<void>; onClose: () => void; base: string; note?: string }) {
  const { tr } = useI18n()
  const frame = useRef<HTMLIFrameElement>(null)
  const [ready, setReady] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const send = (msg: object) => frame.current?.contentWindow?.postMessage(JSON.stringify(msg), new URL(base).origin)
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return
      const m = parseDrawioMessage(e.origin, e.data, new URL(base).origin)
      if (!m) return
      if (m.event === 'init') {
        send(initialPng ? { action: 'load', xmlpng: initialPng, autosave: 0 } : { action: 'load', xml: '', autosave: 0 })
        setReady(true)
      } else if (m.event === 'save') {
        setSaving(true)
        send({ action: 'export', format: 'xmlpng', spinKey: 'saving' })
      } else if (m.event === 'export' && typeof m.data === 'string') {
        const file = dataUriToFile(m.data, `diagram-${Date.now()}.png`)
        if (!file) { setSaving(false); setError(tr('The diagram could not be exported')); return }
        onSave(file).then(onClose, (err) => { setSaving(false); setError(err instanceof Error ? tr(err.message) : tr('Upload failed')) })
      } else if (m.event === 'exit') {
        onClose()
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
    // the editor is started once per dialog
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const dark = typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
  return (
    <Modal isOpen onClose={onClose} title={initialPng ? tr('Edit diagram') : tr('New diagram')} size="xl">
      <div className="relative h-[70vh] min-h-[420px]">
        {!ready && <div className="absolute inset-0 flex items-center justify-center"><Spinner /></div>}
        <iframe ref={frame} title={tr('Diagram editor')} src={drawioFrameUrl(base, dark)} className="w-full h-full rounded border border-[var(--surface-3)]" />
        {saving && <div className="absolute inset-0 flex items-center justify-center bg-[var(--surface-0)]/70"><Spinner /></div>}
      </div>
      {error && <p role="alert" className="mt-2 text-body-sm text-[var(--error)]">{error}</p>}
      <p className="mt-2 text-caption text-[var(--text-tertiary)]">{note ?? tr('The editor runs in your browser. The diagram is stored in this page as a picture that can be edited again.')}</p>
    </Modal>
  )
}
