import { describe, expect, test } from 'bun:test'
import { buildCalendar, escapeText, foldLine, isDay, nextDay } from './ical'

const NOW = new Date('2026-12-14T10:20:30.456Z')

describe('ical helpers', () => {
  test('isDay and nextDay', () => {
    expect(isDay('2026-12-31')).toBe(true)
    expect(isDay('2026-02-30')).toBe(false)
    expect(isDay('2026-1-1')).toBe(false)
    expect(isDay(null)).toBe(false)
    expect(nextDay('2026-12-31')).toBe('2027-01-01')
    expect(nextDay('2028-02-28')).toBe('2028-02-29')
  })
  test('escapeText', () => {
    expect(escapeText('a, b; c\\ d\nline2')).toBe('a\\, b\\; c\\\\ d\\nline2')
    expect(escapeText('x\u0000y\u0007z')).toBe('xyz')
  })
  test('foldLine keeps every physical line within 75 octets and never splits a character', () => {
    const long = 'SUMMARY:' + 'Ж'.repeat(100) + ' 😀'.repeat(20)
    const folded = foldLine(long)
    const enc = new TextEncoder()
    for (const part of folded.split('\r\n')) expect(enc.encode(part).length).toBeLessThanOrEqual(75)
    expect(folded.split('\r\n').slice(1).every((p) => p.startsWith(' '))).toBe(true)
    expect(folded.replace(/\r\n /g, '')).toBe(long) // unfolding restores the original
    expect(foldLine('short')).toBe('short')
  })
})

describe('buildCalendar', () => {
  test('an empty calendar is still valid', () => {
    const out = buildCalendar({ name: 'Veqsio', events: [], now: NOW })
    expect(out.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBe(true)
    expect(out.endsWith('END:VCALENDAR\r\n')).toBe(true)
    expect(out).not.toContain('VEVENT')
  })
  test('an all-day event with exclusive DTEND, escaping and stable fields', () => {
    const out = buildCalendar({ name: 'My due dates', now: NOW, events: [{ uid: 'issue-1@veqsio', summary: 'TEST-1: Fix login, now; please', start: '2026-12-31', description: 'Line 1\nLine 2', url: 'https://x.test/issues/TEST-1', categories: ['Bug', 'High'] }] })
    expect(out).toContain('X-WR-CALNAME:My due dates\r\n')
    expect(out).toContain('UID:issue-1@veqsio\r\n')
    expect(out).toContain('DTSTAMP:20261214T102030Z\r\n')
    expect(out).toContain('DTSTART;VALUE=DATE:20261231\r\n')
    expect(out).toContain('DTEND;VALUE=DATE:20270101\r\n')
    expect(out).toContain('SUMMARY:TEST-1: Fix login\\, now\\; please\r\n')
    expect(out).toContain('DESCRIPTION:Line 1\\nLine 2\r\n')
    expect(out).toContain('URL:https://x.test/issues/TEST-1\r\n')
    expect(out).toContain('CATEGORIES:Bug,High\r\n')
    expect(out).toContain('TRANSP:TRANSPARENT\r\n')
  })
  test('a multi-day span includes its last day; a bad range falls back to one day; bad dates are skipped', () => {
    const out = buildCalendar({ name: 'x', now: NOW, events: [
      { uid: 'a', summary: 'Leave', start: '2026-12-28', end: '2026-12-31' },
      { uid: 'b', summary: 'Backwards', start: '2026-12-10', end: '2026-12-01' },
      { uid: 'c', summary: 'Broken', start: 'tomorrow' },
    ] })
    expect(out).toContain('DTEND;VALUE=DATE:20270101\r\n')
    expect(out.match(/DTEND;VALUE=DATE:20261211\r\n/)).not.toBeNull()
    expect(out).not.toContain('Broken')
    expect(out.match(/BEGIN:VEVENT/g)?.length).toBe(2)
  })
  test('every line ends with CRLF and none is longer than 75 octets', () => {
    const out = buildCalendar({ name: 'x', now: NOW, events: [{ uid: 'u', summary: 'Ж'.repeat(200), start: '2026-12-31' }] })
    expect(out.includes('\n') && !/[^\r]\n/.test(out)).toBe(true)
    for (const l of out.split('\r\n')) expect(new TextEncoder().encode(l).length).toBeLessThanOrEqual(75)
  })
  test('a line break in a uid or url cannot inject properties', () => {
    const out = buildCalendar({ name: 'x', now: NOW, events: [{ uid: 'u\r\nATTENDEE:evil', summary: 's', start: '2026-12-31', url: 'https://x.test/\r\nORGANIZER:evil' }] })
    expect(out).not.toMatch(/^ATTENDEE:/m)
    expect(out).not.toMatch(/^ORGANIZER:/m)
  })
})
