import { useMemo, useState } from 'react';
import { useSession } from '../App.jsx';
import { api, qs } from '../lib/api.js';
import { addDays, localDateStr, range, weekStart, fmtDate, fmtDuration, fmtTime } from '../lib/time.js';
import { Activity, Badge, Empty, ErrorBox, MemberSelect, Modal, PageHeader, useAsync, useMembers, useProjects } from '../components/ui.jsx';

const STATUS_TONE = { approved: 'green', pending: 'amber', rejected: 'red' };

export default function Timesheets() {
  const { user, isManager } = useSession();
  const [week, setWeek] = useState(weekStart());
  const [userId, setUserId] = useState(user.id);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState(null);
  const [projects] = useProjects();

  const entries = useAsync(() => api(`/entries${qs({ ...range(week, addDays(week, 6)), user_id: userId })}`), [week, userId]);
  const pending = useAsync(() => (isManager ? api('/entries/pending') : Promise.resolve([])), [isManager]);

  const days = useMemo(() => {
    const map = new Map(Array.from({ length: 7 }, (_, i) => [addDays(week, i), []]));
    for (const e of entries.data || []) {
      const d = localDateStr(new Date(e.start_at));
      if (map.has(d)) map.get(d).push(e);
    }
    for (const list of map.values()) list.sort((a, b) => a.start_at.localeCompare(b.start_at));
    return [...map.entries()];
  }, [entries.data, week]);

  const sum = (list) => list.filter((e) => e.status === 'approved').reduce((t, e) => t + e.duration_seconds, 0);
  const weekTotal = days.reduce((t, [, list]) => t + sum(list), 0);
  const reloadAll = () => { entries.reload(); pending.reload(); };

  async function act(fn) {
    setError(null);
    try { await fn(); reloadAll(); } catch (err) { setError(err.message); }
  }
  const review = (e, status) => act(() => api(`/entries/${e.id}`, { method: 'PATCH', body: { status } }));
  const remove = (e) => act(() => api(`/entries/${e.id}`, { method: 'DELETE' }));
  const canDelete = (e) => isManager || (e.source === 'manual' && e.status !== 'approved');

  return (
    <>
      <PageHeader title="Timesheets" subtitle="Weekly time entries, manual time and approvals">
        <MemberSelect value={userId} onChange={setUserId} />
        <div className="date-nav">
          <button className="btn" onClick={() => setWeek(addDays(week, -7))} aria-label="Previous week">‹</button>
          <span className="week-label">{fmtDate(week)} – {fmtDate(addDays(week, 6))}</span>
          <button className="btn" onClick={() => setWeek(addDays(week, 7))} aria-label="Next week">›</button>
        </div>
        <button className="btn primary" onClick={() => setAdding(true)}>+ Add manual time</button>
      </PageHeader>
      <ErrorBox error={error || entries.error} />

      {isManager && (pending.data?.length > 0) && (
        <section className="card highlight">
          <h2>Waiting for approval ({pending.data.length})</h2>
          <table className="table" aria-label="Pending approvals">
            <thead><tr><th>Member</th><th>Date</th><th>Time</th><th>Duration</th><th>Project</th><th>Reason</th><th /></tr></thead>
            <tbody>
              {pending.data.map((e) => (
                <tr key={e.id}>
                  <td>{e.user_name}</td>
                  <td>{fmtDate(localDateStr(new Date(e.start_at)))}</td>
                  <td>{fmtTime(e.start_at)} – {fmtTime(e.end_at)}</td>
                  <td>{fmtDuration(e.duration_seconds)}</td>
                  <td>{e.project_name || '—'}</td>
                  <td>{e.note}</td>
                  <td className="actions">
                    <button className="btn small success" onClick={() => review(e, 'approved')}>Approve</button>
                    <button className="btn small danger" onClick={() => review(e, 'rejected')}>Reject</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section className="card">
        <div className="card-head">
          <h2>Week total</h2>
          <strong className="big-number" data-testid="week-total">{fmtDuration(weekTotal)}</strong>
        </div>
        {days.map(([day, list]) => (
          <div className="ts-day" key={day}>
            <div className="ts-day-head">
              <strong>{fmtDate(day)}</strong>
              <span>{fmtDuration(sum(list))}</span>
            </div>
            {list.length === 0 ? <div className="muted small ts-empty">No time</div> : (
              <table className="table compact">
                <tbody>
                  {list.map((e) => (
                    <tr key={e.id}>
                      <td className="nowrap">{fmtTime(e.start_at)} – {fmtTime(e.end_at)}</td>
                      <td><span className="dot" style={{ background: e.project_color || '#94a3b8' }} />{e.project_name || 'No project'}</td>
                      <td className="muted">{e.note}</td>
                      <td>{fmtDuration(e.duration_seconds)}</td>
                      <td><Activity pct={e.activity_pct} /></td>
                      <td>
                        <Badge tone={e.source === 'manual' ? 'blue' : 'gray'}>{e.source}</Badge>{' '}
                        <Badge tone={STATUS_TONE[e.status]}>{e.status}</Badge>
                      </td>
                      <td className="actions">
                        {canDelete(e) && <button className="btn small ghost" onClick={() => remove(e)} aria-label="Delete entry">Delete</button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        ))}
        {entries.loading && !entries.data && <Empty>Loading…</Empty>}
      </section>

      {adding && (
        <ManualTimeModal
          projects={projects}
          defaultUser={userId}
          onClose={() => setAdding(false)}
          onSaved={() => { setAdding(false); reloadAll(); }}
        />
      )}
    </>
  );
}

function ManualTimeModal({ projects, defaultUser, onClose, onSaved }) {
  const { user, isManager, org } = useSession();
  const members = useMembers();
  const [form, setForm] = useState({
    user_id: defaultUser, date: localDateStr(), start: '09:00', end: '10:00', project_id: projects[0]?.id || '', note: '',
  });
  const [error, setError] = useState(null);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setError(null);
    try {
      await api('/entries', {
        method: 'POST',
        body: {
          user_id: form.user_id || user.id,
          project_id: form.project_id || null,
          start_at: new Date(`${form.date}T${form.start}`).toISOString(),
          end_at: new Date(`${form.date}T${form.end}`).toISOString(),
          note: form.note,
        },
      });
      onSaved();
    } catch (err) {
      setError(err.message);
    }
  }

  const needsApproval = org.settings.manualTimeApproval && !isManager;
  return (
    <Modal title="Add manual time" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <ErrorBox error={error} />
        {isManager && (
          <label>Member
            <select value={form.user_id} onChange={set('user_id')}>
              {members.filter((m) => m.active).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </label>
        )}
        <label>Date<input type="date" required value={form.date} max={localDateStr()} onChange={set('date')} /></label>
        <div className="form-row">
          <label>Start<input type="time" required value={form.start} onChange={set('start')} /></label>
          <label>End<input type="time" required value={form.end} onChange={set('end')} /></label>
        </div>
        <label>Project
          <select value={form.project_id} onChange={set('project_id')}>
            <option value="">No project</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label>Reason / note<textarea required rows={2} value={form.note} onChange={set('note')} placeholder="e.g. Client meeting offline" /></label>
        {needsApproval && <p className="muted small">Manual time is sent to your manager for approval before it counts.</p>}
        <div className="modal-foot">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary">Save time</button>
        </div>
      </form>
    </Modal>
  );
}
