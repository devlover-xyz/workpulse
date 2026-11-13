// Kanban boards. Every project has one board: lists (columns) holding cards. Cards carry a
// description, labels, members, a due date, checklists, comments and an activity log, and time
// entries can be logged against them. Everyone in the organization can see and work on boards;
// permanently deleting a card is limited to managers and the card's creator.
import { Hono } from 'hono';
import { HttpError, uid, nowIso, str, toIso, isManager, readJson } from '../util.js';
import { cleanDescription } from '../richtext.js';

const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const GAP = 65536;
const DEFAULT_LISTS = ['To do', 'In progress', 'Done'];
const DEFAULT_LABELS = ['#16a34a', '#ca8a04', '#ea580c', '#dc2626', '#9333ea', '#1d4ed8'];

function position(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new HttpError(400, 'pos must be a number');
  return value;
}

function bool(value, field) {
  if (typeof value !== 'boolean') throw new HttpError(400, `${field} must be true or false`);
  return value ? 1 : 0;
}

function idList(value, field) {
  if (!Array.isArray(value) || value.some((v) => typeof v !== 'string') || value.length > 100) {
    throw new HttpError(400, `${field} must be a list of ids`);
  }
  return [...new Set(value)];
}

const listOut = (l) => ({ ...l, archived: !!l.archived });
const cardOut = (c) => ({ ...c, archived: !!c.archived, due_done: !!c.due_done });
const secondsOf = (rows) => rows.reduce((t, e) => t + Math.max(0, Date.parse(e.end_at) - Date.parse(e.start_at)) / 1000, 0);

export function boardRoutes() {
  const r = new Hono();

  async function getProject(c, id) {
    const p = await c.get('db').get('SELECT * FROM projects WHERE id = ? AND org_id = ?', id, c.get('user').org_id);
    if (!p) throw new HttpError(404, 'Board not found');
    return p;
  }

  async function getList(c, id) {
    const l = await c.get('db').get('SELECT * FROM board_lists WHERE id = ? AND org_id = ?', id, c.get('user').org_id);
    if (!l) throw new HttpError(404, 'List not found');
    return l;
  }

  async function getCard(c, id) {
    const card = await c.get('db').get('SELECT * FROM cards WHERE id = ? AND org_id = ?', id, c.get('user').org_id);
    if (!card) throw new HttpError(404, 'Card not found');
    return card;
  }

  async function nextPos(c, table, col, id) {
    const row = await c.get('db').get(`SELECT MAX(pos) AS m FROM ${table} WHERE ${col} = ?`, id);
    return (row?.m ?? 0) + GAP;
  }

  /** An activity-log insert, as a batch statement. */
  function logStmt(c, card, type, data = {}) {
    return [
      'INSERT INTO card_activity (id, org_id, project_id, card_id, user_id, type, data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [uid(), card.org_id, card.project_id, card.id, c.get('user').id, type, JSON.stringify(data), nowIso()],
    ];
  }

  const touchStmt = (cardId) => ['UPDATE cards SET updated_at = ? WHERE id = ?', [nowIso(), cardId]];

  // ---------- Boards ----------
  r.get('/boards', async (c) => {
    const me = c.get('user');
    const open = `FROM cards k JOIN board_lists l ON l.id = k.list_id WHERE k.project_id = p.id AND k.archived = 0 AND l.archived = 0`;
    const rows = await c.get('db').all(
      `SELECT p.id, p.name, p.client, p.color,
         (SELECT COUNT(*) ${open}) AS cards,
         (SELECT COUNT(*) ${open} AND k.due_at IS NOT NULL AND k.due_done = 0 AND k.due_at < ?) AS overdue,
         (SELECT COUNT(*) ${open} AND k.id IN (SELECT card_id FROM card_members WHERE user_id = ?)) AS mine
       FROM projects p WHERE p.org_id = ? AND p.archived = 0 ORDER BY p.name`,
      nowIso(), me.id, me.org_id
    );
    return c.json(rows);
  });

  r.get('/boards/:projectId', async (c) => {
    const db = c.get('db');
    const me = c.get('user');
    const project = await getProject(c, c.req.param('projectId'));

    // A board starts with the usual three lists and a set of unnamed colour labels.
    const any = await db.get('SELECT COUNT(*) AS n FROM board_lists WHERE project_id = ?', project.id);
    if (!any.n) {
      const now = nowIso();
      await db.batch([
        ...DEFAULT_LISTS.map((name, i) => [
          'INSERT INTO board_lists (id, org_id, project_id, name, pos, created_at) VALUES (?, ?, ?, ?, ?, ?)',
          [uid(), me.org_id, project.id, name, (i + 1) * GAP, now],
        ]),
        ...DEFAULT_LABELS.map((color) => [
          'INSERT INTO board_labels (id, org_id, project_id, name, color) VALUES (?, ?, ?, ?, ?)',
          [uid(), me.org_id, project.id, '', color],
        ]),
      ]);
    }

    const lists = await db.all('SELECT * FROM board_lists WHERE project_id = ? AND archived = 0 ORDER BY pos, id', project.id);
    const cards = await db.all(
      `SELECT k.*,
         (SELECT COUNT(*) FROM card_comments m WHERE m.card_id = k.id) AS comments,
         (SELECT COUNT(*) FROM card_checklist_items i WHERE i.card_id = k.id) AS check_total,
         (SELECT COUNT(*) FROM card_checklist_items i WHERE i.card_id = k.id AND i.done = 1) AS check_done
       FROM cards k JOIN board_lists l ON l.id = k.list_id
       WHERE k.project_id = ? AND k.archived = 0 AND l.archived = 0 ORDER BY k.pos, k.id`,
      project.id
    );
    const cardLabels = await db.all(
      'SELECT cl.card_id, cl.label_id FROM card_labels cl JOIN cards k ON k.id = cl.card_id WHERE k.project_id = ?', project.id
    );
    const cardMembers = await db.all(
      'SELECT cm.card_id, cm.user_id FROM card_members cm JOIN cards k ON k.id = cm.card_id WHERE k.project_id = ?', project.id
    );
    const time = await db.all(
      `SELECT card_id, start_at, end_at FROM time_entries WHERE org_id = ? AND card_id IS NOT NULL AND status = 'approved'
       AND card_id IN (SELECT id FROM cards WHERE project_id = ?)`,
      me.org_id, project.id
    );
    const group = (rows, key, value) => {
      const m = new Map();
      for (const row of rows) m.set(row[key], [...(m.get(row[key]) || []), value(row)]);
      return m;
    };
    const labelsOf = group(cardLabels, 'card_id', (x) => x.label_id);
    const membersOf = group(cardMembers, 'card_id', (x) => x.user_id);
    const timeOf = group(time, 'card_id', (x) => x);

    return c.json({
      project: { id: project.id, name: project.name, color: project.color, client: project.client, archived: !!project.archived },
      lists: lists.map(listOut),
      cards: cards.map((k) => ({
        ...cardOut(k),
        description: undefined,
        has_description: !!k.description,
        label_ids: labelsOf.get(k.id) || [],
        member_ids: membersOf.get(k.id) || [],
        tracked_seconds: Math.round(secondsOf(timeOf.get(k.id) || [])),
      })),
      labels: await db.all('SELECT id, name, color FROM board_labels WHERE project_id = ? ORDER BY color, name', project.id),
      members: await db.all('SELECT id, name FROM users WHERE org_id = ? AND active = 1 ORDER BY name', me.org_id),
    });
  });

  r.get('/boards/:projectId/archive', async (c) => {
    const db = c.get('db');
    const project = await getProject(c, c.req.param('projectId'));
    const cards = await db.all(
      `SELECT k.id, k.title, k.list_id, k.updated_at, l.name AS list_name, l.archived AS list_archived
       FROM cards k JOIN board_lists l ON l.id = k.list_id WHERE k.project_id = ? AND k.archived = 1 ORDER BY k.updated_at DESC`,
      project.id
    );
    const lists = await db.all(
      `SELECT l.id, l.name, (SELECT COUNT(*) FROM cards k WHERE k.list_id = l.id AND k.archived = 0) AS cards
       FROM board_lists l WHERE l.project_id = ? AND l.archived = 1 ORDER BY l.name`,
      project.id
    );
    return c.json({ cards: cards.map((k) => ({ ...k, list_archived: !!k.list_archived })), lists });
  });

  // ---------- Lists ----------
  r.post('/boards/:projectId/lists', async (c) => {
    const db = c.get('db');
    const project = await getProject(c, c.req.param('projectId'));
    const b = await readJson(c);
    const id = uid();
    await db.run(
      'INSERT INTO board_lists (id, org_id, project_id, name, pos, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      id, project.org_id, project.id, str(b.name, 'name', { max: 120 }), await nextPos(c, 'board_lists', 'project_id', project.id), nowIso()
    );
    return c.json(listOut(await getList(c, id)), 201);
  });

  r.patch('/lists/:id', async (c) => {
    const l = await getList(c, c.req.param('id'));
    const b = await readJson(c);
    const sets = [];
    const params = [];
    if (b.name !== undefined) { sets.push('name = ?'); params.push(str(b.name, 'name', { max: 120 })); }
    if (b.pos !== undefined) { sets.push('pos = ?'); params.push(position(b.pos)); }
    if (b.archived !== undefined) { sets.push('archived = ?'); params.push(bool(b.archived, 'archived')); }
    if (!sets.length) throw new HttpError(400, 'Nothing to update');
    await c.get('db').run(`UPDATE board_lists SET ${sets.join(', ')} WHERE id = ?`, ...params, l.id);
    return c.json(listOut(await getList(c, l.id)));
  });

  // ---------- Labels ----------
  r.post('/boards/:projectId/labels', async (c) => {
    const project = await getProject(c, c.req.param('projectId'));
    const b = await readJson(c);
    if (!COLOR_RE.test(b.color || '')) throw new HttpError(400, 'color must be a hex color like #16a34a');
    const label = { id: uid(), name: str(b.name, 'name', { required: false, max: 60 }) || '', color: b.color };
    await c.get('db').run('INSERT INTO board_labels (id, org_id, project_id, name, color) VALUES (?, ?, ?, ?, ?)',
      label.id, project.org_id, project.id, label.name, label.color);
    return c.json(label, 201);
  });

  async function getLabel(c) {
    const label = await c.get('db').get('SELECT * FROM board_labels WHERE id = ? AND org_id = ?', c.req.param('id'), c.get('user').org_id);
    if (!label) throw new HttpError(404, 'Label not found');
    return label;
  }

  r.patch('/labels/:id', async (c) => {
    const label = await getLabel(c);
    const b = await readJson(c);
    const name = b.name !== undefined ? (str(b.name, 'name', { required: false, max: 60 }) || '') : label.name;
    const color = b.color !== undefined ? b.color : label.color;
    if (!COLOR_RE.test(color || '')) throw new HttpError(400, 'color must be a hex color like #16a34a');
    await c.get('db').run('UPDATE board_labels SET name = ?, color = ? WHERE id = ?', name, color, label.id);
    return c.json({ id: label.id, name, color });
  });

  r.delete('/labels/:id', async (c) => {
    const label = await getLabel(c);
    await c.get('db').batch([
      ['DELETE FROM card_labels WHERE label_id = ?', [label.id]],
      ['DELETE FROM board_labels WHERE id = ?', [label.id]],
    ]);
    return c.body(null, 204);
  });

  // ---------- Cards ----------
  // Lightweight list for pickers (e.g. logging manual time against a card).
  r.get('/cards', async (c) => {
    const project = await getProject(c, c.req.query('project_id') || '');
    const rows = await c.get('db').all(
      `SELECT k.id, k.title, l.name AS list_name FROM cards k JOIN board_lists l ON l.id = k.list_id
       WHERE k.project_id = ? AND k.archived = 0 AND l.archived = 0 ORDER BY l.pos, k.pos`,
      project.id
    );
    return c.json(rows);
  });

  async function cardDetail(c, id) {
    const db = c.get('db');
    const card = await getCard(c, id);
    const list = await db.get('SELECT id, name, archived FROM board_lists WHERE id = ?', card.list_id);
    const checklists = await db.all('SELECT id, name, pos FROM card_checklists WHERE card_id = ? ORDER BY pos, id', card.id);
    const items = await db.all('SELECT id, checklist_id, title, done, pos FROM card_checklist_items WHERE card_id = ? ORDER BY pos, id', card.id);
    const comments = await db.all(
      `SELECT m.id, m.user_id, u.name AS user_name, m.body, m.created_at, m.updated_at
       FROM card_comments m JOIN users u ON u.id = m.user_id WHERE m.card_id = ? ORDER BY m.created_at DESC, m.id`,
      card.id
    );
    const activity = await db.all(
      `SELECT a.id, a.user_id, u.name AS user_name, a.type, a.data, a.created_at
       FROM card_activity a JOIN users u ON u.id = a.user_id WHERE a.card_id = ? ORDER BY a.created_at DESC, a.id LIMIT 200`,
      card.id
    );
    const entries = await db.all(
      `SELECT e.id, e.user_id, u.name AS user_name, e.start_at, e.end_at, e.status, e.source, e.note
       FROM time_entries e JOIN users u ON u.id = e.user_id
       WHERE e.card_id = ? AND e.org_id = ? AND e.status != 'rejected' ORDER BY e.start_at DESC LIMIT 100`,
      card.id, card.org_id
    );
    const creator = await db.get('SELECT name FROM users WHERE id = ?', card.created_by);
    // People whose desktop timer is running on this card right now (seen in the last 3 minutes).
    const live = await db.all(
      `SELECT u.id AS user_id, u.name AS user_name, e.start_at, u.last_seen_at
       FROM users u JOIN time_entries e ON e.id = u.current_entry_id WHERE e.card_id = ? AND u.org_id = ?`,
      card.id, card.org_id
    );
    const tracking = live
      .filter((t) => t.last_seen_at && Date.now() - Date.parse(t.last_seen_at) < 3 * 60 * 1000)
      .map(({ user_id, user_name, start_at }) => ({ user_id, user_name, start_at }));
    return {
      ...cardOut(card),
      list_name: list?.name,
      list_archived: !!list?.archived,
      created_by_name: creator?.name || null,
      label_ids: (await db.all('SELECT label_id FROM card_labels WHERE card_id = ?', card.id)).map((x) => x.label_id),
      member_ids: (await db.all('SELECT user_id FROM card_members WHERE card_id = ?', card.id)).map((x) => x.user_id),
      checklists: checklists.map((cl) => ({
        ...cl,
        items: items.filter((i) => i.checklist_id === cl.id).map((i) => ({ ...i, done: !!i.done })),
      })),
      comments,
      activity: activity.map((a) => {
        let data = {};
        try { data = JSON.parse(a.data || '{}'); } catch { /* keep empty */ }
        return { ...a, data };
      }),
      time: {
        seconds: Math.round(secondsOf(entries.filter((e) => e.status === 'approved'))),
        pending_seconds: Math.round(secondsOf(entries.filter((e) => e.status === 'pending'))),
        entries,
        tracking,
      },
    };
  }

  r.post('/lists/:id/cards', async (c) => {
    const l = await getList(c, c.req.param('id'));
    if (l.archived) throw new HttpError(409, 'This list is archived');
    const b = await readJson(c);
    const now = nowIso();
    const card = { id: uid(), org_id: l.org_id, project_id: l.project_id };
    await c.get('db').batch([
      [
        `INSERT INTO cards (id, org_id, project_id, list_id, title, pos, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [card.id, l.org_id, l.project_id, l.id, str(b.title, 'title', { max: 300 }), await nextPos(c, 'cards', 'list_id', l.id), c.get('user').id, now, now],
      ],
      logStmt(c, card, 'created', { list: l.name }),
    ]);
    return c.json(await cardDetail(c, card.id), 201);
  });

  r.get('/cards/:id', async (c) => c.json(await cardDetail(c, c.req.param('id'))));

  r.patch('/cards/:id', async (c) => {
    const db = c.get('db');
    const me = c.get('user');
    const card = await getCard(c, c.req.param('id'));
    const b = await readJson(c);
    const sets = [];
    const params = [];
    const stmts = [];

    if (b.title !== undefined) {
      const title = str(b.title, 'title', { max: 300 });
      if (title !== card.title) { sets.push('title = ?'); params.push(title); stmts.push(logStmt(c, card, 'renamed', { from: card.title, to: title })); }
    }
    if (b.description !== undefined) {
      const description = cleanDescription(b.description);
      if (description !== card.description) { sets.push('description = ?'); params.push(description); stmts.push(logStmt(c, card, 'description')); }
    }
    if (b.list_id !== undefined && b.list_id !== card.list_id) {
      const target = await getList(c, b.list_id);
      if (target.project_id !== card.project_id) throw new HttpError(400, 'Cards can only move between lists of the same board');
      if (target.archived) throw new HttpError(409, 'This list is archived');
      const from = await db.get('SELECT name FROM board_lists WHERE id = ?', card.list_id);
      sets.push('list_id = ?'); params.push(target.id);
      if (b.pos === undefined) { sets.push('pos = ?'); params.push(await nextPos(c, 'cards', 'list_id', target.id)); }
      stmts.push(logStmt(c, card, 'moved', { from: from?.name, to: target.name }));
    }
    if (b.pos !== undefined) { sets.push('pos = ?'); params.push(position(b.pos)); }
    if (b.due_at !== undefined) {
      const due = b.due_at === null || b.due_at === '' ? null : toIso(b.due_at, 'due_at');
      if (due !== card.due_at) {
        sets.push('due_at = ?'); params.push(due);
        if (!due) { sets.push('due_done = 0'); }
        stmts.push(logStmt(c, card, due ? 'due_set' : 'due_removed', { due_at: due }));
      }
    }
    if (b.due_done !== undefined) {
      const done = bool(b.due_done, 'due_done');
      if (done !== card.due_done) { sets.push('due_done = ?'); params.push(done); stmts.push(logStmt(c, card, done ? 'due_done' : 'due_undone')); }
    }
    if (b.archived !== undefined) {
      const archived = bool(b.archived, 'archived');
      if (archived !== card.archived) {
        if (!archived) {
          const l = await db.get('SELECT name, archived FROM board_lists WHERE id = ?', b.list_id ?? card.list_id);
          if (l?.archived) throw new HttpError(409, `Restore the list "${l.name}" first`);
        }
        sets.push('archived = ?'); params.push(archived);
        stmts.push(logStmt(c, card, archived ? 'archived' : 'restored'));
      }
    }

    if (b.label_ids !== undefined) {
      const wanted = idList(b.label_ids, 'label_ids');
      const valid = new Set((await db.all('SELECT id FROM board_labels WHERE project_id = ?', card.project_id)).map((x) => x.id));
      if (wanted.some((id) => !valid.has(id))) throw new HttpError(400, 'Unknown label');
      const current = new Set((await db.all('SELECT label_id FROM card_labels WHERE card_id = ?', card.id)).map((x) => x.label_id));
      for (const id of wanted) if (!current.has(id)) stmts.push(['INSERT INTO card_labels (card_id, label_id) VALUES (?, ?)', [card.id, id]]);
      for (const id of current) if (!wanted.includes(id)) stmts.push(['DELETE FROM card_labels WHERE card_id = ? AND label_id = ?', [card.id, id]]);
    }
    if (b.member_ids !== undefined) {
      const wanted = idList(b.member_ids, 'member_ids');
      const users = await db.all('SELECT id, name FROM users WHERE org_id = ? AND active = 1', me.org_id);
      const names = new Map(users.map((u) => [u.id, u.name]));
      const current = (await db.all('SELECT user_id FROM card_members WHERE card_id = ?', card.id)).map((x) => x.user_id);
      for (const id of wanted) {
        if (current.includes(id)) continue;
        if (!names.has(id)) throw new HttpError(400, 'Unknown member');
        stmts.push(['INSERT INTO card_members (card_id, user_id) VALUES (?, ?)', [card.id, id]], logStmt(c, card, 'member_added', { name: names.get(id) }));
      }
      for (const id of current) {
        if (wanted.includes(id)) continue;
        const gone = names.get(id) || (await db.get('SELECT name FROM users WHERE id = ?', id))?.name;
        stmts.push(['DELETE FROM card_members WHERE card_id = ? AND user_id = ?', [card.id, id]], logStmt(c, card, 'member_removed', { name: gone }));
      }
    }

    if (!sets.length && !stmts.length && Object.keys(b).length === 0) throw new HttpError(400, 'Nothing to update');
    sets.push('updated_at = ?'); params.push(nowIso());
    await db.batch([[`UPDATE cards SET ${sets.join(', ')} WHERE id = ?`, [...params, card.id]], ...stmts]);
    return c.json(await cardDetail(c, card.id));
  });

  r.delete('/cards/:id', async (c) => {
    const me = c.get('user');
    const card = await getCard(c, c.req.param('id'));
    if (!isManager(me) && card.created_by !== me.id) throw new HttpError(403, 'Only managers or the card creator can delete a card');
    await c.get('db').batch([
      ['UPDATE time_entries SET card_id = NULL WHERE card_id = ?', [card.id]],
      ['DELETE FROM card_labels WHERE card_id = ?', [card.id]],
      ['DELETE FROM card_members WHERE card_id = ?', [card.id]],
      ['DELETE FROM card_checklist_items WHERE card_id = ?', [card.id]],
      ['DELETE FROM card_checklists WHERE card_id = ?', [card.id]],
      ['DELETE FROM card_comments WHERE card_id = ?', [card.id]],
      ['DELETE FROM card_activity WHERE card_id = ?', [card.id]],
      ['DELETE FROM cards WHERE id = ?', [card.id]],
    ]);
    return c.body(null, 204);
  });

  // ---------- Checklists ----------
  async function getChecklist(c, id) {
    const cl = await c.get('db').get('SELECT * FROM card_checklists WHERE id = ?', id);
    if (!cl) throw new HttpError(404, 'Checklist not found');
    return { checklist: cl, card: await getCard(c, cl.card_id) }; // getCard enforces the organization
  }

  async function getItem(c, id) {
    const item = await c.get('db').get('SELECT * FROM card_checklist_items WHERE id = ?', id);
    if (!item) throw new HttpError(404, 'Checklist item not found');
    return { item, card: await getCard(c, item.card_id) };
  }

  r.post('/cards/:id/checklists', async (c) => {
    const card = await getCard(c, c.req.param('id'));
    const b = await readJson(c);
    const name = str(b.name ?? 'Checklist', 'name', { max: 120 });
    await c.get('db').batch([
      ['INSERT INTO card_checklists (id, card_id, name, pos) VALUES (?, ?, ?, ?)', [uid(), card.id, name, await nextPos(c, 'card_checklists', 'card_id', card.id)]],
      logStmt(c, card, 'checklist_added', { name }),
      touchStmt(card.id),
    ]);
    return c.json(await cardDetail(c, card.id), 201);
  });

  r.patch('/checklists/:id', async (c) => {
    const { checklist, card } = await getChecklist(c, c.req.param('id'));
    const b = await readJson(c);
    await c.get('db').run('UPDATE card_checklists SET name = ? WHERE id = ?', str(b.name, 'name', { max: 120 }), checklist.id);
    return c.json(await cardDetail(c, card.id));
  });

  r.delete('/checklists/:id', async (c) => {
    const { checklist, card } = await getChecklist(c, c.req.param('id'));
    await c.get('db').batch([
      ['DELETE FROM card_checklist_items WHERE checklist_id = ?', [checklist.id]],
      ['DELETE FROM card_checklists WHERE id = ?', [checklist.id]],
      logStmt(c, card, 'checklist_removed', { name: checklist.name }),
      touchStmt(card.id),
    ]);
    return c.json(await cardDetail(c, card.id));
  });

  r.post('/checklists/:id/items', async (c) => {
    const { checklist, card } = await getChecklist(c, c.req.param('id'));
    const b = await readJson(c);
    await c.get('db').batch([
      [
        'INSERT INTO card_checklist_items (id, checklist_id, card_id, title, pos) VALUES (?, ?, ?, ?, ?)',
        [uid(), checklist.id, card.id, str(b.title, 'title', { max: 300 }), await nextPos(c, 'card_checklist_items', 'checklist_id', checklist.id)],
      ],
      touchStmt(card.id),
    ]);
    return c.json(await cardDetail(c, card.id), 201);
  });

  r.patch('/checklist-items/:id', async (c) => {
    const { item, card } = await getItem(c, c.req.param('id'));
    const b = await readJson(c);
    const sets = [];
    const params = [];
    const stmts = [];
    if (b.title !== undefined) { sets.push('title = ?'); params.push(str(b.title, 'title', { max: 300 })); }
    if (b.done !== undefined) {
      const done = bool(b.done, 'done');
      sets.push('done = ?'); params.push(done);
      if (done !== item.done) stmts.push(logStmt(c, card, done ? 'item_done' : 'item_undone', { title: item.title }));
    }
    if (!sets.length) throw new HttpError(400, 'Nothing to update');
    await c.get('db').batch([[`UPDATE card_checklist_items SET ${sets.join(', ')} WHERE id = ?`, [...params, item.id]], ...stmts, touchStmt(card.id)]);
    return c.json(await cardDetail(c, card.id));
  });

  r.delete('/checklist-items/:id', async (c) => {
    const { item, card } = await getItem(c, c.req.param('id'));
    await c.get('db').batch([['DELETE FROM card_checklist_items WHERE id = ?', [item.id]], touchStmt(card.id)]);
    return c.json(await cardDetail(c, card.id));
  });

  // ---------- Comments ----------
  async function getComment(c) {
    const comment = await c.get('db').get('SELECT * FROM card_comments WHERE id = ?', c.req.param('id'));
    if (!comment) throw new HttpError(404, 'Comment not found');
    return { comment, card: await getCard(c, comment.card_id) };
  }

  r.post('/cards/:id/comments', async (c) => {
    const card = await getCard(c, c.req.param('id'));
    const b = await readJson(c);
    const now = nowIso();
    await c.get('db').batch([
      ['INSERT INTO card_comments (id, card_id, user_id, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        [uid(), card.id, c.get('user').id, str(b.body, 'body', { max: 5000 }), now, now]],
      touchStmt(card.id),
    ]);
    return c.json(await cardDetail(c, card.id), 201);
  });

  r.patch('/comments/:id', async (c) => {
    const { comment, card } = await getComment(c);
    if (comment.user_id !== c.get('user').id) throw new HttpError(403, 'You can only edit your own comments');
    const b = await readJson(c);
    await c.get('db').run('UPDATE card_comments SET body = ?, updated_at = ? WHERE id = ?', str(b.body, 'body', { max: 5000 }), nowIso(), comment.id);
    return c.json(await cardDetail(c, card.id));
  });

  r.delete('/comments/:id', async (c) => {
    const me = c.get('user');
    const { comment, card } = await getComment(c);
    if (comment.user_id !== me.id && !isManager(me)) throw new HttpError(403, 'You can only delete your own comments');
    await c.get('db').run('DELETE FROM card_comments WHERE id = ?', comment.id);
    return c.json(await cardDetail(c, card.id));
  });

  return r;
}
