'use client'

import { useI18n } from '@/hooks/use-i18n'
import { usePageTemplates } from '@/hooks/use-page-files'
import { builtinTemplates } from '@/lib/page-templates'

/**
 * "Template" field of the New page dialog. The value is `''` (blank page), `builtin:<id>` or `user:<id>`;
 * `useTemplateBody` turns it into the text the new page starts with.
 */
export function useTemplateBody(scope: string | null, value: string): string | undefined {
  const { tr } = useI18n()
  const saved = usePageTemplates(scope)
  if (value.startsWith('builtin:')) return builtinTemplates(tr).find((t) => `builtin:${t.id}` === value)?.body
  if (value.startsWith('user:')) return saved.data?.templates.find((t) => `user:${t.id}` === value)?.body
  return undefined
}

export function TemplatePicker({ scope, value, onChange, onManage }: { scope: string | null; value: string; onChange: (v: string) => void; onManage: () => void }) {
  const { tr } = useI18n()
  const saved = usePageTemplates(scope)
  const builtins = builtinTemplates(tr)
  const own = saved.data?.templates ?? []
  const description = builtins.find((t) => `builtin:${t.id}` === value)?.description ?? own.find((t) => `user:${t.id}` === value)?.description
  return (
    <div>
      <label htmlFor="np-template" className="block text-sm font-medium mb-1">{tr('Template')}</label>
      <select id="np-template" className="veqsio-input w-full" value={value} onChange={(e) => onChange(e.target.value)} aria-describedby="np-template-hint">
        <option value="">{tr('Blank page')}</option>
        <optgroup label={tr('Built-in')}>
          {builtins.map((t) => <option key={t.id} value={`builtin:${t.id}`}>{t.name}</option>)}
        </optgroup>
        {own.length > 0 && (
          <optgroup label={tr('Saved templates')}>
            {own.map((t) => <option key={t.id} value={`user:${t.id}`}>{t.projectKey ? `${t.name} (${t.projectKey})` : t.name}</option>)}
          </optgroup>
        )}
      </select>
      <div className="mt-1 flex items-start justify-between gap-3">
        <span id="np-template-hint" className="text-xs text-[var(--text-secondary)]">{description}</span>
        <button type="button" className="shrink-0 text-xs text-[var(--brand-500)] hover:underline" onClick={onManage}>{tr('Manage templates')}</button>
      </div>
    </div>
  )
}
