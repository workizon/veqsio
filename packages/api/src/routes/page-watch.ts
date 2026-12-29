/** Watch / stop watching a page. Registered on the pages app (routes/pages.ts), so its session and visibility rules apply. */
import type { Hono } from 'hono';
import { requireAuth } from '../auth/middleware';
import type { AppContext } from '../auth/middleware';
import type * as schema from '@veqsio/db';
import { unwatchPage, watchPage, watchState } from '../pages/notify';

type User = typeof schema.users.$inferSelect;

/** `visibleId` returns the page id only when the user may view the page. */
export function registerPageWatchRoutes(app: Hono<AppContext>, visibleId: (user: User, param: string) => Promise<number | null>) {
  app.on(['GET', 'PUT', 'DELETE'], '/rest/api/2/pages/:id/watch', requireAuth, async (c) => {
    const user = c.get('user')!;
    const id = await visibleId(user, c.req.param('id')!);
    if (!id) return c.json({ errorMessages: ['Page not found'] }, 404);
    if (c.req.method === 'PUT') await watchPage(id, user.id);
    if (c.req.method === 'DELETE') await unwatchPage(id, user.id);
    return c.json(await watchState(id, user.id));
  });
}
