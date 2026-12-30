import { Hono } from 'hono';
import { requireAuth, type AppContext } from '../auth/middleware';
import { requireGlobalPermission } from '../rbac/middleware';
import { db } from '../db';
import * as schema from '@veqsio/db';
import { and, count, desc, eq, isNull, ne, sql } from 'drizzle-orm';
import { checkProjectPermission } from '../middleware/permissions';
import { canSeeIssue, issueVisibleSql } from '../security/issue-security';

const app = new Hono<AppContext>();
const guard = [requireAuth, requireGlobalPermission('SYSTEM_ADMIN')] as const;

/**
 * Top issues by customer count (open only), top customers by open issue count, and
 * "customers at risk" (linked to 2+ open high-priority issues).
 */
app.get('/rest/api/2/admin/customer-signals', ...guard, async (c) => {
  // a security level hides an issue from administrators as well
  const visible = issueVisibleSql(c.get('user')!.id);
  // Top open issues by number of customers linked
  const topIssues = await db
    .select({
      issueId: schema.customerIssueLinks.issueId,
      issueKey: schema.issues.issueKey,
      summary: schema.issues.summary,
      projectKey: schema.projects.projectKey,
      customerCount: count(schema.customerIssueLinks.customerId),
    })
    .from(schema.customerIssueLinks)
    .innerJoin(schema.issues, eq(schema.issues.id, schema.customerIssueLinks.issueId))
    .innerJoin(schema.projects, eq(schema.projects.id, schema.issues.projectId))
    .innerJoin(schema.statuses, eq(schema.statuses.id, schema.issues.statusId))
    .where(and(visible, isNull(schema.issues.resolutionId), ne(schema.statuses.category, 'done')))
    .groupBy(schema.customerIssueLinks.issueId, schema.issues.issueKey, schema.issues.summary, schema.projects.projectKey)
    .orderBy(desc(count(schema.customerIssueLinks.customerId)))
    .limit(20);

  // Customers at risk: linked to 2+ open issues with a high-priority status (priority sort order ≤ 2)
  const atRisk = await db
    .select({
      customerId: schema.customerIssueLinks.customerId,
      customerName: schema.customers.name,
      importance: schema.customers.importance,
      openIssueCount: count(schema.customerIssueLinks.issueId),
    })
    .from(schema.customerIssueLinks)
    .innerJoin(schema.customers, eq(schema.customers.id, schema.customerIssueLinks.customerId))
    .innerJoin(schema.issues, eq(schema.issues.id, schema.customerIssueLinks.issueId))
    .innerJoin(schema.statuses, eq(schema.statuses.id, schema.issues.statusId))
    .innerJoin(schema.priorities, eq(schema.priorities.id, schema.issues.priorityId))
    .where(and(visible, isNull(schema.issues.resolutionId), ne(schema.statuses.category, 'done'), sql`${schema.priorities.sortOrder} <= 2`))
    .groupBy(schema.customerIssueLinks.customerId, schema.customers.name, schema.customers.importance)
    .having(sql`count(${schema.customerIssueLinks.issueId}) >= 2`)
    .orderBy(desc(schema.customers.importance), desc(count(schema.customerIssueLinks.issueId)))
    .limit(20);

  // Top customers by total open issue count
  const topCustomers = await db
    .select({
      customerId: schema.customerIssueLinks.customerId,
      customerName: schema.customers.name,
      importance: schema.customers.importance,
      openIssueCount: count(schema.customerIssueLinks.issueId),
    })
    .from(schema.customerIssueLinks)
    .innerJoin(schema.customers, eq(schema.customers.id, schema.customerIssueLinks.customerId))
    .innerJoin(schema.issues, eq(schema.issues.id, schema.customerIssueLinks.issueId))
    .innerJoin(schema.statuses, eq(schema.statuses.id, schema.issues.statusId))
    .where(and(visible, isNull(schema.issues.resolutionId), ne(schema.statuses.category, 'done')))
    .groupBy(schema.customerIssueLinks.customerId, schema.customers.name, schema.customers.importance)
    .orderBy(desc(count(schema.customerIssueLinks.issueId)))
    .limit(20);

  return c.json({
    generatedAt: new Date().toISOString(),
    topIssues: topIssues.map((r) => ({ issueKey: r.issueKey, summary: r.summary, projectKey: r.projectKey, customerCount: Number(r.customerCount) })),
    atRisk: atRisk.map((r) => ({ customerId: r.customerId, name: r.customerName, importance: r.importance, openIssueCount: Number(r.openIssueCount) })),
    topCustomers: topCustomers.map((r) => ({ customerId: r.customerId, name: r.customerName, importance: r.importance, openIssueCount: Number(r.openIssueCount) })),
  });
});

/** Customer count for a single issue (for issue detail panel). */
app.get('/rest/api/2/issue/:issueKey/customer-count', requireAuth, async (c) => {
  const issueKey = c.req.param('issueKey').toUpperCase();
  const [issue] = await db.select({ id: schema.issues.id, projectId: schema.issues.projectId }).from(schema.issues).where(eq(schema.issues.issueKey, issueKey)).limit(1);
  const user = c.get('user')!;
  if (!issue || !(await checkProjectPermission(user, issue.projectId, 'BROWSE_PROJECTS')) || !(await canSeeIssue(user.id, issue.id))) return c.json({ errorMessages: ['Issue not found'] }, 404);
  const [row] = await db.select({ customerCount: count(schema.customerIssueLinks.customerId) })
    .from(schema.customerIssueLinks).where(eq(schema.customerIssueLinks.issueId, issue.id));
  return c.json({ issueKey, customerCount: Number(row?.customerCount ?? 0) });
});

export default app;
