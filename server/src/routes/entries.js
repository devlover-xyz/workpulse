import { Hono } from 'hono';
import {
  HttpError, uid, nowIso, toIso, rangeFromQuery, userScope, isManager, requireManager, orgSettings, readJson,
} from '../util.js';

const ENTRY_SELECT = `
  SELECT e.*, u.name AS user_name, p.name AS project_name, p.color AS project_color, k.title AS card_title,
    (SELECT SUM(active_seconds) FROM activity a WHERE a.entry_id = e.id) AS active_seconds,
    (SELECT SUM(total_seconds) FROM activity a WHERE a.entry_id = e.id) AS sampled_seconds
  FROM time_entries e
  JOIN users u ON u.id = e.user_id
  LEFT JOIN projects p ON p.id = e.project_id
  LEFT JOIN cards k ON k.id = e.card_id`;

function decorate(e) {
  const pct = e.sampled_seconds ? Math.round((100 * e.active_seconds) / e.sampled_seconds) : null;
  const { active_seconds, sampled_seconds, ...rest } = e;
  const duration_seconds = Math.round((Date.parse(e.end_at) - Date.parse(e.start_at)) / 1000);
  return { ...rest, duration_seconds, activity_pct: pct };
}

/**
 * Statements that cut [from, to) out of `entries` (full time_entries rows): an entry is trimmed at
 * one end, split in two when the range falls in its middle (activity and screenshots after the
 * range move to the new tail), or deleted when the range covers it.
 */
function trimStatements(entries, from, to) {
  const now = nowIso();
  const stmts = [];
  for (const e of entries) {
    const keepHead = e.start_at < from;
    const keepTail = e.end_at > to;
    if (keepHead && keepTail) {
      const tailId = uid();
      stmts.push(
        [`INSERT INTO time_entries (id, org_id, user_id, project_id, card_id, start_at, end_at, source, status, note, reviewed_by, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [tailId, e.org_id, e.user_id, e.project_id, e.card_id, to, e.end_at, e.source, e.status, e.note, e.reviewed_by, e.created_at, now]],
        ['UPDATE time_entries SET end_at = ?, updated_at = ? WHERE id = ?', [from, now, e.id]],
        ['UPDATE activity SET entry_id = ? WHERE entry_id = ? AND minute_at >= ?', [tailId, e.id, to]],
        ['UPDATE screenshots SET entry_id = ? WHERE entry_id = ? AND taken_at >= ?', [tailId, e.id, to]],
      );
    } else if (keepHead) {
      stmts.push(['UPDATE time_entries SET end_at = ?, updated_at = ? WHERE id = ?', [from, now, e.id]]);
    } else if (keepTail) {
      stmts.push(['UPDATE time_entries SET start_at = ?, updated_at = ? WHERE id = ?', [to, now, e.id]]);
    } else {
      stmts.push(['DELETE FROM time_entries WHERE id = ?', [e.id]]);
    }
  }
  return stmts;
}

/**
 * Statements that cut several ranges out of `entries` at once (full time_entries rows; ranges are
 * { s, e } in ms). Each entry keeps the pieces outside every range: the first piece stays in the
 * entry, every further piece becomes a new entry that takes the activity and screenshots from its
 * start onwards. Activity inside the ranges is removed, screenshots are kept.
 */
function cutStatements(entries, ranges) {
  const now = nowIso();
  const stmts = [];
  for (const e of entries) {
    const es = Date.parse(e.start_at);
    const ee = Date.parse(e.end_at);
    const cuts = ranges.filter((r) => r.s < ee && r.e > es).sort((a, b) => a.s - b.s);
    if (!cuts.length) continue;
    const pieces = [];
    let cur = es;
    for (const r of cuts) {
      if (r.s > cur) pieces.push({ s: cur, e: Math.min(r.s, ee) });
      cur = Math.max(cur, r.e);
    }
    if (cur < ee) pieces.push({ s: cur, e: ee });
    for (const r of cuts) {
      stmts.push(['DELETE FROM activity WHERE entry_id = ? AND minute_at >= ? AND minute_at < ?',
        [e.id, toIsoMs(Math.max(r.s, es)), toIsoMs(Math.min(r.e, ee))]]);
    }
    if (!pieces.length) {
      stmts.push(['DELETE FROM time_entries WHERE id = ?', [e.id]]);
      continue;
    }
    stmts.push(['UPDATE time_entries SET start_at = ?, end_at = ?, updated_at = ? WHERE id = ?',
      [toIsoMs(pieces[0].s), toIsoMs(pieces[0].e), now, e.id]]);
    // Later pieces first, so each move only takes what lies from its own start onwards.
    for (let i = pieces.length - 1; i >= 1; i--) {
      const id = uid();
      const from = toIsoMs(pieces[i].s);
      stmts.push(
        [`INSERT INTO time_entries (id, org_id, user_id, project_id, card_id, start_at, end_at, source, status, note, reviewed_by, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [id, e.org_id, e.user_id, e.project_id, e.card_id, from, toIsoMs(pieces[i].e), e.source, e.status, e.note, e.reviewed_by, e.created_at, now]],
        ['UPDATE activity SET entry_id = ? WHERE entry_id = ? AND minute_at >= ?', [id, e.id, from]],
        ['UPDATE screenshots SET entry_id = ? WHERE entry_id = ? AND taken_at >= ?', [id, e.id, from]],
      );
    }
  }
  return stmts;
}

const toIsoMs = (ms) => new Date(ms).toISOString();

/** The free parts of [from, to) that none of `busy` ({ s, e } in ms) covers, in order. */
function freeGaps(busy, from, to) {
  const gaps = [];
  let cur = from;
  for (const b of [...busy].sort((x, y) => x.s - y.s)) {
    if (b.e <= cur) continue;
    if (b.s >= to) break;
    if (b.s > cur) gaps.push({ s: cur, e: b.s });
    cur = Math.max(cur, b.e);
  }
  if (cur < to) gaps.push({ s: cur, e: to });
  return gaps;
}

const IMPORT_MODES = ['replace', 'add'];
const MAX_IMPORT_ROWS = 1000;

const CONTENT_TYPES = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };

export function entryRoutes() {
  const r = new Hono();

  async function getEntry(c, id) {
    const user = c.get('user');
    const e = await c.get('db').get(`${ENTRY_SELECT} WHERE e.id = ? AND e.org_id = ?`, id, user.org_id);
    if (!e || (!isManager(user) && e.user_id !== user.id)) throw new HttpError(404, 'Time entry not found');
    return e;
  }

  async function projectFor(c, projectId) {
    if (projectId === undefined || projectId === null || projectId === '') return null;
    const p = await c.get('db').get('SELECT id FROM projects WHERE id = ? AND org_id = ?', projectId, c.get('user').org_id);
    if (!p) throw new HttpError(400, 'Unknown project');
    return p.id;
  }

  /** A card to log time against; the entry then belongs to the card's project. */
  async function cardFor(c, cardId) {
    if (cardId === undefined || cardId === null || cardId === '') return null;
    const k = await c.get('db').get('SELECT id, project_id FROM cards WHERE id = ? AND org_id = ?', cardId, c.get('user').org_id);
    if (!k) throw new HttpError(400, 'Unknown card');
    return k;
  }

  /** The member's other entries (not rejected) that share time with [start, end). */
  async function clashesWith(c, userId, start, end, exceptId = '') {
    return c.get('db').all(
      `SELECT e.*, p.name AS project_name FROM time_entries e LEFT JOIN projects p ON p.id = e.project_id
       WHERE e.user_id = ? AND e.status != 'rejected' AND e.start_at < ? AND e.end_at > ? AND e.id != ? ORDER BY e.start_at`,
      userId, end, start, exceptId
    );
  }

  /**
   * Refuses time that clashes with other entries. With `overwrite` the clash is allowed (the caller
   * then trims the old entries), except with the timer that is running right now.
   */
  async function checkClashes(c, userId, start, end, { exceptId = '', overwrite = false } = {}) {
    const clashes = await clashesWith(c, userId, start, end, exceptId);
    if (!clashes.length) return clashes;
    const member = await c.get('db').get('SELECT current_entry_id FROM users WHERE id = ?', userId);
    if (member?.current_entry_id && clashes.some((e) => e.id === member.current_entry_id)) {
      throw new HttpError(409, 'This time overlaps with the timer that is running. Stop the timer first.');
    }
    if (!overwrite) {
      throw new HttpError(409, 'This time overlaps with existing time', {
        code: 'overlap',
        conflicts: clashes.map((e) => ({
          id: e.id, start_at: e.start_at, end_at: e.end_at, source: e.source, status: e.status, project_name: e.project_name,
        })),
      });
    }
    return clashes;
  }

  /**
   * Makes room for [from, to) in the clashing entries: each is trimmed, split in two when the range
   * falls in its middle, or removed when the range covers it; their activity minutes inside the
   * range go with them. Screenshots are kept.
   */
  function replaceStatements(clashes, from, to) {
    if (!clashes.length) return [];
    const ids = clashes.map((e) => e.id);
    return [
      ...trimStatements(clashes, from, to),
      [`DELETE FROM activity WHERE entry_id IN (${ids.map(() => '?').join(', ')}) AND minute_at >= ? AND minute_at < ?`, [...ids, from, to]],
    ];
  }

  r.get('/entries', async (c) => {
    const q = c.req.query();
    const { from, to } = rangeFromQuery(q);
    const scope = await userScope(c, q.user_id, 'e.user_id');
    const where = [scope.sql, 'e.start_at < ?', 'e.end_at > ?'];
    const params = [...scope.params, to, from];
    if (q.status) {
      if (!['approved', 'pending', 'rejected'].includes(q.status)) throw new HttpError(400, 'Invalid status');
      where.push('e.status = ?');
      params.push(q.status);
    }
    if (q.project_id) { where.push('e.project_id = ?'); params.push(q.project_id); }
    if (q.source) { where.push('e.source = ?'); params.push(q.source); }
    const rows = await c.get('db').all(`${ENTRY_SELECT} WHERE ${where.join(' AND ')} ORDER BY e.start_at DESC, e.id DESC LIMIT 2000`, ...params);
    return c.json(rows.map(decorate));
  });

  r.get('/entries/pending', async (c) => {
    requireManager(c.get('user'));
    const rows = await c.get('db').all(`${ENTRY_SELECT} WHERE e.org_id = ? AND e.status = 'pending' ORDER BY e.start_at`, c.get('user').org_id);
    return c.json(rows.map(decorate));
  });

  // Manual time entry. Members' entries need approval when the org requires it.
  r.post('/entries', async (c) => {
    const me = c.get('user');
    const db = c.get('db');
    const b = await readJson(c);
    const start = toIso(b.start_at, 'start_at');
    const end = toIso(b.end_at, 'end_at');
    if (end <= start) throw new HttpError(400, 'End time must be after start time');
    if (Date.parse(end) - Date.parse(start) > 24 * 3600 * 1000) throw new HttpError(400, 'A single entry cannot exceed 24 hours');
    if (Date.parse(start) > Date.now() + 60000) throw new HttpError(400, 'Manual time cannot be in the future');
    let userId = me.id;
    if (b.user_id && b.user_id !== me.id) {
      requireManager(me);
      const t = await db.get('SELECT id FROM users WHERE id = ? AND org_id = ? AND active = 1', b.user_id, me.org_id);
      if (!t) throw new HttpError(400, 'Unknown member');
      userId = t.id;
    }
    const card = await cardFor(c, b.card_id);
    const projectId = card ? card.project_id : await projectFor(c, b.project_id);
    const note = typeof b.note === 'string' ? b.note.trim().slice(0, 500) : null;
    if (!note) throw new HttpError(400, 'Please add a note explaining the manual time');
    // Time that clashes with other entries is refused (409, code "overlap", with the clashing
    // entries) unless the client confirmed `overwrite`: then the manual time replaces that part of
    // them. Entries waiting for approval only replace anything once a manager approves them.
    const clashes = await checkClashes(c, userId, start, end, { overwrite: b.overwrite === true });
    const needsApproval = orgSettings(c.get('org')).manualTimeApproval && !isManager(me);
    const id = uid();
    const now = nowIso();
    await db.batch([
      ...(needsApproval ? [] : replaceStatements(clashes, start, end)),
      [`INSERT INTO time_entries (id, org_id, user_id, project_id, card_id, start_at, end_at, source, status, note, reviewed_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?, ?, ?)`,
        [id, me.org_id, userId, projectId, card ? card.id : null, start, end, needsApproval ? 'pending' : 'approved', note, needsApproval ? null : me.id, now, now]],
    ]);
    return c.json(decorate(await getEntry(c, id)), 201);
  });

  /**
   * Imports time from another tracker's export as manual entries. Each row is
   * { user_id?, project_id?, date, day_start, day_end, start_at, seconds, exact?, note? }: `seconds`
   * of time on the local day [day_start, day_end), placed from `start_at` (a fixed start when
   * `exact`). Where it meets time already recorded, `mode` decides:
   *   replace: the imported time goes exactly there and replaces that part of the existing entries;
   *   add:     the imported time fills the free time of that day instead (from start_at onwards,
   *            then earlier in the day), so it adds to what is there, split into several entries
   *            when needed.
   * With `dry_run` nothing is written and the plan is returned. A row that cannot be placed gets
   * an `error`; the import itself is refused (400) while any row has one.
   */
  r.post('/entries/import', async (c) => {
    const me = c.get('user');
    const db = c.get('db');
    const b = await readJson(c);
    const mode = b.mode || 'replace';
    if (!IMPORT_MODES.includes(mode)) throw new HttpError(400, 'mode must be replace or add');
    if (!Array.isArray(b.rows) || !b.rows.length) throw new HttpError(400, 'Nothing to import');
    if (b.rows.length > MAX_IMPORT_ROWS) throw new HttpError(400, `At most ${MAX_IMPORT_ROWS} rows can be imported at once`);
    const label = typeof b.source_name === 'string' && b.source_name.trim() ? b.source_name.trim().slice(0, 120) : 'file';
    const needsApproval = orgSettings(c.get('org')).manualTimeApproval && !isManager(me);
    const limitNow = Date.now() + 60000;

    // Validate everything first, so a bad row fails the request before anything is planned.
    const members = new Map();
    const projects = new Map();
    const rows = [];
    for (const [index, raw] of b.rows.entries()) {
      const where = `Row ${index + 1}`;
      if (!raw || typeof raw !== 'object') throw new HttpError(400, `${where}: invalid row`);
      let userId = me.id;
      if (raw.user_id && raw.user_id !== me.id) {
        requireManager(me);
        if (!members.has(raw.user_id)) {
          const t = await db.get('SELECT id FROM users WHERE id = ? AND org_id = ? AND active = 1', raw.user_id, me.org_id);
          if (!t) throw new HttpError(400, `${where}: unknown member`);
          members.set(raw.user_id, t.id);
        }
        userId = raw.user_id;
      }
      const pkey = raw.project_id || '';
      if (!projects.has(pkey)) projects.set(pkey, await projectFor(c, raw.project_id));
      const dayStart = Date.parse(toIso(raw.day_start, `${where}: day_start`));
      const dayEnd = Date.parse(toIso(raw.day_end, `${where}: day_end`));
      const start = Date.parse(toIso(raw.start_at, `${where}: start_at`));
      if (dayEnd <= dayStart || dayEnd - dayStart > 25 * 3600000) throw new HttpError(400, `${where}: invalid day`);
      if (start < dayStart || start >= dayEnd) throw new HttpError(400, `${where}: start_at must be inside the day`);
      const seconds = Math.round(Number(raw.seconds));
      if (!Number.isFinite(seconds) || seconds < 1 || seconds > 24 * 3600) throw new HttpError(400, `${where}: duration must be between 1 second and 24 hours`);
      const extra = typeof raw.note === 'string' ? raw.note.trim() : '';
      rows.push({
        index,
        date: typeof raw.date === 'string' ? raw.date.slice(0, 10) : toIsoMs(dayStart).slice(0, 10),
        userId,
        projectId: projects.get(pkey),
        dayStart,
        dayEnd,
        start,
        seconds,
        exact: raw.exact === true,
        note: (extra ? `${extra} (imported from ${label})` : `Imported from ${label}`).slice(0, 500),
      });
    }

    // Each member's existing time (not rejected) and running timer, over the days imported.
    const existing = new Map();
    for (const userId of new Set(rows.map((x) => x.userId))) {
      const mine = rows.filter((x) => x.userId === userId);
      const from = toIsoMs(Math.min(...mine.map((x) => x.dayStart)));
      const to = toIsoMs(Math.max(...mine.map((x) => x.dayEnd)));
      const entries = await db.all(
        `SELECT e.*, p.name AS project_name FROM time_entries e LEFT JOIN projects p ON p.id = e.project_id
         WHERE e.user_id = ? AND e.status != 'rejected' AND e.start_at < ? AND e.end_at > ? ORDER BY e.start_at`,
        userId, to, from
      );
      const member = await db.get('SELECT current_entry_id FROM users WHERE id = ?', userId);
      existing.set(userId, {
        entries: entries.map((e) => ({ ...e, s: Date.parse(e.start_at), e: Date.parse(e.end_at) })),
        running: member?.current_entry_id || null,
        placed: [],
      });
    }

    const plan = rows.map((row) => {
      const mine = existing.get(row.userId);
      const limit = Math.min(row.dayEnd, limitNow);
      const need = row.seconds * 1000;
      const out = { index: row.index, date: row.date, user_id: row.userId, project_id: row.projectId, seconds: row.seconds, pieces: [], replaced: [], replaced_seconds: 0 };
      const fail = (error) => ({ ...out, pieces: [], replaced: [], replaced_seconds: 0, error });
      let pieces;
      if (mode === 'replace') {
        let s = row.start;
        // A day total without a start time is moved earlier when it would run past the day's end.
        if (!row.exact && s + need > limit) s = Math.max(row.dayStart, limit - need);
        const piece = { s, e: s + need };
        if (piece.e > limit) return fail(limit < row.dayEnd ? 'This time is in the future' : 'Does not fit in the day');
        if (mine.placed.some((p) => p.s < piece.e && p.e > piece.s)) return fail('Overlaps another row of this import');
        const clashes = mine.entries.filter((e) => e.s < piece.e && e.e > piece.s);
        if (clashes.some((e) => e.id === mine.running)) return fail('Overlaps the timer that is running');
        out.replaced = clashes.map((e) => ({
          id: e.id, start_at: e.start_at, end_at: e.end_at, source: e.source, status: e.status, project_name: e.project_name,
          seconds: Math.round((Math.min(e.e, piece.e) - Math.max(e.s, piece.s)) / 1000),
        }));
        out.replaced_seconds = out.replaced.reduce((t, x) => t + x.seconds, 0);
        pieces = [piece];
      } else {
        const busy = [...mine.entries, ...mine.placed];
        if (mine.running) {
          // The running timer keeps going until now, whatever its last sync said.
          const run = mine.entries.find((e) => e.id === mine.running);
          if (run) busy.push({ s: run.s, e: Math.max(run.e, Date.now()) });
        }
        const gaps = [...freeGaps(busy, row.start, limit), ...freeGaps(busy, row.dayStart, Math.min(row.start, limit))]
          .filter((g) => g.e - g.s >= Math.min(60000, need));
        pieces = [];
        let left = need;
        for (const g of gaps) {
          if (left <= 0) break;
          const take = Math.min(left, g.e - g.s);
          pieces.push({ s: g.s, e: g.s + take });
          left -= take;
        }
        if (left > 0) return fail(`Not enough free time on this day (${Math.round((need - left) / 60000)} of ${Math.round(need / 60000)} minutes fit)`);
        pieces.sort((x, y) => x.s - y.s);
      }
      mine.placed.push(...pieces);
      out.pieces = pieces.map((p) => ({ start_at: toIsoMs(p.s), end_at: toIsoMs(p.e) }));
      out.row = row;
      return out;
    });

    const failed = plan.filter((p) => p.error);
    const result = {
      mode,
      dry_run: b.dry_run === true,
      needs_approval: needsApproval,
      rows: plan.map(({ row, ...p }) => p),
      added_seconds: plan.reduce((t, p) => t + (p.error ? 0 : p.seconds), 0),
      replaced_seconds: plan.reduce((t, p) => t + p.replaced_seconds, 0),
      entries: plan.reduce((t, p) => t + p.pieces.length, 0),
    };
    if (b.dry_run === true) return c.json(result);
    if (failed.length) {
      throw new HttpError(400, `${failed.length} row${failed.length === 1 ? '' : 's'} cannot be imported`, { code: 'import_rows', rows: result.rows });
    }

    const now = nowIso();
    const stmts = [];
    if (mode === 'replace' && !needsApproval) {
      // Cut each member's entries once against all of that member's imported ranges.
      for (const [userId, mine] of existing) {
        const ranges = plan.filter((p) => p.row.userId === userId)
          .flatMap((p) => p.pieces.map((x) => ({ s: Date.parse(x.start_at), e: Date.parse(x.end_at) })));
        stmts.push(...cutStatements(mine.entries, ranges));
      }
    }
    for (const p of plan) {
      for (const piece of p.pieces) {
        stmts.push([`INSERT INTO time_entries (id, org_id, user_id, project_id, card_id, start_at, end_at, source, status, note, reviewed_by, created_at, updated_at)
          VALUES (?, ?, ?, ?, NULL, ?, ?, 'manual', ?, ?, ?, ?, ?)`,
          [uid(), me.org_id, p.row.userId, p.row.projectId, piece.start_at, piece.end_at, needsApproval ? 'pending' : 'approved', p.row.note, needsApproval ? null : me.id, now, now]]);
      }
    }
    await db.batch(stmts);
    return c.json(result, 201);
  });

  r.patch('/entries/:id', async (c) => {
    const me = c.get('user');
    const e = await getEntry(c, c.req.param('id'));
    const b = await readJson(c);
    const manager = isManager(me);
    const sets = [];
    const params = [];
    let replace = [];
    if (b.status !== undefined) {
      requireManager(me);
      if (!['approved', 'rejected'].includes(b.status)) throw new HttpError(400, 'status must be approved or rejected');
      if (b.status === 'approved' && e.status !== 'approved') {
        // Approving time that clashes needs the same confirmation as adding it.
        const clashes = await checkClashes(c, e.user_id, e.start_at, e.end_at, { exceptId: e.id, overwrite: b.overwrite === true });
        replace = replaceStatements(clashes, e.start_at, e.end_at);
      }
      sets.push('status = ?', 'reviewed_by = ?');
      params.push(b.status, me.id);
    }
    if (b.start_at !== undefined || b.end_at !== undefined) {
      if (e.source !== 'manual') throw new HttpError(400, 'Only manual entries can have their times edited');
      if (!manager && e.status !== 'pending') throw new HttpError(403, 'Reviewed entries can only be changed by a manager');
      const start = b.start_at !== undefined ? toIso(b.start_at, 'start_at') : e.start_at;
      const end = b.end_at !== undefined ? toIso(b.end_at, 'end_at') : e.end_at;
      if (end <= start) throw new HttpError(400, 'End time must be after start time');
      await checkClashes(c, e.user_id, start, end, { exceptId: e.id });
      sets.push('start_at = ?', 'end_at = ?');
      params.push(start, end);
    }
    // A card pins the entry to its project; changing only the project unlinks a card of another one.
    let projectId;
    if (b.card_id !== undefined) {
      const card = await cardFor(c, b.card_id);
      sets.push('card_id = ?');
      params.push(card ? card.id : null);
      if (card) b.project_id = card.project_id;
    }
    if (b.project_id !== undefined) {
      projectId = await projectFor(c, b.project_id);
      sets.push('project_id = ?');
      params.push(projectId);
      if (b.card_id === undefined && projectId !== e.project_id) sets.push('card_id = NULL');
    }
    if (b.note !== undefined) { sets.push('note = ?'); params.push(typeof b.note === 'string' ? b.note.trim().slice(0, 500) : null); }
    if (!sets.length) throw new HttpError(400, 'Nothing to update');
    sets.push('updated_at = ?');
    params.push(nowIso());
    const stmts = [...replace, [`UPDATE time_entries SET ${sets.join(', ')} WHERE id = ?`, [...params, e.id]]];
    if (b.project_id !== undefined) stmts.push(['UPDATE activity SET project_id = ? WHERE entry_id = ?', [projectId, e.id]]);
    await c.get('db').batch(stmts);
    return c.json(decorate(await getEntry(c, e.id)));
  });

  r.delete('/entries/:id', async (c) => {
    const e = await getEntry(c, c.req.param('id'));
    if (!isManager(c.get('user')) && !(e.source === 'manual' && e.status !== 'approved')) {
      throw new HttpError(403, 'Only managers can delete approved or tracked time');
    }
    await c.get('db').batch([
      ['DELETE FROM activity WHERE entry_id = ?', [e.id]],
      ['DELETE FROM time_entries WHERE id = ?', [e.id]],
    ]);
    return c.body(null, 204);
  });

  // ---------- Timeline (one member's day: entries + activity + screenshots + apps) ----------
  r.get('/timeline', async (c) => {
    const q = c.req.query();
    const db = c.get('db');
    const { from, to } = rangeFromQuery(q);
    const userId = q.user_id || c.get('user').id;
    const scope = await userScope(c, userId, 'e.user_id');
    const entries = (await db.all(
      `${ENTRY_SELECT} WHERE ${scope.sql} AND e.start_at < ? AND e.end_at > ? AND e.status != 'rejected' ORDER BY e.start_at`,
      ...scope.params, to, from
    )).map(decorate);
    const activity = await db.all(
      'SELECT minute_at, entry_id, project_id, active_seconds, total_seconds FROM activity WHERE user_id = ? AND minute_at >= ? AND minute_at < ? ORDER BY minute_at',
      userId, from, to
    );
    const screenshots = await db.all(
      'SELECT id, entry_id, taken_at, blurred, app, activity_pct FROM screenshots WHERE user_id = ? AND taken_at >= ? AND taken_at < ? ORDER BY taken_at',
      userId, from, to
    );
    const apps = await db.all(
      `SELECT app, domain, SUM(seconds) AS seconds FROM app_usage WHERE user_id = ? AND hour_at >= ? AND hour_at < ?
       GROUP BY app, domain ORDER BY seconds DESC LIMIT 50`,
      userId, from, to
    );
    return c.json({ user_id: userId, entries, activity, screenshots, apps });
  });

  // Delete everything tracked for one member in [from, to): entries are trimmed (or split when
  // the range falls in the middle), and activity minutes and screenshots inside it are removed.
  // Members may delete their own time, managers anyone's in the org. Hourly app usage cannot be
  // split and is kept.
  r.post('/timeline/delete-range', async (c) => {
    const me = c.get('user');
    const db = c.get('db');
    const b = await readJson(c);
    if (b.user_id && b.user_id !== me.id) requireManager(me);
    const from = toIso(b.from, 'from');
    const to = toIso(b.to, 'to');
    if (to <= from) throw new HttpError(400, '"to" must be after "from"');
    if (Date.parse(to) - Date.parse(from) > 24 * 3600 * 1000) throw new HttpError(400, 'At most 24 hours can be deleted at once');
    const member = await db.get('SELECT id, current_entry_id FROM users WHERE id = ? AND org_id = ?', b.user_id || me.id, me.org_id);
    if (!member) throw new HttpError(404, 'Member not found');

    const entries = await db.all(
      `SELECT * FROM time_entries WHERE user_id = ? AND start_at < ? AND end_at > ?`, member.id, to, from
    );
    if (entries.some((e) => e.id === member.current_entry_id)) {
      throw new HttpError(409, 'This range includes the running timer. Stop the timer first, then delete.');
    }
    let removedSeconds = 0;
    for (const e of entries) {
      removedSeconds += (Math.min(Date.parse(e.end_at), Date.parse(to)) - Math.max(Date.parse(e.start_at), Date.parse(from))) / 1000;
    }
    const stmts = trimStatements(entries, from, to);
    stmts.push(['DELETE FROM activity WHERE user_id = ? AND minute_at >= ? AND minute_at < ?', [member.id, from, to]]);
    const shots = await db.all('SELECT id, file FROM screenshots WHERE user_id = ? AND taken_at >= ? AND taken_at < ?', member.id, from, to);
    stmts.push(['DELETE FROM screenshots WHERE user_id = ? AND taken_at >= ? AND taken_at < ?', [member.id, from, to]]);
    await db.batch(stmts);
    for (const s of shots) await c.get('storage').delete(s.file);
    return c.json({ entries: entries.length, screenshots: shots.length, seconds: Math.round(removedSeconds) });
  });

  // ---------- Screenshots ----------
  async function getScreenshot(c) {
    const user = c.get('user');
    const s = await c.get('db').get('SELECT * FROM screenshots WHERE id = ? AND org_id = ?', c.req.param('id'), user.org_id);
    if (!s || (!isManager(user) && s.user_id !== user.id)) throw new HttpError(404, 'Screenshot not found');
    return s;
  }

  r.get('/screenshots/:id/image', async (c) => {
    const s = await getScreenshot(c);
    const body = await c.get('storage').get(s.file);
    if (!body) throw new HttpError(404, 'Image missing');
    const ext = s.file.split('.').pop();
    return c.body(body, 200, {
      'Content-Type': CONTENT_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'private, max-age=3600',
    });
  });

  // Employees may delete their own screenshots (privacy), managers any in their org.
  r.delete('/screenshots/:id', async (c) => {
    const s = await getScreenshot(c);
    await c.get('db').run('DELETE FROM screenshots WHERE id = ?', s.id);
    await c.get('storage').delete(s.file);
    return c.body(null, 204);
  });

  return r;
}
