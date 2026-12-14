import { describe, expect, test } from 'bun:test';
import { validateListBundle, planListImport, type ListBundle } from './list-bundles';

const canned = (items: unknown[] = [{ title: 'Thanks', body: 'Thank you for contacting us.' }], over: object = {}): ListBundle => ({
  format: 'veqsio-template', formatVersion: 1, id: 'c', kind: 'canned-responses', name: 'Replies', description: 'd', version: '1.0.0', minVeqsio: '1.5.0',
  author: { name: 'Veqsio' }, license: 'CC0-1.0', content: { responses: items as never }, ...over,
});
const filters = (items: unknown[] = [{ name: 'My open', jql: 'assignee = currentUser() AND resolution = Unresolved' }]): ListBundle => ({
  format: 'veqsio-template', formatVersion: 1, id: 'f', kind: 'filters', name: 'Filters', description: 'd', version: '1.0.0', minVeqsio: '1.5.0',
  author: { name: 'Veqsio' }, license: 'CC0-1.0', content: { filters: items as never },
});

describe('validateListBundle', () => {
  test('valid bundles pass', () => {
    expect(validateListBundle('canned-responses', canned(), '1.5.0')).toEqual([]);
    expect(validateListBundle('filters', filters(), '1.5.0')).toEqual([]);
  });
  test('wrong kind, unknown keys, duplicates, links', () => {
    expect(validateListBundle('filters', canned(), '1.5.0').join()).toContain('not a filters template');
    expect(validateListBundle('canned-responses', canned([{ title: 'A', body: 'x', extra: 1 }]), '1.5.0').join()).toContain("unknown key 'extra'");
    expect(validateListBundle('canned-responses', canned([{ title: 'A', body: 'x' }, { title: 'a', body: 'y' }]), '1.5.0').join()).toContain('used twice');
    expect(validateListBundle('canned-responses', canned([{ title: 'A', body: 'see https://evil.example' }]), '1.5.0').join()).toContain('link');
  });
  test('JQL must parse; newer minVeqsio refused; limits', () => {
    expect(validateListBundle('filters', filters([{ name: 'Bad', jql: 'assignee = = =' }]), '1.5.0').join()).toContain('invalid JQL');
    expect(validateListBundle('filters', filters(), '1.0.0').join()).toContain('needs Veqsio');
    expect(validateListBundle('canned-responses', canned(Array.from({ length: 51 }, (_, i) => ({ title: `t${i}`, body: 'b' }))), '1.5.0').join()).toContain('At most 50');
  });
});

describe('planListImport', () => {
  test('taken names get a suffix and are warned about', () => {
    const p = planListImport(canned(), new Set(['thanks']));
    expect(p.items[0].name).toBe('Thanks (2)');
    expect(p.warnings.join()).toContain('already exists');
  });
  test('filters warn that they are private', () => {
    expect(planListImport(filters(), new Set()).warnings.join()).toContain('private');
  });
});
