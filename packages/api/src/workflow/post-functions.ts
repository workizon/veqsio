import { db } from '../db';
import * as schema from '@veqsio/db';
import { and, eq } from 'drizzle-orm';
import type { PostFunction } from './types';

export interface PostFunctionContext {
  issueId: number;
  userId: number;
  projectId: number;
  transitionId: number;
  toStatusId: number;
  fields: Record<string, any>;
  /** Run by the system (approval auto-transitions): history rows carry no author. */
  system?: boolean;
  /** Callbacks the engine runs after the surrounding transaction committed (emails, webhooks). */
  afterCommit?: Array<() => Promise<void>>;
}

export async function executePostFunctions(
  postFunctions: PostFunction[],
  context: PostFunctionContext,
  tx?: any
): Promise<void> {
  if (!postFunctions || postFunctions.length === 0) return;

  const executor = tx || db;

  for (const pf of postFunctions) {
    await executeSinglePostFunction(pf, context, executor);
  }
}

/** Sets or clears the resolution and records it: the SLA clocks and the change log read the history row. */
async function writeResolution(executor: any, context: PostFunctionContext, resolutionId: number | null): Promise<void> {
  const [before] = await executor.select({ id: schema.issues.resolutionId, name: schema.resolutions.name })
    .from(schema.issues).leftJoin(schema.resolutions, eq(schema.resolutions.id, schema.issues.resolutionId))
    .where(eq(schema.issues.id, context.issueId)).limit(1);
  await executor.update(schema.issues)
    .set({ resolutionId, resolvedAt: resolutionId === null ? null : new Date() })
    .where(eq(schema.issues.id, context.issueId));
  if (!before || before.id === resolutionId) return;
  const next = resolutionId === null ? null
    : (await executor.select({ name: schema.resolutions.name }).from(schema.resolutions).where(eq(schema.resolutions.id, resolutionId)).limit(1))[0]?.name ?? null;
  await executor.insert(schema.issueHistory).values({
    issueId: context.issueId, fieldName: 'resolution', oldValue: before.name ?? null, newValue: next, authorId: context.system ? null : context.userId,
  });
}

async function executeSinglePostFunction(
  pf: PostFunction,
  context: PostFunctionContext,
  executor: any
): Promise<void> {
  switch (pf.type) {
    case 'update_field':
      if (pf.field === 'status') {
        await executor.update(schema.issues)
          .set({ statusId: context.toStatusId })
          .where(eq(schema.issues.id, context.issueId));
      }
      break;

    case 'assign_to_user': {
      const assigneeId = pf.user_id === null ? context.userId : pf.user_id;
      await executor.update(schema.issues)
        .set({ assigneeId })
        .where(eq(schema.issues.id, context.issueId));
      break;
    }

    case 'set_resolution': {
      // Without a configured resolution the one chosen in the dialog stays: "set nothing" must not erase it.
      if (pf.resolution_id != null) await writeResolution(executor, context, Number(pf.resolution_id));
      break;
    }

    case 'clear_field':
      if (pf.field === 'resolution') {
        await writeResolution(executor, context, null);
      }
      break;

    case 'add_comment':
      if (pf.body) {
        await executor.insert(schema.comments).values({
          issueId: context.issueId,
          body: pf.body,
          authorId: context.userId,
        });
      }
      break;

    case 'update_date':
      if (pf.field === 'resolved_at') {
        await executor.update(schema.issues)
          .set({ resolvedAt: new Date() })
          .where(eq(schema.issues.id, context.issueId));
      }
      break;

    case 'request_approval': {
      if (!pf.template) throw new Error('Request approval: no template configured');
      const [tpl] = await executor.select().from(schema.approvalTemplates)
        .where(and(eq(schema.approvalTemplates.projectId, context.projectId), eq(schema.approvalTemplates.name, pf.template))).limit(1);
      if (!tpl) throw new Error(`Approval template '${pf.template}' does not exist in this project`);
      const { createApproval } = await import('../approvals/service');
      const r = await createApproval(executor, { issueId: context.issueId, createdBy: context.userId, template: tpl, onDuplicate: 'skip' });
      if (context.afterCommit) context.afterCommit.push(...r.after);
      break;
    }

    case 'fire_event':
      // Events are logged for notification system
      console.log(`Event fired: ${pf.event_id} for issue ${context.issueId}`);
      break;

    default:
      break;
  }
}
