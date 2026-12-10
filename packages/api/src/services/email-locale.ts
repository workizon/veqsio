import { db } from '../db';
import * as schema from '@veqsio/db';
import { eq, inArray, sql } from 'drizzle-orm';
import { isEmailLocale, matchEmailLocale, type EmailLocale } from '../email-templates/i18n';

/** The instance's default language (system setting `default_language`, the same one the web app uses), 'en' when unset or unknown. */
export async function instanceEmailLocale(): Promise<EmailLocale> {
  try {
    const [row] = await db.select({ v: schema.systemSettings.value }).from(schema.systemSettings).where(eq(schema.systemSettings.key, 'default_language')).limit(1);
    return matchEmailLocale(row?.v) ?? 'en';
  } catch {
    return 'en';
  }
}

/**
 * Language of the mail for each address: the user's own choice (users.locale), else the instance default. Addresses that belong to no user
 * (an external requester, a customer) get the instance default. Keys are lower-case addresses.
 */
export async function recipientLocales(addresses: string[]): Promise<Map<string, EmailLocale>> {
  const out = new Map<string, EmailLocale>();
  const wanted = [...new Set(addresses.map((a) => a.trim().toLowerCase()).filter(Boolean))];
  if (!wanted.length) return out;
  const fallback = await instanceEmailLocale();
  const own = new Map<string, EmailLocale>();
  try {
    const rows = await db.select({ email: schema.users.email, locale: schema.users.locale }).from(schema.users).where(inArray(sql`lower(${schema.users.email})`, wanted));
    for (const r of rows) if (isEmailLocale(r.locale)) own.set(r.email.toLowerCase(), r.locale);
  } catch {
    // no locale information: everybody gets the instance default
  }
  for (const a of wanted) out.set(a, own.get(a) ?? fallback);
  return out;
}
