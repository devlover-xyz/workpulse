// Local / self-hosted server on Bun: database (SQLite file, or a MySQL adapter passed as `db`)
// + screenshots folder + the built web dashboard.
import path from 'node:path';
import { createApp } from './app.js';
import { openSqlite } from './db/sqlite.js';
import { fileStorage } from './storage/file.js';

export function createLocalServer({ db: givenDb, dbFile, dataDir, jwtSecret, livekit, webDist, port = 4000 }) {
  const db = givenDb ?? openSqlite(dbFile);
  const storage = fileStorage(path.join(dataDir, 'screenshots'));
  const api = createApp(() => ({ db, storage, jwtSecret, livekit }));
  const root = webDist ? path.resolve(webDist) : null;

  const server = Bun.serve({
    port,
    maxRequestBodySize: 20 * 1024 * 1024,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return api.fetch(req);
      if (!root) return new Response('Not found', { status: 404 });
      // Static dashboard with SPA fallback.
      const file = path.resolve(root, '.' + decodeURIComponent(url.pathname));
      if (file.startsWith(root + path.sep)) {
        const f = Bun.file(file);
        if (await f.exists()) {
          // Hashed build assets never change; the update feed and the HTML (which names the current
          // assets) must always be fresh so a deploy reaches open browsers on their next load.
          const cache = url.pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable'
            : url.pathname.endsWith('/latest.json') || url.pathname.endsWith('.html') ? 'no-cache' : 'public, max-age=300';
          return new Response(f, { headers: { 'Cache-Control': cache } });
        }
      }
      const index = Bun.file(path.join(root, 'index.html'));
      return (await index.exists()) ? new Response(index, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' } }) : new Response('Dashboard not built — run "bun run build"', { status: 404 });
    },
  });
  return { server, db, url: `http://localhost:${server.port}` };
}
