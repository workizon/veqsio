'use client'

import { useId, useState } from 'react'
import { Share2 } from 'lucide-react'
import { Modal } from '../modal'
import { toast } from '../toast'
import { useI18n } from '@/hooks/use-i18n'

const LICENSES = ['CC0-1.0', 'CC-BY-4.0', 'MIT', 'Apache-2.0']

/** Saves a workflow as a shareable template file (veqsio-template format). The server turns ids into names and says what it had to leave out. */
export function ExportTemplateButton({ workflowId, workflowName }: { workflowId: number; workflowName: string }) {
  const { tr } = useI18n()
  const [open, setOpen] = useState(false)
  const [author, setAuthor] = useState('')
  const [license, setLicense] = useState('CC0-1.0')
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [warnings, setWarnings] = useState<string[]>([])
  const authorId = useId(), licId = useId(), descId = useId()

  async function run() {
    setBusy(true); setError(null); setWarnings([])
    try {
      const r = await fetch(`/rest/api/2/admin/templates/workflow/${workflowId}/export`, {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ author: author.trim(), license, ...(description.trim() ? { description: description.trim() } : {}) }),
      })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) { setError((d.errorMessages ?? []).join('\n') || tr('The export failed.')); setBusy(false); return }
      const blob = new Blob([JSON.stringify(d.bundle, null, 2) + '\n'], { type: 'application/json' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob); a.download = `${d.bundle.id}.json`
      document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(a.href)
      toast(tr('Template saved'), 'success')
      if (d.warnings?.length) setWarnings(d.warnings); else setOpen(false)
    } catch { setError(tr('The export failed.')) }
    setBusy(false)
  }

  return (
    <>
      <button type="button" className="veqsio-btn-secondary flex items-center gap-1.5" onClick={() => setOpen(true)}><Share2 className="w-4 h-4" /> {tr('Export as template')}</button>
      <Modal isOpen={open} onClose={() => setOpen(false)} title={tr('Export as template')}>
        <div className="space-y-3">
          <p className="text-sm text-[var(--text-secondary)]">{tr('Saves the workflow as a template file you can share or import elsewhere. Roles, groups and resolutions are written by name; screens and user references are left out.')} <strong>{workflowName}</strong></p>
          <div>
            <label htmlFor={authorId} className="block text-sm font-medium mb-1">{tr('Author')}</label>
            <input id={authorId} className="veqsio-input w-full" value={author} maxLength={100} onChange={(e) => setAuthor(e.target.value)} />
          </div>
          <div>
            <label htmlFor={licId} className="block text-sm font-medium mb-1">{tr('License')}</label>
            <select id={licId} className="veqsio-input w-full" value={license} onChange={(e) => setLicense(e.target.value)}>{LICENSES.map((l) => <option key={l} value={l}>{l}</option>)}</select>
          </div>
          <div>
            <label htmlFor={descId} className="block text-sm font-medium mb-1">{tr('Description')} <span className="font-normal text-[var(--text-tertiary)]">{tr('(optional)')}</span></label>
            <textarea id={descId} className="veqsio-input w-full" rows={3} maxLength={1000} value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          {error && <p className="text-sm text-red-700 whitespace-pre-line" role="alert">{error}</p>}
          {warnings.length > 0 && (
            <div role="status"><p className="text-sm font-medium">{tr('Left out of the template')}</p>
              <ul className="text-sm text-[var(--text-secondary)] list-disc pl-5">{warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></div>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" className="veqsio-btn-secondary" onClick={() => setOpen(false)}>{tr('Cancel')}</button>
            <button type="button" className="veqsio-btn-primary" disabled={busy || !author.trim()} onClick={() => void run()}>{tr('Download template')}</button>
          </div>
        </div>
      </Modal>
    </>
  )
}
