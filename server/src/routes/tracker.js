import { Hono } from 'hono';
import { HttpError, nowIso, toIso, orgSettings, publicUser, readJson, upsertSql } from '../util.js';

const ID_RE = /^[A-Za-z0-9-]{8,64}$/;
const DATA_URL_RE = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/;
const MAX_BATCH = 500;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_PARAMS = 96; // keep multi-row statements well under the databases' parameter limits

function checkId(id, field = 'id') {
  if (typeof id !== 'string' || !ID_RE.test(id)) throw new HttpError(400, `${field} is not a valid id`);
  return id;
}

function intIn(v, field, min, max) {
  if (!Number.isInteger(v) || v < min || v > max) throw new HttpError(400, `${field} must be an integer between ${min} and ${max}`);
  return v;
}

function minuteIso(v, field) {
  const d = new Date(toIso(v, field));
  d.setUTCSeconds(0, 0);
  return d.toISOString();
}

function hourIso(v, field) {
  const d = new Date(toIso(v, field));
  d.setUTCMinutes(0, 0, 0);
  return d.toISOString();
}

/** Multi-row upserts, chunked to stay under the bound-parameter limit. */
function chunkedUpsert(prefix, suffix, columns, rows) {
  const perStmt = Math.floor(MAX_PARAMS / columns);
  const stmts = [];
  for (let i = 0; i < rows.length; i += perStmt) {
    const chunk = rows.slice(i, i + perStmt);
    const values = chunk.map(() => `(${Array(columns).fill('?').join(', ')})`).join(', ');
    stmts.push([`${prefix} VALUES ${values} ${suffix}`, chunk.flat()]);
  }
  return stmts;
}

function decodeBase64(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function trackerRoutes() {
  const r = new Hono();

  async function projectFor(c, projectId) {
    if (projectId === undefined || projectId === null || projectId === '') return null;
    const p = await c.get('db').get('SELECT id FROM projects WHERE id = ? AND org_id = ?', projectId, c.get('user').org_id);
    if (!p) throw new HttpError(400, 'Unknown project');
    return p.id;
  }

  async function assertEntryOwner(c, entryId) {
    const e = await c.get('db').get('SELECT user_id FROM time_entries WHERE id = ?', entryId);
    if (e && e.user_id !== c.get('user').id) throw new HttpError(403, 'Entry belongs to another user');
  }

  r.get('/tracker/config', async (c) => {
    const org = c.get('org');
    const projects = await c.get('db').all(
      'SELECT id, name, color, client FROM projects WHERE org_id = ? AND archived = 0 ORDER BY name', org.id
    );
    return c.json({ user: publicUser(c.get('user')), org: { id: org.id, name: org.name }, settings: orgSettings(org), projects });
  });

  // Idempotent upsert of a tracked time entry (the client generates the id, so offline replays are safe).
  r.put('/tracker/entries/:id', async (c) => {
    const db = c.get('db');
    const user = c.get('user');
    const id = checkId(c.req.param('id'));
    const b = await readJson(c);
    const start = toIso(b.start_at, 'start_at');
    const end = toIso(b.end_at, 'end_at');
    if (end < start) throw new HttpError(400, 'end_at must not be before start_at');
    if (Date.parse(end) - Date.parse(start) > 24 * 3600 * 1000) throw new HttpError(400, 'A single entry cannot exceed 24 hours');
    // Tracking started from a board card: the entry belongs to the card's project. A card that
    // no longer exists is simply dropped, so an offline replay never gets stuck on it.
    const card = b.card_id ? await db.get('SELECT id, project_id FROM cards WHERE id = ? AND org_id = ?', String(b.card_id), user.org_id) : null;
    const projectId = card ? card.project_id : await projectFor(c, b.project_id);
    const cardId = card ? card.id : null;
    const note = typeof b.note === 'string' ? b.note.slice(0, 500) : null;
    const existing = await db.get('SELECT * FROM time_entries WHERE id = ?', id);
    if (existing && existing.user_id !== user.id) throw new HttpError(403, 'Entry belongs to another user');
    if (existing && existing.source !== 'tracker') throw new HttpError(409, 'Entry is not a tracker entry');
    const now = nowIso();
    const stmts = existing
      ? [
          ['UPDATE time_entries SET project_id = ?, card_id = ?, start_at = ?, end_at = ?, note = ?, updated_at = ? WHERE id = ?', [projectId, cardId, start, end, note, now, id]],
          // Discarded idle time shrinks an entry: drop activity that is now outside it.
          ['DELETE FROM activity WHERE entry_id = ? AND (minute_at >= ? OR minute_at < ?)', [id, end, start.slice(0, 17) + '00.000Z']],
        ]
      : [[
          `INSERT INTO time_entries (id, org_id, user_id, project_id, card_id, start_at, end_at, source, status, note, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'tracker', 'approved', ?, ?, ?)`,
          [id, user.org_id, user.id, projectId, cardId, start, end, note, now, now],
        ]];
    if (b.running === false) {
      stmts.push(['UPDATE users SET current_entry_id = NULL WHERE id = ? AND current_entry_id = ?', [user.id, id]]);
    }
    await db.batch(stmts);
    return c.json(await db.get('SELECT * FROM time_entries WHERE id = ?', id));
  });

  r.post('/tracker/activity', async (c) => {
    const samples = (await readJson(c)).samples;
    if (!Array.isArray(samples) || samples.length > MAX_BATCH) throw new HttpError(400, `samples must be an array (max ${MAX_BATCH})`);
    const userId = c.get('user').id;
    const projectCache = new Map();
    const rows = [];
    for (const [i, s] of samples.entries()) {
      const total = intIn(s.total_seconds, `samples[${i}].total_seconds`, 0, 60);
      const active = intIn(s.active_seconds, `samples[${i}].active_seconds`, 0, 60);
      const pid = s.project_id ?? null;
      if (!projectCache.has(pid)) projectCache.set(pid, await projectFor(c, pid));
      rows.push([userId, minuteIso(s.minute_at, `samples[${i}].minute_at`), checkId(s.entry_id, `samples[${i}].entry_id`),
        projectCache.get(pid), Math.min(active, total), total]);
    }
    for (const id of new Set(rows.map((x) => x[2]))) await assertEntryOwner(c, id);
    // Later samples for the same minute win (a multi-row upsert must not repeat a key).
    const unique = [...new Map(rows.map((x) => [x[1], x])).values()];
    const db = c.get('db');
    await db.batch(chunkedUpsert(
      'INSERT INTO activity (user_id, minute_at, entry_id, project_id, active_seconds, total_seconds)',
      upsertSql(db, ['user_id', 'minute_at'], ['entry_id', 'project_id', 'active_seconds', 'total_seconds']),
      6, unique
    ));
    return c.json({ stored: unique.length });
  });

  r.post('/tracker/apps', async (c) => {
    const usage = (await readJson(c)).usage;
    if (!Array.isArray(usage) || usage.length > MAX_BATCH) throw new HttpError(400, `usage must be an array (max ${MAX_BATCH})`);
    const settings = orgSettings(c.get('org'));
    if (!settings.trackApps) return c.json({ stored: 0 });
    const userId = c.get('user').id;
    const rows = usage.map((u, i) => {
      if (typeof u.app !== 'string' || !u.app.trim()) throw new HttpError(400, `usage[${i}].app is required`);
      return [
        userId,
        hourIso(u.hour_at, `usage[${i}].hour_at`),
        u.app.trim().slice(0, 200),
        settings.trackUrls && typeof u.domain === 'string' ? u.domain.trim().toLowerCase().slice(0, 200) : '',
        intIn(u.seconds, `usage[${i}].seconds`, 0, 3600),
      ];
    });
    const unique = [...new Map(rows.map((x) => [`${x[1]}|${x[2]}|${x[3]}`, x])).values()];
    const db = c.get('db');
    await db.batch(chunkedUpsert(
      'INSERT INTO app_usage (user_id, hour_at, app, domain, seconds)',
      upsertSql(db, ['user_id', 'hour_at', 'app', 'domain'], ['seconds']),
      5, unique
    ));
    return c.json({ stored: unique.length });
  });

  r.post('/tracker/screenshots', async (c) => {
    const db = c.get('db');
    const user = c.get('user');
    const b = await readJson(c);
    if (!orgSettings(c.get('org')).screenshotsEnabled) throw new HttpError(403, 'Screenshots are disabled for this organization');
    const id = checkId(b.id);
    const takenAt = toIso(b.taken_at, 'taken_at');
    const entryId = b.entry_id ? checkId(b.entry_id, 'entry_id') : null;
    if (entryId) await assertEntryOwner(c, entryId);
    const m = typeof b.image === 'string' ? DATA_URL_RE.exec(b.image) : null;
    if (!m) throw new HttpError(400, 'image must be a base64 png/jpeg/webp data URL');
    const existing = await db.get('SELECT user_id FROM screenshots WHERE id = ?', id);
    if (existing) {
      if (existing.user_id !== user.id) throw new HttpError(403, 'Screenshot belongs to another user');
      return c.json({ id, duplicate: true });
    }
    const bytes = decodeBase64(m[2]);
    if (bytes.length > MAX_IMAGE_BYTES) throw new HttpError(413, 'Screenshot is too large');
    const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
    const key = `${user.org_id}/${id}.${ext}`;
    await c.get('storage').put(key, bytes, `image/${m[1]}`);
    const pct = Number.isInteger(b.activity_pct) ? Math.max(0, Math.min(100, b.activity_pct)) : null;
    await db.run(
      `INSERT INTO screenshots (id, org_id, user_id, entry_id, taken_at, file, blurred, app, activity_pct, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, user.org_id, user.id, entryId, takenAt, key, b.blurred === false ? 0 : 1,
      typeof b.app === 'string' ? b.app.slice(0, 200) : null, pct, nowIso()
    );
    return c.json({ id }, 201);
  });

  // Presence ping: not queued offline, so it always reflects "now".
  r.post('/tracker/heartbeat', async (c) => {
    const b = await readJson(c);
    const entryId = b.current_entry_id ? checkId(b.current_entry_id, 'current_entry_id') : null;
    await c.get('db').run('UPDATE users SET last_seen_at = ?, current_entry_id = ? WHERE id = ?', nowIso(), entryId, c.get('user').id);
    return c.json({ settings: orgSettings(c.get('org')), server_time: nowIso() });
  });

  return r;
}
