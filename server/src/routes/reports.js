import { Hono } from 'hono';
import {
  HttpError, rangeFromQuery, tzFromQuery, userScope, isManager, overlapSeconds, splitByDay, localDays,
  orgSettings, toIso,
} from '../util.js';

const ONLINE_WINDOW_MS = 3 * 60 * 1000;

/**
 * Core report math. Only approved entries count as worked time; activity % comes from
 * the tracker's per-minute samples (manual time has no activity data).
 */
export async function computeSummary(db, { scope, from, to, tz = 0, projectId = null, orgId }) {
  const projectSql = projectId ? 'AND e.project_id = ?' : '';
  const entries = await db.all(
      `SELECT e.id, e.user_id, e.project_id, e.start_at, e.end_at, e.source, u.hourly_rate, p.name AS project_name, p.color AS project_color
       FROM time_entries e JOIN users u ON u.id = e.user_id LEFT JOIN projects p ON p.id = e.project_id
       WHERE ${scope.sql} AND e.status = 'approved' AND e.start_at < ? AND e.end_at > ? ${projectSql}`,
      ...scope.params, to, from, ...(projectId ? [projectId] : []));

  const activityRows = await db.all(
      `SELECT a.user_id, SUM(a.active_seconds) AS active, SUM(a.total_seconds) AS total
       FROM activity a JOIN time_entries e ON e.id = a.entry_id AND e.status = 'approved'
       WHERE ${scope.sql.replaceAll('e.user_id', 'a.user_id')} AND a.minute_at >= ? AND a.minute_at < ? ${projectId ? 'AND a.project_id = ?' : ''}
       GROUP BY a.user_id`,
      ...scope.params, from, to, ...(projectId ? [projectId] : []));
  const activityByUser = new Map(activityRows.map((a) => [a.user_id, a]));

  const members = await db.all(
    `SELECT u.id, u.name, u.role, u.hourly_rate, u.active FROM users u WHERE ${scope.sql.replaceAll('e.user_id', 'u.id')} ORDER BY u.name`,
    ...scope.params);

  const byMember = new Map(
    members.map((m) => [m.id, {
      user_id: m.id, name: m.name, role: m.role, active: !!m.active, hourly_rate: m.hourly_rate,
      seconds: 0, tracked_seconds: 0, manual_seconds: 0, idle_seconds: 0, activity_pct: null, earnings: 0,
    }])
  );
  const byProject = new Map();
  const days = new Map(localDays(from, to, tz).map((d) => [d, 0]));
  const daysManual = new Map();

  for (const e of entries) {
    const secs = overlapSeconds(e.start_at, e.end_at, from, to);
    if (!secs) continue;
    const m = byMember.get(e.user_id);
    if (m) {
      m.seconds += secs;
      if (e.source === 'manual') m.manual_seconds += secs; else m.tracked_seconds += secs;
      m.earnings += (secs / 3600) * (e.hourly_rate || 0);
    }
    const key = e.project_id || 'none';
    if (!byProject.has(key)) {
      byProject.set(key, { project_id: e.project_id, name: e.project_name || 'No project', color: e.project_color || '#94a3b8', seconds: 0, earnings: 0 });
    }
    const p = byProject.get(key);
    p.seconds += secs;
    p.earnings += (secs / 3600) * (e.hourly_rate || 0);
    const s = Math.max(Date.parse(e.start_at), Date.parse(from));
    const en = Math.min(Date.parse(e.end_at), Date.parse(to));
    splitByDay(s, en, tz, (day, sec) => {
      days.set(day, (days.get(day) || 0) + sec);
      if (e.source === 'manual') daysManual.set(day, (daysManual.get(day) || 0) + sec);
    });
  }

  let totalActive = 0;
  let totalSampled = 0;
  for (const m of byMember.values()) {
    const a = activityByUser.get(m.user_id);
    if (a && a.total) {
      m.activity_pct = Math.round((100 * a.active) / a.total);
      m.idle_seconds = a.total - a.active;
      totalActive += a.active;
      totalSampled += a.total;
    }
    m.earnings = Math.round(m.earnings * 100) / 100;
  }
  const memberList = [...byMember.values()].filter((m) => m.active || m.seconds > 0);
  const totals = memberList.reduce(
    (t, m) => ({
      seconds: t.seconds + m.seconds,
      tracked_seconds: t.tracked_seconds + m.tracked_seconds,
      manual_seconds: t.manual_seconds + m.manual_seconds,
      idle_seconds: t.idle_seconds + m.idle_seconds,
      earnings: Math.round((t.earnings + m.earnings) * 100) / 100,
    }),
    { seconds: 0, tracked_seconds: 0, manual_seconds: 0, idle_seconds: 0, earnings: 0 }
  );
  totals.activity_pct = totalSampled ? Math.round((100 * totalActive) / totalSampled) : null;

  return {
    from, to, tz,
    totals,
    byMember: memberList,
    byProject: [...byProject.values()].map((p) => ({ ...p, earnings: Math.round(p.earnings * 100) / 100 })).sort((a, b) => b.seconds - a.seconds),
    byDay: [...days.entries()].map(([date, seconds]) => ({ date, seconds: Math.round(seconds) })),
    /** byDay with tracked and manual time apart. */
    byDayDetail: [...days.entries()].map(([date, seconds]) => {
      const manual = Math.round(daysManual.get(date) || 0);
      return { date, seconds: Math.round(seconds), tracked_seconds: Math.round(seconds) - manual, manual_seconds: manual };
    }),
  };
}

function csvCell(v) {
  const s = v === null || v === undefined ? '' : String(v);
  // Neutralise spreadsheet formula injection and quote when needed.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function reportRoutes() {
  const r = new Hono();

  async function params(c) {
    const q = c.req.query();
    const { from, to } = rangeFromQuery(q);
    const tz = tzFromQuery(q);
    const scope = await userScope(c, q.user_id, 'e.user_id');
    let projectId = null;
    if (q.project_id) {
      const p = await c.get('db').get('SELECT id FROM projects WHERE id = ? AND org_id = ?', q.project_id, c.get('user').org_id);
      if (!p) throw new HttpError(404, 'Project not found');
      projectId = p.id;
    }
    return { from, to, tz, scope, projectId };
  }

  r.get('/reports/summary', async (c) => {
    return c.json({ currency: orgSettings(c.get('org')).currency, ...(await computeSummary(c.get('db'), await params(c))) });
  });

  r.get('/reports/apps', async (c) => {
    const q = c.req.query();
    const db = c.get('db');
    const { from, to } = rangeFromQuery(q);
    const scope = await userScope(c, q.user_id, 'user_id');
    const apps = await db.all(
      `SELECT app, SUM(seconds) AS seconds, COUNT(DISTINCT user_id) AS users FROM app_usage
       WHERE ${scope.sql} AND hour_at >= ? AND hour_at < ? GROUP BY app ORDER BY seconds DESC LIMIT 100`,
      ...scope.params, from, to
    );
    const websites = await db.all(
      `SELECT domain, SUM(seconds) AS seconds, COUNT(DISTINCT user_id) AS users FROM app_usage
       WHERE ${scope.sql} AND domain != '' AND hour_at >= ? AND hour_at < ? GROUP BY domain ORDER BY seconds DESC LIMIT 100`,
      ...scope.params, from, to
    );
    return c.json({ apps, websites });
  });

  r.get('/reports/export.csv', async (c) => {
    const { from, to, scope, projectId } = await params(c);
    const rows = await c.get('db').all(
      `SELECT e.*, u.name AS user_name, u.email, u.hourly_rate, p.name AS project_name,
         (SELECT SUM(active_seconds) FROM activity a WHERE a.entry_id = e.id) AS active,
         (SELECT SUM(total_seconds) FROM activity a WHERE a.entry_id = e.id) AS sampled
       FROM time_entries e JOIN users u ON u.id = e.user_id LEFT JOIN projects p ON p.id = e.project_id
       WHERE ${scope.sql} AND e.status = 'approved' AND e.start_at < ? AND e.end_at > ? ${projectId ? 'AND e.project_id = ?' : ''}
       ORDER BY u.name, e.start_at`,
      ...scope.params, to, from, ...(projectId ? [projectId] : [])
    );
    const header = ['Member', 'Email', 'Project', 'Start (UTC)', 'End (UTC)', 'Hours', 'Source', 'Activity %', 'Hourly rate', 'Earnings', 'Note'];
    const lines = [header.join(',')];
    for (const e of rows) {
      const hours = overlapSeconds(e.start_at, e.end_at, from, to) / 3600;
      lines.push([
        e.user_name, e.email, e.project_name || '', e.start_at, e.end_at, hours.toFixed(2), e.source,
        e.sampled ? Math.round((100 * e.active) / e.sampled) : '', e.hourly_rate, (hours * e.hourly_rate).toFixed(2), e.note || '',
      ].map(csvCell).join(','));
    }
    return c.body(lines.join('\n') + '\n', 200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="workpulse-report-${from.slice(0, 10)}-to-${to.slice(0, 10)}.csv"`,
    });
  });

  // Team overview: who is online, today's / this week's hours, weekly limit alerts.
  r.get('/dashboard', async (c) => {
    const q = c.req.query();
    const db = c.get('db');
    const me = c.get('user');
    const { from, to } = rangeFromQuery(q);
    const tz = tzFromQuery(q);
    const weekFrom = toIso(q.week_from, 'week_from');
    // Optional: the whole week (so the chart shows every day) and the month so far.
    const weekTo = q.week_to ? toIso(q.week_to, 'week_to') : to;
    const monthFrom = q.month_from ? toIso(q.month_from, 'month_from') : null;
    const scope = await userScope(c, null, 'e.user_id');
    const today = await computeSummary(db, { scope, from, to, tz });
    const week = await computeSummary(db, { scope, from: weekFrom, to: weekTo, tz });
    const monthTo = q.month_to ? toIso(q.month_to, 'month_to') : (weekTo > to ? weekTo : to);
    const month = monthFrom ? await computeSummary(db, { scope, from: monthFrom, to: monthTo, tz }) : null;
    const settings = orgSettings(c.get('org'));
    const weekByUser = new Map(week.byMember.map((m) => [m.user_id, m]));
    const users = await db.all(
      `SELECT u.*, e.project_id AS cur_project_id, e.start_at AS cur_start, p.name AS cur_project_name
       FROM users u LEFT JOIN time_entries e ON e.id = u.current_entry_id LEFT JOIN projects p ON p.id = e.project_id
       WHERE ${scope.sql.replaceAll('e.user_id', 'u.id')}`,
      ...scope.params
    );
    const userMap = new Map(users.map((u) => [u.id, u]));
    const nowMs = Date.now();
    const members = today.byMember.map((m) => {
      const u = userMap.get(m.user_id);
      const online = !!(u?.current_entry_id && u.last_seen_at && nowMs - Date.parse(u.last_seen_at) < ONLINE_WINDOW_MS);
      const limit = u?.weekly_limit_hours ?? settings.weeklyLimitHours;
      const weekSeconds = weekByUser.get(m.user_id)?.seconds || 0;
      const wk = weekByUser.get(m.user_id);
      return {
        ...m,
        today_seconds: m.seconds,
        today_tracked_seconds: m.tracked_seconds,
        today_manual_seconds: m.manual_seconds,
        week_seconds: weekSeconds,
        week_manual_seconds: wk?.manual_seconds || 0,
        week_earnings: wk?.earnings || 0,
        week_activity_pct: wk?.activity_pct ?? null,
        weekly_limit_hours: limit,
        over_limit: weekSeconds > limit * 3600,
        online,
        last_seen_at: u?.last_seen_at || null,
        current_project: online ? u.cur_project_name || 'No project' : null,
        current_since: online ? u.cur_start : null,
      };
    });
    const pending = isManager(me)
      ? await db.get(`SELECT COUNT(*) AS n FROM time_entries WHERE org_id = ? AND status = 'pending'`, me.org_id)
      : await db.get(`SELECT COUNT(*) AS n FROM time_entries WHERE user_id = ? AND status = 'pending'`, me.id);
    const shotScope = await userScope(c, null, 's.user_id');
    const screenshots = await db.all(
      `SELECT s.id, s.user_id, s.taken_at, s.app, s.activity_pct, s.blurred, u.name AS user_name
       FROM screenshots s JOIN users u ON u.id = s.user_id
       WHERE ${shotScope.sql} AND s.taken_at >= ? AND s.taken_at < ? ORDER BY s.taken_at DESC, s.id DESC LIMIT 8`,
      ...shotScope.params, from, to
    );
    // Today's apps and websites, what was worked on lately, and manual time waiting for a review.
    const appScope = await userScope(c, null, 'user_id');
    const topApps = await db.all(
      `SELECT app, SUM(seconds) AS seconds FROM app_usage WHERE ${appScope.sql} AND hour_at >= ? AND hour_at < ?
       GROUP BY app ORDER BY seconds DESC LIMIT 6`,
      ...appScope.params, from, to
    );
    const topSites = await db.all(
      `SELECT domain, SUM(seconds) AS seconds FROM app_usage WHERE ${appScope.sql} AND domain != '' AND hour_at >= ? AND hour_at < ?
       GROUP BY domain ORDER BY seconds DESC LIMIT 6`,
      ...appScope.params, from, to
    );
    const recent = await db.all(
      `SELECT e.id, e.user_id, e.start_at, e.end_at, e.source, e.status, e.note, u.name AS user_name,
         p.name AS project_name, p.color AS project_color, k.title AS card_title
       FROM time_entries e JOIN users u ON u.id = e.user_id LEFT JOIN projects p ON p.id = e.project_id LEFT JOIN cards k ON k.id = e.card_id
       WHERE ${scope.sql} AND e.status != 'rejected' AND e.start_at < ? ORDER BY e.end_at DESC, e.id DESC LIMIT 8`,
      ...scope.params, to
    );
    const pendingList = await db.all(
      `SELECT e.id, e.user_id, e.start_at, e.end_at, e.note, u.name AS user_name, p.name AS project_name
       FROM time_entries e JOIN users u ON u.id = e.user_id LEFT JOIN projects p ON p.id = e.project_id
       WHERE ${scope.sql} AND e.status = 'pending' ORDER BY e.start_at LIMIT 5`,
      ...scope.params
    );
    const me2 = users.find((u) => u.id === me.id);
    return c.json({
      currency: settings.currency,
      totals: today.totals,
      week_totals: week.totals,
      week_by_day: week.byDay,
      week_days: week.byDayDetail,
      // The selected period (from..to) by day and by project.
      days: today.byDayDetail,
      projects: today.byProject.slice(0, 10),
      week_projects: week.byProject.slice(0, 8),
      month_totals: month ? month.totals : null,
      weekly_limit_hours: me2?.weekly_limit_hours ?? settings.weeklyLimitHours,
      hourly_rate: me2?.hourly_rate ?? 0,
      top_apps: topApps,
      top_sites: topSites,
      recent_entries: recent.map((e) => ({ ...e, duration_seconds: Math.round((Date.parse(e.end_at) - Date.parse(e.start_at)) / 1000) })),
      pending_entries: pendingList,
      online_count: members.filter((m) => m.online).length,
      members,
      pending_count: pending.n,
      recent_screenshots: screenshots,
    });
  });

  return r;
}
