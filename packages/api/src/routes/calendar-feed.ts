import { Hono } from 'hono';
import { requireAuth, type AppContext } from '../auth/middleware';
import { buildFeed, type AbsenceScope, createOrReplaceFeed, getFeedInfo, revokeFeed, userForToken } from '../services/calendar-feed';

/**
 * Calendar subscription (iCalendar feed). Management needs a session; the feed itself is public by token, see
 * services/calendar-feed.ts for what that means and how it stays private to the person.
 */
const app = new Hono<AppContext>();

app.get('/rest/api/2/calendar/feed', requireAuth, async (c) => {
  const info = await getFeedInfo(c.get('user')!.id);
  return c.json(info ? { enabled: true, url: info.url, createdAt: info.createdAt, lastUsedAt: info.lastUsedAt } : { enabled: false });
});

app.post('/rest/api/2/calendar/feed', requireAuth, async (c) => {
  const f = await createOrReplaceFeed(c.get('user')!.id);
  return c.json({ enabled: true, url: f.url, createdAt: f.createdAt, lastUsedAt: null }, 201);
});

app.delete('/rest/api/2/calendar/feed', requireAuth, async (c) => {
  await revokeFeed(c.get('user')!.id);
  return c.json({});
});

// The feed. Anything wrong with the token answers the same 404, so a guess learns nothing.
app.get('/rest/api/2/calendar/feed/:file', async (c) => {
  const file = c.req.param('file');
  const token = file.endsWith('.ics') ? file.slice(0, -4) : null;
  const user = token ? await userForToken(token) : null;
  if (!user) return c.json({ errorMessages: ['Not found'] }, 404);
  const rawFilter = c.req.query('filter');
  let filterId: number | null = null;
  if (rawFilter !== undefined) {
    filterId = /^\d{1,9}$/.test(rawFilter) ? Number(rawFilter) : NaN;
    if (!Number.isInteger(filterId) || filterId < 1) return c.json({ errorMessages: ['Not found'] }, 404);
  }
  const rawAbsences = c.req.query('absences');
  if (rawAbsences !== undefined && !['own', 'all', 'none'].includes(rawAbsences)) return c.json({ errorMessages: ['absences must be own, all or none'] }, 400);
  const out = await buildFeed(user, { filterId, absences: (rawAbsences as AbsenceScope | undefined) ?? 'own' });
  if (!out.ok) return c.json({ errorMessages: ['Not found'] }, 404);
  return new Response(out.ics, {
    status: 200,
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'inline; filename="veqsio.ics"',
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex',
    },
  });
});

export default app;
