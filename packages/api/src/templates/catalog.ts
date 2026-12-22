import { createHash } from 'node:crypto';
import { outboundFetch } from '../security/outbound';
import { catalogPublicKeys } from './catalog-keys';
import { checkCatalogSignature, type SignedListing } from './catalog-signature';

/**
 * The template catalog (veqsio-marketplace repository, catalog/index.json). Fetched by the server, never by the browser,
 * through the egress guard. A listing's file is checked against the sha256 in the index before anything is shown.
 *
 * The index carries an Ed25519 signature over its listings (see catalog-signature.ts). `verified` is true only when it verifies against a
 * built-in key. A signature that is present but wrong is refused outright. An unsigned index is refused for the official catalog and when
 * MARKETPLACE_REQUIRE_SIGNATURE=1; a catalog you point MARKETPLACE_CATALOG_URL at yourself may be unsigned (shown as not verified).
 * Either way every import is preview-first and confirmed by an administrator.
 */
export const DEFAULT_CATALOG_URL = 'https://marketplace.veqsio.com/catalog/index.json';
export const MAX_INDEX_BYTES = 512 * 1024;
export const MAX_BUNDLE_FILE_BYTES = 256 * 1024;
const TIMEOUT_MS = 10_000;

export interface Listing { id: string; kind: string; name: string; description: string; tags: string[]; version: string; path: string; sha256: string }
export interface Catalog { source: string; verified: boolean; /** key id of the valid signature */ signedBy?: string; /** ISO date the catalog was signed, used for rollback detection */ publishedAt?: string; listings: Listing[] }

export class CatalogError extends Error {}

export function catalogUrl(env: NodeJS.ProcessEnv = process.env): string {
  return (env.MARKETPLACE_CATALOG_URL || DEFAULT_CATALOG_URL).trim();
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export function parseCatalog(raw: unknown, source: string, env: NodeJS.ProcessEnv = process.env): Catalog {
  if (!isObj(raw) || raw.formatVersion !== 1 || !Array.isArray(raw.listings)) throw new CatalogError('The catalog has an unexpected format');
  const publishedAt = typeof raw.publishedAt === 'string' ? raw.publishedAt : null;
  const sig = checkCatalogSignature(raw.signature, raw.listings.slice(0, 500) as SignedListing[], catalogPublicKeys(env), publishedAt);
  if (sig.status === 'invalid' || sig.status === 'malformed') throw new CatalogError('The catalog signature is not valid, so the catalog was refused');
  if (sig.status === 'unknown_key') throw new CatalogError('The catalog is signed with a key this version of Veqsio does not know. Update Veqsio, then try again');
  if (sig.status === 'unsigned' && (env.MARKETPLACE_REQUIRE_SIGNATURE === '1' || source === DEFAULT_CATALOG_URL)) throw new CatalogError('The catalog is not signed, so it was refused');
  const seen = new Set<string>();
  const listings: Listing[] = [];
  for (const l of raw.listings.slice(0, 500)) {
    if (!isObj(l)) continue;
    const ok = ['id', 'kind', 'name', 'version', 'path', 'sha256'].every((k) => typeof l[k] === 'string' && (l[k] as string).length > 0 && (l[k] as string).length <= 300);
    if (!ok || !/^[a-f0-9]{64}$/.test(l.sha256 as string) || !/^[a-z][a-z0-9-]{2,60}$/.test(l.id as string) || seen.has(l.id as string)) continue;
    seen.add(l.id as string);
    const description = typeof l.description === 'string' ? l.description.slice(0, 500) : '';
    const tags = Array.isArray(l.tags) ? l.tags.filter((t): t is string => typeof t === 'string' && t.length <= 30).slice(0, 10) : [];
    listings.push({ id: l.id as string, kind: l.kind as string, name: l.name as string, description, tags, version: l.version as string, path: l.path as string, sha256: l.sha256 as string });
  }
  const pa = publishedAt || undefined;
  return sig.status === 'valid' ? { source, verified: true, signedBy: sig.kid, publishedAt: pa, listings } : { source, verified: false, publishedAt: pa, listings };
}

/** A listing path is relative to the repository root, i.e. the parent of the catalog folder. Anything that leaves it is refused. */
export function resolveListingUrl(indexUrl: string, path: string): URL {
  if (/^[a-z][a-z0-9+.-]*:/i.test(path) || path.startsWith('/') || path.startsWith('\\') || path.split(/[\\/]/).includes('..')) throw new CatalogError('The listing path is not allowed');
  const index = new URL(indexUrl);
  const root = new URL('../', index);
  const url = new URL(path, root);
  if (url.origin !== root.origin || !url.pathname.startsWith(root.pathname)) throw new CatalogError('The listing path is not allowed');
  return url;
}

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

async function readCapped(res: Response, max: number): Promise<string> {
  const len = Number(res.headers.get('content-length') ?? 0);
  if (len > max) throw new CatalogError('The file is larger than allowed');
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.byteLength > max) throw new CatalogError('The file is larger than allowed');
  return new TextDecoder().decode(buf);
}

async function getText(url: string, max: number, f: FetchLike): Promise<string> {
  let res: Response;
  try { res = await f(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { Accept: 'application/json' } }); }
  catch (e) { throw new CatalogError(`Could not reach the catalog (${(e as Error).message})`); }
  if (!res.ok) throw new CatalogError(`The catalog answered with status ${res.status}`);
  return readCapped(res, max);
}

const defaultFetch: FetchLike = (url, init) => outboundFetch(url, { ...init, redirect: 'manual' }, { maxRedirects: 3 });

let cache: { at: number; url: string; catalog: Catalog } | null = null;
export function clearCatalogCache() { cache = null; }

export async function loadCatalog(env: NodeJS.ProcessEnv = process.env, f: FetchLike = defaultFetch, now: number = Date.now()): Promise<Catalog> {
  const url = catalogUrl(env);
  if (cache && cache.url === url && now - cache.at < 5 * 60_000) return cache.catalog;
  const text = await getText(url, MAX_INDEX_BYTES, f);
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new CatalogError('The catalog is not valid JSON'); }
  const catalog = parseCatalog(raw, url, env);
  // Rollback protection: reject a newly fetched signed catalog that is older than the one already cached.
  // This catches replays of old signed indexes within a server session; across restarts only the signed-payload date protects.
  if (catalog.publishedAt && cache?.url === url && cache.catalog.publishedAt && cache.catalog.publishedAt > catalog.publishedAt) {
    throw new CatalogError('The catalog appears to be older than the previously loaded one and was refused');
  }
  cache = { at: now, url, catalog };
  return catalog;
}

/** Downloads a listing's bundle and refuses it when it differs from the hash in the index. */
export async function loadCatalogBundle(id: string, env: NodeJS.ProcessEnv = process.env, f: FetchLike = defaultFetch): Promise<{ listing: Listing; bundle: unknown }> {
  const catalog = await loadCatalog(env, f);
  const listing = catalog.listings.find((l) => l.id === id);
  if (!listing) throw new CatalogError('That template is not in the catalog');
  const text = await getText(resolveListingUrl(catalog.source, listing.path).toString(), MAX_BUNDLE_FILE_BYTES, f);
  if (createHash('sha256').update(text).digest('hex') !== listing.sha256) throw new CatalogError('The downloaded file does not match the hash in the catalog, so it was refused');
  try { return { listing, bundle: JSON.parse(text) }; } catch { throw new CatalogError('The template file is not valid JSON'); }
}
