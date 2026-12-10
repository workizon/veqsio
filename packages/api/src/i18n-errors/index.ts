/**
 * Error messages of the API in the user's language. Routes keep writing English `errorMessages` (there are hundreds of places, and API
 * clients, tests and logs rely on them); `middleware/error-locale.ts` translates them on the way out for browser sessions.
 * A dictionary maps an English message to its translation. A key with `{name}` placeholders is a pattern: it matches messages with
 * any text in place of the placeholder, and the translation is filled with what was found. Unknown messages stay English.
 */
import { EMAIL_LOCALES, matchEmailLocale, fillVars, type EmailLocale } from '../email-templates/i18n';
import { de } from './locales/de'; import { es } from './locales/es'; import { ru } from './locales/ru'; import { fr } from './locales/fr';
import { pt } from './locales/pt'; import { zh } from './locales/zh'; import { ja } from './locales/ja'; import { it } from './locales/it';
import { pl } from './locales/pl'; import { ko } from './locales/ko'; import { tr } from './locales/tr'; import { hi } from './locales/hi';

export const ERROR_DICTIONARIES: Record<Exclude<EmailLocale, 'en'>, Record<string, string>> = { de, es, ru, fr, pt, zh, ja, it, pl, ko, tr, hi };
export { EMAIL_LOCALES as ERROR_LOCALES };

interface Pattern { re: RegExp; names: string[]; key: string }
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Patterns for the keys with placeholders, the ones with the most fixed text first (so the most specific one wins). */
function compile(keys: string[]): Pattern[] {
  return keys.filter((k) => /\{[a-zA-Z]+\}/.test(k)).map((key) => {
    const names: string[] = [];
    const src = key.split(/(\{[a-zA-Z]+\})/).map((part) => {
      const m = /^\{([a-zA-Z]+)\}$/.exec(part);
      if (m) { names.push(m[1]); return '(.+?)'; }
      return escapeRe(part);
    }).join('');
    return { re: new RegExp(`^${src}$`, 's'), names, key };
  }).sort((a, b) => b.key.replace(/\{[a-zA-Z]+\}/g, '').length - a.key.replace(/\{[a-zA-Z]+\}/g, '').length);
}

const PATTERNS: Partial<Record<EmailLocale, Pattern[]>> = {};
const patternsFor = (l: Exclude<EmailLocale, 'en'>) => (PATTERNS[l] ??= compile(Object.keys(ERROR_DICTIONARIES[l])));

export function translateError(message: string, locale: string | null | undefined): string {
  const l = matchEmailLocale(locale);
  if (!l || l === 'en' || typeof message !== 'string') return message;
  const dict = ERROR_DICTIONARIES[l];
  const exact = dict[message];
  if (exact !== undefined && !/\{[a-zA-Z]+\}/.test(message)) return exact;
  for (const p of patternsFor(l)) {
    const m = p.re.exec(message);
    if (!m) continue;
    const vars: Record<string, string> = {};
    p.names.forEach((n, i) => { vars[n] = m[i + 1]; });
    return fillVars(dict[p.key], vars);
  }
  return message;
}
