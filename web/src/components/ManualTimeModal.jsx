import { useEffect, useState } from 'react';
import { useSession } from '../App.jsx';
import { api } from '../lib/api.js';
import { fmtTime, localDateStr } from '../lib/time.js';
import { ErrorBox, Modal, useMembers } from './ui.jsx';

/** Adds a manual time entry. Used from Timesheets and Timeline. */
export default function ManualTimeModal({ projects, defaultUser, defaultDate, defaultCard, onClose, onSaved }) {
  const { user, isManager, org } = useSession();
  const members = useMembers();
  const [form, setForm] = useState({
    user_id: defaultUser,
    date: defaultDate || localDateStr(),
    start: '09:00',
    end: '10:00',
    project_id: projects[0]?.id || '',
    card_id: defaultCard?.id || '',
    note: '',
  });
  const [cards, setCards] = useState([]);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  /** Existing entries the time clashes with: shown for confirmation before they are replaced. */
  const [conflicts, setConflicts] = useState(null);
  const set = (k) => (e) => { setConflicts(null); setForm({ ...form, [k]: e.target.value }); };

  // Cards of the chosen project's board, so the time can be logged against a task.
  useEffect(() => {
    if (defaultCard) return undefined;
    let cancelled = false;
    setCards([]);
    setForm((f) => ({ ...f, card_id: '' }));
    if (form.project_id) api(`/cards?project_id=${form.project_id}`).then((rows) => !cancelled && setCards(rows)).catch(() => {});
    return () => { cancelled = true; };
  }, [form.project_id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function submit(e, overwrite = false) {
    e?.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const entry = await api('/entries', {
        method: 'POST',
        body: {
          user_id: form.user_id || user.id,
          project_id: form.project_id || null,
          card_id: form.card_id || null,
          start_at: new Date(`${form.date}T${form.start}`).toISOString(),
          end_at: new Date(`${form.date}T${form.end}`).toISOString(),
          note: form.note,
          overwrite,
        },
      });
      onSaved(entry);
    } catch (err) {
      if (err.data?.code === 'overlap') setConflicts(err.data.conflicts);
      else setError(err.message);
      setSaving(false);
    }
  }

  const needsApproval = org.settings.manualTimeApproval && !isManager;
  return (
    <Modal title="Add manual time" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <ErrorBox error={error} />
        {isManager && !defaultCard && (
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
          <select value={form.project_id} onChange={set('project_id')} disabled={!!defaultCard}>
            {!defaultCard && <option value="">No project</option>}
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        {defaultCard ? (
          <label>Card<input value={defaultCard.title} disabled readOnly /></label>
        ) : cards.length > 0 && (
          <label>Card (optional)
            <select value={form.card_id} onChange={set('card_id')}>
              <option value="">No card</option>
              {cards.map((k) => <option key={k.id} value={k.id}>{k.title} · {k.list_name}</option>)}
            </select>
          </label>
        )}
        <label>Reason / note<textarea required rows={2} value={form.note} onChange={set('note')} placeholder="e.g. Client meeting offline" /></label>
        <p className="muted small">
          {needsApproval
            ? 'Manual time is sent to your manager for approval before it counts.'
            : 'Manual time is approved automatically and counts right away.'}
        </p>
        {conflicts && (
          <div className="alert warning" role="alert">
            <strong>This time overlaps with existing time.</strong> Replace it? The overlapping part of
            {conflicts.length === 1 ? ' this entry' : ' these entries'} is removed{needsApproval ? ' once your manager approves' : ''}:
            <ul>
              {conflicts.map((c) => (
                <li key={c.id}>
                  {fmtTime(c.start_at)}–{fmtTime(c.end_at)} · {c.source === 'tracker' ? 'tracked' : 'manual'}
                  {c.project_name ? ` · ${c.project_name}` : ''}{c.status === 'pending' ? ' · pending' : ''}
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="modal-foot">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          {conflicts ? (
            <button type="button" className="btn danger" disabled={saving} onClick={() => submit(null, true)}>
              {saving ? 'Saving…' : 'Replace existing time'}
            </button>
          ) : (
            <button className="btn primary" disabled={saving}>{saving ? 'Saving…' : 'Save time'}</button>
          )}
        </div>
      </form>
    </Modal>
  );
}
