/**
 * Language of the e-mails the server sends. The web app translates in the browser; mail is rendered here, so it has its own small
 * dictionaries (`locales/<id>.ts`): `{ 'English text': 'translation' }`. English is the source text itself, so a string without a translation
 * (and every unknown language) falls back to English. `{name}` placeholders are filled by `emailTr`; markup inside a text (`<strong>{x}</strong>`)
 * is part of the text and must survive translation. Values are NOT escaped here: callers pass data that was escaped by `escapeTemplateData`.
 */
import { de } from './locales/de';
import { es } from './locales/es';
import { ru } from './locales/ru';
import { fr } from './locales/fr';
import { pt } from './locales/pt';
import { zh } from './locales/zh';
import { ja } from './locales/ja';
import { it } from './locales/it';
import { pl } from './locales/pl';
import { ko } from './locales/ko';
import { tr } from './locales/tr';
import { hi } from './locales/hi';

export const EMAIL_LOCALES = ['en', 'de', 'es', 'ru', 'fr', 'pt', 'zh', 'ja', 'it', 'pl', 'ko', 'tr', 'hi'] as const;
export type EmailLocale = (typeof EMAIL_LOCALES)[number];

export const DICTIONARIES: Record<Exclude<EmailLocale, 'en'>, Record<string, string>> = { de, es, ru, fr, pt, zh, ja, it, pl, ko, tr, hi };

export function isEmailLocale(v: unknown): v is EmailLocale {
  return typeof v === 'string' && (EMAIL_LOCALES as readonly string[]).includes(v);
}

/** "de-AT" / "pt_BR" / "RU" -> the supported language, or null. */
export function matchEmailLocale(v: unknown): EmailLocale | null {
  const base = typeof v === 'string' ? v.toLowerCase().split(/[-_]/)[0] : '';
  return isEmailLocale(base) ? base : null;
}

export type EmailVars = Record<string, string | number | null | undefined>;

/** Replaces `{name}` placeholders; a placeholder without a value is left as it is, a null value fills in as an empty string. */
export function fillVars(text: string, vars?: EmailVars): string {
  return vars ? text.replace(/\{([a-zA-Z]+)\}/g, (m, k: string) => (k in vars ? String(vars[k] ?? '') : m)) : text;
}

export type EmailTr = (text: string, vars?: EmailVars) => string;

/** The translate function for one language: `const t = emailTr(data.locale); t('View Issue')`. */
export function emailTr(locale?: string | null): EmailTr {
  const l = matchEmailLocale(locale) ?? 'en';
  const dict = l === 'en' ? null : DICTIONARIES[l];
  return (text, vars) => fillVars(dict?.[text] ?? text, vars);
}
