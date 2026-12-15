import { createMiddleware } from 'hono/factory'
import { getInstanceSettings } from '../settings/instance'
import { hasFeature } from '../license'
import { isCloud } from '../cloud/mode'
import { ipAllowed } from '../lib/ip-allowlist'
import { getClientIP } from './rate-limit'

/**
 * IP allow-list (Administration > Settings > Security). When it is on, only listed addresses reach the application,
 * the sign-in page and the API; everybody else gets 403. Left open on purpose: health checks and metrics (the load
 * balancer and monitoring) and the inbound endpoints that third-party services call from addresses nobody can list
 * (Git host webhooks, alert sources, the public intake form).
 *
 * It does nothing without an Enterprise licence that includes `advanced_permissions` (a lapsed licence must not lock
 * the administrators out), on managed cloud tenants (the workspace has its own access list), or while the server runs
 * with IP_ALLOWLIST_DISABLE=1 (the way back in after a mistake).
 */
const OPEN = [
  /^\/health(\/|$)/, /^\/metrics$/, /^\/ready$/,
  /^\/rest\/api\/2\/webhooks\/inbound\//, /^\/rest\/webhooks\/scm\//, /^\/rest\/public\/intake\//,
]

export function ipAllowlistExempt(path: string): boolean { return OPEN.some((re) => re.test(path)) }

/** True when the allow-list is active and this caller is outside it. `c` is anything with `req.header(name)`. */
export async function ipBlocked(c: any, path: string): Promise<boolean> {
  if (process.env.IP_ALLOWLIST_DISABLE === '1' || isCloud() || ipAllowlistExempt(path)) return false
  const s = await getInstanceSettings()
  if (!s.ipAllowlistEnabled || !hasFeature('advanced_permissions')) return false
  const list = Array.isArray(s.ipAllowlist) ? s.ipAllowlist : []
  return !ipAllowed(getClientIP(c), list)
}

/** Same check for a raw Request (the WebSocket upgrade happens before the Hono app sees it). */
export function ipBlockedRequest(req: Request): Promise<boolean> {
  return ipBlocked({ req: { header: (n: string) => req.headers.get(n) ?? undefined } }, new URL(req.url).pathname)
}

export function ipAllowlist() {
  return createMiddleware(async (c, next) => {
    if (!(await ipBlocked(c, c.req.path))) return next()
    return c.json({ errorMessages: ['Access from this address is not allowed'], ipRestricted: true }, 403)
  })
}
