import { isIP } from 'node:net'

/**
 * IP allow-list matching: single addresses and CIDR ranges, IPv4 and IPv6.
 * An IPv4 address that arrives in IPv6 form (::ffff:203.0.113.7) is treated as the IPv4 address.
 */

export interface Network { family: 4 | 6; base: bigint; bits: number }

function parseV4(s: string): bigint | null {
  const p = s.split('.')
  if (p.length !== 4) return null
  let n = 0n
  for (const part of p) {
    if (!/^\d{1,3}$/.test(part)) return null
    const v = Number(part)
    if (v > 255) return null
    n = (n << 8n) | BigInt(v)
  }
  return n
}

function parseV6(s: string): bigint | null {
  let str = s
  const zone = str.indexOf('%')
  if (zone >= 0) str = str.slice(0, zone)
  // a dotted IPv4 tail (::ffff:203.0.113.7) becomes two hexadecimal groups
  const colon = str.lastIndexOf(':')
  if (str.includes('.')) {
    const v4 = parseV4(str.slice(colon + 1))
    if (v4 === null) return null
    str = `${str.slice(0, colon + 1)}${(v4 >> 16n).toString(16)}:${(v4 & 0xffffn).toString(16)}`
  }
  const halves = str.split('::')
  if (halves.length > 2) return null
  const groups = (x: string) => (x === '' ? [] : x.split(':'))
  const head = groups(halves[0])
  const rest = halves.length === 2 ? groups(halves[1]) : []
  const total = head.length + rest.length
  if (halves.length === 1 ? total !== 8 : total > 7) return null
  const all = [...head, ...Array(halves.length === 2 ? 8 - total : 0).fill('0'), ...rest]
  let n = 0n
  for (const g of all) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(g)) return null
    n = (n << 16n) | BigInt(parseInt(g, 16))
  }
  return n
}

/** Returns the numeric form of an address, folding ::ffff:a.b.c.d to IPv4. */
export function parseAddress(raw: string): { family: 4 | 6; value: bigint } | null {
  const s = raw.trim()
  const kind = isIP(s.replace(/%.*$/, ''))
  if (kind === 4) {
    const v = parseV4(s)
    return v === null ? null : { family: 4, value: v }
  }
  if (kind === 6) {
    const v = parseV6(s)
    if (v === null) return null
    if (v >> 32n === 0xffffn) return { family: 4, value: v & 0xffffffffn }
    return { family: 6, value: v }
  }
  return null
}

/** One entry: `203.0.113.7`, `203.0.113.0/24`, `2001:db8::/32`. Null when it is not valid. */
export function parseNetwork(raw: string): Network | null {
  const s = raw.trim()
  const slash = s.indexOf('/')
  const addr = parseAddress(slash >= 0 ? s.slice(0, slash) : s)
  if (!addr) return null
  const max = addr.family === 4 ? 32 : 128
  let bits = max
  if (slash >= 0) {
    const b = s.slice(slash + 1)
    if (!/^\d{1,3}$/.test(b)) return null
    bits = Number(b)
    if (bits > max) return null
    // an IPv4-mapped IPv6 range is not accepted: write it as IPv4
    if (addr.family === 4 && s.slice(0, slash).includes(':')) return null
  }
  const hostBits = BigInt(max - bits)
  return { family: addr.family, base: (addr.value >> hostBits) << hostBits, bits }
}

export function matchesNetwork(ip: { family: 4 | 6; value: bigint }, net: Network): boolean {
  if (ip.family !== net.family) return false
  const max = ip.family === 4 ? 32 : 128
  const hostBits = BigInt(max - net.bits)
  return (ip.value >> hostBits) << hostBits === net.base
}

/** Is the address inside any of the entries? Entries that do not parse never match. */
export function ipAllowed(address: string | null | undefined, entries: readonly string[]): boolean {
  if (!address) return false
  const ip = parseAddress(address)
  if (!ip) return false
  return entries.some((e) => {
    const n = parseNetwork(e)
    return !!n && matchesNetwork(ip, n)
  })
}

/** Cleans a list typed by a person: trims, drops blanks and duplicates, keeps the written form. Returns an error for the first bad entry. */
export function normalizeEntries(raw: readonly string[]): { ok: true; value: string[] } | { ok: false; bad: string } {
  const out: string[] = []
  for (const r of raw) {
    const s = r.trim()
    if (!s) continue
    if (!parseNetwork(s)) return { ok: false, bad: s.slice(0, 60) }
    if (!out.includes(s)) out.push(s)
  }
  return { ok: true, value: out }
}
