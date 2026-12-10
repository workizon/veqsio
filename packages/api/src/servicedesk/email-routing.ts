/**
 * One mailbox, several addresses: mail to an alias of the desk (it+vpn@..., hr@...) becomes a request of the type routed to that alias.
 * The recipient is read from the To, Cc, Delivered-To and X-Original-To headers (an alias that only appears in Bcc or in a forwarding rule
 * is visible in Delivered-To / X-Original-To on most mail servers).
 */
const ADDRESS_IN_TEXT = /[^\s<>",;()[\]:]+@[^\s<>",;()[\]:]+/g

export const ROUTING_HEADERS = ['delivered-to', 'x-original-to', 'to', 'cc'] as const

/** Lower-case addresses found in the recipient headers, most reliable header first, without duplicates. */
export function recipientAddresses(headers: Record<string, string | undefined> | undefined): string[] {
  const out: string[] = []
  for (const name of ROUTING_HEADERS) {
    const v = headers?.[name]
    if (typeof v !== 'string') continue
    for (const m of v.match(ADDRESS_IN_TEXT) ?? []) {
      const a = m.toLowerCase().replace(/^[<'"]+|[>'".]+$/g, '')
      if (a && !out.includes(a)) out.push(a)
    }
  }
  return out
}

export interface EmailRoute { address: string; requestTypeId: number }

/** The request type routed to the first recipient that has a route; null when none matches (the desk default applies). */
export function pickRoute(recipients: string[], routes: EmailRoute[]): number | null {
  const byAddress = new Map(routes.map((r) => [r.address.toLowerCase(), r.requestTypeId]))
  for (const a of recipients) { const id = byAddress.get(a); if (id !== undefined) return id }
  return null
}
