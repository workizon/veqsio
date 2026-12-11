/**
 * What an upgrade request must look like before anything on the host is touched. Pure: no I/O.
 */
export interface UpgradeRequest {
  /** Id chosen by the API, echoed in the status. */
  id: string
  version: string
  images: { api: string; web: string }
  requestedBy: string
}

export interface UpdaterConfig {
  /** Registry prefix images must come from, e.g. "ghcr.io/veqsio/". Required: an empty prefix would allow any registry. */
  allowedPrefix: string
}

const DIGEST_REF = /^[a-z0-9]+(?:[._-][a-z0-9]+)*(?::[0-9]{1,5})?(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)+@sha256:[0-9a-f]{64}$/
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/
const ID = /^[0-9a-f-]{8,64}$/i

/** An image reference is accepted only as `registry/path@sha256:<64 hex>`: pinned by content, never by a movable tag. */
export function isPinnedImage(ref: unknown, allowedPrefix: string): ref is string {
  return typeof ref === 'string' && allowedPrefix.length > 0 && ref.startsWith(allowedPrefix) && DIGEST_REF.test(ref)
}

export function validateRequest(raw: unknown, cfg: UpdaterConfig): { ok: true; req: UpgradeRequest } | { ok: false; error: string } {
  const r = raw as Partial<UpgradeRequest> | null
  if (!r || typeof r !== 'object') return { ok: false, error: 'malformed request' }
  if (typeof r.id !== 'string' || !ID.test(r.id)) return { ok: false, error: 'bad id' }
  if (typeof r.version !== 'string' || !VERSION.test(r.version)) return { ok: false, error: 'bad version' }
  if (typeof r.requestedBy !== 'string' || r.requestedBy.length === 0 || r.requestedBy.length > 255) return { ok: false, error: 'bad requester' }
  if (!cfg.allowedPrefix) return { ok: false, error: 'updater has no allowed registry configured' }
  const images = r.images as Partial<UpgradeRequest['images']> | undefined
  if (!isPinnedImage(images?.api, cfg.allowedPrefix) || !isPinnedImage(images?.web, cfg.allowedPrefix)) {
    return { ok: false, error: `images must be pinned by sha256 digest and come from ${cfg.allowedPrefix}` }
  }
  return { ok: true, req: { id: r.id, version: r.version, images: { api: images!.api!, web: images!.web! }, requestedBy: r.requestedBy } }
}

/** The compose override that points the two application services at the given images. */
export function overrideYaml(images: { api: string; web: string }): string {
  return `# written by the Veqsio updater; delete this file to go back to the images built from source\nservices:\n  api:\n    image: ${images.api}\n    pull_policy: never\n  web:\n    image: ${images.web}\n    pull_policy: never\n`
}
