// The WorkPulse API as a Hono app (served by Bun, see local.js).
// The database / storage adapters are supplied per request by `resolve`.
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HttpError } from './util.js';
import { authRoutes, authMiddleware } from './routes/auth.js';
import { orgRoutes } from './routes/org.js';
import { trackerRoutes } from './routes/tracker.js';
import { entryRoutes } from './routes/entries.js';
import { reportRoutes } from './routes/reports.js';
import { boardRoutes } from './routes/boards.js';
import { meetRoutes } from './routes/meet.js';

export function createApp(resolve) {
  const app = new Hono().basePath('/api');

  app.use('*', async (c, next) => {
    c.header('Access-Control-Allow-Origin', '*');
    c.header('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    c.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    if (c.req.method === 'OPTIONS') return c.body(null, 204);
    const { db, storage, jwtSecret, livekit } = resolve(c);
    if (!jwtSecret) throw new Error('JWT_SECRET is not configured');
    c.set('db', db);
    c.set('storage', storage);
    c.set('jwtSecret', jwtSecret);
    c.set('livekit', livekit || null);
    await next();
  });
  app.use('*', bodyLimit({ maxSize: 15 * 1024 * 1024, onError: (c) => c.json({ error: 'Payload too large' }, 413) }));

  // Also probes the database, so a lost DB connection shows up as an unhealthy container.
  app.get('/health', async (c) => {
    try {
      await c.get('db').get('SELECT 1 AS ok');
      return c.json({ ok: true });
    } catch (err) {
      console.error('health: database check failed:', err.message);
      return c.json({ ok: false, error: 'database unavailable' }, 503);
    }
  });
  app.route('/', authRoutes());
  app.use('*', authMiddleware);
  app.route('/', orgRoutes());
  app.route('/', trackerRoutes());
  app.route('/', entryRoutes());
  app.route('/', reportRoutes());
  app.route('/', boardRoutes());
  app.route('/', meetRoutes());

  app.notFound((c) => c.json({ error: 'Not found' }, 404));
  app.onError((err, c) => {
    const status = err instanceof HttpError ? err.status : 500;
    if (status >= 500) console.error(err);
    return c.json({ error: status >= 500 ? 'Internal server error' : err.message, ...(status < 500 && err.extra) }, status);
  });
  return app;
}
