import { useEffect, useState } from 'react';
import { useSession } from '../App.jsx';
import { api } from '../lib/api.js';
import { activityClass, presets } from '../lib/time.js';

export function PageHeader({ title, subtitle, children }) {
  return (
    <div className="page-header">
      <div>
        <h1>{title}</h1>
        {subtitle && <p className="muted">{subtitle}</p>}
      </div>
      <div className="header-actions">{children}</div>
    </div>
  );
}

export function Stat({ label, value, hint, tone }) {
  return (
    <div className={`card stat ${tone || ''}`}>
      <div className="muted small">{label}</div>
      <div className="stat-value">{value}</div>
      {hint && <div className="muted small">{hint}</div>}
    </div>
  );
}

export function Activity({ pct }) {
  return <span className={`activity ${activityClass(pct)}`}>{pct === null || pct === undefined ? '–' : `${pct}%`}</span>;
}

export function Badge({ children, tone = 'gray' }) {
  return <span className={`badge ${tone}`}>{children}</span>;
}

export function ErrorBox({ error }) {
  if (!error) return null;
  return <div className="alert error" role="alert">{error}</div>;
}

export function Empty({ children }) {
  return <div className="empty muted">{children}</div>;
}

export function Modal({ title, onClose, children, wide }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="btn ghost icon" onClick={onClose} aria-label="Close">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Member picker for managers; members always see only themselves. */
export function useMembers() {
  const { isManager } = useSession();
  const [members, setMembers] = useState([]);
  useEffect(() => {
    if (isManager) api('/members').then(setMembers).catch(() => setMembers([]));
  }, [isManager]);
  return members;
}

export function MemberSelect({ value, onChange, allowAll = false, label = 'Member' }) {
  const { isManager } = useSession();
  const members = useMembers();
  if (!isManager) return null;
  return (
    <label className="inline-field">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
        {allowAll && <option value="">All members</option>}
        {members.map((m) => (
          <option key={m.id} value={m.id}>{m.name}{m.active ? '' : ' (inactive)'}</option>
        ))}
      </select>
    </label>
  );
}

export function useProjects(includeArchived = false) {
  const [projects, setProjects] = useState([]);
  const load = () => api(`/projects${includeArchived ? '?include_archived=1' : ''}`).then(setProjects).catch(() => setProjects([]));
  useEffect(() => { load(); }, [includeArchived]); // eslint-disable-line react-hooks/exhaustive-deps
  return [projects, load];
}

export function RangePicker({ value, onChange }) {
  const p = presets();
  const active = Object.entries(p).find(([, r]) => r.from === value.from && r.to === value.to)?.[0];
  return (
    <div className="range-picker">
      <div className="segmented" role="group" aria-label="Date range">
        {Object.entries(p).filter(([k]) => k !== 'today').map(([k, r]) => (
          <button key={k} className={active === k ? 'on' : ''} onClick={() => onChange({ from: r.from, to: r.to })}>{r.label}</button>
        ))}
      </div>
      <input type="date" aria-label="From date" value={value.from} max={value.to} onChange={(e) => e.target.value && onChange({ ...value, from: e.target.value })} />
      <span className="muted">→</span>
      <input type="date" aria-label="To date" value={value.to} min={value.from} onChange={(e) => e.target.value && onChange({ ...value, to: e.target.value })} />
    </div>
  );
}

export function useAsync(fn, deps) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setState((s) => ({ ...s, loading: true, error: null }));
    fn()
      .then((data) => !cancelled && setState({ data, error: null, loading: false }))
      .catch((err) => !cancelled && setState({ data: null, error: err.message, loading: false }));
    return () => { cancelled = true; };
  }, [...deps, nonce]); // eslint-disable-line react-hooks/exhaustive-deps
  return { ...state, reload: () => setNonce((n) => n + 1) };
}
