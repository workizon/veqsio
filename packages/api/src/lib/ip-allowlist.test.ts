import { describe, expect, test } from 'bun:test'
import { ipAllowed, normalizeEntries, parseAddress, parseNetwork } from './ip-allowlist'

describe('ip allow-list matching', () => {
  test('single IPv4 address and CIDR range', () => {
    expect(ipAllowed('203.0.113.7', ['203.0.113.7'])).toBe(true)
    expect(ipAllowed('203.0.113.8', ['203.0.113.7'])).toBe(false)
    expect(ipAllowed('203.0.113.200', ['203.0.113.0/24'])).toBe(true)
    expect(ipAllowed('203.0.114.1', ['203.0.113.0/24'])).toBe(false)
    expect(ipAllowed('10.1.2.3', ['0.0.0.0/0'])).toBe(true)
    expect(ipAllowed('10.1.2.3', ['10.0.0.0/8', '192.168.0.0/16'])).toBe(true)
  })
  test('IPv6 address and range', () => {
    expect(ipAllowed('2001:db8::1', ['2001:db8::/32'])).toBe(true)
    expect(ipAllowed('2001:db9::1', ['2001:db8::/32'])).toBe(false)
    expect(ipAllowed('2001:0db8:0000:0000:0000:0000:0000:0001', ['2001:db8::1'])).toBe(true)
    expect(ipAllowed('::1', ['::1/128'])).toBe(true)
  })
  test('IPv4 in IPv6 form is the IPv4 address', () => {
    expect(parseAddress('::ffff:203.0.113.7')).toEqual({ family: 4, value: 0xcb007107n })
    expect(ipAllowed('::ffff:203.0.113.7', ['203.0.113.0/24'])).toBe(true)
    expect(ipAllowed('::ffff:cb00:7107', ['203.0.113.7'])).toBe(true)
  })
  test('families never mix', () => {
    expect(ipAllowed('203.0.113.7', ['2001:db8::/32'])).toBe(false)
    expect(ipAllowed('2001:db8::1', ['203.0.113.0/24'])).toBe(false)
  })
  test('unknown or garbage address never matches', () => {
    expect(ipAllowed('unknown', ['0.0.0.0/0'])).toBe(false)
    expect(ipAllowed('', ['0.0.0.0/0'])).toBe(false)
    expect(ipAllowed(null, ['0.0.0.0/0'])).toBe(false)
    expect(ipAllowed('999.1.1.1', ['0.0.0.0/0'])).toBe(false)
  })
  test('entries are validated', () => {
    expect(parseNetwork('203.0.113.0/33')).toBeNull()
    expect(parseNetwork('2001:db8::/129')).toBeNull()
    expect(parseNetwork('203.0.113.0/')).toBeNull()
    expect(parseNetwork('example.com')).toBeNull()
    expect(parseNetwork('1.2.3')).toBeNull()
    expect(parseNetwork('::ffff:1.2.3.4/120')).toBeNull()
    expect(parseNetwork('203.0.113.77/24')).toEqual({ family: 4, base: 0xcb007100n, bits: 24 })
  })
  test('normalizeEntries trims, drops blanks and duplicates, names the first bad entry', () => {
    expect(normalizeEntries([' 10.0.0.0/8 ', '', '10.0.0.0/8', '203.0.113.7'])).toEqual({ ok: true, value: ['10.0.0.0/8', '203.0.113.7'] })
    expect(normalizeEntries(['10.0.0.0/8', 'nope'])).toEqual({ ok: false, bad: 'nope' })
  })
})
