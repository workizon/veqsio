/** Settings rows of the chat apps, and the outgoing HTTP they use (replaceable in tests: nothing leaves the test run). */
import { eq } from 'drizzle-orm';
import * as schema from '@veqsio/db';
import { db } from '../db';

export const chatHttp: { fetch: (url: string, init?: RequestInit) => Promise<Response> } = {
  fetch: (url, init) => fetch(url, init),
};

export async function getSetting(key: string): Promise<string | null> {
  const [r] = await db.select().from(schema.systemSettings).where(eq(schema.systemSettings.key, key)).limit(1);
  return r?.value || null;
}
export async function putSetting(key: string, value: string) {
  const [r] = await db.select({ id: schema.systemSettings.id }).from(schema.systemSettings).where(eq(schema.systemSettings.key, key)).limit(1);
  if (r) await db.update(schema.systemSettings).set({ value, updatedAt: new Date() }).where(eq(schema.systemSettings.id, r.id));
  else await db.insert(schema.systemSettings).values({ key, value });
}
