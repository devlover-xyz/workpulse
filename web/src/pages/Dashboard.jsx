import { useEffect } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useSession } from '../App.jsx';
import { api, qs, screenshotUrl } from '../lib/api.js';
import {
  addDays, localDateStr, monthEnd, monthStart, parseLocalDate, range, weekStart, tz, fmtDuration, fmtMoney, fmtTime, fmtDate, timeAgo,
} from '../lib/time.js';
import { Activity, Badge, Empty, ErrorBox, PageHeader, Stat, useAsync } from '../components/ui.jsx';
import DateRangePicker, { presetFor } from '../components/DateRangePicker.jsx';

const pct = (part, whole) => (whole > 0 ? Math.min(100, Math.round((100 * part) / whole)) : 0);

/** A thin progress bar; turns amber near the limit and red over it. */
function Meter({ value, max, label }) {
  const p = max > 0 ? (100 * value) / max : 0;
  const tone = p > 100 ? 'red' : p >= 90 ? 'amber' : '';
  return (
    <div className={`meter ${tone}`} role="progressbar" aria-label={label} aria-valuenow={Math.round(p)} aria-valuemin={0} aria-valuemax={100}>
      <span style={{ width: `${Math.min(100, p)}%` }} />
    </div>
  );
}

function StatusLine({ m }) {
  return m.online ? (
    <span className="status online">Working on {m.current_project}<span className="muted small"> · since {fmtTime(m.current_since)}</span></span>
  ) : (
    <span className="status offline">Offline<span className="muted small"> · seen {timeAgo(m.last_seen_at)}</span></span>
  );
}


/** Days of the period grouped for the chart: by day up to a month, by week up to ~4 months, else by month. */
function buckets(days) {
  const unit = days.length <= 31 ? 'day' : days.length <= 124 ? 'week' : 'month';
  const map = new Map();
  for (const d of days) {
    const key = unit === 'day' ? d.date : unit === 'week' ? weekStart(d.date) : d.date.slice(0, 7);
    const b = map.get(key) || { key, tracked: 0, manual: 0 };
    b.tracked += d.tracked_seconds;
    b.manual += d.manual_seconds;
    map.set(key, b);
  }
  const label = (k) => (unit === 'day' ? fmtDate(k)
    : unit === 'week' ? `Wk ${parseLocalDate(k).toLocaleDateString([], { day: 'numeric', month: 'short' })}`
      : parseLocalDate(`${k}-01`).toLocaleDateString([], { month: 'short', year: '2-digit' }));
  return {
    unit,
    rows: [...map.values()].map((b) => ({ day: label(b.key), tracked: +(b.tracked / 3600).toFixed(2), manual: +(b.manual / 3600).toFixed(2) })),
  };
}

const DAY_MS = 86400000;
const spanDays = (from, to) => Math.round((parseLocalDate(to) - parseLocalDate(from)) / DAY_MS) + 1;

/** Moves a period back or forward by its own length (whole months and years by a month or a year). */
function shiftPeriod({ from, to }, dir) {
  const wholeMonth = from === monthStart(from) && to === monthEnd(from);
  const wholeYear = from.endsWith('-01-01') && to === `${from.slice(0, 4)}-12-31`;
  if (wholeYear) {
    const y = String(Number(from.slice(0, 4)) + dir);
    return { from: `${y}-01-01`, to: `${y}-12-31` };
  }
  if (wholeMonth) {
    const m = monthStart(dir < 0 ? addDays(from, -1) : addDays(to, 1));
    return { from: m, to: monthEnd(m) };
  }
  const n = spanDays(from, to) * dir;
  return { from: addDays(from, n), to: addDays(to, n) };
}

const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

export default function Dashboard() {
  const { user, isManager } = useSession();
  // The period shown: this week by default, or ?from=&to= (so a period can be bookmarked).
  const [params, setParams] = useSearchParams();
  const realToday = localDateStr();
  const thisWeekRange = { from: weekStart(realToday), to: addDays(weekStart(realToday), 6) };
  const period = isDate(params.get('from')) && isDate(params.get('to')) && params.get('from') <= params.get('to')
    ? { from: params.get('from'), to: params.get('to') }
    : thisWeekRange;
  const setPeriod = (p) => setParams(
    p.from === thisWeekRange.from && p.to === thisWeekRange.to ? {} : { from: p.from, to: p.to },
    { replace: true },
  );
  const preset = presetFor(period, realToday);
  const sameYear = period.from.slice(0, 4) === realToday.slice(0, 4) && period.to.slice(0, 4) === realToday.slice(0, 4);
  const short = (d) => (sameYear ? fmtDate(d) : parseLocalDate(d).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }));
  const periodName = preset ? preset.label : period.from === period.to ? short(period.from) : `${short(period.from)} – ${short(period.to)}`;
  const periodWord = preset ? preset.label.toLowerCase() : periodName;
  const isTodayOnly = period.from === realToday && period.to === realToday;
  const live = period.from <= realToday && period.to >= realToday;

  const { data, error, reload } = useAsync(() => {
    const week = weekStart(realToday);
    return api(`/dashboard${qs({
      ...range(period.from, period.to),
      week_from: range(week).from,
      week_to: range(addDays(week, 6)).to,
      tz: tz(),
    })}`);
  }, [period.from, period.to]);

  useEffect(() => {
    if (!live) return undefined;
    const t = setInterval(reload, 30000); // live-ish presence
    return () => clearInterval(t);
  }, [live, period.from, period.to]); // eslint-disable-line react-hooks/exhaustive-deps

  const header = (
    <PageHeader
      title={isManager ? 'Team dashboard' : `Hi, ${user.name.split(' ')[0]}`}
      subtitle={new Date().toLocaleDateString([], { dateStyle: 'full' })}
    >
      <div className="date-nav" role="group" aria-label="Dashboard period">
        <button className="btn" onClick={() => setPeriod(shiftPeriod(period, -1))} aria-label="Previous period">‹</button>
        <DateRangePicker value={period} onChange={setPeriod} />
        <button className="btn" onClick={() => setPeriod(shiftPeriod(period, 1))} disabled={period.to >= realToday} aria-label="Next period">›</button>
      </div>
      {data && (isManager ? (
        <span className="pill"><span className={`status ${data.online_count ? 'online' : ''}`}>{data.online_count} of {data.members.length} working now</span></span>
      ) : data.members.find((m) => m.user_id === user.id) && <span className="pill"><StatusLine m={data.members.find((m) => m.user_id === user.id)} /></span>)}
    </PageHeader>
  );

  if (error) return <>{header}<ErrorBox error={error} /></>;
  if (!data) return <>{header}<div className="muted">Loading…</div></>;

  const t = data.totals;
  const wk = data.week_totals;
  const days = data.days || [];
  const chart = buckets(days);
  const daysWorked = days.filter((d) => d.seconds > 0).length;
  const me = data.members.find((m) => m.user_id === user.id);
  const limit = isManager
    ? data.members.reduce((s, m) => s + (m.weekly_limit_hours || 0), 0)
    : data.weekly_limit_hours ?? me?.weekly_limit_hours ?? 40;
  const showMoney = isManager ? data.members.some((m) => m.hourly_rate > 0) : data.hourly_rate > 0;
  const projects = data.projects || [];
  const projectsTotal = projects.reduce((s, p) => s + p.seconds, 0);

  // Things that need someone's attention.
  const overLimit = data.members.filter((m) => m.over_limit);
  const pending = data.pending_entries || [];
  // Members who usually work but have nothing today (owners and managers who never track are left out).
  const noTimeToday = isManager && isTodayOnly
    ? data.members.filter((m) => m.active && !m.online && m.today_seconds === 0 && (m.role === 'member' || m.week_seconds > 0))
    : [];
  const attention = pending.length > 0 || overLimit.length > 0 || noTimeToday.length > 0;
  const shots = data.recent_screenshots.length > 0;

  return (
    <>
      {header}

      <div className="stats-grid">
        <Stat
          label={`Worked · ${periodName}`}
          value={<span data-testid="period-total">{fmtDuration(t.seconds)}</span>}
          hint={`${t.manual_seconds ? `${fmtDuration(t.tracked_seconds)} tracked · ${fmtDuration(t.manual_seconds)} manual` : t.seconds ? 'all tracked' : 'no time'}${isManager ? ' · whole team' : ''}`}
        />
        <Stat
          label="Daily average"
          value={fmtDuration(daysWorked ? t.seconds / daysWorked : 0)}
          hint={`${daysWorked} of ${spanDays(period.from, period.to)} day${spanDays(period.from, period.to) === 1 ? '' : 's'} with time`}
        />
        <Stat
          label="This week vs limit"
          value={<>{fmtDuration(wk.seconds)} <span className="muted stat-of">/ {limit}h</span></>}
          hint={<><Meter value={wk.seconds} max={limit * 3600} label="Week progress" />{pct(wk.seconds, limit * 3600)}% of the weekly limit</>}
        />
        <Stat
          label="Avg. activity"
          value={<Activity pct={t.activity_pct} />}
          hint={`${periodWord} · tracked time only`}
        />
        {showMoney && (
          <Stat label={`Earnings · ${periodName}`} value={fmtMoney(t.earnings, data.currency)} hint={`this week ${fmtMoney(wk.earnings, data.currency)}`} />
        )}
        <Stat
          label="Pending manual time"
          value={<Link to="/timesheets" data-testid="pending-count">{data.pending_count}</Link>}
          hint={data.pending_count ? (isManager ? 'waiting for your review' : 'waiting for approval') : 'nothing waiting'}
          tone={data.pending_count ? 'warn' : ''}
        />
      </div>

      <div className="grid-2 wide-left">
        <section className="card">
          <div className="card-head">
            <h2>Hours · {periodName}</h2>
            <span className="muted small">
              {short(period.from)} – {short(period.to)}{chart.unit !== 'day' && ` · per ${chart.unit}`}
            </span>
          </div>
          <div style={{ height: 240 }}>
            <ResponsiveContainer>
              <BarChart data={chart.rows}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                <XAxis dataKey="day" tick={{ fontSize: 12, fill: 'var(--muted)' }} interval="preserveStartEnd" minTickGap={8} />
                <YAxis tick={{ fontSize: 12, fill: 'var(--muted)' }} unit="h" allowDecimals={false} />
                <Tooltip
                  cursor={{ fill: 'var(--gray-soft)' }}
                  contentStyle={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 8 }}
                  formatter={(v, name) => [fmtDuration(v * 3600), name === 'tracked' ? 'Tracked' : 'Manual']}
                />
                <Legend formatter={(v) => (v === 'tracked' ? 'Tracked' : 'Manual')} wrapperStyle={{ fontSize: 12 }} />
                <Bar isAnimationActive={false} dataKey="tracked" stackId="h" fill="var(--brand)" />
                <Bar isAnimationActive={false} dataKey="manual" stackId="h" fill="var(--teal)" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="card">
          <h2>Projects · {periodName}</h2>
          {projects.length ? (
            <ul className="bars" aria-label="Projects in period">
              {projects.map((p) => (
                <li key={p.project_id || 'none'}>
                  <div className="bars-row">
                    <span><span className="dot" style={{ background: p.color }} />{p.name}</span>
                    <span className="nowrap">{fmtDuration(p.seconds)} <span className="muted small">{pct(p.seconds, projectsTotal)}%</span></span>
                  </div>
                  <div className="meter thin"><span style={{ width: `${pct(p.seconds, projectsTotal)}%`, background: p.color }} /></div>
                </li>
              ))}
            </ul>
          ) : <Empty>No time in this period.</Empty>}
        </section>
      </div>

      <div className="grid-2 wide-left">
        <section className="card">
          <div className="card-head">
            <h2>Latest time{live ? '' : ` up to ${short(period.to)}`}</h2>
            <Link className="small" to="/timesheets">View all →</Link>
          </div>
          {data.recent_entries?.length ? (
            <table className="table compact" aria-label="Latest time">
              <tbody>
                {data.recent_entries.map((e) => (
                  <tr key={e.id}>
                    <td className="nowrap muted small">{fmtDate(localDateStr(new Date(e.start_at)))}</td>
                    <td className="nowrap">{fmtTime(e.start_at)} – {fmtTime(e.end_at)}</td>
                    {isManager && <td className="nowrap">{e.user_name}</td>}
                    <td>
                      <span className="dot" style={{ background: e.project_color || '#94a3b8' }} />{e.project_name || 'No project'}
                      {e.card_title && <span className="muted small"> · ▥ {e.card_title}</span>}
                      {e.source === 'manual' && e.note && <div className="muted small">{e.note}</div>}
                    </td>
                    <td className="nowrap">{fmtDuration(e.duration_seconds)}</td>
                    <td className="nowrap">
                      <Badge tone={e.source === 'manual' ? 'blue' : 'gray'}>{e.source}</Badge>
                      {e.status === 'pending' && <> <Badge tone="amber">pending</Badge></>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <Empty>No time recorded yet. Start the desktop app or add manual time.</Empty>}
        </section>

        <section className="card">
          <div className="card-head">
            <h2>Apps &amp; websites · {periodName}</h2>
            <Link className="small" to="/apps">Details →</Link>
          </div>
          {data.top_apps?.length || data.top_sites?.length ? (
            <ul className="bars" aria-label="Top apps">
              {[...(data.top_apps || []).map((a) => ({ name: a.app, seconds: a.seconds, kind: 'app' })),
                ...(data.top_sites || []).slice(0, 3).map((s) => ({ name: s.domain, seconds: s.seconds, kind: 'site' }))]
                .map((a, i, all) => (
                  <li key={`${a.kind}-${a.name}`}>
                    <div className="bars-row">
                      <span>{a.name}{a.kind === 'site' && <span className="muted small"> · website</span>}</span>
                      <span className="nowrap">{fmtDuration(a.seconds)}</span>
                    </div>
                    <div className="meter thin"><span style={{ width: `${pct(a.seconds, Math.max(...all.map((x) => x.seconds)))}%` }} /></div>
                  </li>
                ))}
            </ul>
          ) : <Empty>No app usage recorded in this period.</Empty>}
        </section>
      </div>

      {(attention || shots) && (
        <div className={attention && shots ? 'grid-2' : ''}>
          {attention && (
            <section className="card">
              <h2>Needs attention</h2>
              <ul className="attention" aria-label="Needs attention">
                {pending.map((e) => (
                  <li key={e.id}>
                    <Badge tone="amber">pending</Badge>
                    <span>
                      {isManager && <b>{e.user_name} · </b>}
                      {fmtDate(localDateStr(new Date(e.start_at)))} {fmtTime(e.start_at)}–{fmtTime(e.end_at)}
                      {e.project_name && ` · ${e.project_name}`}
                      {e.note && <span className="muted"> — {e.note}</span>}
                    </span>
                    <Link className="small" to="/timesheets">{isManager ? 'Review →' : 'View →'}</Link>
                  </li>
                ))}
                {overLimit.map((m) => (
                  <li key={`limit-${m.user_id}`}>
                    <Badge tone="red">over limit</Badge>
                    <span>{isManager ? <b>{m.name}</b> : 'You'} worked {fmtDuration(m.week_seconds)} this week (limit {m.weekly_limit_hours}h)</span>
                    <Link className="small" to={`/timeline?user=${m.user_id}`}>Timeline →</Link>
                  </li>
                ))}
                {noTimeToday.map((m) => (
                  <li key={`idle-${m.user_id}`}>
                    <Badge>no time today</Badge>
                    <span><b>{m.name}</b> · last seen {timeAgo(m.last_seen_at)}</span>
                    <Link className="small" to={`/timeline?user=${m.user_id}`}>Timeline →</Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {shots && (
            <section className="card">
              <h2>Recent screenshots</h2>
              <div className="shot-grid small">
                {data.recent_screenshots.map((s) => (
                  <Link key={s.id} to={`/timeline?user=${s.user_id}`} className="shot">
                    <img src={screenshotUrl(s.id)} alt={`Screenshot of ${s.user_name} at ${fmtTime(s.taken_at)}`} loading="lazy" />
                    <span>{s.user_name.split(' ')[0]} · {fmtTime(s.taken_at)}</span>
                  </Link>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      <section className="card">
        <h2>{isManager ? 'Team members' : 'Your status'}</h2>
        <table className="table" aria-label="Team members">
          <thead>
            <tr>
              <th>Member</th><th>Status</th><th>{periodName}</th><th>This week</th><th>Activity</th>
              {showMoney && <th>Earned · {periodName}</th>}
              <th />
            </tr>
          </thead>
          <tbody>
            {data.members.map((m) => (
              <tr key={m.user_id}>
                <td><strong>{m.name}</strong> <span className="muted small">{m.role}</span></td>
                <td><StatusLine m={m} /></td>
                <td>
                  {fmtDuration(m.today_seconds)}
                  {m.today_manual_seconds > 0 && <div className="muted small">{fmtDuration(m.today_manual_seconds)} manual</div>}
                </td>
                <td className="week-cell">
                  {fmtDuration(m.week_seconds)} <span className="muted small">/ {m.weekly_limit_hours}h</span>
                  {m.over_limit && <> <Badge tone="red">Over limit</Badge></>}
                  <Meter value={m.week_seconds} max={m.weekly_limit_hours * 3600} label={`${m.name} week progress`} />
                </td>
                <td>
                  <Activity pct={m.activity_pct} />
                  {m.week_activity_pct !== null && m.week_activity_pct !== undefined && <span className="muted small"> · week {m.week_activity_pct}%</span>}
                </td>
                {showMoney && <td>{fmtMoney(m.earnings, data.currency)}</td>}
                <td><Link to={`/timeline?user=${m.user_id}`}>Timeline →</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
