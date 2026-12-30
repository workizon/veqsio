import { Hono } from 'hono';
import { requireAuth, type AppContext } from '../auth/middleware';
import { requireGlobalPermission } from '../rbac/middleware';
import { runBacklogDoctor } from '../backlog/doctor';
import { suggestSprintIssues, AiHttpError } from '../ai/service';

const app = new Hono<AppContext>();
const guard = [requireAuth, requireGlobalPermission('SYSTEM_ADMIN')] as const;

/** On-demand backlog health report (includes AI insights when configured). */
app.get('/rest/api/2/admin/backlog/report', ...guard, async (c) => {
  const report = await runBacklogDoctor(c.get('user')!.id);
  return c.json(report);
});

/** AI sprint planning: suggest the best backlog issues to pull into the next sprint. ?projectKey=PROJ */
app.get('/rest/api/2/admin/backlog/sprint-suggestions', requireAuth, async (c) => {
  const projectKey = c.req.query('projectKey');
  if (!projectKey) return c.json({ errorMessages: ['projectKey is required'] }, 400);
  const user = c.get('user')!;
  try {
    const result = await suggestSprintIssues(user, projectKey);
    return c.json(result);
  } catch (err) {
    if (err instanceof AiHttpError) return c.json({ errorMessages: [err.message] }, err.status);
    throw err;
  }
});

export default app;
