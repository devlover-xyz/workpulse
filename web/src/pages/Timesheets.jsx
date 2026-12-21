import { useMemo, useState } from 'react';
import { useSession } from '../App.jsx';
import { api, qs, reviewWithOverwrite } from '../lib/api.js';
import { addDays, localDateStr, range, weekStart, fmtDate, fmtDuration, fmtTime } from '../lib/time.js';
import { Activity, Badge, Empty, ErrorBox, MemberSelect, PageHeader, useAsync, useProjects } from '../components/ui.jsx';
import ManualTimeModal from '../components/ManualTimeModal.jsx';
import ImportTimeModal from '../components/ImportTimeModal.jsx';
import { useApproveOverlap } from '../components/ApproveOverlap.jsx';

const STATUS_TONE = { approved: 'green', pending: 'amber', rejected: 'red' };

export default function Timesheets() {
  const { user, isManager } = useSession();
  const [week, setWeek] = useState(weekStart());
  const [userId, setUserId] = useState(user.id);
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [source, setSource] = useState('');
  const [status, setStatus] = useState('');
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState(null);
  const [projects] = useProjects();

  const entries = useAsync(
    () => api(`/entries${qs({ ...range(week, addDays(week, 6)), user_id: userId, source, status })}`),
    [week, userId, source, status],
  );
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

  // Totals count approved time, or the status the list is filtered to.
  const sum = (list) => list.filter((e) => e.status === (status || 'approved')).reduce((t, e) => t + e.duration_seconds, 0);
  const weekTotal = days.reduce((t, [, list]) => t + sum(list), 0);
  const reloadAll = () => { entries.reload(); pending.reload(); };

  async function act(fn) {
    setError(null);
    try { await fn(); reloadAll(); } catch (err) { setError(err.message); }
  }
  const [askOverlap, overlapModal] = useApproveOverlap();
  const review = (e, status) => act(() => reviewWithOverwrite(e, status, askOverlap));
  const remove = (e) => act(() => api(`/entries/${e.id}`, { method: 'DELETE' }));
  const canDelete = (e) => isManager || (e.source === 'manual' && e.status !== 'approved');

  return (
    <>
      {overlapModal}
      <PageHeader title="Timesheets" subtitle="Weekly time entries, manual time and approvals">
        <MemberSelect value={userId} onChange={setUserId} />
        <label className="inline-field">
          <span>Type</span>
          <select value={source} onChange={(e) => setSource(e.target.value)} aria-label="Type">
            <option value="">All</option>
            <option value="manual">Manual</option>
            <option value="tracker">Tracker</option>
          </select>
        </label>
        <label className="inline-field">
          <span>Status</span>
          <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
            <option value="">All</option>
            <option value="approved">Approved</option>
            <option value="pending">Pending</option>
            <option value="rejected">Rejected</option>
          </select>
        </label>
        <div className="date-nav">
          <button className="btn" onClick={() => setWeek(addDays(week, -7))} aria-label="Previous week">‹</button>
          <span className="week-label">{fmtDate(week)} – {fmtDate(addDays(week, 6))}</span>
          <button className="btn" onClick={() => setWeek(addDays(week, 7))} aria-label="Next week">›</button>
        </div>
        <button className="btn" onClick={() => setImporting(true)}>Import</button>
        <button className="btn primary" onClick={() => setAdding(true)}>+ Add manual time</button>
      </PageHeader>
      <ErrorBox error={error || entries.error} />
      {notice && <div className="alert success" role="status">{notice}</div>}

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
          <h2>Week total{source || status ? ` · ${[source && (source === 'manual' ? 'manual' : 'tracker'), status].filter(Boolean).join(', ')} only` : ''}</h2>
          <strong className="big-number" data-testid="week-total">{fmtDuration(weekTotal)}</strong>
        </div>
        {days.map(([day, list]) => (
          <div className="ts-day" key={day}>
            <div className="ts-day-head">
              <strong>{fmtDate(day)}</strong>
              <span>{fmtDuration(sum(list))}</span>
            </div>
            {list.length === 0 ? <div className="muted small ts-empty">{source || status ? 'Nothing matches the filter' : 'No time'}</div> : (
              <table className="table compact">
                <tbody>
                  {list.map((e) => (
                    <tr key={e.id}>
                      <td className="nowrap">{fmtTime(e.start_at)} – {fmtTime(e.end_at)}</td>
                      <td>
                        <span className="dot" style={{ background: e.project_color || '#94a3b8' }} />{e.project_name || 'No project'}
                        {e.card_title && <span className="muted small"> · ▥ {e.card_title}</span>}
                      </td>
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
      {importing && (
        <ImportTimeModal
          projects={projects}
          defaultUser={userId}
          onClose={() => setImporting(false)}
          onSaved={(res) => {
            setImporting(false);
            setNotice(`Imported ${fmtDuration(res.added_seconds)} as ${res.entries} entr${res.entries === 1 ? 'y' : 'ies'}`
              + `${res.replaced_seconds ? `, replacing ${fmtDuration(res.replaced_seconds)} of existing time` : ''}`
              + `${res.needs_approval ? ' (waiting for approval)' : ''}.`);
            reloadAll();
          }}
        />
      )}
    </>
  );
}
