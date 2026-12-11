import { describe, expect, test } from 'bun:test'
import { sign as updaterSign } from '../../../updater/src/auth'
import { signUpdaterRequest } from './updater-auth'
import { assess, parseImages, type ReleaseManifest } from './releases'
import { callUpdater, isFinished, planUpgrade, updaterConfig, type UpdaterState } from './upgrade'

const IMG = { api: 'ghcr.io/veqsio/api@sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', web: 'ghcr.io/veqsio/web@sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' }
const manifest = (extra: Partial<ReleaseManifest['releases'][0]> = {}): ReleaseManifest => ({
  latest: '1.5.0',
  releases: [{ version: '1.5.0', security: false, notes: '', images: IMG, ...extra }, { version: '1.4.5', security: true, notes: '' }],
})
const status = (m: ReleaseManifest, current = '1.4.0') => assess(m, current)

describe('signature agrees with the updater service', () => {
  test('same input, same HMAC', () => {
    const secret = 's'.repeat(40)
    expect(signUpdaterRequest(secret, 1_800_000_000, '{"a":1}')).toBe(updaterSign(secret, 1_800_000_000, '{"a":1}'))
  })
})

describe('parseImages', () => {
  test('only digest-pinned references', () => {
    expect(parseImages(IMG)).toEqual(IMG)
    expect(parseImages({ api: 'ghcr.io/veqsio/api:latest', web: IMG.web })).toBeUndefined()
    expect(parseImages({ api: IMG.api })).toBeUndefined()
    expect(parseImages(null)).toBeUndefined()
  })
})

describe('planUpgrade', () => {
  test('a newer release with images is allowed', () => {
    const p = planUpgrade(status(manifest()), '1.5.0', '1.4.0')
    expect(p.ok).toBe(true)
    expect(p.ok && p.images).toEqual(IMG)
  })
  test('without a trusted manifest nothing is allowed', () => {
    expect(planUpgrade({ status: 'untrusted', reason: 'bad_signature' }, '1.5.0', '1.4.0')).toEqual({ ok: false, code: 'no_manifest' })
    expect(planUpgrade({ status: 'not_configured' }, '1.5.0', '1.4.0')).toEqual({ ok: false, code: 'no_manifest' })
  })
  test('a version that is not in the manifest is refused', () => {
    expect(planUpgrade(status(manifest()), '9.9.9', '1.4.0')).toEqual({ ok: false, code: 'unknown_version' })
  })
  test('the installed or an older version is refused (no downgrade)', () => {
    expect(planUpgrade(status(manifest()), '1.4.0', '1.4.0')).toEqual({ ok: false, code: 'not_newer' })
    expect(planUpgrade(status(manifest()), '1.3.0', '1.4.0')).toEqual({ ok: false, code: 'not_newer' })
  })
  test('a release that needs an intermediate version is refused', () => {
    expect(planUpgrade(status(manifest({ minFrom: '1.4.2' })), '1.5.0', '1.4.0')).toEqual({ ok: false, code: 'needs_intermediate' })
  })
  test('a release without pinned images cannot be installed from the administration', () => {
    expect(planUpgrade(status(manifest({ images: undefined })), '1.5.0', '1.4.0')).toEqual({ ok: false, code: 'no_images' })
    expect(planUpgrade(status(manifest()), '1.4.5', '1.4.0')).toEqual({ ok: false, code: 'no_images' })
  })
})

describe('updaterConfig', () => {
  const secret = 's'.repeat(32)
  test('needs a url and a long secret', () => {
    expect(updaterConfig({ VEQSIO_UPDATER_URL: 'http://updater:3050/', VEQSIO_UPDATER_SECRET: secret })).toEqual({ url: 'http://updater:3050', secret })
    expect(updaterConfig({ VEQSIO_UPDATER_URL: 'http://updater:3050', VEQSIO_UPDATER_SECRET: 'short' })).toBeNull()
    expect(updaterConfig({ VEQSIO_UPDATER_SECRET: secret })).toBeNull()
    expect(updaterConfig({ VEQSIO_UPDATER_URL: 'file:///etc/passwd', VEQSIO_UPDATER_SECRET: secret })).toBeNull()
  })
})

describe('callUpdater', () => {
  test('sends the signature and timestamp the updater checks', async () => {
    const secret = 's'.repeat(40)
    let seen: { url: string; headers: Record<string, string>; body: string } | null = null
    const fake = (async (url: string, init: any) => { seen = { url, headers: init.headers, body: init.body }; return new Response('{"id":"x"}', { status: 202 }) }) as unknown as typeof fetch
    const r = await callUpdater({ url: 'http://u:3050', secret }, '/upgrade', 'POST', '{"id":"x"}', fake, 1_800_000_000_000)
    expect(r.status).toBe(202)
    expect(seen!.url).toBe('http://u:3050/upgrade')
    expect(seen!.headers['x-veqsio-timestamp']).toBe('1800000000')
    expect(seen!.headers['x-veqsio-signature']).toBe(updaterSign(secret, 1_800_000_000, '{"id":"x"}'))
  })
  test('finished states', () => {
    const base = { id: 'a', version: '1', requestedBy: 'x', step: null, startedAt: null, finishedAt: null, error: null, backup: null, log: [] }
    expect(isFinished({ ...base, status: 'running' } as UpdaterState)).toBe(false)
    expect(isFinished({ ...base, status: 'idle' } as UpdaterState)).toBe(false)
    for (const s of ['succeeded', 'failed', 'rolled_back', 'rollback_failed'] as const) expect(isFinished({ ...base, status: s })).toBe(true)
  })
})
