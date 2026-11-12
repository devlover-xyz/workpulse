import { Hono } from 'hono';
import { sign, verify } from 'hono/jwt';
import { HttpError, uid, nowIso, str, publicUser, orgSettings, readJson } from '../util.js';
import { hashPassword, verifyPassword } from '../password.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TOKEN_TTL = 30 * 24 * 3600;

export function validateEmail(email) {
  const e = str(email, 'email', { max: 254 }).toLowerCase();
  if (!EMAIL_RE.test(e)) throw new HttpError(400, 'email is not valid');
  return e;
}

export function validatePassword(pw) {
  if (typeof pw !== 'string' || pw.length < 8) throw new HttpError(400, 'password must be at least 8 characters');
  if (pw.length > 200) throw new HttpError(400, 'password is too long');
  return pw;
}

async function sessionPayload(c, user) {
  const org = await c.get('db').get('SELECT * FROM orgs WHERE id = ?', user.org_id);
  const now = Math.floor(Date.now() / 1000);
  const token = await sign({ sub: user.id, org: user.org_id, iat: now, exp: now + TOKEN_TTL }, c.get('jwtSecret'), 'HS256');
  return { token, user: publicUser(user), org: { id: org.id, name: org.name, settings: orgSettings(org) } };
}

const IMAGE_PATH_RE = /^\/api\/screenshots\/[^/]+\/image$/;

export async function authMiddleware(c, next) {
  let token;
  const header = c.req.header('authorization');
  if (header?.startsWith('Bearer ')) token = header.slice(7);
  // <img> tags cannot send headers, so the screenshot image route also accepts ?token=
  else if (c.req.method === 'GET' && IMAGE_PATH_RE.test(c.req.path)) token = c.req.query('token');
  if (!token) throw new HttpError(401, 'Authentication required');
  let payload;
  try {
    payload = await verify(token, c.get('jwtSecret'), 'HS256');
  } catch {
    throw new HttpError(401, 'Session expired, please sign in again');
  }
  const db = c.get('db');
  const user = await db.get('SELECT * FROM users WHERE id = ?', payload.sub);
  // Shown to the user when the desktop app signs them out, so say why.
  if (!user) throw new HttpError(401, 'Your account no longer exists. The organization may have been deleted by its owner.');
  if (!user.active) throw new HttpError(401, 'Your account has been deactivated by your organization. Contact your manager.');
  c.set('user', user);
  c.set('org', await db.get('SELECT * FROM orgs WHERE id = ?', user.org_id));
  await next();
}

export function authRoutes() {
  const r = new Hono();

  r.post('/auth/register', async (c) => {
    const b = await readJson(c);
    const db = c.get('db');
    const orgName = str(b.orgName, 'orgName', { max: 120 });
    const name = str(b.name, 'name', { max: 120 });
    const email = validateEmail(b.email);
    const password = validatePassword(b.password);
    if (await db.get('SELECT 1 AS x FROM users WHERE email = ?', email)) {
      throw new HttpError(409, 'An account with this email already exists');
    }
    const now = nowIso();
    const orgId = uid();
    const userId = uid();
    await db.batch([
      ['INSERT INTO orgs (id, name, settings, created_at) VALUES (?, ?, ?, ?)', [orgId, orgName, '{}', now]],
      [`INSERT INTO users (id, org_id, name, email, password_hash, role, hourly_rate, created_at)
        VALUES (?, ?, ?, ?, ?, 'owner', 0, ?)`, [userId, orgId, name, email, await hashPassword(password), now]],
      ['INSERT INTO projects (id, org_id, name, color, created_at) VALUES (?, ?, ?, ?, ?)', [uid(), orgId, 'General', '#4f46e5', now]],
    ]);
    const user = await db.get('SELECT * FROM users WHERE id = ?', userId);
    return c.json(await sessionPayload(c, user), 201);
  });

  r.post('/auth/login', async (c) => {
    const b = await readJson(c);
    if (typeof b.email !== 'string' || typeof b.password !== 'string') {
      throw new HttpError(400, 'email and password are required');
    }
    const user = await c.get('db').get('SELECT * FROM users WHERE email = ?', b.email.trim().toLowerCase());
    if (!user || !(await verifyPassword(b.password, user.password_hash))) {
      throw new HttpError(401, 'Incorrect email or password');
    }
    if (!user.active) throw new HttpError(403, 'This account has been deactivated');
    return c.json(await sessionPayload(c, user));
  });

  return r;
}
