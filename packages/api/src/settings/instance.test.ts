import { describe, expect, test } from 'bun:test';
import { SETTINGS, validateSetting } from './instance';

const def = SETTINGS.find((s) => s.key === 'drawioUrl')!;

describe('drawioUrl setting', () => {
  test('empty means the hosted editor', () => {
    expect(validateSetting(def, '  ')).toEqual({ ok: true, value: '' });
  });
  test('https address is normalised without a trailing slash', () => {
    expect(validateSetting(def, 'https://draw.example.com/')).toEqual({ ok: true, value: 'https://draw.example.com' });
    expect(validateSetting(def, 'https://example.com/drawio/')).toEqual({ ok: true, value: 'https://example.com/drawio' });
  });
  test('plain http only for localhost', () => {
    expect(validateSetting(def, 'http://localhost:8080').ok).toBe(true);
    expect(validateSetting(def, 'http://draw.example.com').ok).toBe(false);
  });
  test('refuses scripts, credentials, queries and non-text', () => {
    for (const bad of ['javascript:alert(1)', 'https://u:p@example.com', 'https://example.com/?a=1', 'https://example.com/#x', 'not a url', 5]) {
      expect(validateSetting(def, bad).ok).toBe(false);
    }
  });
});
