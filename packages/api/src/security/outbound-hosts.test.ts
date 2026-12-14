import { describe, expect, test } from 'bun:test';
import { hostAllowedForEgress, hostBlockedForEgress } from './outbound';

const cloud = { VEQSIO_CLOUD: '1' } as NodeJS.ProcessEnv;
const selfHosted = {} as NodeJS.ProcessEnv;
const resolveTo = (...addrs: string[]) => (async () => addrs.map((address) => ({ address, family: 4 }))) as any;
const resolveFails = (async () => { throw new Error('ENOTFOUND'); }) as any;

describe('mail and directory hosts (egress)', () => {
  test('metadata and link-local are refused everywhere', () => {
    for (const env of [cloud, selfHosted]) {
      expect(hostBlockedForEgress('169.254.169.254', env)).toBe(true);
      expect(hostBlockedForEgress('metadata.google.internal', env)).toBe(true);
      expect(hostBlockedForEgress('[fe80::1]', env)).toBe(true);
      expect(hostBlockedForEgress('', env)).toBe(true);
    }
  });

  test('internal hosts are refused on Cloud only', () => {
    for (const h of ['127.0.0.1', '10.0.0.5', '172.18.0.3', '192.168.1.1', 'localhost', '::1', 'redis.internal']) {
      expect(hostBlockedForEgress(h, cloud)).toBe(true);
      expect(hostBlockedForEgress(h, selfHosted)).toBe(false);
    }
    expect(hostBlockedForEgress('mail.example.com', cloud)).toBe(false);
  });

  test('a public name that resolves inside is refused', async () => {
    expect(await hostAllowedForEgress('mail.example.com', cloud, resolveTo('93.184.216.34'))).toBe(true);
    expect(await hostAllowedForEgress('evil.example.com', cloud, resolveTo('127.0.0.1'))).toBe(false);
    expect(await hostAllowedForEgress('evil.example.com', cloud, resolveTo('93.184.216.34', '10.0.0.1'))).toBe(false);
    expect(await hostAllowedForEgress('evil.example.com', selfHosted, resolveTo('169.254.169.254'))).toBe(false);
    expect(await hostAllowedForEgress('lan-mail.corp', selfHosted, resolveTo('10.1.2.3'))).toBe(true);
  });

  test('an unresolvable name is refused on Cloud, tolerated elsewhere', async () => {
    expect(await hostAllowedForEgress('nope.example.com', cloud, resolveFails)).toBe(false);
    expect(await hostAllowedForEgress('nope.example.com', selfHosted, resolveFails)).toBe(true);
  });
});
