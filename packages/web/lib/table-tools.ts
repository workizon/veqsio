/** Pure helpers for sorting and filtering the cells of a rendered table. No DOM access. */

const NUM = /^[-+]?\d{1,3}(?:[ ,]\d{3})*(?:\.\d+)?$|^[-+]?\d+(?:[.,]\d+)?$/

/** A cell as a number: "1 234,5", "12%", "$5", "-3" (currency symbols and % are ignored); null when it is not one. */
export function cellNumber(raw: string): number | null {
  const t = raw.trim().replace(/^[$€£¥]\s?|\s?[%$€£¥]$/g, '').replace(/ /g, ' ')
  if (!t || !NUM.test(t)) return null
  // "1,234.5" and "1 234.5" use the comma or space for thousands; a lone comma ("12,5") is a decimal comma
  const n = /\.\d+$/.test(t) || !/,\d{1,2}$/.test(t) ? Number(t.replace(/[ ,]/g, '')) : Number(t.replace(/ /g, '').replace(',', '.'))
  return Number.isFinite(n) ? n : null
}

/** A cell as a date (ISO or "12/11/2026"-like); null otherwise. Plain numbers and words are not dates. */
export function cellDate(raw: string): number | null {
  const t = raw.trim()
  if (!/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2})?)?/.test(t) && !/^\d{1,2}[./]\d{1,2}[./]\d{2,4}$/.test(t)) return null
  const ms = Date.parse(t)
  return Number.isNaN(ms) ? null : ms
}

export type ColumnKind = 'number' | 'date' | 'text'

/** Decides how to sort a column: numbers or dates when every non-empty cell is one, text otherwise. */
export function columnKind(cells: readonly string[]): ColumnKind {
  const filled = cells.map((c) => c.trim()).filter(Boolean)
  if (filled.length && filled.every((c) => cellNumber(c) !== null)) return 'number'
  if (filled.length && filled.every((c) => cellDate(c) !== null)) return 'date'
  return 'text'
}

/** Sort order of row indexes by one column; empty cells always go last, ties keep their original order. */
export function sortedOrder(cells: readonly string[], dir: 'asc' | 'desc', locale?: string): number[] {
  const kind = columnKind(cells)
  const key = (c: string): number | string | null => {
    const t = c.trim()
    if (!t) return null
    return kind === 'number' ? cellNumber(t) : kind === 'date' ? cellDate(t) : t
  }
  const keys = cells.map(key)
  const coll = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' })
  const sign = dir === 'asc' ? 1 : -1
  return cells.map((_, i) => i).sort((a, b) => {
    const x = keys[a], y = keys[b]
    if (x === null || y === null) return x === y ? a - b : x === null ? 1 : -1
    const d = typeof x === 'number' && typeof y === 'number' ? x - y : coll.compare(String(x), String(y))
    return d !== 0 ? sign * d : a - b
  })
}

/** Does a row match the filter? Every word must appear (case-insensitive) in the row's text. */
export function rowMatches(rowText: string, filter: string): boolean {
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean)
  const hay = rowText.toLowerCase()
  return words.every((w) => hay.includes(w))
}
