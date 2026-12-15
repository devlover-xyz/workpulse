import { overlapPlan } from '../lib/overlap.js';
import { fmtDuration, fmtTime } from '../lib/time.js';

const iso = (ms) => new Date(ms).toISOString();
const range = (s, e) => `${fmtTime(iso(s))}–${fmtTime(iso(e))}`;
const kindLabel = (source) => (source === 'tracker' ? 'tracked' : source === 'new' ? 'your manual time' : 'manual');

/**
 * Before / after picture of manual time that overlaps existing entries: two bars on the same time
 * scale, then what happens to each entry in words, and the total.
 */
export default function OverlapPreview({ start, end, conflicts, pendingApproval = false }) {
  const plan = overlapPlan(start, end, conflicts);
  const span = plan.to - plan.from || 1;
  const pos = (s, e) => ({ left: `${((s - plan.from) / span) * 100}%`, width: `${((e - s) / span) * 100}%` });
  // Only label a bar when the time range fits in it; the list below always has the times.
  const label = (s, e) => ((e - s) / span >= 0.4 ? range(s, e) : '');

  // Whole hours inside the span, as scale marks (only when there are a few).
  const ticks = [];
  const hour = 3600000;
  for (let t = Math.ceil(plan.from / hour) * hour; t < plan.to; t += hour) ticks.push(t);

  return (
    <div className="overlap" data-testid="overlap-preview">
      <div className="overlap-chart" role="img" aria-label={`Before: ${plan.changes.map((c) => range(c.s, c.e)).join(', ')}. After: ${plan.after.map((a) => range(a.s, a.e)).join(', ')}.`}>
        <span className="overlap-label">Now</span>
        <div className="overlap-track">
          {plan.changes.map((c) => (
            <div key={c.id} className={`overlap-seg ${c.source}`} style={pos(c.s, c.e)} title={`${range(c.s, c.e)} ${kindLabel(c.source)}`} />
          ))}
          {plan.changes.map((c) => (
            <div key={`x${c.id}`} className="overlap-seg replaced" style={pos(c.replaced.s, c.replaced.e)} title={`${range(c.replaced.s, c.replaced.e)} is replaced`} />
          ))}
          {/* Labels on top of the hatching, so they stay readable. */}
          {plan.changes.map((c) => (
            <div key={`l${c.id}`} className="overlap-seg text" style={pos(c.s, c.e)} aria-hidden="true">{label(c.s, c.e)}</div>
          ))}
        </div>
        <span className="overlap-label">After saving</span>
        <div className="overlap-track">
          {plan.after.map((a) => (
            <div key={`${a.s}-${a.source}`} className={`overlap-seg ${a.source}`} style={pos(a.s, a.e)} title={`${range(a.s, a.e)} ${kindLabel(a.source)}`}>
              {label(a.s, a.e)}
            </div>
          ))}
        </div>
        <span />
        <div className="overlap-scale">
          <span style={{ left: 0 }}>{fmtTime(iso(plan.from))}</span>
          {ticks.length <= 6 && ticks.map((t) => {
            const at = (t - plan.from) / span;
            return at > 0.12 && at < 0.88 ? <span key={t} style={{ left: `${at * 100}%` }} className="mid">{fmtTime(iso(t))}</span> : null;
          })}
          <span style={{ right: 0 }}>{fmtTime(iso(plan.to))}</span>
        </div>
      </div>

      <div className="overlap-legend small muted">
        <span><i className="tracker" /> Tracked</span>
        <span><i className="manual" /> Manual</span>
        <span><i className="new" /> Your manual time</span>
        <span><i className="replaced" /> Replaced</span>
      </div>

      <ul className="overlap-list small">
        {plan.changes.map((c) => (
          <li key={c.id}>
            <b>{range(c.s, c.e)}</b> {kindLabel(c.source)}{c.project_name ? ` · ${c.project_name}` : ''}{c.status === 'pending' ? ' · pending' : ''}
            {' → '}
            {c.result === 'removed' && <span>removed (fully covered by the new time)</span>}
            {c.result === 'trimmed' && <span>keeps <b>{range(c.keep[0].s, c.keep[0].e)}</b></span>}
            {c.result === 'split' && <span>split into <b>{range(c.keep[0].s, c.keep[0].e)}</b> and <b>{range(c.keep[1].s, c.keep[1].e)}</b></span>}
          </li>
        ))}
        <li>
          <b>{range(start, end)}</b> your manual time → added
        </li>
      </ul>
      <p className="small overlap-total">
        Total for this period: <b>{fmtDuration((plan.beforeMs) / 1000)}</b> now → <b>{fmtDuration(plan.afterMs / 1000)}</b> after saving.
        The {fmtDuration(plan.replacedMs / 1000)} that overlaps is counted once, as manual time.
        {pendingApproval && ' Nothing changes until your manager approves.'}
      </p>
    </div>
  );
}
