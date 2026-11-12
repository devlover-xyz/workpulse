import { useState } from 'react';
import { api, qs } from '../lib/api.js';
import { presets, range, fmtDuration } from '../lib/time.js';
import { Empty, ErrorBox, MemberSelect, PageHeader, RangePicker, useAsync } from '../components/ui.jsx';

function UsageList({ title, rows, labelKey, testId }) {
  const total = rows.reduce((t, r) => t + r.seconds, 0) || 1;
  return (
    <section className="card">
      <h2>{title}</h2>
      {rows.length === 0 ? <Empty>Nothing recorded in this period.</Empty> : (
        <ul className="bars" data-testid={testId}>
          {rows.map((r) => (
            <li key={r[labelKey]}>
              <div className="bar-label">
                <span>{r[labelKey]}</span>
                <span>{fmtDuration(r.seconds)} <span className="muted small">· {Math.round((100 * r.seconds) / total)}%</span></span>
              </div>
              <div className="bar"><div style={{ width: `${(100 * r.seconds) / rows[0].seconds}%` }} /></div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function Apps() {
  const [period, setPeriod] = useState(() => { const w = presets().week; return { from: w.from, to: w.to }; });
  const [userId, setUserId] = useState('');
  const { data, error } = useAsync(() => api(`/reports/apps${qs({ ...range(period.from, period.to), user_id: userId })}`), [period, userId]);
  return (
    <>
      <PageHeader title="Apps & Websites" subtitle="Where tracked time was spent. Only app names and domains are stored — never page content or keystrokes." />
      <div className="filters card">
        <RangePicker value={period} onChange={setPeriod} />
        <MemberSelect value={userId} onChange={setUserId} allowAll />
      </div>
      <ErrorBox error={error} />
      {data && (
        <div className="grid-2">
          <UsageList title="Applications" rows={data.apps} labelKey="app" testId="apps-list" />
          <UsageList title="Websites" rows={data.websites} labelKey="domain" testId="websites-list" />
        </div>
      )}
    </>
  );
}
