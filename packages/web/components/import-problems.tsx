'use client'

import { useI18n } from '@/hooks/use-i18n'

/**
 * Why a template cannot be imported. The same reason usually repeats for many transitions or rules, so it is listed
 * once with the places it applies to, and what can simply be left out is one click away.
 */
export function ImportProblems({ errors, onLeaveOut, onCreate, busy }: { errors: string[]; onLeaveOut?: () => void; onCreate?: () => void; busy?: boolean }) {
  const { tr } = useI18n()
  const groups = new Map<string, Set<string>>()
  for (const message of errors) {
    const m = /^[^"]*"(.+?)": (.+)$/.exec(message)
    const [where, reason] = m ? [m[1]!, m[2]!] : ['', message]
    const places = groups.get(reason) ?? new Set<string>()
    if (where) places.add(where)
    groups.set(reason, places)
  }
  const canLeaveOut = onLeaveOut && errors.some((e) => /import without/i.test(e))
  const canCreate = onCreate && errors.some((e) => /(project role|group) ".+" does not exist here/.test(e))
  return (
    <div>
      <h3 className="text-sm font-medium text-red-700">{tr('Problems that stop the import')}</h3>
      <ul className="text-sm list-disc pl-5 space-y-1">
        {[...groups].map(([reason, places]) => (
          <li key={reason}>
            {reason}
            {places.size > 0 && <span className="block text-xs text-[var(--text-secondary)]">{[...places].join(', ')}</span>}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2 mt-3 empty:hidden">
        {canCreate && <button type="button" className="veqsio-btn-primary text-sm" disabled={busy} onClick={onCreate}>{tr('Create the missing roles and groups')}</button>}
        {canLeaveOut && <button type="button" className="veqsio-btn-secondary text-sm" disabled={busy} onClick={onLeaveOut}>{tr('Leave these out and preview again')}</button>}
      </div>
    </div>
  )
}
