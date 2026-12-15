export class HttpError extends Error {
  /** `extra` is merged into the JSON error body (e.g. the entries a manual time clashes with). */
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export const uid = () => crypto.randomUUID();

export const BLUR_LEVELS = ['none', 'light', 'medium', 'strong'];
export const nowIso = () => new Date().toISOString();

export const DEFAULT_SETTINGS = Object.freeze({
  screenshotsEnabled: true,
  screenshotIntervalMin: 10,
  screenshotBlur: 'medium',
  blurScreenshots: true, // derived from screenshotBlur, kept for older desktop clients
  idleTimeoutMin: 5,
  trackApps: true,
  trackUrls: true,
  manualTimeApproval: false, // off = members' manual time is auto-approved
  weeklyLimitHours: 40,
  currency: 'USD',
});

const SETTINGS_RULES = {
  screenshotsEnabled: 'boolean',
  screenshotIntervalMin: [1, 60],
  blurScreenshots: 'boolean',
  screenshotBlur: { oneOf: BLUR_LEVELS },
  idleTimeoutMin: [1, 60],
  trackApps: 'boolean',
  trackUrls: 'boolean',
  manualTimeApproval: 'boolean',
  weeklyLimitHours: [1, 168],
  currency: 'string',
};

export function orgSettings(org) {
  let stored = {};
  try {
    stored = JSON.parse(org.settings || '{}');
  } catch {
    stored = {};
  }
  const merged = { ...DEFAULT_SETTINGS, ...stored };
  // Older orgs only stored the boolean.
  if (!stored.screenshotBlur && stored.blurScreenshots === false) merged.screenshotBlur = 'none';
  merged.blurScreenshots = merged.screenshotBlur !== 'none';
  return merged;
}

export function validateSettings(input) {
  if (!input || typeof input !== 'object') throw new HttpError(400, 'settings must be an object');
  const out = {};
  for (const [key, value] of Object.entries(input)) {
    const rule = SETTINGS_RULES[key];
    if (!rule) throw new HttpError(400, `Unknown setting: ${key}`);
    if (rule.oneOf) {
      if (!rule.oneOf.includes(value)) throw new HttpError(400, `${key} must be one of: ${rule.oneOf.join(', ')}`);
    } else if (rule === 'boolean') {
      if (typeof value !== 'boolean') throw new HttpError(400, `${key} must be true or false`);
    } else if (rule === 'string') {
      if (typeof value !== 'string' || !/^[A-Z]{3}$/.test(value)) throw new HttpError(400, `${key} must be a 3-letter currency code`);
    } else {
      const [min, max] = rule;
      if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
        throw new HttpError(400, `${key} must be a number between ${min} and ${max}`);
      }
    }
    out[key] = value;
  }
  // Keep the two blur settings consistent whichever one the client sent.
  if (out.screenshotBlur !== undefined) out.blurScreenshots = out.screenshotBlur !== 'none';
  else if (out.blurScreenshots !== undefined) out.screenshotBlur = out.blurScreenshots ? 'medium' : 'none';
  return out;
}

export function toIso(value, field) {
  if (value === undefined || value === null || value === '') throw new HttpError(400, `${field} is required`);
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw new HttpError(400, `${field} must be a valid date`);
  return d.toISOString();
}

export function rangeFromQuery(q) {
  const from = toIso(q.from, 'from');
  const to = toIso(q.to, 'to');
  if (to <= from) throw new HttpError(400, '"to" must be after "from"');
  if (Date.parse(to) - Date.parse(from) > 400 * 86400000) throw new HttpError(400, 'Range too large (max 400 days)');
  return { from, to };
}

export function tzFromQuery(q) {
  const tz = q.tz === undefined ? 0 : Number(q.tz);
  if (!Number.isInteger(tz) || Math.abs(tz) > 14 * 60) throw new HttpError(400, 'tz must be a timezone offset in minutes');
  return tz;
}

/**
 * The ON CONFLICT clause of an upsert, in the database's dialect.
 * keys: the unique key columns; cols: the columns to overwrite with the new row's values.
 */
export function upsertSql(db, keys, cols) {
  if (db.dialect === 'mysql') return `ON DUPLICATE KEY UPDATE ${cols.map((c) => `${c} = VALUES(${c})`).join(', ')}`;
  return `ON CONFLICT (${keys.join(', ')}) DO UPDATE SET ${cols.map((c) => `${c} = excluded.${c}`).join(', ')}`;
}

export const isManager = (u) => u.role === 'owner' || u.role === 'manager';

export function requireManager(user) {
  if (!isManager(user)) throw new HttpError(403, 'Only owners and managers can do this');
}

export function requireOwner(user) {
  if (user.role !== 'owner') throw new HttpError(403, 'Only the organization owner can do this');
}

export function publicUser(u) {
  const { password_hash, ...rest } = u;
  return { ...rest, active: !!u.active };
}

export function str(value, field, { required = true, max = 200 } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw new HttpError(400, `${field} is required`);
    return null;
  }
  if (typeof value !== 'string') throw new HttpError(400, `${field} must be text`);
  const v = value.trim();
  if (required && !v) throw new HttpError(400, `${field} is required`);
  if (v.length > max) throw new HttpError(400, `${field} is too long`);
  return v || null;
}

/**
 * Returns a SQL condition restricting rows to the users the caller may see.
 * Members only ever see themselves; managers/owners see their whole org.
 */
export async function userScope(c, userId, col = 'user_id') {
  const u = c.get('user');
  if (userId) {
    if (!isManager(u) && userId !== u.id) throw new HttpError(403, 'You can only view your own data');
    const target = await c.get('db').get('SELECT id FROM users WHERE id = ? AND org_id = ?', userId, u.org_id);
    if (!target) throw new HttpError(404, 'User not found');
    return { sql: `${col} = ?`, params: [userId] };
  }
  if (!isManager(u)) return { sql: `${col} = ?`, params: [u.id] };
  return { sql: `${col} IN (SELECT id FROM users WHERE org_id = ?)`, params: [u.org_id] };
}

export async function readJson(c) {
  const text = await c.req.text();
  if (!text) return {};
  try {
    const body = JSON.parse(text);
    return body && typeof body === 'object' ? body : {};
  } catch {
    throw new HttpError(400, 'Invalid JSON body');
  }
}

export function overlapSeconds(startIso, endIso, fromIso, toIso2) {
  const s = Math.max(Date.parse(startIso), Date.parse(fromIso));
  const e = Math.min(Date.parse(endIso), Date.parse(toIso2));
  return Math.max(0, Math.round((e - s) / 1000));
}

/** Splits [startMs, endMs) into local calendar days. tz follows Date#getTimezoneOffset. */
export function splitByDay(startMs, endMs, tz, add) {
  let cur = startMs;
  while (cur < endMs) {
    const local = cur - tz * 60000;
    const dayStartLocal = Math.floor(local / 86400000) * 86400000;
    const nextUtc = dayStartLocal + 86400000 + tz * 60000;
    const segEnd = Math.min(endMs, nextUtc);
    add(new Date(local).toISOString().slice(0, 10), (segEnd - cur) / 1000);
    cur = segEnd;
  }
}

export function localDays(fromIso, toIso2, tz) {
  const days = [];
  splitByDay(Date.parse(fromIso), Date.parse(toIso2), tz, (day) => {
    if (days[days.length - 1] !== day) days.push(day);
  });
  return days;
}
