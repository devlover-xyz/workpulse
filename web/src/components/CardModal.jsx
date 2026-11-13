import { Suspense, lazy, useEffect, useState } from 'react';
import { useSession } from '../App.jsx';
import { api } from '../lib/api.js';
import { fmtDuration, fmtTime, localDateStr, timeAgo } from '../lib/time.js';
import { ErrorBox } from './ui.jsx';
import ManualTimeModal from './ManualTimeModal.jsx';

// The editor library is only needed once a card is open.
const RichText = lazy(() => import('./RichText.jsx'));

const LABEL_COLORS = ['#16a34a', '#ca8a04', '#ea580c', '#dc2626', '#9333ea', '#1d4ed8', '#0891b2', '#db2777', '#64748b'];

/** '' (no due date) | 'done' | 'overdue' | 'soon' (within 24 h) | 'later' */
export function dueState(card) {
  if (!card.due_at) return '';
  if (card.due_done) return 'done';
  const left = Date.parse(card.due_at) - Date.now();
  return left < 0 ? 'overdue' : left < 86400000 ? 'soon' : 'later';
}

export function fmtDue(iso) {
  const d = new Date(iso);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) });
}

const pad = (n) => String(n).padStart(2, '0');
const toLocalInput = (iso) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

function activityText(a) {
  const d = a.data || {};
  switch (a.type) {
    case 'created': return `added this card to ${d.list}`;
    case 'moved': return `moved this card from ${d.from} to ${d.to}`;
    case 'renamed': return `renamed this card (was "${d.from}")`;
    case 'description': return 'changed the description';
    case 'due_set': return `set the due date to ${fmtDue(d.due_at)}`;
    case 'due_removed': return 'removed the due date';
    case 'due_done': return 'marked the due date complete';
    case 'due_undone': return 'marked the due date incomplete';
    case 'archived': return 'archived this card';
    case 'restored': return 'restored this card';
    case 'member_added': return `added ${d.name} to this card`;
    case 'member_removed': return `removed ${d.name} from this card`;
    case 'checklist_added': return `added the checklist ${d.name}`;
    case 'checklist_removed': return `removed the checklist ${d.name}`;
    case 'item_done': return `completed "${d.title}"`;
    case 'item_undone': return `marked "${d.title}" incomplete`;
    default: return a.type;
  }
}

export default function CardModal({ cardId, board, onClose, onChange }) {
  const { user, isManager } = useSession();
  const [card, setCard] = useState(null);
  const [error, setError] = useState(null);
  const [panel, setPanel] = useState(null); // 'labels' | 'members' | null
  const [logging, setLogging] = useState(false);
  const [showActivity, setShowActivity] = useState(false);
  const [launchedAt, setLaunchedAt] = useState(0); // when "Start tracking" was clicked

  useEffect(() => {
    setCard(null);
    api(`/cards/${cardId}`).then(setCard).catch((err) => setError(err.message));
  }, [cardId]);

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && !logging && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, logging]);

  // After "Start tracking" the desktop app needs a moment to start and sync: watch the card for
  // up to a minute, until it reports that this user's timer is running on it.
  const tracking = card?.time.tracking || [];
  const mineRunning = tracking.some((t) => t.user_id === user.id);
  useEffect(() => {
    if (!launchedAt || mineRunning) return undefined;
    const timer = setInterval(() => {
      if (Date.now() - launchedAt > 60000) { clearInterval(timer); return; }
      api(`/cards/${cardId}`).then(setCard).then(onChange).catch(() => {});
    }, 4000);
    return () => clearInterval(timer);
  }, [launchedAt, mineRunning, cardId]);

  /** Every card endpoint answers with the full card, so one helper refreshes both views. */
  // `optimistic` is applied right away so checkboxes respond instantly; a refused change reloads the card.
  async function act(path, options, optimistic) {
    setError(null);
    if (optimistic) setCard(optimistic);
    try {
      const updated = await api(path, options);
      if (updated) setCard(updated);
      onChange();
      return true;
    } catch (err) {
      setError(err.message);
      if (optimistic) api(`/cards/${cardId}`).then(setCard).catch(() => {});
      return false;
    }
  }
  const patch = (body) => act(`/cards/${cardId}`, { method: 'PATCH', body }, (c) => ({ ...c, ...body }));
  const toggleItem = (item, done) => act(`/checklist-items/${item.id}`, { method: 'PATCH', body: { done } }, (c) => ({
    ...c,
    checklists: c.checklists.map((cl) => ({ ...cl, items: cl.items.map((i) => (i.id === item.id ? { ...i, done } : i)) })),
  }));

  async function remove() {
    setError(null);
    try {
      await api(`/cards/${cardId}`, { method: 'DELETE' });
      onChange();
      onClose();
    } catch (err) { setError(err.message); }
  }

  const toggle = (ids, id) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
  const feed = card
    ? [
      ...card.comments.map((m) => ({ kind: 'comment', at: m.created_at, ...m })),
      ...(showActivity ? card.activity.map((a) => ({ kind: 'activity', at: a.created_at, ...a })) : []),
    ].sort((a, b) => b.at.localeCompare(a.at))
    : [];

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal wide card-modal" role="dialog" aria-modal="true" aria-label="Card">
        {!card ? (error ? <ErrorBox error={error} /> : <div className="muted">Loading…</div>) : (
          <>
            <div className="modal-head">
              <EditableText className="card-title-input" label="Card title" value={card.title} onSave={(title) => patch({ title })} />
              <button className="btn ghost icon" onClick={onClose} aria-label="Close">✕</button>
            </div>
            <div className="muted small card-sub">
              in list{' '}
              <select aria-label="List" value={card.list_id} onChange={(e) => patch({ list_id: e.target.value })} disabled={card.archived}>
                {!board.lists.some((l) => l.id === card.list_id) && <option value={card.list_id}>{card.list_name}</option>}
                {board.lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
              {card.archived && <span className="badge amber">archived</span>}
            </div>
            <ErrorBox error={error} />

            <div className="card-body">
              <div className="card-main">
                <div className="card-facts">
                  <div>
                    <div className="muted small">Members</div>
                    <div className="chips">
                      {card.member_ids.map((id) => board.members.find((m) => m.id === id)).filter(Boolean).map((m) => <span key={m.id} className="chip static">{m.name}</span>)}
                      <button className="chip add" onClick={() => setPanel(panel === 'members' ? null : 'members')} aria-expanded={panel === 'members'}>+ Members</button>
                    </div>
                  </div>
                  <div>
                    <div className="muted small">Labels</div>
                    <div className="chips">
                      {card.label_ids.map((id) => board.labels.find((l) => l.id === id)).filter(Boolean).map((l) => (
                        <span key={l.id} className="klabel big" style={{ '--label': l.color }}>{l.name || ' '}</span>
                      ))}
                      <button className="chip add" onClick={() => setPanel(panel === 'labels' ? null : 'labels')} aria-expanded={panel === 'labels'}>+ Labels</button>
                    </div>
                  </div>
                  <div>
                    <div className="muted small">Due date</div>
                    <div className="due-row">
                      {card.due_at && (
                        <label className="check">
                          <input type="checkbox" aria-label="Due date complete" checked={card.due_done} onChange={(e) => patch({ due_done: e.target.checked })} />
                          <span className={`kbadge due ${dueState(card)}`}>{dueState(card) === 'done' ? 'Complete' : dueState(card) === 'overdue' ? 'Overdue' : dueState(card) === 'soon' ? 'Due soon' : 'Upcoming'}</span>
                        </label>
                      )}
                      <input
                        type="datetime-local"
                        aria-label="Due date"
                        value={card.due_at ? toLocalInput(card.due_at) : ''}
                        onChange={(e) => patch({ due_at: e.target.value ? new Date(e.target.value).toISOString() : null })}
                      />
                      {card.due_at && <button className="btn ghost small" onClick={() => patch({ due_at: null })}>Remove</button>}
                    </div>
                  </div>
                </div>

                {panel === 'members' && (
                  <div className="picker" role="group" aria-label="Card members">
                    {board.members.map((m) => (
                      <label key={m.id} className="check">
                        <input type="checkbox" checked={card.member_ids.includes(m.id)} onChange={() => patch({ member_ids: toggle(card.member_ids, m.id) })} />
                        {m.name}{m.id === user.id ? ' (you)' : ''}
                      </label>
                    ))}
                  </div>
                )}
                {panel === 'labels' && (
                  <LabelPicker
                    board={board}
                    selected={card.label_ids}
                    onToggle={(id) => patch({ label_ids: toggle(card.label_ids, id) })}
                    onBoardChange={onChange}
                    onError={setError}
                  />
                )}

                <section>
                  <h3 className="section-title">Description</h3>
                  <Suspense fallback={<div className="description muted">Loading…</div>}>
                    <RichText value={card.description} onSave={(description) => patch({ description })} />
                  </Suspense>
                </section>

                {card.checklists.map((cl) => (
                  <Checklist key={cl.id} checklist={cl} act={act} onToggle={toggleItem} />
                ))}

                <section>
                  <div className="card-head">
                    <h3 className="section-title">Time logged</h3>
                    <div className="row-actions">
                      {!mineRunning && !card.archived && (
                        <a className="btn primary small" href={`workpulse://start?project=${encodeURIComponent(card.project_id)}&card=${encodeURIComponent(card.id)}&title=${encodeURIComponent(card.title)}`}
                          onClick={() => setLaunchedAt(Date.now())} title="Opens the WorkPulse desktop app and starts the timer on this card">▶ Start tracking</a>
                      )}
                      <button className="btn small" onClick={() => setLogging(true)}>+ Log time</button>
                    </div>
                  </div>
                  {tracking.length > 0 && (
                    <p className="tracking-now small" role="status">
                      <span className="live-dot" aria-hidden="true" />
                      {tracking.map((t) => (t.user_id === user.id ? 'You are' : `${t.user_name} is`)).join(', ')} tracking this card now
                      {mineRunning && <span className="muted"> · stop the timer in the desktop app</span>}
                    </p>
                  )}
                  {launchedAt > 0 && !mineRunning && (
                    <p className="small muted" role="status">
                      Opening the WorkPulse desktop app… If nothing happens, <a href="/download">install or update the desktop app</a> (version 1.2.0 or newer) and sign in there.
                    </p>
                  )}
                  <p className="time-total">
                    <strong data-testid="card-time">{fmtDuration(card.time.seconds)}</strong>
                    {card.time.pending_seconds > 0 && <span className="muted small"> + {fmtDuration(card.time.pending_seconds)} waiting for approval</span>}
                  </p>
                  {card.time.entries.length > 0 && (
                    <ul className="time-list small" aria-label="Time entries on this card">
                      {card.time.entries.map((e) => (
                        <li key={e.id}>
                          <span>{e.user_name} · {localDateStr(new Date(e.start_at))} {fmtTime(e.start_at)}–{fmtTime(e.end_at)}{e.status === 'pending' ? ' · pending' : ''}</span>
                          <span className="muted">{e.source === 'tracker' ? 'Tracked with the desktop app' : e.note}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                <section>
                  <div className="card-head">
                    <h3 className="section-title">Comments</h3>
                    <button className="btn ghost small" onClick={() => setShowActivity(!showActivity)}>{showActivity ? 'Hide activity' : 'Show activity'}</button>
                  </div>
                  <CommentForm onSave={(body) => act(`/cards/${cardId}/comments`, { method: 'POST', body: { body } })} />
                  <ul className="feed" aria-label="Comments and activity">
                    {feed.map((f) => (f.kind === 'comment' ? (
                      <Comment
                        key={`c${f.id}`}
                        comment={f}
                        canEdit={f.user_id === user.id}
                        canDelete={f.user_id === user.id || isManager}
                        onSave={(body) => act(`/comments/${f.id}`, { method: 'PATCH', body: { body } })}
                        onDelete={() => act(`/comments/${f.id}`, { method: 'DELETE' })}
                      />
                    ) : (
                      <li key={`a${f.id}`} className="feed-activity small">
                        <strong>{f.user_name}</strong> {activityText(f)} <span className="muted">· {timeAgo(f.created_at)}</span>
                      </li>
                    )))}
                  </ul>
                </section>
              </div>

              <aside className="card-side">
                <div className="muted small">Add to card</div>
                <button className="btn" onClick={() => act(`/cards/${cardId}/checklists`, { method: 'POST', body: { name: 'Checklist' } })}>☑ Checklist</button>
                <div className="muted small">Actions</div>
                {card.archived
                  ? <button className="btn" onClick={() => patch({ archived: false })}>Restore card</button>
                  : <button className="btn" onClick={async () => { if (await patch({ archived: true })) onClose(); }}>Archive card</button>}
                {(isManager || card.created_by === user.id) && <DeleteButton onDelete={remove} />}
                <p className="muted small">Created by {card.created_by_name || 'a former member'} · {timeAgo(card.created_at)}</p>
              </aside>
            </div>
          </>
        )}
      </div>

      {logging && card && (
        <ManualTimeModal
          projects={[{ id: board.project.id, name: board.project.name }]}
          defaultUser={user.id}
          defaultCard={{ id: card.id, title: card.title }}
          onClose={() => setLogging(false)}
          onSaved={() => { setLogging(false); act(`/cards/${cardId}`); }}
        />
      )}
    </div>
  );
}

function EditableText({ value, onSave, label, className }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const save = () => {
    const v = text.trim();
    if (v && v !== value) onSave(v); else setText(value);
  };
  return (
    <input
      className={className}
      aria-label={label}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') { e.stopPropagation(); setText(value); } }}
    />
  );
}

function Checklist({ checklist, act, onToggle }) {
  const [title, setTitle] = useState('');
  const done = checklist.items.filter((i) => i.done).length;
  const pct = checklist.items.length ? Math.round((100 * done) / checklist.items.length) : 0;
  const add = async (e) => {
    e.preventDefault();
    const v = title.trim();
    if (!v) return;
    setTitle(''); // clear right away so the next item can be typed while this one saves
    if (!(await act(`/checklists/${checklist.id}/items`, { method: 'POST', body: { title: v } }))) setTitle((t) => t || v);
  };
  return (
    <section aria-label={`Checklist ${checklist.name}`}>
      <div className="card-head">
        <EditableText className="section-title-input" label="Checklist name" value={checklist.name} onSave={(name) => act(`/checklists/${checklist.id}`, { method: 'PATCH', body: { name } })} />
        <button className="btn ghost small" onClick={() => act(`/checklists/${checklist.id}`, { method: 'DELETE' })}>Delete</button>
      </div>
      <div className="progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Checklist progress">
        <span className="muted small">{pct}%</span>
        <div className="bar"><div className={pct === 100 ? 'full' : ''} style={{ width: `${pct}%` }} /></div>
      </div>
      <ul className="checklist">
        {checklist.items.map((i) => (
          <li key={i.id}>
            <label className={`check ${i.done ? 'done' : ''}`}>
              <input type="checkbox" checked={i.done} onChange={(e) => onToggle(i, e.target.checked)} />
              <span>{i.title}</span>
            </label>
            <button className="btn ghost icon small" aria-label={`Delete item ${i.title}`} onClick={() => act(`/checklist-items/${i.id}`, { method: 'DELETE' })}>✕</button>
          </li>
        ))}
      </ul>
      <form className="inline-form" onSubmit={add}>
        <input placeholder="Add an item" aria-label={`Add an item to ${checklist.name}`} value={title} onChange={(e) => setTitle(e.target.value)} />
        <button className="btn small">Add</button>
      </form>
    </section>
  );
}

function CommentForm({ onSave }) {
  const [body, setBody] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    const v = body.trim();
    if (!v) return;
    setBody('');
    if (!(await onSave(v))) setBody((b) => b || v);
  };
  return (
    <form className="comment-form" onSubmit={submit}>
      <textarea rows={2} placeholder="Write a comment…" aria-label="Write a comment" value={body} onChange={(e) => setBody(e.target.value)} />
      {body.trim() && <button className="btn primary small">Save comment</button>}
    </form>
  );
}

function Comment({ comment, canEdit, canDelete, onSave, onDelete }) {
  const [editing, setEditing] = useState(false);
  const [body, setBody] = useState(comment.body);
  return (
    <li className="feed-comment">
      <div className="small"><strong>{comment.user_name}</strong> <span className="muted">· {timeAgo(comment.created_at)}{comment.updated_at !== comment.created_at ? ' (edited)' : ''}</span></div>
      {editing ? (
        <form onSubmit={async (e) => { e.preventDefault(); if (body.trim() && await onSave(body.trim())) setEditing(false); }}>
          <textarea autoFocus rows={2} aria-label="Edit comment" value={body} onChange={(e) => setBody(e.target.value)} />
          <div className="row-actions">
            <button className="btn primary small">Save</button>
            <button type="button" className="btn ghost small" onClick={() => { setBody(comment.body); setEditing(false); }}>Cancel</button>
          </div>
        </form>
      ) : (
        <>
          <div className="comment-body">{comment.body}</div>
          <div className="row-actions small">
            {canEdit && <button className="link" onClick={() => setEditing(true)}>Edit</button>}
            {canDelete && <button className="link" onClick={onDelete}>Delete</button>}
          </div>
        </>
      )}
    </li>
  );
}

function LabelPicker({ board, selected, onToggle, onBoardChange, onError }) {
  const [draft, setDraft] = useState({ name: '', color: LABEL_COLORS[0] });
  const [editing, setEditing] = useState(null); // { id, name }

  async function run(fn) {
    try { await fn(); onBoardChange(); } catch (err) { onError(err.message); }
  }
  const create = (e) => {
    e.preventDefault();
    run(async () => {
      await api(`/boards/${board.project.id}/labels`, { method: 'POST', body: draft });
      setDraft({ name: '', color: draft.color });
    });
  };
  const rename = (e) => {
    e.preventDefault();
    run(async () => {
      await api(`/labels/${editing.id}`, { method: 'PATCH', body: { name: editing.name } });
      setEditing(null);
    });
  };

  return (
    <div className="picker" role="group" aria-label="Card labels">
      {board.labels.map((l) => (
        <div key={l.id} className="label-row">
          {editing?.id === l.id ? (
            <form className="inline-form" onSubmit={rename}>
              <input autoFocus aria-label="Label name" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
              <button className="btn small">Save</button>
              <button type="button" className="btn ghost small" onClick={() => run(() => api(`/labels/${l.id}`, { method: 'DELETE' }))}>Delete label</button>
            </form>
          ) : (
            <>
              <label className="check">
                <input type="checkbox" checked={selected.includes(l.id)} onChange={() => onToggle(l.id)} aria-label={`Label ${l.name || l.color}`} />
                <span className="klabel big wide" style={{ '--label': l.color }}>{l.name || ' '}</span>
              </label>
              <button className="btn ghost icon small" aria-label={`Edit label ${l.name || l.color}`} onClick={() => setEditing({ id: l.id, name: l.name })}>✎</button>
            </>
          )}
        </div>
      ))}
      <form className="inline-form new-label" onSubmit={create} aria-label="New label">
        <input placeholder="New label name" aria-label="New label name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
        <div className="swatches" role="radiogroup" aria-label="Label color">
          {LABEL_COLORS.map((c) => (
            <button type="button" key={c} role="radio" aria-checked={draft.color === c} aria-label={c} className={`swatch ${draft.color === c ? 'on' : ''}`} style={{ background: c }} onClick={() => setDraft({ ...draft, color: c })} />
          ))}
        </div>
        <button className="btn small">Create label</button>
      </form>
    </div>
  );
}

function DeleteButton({ onDelete }) {
  const [confirm, setConfirm] = useState(false);
  if (!confirm) return <button className="btn danger" onClick={() => setConfirm(true)}>Delete card</button>;
  return (
    <div className="confirm-box">
      <div className="small">Delete this card with its comments and checklists? Logged time is kept.</div>
      <div className="row-actions">
        <button className="btn danger small" onClick={onDelete}>Delete forever</button>
        <button className="btn ghost small" onClick={() => setConfirm(false)}>Cancel</button>
      </div>
    </div>
  );
}
