/**
 * Veqsio updater: a small service that applies a release on the host. It is the only thing that talks to Docker; the API
 * (which never gets the socket) asks it over the internal network with a signed request.
 *
 * Configuration (environment):
 *   UPDATER_SECRET            shared with the API, at least 32 characters (required)
 *   UPDATER_ALLOWED_REGISTRY  registry prefix images must come from, e.g. ghcr.io/veqsio/ (required)
 *   UPDATER_COMPOSE_FILE      compose file of the installation (default /srv/veqsio/docker-compose.prod.yml)
 *   UPDATER_ENV_FILE          .env of the installation, handed to the migration container
 *   UPDATER_BACKUP_DIR        where pre-upgrade dumps are kept
 *   UPDATER_NETWORK           docker network of the compose project (default veqsio_default)
 *   UPDATER_HEALTH_URL        default http://veqsio-api:3000/rest/api/2/serverInfo
 *   UPDATER_STATE_FILE        default /var/lib/veqsio-updater/state.json
 *   UPDATER_PORT              default 3050
 */
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { spawn } from 'node:child_process'
import { createReadStream, createWriteStream } from 'node:fs'
import { IDLE, createHandler, type UpgradeState } from './server'
import type { Exec, ExecOptions, RunnerDeps } from './runner'

const env = process.env
const secret = env.UPDATER_SECRET ?? ''
const allowedPrefix = env.UPDATER_ALLOWED_REGISTRY ?? ''
if (secret.length < 32) { console.error('UPDATER_SECRET must be at least 32 characters'); process.exit(1) }
if (!allowedPrefix) { console.error('UPDATER_ALLOWED_REGISTRY is required'); process.exit(1) }

const stateFile = env.UPDATER_STATE_FILE ?? '/var/lib/veqsio-updater/state.json'
const config: RunnerDeps['config'] = {
  composeFile: env.UPDATER_COMPOSE_FILE ?? '/srv/veqsio/docker-compose.prod.yml',
  overrideFile: env.UPDATER_OVERRIDE_FILE ?? '/srv/veqsio/docker-compose.updater.override.yml',
  envFile: env.UPDATER_ENV_FILE ?? '/srv/veqsio/.env',
  backupDir: env.UPDATER_BACKUP_DIR ?? '/srv/veqsio/backups',
  network: env.UPDATER_NETWORK ?? 'veqsio_default',
  healthTimeoutMs: Number(env.UPDATER_HEALTH_TIMEOUT_MS ?? 180_000),
  healthIntervalMs: 3000,
}
const healthUrl = env.UPDATER_HEALTH_URL ?? 'http://veqsio-api:3000/rest/api/2/serverInfo'

const exec: Exec = (cmd, opts: ExecOptions = {}) => new Promise((resolve) => {
  const child = spawn(cmd[0], cmd.slice(1), { stdio: [opts.stdinFile ? 'pipe' : 'ignore', opts.stdoutFile ? 'pipe' : 'pipe', 'pipe'] })
  let stdout = '', stderr = ''
  const out = opts.stdoutFile ? createWriteStream(opts.stdoutFile, { mode: 0o600 }) : null
  if (opts.stdinFile) createReadStream(opts.stdinFile).pipe(child.stdin!)
  child.stdout!.on('data', (b) => { if (out) out.write(b); else if (stdout.length < 20_000) stdout += b })
  child.stderr!.on('data', (b) => { if (stderr.length < 20_000) stderr += b })
  const timer = opts.timeoutMs ? setTimeout(() => child.kill('SIGKILL'), opts.timeoutMs) : null
  child.on('error', (e) => { timer && clearTimeout(timer); resolve({ code: 127, stdout, stderr: String(e) }) })
  child.on('close', (code) => { timer && clearTimeout(timer); out ? out.end(() => resolve({ code: code ?? 1, stdout, stderr })) : resolve({ code: code ?? 1, stdout, stderr }) })
})

const handler = createHandler({
  secret,
  config: { allowedPrefix },
  loadState: async () => {
    try {
      const s = JSON.parse(await readFile(stateFile, 'utf8')) as UpgradeState
      // a restart in the middle of an upgrade leaves "running" behind: say so instead of blocking new requests forever
      return s.status === 'running' ? { ...s, status: 'failed', error: 'the updater restarted while the upgrade was running; check the host and the backup' } : s
    } catch { return { ...IDLE } }
  },
  saveState: async (s) => { await mkdir(dirname(stateFile), { recursive: true }); await writeFile(`${stateFile}.tmp`, JSON.stringify(s), { mode: 0o600 }); await rename(`${stateFile}.tmp`, stateFile) },
  makeRunner: (hooks) => ({
    exec,
    fetchHealth: async () => {
      const r = await fetch(healthUrl, { signal: AbortSignal.timeout(5000) })
      if (!r.ok) return { ok: false }
      const j = (await r.json().catch(() => ({}))) as { version?: string }
      return { ok: true, version: j.version }
    },
    writeFile: (p, c) => writeFile(p, c, { mode: 0o644 }),
    removeFile: (p) => rm(p, { force: true }),
    fileSize: async (p) => (await stat(p)).size,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    now: Date.now,
    config,
    ...hooks,
  }),
})

Bun.serve({ port: Number(env.UPDATER_PORT ?? 3050), fetch: handler })
console.log(`updater listening on ${env.UPDATER_PORT ?? 3050}`)
