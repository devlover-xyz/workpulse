import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useSession } from '../App.jsx';
import { api, qs, screenshotUrl } from '../lib/api.js';
import {
  addDays, localDateStr, monthStart, range, weekStart, tz, fmtDuration, fmtMoney, fmtTime, fmtDate, timeAgo,
} from '../lib/time.js';
import { Activity, Badge, Empty, ErrorBox, PageHeader, Stat, useAsync } from '../components/ui.jsx';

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

export default function Dashboard() {
  const { user, isManager } = useSession();
  const today = localDateStr();
  const week = weekStart(today);
  const { data, error, reload } = useAsync(() => {
    const r = range(today);
    return api(`/dashboard${qs({
      ...r,
      week_from: range(week).from,
      week_to: range(addDays(week, 6)).to,
      month_from: range(monthStart(today)).from,
      tz: tz(),
    })}`);
  }, [today]);

  useEffect(() => {
    const t = setInterval(reload, 30000); // live-ish presence
    return () => clearInterval(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <ErrorBox error={error} />;
  if (!data) return <div className="muted">Loading…</div>;

  const t = data.totals;
  const wk = data.week_totals;
  const month = data.month_totals || wk;
  const days = data.week_days || data.week_by_day.map((d) => ({ ...d, tracked_seconds: d.seconds, manual_seconds: 0 }));
  const chart = days.map((d) => ({
    day: fmtDate(d.date),
    tracked: +(d.tracked_seconds / 3600).toFixed(2),
    manual: +(d.manual_seconds / 3600).toFixed(2),
    isToday: d.date === today,
  }));
  const daysWorked = days.filter((d) => d.seconds > 0 && d.date <= today).length;
  const me = data.members.find((m) => m.user_id === user.id);
  const limit = isManager
    ? data.members.reduce((s, m) => s + (m.weekly_limit_hours || 0), 0)
    : data.weekly_limit_hours ?? me?.weekly_limit_hours ?? 40;
  const showMoney = isManager ? data.members.some((m) => m.hourly_rate > 0) : data.hourly_rate > 0;
  const projectsTotal = (data.week_projects || []).reduce((s, p) => s + p.seconds, 0);

  // Things that need someone's attention.
  const overLimit = data.members.filter((m) => m.over_limit);
  const pending = data.pending_entries || [];
  // Members who usually work but have nothing today (owners and managers who never track are left out).
  const noTimeToday = isManager
    ? data.members.filter((m) => m.active && !m.online && m.today_seconds === 0 && (m.role === 'member' || m.week_seconds > 0))
    : [];
  const attention = pending.length > 0 || overLimit.length > 0 || noTimeToday.length > 0;
  const shots = data.recent_screenshots.length > 0;

  return (
    <>
      <PageHeader
        title={isManager ? 'Team dashboard' : `Hi, ${user.name.split(' ')[0]}`}
        subtitle={new Date().toLocaleDateString([], { dateStyle: 'full' })}
      >
        {isManager ? (
          <span className="pill"><span className={`status ${data.online_count ? 'online' : ''}`}>{data.online_count} of {data.members.length} working now</span></span>
        ) : me && <span className="pill"><StatusLine m={me} /></span>}
      </PageHeader>

      <div className="stats-grid">
        <Stat
          label="Worked today"
          value={fmtDuration(t.seconds)}
          hint={`${t.manual_seconds ? `${fmtDuration(t.tracked_seconds)} tracked · ${fmtDuration(t.manual_seconds)} manual` : 'all tracked'}${isManager ? ' · whole team' : ''}`}
        />
        <Stat
          label="This week"
          value={<>{fmtDuration(wk.seconds)} <span className="muted stat-of">/ {limit}h</span></>}
          hint={<><Meter value={wk.seconds} max={limit * 3600} label="Week progress" />{pct(wk.seconds, limit * 3600)}% of the weekly limit · {daysWorked} day{daysWorked === 1 ? '' : 's'} worked</>}
        />
        <Stat
          label="This month"
          value={fmtDuration(month.seconds)}
          hint={`${fmtDuration(month.manual_seconds)} of it manual`}
        />
        <Stat
          label="Avg. activity"
          value={<Activity pct={t.activity_pct} />}
          hint={<>today · this week <Activity pct={wk.activity_pct} /></>}
        />
        {showMoney && (
          <Stat label="Earnings this week" value={fmtMoney(wk.earnings, data.currency)} hint={`today ${fmtMoney(t.earnings, data.currency)} · month ${fmtMoney(month.earnings, data.currency)}`} />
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
            <h2>Hours this week</h2>
            <span className="muted small">
              {fmtDate(week)} – {fmtDate(addDays(week, 6))} · avg {fmtDuration(daysWorked ? wk.seconds / daysWorked : 0)} per day worked
            </span>
          </div>
          <div style={{ height: 240 }}>
            <ResponsiveContainer>
              <BarChart data={chart}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                <XAxis dataKey="day" tick={{ fontSize: 12, fill: 'var(--muted)' }} />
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
          <h2>Projects this week</h2>
          {data.week_projects?.length ? (
            <ul className="bars" aria-label="Projects this week">
              {data.week_projects.map((p) => (
                <li key={p.project_id || 'none'}>
                  <div className="bars-row">
                    <span><span className="dot" style={{ background: p.color }} />{p.name}</span>
                    <span className="nowrap">{fmtDuration(p.seconds)} <span className="muted small">{pct(p.seconds, projectsTotal)}%</span></span>
                  </div>
                  <div className="meter thin"><span style={{ width: `${pct(p.seconds, projectsTotal)}%`, background: p.color }} /></div>
                </li>
              ))}
            </ul>
          ) : <Empty>No time this week yet.</Empty>}
        </section>
      </div>

      <div className="grid-2 wide-left">
        <section className="card">
          <div className="card-head">
            <h2>Latest time</h2>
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
            <h2>Apps &amp; websites today</h2>
            <Link className="small" to="/apps">Details →</Link>
          </div>
          {data.top_apps?.length || data.top_sites?.length ? (
            <ul className="bars" aria-label="Top apps today">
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
          ) : <Empty>No app usage recorded today.</Empty>}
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
              <th>Member</th><th>Status</th><th>Today</th><th>This week</th><th>Activity</th>
              {showMoney && <th>Earned this week</th>}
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
                {showMoney && <td>{fmtMoney(m.week_earnings, data.currency)}</td>}
                <td><Link to={`/timeline?user=${m.user_id}`}>Timeline →</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
