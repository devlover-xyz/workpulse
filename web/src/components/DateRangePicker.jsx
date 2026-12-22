import { useEffect, useRef, useState } from 'react';
import { addDays, localDateStr, monthEnd, monthStart, parseLocalDate, weekStart } from '../lib/time.js';

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

/** Quick ranges, in the order they are listed. Dates are 'YYYY-MM-DD' in local time. */
export function rangePresets(today = localDateStr()) {
  const ws = weekStart(today);
  const lastMonthEnd = addDays(monthStart(today), -1);
  const year = today.slice(0, 4);
  const lastYear = String(Number(year) - 1);
  return [
    { key: 'today', label: 'Today', from: today, to: today },
    { key: 'yesterday', label: 'Yesterday', from: addDays(today, -1), to: addDays(today, -1) },
    { key: 'week', label: 'This week', from: ws, to: addDays(ws, 6) },
    { key: 'lastWeek', label: 'Last week', from: addDays(ws, -7), to: addDays(ws, -1) },
    { key: 'month', label: 'This month', from: monthStart(today), to: monthEnd(today) },
    { key: 'lastMonth', label: 'Last month', from: monthStart(lastMonthEnd), to: lastMonthEnd },
    { key: 'last60', label: 'Last 60 days', from: addDays(today, -59), to: today },
    { key: 'last90', label: 'Last 90 days', from: addDays(today, -89), to: today },
    { key: 'year', label: 'This year', from: `${year}-01-01`, to: `${year}-12-31` },
    { key: 'lastYear', label: 'Last year', from: `${lastYear}-01-01`, to: `${lastYear}-12-31` },
  ];
}

export function presetFor(value, today) {
  return rangePresets(today).find((p) => p.from === value.from && p.to === value.to) || null;
}

const fmt = (d) => parseLocalDate(d).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
const monthTitle = (m) => parseLocalDate(m).toLocaleDateString([], { month: 'short', year: 'numeric' });
const addMonths = (m, n) => {
  const d = parseLocalDate(m);
  d.setMonth(d.getMonth() + n, 1);
  return localDateStr(d);
};

/** The 6 × 7 days shown for a month, Monday first. */
function monthGrid(m) {
  const first = weekStart(m);
  return Array.from({ length: 42 }, (_, i) => addDays(first, i));
}

/**
 * A date range field: a button showing the range, opening presets on the left and two months to
 * pick from. Click a first and a last day (in either order); a single day is two clicks on it.
 */
export default function DateRangePicker({ value, onChange, label = 'Date range' }) {
  const today = localDateStr();
  const [open, setOpen] = useState(false);
  const [left, setLeft] = useState(() => addMonths(monthStart(value.to), -1));
  const [anchor, setAnchor] = useState(null);
  const [hover, setHover] = useState(null);
  const box = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const toggle = () => {
    if (!open) {
      // Show the range's last month on the right, or its first two months.
      setLeft(monthStart(value.from) === monthStart(value.to) ? addMonths(monthStart(value.to), -1) : monthStart(value.from));
      setAnchor(null);
    }
    setOpen(!open);
  };
  const choose = (from, to) => {
    onChange(from <= to ? { from, to } : { from: to, to: from });
    setAnchor(null);
    setOpen(false);
  };
  const pick = (d) => {
    if (!anchor) { setAnchor(d); return; }
    choose(anchor, d);
  };

  // The range drawn: the one being picked (anchor → hovered day), else the current value.
  const [selFrom, selTo] = anchor
    ? [anchor, hover || anchor].sort()
    : [value.from, value.to];
  const preset = presetFor(value, today);

  const renderMonth = (m) => (
    <div className="drp-month">
      <div className="drp-weekdays">{WEEKDAYS.map((w) => <span key={w}>{w}</span>)}</div>
      <div className="drp-days" role="grid" aria-label={monthTitle(m)}>
        {monthGrid(m).map((d) => {
          const outside = d.slice(0, 7) !== m.slice(0, 7);
          const inRange = d >= selFrom && d <= selTo;
          const edge = d === selFrom || d === selTo;
          const cls = ['drp-day', outside && 'outside', inRange && 'in', edge && 'edge', d === today && 'today'].filter(Boolean).join(' ');
          return (
            <button
              type="button"
              key={d}
              className={cls}
              onClick={() => pick(d)}
              onMouseEnter={() => anchor && setHover(d)}
              aria-label={fmt(d)}
              aria-pressed={edge}
            >
              {Number(d.slice(8))}
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="drp" ref={box}>
      <button type="button" className="drp-field" onClick={toggle} aria-label={label} aria-expanded={open}>
        <span>{fmt(value.from)}</span>
        <span className="muted">→</span>
        <span>{fmt(value.to)}</span>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" />
        </svg>
      </button>
      {open && (
        <div className="drp-pop" role="dialog" aria-label="Choose dates">
          <ul className="drp-presets">
            {rangePresets(today).map((p) => (
              <li key={p.key}>
                <button type="button" className={preset?.key === p.key ? 'on' : ''} onClick={() => choose(p.from, p.to)}>{p.label}</button>
              </li>
            ))}
          </ul>
          <div className="drp-cal">
            <div className="drp-head">
              <span className="drp-nav">
                <button type="button" onClick={() => setLeft(addMonths(left, -12))} aria-label="Previous year">«</button>
                <button type="button" onClick={() => setLeft(addMonths(left, -1))} aria-label="Previous month">‹</button>
              </span>
              <strong>{monthTitle(left)}</strong>
              <strong>{monthTitle(addMonths(left, 1))}</strong>
              <span className="drp-nav">
                <button type="button" onClick={() => setLeft(addMonths(left, 1))} aria-label="Next month">›</button>
                <button type="button" onClick={() => setLeft(addMonths(left, 12))} aria-label="Next year">»</button>
              </span>
            </div>
            <div className="drp-months">
              {renderMonth(left)}
              {renderMonth(addMonths(left, 1))}
            </div>
            <p className="muted small drp-hint">{anchor ? `From ${fmt(anchor)} — now click the last day` : 'Click the first day, then the last day'}</p>
          </div>
        </div>
      )}
    </div>
  );
}
