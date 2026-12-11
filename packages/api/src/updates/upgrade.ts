/**
 * The Upgrade button, API side. The API never touches Docker: it checks that the wanted version is in the signed release
 * manifest and can be installed here, switches maintenance mode on, and asks the separate updater service (signed request).
 * The updater keeps the state of the upgrade; the API only relays it and writes the audit log.
 */
import { randomUUID } from 'node:crypto'
import { signUpdaterRequest } from './updater-auth'
import { compareVersions, type ReleaseEntry, type ReleaseImages, type UpdateStatus } from './releases'

export interface UpdaterConfig { url: string; secret: string }

/** null when the updater is not set up: the button then explains how instead of failing. */
export function updaterConfig(env: NodeJS.ProcessEnv = process.env): UpdaterConfig | null {
  const url = (env.VEQSIO_UPDATER_URL ?? '').trim().replace(/\/+$/, '')
  const secret = env.VEQSIO_UPDATER_SECRET ?? ''
  if (!url || secret.length < 32) return null
  try { const u = new URL(url); if (u.protocol !== 'http:' && u.protocol !== 'https:') return null } catch { return null }
  return { url, secret }
}

export type PlanResult =
  | { ok: true; release: ReleaseEntry; images: ReleaseImages }
  | { ok: false; code: 'no_manifest' | 'unknown_version' | 'not_newer' | 'needs_intermediate' | 'no_images' }

/** Pure: may this instance install `wanted` through the administration? Only versions of the signed manifest, only upwards, only with pinned images. */
export function planUpgrade(status: UpdateStatus, wanted: string, current: string): PlanResult {
  if (status.status !== 'ok') return { ok: false, code: 'no_manifest' }
  const release = status.notes.find((r) => r.version === wanted)
  if (!release) return { ok: false, code: compareVersions(wanted, current) <= 0 ? 'not_newer' : 'unknown_version' }
  if (compareVersions(release.version, current) <= 0) return { ok: false, code: 'not_newer' }
  if (release.minFrom && compareVersions(current, release.minFrom) < 0) return { ok: false, code: 'needs_intermediate' }
  if (!release.images) return { ok: false, code: 'no_images' }
  return { ok: true, release, images: release.images }
}

export interface UpdaterState {
  id: string | null
  version: string | null
  requestedBy: string | null
  status: 'idle' | 'running' | 'succeeded' | 'failed' | 'rolled_back' | 'rollback_failed'
  step: string | null
  startedAt: string | null
  finishedAt: string | null
  error: string | null
  backup: string | null
  log: string[]
}
export const isFinished = (s: UpdaterState) => s.status !== 'idle' && s.status !== 'running'

type Fetch = typeof fetch

export async function callUpdater(cfg: UpdaterConfig, path: string, method: 'GET' | 'POST', body = '', fetchImpl?: Fetch, now = Date.now()): Promise<{ ok: boolean; status: number; json: any }> {
  const ts = Math.floor(now / 1000)
  const headers: Record<string, string> = { 'x-veqsio-timestamp': String(ts), 'x-veqsio-signature': signUpdaterRequest(cfg.secret, ts, body), 'content-type': 'application/json' }
  const f = fetchImpl ?? fetch
  const res = await f(`${cfg.url}${path}`, { method, headers, body: method === 'POST' ? body : undefined, signal: AbortSignal.timeout(10_000) })
  const json = await res.json().catch(() => ({}))
  return { ok: res.ok, status: res.status, json }
}

export function newUpgradeId() { return randomUUID() }
