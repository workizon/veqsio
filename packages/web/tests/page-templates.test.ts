import { describe, expect, test } from 'bun:test'
import { translate } from '../lib/i18n'
import { builtinTemplates } from '../lib/page-templates'

describe('built-in page templates', () => {
  test('four of them, each with sections', () => {
    const all = builtinTemplates()
    expect(all.map((t) => t.id)).toEqual(['meeting-notes', 'decision-record', 'runbook', 'how-to'])
    for (const t of all) expect(t.body.match(/^## /gm)!.length, t.id).toBeGreaterThan(2)
  })
  test('their text is written in the language of the person', () => {
    const [notes] = builtinTemplates((s) => translate('ru', s))
    expect(notes.name).toBe('Протокол встречи')
    expect(notes.body).toContain('## Повестка')
  })
})
