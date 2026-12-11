import { verify } from './auth'
import { validateRequest, type UpdaterConfig, type UpgradeRequest } from './plan'
import { runUpgrade, type Outcome, type RunnerDeps } from './runner'

export interface UpgradeState {
  id: string | null
  version: string | null
  requestedBy: string | null
  status: 'idle' | 'running' | Outcome['status']
  step: string | null
  startedAt: string | null
  finishedAt: string | null
  error: string | null
  backup: string | null
  log: string[]
}

export const IDLE: UpgradeState = { id: null, version: null, requestedBy: null, status: 'idle', step: null, startedAt: null, finishedAt: null, error: null, backup: null, log: [] }
const MAX_LOG = 400

export interface ServerDeps {
  secret: string
  config: UpdaterConfig
  /** Builds the runner's dependencies for one upgrade; `log` and `setStep` write into the state. */
  makeRunner: (hooks: { log: (l: string) => void; setStep: (s: string) => void }) => RunnerDeps
  loadState: () => Promise<UpgradeState>
  saveState: (s: UpgradeState) => Promise<void>
  now?: () => number
  run?: (req: UpgradeRequest, d: RunnerDeps) => Promise<Outcome>
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

/** The HTTP surface: POST /upgrade starts one upgrade (202), GET /status reports it, GET /healthz answers without a signature. */
export function createHandler(deps: ServerDeps) {
  let state: UpgradeState | null = null
  const now = deps.now ?? Date.now
  const current = async () => (state ??= await deps.loadState())
  const save = async () => { if (state) await deps.saveState(state).catch(() => {}) }
  const run = deps.run ?? runUpgrade

  return async function handle(req: Request): Promise<Response> {
    const url = new URL(req.url)
    if (url.pathname === '/healthz' && req.method === 'GET') return json({ ok: true })
    const body = req.method === 'POST' ? await req.text() : ''
    if (!verify(deps.secret, req.headers.get('x-veqsio-timestamp'), req.headers.get('x-veqsio-signature'), body, Math.floor(now() / 1000))) return json({ error: 'unauthorized' }, 401)

    if (url.pathname === '/status' && req.method === 'GET') return json(await current())

    if (url.pathname === '/upgrade' && req.method === 'POST') {
      const s = await current()
      if (s.status === 'running') return json({ error: 'an upgrade is already running', id: s.id }, 409)
      let parsed: unknown
      try { parsed = JSON.parse(body) } catch { return json({ error: 'malformed request' }, 400) }
      const v = validateRequest(parsed, deps.config)
      if (!v.ok) return json({ error: v.error }, 400)
      state = { ...IDLE, id: v.req.id, version: v.req.version, requestedBy: v.req.requestedBy, status: 'running', step: 'preflight', startedAt: new Date(now()).toISOString() }
      await save()
      const mutate = (fn: (st: UpgradeState) => void) => { fn(state!); void save() }
      const runner = deps.makeRunner({
        log: (l) => mutate((st) => { st.log.push(`${new Date(now()).toISOString()} ${l}`.slice(0, 500)); if (st.log.length > MAX_LOG) st.log.splice(0, st.log.length - MAX_LOG) }),
        setStep: (step) => mutate((st) => { st.step = step }),
      })
      // not awaited: the API polls /status
      void run(v.req, runner).then(
        (o) => mutate((st) => { st.status = o.status; st.finishedAt = new Date(now()).toISOString(); st.error = 'error' in o ? o.error : null; st.backup = o.backup ?? null; st.step = o.status === 'succeeded' ? 'done' : st.step }),
        (e) => mutate((st) => { st.status = 'failed'; st.finishedAt = new Date(now()).toISOString(); st.error = String(e?.message ?? e).slice(0, 400) }),
      )
      return json({ id: v.req.id }, 202)
    }
    return json({ error: 'not found' }, 404)
  }
}
