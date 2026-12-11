import { describe, expect, test } from 'bun:test';
import { ERROR_DICTIONARIES, translateError } from './index';

const ph = (s: string) => (s.match(/\{[a-zA-Z]+\}/g) ?? []).sort().join(',');
const base = Object.keys(ERROR_DICTIONARIES.de);

describe('API error dictionaries', () => {
  for (const [lang, dict] of Object.entries(ERROR_DICTIONARIES)) {
    test(`${lang} has every message of the reference dictionary with the same placeholders`, () => {
      expect(Object.keys(dict).sort()).toEqual([...base].sort());
      for (const k of base) {
        expect(dict[k]?.trim()).toBeTruthy();
        expect(ph(dict[k])).toBe(ph(k));
      }
    });
    test(`${lang}: messages with placeholders are filled in`, () => {
      const m = translateError('"Done" is used by 3 issues. Move them to another status first.', lang);
      expect(m).toContain('Done');
      expect(m).not.toContain('{');
    });
  }
});
