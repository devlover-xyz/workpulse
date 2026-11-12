import { Link } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useSession } from '../App.jsx';
import { api, qs, screenshotUrl } from '../lib/api.js';
import { localDateStr, range, weekStart, tz, fmtDuration, fmtMoney, fmtTime, fmtDate, timeAgo } from '../lib/time.js';
import { Activity, Badge, Empty, ErrorBox, PageHeader, Stat, useAsync } from '../components/ui.jsx';
import { useEffect } from 'react';

export default function Dashboard() {
  const { user, isManager } = useSession();
  const today = localDateStr();
  const { data, error, reload } = useAsync(() => {
    const r = range(today);
    return api(`/dashboard${qs({ ...r, week_from: range(weekStart(today)).from, tz: tz() })}`);
  }, [today]);

  useEffect(() => {
    const t = setInterval(reload, 30000); // live-ish presence
    return () => clearInterval(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <ErrorBox error={error} />;
  if (!data) return <div className="muted">Loading…</div>;
  const chart = data.week_by_day.map((d) => ({ day: fmtDate(d.date), hours: +(d.seconds / 3600).toFixed(2) }));

  return (
    <>
      <PageHeader title={isManager ? 'Team dashboard' : `Hi, ${user.name.split(' ')[0]}`} subtitle={new Date().toLocaleDateString([], { dateStyle: 'full' })} />
      <div className="stats-grid">
        <Stat label="Worked today" value={fmtDuration(data.totals.seconds)} hint={isManager ? 'whole team' : null} />
        <Stat label="Avg. activity today" value={<Activity pct={data.totals.activity_pct} />} />
        {isManager && <Stat label="Online now" value={`${data.online_count} / ${data.members.length}`} />}
        <Stat label="This week" value={fmtDuration(data.week_totals.seconds)} />
        <Stat label="Earnings today" value={fmtMoney(data.totals.earnings, data.currency)} />
        <Stat
          label="Pending manual time"
          value={<Link to="/timesheets" data-testid="pending-count">{data.pending_count}</Link>}
          tone={data.pending_count ? 'warn' : ''}
        />
      </div>

      <div className="grid-2">
        <section className="card">
          <h2>Hours this week</h2>
          <div style={{ height: 240 }}>
            <ResponsiveContainer>
              <BarChart data={chart}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                <XAxis dataKey="day" tick={{ fontSize: 12, fill: 'var(--muted)' }} />
                <YAxis tick={{ fontSize: 12, fill: 'var(--muted)' }} unit="h" />
                <Tooltip formatter={(v) => [`${v} h`, 'Worked']} />
                <Bar isAnimationActive={false} dataKey="hours" fill="var(--brand)" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="card">
          <h2>Recent screenshots</h2>
          {data.recent_screenshots.length ? (
            <div className="shot-grid small">
              {data.recent_screenshots.map((s) => (
                <Link key={s.id} to={`/timeline?user=${s.user_id}`} className="shot">
                  <img src={screenshotUrl(s.id)} alt={`Screenshot of ${s.user_name} at ${fmtTime(s.taken_at)}`} loading="lazy" />
                  <span>{s.user_name.split(' ')[0]} · {fmtTime(s.taken_at)}</span>
                </Link>
              ))}
            </div>
          ) : <Empty>No screenshots today yet.</Empty>}
        </section>
      </div>

      <section className="card">
        <h2>{isManager ? 'Team members' : 'Your status'}</h2>
        <table className="table" aria-label="Team members">
          <thead>
            <tr><th>Member</th><th>Status</th><th>Today</th><th>This week</th><th>Activity</th><th /></tr>
          </thead>
          <tbody>
            {data.members.map((m) => (
              <tr key={m.user_id}>
                <td><strong>{m.name}</strong> <span className="muted small">{m.role}</span></td>
                <td>
                  {m.online ? (
                    <span className="status online">Working on {m.current_project}<span className="muted small"> · since {fmtTime(m.current_since)}</span></span>
                  ) : (
                    <span className="status offline">Offline<span className="muted small"> · seen {timeAgo(m.last_seen_at)}</span></span>
                  )}
                </td>
                <td>{fmtDuration(m.today_seconds)}</td>
                <td>
                  {fmtDuration(m.week_seconds)} <span className="muted small">/ {m.weekly_limit_hours}h</span>
                  {m.over_limit && <> <Badge tone="red">Over limit</Badge></>}
                </td>
                <td><Activity pct={m.activity_pct} /></td>
                <td><Link to={`/timeline?user=${m.user_id}`}>Timeline →</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
