import type { MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import { matchEmailLocale, type EmailLocale } from '../email-templates/i18n';
import { instanceEmailLocale } from '../services/email-locale';
import { translateError } from '../i18n-errors';

let cachedDefault: { at: number; v: EmailLocale } | null = null;
async function instanceDefault(): Promise<EmailLocale> {
  if (cachedDefault && Date.now() - cachedDefault.at < 30_000) return cachedDefault.v;
  const v = await instanceEmailLocale();
  cachedDefault = { at: Date.now(), v };
  return v;
}

/** First supported language of an Accept-Language header ("de-AT,de;q=0.9,en;q=0.8"), or null. */
export function acceptLanguage(header: string | undefined | null): EmailLocale | null {
  for (const part of String(header ?? '').split(',')) {
    const l = matchEmailLocale(part.split(';')[0].trim());
    if (l) return l;
  }
  return null;
}

/**
 * Error messages in the language of the person in the browser. Order, the same as in the web app: the language chosen there (cookie `veqsio.locale`,
 * else the one stored on the account), the instance default language, the browser language, English. Requests with an `Authorization` header
 * (API tokens, scripts, integrations) are never translated: their code and logs rely on the English text.
 */
export function errorLocale(): MiddlewareHandler {
  return async (c, next) => {
    await next();
    if (c.res.status < 400 || c.req.header('authorization')) return;
    if (!(c.res.headers.get('content-type') ?? '').includes('application/json')) return;
    let body: any;
    try { body = await c.res.clone().json(); } catch { return; }
    if (!body || !Array.isArray(body.errorMessages) || !body.errorMessages.length) return;
    const own = matchEmailLocale(getCookie(c, 'veqsio.locale')) ?? matchEmailLocale((c.get('user') as { locale?: string | null } | null | undefined)?.locale);
    const inst = own ? null : await instanceDefault();
    const locale = own ?? (inst && inst !== 'en' ? inst : null) ?? acceptLanguage(c.req.header('accept-language')) ?? inst ?? 'en';
    if (locale === 'en') return;
    const translated = body.errorMessages.map((m: unknown) => (typeof m === 'string' ? translateError(m, locale) : m));
    if (translated.every((m: unknown, i: number) => m === body.errorMessages[i])) return;
    const headers = new Headers(c.res.headers);
    headers.delete('content-length');
    c.res = new Response(JSON.stringify({ ...body, errorMessages: translated }), { status: c.res.status, headers });
  };
}
