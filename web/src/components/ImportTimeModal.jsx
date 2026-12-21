import { useEffect, useMemo, useState } from 'react';
import { useSession } from '../App.jsx';
import { api } from '../lib/api.js';
import { readTimeFile } from '../lib/importFile.js';
import { addDays, fmtDate, fmtDuration, fmtTime, parseLocalDate } from '../lib/time.js';
import { ErrorBox, Modal, useMembers } from './ui.jsx';

const key = (s) => s.trim().toLowerCase();

/**
 * Imports time from another tracker's export (.xlsx / .csv, e.g. a Clockify report) as manual
 * time. Where it meets time already recorded the user picks: replace that time, or add the
 * imported time in the free time of the same day. A preview from the server shows exactly where
 * every row lands before anything is saved.
 */
export default function ImportTimeModal({ projects, defaultUser, onClose, onSaved }) {
  const { user, isManager, org } = useSession();
  const members = useMembers();
  const [file, setFile] = useState(null);
  const [rows, setRows] = useState(null);
  const [readError, setReadError] = useState(null);
  const [userMap, setUserMap] = useState({});
  const [projectMap, setProjectMap] = useState({});
  const [mode, setMode] = useState('replace');
  const [startTime, setStartTime] = useState('09:00');
  const [skipped, setSkipped] = useState(() => new Set());
  const [preview, setPreview] = useState(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  async function pick(e) {
    const f = e.target.files?.[0];
    setReadError(null);
    setRows(null);
    setPreview(null);
    setSkipped(new Set());
    setFile(f || null);
    if (!f) return;
    try {
      setRows(await readTimeFile(f));
    } catch (err) {
      setReadError(err.message || 'Could not read this file');
    }
  }

  const userNames = useMemo(() => [...new Set((rows || []).map((r) => r.user))], [rows]);
  const projectNames = useMemo(() => [...new Set((rows || []).map((r) => r.project).filter(Boolean))], [rows]);

  // Match names in the file to members and projects; unknown users go to the selected member.
  useEffect(() => {
    if (!rows) return;
    const active = members.filter((m) => m.active);
    setUserMap(Object.fromEntries(userNames.map((n) => [n, active.find((m) => key(m.name) === key(n))?.id || defaultUser || user.id])));
    setProjectMap(Object.fromEntries(projectNames.map((n) => [n, projects.find((p) => key(p.name) === key(n))?.id || ''])));
  }, [rows, members, projects]); // eslint-disable-line react-hooks/exhaustive-deps

  /** The rows as the server wants them, each with its index in `rows`. */
  const request = useMemo(() => {
    if (!rows) return [];
    const cursor = new Map(); // back to back per member and day, for day totals in replace mode
    const out = [];
    rows.forEach((r, i) => {
      if (skipped.has(i)) return;
      const userId = isManager ? userMap[r.user] || defaultUser || user.id : user.id;
      const dayStart = parseLocalDate(r.date);
      const dayEnd = parseLocalDate(addDays(r.date, 1));
      let start;
      if (r.start) start = new Date(`${r.date}T${r.start}`);
      else {
        const base = new Date(`${r.date}T${startTime || '09:00'}`).getTime();
        const k = `${userId}|${r.date}`;
        const at = mode === 'replace' ? cursor.get(k) ?? base : base;
        cursor.set(k, at + r.seconds * 1000);
        start = new Date(at);
      }
      if (start >= dayEnd) start = new Date(dayEnd.getTime() - 60000);
      out.push({
        i,
        body: {
          user_id: userId,
          project_id: projectMap[r.project] || null,
          date: r.date,
          day_start: dayStart.toISOString(),
          day_end: dayEnd.toISOString(),
          start_at: start.toISOString(),
          seconds: r.seconds,
          exact: !!r.start,
          note: r.description || '',
        },
      });
    });
    return out;
  }, [rows, skipped, userMap, projectMap, mode, startTime, isManager, defaultUser, user.id]);

  // Ask the server for the plan whenever something changes.
  useEffect(() => {
    if (!request.length) { setPreview(null); return undefined; }
    let cancelled = false;
    setChecking(true);
    setError(null);
    const t = setTimeout(() => {
      api('/entries/import', { method: 'POST', body: { mode, dry_run: true, source_name: file?.name, rows: request.map((x) => x.body) } })
        .then((res) => {
          if (cancelled) return;
          const byRow = {};
          res.rows.forEach((p, n) => { byRow[request[n].i] = p; });
          setPreview({ ...res, byRow });
        })
        .catch((err) => !cancelled && setError(err.message))
        .finally(() => !cancelled && setChecking(false));
    }, 250);
    return () => { cancelled = true; clearTimeout(t); };
  }, [request]); // eslint-disable-line react-hooks/exhaustive-deps

  const failing = preview ? Object.values(preview.byRow).filter((p) => p.error).length : 0;

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const res = await api('/entries/import', { method: 'POST', body: { mode, source_name: file?.name, rows: request.map((x) => x.body) } });
      onSaved(res);
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  const toggle = (i) => setSkipped((s) => {
    const n = new Set(s);
    if (n.has(i)) n.delete(i); else n.add(i);
    return n;
  });
  const skipFailing = () => setSkipped((s) => {
    const n = new Set(s);
    for (const [i, p] of Object.entries(preview.byRow)) if (p.error) n.add(Number(i));
    return n;
  });

  const needsApproval = org.settings.manualTimeApproval && !isManager;
  const placed = (p) => p.pieces.map((x) => `${fmtTime(x.start_at)}–${fmtTime(x.end_at)}`).join(', ');
  const total = (rows || []).reduce((t, r, i) => t + (skipped.has(i) ? 0 : r.seconds), 0);
  const memberName = (id) => members.find((m) => m.id === id)?.name || (id === user.id ? user.name : '—');

  return (
    <Modal title="Import time" onClose={onClose} wide>
      <div className="form">
        <label>File (.xlsx or .csv)
          <input type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={pick} />
        </label>
        <p className="muted small" style={{ margin: 0 }}>
          Reports exported from other time trackers (for example Clockify’s summary or detailed report) work.
          Each row becomes manual time; a summary only has a total per day, so it is placed from the start time below.
        </p>
        <ErrorBox error={readError} />

        {rows && (
          <>
            <div className="form-row">
              <label>Day totals start at
                <input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
              </label>
              <fieldset className="import-mode">
                <legend>When time is already recorded</legend>
                <label className="check">
                  <input type="radio" name="import-mode" checked={mode === 'replace'} onChange={() => setMode('replace')} />
                  <span><b>Replace</b> — the imported time takes its place; the overlapping part of existing time is removed</span>
                </label>
                <label className="check">
                  <input type="radio" name="import-mode" checked={mode === 'add'} onChange={() => setMode('add')} />
                  <span><b>Add</b> — keep existing time; the imported time goes into the free time of that day</span>
                </label>
              </fieldset>
            </div>

            {isManager && userNames.length > 0 && (
              <div className="form-row">
                {userNames.map((n) => (
                  <label key={n || '-'}>Member for “{n || 'no user'}”
                    <select value={userMap[n] || ''} onChange={(e) => setUserMap({ ...userMap, [n]: e.target.value })}>
                      {members.filter((m) => m.active).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                    </select>
                  </label>
                ))}
              </div>
            )}
            {projectNames.length > 0 && (
              <div className="form-row">
                {projectNames.map((n) => (
                  <label key={n}>Project for “{n}”
                    <select value={projectMap[n] || ''} onChange={(e) => setProjectMap({ ...projectMap, [n]: e.target.value })}>
                      <option value="">No project</option>
                      {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                  </label>
                ))}
              </div>
            )}

            <table className="table compact" aria-label="Rows to import">
              <thead>
                <tr><th /><th>Date</th><th>Member</th><th>Project</th><th>Duration</th><th>Placed at</th><th>Existing time</th></tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const p = preview?.byRow[i];
                  const off = skipped.has(i);
                  return (
                    <tr key={i} className={off ? 'muted' : ''}>
                      <td><input type="checkbox" checked={!off} onChange={() => toggle(i)} aria-label={`Import ${r.date}`} /></td>
                      <td className="nowrap">{fmtDate(r.date)}</td>
                      <td>{isManager ? memberName(userMap[r.user]) : user.name}</td>
                      <td>{projects.find((x) => x.id === projectMap[r.project])?.name || (r.project ? <span className="muted">No project</span> : '—')}
                        {r.description && <span className="muted small"> · {r.description}</span>}
                      </td>
                      <td className="nowrap">{fmtDuration(r.seconds)}</td>
                      <td className="small">{off ? '—' : p ? (p.error ? <span className="text-red">{p.error}</span> : placed(p)) : '…'}</td>
                      <td className="small">
                        {!off && p && !p.error && (mode === 'replace'
                          ? (p.replaced_seconds > 0 ? <span className="text-amber">replaces {fmtDuration(p.replaced_seconds)}</span> : 'none')
                          : (p.pieces.length > 1 ? `split around existing time (${p.pieces.length} entries)` : 'kept'))}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {preview && (
              <p className="small" data-testid="import-summary" style={{ margin: 0 }}>
                {request.length} row{request.length === 1 ? '' : 's'}, <b>{fmtDuration(total)}</b> of time
                {mode === 'replace'
                  ? <> · replaces <b>{fmtDuration(preview.replaced_seconds)}</b> of existing time</>
                  : <> · added on top of existing time, as {preview.entries} entr{preview.entries === 1 ? 'y' : 'ies'}</>}
                {needsApproval && ' · sent to your manager for approval first'}
              </p>
            )}
            {failing > 0 && (
              <div className="alert warning" role="alert">
                {failing} row{failing === 1 ? '' : 's'} cannot be imported as they are.{' '}
                <button type="button" className="btn small" onClick={skipFailing}>Skip {failing === 1 ? 'it' : 'them'}</button>
              </div>
            )}
          </>
        )}
        <ErrorBox error={error} />
        <div className="modal-foot">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button
            type="button"
            className={`btn ${mode === 'replace' && preview?.replaced_seconds > 0 ? 'danger' : 'primary'}`}
            disabled={!preview || checking || saving || failing > 0 || !request.length}
            onClick={save}
          >
            {saving ? 'Importing…' : `Import ${request.length} row${request.length === 1 ? '' : 's'}`}
          </button>
        </div>
      </div>
    </Modal>
  );
}
