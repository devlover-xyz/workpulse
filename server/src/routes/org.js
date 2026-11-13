import { Hono } from 'hono';
import {
  HttpError, uid, nowIso, str, publicUser, orgSettings, validateSettings,
  requireManager, requireOwner, isManager, readJson,
} from '../util.js';
import { validateEmail, validatePassword } from './auth.js';
import { hashPassword, verifyPassword } from '../password.js';

const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function num(value, field, { min = 0, max = 1e6, nullable = false } = {}) {
  if (value === null && nullable) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new HttpError(400, `${field} must be a number between ${min} and ${max}`);
  }
  return value;
}

const projectOut = (p) => ({ ...p, archived: !!p.archived });

export function orgRoutes() {
  const r = new Hono();

  r.get('/me', (c) => {
    const org = c.get('org');
    return c.json({ user: publicUser(c.get('user')), org: { id: org.id, name: org.name, settings: orgSettings(org) } });
  });

  r.patch('/org', async (c) => {
    requireOwner(c.get('user'));
    const db = c.get('db');
    const org = c.get('org');
    const b = await readJson(c);
    if (b.name !== undefined) await db.run('UPDATE orgs SET name = ? WHERE id = ?', str(b.name, 'name', { max: 120 }), org.id);
    if (b.settings !== undefined) {
      const merged = { ...orgSettings(org), ...validateSettings(b.settings) };
      await db.run('UPDATE orgs SET settings = ? WHERE id = ?', JSON.stringify(merged), org.id);
    }
    const updated = await db.get('SELECT * FROM orgs WHERE id = ?', org.id);
    return c.json({ id: updated.id, name: updated.name, settings: orgSettings(updated) });
  });

  // Permanently deletes the organization with all its members, time, activity and screenshots.
  // Owner only; requires the owner's password and the organization's exact name.
  r.delete('/org', async (c) => {
    const me = c.get('user');
    requireOwner(me);
    const db = c.get('db');
    const org = c.get('org');
    const b = await readJson(c);
    if (b.confirm_name !== org.name) throw new HttpError(400, 'Type the organization name exactly to confirm');
    // 403, not 401: a wrong password must not sign the owner out of the dashboard.
    if (typeof b.password !== 'string' || !(await verifyPassword(b.password, me.password_hash))) {
      throw new HttpError(403, 'Incorrect password');
    }
    const files = await db.all('SELECT file FROM screenshots WHERE org_id = ?', org.id);
    const ofOrgUsers = 'user_id IN (SELECT id FROM users WHERE org_id = ?)';
    await db.batch([
      [`DELETE FROM screenshots WHERE org_id = ? OR ${ofOrgUsers}`, [org.id, org.id]],
      [`DELETE FROM app_usage WHERE ${ofOrgUsers}`, [org.id]],
      [`DELETE FROM activity WHERE ${ofOrgUsers}`, [org.id]],
      ['DELETE FROM time_entries WHERE org_id = ?', [org.id]],
      ...['card_labels', 'card_members', 'card_checklist_items', 'card_checklists', 'card_comments'].map((t) => [
        `DELETE FROM ${t} WHERE card_id IN (SELECT id FROM cards WHERE org_id = ?)`, [org.id],
      ]),
      ...['card_activity', 'cards', 'board_labels', 'board_lists'].map((t) => [`DELETE FROM ${t} WHERE org_id = ?`, [org.id]]),
      ['DELETE FROM projects WHERE org_id = ?', [org.id]],
      ['DELETE FROM users WHERE org_id = ?', [org.id]],
      ['DELETE FROM orgs WHERE id = ?', [org.id]],
    ]);
    // Files go after the commit: a failed delete leaves orphaned images, never orphaned rows.
    const storage = c.get('storage');
    for (const { file } of files) {
      await storage.delete(file).catch((err) => console.error(`Could not delete screenshot ${file}:`, err));
    }
    return c.body(null, 204);
  });

  // ---------- Members ----------
  r.get('/members', async (c) => {
    const user = c.get('user');
    const rows = isManager(user)
      ? await c.get('db').all('SELECT * FROM users WHERE org_id = ? ORDER BY active DESC, name', user.org_id)
      : [user];
    return c.json(rows.map(publicUser));
  });

  r.post('/members', async (c) => {
    const me = c.get('user');
    requireManager(me);
    const db = c.get('db');
    const b = await readJson(c);
    const name = str(b.name, 'name', { max: 120 });
    const email = validateEmail(b.email);
    const password = validatePassword(b.password);
    const role = b.role ?? 'member';
    if (!['manager', 'member'].includes(role)) throw new HttpError(400, 'role must be manager or member');
    if (role === 'manager' && me.role !== 'owner') throw new HttpError(403, 'Only the owner can add managers');
    const rate = b.hourly_rate === undefined ? 0 : num(b.hourly_rate, 'hourly_rate', { max: 100000 });
    const limit = b.weekly_limit_hours === undefined ? null : num(b.weekly_limit_hours, 'weekly_limit_hours', { min: 1, max: 168, nullable: true });
    if (await db.get('SELECT 1 AS x FROM users WHERE email = ?', email)) {
      throw new HttpError(409, 'An account with this email already exists');
    }
    const id = uid();
    await db.run(
      `INSERT INTO users (id, org_id, name, email, password_hash, role, hourly_rate, weekly_limit_hours, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, me.org_id, name, email, await hashPassword(password), role, rate, limit, nowIso()
    );
    return c.json(publicUser(await db.get('SELECT * FROM users WHERE id = ?', id)), 201);
  });

  r.patch('/members/:id', async (c) => {
    const me = c.get('user');
    requireManager(me);
    const db = c.get('db');
    const target = await db.get('SELECT * FROM users WHERE id = ? AND org_id = ?', c.req.param('id'), me.org_id);
    if (!target) throw new HttpError(404, 'Member not found');
    if (target.role === 'owner' && me.id !== target.id) throw new HttpError(403, 'The owner can only be edited by themselves');
    if (target.role === 'manager' && me.role !== 'owner' && me.id !== target.id) {
      throw new HttpError(403, 'Only the owner can edit managers');
    }
    const b = await readJson(c);
    const sets = [];
    const params = [];
    if (b.name !== undefined) { sets.push('name = ?'); params.push(str(b.name, 'name', { max: 120 })); }
    if (b.hourly_rate !== undefined) { sets.push('hourly_rate = ?'); params.push(num(b.hourly_rate, 'hourly_rate', { max: 100000 })); }
    if (b.weekly_limit_hours !== undefined) {
      sets.push('weekly_limit_hours = ?');
      params.push(num(b.weekly_limit_hours, 'weekly_limit_hours', { min: 1, max: 168, nullable: true }));
    }
    if (b.role !== undefined) {
      requireOwner(me);
      if (target.role === 'owner') throw new HttpError(400, "The owner's role cannot be changed");
      if (!['manager', 'member'].includes(b.role)) throw new HttpError(400, 'role must be manager or member');
      sets.push('role = ?'); params.push(b.role);
    }
    if (b.active !== undefined) {
      if (typeof b.active !== 'boolean') throw new HttpError(400, 'active must be true or false');
      if (target.id === me.id || target.role === 'owner') throw new HttpError(400, 'You cannot deactivate this account');
      sets.push('active = ?'); params.push(b.active ? 1 : 0);
    }
    if (b.password !== undefined) { sets.push('password_hash = ?'); params.push(await hashPassword(validatePassword(b.password))); }
    if (sets.length) await db.run(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, ...params, target.id);
    return c.json(publicUser(await db.get('SELECT * FROM users WHERE id = ?', target.id)));
  });

  // ---------- Projects ----------
  r.get('/projects', async (c) => {
    const includeArchived = c.req.query('include_archived') === '1';
    const rows = await c.get('db').all(
      `SELECT * FROM projects WHERE org_id = ? ${includeArchived ? '' : 'AND archived = 0'} ORDER BY archived, name`,
      c.get('user').org_id
    );
    return c.json(rows.map(projectOut));
  });

  r.post('/projects', async (c) => {
    const me = c.get('user');
    requireManager(me);
    const db = c.get('db');
    const b = await readJson(c);
    const name = str(b.name, 'name', { max: 120 });
    const color = b.color ?? '#4f46e5';
    if (!COLOR_RE.test(color)) throw new HttpError(400, 'color must be a hex color like #4f46e5');
    if (await db.get('SELECT 1 AS x FROM projects WHERE org_id = ? AND LOWER(name) = LOWER(?) AND archived = 0', me.org_id, name)) {
      throw new HttpError(409, 'A project with this name already exists');
    }
    const id = uid();
    await db.run('INSERT INTO projects (id, org_id, name, client, color, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      id, me.org_id, name, str(b.client, 'client', { required: false, max: 120 }), color, nowIso());
    return c.json(projectOut(await db.get('SELECT * FROM projects WHERE id = ?', id)), 201);
  });

  r.patch('/projects/:id', async (c) => {
    const me = c.get('user');
    requireManager(me);
    const db = c.get('db');
    const p = await db.get('SELECT * FROM projects WHERE id = ? AND org_id = ?', c.req.param('id'), me.org_id);
    if (!p) throw new HttpError(404, 'Project not found');
    const b = await readJson(c);
    const sets = [];
    const params = [];
    if (b.name !== undefined) { sets.push('name = ?'); params.push(str(b.name, 'name', { max: 120 })); }
    if (b.client !== undefined) { sets.push('client = ?'); params.push(str(b.client, 'client', { required: false, max: 120 })); }
    if (b.color !== undefined) {
      if (!COLOR_RE.test(b.color)) throw new HttpError(400, 'color must be a hex color like #4f46e5');
      sets.push('color = ?'); params.push(b.color);
    }
    if (b.archived !== undefined) {
      if (typeof b.archived !== 'boolean') throw new HttpError(400, 'archived must be true or false');
      sets.push('archived = ?'); params.push(b.archived ? 1 : 0);
    }
    if (sets.length) await db.run(`UPDATE projects SET ${sets.join(', ')} WHERE id = ?`, ...params, p.id);
    return c.json(projectOut(await db.get('SELECT * FROM projects WHERE id = ?', p.id)));
  });

  return r;
}
