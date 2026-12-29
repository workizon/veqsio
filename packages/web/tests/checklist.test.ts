import { describe, test, expect } from 'bun:test'
import { formatTemplateLines, parseTemplateLines } from '../lib/checklist'

describe('checklist template lines', () => {
  test('a leading asterisk marks a required item; blank lines are dropped', () => {
    expect(parseTemplateLines('* Review\n\n  Deploy  \n*\n')).toEqual([{ text: 'Review', required: true }, { text: 'Deploy', required: false }])
  })
  test('formatting and parsing round-trip', () => {
    const items = [{ text: 'A', required: true }, { text: 'B', required: false }]
    expect(parseTemplateLines(formatTemplateLines(items))).toEqual(items)
  })
})
