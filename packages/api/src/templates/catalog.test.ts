import { beforeEach, describe, expect, test } from 'bun:test';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { loadCatalog, loadCatalogBundle, parseCatalog, resolveListingUrl, clearCatalogCache, CatalogError, DEFAULT_CATALOG_URL } from './catalog';
import { signedMessage } from './catalog-signature';

const bundleText = readFileSync(new URL('./fixtures/bug-triage-basic.json', import.meta.url), 'utf8');
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const INDEX = 'https://cat.example.org/m/catalog/index.json';
const index = (over: object = {}) => JSON.stringify({ formatVersion: 1, signature: null, listings: [{ id: 'bug-triage-basic', kind: 'workflow', name: 'Bug triage', version: '1.0.0', path: 'templates/workflow/bug-triage-basic.json', sha256: sha(bundleText), ...over }] });
const env = { MARKETPLACE_CATALOG_URL: INDEX } as NodeJS.ProcessEnv;
const serve = (files: Record<string, string>) => async (url: string) => (url in files ? new Response(files[url]) : new Response('no', { status: 404 }));

beforeEach(() => clearCatalogCache());

// A throw-away key pair stands in for the vendor key: the private half signs, the public half is passed as an extra trusted key.
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const TEST_KEYS = JSON.stringify([{ kid: 'test-1', pem: publicKey.export({ type: 'spki', format: 'pem' }).toString() }]);
const signedEnv = { MARKETPLACE_CATALOG_URL: INDEX, VEQSIO_CATALOG_PUBLIC_KEYS: TEST_KEYS } as NodeJS.ProcessEnv;
function signedIndex(over: { tamper?: boolean; kid?: string } = {}) {
  const doc = JSON.parse(index());
  const value = sign(null, Buffer.from(signedMessage(doc.listings)), privateKey).toString('base64url');
  doc.signature = { kid: over.kid ?? 'test-1', value };
  if (over.tamper) doc.listings[0].sha256 = 'a'.repeat(64);
  return JSON.stringify(doc);
}

describe('catalog', () => {
  test('lists valid listings and marks the catalog as not verified', async () => {
    const c = await loadCatalog(env, serve({ [INDEX]: index() }));
    expect(c.verified).toBe(false);
    expect(c.listings.map((l) => l.id)).toEqual(['bug-triage-basic']);
  });
  test('drops malformed and duplicate listings', () => {
    const c = parseCatalog(JSON.parse(index()), 'x');
    const bad = parseCatalog({ formatVersion: 1, listings: [...c.listings, ...c.listings, { id: 'x' }, { ...c.listings[0], id: 'Bad Id' }, { ...c.listings[0], id: 'ok-one', sha256: 'zz' }] }, 'x');
    expect(bad.listings.length).toBe(1);
  });
  test('refuses an unknown format', async () => {
    await expect(loadCatalog(env, serve({ [INDEX]: '{"formatVersion":2,"listings":[]}' }))).rejects.toThrow('unexpected format');
  });
  test('downloads a bundle whose hash matches', async () => {
    const f = serve({ [INDEX]: index(), 'https://cat.example.org/m/templates/workflow/bug-triage-basic.json': bundleText });
    const r = await loadCatalogBundle('bug-triage-basic', env, f);
    expect((r.bundle as { id: string }).id).toBe('bug-triage-basic');
  });
  test('refuses a bundle that was swapped after the index was written', async () => {
    const f = serve({ [INDEX]: index(), 'https://cat.example.org/m/templates/workflow/bug-triage-basic.json': bundleText + ' ' });
    await expect(loadCatalogBundle('bug-triage-basic', env, f)).rejects.toThrow('does not match the hash');
  });
  test('refuses paths that leave the catalog repository', () => {
    for (const p of ['../x.json', '/etc/passwd', 'https://evil.example/x.json', 'a/../../b.json', '\\\\host\\x']) expect(() => resolveListingUrl(INDEX, p)).toThrow(CatalogError);
    expect(resolveListingUrl(INDEX, 'templates/a.json').toString()).toBe('https://cat.example.org/m/templates/a.json');
  });
  test('unknown id and unreachable catalog give plain errors', async () => {
    await expect(loadCatalogBundle('nope', env, serve({ [INDEX]: index() }))).rejects.toThrow('not in the catalog');
    clearCatalogCache();
    await expect(loadCatalog(env, serve({}))).rejects.toThrow('status 404');
  });

  test('a valid signature makes the catalog verified; layout of the file does not matter', async () => {
    const c = await loadCatalog(signedEnv, serve({ [INDEX]: JSON.stringify(JSON.parse(signedIndex()), null, 4) }));
    expect(c.verified).toBe(true);
    expect(c.signedBy).toBe('test-1');
  });
  test('a signature that does not match the listings refuses the whole catalog', async () => {
    await expect(loadCatalog(signedEnv, serve({ [INDEX]: signedIndex({ tamper: true }) }))).rejects.toThrow('signature is not valid');
  });
  test('a key this version does not know is refused with a hint to update', async () => {
    await expect(loadCatalog(signedEnv, serve({ [INDEX]: signedIndex({ kid: 'future-key' }) }))).rejects.toThrow('does not know');
  });
  test('a malformed signature is refused, not treated as unsigned', async () => {
    const doc = JSON.parse(index()); doc.signature = 'yes';
    await expect(loadCatalog(signedEnv, serve({ [INDEX]: JSON.stringify(doc) }))).rejects.toThrow('signature is not valid');
  });
  test('unsigned is allowed for a self-hosted catalog but refused for the official URL or when required', async () => {
    await expect(loadCatalog(env, serve({ [INDEX]: index() }))).resolves.toMatchObject({ verified: false });
    clearCatalogCache();
    await expect(loadCatalog({ ...env, MARKETPLACE_REQUIRE_SIGNATURE: '1' }, serve({ [INDEX]: index() }))).rejects.toThrow('not signed');
    clearCatalogCache();
    await expect(loadCatalog({} as NodeJS.ProcessEnv, serve({ [DEFAULT_CATALOG_URL]: index() }))).rejects.toThrow('not signed');
  });
  test('the real signed catalog made by veqsio-marketplace/scripts/sign.mjs verifies with the built-in key', () => {
    const raw = JSON.parse(readFileSync(new URL('./fixtures/signed-catalog-index.json', import.meta.url), 'utf8'));
    const c = parseCatalog(raw, DEFAULT_CATALOG_URL, {} as NodeJS.ProcessEnv);
    expect(c.verified).toBe(true);
    expect(c.signedBy).toBe('catalog-2026a');
    expect(c.listings.length).toBeGreaterThanOrEqual(6);
    // one changed character in any listing breaks it
    raw.listings[0].version = '9.9.9';
    expect(() => parseCatalog(raw, DEFAULT_CATALOG_URL, {} as NodeJS.ProcessEnv)).toThrow('signature is not valid');
  });
});
