import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useSession } from '../App.jsx';
import { api, qs, screenshotUrl } from '../lib/api.js';
import { addDays, localDateStr, parseLocalDate, range, fmtDuration, fmtTime, activityClass } from '../lib/time.js';
import { Activity, Badge, Empty, ErrorBox, MemberSelect, Modal, PageHeader, Stat, useAsync } from '../components/ui.jsx';

const SLOT = 10 * 60 * 1000;
const DAY = 24 * 3600 * 1000;

export default function Timeline() {
  const { user, isManager } = useSession();
  const [params, setParams] = useSearchParams();
  const userId = params.get('user') || user.id;
  const date = params.get('date') || localDateStr();
  const [shot, setShot] = useState(null);
  const update = (patch) => setParams({ user: userId, date, ...patch });

  const { data, error, reload } = useAsync(() => api(`/timeline${qs({ ...range(date), user_id: userId })}`), [userId, date]);

  const dayStart = parseLocalDate(date).getTime();
  const view = useMemo(() => {
    if (!data) return null;
    const slots = new Map();
    for (const a of data.activity) {
      const k = Math.floor(Date.parse(a.minute_at) / SLOT) * SLOT;
      const s = slots.get(k) || { active: 0, total: 0, shots: [] };
      s.active += a.active_seconds;
      s.total += a.total_seconds;
      slots.set(k, s);
    }
    for (const sc of data.screenshots) {
      const k = Math.floor(Date.parse(sc.taken_at) / SLOT) * SLOT;
      const s = slots.get(k) || { active: 0, total: 0, shots: [] };
      s.shots.push(sc);
      slots.set(k, s);
    }
    const hours = [...new Set([...slots.keys()].map((k) => Math.floor((k - dayStart) / 3600000)))].filter((h) => h >= 0 && h < 24).sort((a, b) => a - b);
    let total = 0, active = 0, sampled = 0;
    for (const e of data.entries) {
      total += Math.max(0, Math.min(Date.parse(e.end_at), dayStart + DAY) - Math.max(Date.parse(e.start_at), dayStart)) / 1000;
    }
    for (const s of slots.values()) { active += s.active; sampled += s.total; }
    const maxApp = Math.max(1, ...data.apps.map((a) => a.seconds));
    return { slots, hours, total, pct: sampled ? Math.round((100 * active) / sampled) : null, idle: sampled - active, maxApp };
  }, [data, dayStart]);

  async function deleteShot(s) {
    await api(`/screenshots/${s.id}`, { method: 'DELETE' });
    setShot(null);
    reload();
  }

  return (
    <>
      <PageHeader title="Timeline" subtitle="Time, activity, screenshots and apps for a single day">
        <MemberSelect value={userId} onChange={(v) => update({ user: v })} />
        <div className="date-nav">
          <button className="btn" onClick={() => update({ date: addDays(date, -1) })} aria-label="Previous day">‹</button>
          <input type="date" aria-label="Date" value={date} onChange={(e) => e.target.value && update({ date: e.target.value })} />
          <button className="btn" onClick={() => update({ date: addDays(date, 1) })} aria-label="Next day">›</button>
        </div>
      </PageHeader>
      <ErrorBox error={error} />
      {!view ? <div className="muted">Loading…</div> : (
        <>
          <div className="stats-grid">
            <Stat label="Worked" value={<span data-testid="timeline-total">{fmtDuration(view.total)}</span>} />
            <Stat label="Activity" value={<Activity pct={view.pct} />} />
            <Stat label="Idle (tracked, no input)" value={fmtDuration(view.idle)} />
            <Stat label="Screenshots" value={data.screenshots.length} />
          </div>

          <section className="card">
            <h2>Day overview</h2>
            <div className="daybar" aria-label="Time entries across the day">
              {data.entries.map((e) => {
                const s = Math.max(Date.parse(e.start_at), dayStart);
                const en = Math.min(Date.parse(e.end_at), dayStart + DAY);
                return (
                  <div
                    key={e.id}
                    className={`daybar-entry ${e.status}`}
                    style={{ left: `${((s - dayStart) / DAY) * 100}%`, width: `${Math.max(0.3, ((en - s) / DAY) * 100)}%`, background: e.project_color || '#94a3b8' }}
                    title={`${e.project_name || 'No project'} · ${fmtTime(e.start_at)}–${fmtTime(e.end_at)}`}
                  />
                );
              })}
            </div>
            <div className="daybar-scale">{[0, 3, 6, 9, 12, 15, 18, 21, 24].map((h) => <span key={h}>{h}:00</span>)}</div>
          </section>

          <section className="card">
            <h2>Activity &amp; screenshots <span className="muted small">(10-minute slots)</span></h2>
            {view.hours.length === 0 ? <Empty>No tracked activity on this day.</Empty> : (
              <div className="slots">
                {view.hours.map((h) => (
                  <div className="slot-row" key={h}>
                    <div className="slot-hour">{String(h).padStart(2, '0')}:00</div>
                    {[0, 1, 2, 3, 4, 5].map((i) => {
                      const k = dayStart + h * 3600000 + i * SLOT;
                      const s = view.slots.get(k);
                      const pct = s && s.total ? Math.round((100 * s.active) / s.total) : null;
                      return (
                        <div className={`slot ${s ? '' : 'empty'}`} key={i}>
                          {s?.shots[0] ? (
                            <button className="slot-shot" onClick={() => setShot(s.shots[0])} aria-label={`Open screenshot ${fmtTime(s.shots[0].taken_at)}`}>
                              <img src={screenshotUrl(s.shots[0].id)} alt="" loading="lazy" />
                            </button>
                          ) : <div className="slot-noshot">{s ? 'no screenshot' : ''}</div>}
                          {s && (
                            <div className="slot-meta">
                              <span>{fmtTime(new Date(k).toISOString())}</span>
                              {pct !== null && <span className={`slot-pct ${activityClass(pct)}`}>{pct}%</span>}
                            </div>
                          )}
                          {pct !== null && <div className="slot-bar"><div className={activityClass(pct)} style={{ width: `${pct}%` }} /></div>}
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            )}
          </section>

          <div className="grid-2">
            <section className="card">
              <h2>Time entries</h2>
              {data.entries.length === 0 ? <Empty>No time entries.</Empty> : (
                <table className="table" aria-label="Time entries">
                  <thead><tr><th>Time</th><th>Project</th><th>Duration</th><th>Activity</th><th>Source</th></tr></thead>
                  <tbody>
                    {data.entries.map((e) => (
                      <tr key={e.id}>
                        <td>{fmtTime(e.start_at)} – {fmtTime(e.end_at)}</td>
                        <td><span className="dot" style={{ background: e.project_color || '#94a3b8' }} />{e.project_name || 'No project'}</td>
                        <td>{fmtDuration(e.duration_seconds)}</td>
                        <td><Activity pct={e.activity_pct} /></td>
                        <td>{e.source === 'manual' ? <Badge tone={e.status === 'pending' ? 'amber' : 'blue'}>manual{e.status === 'pending' ? ' · pending' : ''}</Badge> : <Badge>tracker</Badge>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
            <section className="card">
              <h2>Apps &amp; websites</h2>
              {data.apps.length === 0 ? <Empty>No app usage recorded.</Empty> : (
                <ul className="bars" aria-label="Apps used">
                  {data.apps.map((a) => (
                    <li key={a.app + a.domain}>
                      <div className="bar-label"><span>{a.app}{a.domain && <span className="muted"> · {a.domain}</span>}</span><span>{fmtDuration(a.seconds)}</span></div>
                      <div className="bar"><div style={{ width: `${(a.seconds / view.maxApp) * 100}%` }} /></div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </>
      )}

      {shot && (
        <Modal title={`Screenshot · ${fmtTime(shot.taken_at)}`} onClose={() => setShot(null)} wide>
          <img className="shot-full" src={screenshotUrl(shot.id)} alt={`Screenshot taken at ${fmtTime(shot.taken_at)}`} />
          <div className="modal-foot">
            <span className="muted">
              {shot.app || 'Unknown app'} · activity <Activity pct={shot.activity_pct} /> {shot.blurred ? <Badge>blurred</Badge> : null}
            </span>
            {(isManager || userId === user.id) && <button className="btn danger" onClick={() => deleteShot(shot)}>Delete screenshot</button>}
          </div>
        </Modal>
      )}
    </>
  );
}
