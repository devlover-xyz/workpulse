import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useSession } from '../App.jsx';
import { api, qs, reviewWithOverwrite, screenshotUrl } from '../lib/api.js';
import { addDays, localDateStr, parseLocalDate, range, fmtDuration, fmtTime, activityClass } from '../lib/time.js';
import { Activity, Badge, Empty, ErrorBox, MemberSelect, Modal, PageHeader, Stat, useAsync, useProjects } from '../components/ui.jsx';
import ManualTimeModal from '../components/ManualTimeModal.jsx';
import { useApproveOverlap } from '../components/ApproveOverlap.jsx';

const SLOT = 10 * 60 * 1000;
const DAY = 24 * 3600 * 1000;

export default function Timeline() {
  const { user, isManager } = useSession();
  const [params, setParams] = useSearchParams();
  const userId = params.get('user') || user.id;
  const date = params.get('date') || localDateStr();
  const [shot, setShot] = useState(null);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState(() => new Set());
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(null);
  const [adding, setAdding] = useState(false);
  const [entryError, setEntryError] = useState(null);
  const [projects] = useProjects();
  const canEdit = isManager || userId === user.id;
  const update = (patch) => { stopSelecting(); setParams({ user: userId, date, ...patch }); };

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
    // Only approved time counts as worked (same as reports); pending manual time is shown apart.
    let total = 0, pending = 0, active = 0, sampled = 0;
    for (const e of data.entries) {
      const secs = Math.max(0, Math.min(Date.parse(e.end_at), dayStart + DAY) - Math.max(Date.parse(e.start_at), dayStart)) / 1000;
      if (e.status === 'pending') pending += secs; else total += secs;
    }
    for (const s of slots.values()) { active += s.active; sampled += s.total; }
    const maxApp = Math.max(1, ...data.apps.map((a) => a.seconds));
    // Day chart: one column per 10-minute slot, height and colour from that slot's activity.
    const columns = Array.from({ length: DAY / SLOT }, (_, i) => {
      const k = dayStart + i * SLOT;
      const s = slots.get(k);
      const pct = s && s.total ? Math.round((100 * s.active) / s.total) : null;
      const tracked = data.entries.some((e) => Date.parse(e.start_at) < k + SLOT && Date.parse(e.end_at) > k);
      return { k, pct, tracked: tracked || !!s };
    });
    return { slots, hours, columns, total, pending, pct: sampled ? Math.round((100 * active) / sampled) : null, idle: sampled - active, maxApp };
  }, [data, dayStart]);

  function stopSelecting() {
    setSelecting(false);
    setSelected(new Set());
    setDeleteError(null);
  }

  function toggleSlots(keys) {
    setSelected((prev) => {
      const next = new Set(prev);
      const allOn = keys.every((k) => next.has(k));
      for (const k of keys) allOn ? next.delete(k) : next.add(k);
      return next;
    });
  }

  // Adjacent selected slots are merged so each contiguous block is one request.
  function selectedRanges() {
    const keys = [...selected].sort((a, b) => a - b);
    const ranges = [];
    for (const k of keys) {
      const last = ranges[ranges.length - 1];
      if (last && last.to === k) last.to = k + SLOT;
      else ranges.push({ from: k, to: k + SLOT });
    }
    return ranges;
  }

  async function deleteSelected() {
    setDeleting(true);
    setDeleteError(null);
    try {
      for (const r of selectedRanges()) {
        await api('/timeline/delete-range', {
          method: 'POST',
          body: { user_id: userId, from: new Date(r.from).toISOString(), to: new Date(r.to).toISOString() },
        });
      }
      setConfirmDelete(false);
      stopSelecting();
    } catch (err) {
      setDeleteError(err.message);
      setConfirmDelete(false);
    } finally {
      setDeleting(false);
      reload();
    }
  }

  async function entryAction(fn) {
    setEntryError(null);
    try { await fn(); } catch (err) { setEntryError(err.message); }
    reload();
  }
  const [askOverlap, overlapModal] = useApproveOverlap();
  const reviewEntry = (e, status) => entryAction(() => reviewWithOverwrite(e, status, askOverlap));
  const removeEntry = (e) => entryAction(() => api(`/entries/${e.id}`, { method: 'DELETE' }));

  async function deleteShot(s) {
    await api(`/screenshots/${s.id}`, { method: 'DELETE' });
    setShot(null);
    reload();
  }

  return (
    <>
      {overlapModal}
      <PageHeader title="Timeline" subtitle="Time, activity, screenshots and apps for a single day">
        <MemberSelect value={userId} onChange={(v) => update({ user: v })} />
        <div className="date-nav">
          <button className="btn" onClick={() => update({ date: addDays(date, -1) })} aria-label="Previous day">‹</button>
          <input type="date" aria-label="Date" value={date} onChange={(e) => e.target.value && update({ date: e.target.value })} />
          <button className="btn" onClick={() => update({ date: addDays(date, 1) })} aria-label="Next day">›</button>
        </div>
        {canEdit && <button className="btn primary" onClick={() => setAdding(true)}>+ Add manual time</button>}
      </PageHeader>
      <ErrorBox error={error} />
      {!view ? <div className="muted">Loading…</div> : (
        <>
          <div className="stats-grid">
            <Stat
              label="Worked"
              value={<span data-testid="timeline-total">{fmtDuration(view.total)}</span>}
              hint={view.pending > 0 ? <span data-testid="timeline-pending">+ {fmtDuration(view.pending)} waiting for approval</span> : null}
            />
            <Stat label="Activity" value={<Activity pct={view.pct} />} />
            <Stat label="Idle (tracked, no input)" value={fmtDuration(view.idle)} />
            <Stat label="Screenshots" value={data.screenshots.length} />
          </div>

          <section className="card">
            <h2>Day overview</h2>
            <div className="daychart" role="img" aria-label="Activity per 10 minutes across the day">
              {view.columns.map((col) => (
                <div
                  key={col.k}
                  className={`daychart-col ${col.tracked ? (col.pct === null ? 'act-none' : activityClass(col.pct)) : 'off'}`}
                  style={{ height: col.tracked ? `${col.pct === null ? 100 : Math.max(8, col.pct)}%` : undefined }}
                  title={col.tracked ? `${fmtTime(new Date(col.k).toISOString())} · ${col.pct === null ? 'no activity data' : `${col.pct}% active`}` : undefined}
                />
              ))}
            </div>
            <div className="daybar thin" aria-label="Time entries across the day">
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
            <div className="daychart-legend muted small">
              <span><i className="act-high" /> High (60%+)</span>
              <span><i className="act-mid" /> Medium (30–59%)</span>
              <span><i className="act-low" /> Low (&lt;30%)</span>
              <span><i className="act-none" /> No activity data</span>
              <span className="daychart-legend-entries">Bottom strip: time entries by project</span>
            </div>
          </section>

          <section className="card">
            <div className="card-head">
              <h2>Activity &amp; screenshots <span className="muted small">(10-minute slots)</span></h2>
              {canEdit && view.hours.length > 0 && (
                selecting ? (
                  <div className="row-actions">
                    <span className="muted small">{selected.size ? `${selected.size} slot${selected.size > 1 ? 's' : ''} selected` : 'Click slots or an hour to select'}</span>
                    <button className="btn danger" disabled={!selected.size} onClick={() => setConfirmDelete(true)}>Delete selected</button>
                    <button className="btn" onClick={stopSelecting}>Cancel</button>
                  </div>
                ) : <button className="btn" onClick={() => setSelecting(true)}>Delete time…</button>
              )}
            </div>
            <ErrorBox error={deleteError} />
            {view.hours.length === 0 ? <Empty>No tracked activity on this day.</Empty> : (
              <div className="slots">
                {view.hours.map((h) => (
                  <div className="slot-row" key={h}>
                    {selecting ? (
                      <button className="slot-hour select" onClick={() => toggleSlots([0, 1, 2, 3, 4, 5].map((i) => dayStart + h * 3600000 + i * SLOT).filter((k) => view.slots.has(k)))} title="Select this hour">
                        {String(h).padStart(2, '0')}:00
                      </button>
                    ) : <div className="slot-hour">{String(h).padStart(2, '0')}:00</div>}
                    {[0, 1, 2, 3, 4, 5].map((i) => {
                      const k = dayStart + h * 3600000 + i * SLOT;
                      const s = view.slots.get(k);
                      const pct = s && s.total ? Math.round((100 * s.active) / s.total) : null;
                      return (
                        <div
                          className={`slot ${s ? '' : 'empty'} ${selecting && s ? 'selectable' : ''} ${selected.has(k) ? 'selected' : ''}`}
                          key={i}
                          onClickCapture={selecting && s ? (ev) => { ev.preventDefault(); ev.stopPropagation(); toggleSlots([k]); } : undefined}
                          aria-pressed={selecting && s ? selected.has(k) : undefined}
                        >
                          {selecting && s && <span className="slot-check" aria-hidden="true">{selected.has(k) ? '✓' : ''}</span>}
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
              <ErrorBox error={entryError} />
              {data.entries.length === 0 ? <Empty>No time entries.</Empty> : (
                <table className="table" aria-label="Time entries">
                  <thead><tr><th>Time</th><th>Project</th><th>Duration</th><th>Activity</th><th>Source</th><th /></tr></thead>
                  <tbody>
                    {data.entries.map((e) => (
                      <tr key={e.id}>
                        <td>{fmtTime(e.start_at)} – {fmtTime(e.end_at)}</td>
                        <td>
                          <span className="dot" style={{ background: e.project_color || '#94a3b8' }} />{e.project_name || 'No project'}
                          {e.card_title && <div className="muted small"><Link to={`/boards/${e.project_id}?card=${e.card_id}`}>▥ {e.card_title}</Link></div>}
                        </td>
                        <td>{fmtDuration(e.duration_seconds)}</td>
                        <td><Activity pct={e.activity_pct} /></td>
                        <td>
                          {e.source === 'manual' ? <Badge tone={e.status === 'pending' ? 'amber' : 'blue'}>manual{e.status === 'pending' ? ' · pending' : ''}</Badge> : <Badge>tracker</Badge>}
                          {e.note && <div className="muted small">{e.note}</div>}
                        </td>
                        <td className="nowrap">
                          {e.status === 'pending' && isManager && (
                            <div className="row-actions">
                              <button className="btn small success" onClick={() => reviewEntry(e, 'approved')}>Approve</button>
                              <button className="btn small danger" onClick={() => reviewEntry(e, 'rejected')}>Reject</button>
                            </div>
                          )}
                          {e.status === 'pending' && !isManager && e.user_id === user.id && (
                            <button className="btn small" onClick={() => removeEntry(e)}>Withdraw</button>
                          )}
                        </td>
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

      {adding && (
        <ManualTimeModal
          projects={projects}
          defaultUser={userId}
          defaultDate={date}
          onClose={() => setAdding(false)}
          onSaved={() => { setAdding(false); reload(); }}
        />
      )}

      {confirmDelete && (
        <Modal title="Delete tracked time?" onClose={() => !deleting && setConfirmDelete(false)}>
          <p>
            This permanently deletes <strong>{fmtDuration(selected.size * SLOT / 1000)}</strong> of time
            ({selectedRanges().map((r) => `${fmtTime(new Date(r.from).toISOString())}–${fmtTime(new Date(r.to).toISOString())}`).join(', ')}),
            including its activity and screenshots. Entries that only partly overlap are trimmed or split.
          </p>
          <div className="modal-foot">
            <span />
            <div className="row-actions">
              <button className="btn" disabled={deleting} onClick={() => setConfirmDelete(false)}>Cancel</button>
              <button className="btn danger" disabled={deleting} onClick={deleteSelected}>{deleting ? 'Deleting…' : 'Delete'}</button>
            </div>
          </div>
        </Modal>
      )}

      {shot && (
        <Modal title={`Screenshot · ${fmtTime(shot.taken_at)}`} onClose={() => setShot(null)} wide>
          <img className="shot-full" src={screenshotUrl(shot.id)} alt={`Screenshot taken at ${fmtTime(shot.taken_at)}`} />
          <div className="modal-foot">
            <span className="muted">
              {shot.app || 'Unknown app'} · activity <Activity pct={shot.activity_pct} /> {shot.blurred ? <Badge>blurred</Badge> : null}
            </span>
            {canEdit && <button className="btn danger" onClick={() => deleteShot(shot)}>Delete screenshot</button>}
          </div>
        </Modal>
      )}
    </>
  );
}
