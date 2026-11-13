import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useSession } from '../App.jsx';
import { api } from '../lib/api.js';
import { addDays, fmtDuration, localDateStr, monthStart, parseLocalDate } from '../lib/time.js';
import { Empty, ErrorBox, Modal } from '../components/ui.jsx';
import CardModal, { dueState, fmtDue } from '../components/CardModal.jsx';

const GAP = 65536;
const byPos = (a, b) => a.pos - b.pos || a.id.localeCompare(b.id);
const initials = (name) => name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

/** Position for an item dropped at `index` among `siblings` (sorted, without the moved item). */
function posAt(siblings, index) {
  const before = siblings[index - 1];
  const after = siblings[index];
  if (before && after) return (before.pos + after.pos) / 2;
  if (before) return before.pos + GAP;
  if (after) return after.pos / 2;
  return GAP;
}

export default function Board() {
  const { projectId } = useParams();
  const { user } = useSession();
  const [params, setParams] = useSearchParams();
  const [board, setBoard] = useState(null);
  const [error, setError] = useState(null);
  const [view, setView] = useState('board');
  const [filter, setFilter] = useState({ q: '', labels: [], members: [], due: '' });
  const [showFilters, setShowFilters] = useState(false);
  const [showArchive, setShowArchive] = useState(false);
  const [drag, setDrag] = useState(null); // { type: 'card' | 'list', id }
  const [drop, setDrop] = useState(null); // { listId, index } for cards, { index } for lists
  const openCard = params.get('card');

  const load = () => api(`/boards/${projectId}`).then(setBoard).catch((err) => setError(err.message));
  useEffect(() => { setBoard(null); setError(null); load(); }, [projectId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function run(fn) {
    setError(null);
    try { await fn(); } catch (err) { setError(err.message); }
    load();
  }

  const filtering = !!(filter.q.trim() || filter.labels.length || filter.members.length || filter.due);
  const matches = useMemo(() => {
    const q = filter.q.trim().toLowerCase();
    const now = Date.now();
    return (k) => {
      if (q && !k.title.toLowerCase().includes(q)) return false;
      if (filter.labels.length && !filter.labels.some((id) => k.label_ids.includes(id))) return false;
      if (filter.members.length && !filter.members.some((id) => k.member_ids.includes(id))) return false;
      if (filter.due === 'none' && k.due_at) return false;
      if (filter.due === 'overdue' && !(k.due_at && !k.due_done && Date.parse(k.due_at) < now)) return false;
      if (filter.due === 'week' && !(k.due_at && !k.due_done && Date.parse(k.due_at) < now + 7 * 86400000)) return false;
      return true;
    };
  }, [filter]);

  const cardsOf = (listId) => board.cards.filter((k) => k.list_id === listId).sort(byPos);
  const setCardOpen = (id) => setParams(id ? { card: id } : {}, { replace: true });

  // ---------- drag & drop ----------
  function endDrag() { setDrag(null); setDrop(null); }

  function overList(ev, list) {
    if (!drag) return;
    ev.preventDefault();
    if (drag.type === 'card') {
      const els = [...ev.currentTarget.querySelectorAll('[data-card]')].filter((el) => el.dataset.card !== drag.id);
      let index = els.length;
      for (let i = 0; i < els.length; i++) {
        const r = els[i].getBoundingClientRect();
        if (ev.clientY < r.top + r.height / 2) { index = i; break; }
      }
      if (drop?.listId !== list.id || drop.index !== index) setDrop({ listId: list.id, index });
    } else {
      const others = board.lists.filter((l) => l.id !== drag.id);
      const r = ev.currentTarget.getBoundingClientRect();
      let index = others.findIndex((l) => l.id === list.id);
      if (index === -1) index = board.lists.findIndex((l) => l.id === list.id);
      else if (ev.clientX > r.left + r.width / 2) index += 1;
      if (drop?.index !== index) setDrop({ index });
    }
  }

  function dropOnList(ev) {
    ev.preventDefault();
    if (!drag || !drop) return endDrag();
    if (drag.type === 'card') {
      const visible = cardsOf(drop.listId).filter((k) => k.id !== drag.id && matches(k));
      const pos = posAt(visible, drop.index);
      const moved = board.cards.find((k) => k.id === drag.id);
      if (moved.list_id !== drop.listId || moved.pos !== pos) {
        setBoard({ ...board, cards: board.cards.map((k) => (k.id === drag.id ? { ...k, list_id: drop.listId, pos } : k)) });
        run(() => api(`/cards/${drag.id}`, { method: 'PATCH', body: { list_id: drop.listId, pos } }));
      }
    } else {
      const others = board.lists.filter((l) => l.id !== drag.id);
      const pos = posAt(others, drop.index);
      setBoard({ ...board, lists: board.lists.map((l) => (l.id === drag.id ? { ...l, pos } : l)).sort(byPos) });
      run(() => api(`/lists/${drag.id}`, { method: 'PATCH', body: { pos } }));
    }
    endDrag();
  }

  if (!board) return error ? <ErrorBox error={error} /> : <div className="muted">Loading…</div>;

  const toggleIn = (key, id) => setFilter((f) => ({ ...f, [key]: f[key].includes(id) ? f[key].filter((x) => x !== id) : [...f[key], id] }));
  const labelById = new Map(board.labels.map((l) => [l.id, l]));
  const memberById = new Map(board.members.map((m) => [m.id, m]));
  const shown = board.cards.filter(matches).length;

  return (
    <>
      <div className="page-header">
        <div>
          <div className="muted small"><Link to="/boards">Boards</Link> /</div>
          <h1><span className="dot" style={{ background: board.project.color }} />{board.project.name}</h1>
        </div>
        <div className="board-tools">
          <input type="search" placeholder="Search cards…" aria-label="Search cards" value={filter.q} onChange={(e) => setFilter({ ...filter, q: e.target.value })} />
          <button className={`btn ${filtering ? 'active' : ''}`} onClick={() => setShowFilters(!showFilters)} aria-expanded={showFilters}>
            Filter{filtering ? ` · ${shown}` : ''}
          </button>
          <div className="segmented" role="group" aria-label="View">
            <button className={view === 'board' ? 'on' : ''} onClick={() => setView('board')}>Board</button>
            <button className={view === 'calendar' ? 'on' : ''} onClick={() => setView('calendar')}>Calendar</button>
          </div>
          <button className="btn" onClick={() => setShowArchive(true)}>Archive</button>
        </div>
      </div>
      <ErrorBox error={error} />

      {showFilters && (
        <section className="card board-filters" aria-label="Filters">
          <div>
            <div className="muted small">Members</div>
            <div className="chips">
              <button className={`chip ${filter.members.includes(user.id) ? 'on' : ''}`} onClick={() => toggleIn('members', user.id)}>Assigned to me</button>
              {board.members.filter((m) => m.id !== user.id).map((m) => (
                <button key={m.id} className={`chip ${filter.members.includes(m.id) ? 'on' : ''}`} onClick={() => toggleIn('members', m.id)}>{m.name}</button>
              ))}
            </div>
          </div>
          <div>
            <div className="muted small">Labels</div>
            <div className="chips">
              {board.labels.map((l) => (
                <button key={l.id} className={`chip label ${filter.labels.includes(l.id) ? 'on' : ''}`} style={{ '--label': l.color }} onClick={() => toggleIn('labels', l.id)} aria-label={`Label ${l.name || l.color}`}>
                  {l.name || ' '}
                </button>
              ))}
            </div>
          </div>
          <div>
            <div className="muted small">Due date</div>
            <div className="chips">
              {[['overdue', 'Overdue'], ['week', 'Due in the next 7 days'], ['none', 'No due date']].map(([k, label]) => (
                <button key={k} className={`chip ${filter.due === k ? 'on' : ''}`} onClick={() => setFilter({ ...filter, due: filter.due === k ? '' : k })}>{label}</button>
              ))}
            </div>
          </div>
          {filtering && <button className="btn small" onClick={() => setFilter({ q: '', labels: [], members: [], due: '' })}>Clear filters</button>}
        </section>
      )}

      {view === 'calendar' ? (
        <Calendar cards={board.cards.filter(matches)} labelById={labelById} onOpen={setCardOpen} />
      ) : (
        <div className="kanban" onDragEnd={endDrag}>
          {board.lists.map((list, li) => {
            const cards = cardsOf(list.id).filter(matches);
            const dropHere = drag?.type === 'card' && drop?.listId === list.id;
            const others = drag?.type === 'card' ? cards.filter((x) => x.id !== drag.id) : cards;
            const listDropBefore = drag?.type === 'list' && drop && board.lists.filter((l) => l.id !== drag.id)[drop.index]?.id === list.id;
            return (
              <section
                key={list.id}
                className={`kanban-list ${drag?.type === 'list' && drag.id === list.id ? 'dragging' : ''} ${listDropBefore ? 'drop-before' : ''}`}
                aria-label={`List ${list.name}`}
                data-list={list.id}
                onDragOver={(ev) => overList(ev, list)}
                onDrop={dropOnList}
              >
                <ListHeader
                  list={list}
                  count={cards.length}
                  onDragStart={(ev) => { ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', list.id); setDrag({ type: 'list', id: list.id }); }}
                  onRename={(name) => run(() => api(`/lists/${list.id}`, { method: 'PATCH', body: { name } }))}
                  onArchive={() => run(() => api(`/lists/${list.id}`, { method: 'PATCH', body: { archived: true } }))}
                  onMove={(dir) => {
                    const others = board.lists.filter((l) => l.id !== list.id);
                    run(() => api(`/lists/${list.id}`, { method: 'PATCH', body: { pos: posAt(others, Math.max(0, Math.min(others.length, li + dir))) } }));
                  }}
                />
                <div className="kanban-cards">
                  {cards.map((k) => (
                    <Fragment key={k.id}>
                      {dropHere && k.id !== drag.id && others.indexOf(k) === drop.index && <div className="drop-line" />}
                      <CardFront
                        card={k}
                        labelById={labelById}
                        memberById={memberById}
                        dragging={drag?.type === 'card' && drag.id === k.id}
                        onOpen={() => setCardOpen(k.id)}
                        onDragStart={(ev) => { ev.stopPropagation(); ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', k.id); setDrag({ type: 'card', id: k.id }); }}
                      />
                    </Fragment>
                  ))}
                  {dropHere && drop.index >= others.length && <div className="drop-line" />}
                </div>
                <AddCard onAdd={(title) => run(() => api(`/lists/${list.id}/cards`, { method: 'POST', body: { title } }))} />
              </section>
            );
          })}
          <AddList onAdd={(name) => run(() => api(`/boards/${projectId}/lists`, { method: 'POST', body: { name } }))} />
        </div>
      )}

      {openCard && (
        <CardModal
          cardId={openCard}
          board={board}
          onClose={() => setCardOpen(null)}
          onChange={load}
        />
      )}
      {showArchive && <ArchiveModal projectId={projectId} onClose={() => setShowArchive(false)} onChange={load} />}
    </>
  );
}

function ListHeader({ list, count, onDragStart, onRename, onArchive, onMove }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(list.name);
  const [menu, setMenu] = useState(false);
  useEffect(() => setName(list.name), [list.name]);
  const save = () => {
    setEditing(false);
    const v = name.trim();
    if (v && v !== list.name) onRename(v); else setName(list.name);
  };
  return (
    <header className="kanban-list-head" draggable={!editing} onDragStart={onDragStart}>
      {editing ? (
        <input
          autoFocus
          aria-label="List name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') { setName(list.name); setEditing(false); } }}
        />
      ) : (
        <h2 onClick={() => setEditing(true)} title="Click to rename">{list.name} <span className="muted small">{count}</span></h2>
      )}
      <div className="menu-wrap">
        <button className="btn ghost icon" aria-label={`List actions for ${list.name}`} aria-expanded={menu} onClick={() => setMenu(!menu)}>⋯</button>
        {menu && (
          <div className="menu" role="menu" onClick={() => setMenu(false)}>
            <button role="menuitem" onClick={() => setEditing(true)}>Rename</button>
            <button role="menuitem" onClick={() => onMove(-1)}>Move left</button>
            <button role="menuitem" onClick={() => onMove(1)}>Move right</button>
            <button role="menuitem" onClick={onArchive}>Archive list</button>
          </div>
        )}
      </div>
    </header>
  );
}

function CardFront({ card, labelById, memberById, dragging, onOpen, onDragStart }) {
  const due = dueState(card);
  return (
    <article
      className={`kcard ${dragging ? 'dragging' : ''}`}
      data-card={card.id}
      draggable
      onDragStart={onDragStart}
      onClick={onOpen}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(); } }}
      tabIndex={0}
      role="button"
      aria-label={`Card ${card.title}`}
    >
      {card.label_ids.length > 0 && (
        <div className="kcard-labels">
          {card.label_ids.map((id) => labelById.get(id)).filter(Boolean).map((l) => (
            <span key={l.id} className="klabel" style={{ '--label': l.color }} title={l.name || undefined}>{l.name}</span>
          ))}
        </div>
      )}
      <div className="kcard-title">{card.title}</div>
      <div className="kcard-meta">
        {due && <span className={`kbadge due ${due}`} title="Due date">◷ {fmtDue(card.due_at)}</span>}
        {card.has_description && <span className="kbadge" title="Has a description">≡</span>}
        {card.comments > 0 && <span className="kbadge" title="Comments">✎ {card.comments}</span>}
        {card.check_total > 0 && <span className={`kbadge ${card.check_done === card.check_total ? 'done' : ''}`} title="Checklist items">☑ {card.check_done}/{card.check_total}</span>}
        {card.tracked_seconds > 0 && <span className="kbadge" title="Time logged">⏱ {fmtDuration(card.tracked_seconds)}</span>}
        <span className="kcard-members">
          {card.member_ids.map((id) => memberById.get(id)).filter(Boolean).map((m) => (
            <span key={m.id} className="avatar tiny" title={m.name}>{initials(m.name)}</span>
          ))}
        </span>
      </div>
    </article>
  );
}

function AddCard({ onAdd }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const ref = useRef(null);
  const submit = (e) => {
    e?.preventDefault();
    const v = title.trim();
    if (!v) return;
    onAdd(v);
    setTitle('');
    ref.current?.focus();
  };
  if (!open) return <button className="btn ghost add-card" onClick={() => setOpen(true)}>+ Add a card</button>;
  return (
    <form className="add-card-form" onSubmit={submit}>
      <textarea
        ref={ref}
        autoFocus
        rows={2}
        placeholder="Card title"
        aria-label="Card title"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) submit(e); if (e.key === 'Escape') setOpen(false); }}
      />
      <div className="row-actions">
        <button className="btn primary small">Add card</button>
        <button type="button" className="btn ghost small" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  );
}

function AddList({ onAdd }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const submit = (e) => {
    e.preventDefault();
    const v = name.trim();
    if (!v) return;
    onAdd(v);
    setName('');
    setOpen(false);
  };
  if (!open) return <button className="btn kanban-add-list" onClick={() => setOpen(true)}>+ Add another list</button>;
  return (
    <form className="kanban-list add-list-form" onSubmit={submit}>
      <input autoFocus placeholder="List name" aria-label="New list name" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setOpen(false)} />
      <div className="row-actions">
        <button className="btn primary small">Add list</button>
        <button type="button" className="btn ghost small" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  );
}

function Calendar({ cards, labelById, onOpen }) {
  const [month, setMonth] = useState(monthStart());
  const first = parseLocalDate(month);
  const gridStart = addDays(month, -((first.getDay() + 6) % 7)); // weeks start on Monday
  const days = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
  const byDay = new Map();
  for (const k of cards) {
    if (!k.due_at) continue;
    const d = localDateStr(new Date(k.due_at));
    byDay.set(d, [...(byDay.get(d) || []), k]);
  }
  const shift = (n) => setMonth(localDateStr(new Date(first.getFullYear(), first.getMonth() + n, 1)));
  const today = localDateStr();
  const undated = cards.filter((k) => !k.due_at).length;
  return (
    <section className="card">
      <div className="card-head">
        <h2>{first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</h2>
        <div className="date-nav">
          <button className="btn" onClick={() => shift(-1)} aria-label="Previous month">‹</button>
          <button className="btn" onClick={() => setMonth(monthStart())}>Today</button>
          <button className="btn" onClick={() => shift(1)} aria-label="Next month">›</button>
        </div>
      </div>
      <div className="cal" role="grid" aria-label="Due dates">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d} className="cal-head muted small">{d}</div>)}
        {days.map((d) => (
          <div key={d} className={`cal-day ${d.slice(0, 7) === month.slice(0, 7) ? '' : 'other'} ${d === today ? 'today' : ''}`} role="gridcell" aria-label={d}>
            <div className="cal-date small">{Number(d.slice(8))}</div>
            {(byDay.get(d) || []).map((k) => (
              <button key={k.id} className={`cal-card ${dueState(k)}`} onClick={() => onOpen(k.id)} style={{ '--label': labelById.get(k.label_ids[0])?.color || 'var(--brand)' }}>
                {k.title}
              </button>
            ))}
          </div>
        ))}
      </div>
      {undated > 0 && <p className="muted small">{undated} card{undated === 1 ? '' : 's'} without a due date {undated === 1 ? 'is' : 'are'} not shown.</p>}
    </section>
  );
}

function ArchiveModal({ projectId, onClose, onChange }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const load = () => api(`/boards/${projectId}/archive`).then(setData).catch((err) => setError(err.message));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  async function run(fn) {
    setError(null);
    try { await fn(); } catch (err) { setError(err.message); }
    load();
    onChange();
  }
  return (
    <Modal title="Archive" onClose={onClose}>
      <ErrorBox error={error} />
      {!data ? <div className="muted">Loading…</div> : (
        <>
          <h3 className="section-title">Cards</h3>
          {data.cards.length === 0 ? <Empty>No archived cards.</Empty> : (
            <ul className="archive-list" aria-label="Archived cards">
              {data.cards.map((k) => (
                <li key={k.id}>
                  <div><div>{k.title}</div><div className="muted small">in {k.list_name}{k.list_archived ? ' (archived list)' : ''}</div></div>
                  <button className="btn small" onClick={() => run(() => api(`/cards/${k.id}`, { method: 'PATCH', body: { archived: false } }))}>Restore</button>
                </li>
              ))}
            </ul>
          )}
          <h3 className="section-title">Lists</h3>
          {data.lists.length === 0 ? <Empty>No archived lists.</Empty> : (
            <ul className="archive-list" aria-label="Archived lists">
              {data.lists.map((l) => (
                <li key={l.id}>
                  <div><div>{l.name}</div><div className="muted small">{l.cards} card{l.cards === 1 ? '' : 's'}</div></div>
                  <button className="btn small" onClick={() => run(() => api(`/lists/${l.id}`, { method: 'PATCH', body: { archived: false } }))}>Restore</button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Modal>
  );
}
