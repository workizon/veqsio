/**
 * Tenant contract for the Veqsio Cloud control plane and the in-app cloud/update views.
 *   GET /rest/api/2/cloud/status    any signed-in user   plan, limits and (for administrators) usage
 *   GET /rest/api/2/cloud/tenant    METERING_TOKEN       usage + version + update settings, for the control plane
 *   GET /rest/api/2/admin/updates   SYSTEM_ADMIN         version/build, update-available badge and the update settings
 *   GET|POST /rest/api/2/admin/updates/upgrade   SYSTEM_ADMIN   state of / start an upgrade through the updater service (docs/updates.md)
 * The metering token is a shared secret (Authorization: Bearer <token> or X-Metering-Token). Without METERING_TOKEN
 * the machine endpoint does not exist (404).
 */
import { Hono } from 'hono';
import { count, sql } from 'drizzle-orm';
import * as schema from '@veqsio/db';
import { db } from '../db';
import { requireAuth, type AppContext } from '../auth/middleware';
import { requireGlobalPermission } from '../rbac/middleware';
import { hasGlobalPermission } from '../rbac/service';
import { isCloud } from '../cloud/mode';
import { tokenMatches } from '../cloud/token';
import { emailsSentLastHour, planLimits, storageUsage } from '../cloud/limits';
import { countActiveUsers, seatLimit } from '../license/seats';
import { getLicenseInfo } from '../license';
import { getInstanceSettings } from '../settings/instance';
import { updateStatus } from '../updates/releases';
import { callUpdater, isFinished, newUpgradeId, planUpgrade, updaterConfig, type UpdaterState } from '../updates/upgrade';
import { recordAudit } from '../audit/log';
import { updateInstanceSettings } from '../settings/instance';
import { eq } from 'drizzle-orm';
import { VERSION, buildId } from '../version';

const app = new Hono<AppContext>();

async function usage() {
  const [u, st, em] = await Promise.all([countActiveUsers(), storageUsage(), emailsSentLastHour()]);
  const [{ issues }] = await db.select({ issues: count() }).from(schema.issues);
  const [{ projects }] = await db.select({ projects: count() }).from(schema.projects);
  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(schema.users);
  const [{ levels }] = await db.select({ levels: count() }).from(schema.issueSecurityLevels); // any level makes list/search queries about 2.5x more expensive: the control plane sizes the workspace by it
  return { activeUsers: u, totalUsers: total, securityLevels: Number(levels), issues: Number(issues), projects: Number(projects), storageBytes: st.bytes, attachments: st.files, emailsLastHour: em };
}

function limitsView() {
  const l = planLimits();
  return { users: seatLimit(), storageBytes: l.storageBytes, attachmentMaxBytes: l.attachmentMaxBytes, emailsPerHour: l.emailsPerHour, apiRequestsPerMinute: l.apiRequestsPerMinute };
}

async function updateSettingsView() {
  const s = await getInstanceSettings();
  return { mode: s.autoUpdateMode, windowDay: s.autoUpdateWindowDay, windowHourUtc: s.autoUpdateWindowHour, notifyAdmins: s.autoUpdateNotifyAdmins };
}

app.get('/rest/api/2/cloud/status', requireAuth, async (c) => {
  const user = c.get('user');
  const lic = getLicenseInfo();
  return c.json({
    cloud: isCloud(),
    plan: lic.plan,
    limits: limitsView(),
    // usage numbers are for administrators only
    usage: user && (await hasGlobalPermission(user.id, 'SYSTEM_ADMIN')) ? await usage() : null,
  });
});

app.get('/rest/api/2/cloud/tenant', async (c) => {
  const expected = process.env.METERING_TOKEN;
  if (!expected) return c.json({ errorMessages: ['Not found'] }, 404);
  const auth = c.req.header('authorization') ?? '';
  const given = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : c.req.header('x-metering-token');
  if (!tokenMatches(given, expected)) return c.json({ errorMessages: ['Unauthorized'] }, 401);
  const lic = getLicenseInfo();
  c.header('Cache-Control', 'no-store');
  return c.json({
    generatedAt: new Date().toISOString(),
    instance: process.env.VEQSIO_INSTANCE_ID ?? null,
    version: VERSION, build: buildId(),
    plan: lic.plan, licenceState: lic.state,
    usage: await usage(),
    limits: limitsView(),
    updates: { settings: await updateSettingsView(), release: await updateStatus() },
  });
});

app.get('/rest/api/2/admin/updates', requireAuth, requireGlobalPermission('SYSTEM_ADMIN'), async (c) => {
  return c.json({ cloud: isCloud(), version: VERSION, build: buildId(), settings: await updateSettingsView(), release: await updateStatus() });
});

/* ----------------------------- Upgrade button ----------------------------- */

const UPGRADE_KEY = 'updater.maintenanceFor'; // id of the upgrade for which this API switched maintenance mode on
const RECORDED_KEY = 'updater.lastRecorded'; // id of the last upgrade whose result was written to the audit log

async function kvGet(key: string): Promise<string | null> {
  const [r] = await db.select({ v: schema.systemSettings.value }).from(schema.systemSettings).where(eq(schema.systemSettings.key, key)).limit(1);
  return r?.v ?? null;
}
async function kvSet(key: string, value: string | null) {
  const [r] = await db.select({ id: schema.systemSettings.id }).from(schema.systemSettings).where(eq(schema.systemSettings.key, key)).limit(1);
  if (r) await db.update(schema.systemSettings).set({ value, updatedAt: new Date() }).where(eq(schema.systemSettings.key, key));
  else await db.insert(schema.systemSettings).values({ key, value });
}

app.get('/rest/api/2/admin/updates/upgrade', requireAuth, requireGlobalPermission('SYSTEM_ADMIN'), async (c) => {
  const cfg = updaterConfig();
  if (!cfg) return c.json({ configured: false, state: null });
  let state: UpdaterState | null = null;
  try {
    const r = await callUpdater(cfg, '/status', 'GET');
    if (r.ok) state = r.json as UpdaterState;
  } catch { /* the updater (or, mid-upgrade, the API's own network) is not answering: the page shows "not reachable" */ }
  if (!state) return c.json({ configured: true, reachable: false, state: null });
  // The API restarts during an upgrade, so the result is written to the audit log (and maintenance mode ended) by whichever API instance first sees it finished.
  if (isFinished(state) && state.id && (await kvGet(RECORDED_KEY)) !== state.id) {
    await kvSet(RECORDED_KEY, state.id);
    await recordAudit({ actorName: state.requestedBy, action: `update.${state.status}`, targetType: 'system', target: state.version, details: { id: state.id, step: state.step, error: state.error, backup: state.backup } });
    if ((await kvGet(UPGRADE_KEY)) === state.id) {
      await updateInstanceSettings({ maintenanceEnabled: false });
      await kvSet(UPGRADE_KEY, null);
    }
  }
  return c.json({ configured: true, reachable: true, state });
});

app.post('/rest/api/2/admin/updates/upgrade', requireAuth, requireGlobalPermission('SYSTEM_ADMIN'), async (c) => {
  const cfg = updaterConfig();
  if (!cfg) return c.json({ errorMessages: ['The updater service is not set up'] }, 409);
  const body = (await c.req.json().catch(() => null)) as { version?: unknown } | null;
  const wanted = typeof body?.version === 'string' ? body.version : '';
  const plan = planUpgrade(await updateStatus(), wanted, VERSION);
  if (!plan.ok) {
    const msg = { no_manifest: 'The list of releases is not available or not trusted', unknown_version: 'This version is not in the release list', not_newer: 'This version is not newer than the installed one', needs_intermediate: 'Upgrade to an intermediate version first', no_images: 'This release cannot be installed from the administration' }[plan.code];
    return c.json({ errorMessages: [msg] }, 400);
  }
  const user = c.get('user')!;
  const id = newUpgradeId();
  const payload = JSON.stringify({ id, version: plan.release.version, images: plan.images, requestedBy: user.username });
  // maintenance mode first: nobody should write while the database is being backed up and migrated
  await updateInstanceSettings({ maintenanceEnabled: true });
  await kvSet(UPGRADE_KEY, id);
  let res: Awaited<ReturnType<typeof callUpdater>> | null = null;
  try { res = await callUpdater(cfg, '/upgrade', 'POST', payload); } catch { res = null; }
  if (!res || !res.ok) {
    await updateInstanceSettings({ maintenanceEnabled: false });
    await kvSet(UPGRADE_KEY, null);
    if (res?.status === 409) return c.json({ errorMessages: ['An upgrade is already running'] }, 409);
    return c.json({ errorMessages: ['The updater service did not accept the request'] }, 502);
  }
  await recordAudit({ actorId: user.id, actorName: user.username, action: 'update.start', targetType: 'system', target: plan.release.version, details: { id, from: VERSION } });
  return c.json({ id, version: plan.release.version }, 202);
});

export default app;
