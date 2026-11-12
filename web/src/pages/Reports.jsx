import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, download, qs } from '../lib/api.js';
import { presets, range, tz, fmtDate, fmtDuration, fmtHours, fmtMoney } from '../lib/time.js';
import { Activity, Empty, ErrorBox, MemberSelect, PageHeader, RangePicker, Stat, useAsync, useProjects } from '../components/ui.jsx';

export default function Reports() {
  const [period, setPeriod] = useState(() => { const w = presets().week; return { from: w.from, to: w.to }; });
  const [userId, setUserId] = useState('');
  const [projectId, setProjectId] = useState('');
  const [projects] = useProjects(true);
  const [error, setError] = useState(null);
  const query = qs({ ...range(period.from, period.to), tz: tz(), user_id: userId, project_id: projectId });
  const { data, error: loadError } = useAsync(() => api(`/reports/summary${query}`), [query]);

  async function exportCsv() {
    setError(null);
    try { await download(`/reports/export.csv${query}`, `workpulse-${period.from}-to-${period.to}.csv`); } catch (err) { setError(err.message); }
  }

  const cur = data?.currency;
  return (
    <>
      <PageHeader title="Reports" subtitle="Hours, activity, idle time and earnings">
        <button className="btn" onClick={exportCsv}>Export CSV</button>
      </PageHeader>
      <div className="filters card">
        <RangePicker value={period} onChange={setPeriod} />
        <MemberSelect value={userId} onChange={setUserId} allowAll />
        <label className="inline-field">
          <span>Project</span>
          <select aria-label="Project" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            <option value="">All projects</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}{p.archived ? ' (archived)' : ''}</option>)}
          </select>
        </label>
      </div>
      <ErrorBox error={error || loadError} />
      {!data ? <div className="muted">Loading…</div> : (
        <>
          <div className="stats-grid">
            <Stat label="Total time" value={<span data-testid="report-total">{fmtDuration(data.totals.seconds)}</span>} />
            <Stat label="Tracked" value={fmtDuration(data.totals.tracked_seconds)} />
            <Stat label="Manual" value={fmtDuration(data.totals.manual_seconds)} />
            <Stat label="Avg. activity" value={<Activity pct={data.totals.activity_pct} />} />
            <Stat label="Idle" value={fmtDuration(data.totals.idle_seconds)} />
            <Stat label="Earnings" value={<span data-testid="report-earnings">{fmtMoney(data.totals.earnings, cur)}</span>} />
          </div>
          <div className="grid-2 wide-left">
            <section className="card">
              <h2>Hours per day</h2>
              <div style={{ height: 260 }}>
                <ResponsiveContainer>
                  <BarChart data={data.byDay.map((d) => ({ day: fmtDate(d.date), hours: +(d.seconds / 3600).toFixed(2) }))}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                    <XAxis dataKey="day" tick={{ fontSize: 11, fill: 'var(--muted)' }} />
                    <YAxis tick={{ fontSize: 11, fill: 'var(--muted)' }} unit="h" />
                    <Tooltip formatter={(v) => [`${v} h`, 'Worked']} />
                    <Bar isAnimationActive={false} dataKey="hours" fill="var(--brand)" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
            <section className="card">
              <h2>By project</h2>
              {data.byProject.length === 0 ? <Empty>No time in this period.</Empty> : (
                <>
                  <div style={{ height: 160 }}>
                    <ResponsiveContainer>
                      <PieChart>
                        <Pie isAnimationActive={false} data={data.byProject} dataKey="seconds" nameKey="name" innerRadius={45} outerRadius={70} paddingAngle={2}>
                          {data.byProject.map((p) => <Cell key={p.name} fill={p.color} />)}
                        </Pie>
                        <Tooltip formatter={(v, n) => [fmtDuration(v), n]} />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                  <table className="table compact" aria-label="Time by project">
                    <tbody>
                      {data.byProject.map((p) => (
                        <tr key={p.name}>
                          <td><span className="dot" style={{ background: p.color }} />{p.name}</td>
                          <td>{fmtDuration(p.seconds)}</td>
                          <td>{fmtMoney(p.earnings, cur)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}
            </section>
          </div>
          <section className="card">
            <h2>By member</h2>
            <table className="table" aria-label="Time by member">
              <thead>
                <tr><th>Member</th><th>Total</th><th>Hours</th><th>Tracked</th><th>Manual</th><th>Activity</th><th>Idle</th><th>Rate</th><th>Earnings</th></tr>
              </thead>
              <tbody>
                {data.byMember.map((m) => (
                  <tr key={m.user_id}>
                    <td><strong>{m.name}</strong></td>
                    <td>{fmtDuration(m.seconds)}</td>
                    <td>{fmtHours(m.seconds)}</td>
                    <td>{fmtDuration(m.tracked_seconds)}</td>
                    <td>{fmtDuration(m.manual_seconds)}</td>
                    <td><Activity pct={m.activity_pct} /></td>
                    <td>{fmtDuration(m.idle_seconds)}</td>
                    <td>{fmtMoney(m.hourly_rate, cur)}/h</td>
                    <td>{fmtMoney(m.earnings, cur)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      )}
    </>
  );
}
