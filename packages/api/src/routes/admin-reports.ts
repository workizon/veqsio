import { Hono } from 'hono';
import { requireAuth, type AppContext } from '../auth/middleware';
import { requireGlobalPermission } from '../rbac/middleware';
import { toCsv } from '../audit/classify';
import { reviewProjects } from '../admin/permission-review';
import { groupReport, inactiveUsers, restrictedPages, userAccess } from '../admin/access-report';
import { hasGlobalPermission } from '../rbac/service';
import { checkProjectPermission } from '../middleware/permissions';
import { db } from '../db';
import * as schema from '@veqsio/db';
import { eq } from 'drizzle-orm';
import { PERMISSION_INFO } from '../rbac/permission-info';

/** Reports for administrators (SYSTEM_ADMIN): the permission review used for access reviews and security audits. */
const app = new Hono<AppContext>();
const guard = [requireAuth, requireGlobalPermission('SYSTEM_ADMIN')] as const;

const csvResponse = (c: any, file: string, body: string) => {
  c.header('Content-Type', 'text/csv; charset=utf-8');
  c.header('Content-Disposition', `attachment; filename="${file}"`);
  return c.body(body);
};
const viaText = (v: { type: string; name: string; group?: string }) => v.type === 'role' ? `role ${v.name}${v.group ? ` (through group ${v.group})` : ''}` : v.type === 'group' ? `group ${v.name}` : v.type === 'lead' ? 'project lead' : 'direct';

/** One row per project: scheme, counts and the findings. ?format=csv downloads it. */
app.get('/rest/api/2/admin/reports/permission-review', ...guard, async (c) => {
  const reviews = await reviewProjects();
  if (c.req.query('format') === 'csv') {
    return csvResponse(c, 'permission-review-projects.csv', toCsv(
      ['Project', 'Name', 'Lead', 'Scheme', 'People with access', 'Active', 'Can browse', 'Project admins', 'Direct grants', 'Groups', 'Roles', 'Anyone may', 'Every signed-in user may', 'Findings'],
      reviews.map((r) => [r.project.key, r.project.name, r.project.lead ?? '', r.scheme?.name ?? '', r.counts.people, r.counts.active, r.counts.browse, r.counts.admins, r.counts.directGrants, r.counts.groups, r.counts.roles,
        r.anyone.map((p) => PERMISSION_INFO[p]?.name ?? p).join('; '), r.loggedIn.map((p) => PERMISSION_INFO[p]?.name ?? p).join('; '), r.findings.map((f) => `[${f.severity}] ${f.text}`).join(' | ')]),
    ));
  }
  return c.json({
    generatedAt: new Date().toISOString(),
    projects: reviews.map((r) => ({ key: r.project.key, name: r.project.name, lead: r.project.lead, scheme: r.scheme, counts: r.counts, anyone: r.anyone, loggedIn: r.loggedIn, findings: r.findings })),
  });
});

/** Everybody who has access to one project and through what. ?format=csv: one row per person, permission and source. */
app.get('/rest/api/2/admin/reports/permission-review/:key', requireAuth, async (c) => {
  const key = c.req.param('key').toUpperCase();
  // system administrators, and the administrators of this project (they review their own project)
  const user = c.get('user')!;
  const [project] = await db.select({ id: schema.projects.id }).from(schema.projects).where(eq(schema.projects.projectKey, key)).limit(1);
  const allowed = (await hasGlobalPermission(user.id, 'SYSTEM_ADMIN')) || (!!project && (await checkProjectPermission(user, project.id, 'PROJECT_ADMIN')));
  if (!allowed) return c.json({ errorMessages: [project ? 'Forbidden' : 'Project not found'] }, project ? 403 : 404);
  const [r] = await reviewProjects(key);
  if (!r) return c.json({ errorMessages: ['Project not found'] }, 404);
  if (c.req.query('format') === 'csv') {
    const rows: unknown[][] = [];
    for (const p of r.people) for (const perm of p.permissions) for (const v of perm.via) rows.push([r.project.key, p.username, p.displayName, p.email, p.active ? 'active' : 'deactivated', PERMISSION_INFO[perm.key]?.name ?? perm.key, viaText(v)]);
    for (const a of r.anyone) rows.push([r.project.key, '(anyone)', 'Anyone without signing in', '', '', PERMISSION_INFO[a]?.name ?? a, 'anonymous']);
    for (const a of r.loggedIn) rows.push([r.project.key, '(all users)', 'Every signed-in user', '', '', PERMISSION_INFO[a]?.name ?? a, 'any signed-in user']);
    return csvResponse(c, `permission-review-${key}.csv`, toCsv(['Project', 'Username', 'Name', 'E-mail', 'Account', 'Permission', 'Granted through'], rows));
  }
  return c.json({ generatedAt: new Date().toISOString(), ...r, permissionNames: Object.fromEntries(Object.entries(PERMISSION_INFO).map(([k, v]) => [k, v.name])) });
});

/** Everything one person can reach: groups, projects with the way each permission was obtained, restricted pages. ?format=csv: one row per grant. */
app.get('/rest/api/2/admin/reports/user-access/:userId', ...guard, async (c) => {
  const id = Number(c.req.param('userId'));
  const a = Number.isInteger(id) && id > 0 ? await userAccess(id) : null;
  if (!a) return c.json({ errorMessages: ['User not found'] }, 404);
  if (c.req.query('format') === 'csv') {
    const rows: unknown[][] = [];
    for (const g of a.groups) rows.push([a.user.username, 'group membership', '', g, '']);
    for (const p of a.projects) for (const perm of p.permissions) for (const v of perm.via) rows.push([a.user.username, 'project', p.key, perm.name, viaText(v)]);
    for (const e of a.everyone) rows.push([a.user.username, 'every signed-in user', e.key, e.permissions.join('; '), 'open to all']);
    for (const pg of a.pages) rows.push([a.user.username, `page ${pg.kind} restriction`, String(pg.id), pg.title, pg.via]);
    return csvResponse(c, `access-${a.user.username}.csv`, toCsv(['User', 'Kind', 'Where', 'What', 'Granted through'], rows));
  }
  return c.json({ generatedAt: new Date().toISOString(), ...a });
});

/** Groups and their members. ?format=csv: one row per member. */
app.get('/rest/api/2/admin/reports/groups', ...guard, async (c) => {
  const groups = await groupReport();
  if (c.req.query('format') === 'csv') {
    const rows: unknown[][] = [];
    for (const g of groups) { if (!g.members.length) rows.push([g.name, '', '', '']); for (const m of g.members) rows.push([g.name, m.username, m.displayName, m.active ? 'active' : 'deactivated']); }
    return csvResponse(c, 'groups.csv', toCsv(['Group', 'Username', 'Name', 'Account'], rows));
  }
  return c.json({ generatedAt: new Date().toISOString(), groups });
});

/** Active accounts with no recorded activity (issues created, comments written) for `days` days (default 90). */
app.get('/rest/api/2/admin/reports/inactive-users', ...guard, async (c) => {
  const days = Math.min(3650, Math.max(1, Number(c.req.query('days')) || 90));
  const users = await inactiveUsers(days);
  if (c.req.query('format') === 'csv') {
    return csvResponse(c, 'inactive-users.csv', toCsv(['Username', 'Name', 'E-mail', 'Created', 'Last activity', 'Days idle'], users.map((u) => [u.username, u.displayName, u.email, u.createdAt ?? '', u.lastActivity ?? 'never', u.daysIdle ?? ''])));
  }
  return c.json({ generatedAt: new Date().toISOString(), days, users });
});

/** Pages with view or edit restrictions, and who is on the lists. */
app.get('/rest/api/2/admin/reports/restricted-pages', ...guard, async (c) => {
  const rows = await restrictedPages();
  if (c.req.query('format') === 'csv') {
    return csvResponse(c, 'restricted-pages.csv', toCsv(['Page', 'Space', 'Restriction', 'Type', 'Who', 'Author'], rows.map((r) => [r.title, r.scope, r.kind, r.subjectType, r.subject, r.author ?? ''])));
  }
  return c.json({ generatedAt: new Date().toISOString(), pages: rows });
});

export default app;
