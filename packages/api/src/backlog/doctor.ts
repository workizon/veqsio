import { issueVisibleSql } from '../security/issue-security';
import { and, eq, inArray, isNotNull, isNull, ne } from 'drizzle-orm';
import { db } from '../db';
import * as schema from '@veqsio/db';
import { getInstanceSettings } from '../settings/instance';
import { recordInbox } from '../services/inbox';

export interface BacklogIssue {
  id: number;
  issueKey: string;
  summary: string;
  projectKey: string;
  updatedAt: string;
  daysIdle: number;
}

export interface DuplicateCluster {
  issues: Array<{ id: number; issueKey: string; summary: string; projectKey: string }>;
}

export interface BacklogReport {
  generatedAt: string;
  totalOpen: number;
  stale: BacklogIssue[];
  noAssignee: BacklogIssue[];
  noPriority: BacklogIssue[];
  potentialDuplicates: DuplicateCluster[];
  aiInsights: string | null;
  settings: { staleDays: number };
}

async function getAdminUserIds(): Promise<number[]> {
  const ids = new Set<number>();

  const direct = await db
    .selectDistinct({ userId: schema.permissionEntries.userId })
    .from(schema.permissionEntries)
    .where(and(inArray(schema.permissionEntries.permissionKey, ['SYSTEM_ADMIN', 'ADMINISTER']), isNotNull(schema.permissionEntries.userId)));
  for (const r of direct) if (r.userId !== null) ids.add(r.userId);

  const viaGroup = await db
    .selectDistinct({ userId: schema.userGroups.userId })
    .from(schema.permissionEntries)
    .innerJoin(schema.userGroups, eq(schema.userGroups.groupId, schema.permissionEntries.groupId!))
    .where(and(inArray(schema.permissionEntries.permissionKey, ['SYSTEM_ADMIN', 'ADMINISTER']), isNotNull(schema.permissionEntries.groupId)));
  for (const r of viaGroup) ids.add(r.userId);

  const adminUser = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.username, 'admin')).limit(1);
  for (const r of adminUser) ids.add(r.id);

  if (ids.size === 0) return [];
  const active = await db.select({ id: schema.users.id }).from(schema.users)
    .where(and(inArray(schema.users.id, [...ids]), eq(schema.users.active, true)));
  return active.map((r) => r.id);
}

function diceCoefficient(a: string, b: string): number {
  if (a === b) return 1;
  const words = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean));
  const wa = words(a);
  const wb = words(b);
  if (wa.size === 0 || wb.size === 0) return 0;
  let shared = 0;
  for (const w of wa) if (wb.has(w)) shared++;
  return (2 * shared) / (wa.size + wb.size);
}

function clusterDuplicates(issues: Array<{ id: number; issueKey: string; summary: string; projectKey: string }>): DuplicateCluster[] {
  const clusters: DuplicateCluster[] = [];
  const inCluster = new Set<number>();
  for (let i = 0; i < issues.length; i++) {
    if (inCluster.has(issues[i].id)) continue;
    const cluster = [issues[i]];
    for (let j = i + 1; j < issues.length; j++) {
      if (inCluster.has(issues[j].id)) continue;
      if (diceCoefficient(issues[i].summary, issues[j].summary) >= 0.6) {
        cluster.push(issues[j]);
        inCluster.add(issues[j].id);
      }
    }
    if (cluster.length > 1) {
      inCluster.add(issues[i].id);
      clusters.push({ issues: cluster });
    }
  }
  return clusters;
}

/** `viewerId`: whose report it is. Issues hidden from them by a security level are left out; null (the weekly job) counts only issues without a level. */
export async function runBacklogDoctor(viewerId: number | null): Promise<BacklogReport> {
  const settings = await getInstanceSettings();
  const staleDays = settings.backlogDoctorStaleDays as number;
  const staleMs = staleDays * 86_400_000;
  const now = Date.now();

  const openIssues = await db
    .select({
      id: schema.issues.id,
      issueKey: schema.issues.issueKey,
      summary: schema.issues.summary,
      projectKey: schema.projects.projectKey,
      assigneeId: schema.issues.assigneeId,
      priorityId: schema.issues.priorityId,
      updatedAt: schema.issues.updatedAt,
    })
    .from(schema.issues)
    .innerJoin(schema.projects, eq(schema.projects.id, schema.issues.projectId))
    .innerJoin(schema.statuses, eq(schema.statuses.id, schema.issues.statusId))
    .where(and(isNull(schema.issues.resolutionId), ne(schema.statuses.category, 'done'), issueVisibleSql(viewerId)))
    .limit(2000);

  const stale: BacklogIssue[] = [];
  const noAssignee: BacklogIssue[] = [];
  const noPriority: BacklogIssue[] = [];

  for (const issue of openIssues) {
    const updatedMs = issue.updatedAt ? new Date(issue.updatedAt).getTime() : 0;
    const daysIdle = Math.floor((now - updatedMs) / 86_400_000);
    const base: BacklogIssue = { id: issue.id, issueKey: issue.issueKey, summary: issue.summary, projectKey: issue.projectKey, updatedAt: issue.updatedAt ? issue.updatedAt.toISOString() : '', daysIdle };
    if (now - updatedMs > staleMs) stale.push(base);
    if (issue.assigneeId === null) noAssignee.push(base);
    if (issue.priorityId === null) noPriority.push(base);
  }

  stale.sort((a, b) => b.daysIdle - a.daysIdle);
  noAssignee.sort((a, b) => b.daysIdle - a.daysIdle);
  noPriority.sort((a, b) => b.daysIdle - a.daysIdle);

  const duplicateCandidates = openIssues.slice(0, 300).map((i) => ({ id: i.id, issueKey: i.issueKey, summary: i.summary, projectKey: i.projectKey }));
  const potentialDuplicates = clusterDuplicates(duplicateCandidates);

  const { generateBacklogInsights } = await import('../ai/service');
  const aiInsights = await generateBacklogInsights({
    totalOpen: openIssues.length,
    staleCount: stale.length,
    staleThresholdDays: staleDays,
    noAssigneeCount: noAssignee.length,
    noPriorityCount: noPriority.length,
    duplicateGroups: potentialDuplicates.length,
    topStale: stale.slice(0, 5),
    topNoAssignee: noAssignee.slice(0, 5),
    topDuplicates: potentialDuplicates.slice(0, 3).map((c) => ({ issues: c.issues.slice(0, 3) })),
  });

  return {
    generatedAt: new Date().toISOString(),
    totalOpen: openIssues.length,
    stale: stale.slice(0, 100),
    noAssignee: noAssignee.slice(0, 100),
    noPriority: noPriority.slice(0, 100),
    potentialDuplicates: potentialDuplicates.slice(0, 20),
    aiInsights,
    settings: { staleDays },
  };
}

export async function sendBacklogDoctorReport(report: BacklogReport): Promise<void> {
  const adminIds = await getAdminUserIds();
  if (adminIds.length === 0) return;
  const body = `${report.stale.length} stale · ${report.noAssignee.length} unassigned · ${report.noPriority.length} without priority · ${report.potentialDuplicates.length} possible duplicate group(s)`;
  await recordInbox(adminIds, { kind: 'update', title: `Backlog health: ${report.totalOpen} open issues`, body, link: '/admin/backlog' });
}

const LAST_RUN_KEY = 'backlogDoctor.lastRunDate';

export async function runBacklogDoctorJob(): Promise<{ ran: boolean; stale: number; noAssignee: number; noPriority: number; duplicates: number }> {
  const settings = await getInstanceSettings();
  if (!settings.backlogDoctorEnabled) return { ran: false, stale: 0, noAssignee: 0, noPriority: 0, duplicates: 0 };

  const weekday = settings.backlogDoctorWeekday as string;
  const hour = settings.backlogDoctorHour as number;
  const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const utcNow = new Date();
  const currentDay = DAYS[utcNow.getUTCDay()];
  const currentHour = utcNow.getUTCHours();
  const todayStr = utcNow.toISOString().slice(0, 10);

  if (currentDay !== weekday || currentHour !== hour) return { ran: false, stale: 0, noAssignee: 0, noPriority: 0, duplicates: 0 };

  const [lastRun] = await db.select({ value: schema.systemSettings.value }).from(schema.systemSettings).where(eq(schema.systemSettings.key, LAST_RUN_KEY)).limit(1);
  if (lastRun?.value === JSON.stringify(todayStr)) return { ran: false, stale: 0, noAssignee: 0, noPriority: 0, duplicates: 0 };

  // Atomic claim: set the date before running so concurrent nodes don't double-fire
  if (lastRun) {
    await db.update(schema.systemSettings).set({ value: JSON.stringify(todayStr), updatedAt: new Date() }).where(eq(schema.systemSettings.key, LAST_RUN_KEY));
  } else {
    await db.insert(schema.systemSettings).values({ key: LAST_RUN_KEY, value: JSON.stringify(todayStr) }).onConflictDoNothing();
    // Verify we won the race
    const [check] = await db.select({ value: schema.systemSettings.value }).from(schema.systemSettings).where(eq(schema.systemSettings.key, LAST_RUN_KEY)).limit(1);
    if (check?.value !== JSON.stringify(todayStr)) return { ran: false, stale: 0, noAssignee: 0, noPriority: 0, duplicates: 0 };
  }

  const report = await runBacklogDoctor(null);
  await sendBacklogDoctorReport(report);

  return { ran: true, stale: report.stale.length, noAssignee: report.noAssignee.length, noPriority: report.noPriority.length, duplicates: report.potentialDuplicates.length };
}
