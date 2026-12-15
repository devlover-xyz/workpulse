import { useRef, useState } from 'react';
import { Modal } from './ui.jsx';
import OverlapPreview from './OverlapPreview.jsx';

/**
 * Asks a manager before approving manual time that overlaps recorded time, with the same
 * before / after picture the member saw. `ask(entry, conflicts)` resolves true to replace.
 */
export function useApproveOverlap() {
  const [pending, setPending] = useState(null);
  const resolver = useRef(null);
  const ask = (entry, conflicts) => new Promise((resolve) => {
    resolver.current = resolve;
    setPending({ entry, conflicts });
  });
  const answer = (yes) => {
    resolver.current?.(yes);
    resolver.current = null;
    setPending(null);
  };
  const modal = pending && (
    <Modal title="Approve and replace overlapping time?" onClose={() => answer(false)}>
      <p className="small" style={{ marginTop: 0 }}>
        {pending.entry.user_name ? <b>{pending.entry.user_name}</b> : 'This member'} already has time recorded in this period.
        Approving this manual time replaces the overlapping part.
      </p>
      {pending.entry.note && <p className="small muted">Note: “{pending.entry.note}”</p>}
      <OverlapPreview start={Date.parse(pending.entry.start_at)} end={Date.parse(pending.entry.end_at)} conflicts={pending.conflicts} />
      <div className="modal-foot">
        <button type="button" className="btn ghost" onClick={() => answer(false)}>Cancel</button>
        <button type="button" className="btn primary" onClick={() => answer(true)}>Approve and replace</button>
      </div>
    </Modal>
  );
  return [ask, modal];
}
