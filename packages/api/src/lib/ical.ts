/**
 * iCalendar (RFC 5545) writer for the calendar feed: all-day events only, which is all a due date or an absence needs.
 * Pure functions, no I/O.
 */

export interface IcalEvent {
  /** Globally unique and stable, so a calendar app updates the entry instead of duplicating it. */
  uid: string
  summary: string
  /** First day, `YYYY-MM-DD`. */
  start: string
  /** Last day, inclusive, `YYYY-MM-DD`. Defaults to `start`. */
  end?: string
  description?: string
  url?: string
  categories?: string[]
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export function isDay(s: unknown): s is string {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false
  const d = new Date(`${s}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

/** `2026-12-31` -> `20261231`. */
const compact = (day: string) => day.replace(/-/g, '')

export function nextDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

/** TEXT value escaping: backslash, semicolon, comma, line breaks. Other control characters are dropped. */
export function escapeText(s: string): string {
  return s
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n')
}

/** Folds a content line at 75 octets (never inside a multi-byte character); continuation lines start with one space. */
export function foldLine(line: string): string {
  const enc = new TextEncoder()
  if (enc.encode(line).length <= 75) return line
  const out: string[] = []
  let cur = ''
  let curBytes = 0
  for (const ch of line) {
    const n = enc.encode(ch).length
    const limit = out.length === 0 ? 75 : 74 // the leading space of a continuation line counts
    if (curBytes + n > limit) { out.push(cur); cur = ch; curBytes = n } else { cur += ch; curBytes += n }
  }
  out.push(cur)
  return out.join('\r\n ')
}

const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')

export function buildCalendar(opts: { name: string; events: IcalEvent[]; now?: Date; prodId?: string }): string {
  const now = opts.now ?? new Date()
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:${opts.prodId ?? '-//Veqsio//Calendar feed//EN'}`,
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText(opts.name)}`,
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
  ]
  for (const e of opts.events) {
    if (!isDay(e.start)) continue
    const last = e.end && isDay(e.end) && e.end >= e.start ? e.end : e.start
    lines.push('BEGIN:VEVENT')
    lines.push(`UID:${e.uid.replace(/[\r\n]/g, '')}`)
    lines.push(`DTSTAMP:${stamp(now)}`)
    lines.push(`DTSTART;VALUE=DATE:${compact(e.start)}`)
    lines.push(`DTEND;VALUE=DATE:${compact(nextDay(last))}`) // DTEND of an all-day event is exclusive
    lines.push(`SUMMARY:${escapeText(e.summary)}`)
    if (e.description) lines.push(`DESCRIPTION:${escapeText(e.description)}`)
    if (e.url) lines.push(`URL:${e.url.replace(/[\r\n]/g, '')}`)
    if (e.categories?.length) lines.push(`CATEGORIES:${e.categories.map(escapeText).join(',')}`)
    lines.push('TRANSP:TRANSPARENT') // an all-day due date or leave note must not mark the person as busy in free/busy views
    lines.push('END:VEVENT')
  }
  lines.push('END:VCALENDAR')
  return lines.map(foldLine).join('\r\n') + '\r\n'
}
