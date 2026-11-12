const pad = (n) => String(n).padStart(2, '0');

export const tz = () => new Date().getTimezoneOffset();

export function localDateStr(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parseLocalDate(str) {
  const [y, m, d] = str.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(str, n) {
  const d = parseLocalDate(str);
  d.setDate(d.getDate() + n);
  return localDateStr(d);
}

/** [from, to) covering the local days fromDate..toDate inclusive, as ISO strings. */
export function range(fromDate, toDate = fromDate) {
  return { from: parseLocalDate(fromDate).toISOString(), to: parseLocalDate(addDays(toDate, 1)).toISOString() };
}

export function weekStart(str = localDateStr()) {
  const d = parseLocalDate(str);
  const day = (d.getDay() + 6) % 7; // Monday = 0
  return addDays(str, -day);
}

export function monthStart(str = localDateStr()) {
  return `${str.slice(0, 7)}-01`;
}

export function monthEnd(str = localDateStr()) {
  const d = parseLocalDate(monthStart(str));
  d.setMonth(d.getMonth() + 1);
  d.setDate(0);
  return localDateStr(d);
}

export function presets() {
  const today = localDateStr();
  const ws = weekStart(today);
  const lastMonth = addDays(monthStart(today), -1);
  return {
    today: { label: 'Today', from: today, to: today },
    week: { label: 'This week', from: ws, to: addDays(ws, 6) },
    lastWeek: { label: 'Last week', from: addDays(ws, -7), to: addDays(ws, -1) },
    month: { label: 'This month', from: monthStart(today), to: monthEnd(today) },
    lastMonth: { label: 'Last month', from: monthStart(lastMonth), to: lastMonth },
  };
}

export function fmtDuration(seconds) {
  const s = Math.max(0, Math.round(seconds || 0));
  return `${Math.floor(s / 3600)}h ${pad(Math.floor((s % 3600) / 60))}m`;
}

export const fmtHours = (seconds) => ((seconds || 0) / 3600).toFixed(2);

export function fmtTime(iso) {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function fmtDate(str) {
  return parseLocalDate(str).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
}

export function fmtMoney(n, currency = 'USD') {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(n || 0);
  } catch {
    return `${currency} ${(n || 0).toFixed(2)}`;
  }
}

export function timeAgo(iso) {
  if (!iso) return 'never';
  const mins = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  if (mins < 1440) return `${Math.round(mins / 60)} h ago`;
  return `${Math.round(mins / 1440)} d ago`;
}

export function activityClass(pct) {
  if (pct === null || pct === undefined) return 'act-none';
  if (pct < 30) return 'act-low';
  if (pct < 60) return 'act-mid';
  return 'act-high';
}
