import { describe, expect, test } from 'bun:test'
import { sign, verify } from './auth'
import { isPinnedImage, overrideYaml, validateRequest } from './plan'
import { runUpgrade, type Exec, type RunnerDeps } from './runner'
import { IDLE, createHandler, type UpgradeState } from './server'

const SECRET = 's'.repeat(40)
const PREFIX = 'ghcr.io/veqsio/'
const DIGEST = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const API = `ghcr.io/veqsio/api@sha256:${DIGEST}`
const WEB = `ghcr.io/veqsio/web@sha256:${DIGEST}`
const REQ = { id: '3f2a9c1e-0000-4000-8000-000000000001', version: '1.5.0', images: { api: API, web: WEB }, requestedBy: 'admin' }

describe('auth', () => {
  test('a signature verifies, a changed body or a stale time does not', () => {
    const ts = 1_800_000_000
    const sig = sign(SECRET, ts, '{"a":1}')
    expect(verify(SECRET, String(ts), sig, '{"a":1}', ts + 10)).toBe(true)
    expect(verify(SECRET, String(ts), sig, '{"a":2}', ts + 10)).toBe(false)
    expect(verify(SECRET, String(ts), sig, '{"a":1}', ts + 500)).toBe(false)
    expect(verify('x'.repeat(40), String(ts), sig, '{"a":1}', ts)).toBe(false)
    expect(verify(SECRET, null, sig, '', ts)).toBe(false)
    expect(verify(SECRET, String(ts), 'zz', '', ts)).toBe(false)
  })
  test('a short secret never verifies', () => {
    const ts = 1_800_000_000
    expect(verify('short', String(ts), sign('short', ts, ''), '', ts)).toBe(false)
  })
})

describe('plan', () => {
  test('images must be pinned and from the allowed registry', () => {
    expect(isPinnedImage(API, PREFIX)).toBe(true)
    expect(isPinnedImage('ghcr.io/veqsio/api:latest', PREFIX)).toBe(false)
    expect(isPinnedImage(`evil.example/api@sha256:${DIGEST}`, PREFIX)).toBe(false)
    expect(isPinnedImage(`ghcr.io/veqsio/api@sha256:${DIGEST.slice(1)}`, PREFIX)).toBe(false)
    expect(isPinnedImage(`ghcr.io/veqsio/api@sha256:${DIGEST}; rm -rf /`, PREFIX)).toBe(false)
    expect(isPinnedImage(API, '')).toBe(false)
  })
  test('request validation', () => {
    expect(validateRequest(REQ, { allowedPrefix: PREFIX }).ok).toBe(true)
    expect(validateRequest({ ...REQ, version: '1.5' }, { allowedPrefix: PREFIX }).ok).toBe(false)
    expect(validateRequest({ ...REQ, id: '../x' }, { allowedPrefix: PREFIX }).ok).toBe(false)
    expect(validateRequest({ ...REQ, images: { api: API, web: 'nginx:latest' } }, { allowedPrefix: PREFIX }).ok).toBe(false)
    expect(validateRequest(null, { allowedPrefix: PREFIX }).ok).toBe(false)
    expect(validateRequest(REQ, { allowedPrefix: '' }).ok).toBe(false)
  })
  test('override names both images and never pulls', () => {
    const y = overrideYaml({ api: API, web: WEB })
    expect(y).toContain(`image: ${API}`)
    expect(y.match(/pull_policy: never/g)?.length).toBe(2)
  })
})

/** A fake host: records commands, answers by pattern, and a health check driven by a script. */
function host(opts: { fail?: (cmd: string[]) => boolean; health?: Array<{ ok: boolean; version?: string }>; backupBytes?: number } = {}) {
  const cmds: string[][] = []
  const files = new Map<string, string>()
  const steps: string[] = []
  const logs: string[] = []
  let healthCalls = 0
  let time = 0
  const exec: Exec = async (cmd) => {
    cmds.push(cmd)
    if (opts.fail?.(cmd)) return { code: 1, stdout: '', stderr: 'boom' }
    if (cmd[1] === 'inspect') return { code: 0, stdout: 'sha256:oldapi sha256:oldweb\n', stderr: '' }
    return { code: 0, stdout: '', stderr: '' }
  }
  const deps: RunnerDeps = {
    exec,
    fetchHealth: async () => { const h = (opts.health ?? [{ ok: true, version: '1.5.0' }])[Math.min(healthCalls++, (opts.health?.length ?? 1) - 1)]; return h },
    writeFile: async (p, c) => { files.set(p, c) },
    removeFile: async (p) => { files.delete(p) },
    fileSize: async () => opts.backupBytes ?? 1234,
    sleep: async (ms) => { time += ms },
    now: () => 1_800_000_000_000 + time,
    config: { composeFile: '/srv/c.yml', overrideFile: '/srv/o.yml', envFile: '/srv/.env', backupDir: '/srv/backups', network: 'net', healthTimeoutMs: 9000, healthIntervalMs: 3000 },
    log: (l) => logs.push(l),
    setStep: (s) => steps.push(s),
  }
  return { cmds, files, steps, logs, deps }
}
const has = (cmds: string[][], ...parts: string[]) => cmds.some((c) => parts.every((p) => c.includes(p)))
const index = (cmds: string[][], part: string) => cmds.findIndex((c) => c.includes(part))

describe('runUpgrade', () => {
  test('happy path: backup, pull both images, migrate, restart, healthy', async () => {
    const h = host()
    const o = await runUpgrade(REQ, h.deps)
    expect(o.status).toBe('succeeded')
    expect(h.steps).toEqual(['preflight', 'backup', 'pull', 'migrate', 'restart', 'health', 'done'])
    expect(has(h.cmds, 'pull', API)).toBe(true)
    expect(has(h.cmds, 'pull', WEB)).toBe(true)
    expect(has(h.cmds, 'run', '--env-file', '/srv/.env', API, 'packages/db/migrate.ts')).toBe(true)
    // backup (pg_dump) before pull before migrate before restart
    const order = ['pg_dump', 'pull', 'packages/db/migrate.ts', 'up'].map((p) => h.cmds.findIndex((c) => c.some((a) => (p === 'up' || p === 'pull' ? a === p : a.includes(p)))))
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(h.files.get('/srv/o.yml')).toContain(API)
    expect(o.status === 'succeeded' && o.backup).toContain('/srv/backups/pre-upgrade-1.5.0-')
  })
  test('nothing is run through a shell', async () => {
    const h = host()
    await runUpgrade(REQ, h.deps)
    for (const c of h.cmds) expect(['sh', 'bash'].includes(c[0])).toBe(false)
  })
  test('an empty backup stops everything before images are pulled', async () => {
    const h = host({ backupBytes: 0 })
    const o = await runUpgrade(REQ, h.deps)
    expect(o.status).toBe('failed')
    expect(has(h.cmds, 'pull')).toBe(false)
    expect(h.files.size).toBe(0)
  })
  test('a failed pull leaves the running version alone (no rollback needed)', async () => {
    const h = host({ fail: (c) => c[1] === 'pull' })
    const o = await runUpgrade(REQ, h.deps)
    expect(o.status).toBe('failed')
    expect(h.files.size).toBe(0)
    expect(h.cmds.some((c) => c.includes('up'))).toBe(false)
  })
  test('a failed migration does not restart anything', async () => {
    const h = host({ fail: (c) => c.includes('packages/db/migrate.ts') })
    const o = await runUpgrade(REQ, h.deps)
    expect(o.status).toBe('failed')
    expect(h.cmds.some((c) => c.includes('up'))).toBe(false)
    expect(o.status === 'failed' && o.backup).toBeTruthy()
  })
  test('unhealthy new version: back to the old images, override removed, backup named', async () => {
    const h = host({ health: [{ ok: false }, { ok: false }, { ok: false }, { ok: false }, { ok: true }] })
    const o = await runUpgrade(REQ, h.deps)
    expect(o.status).toBe('rolled_back')
    expect(h.steps).toContain('rollback')
    const ups = h.cmds.filter((c) => c.includes('up'))
    expect(ups.length).toBe(2)
    expect(h.files.has('/srv/o.yml')).toBe(false)
    expect(o.status === 'rolled_back' && o.backup).toContain('pre-upgrade-1.5.0')
  })
  test('wrong version answering counts as unhealthy', async () => {
    const h = host({ health: [{ ok: true, version: '1.4.0' }] })
    const o = await runUpgrade(REQ, h.deps)
    expect(['rolled_back', 'rollback_failed']).toContain(o.status)
  })
  test('rollback that cannot be healthy is reported as such and keeps the override for inspection', async () => {
    const h = host({ health: [{ ok: false }] })
    const o = await runUpgrade(REQ, h.deps)
    expect(o.status).toBe('rollback_failed')
    expect(h.files.has('/srv/o.yml')).toBe(true)
  })
})

describe('server', () => {
  function server(run?: Parameters<typeof createHandler>[0]['run']) {
    let saved: UpgradeState = { ...IDLE }
    const h = host()
    const handle = createHandler({
      secret: SECRET, config: { allowedPrefix: PREFIX },
      makeRunner: () => h.deps, loadState: async () => saved, saveState: async (s) => { saved = JSON.parse(JSON.stringify(s)) },
      now: () => 1_800_000_000_000, run,
    })
    const call = (path: string, method: string, body = '', sigBody = body, ts = Math.floor(1_800_000_000)) => handle(new Request(`http://u${path}`, {
      method, body: method === 'POST' ? body : undefined,
      headers: { 'x-veqsio-timestamp': String(ts), 'x-veqsio-signature': sign(SECRET, ts, sigBody) },
    }))
    return { call, handle, saved: () => saved }
  }
  test('health is open, everything else needs the signature', async () => {
    const s = server()
    expect((await s.handle(new Request('http://u/healthz'))).status).toBe(200)
    expect((await s.handle(new Request('http://u/status'))).status).toBe(401)
    expect((await s.call('/upgrade', 'POST', JSON.stringify(REQ), '{}')).status).toBe(401)
  })
  test('an invalid request is refused before anything runs', async () => {
    let ran = false
    const s = server(async () => { ran = true; return { status: 'succeeded', backup: 'x' } })
    const res = await s.call('/upgrade', 'POST', JSON.stringify({ ...REQ, images: { api: 'nginx', web: 'nginx' } }))
    expect(res.status).toBe(400)
    expect(ran).toBe(false)
  })
  test('one upgrade at a time; the result lands in the status', async () => {
    let finish!: (o: any) => void
    const s = server(() => new Promise((r) => { finish = r }))
    const first = await s.call('/upgrade', 'POST', JSON.stringify(REQ))
    expect(first.status).toBe(202)
    expect((await s.call('/upgrade', 'POST', JSON.stringify(REQ))).status).toBe(409)
    expect(((await (await s.call('/status', 'GET')).json()) as UpgradeState).status).toBe('running')
    finish({ status: 'succeeded', backup: '/b.dump' })
    await new Promise((r) => setTimeout(r, 5))
    const st = (await (await s.call('/status', 'GET')).json()) as UpgradeState
    expect(st.status).toBe('succeeded')
    expect(st.backup).toBe('/b.dump')
    expect(s.saved().status).toBe('succeeded')
    // after a finished upgrade a new one may start
    expect((await s.call('/upgrade', 'POST', JSON.stringify(REQ))).status).toBe(202)
  })
  test('a crash inside the runner is reported as failed', async () => {
    const s = server(async () => { throw new Error('kaboom') })
    await s.call('/upgrade', 'POST', JSON.stringify(REQ))
    await new Promise((r) => setTimeout(r, 5))
    const st = (await (await s.call('/status', 'GET')).json()) as UpgradeState
    expect(st.status).toBe('failed')
    expect(st.error).toContain('kaboom')
  })
})
