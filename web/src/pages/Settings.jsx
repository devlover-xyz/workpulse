import { useState } from 'react';
import { useSession } from '../App.jsx';
import { api } from '../lib/api.js';
import { ErrorBox, Modal, PageHeader } from '../components/ui.jsx';

function Toggle({ label, hint, checked, onChange }) {
  return (
    <label className="toggle-row">
      <div><div>{label}</div>{hint && <div className="muted small">{hint}</div>}</div>
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-label={label} />
    </label>
  );
}

const BLUR_LEVELS = [
  { value: 'none', label: 'Off', hint: 'Sharp screenshots — everything readable', px: 0 },
  { value: 'light', label: 'Light', hint: 'Apps, windows and headings recognisable; small text fuzzy', px: 1.7 },
  { value: 'medium', label: 'Medium', hint: 'Layout and apps visible, text unreadable (recommended)', px: 3.2 },
  { value: 'strong', label: 'Strong', hint: 'Only colours and shapes — maximum privacy', px: 9 },
];

/**
 * A fake desktop rendered in HTML. Blur radii are scaled to the preview's 7px text so each level
 * looks like a real 1280px screenshot blurred by the desktop app (sigma ≈ 0.25 / 0.7 / 1.8 × text height).
 */
function ScreenPreview({ blurPx }) {
  return (
    <div className="blur-preview" aria-hidden>
      <div className="bp-screen" style={{ filter: blurPx ? `blur(${blurPx}px)` : 'none' }}>
        <div className="bp-bar"><span /><span /><span /><b>main.swift — WorkPulse</b></div>
        <div className="bp-body">
          <div className="bp-side">{['Sources', 'Tracker.swift', 'Views.swift', 'Tests'].map((t) => <i key={t}>{t}</i>)}</div>
          <div className="bp-code">
            <p><em>func</em> start(_ project: String) {'{'}</p>
            <p>&nbsp;&nbsp;entry = Entry(id: uuid())</p>
            <p>&nbsp;&nbsp;scheduleScreenshot(now)</p>
            <p>&nbsp;&nbsp;<em>let</em> total = 42 * 60</p>
            <p>{'}'}</p>
            <p className="bp-chat">Budi: meeting jam 3 ya?</p>
          </div>
        </div>
      </div>
    </div>
  );
}

function BlurPicker({ value, onChange }) {
  return (
    <div className="blur-picker" role="radiogroup" aria-label="Screenshot blur">
      {BLUR_LEVELS.map((l) => (
        <label key={l.value} className={`blur-option ${value === l.value ? 'on' : ''}`}>
          <input type="radio" name="blur" value={l.value} checked={value === l.value} onChange={() => onChange(l.value)} aria-label={`${l.label} blur`} />
          <ScreenPreview blurPx={l.px} />
          <strong>{l.label}</strong>
          <span className="muted small">{l.hint}</span>
        </label>
      ))}
    </div>
  );
}

function NumberRow({ label, hint, value, min, max, onChange }) {
  return (
    <label className="toggle-row">
      <div><div>{label}</div>{hint && <div className="muted small">{hint}</div>}</div>
      <input type="number" className="num" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} aria-label={label} />
    </label>
  );
}

function DeleteOrgModal({ orgName, onClose, onDeleted }) {
  const [confirmName, setConfirmName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/org', { method: 'DELETE', body: { confirm_name: confirmName, password } });
      onDeleted();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <Modal title="Delete organization" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <p>
          This permanently deletes <strong>{orgName}</strong> with every member account, project, time entry,
          activity record and screenshot. Desktop apps will be signed out. This cannot be undone.
        </p>
        <ErrorBox error={error} />
        <label>
          Type <strong>{orgName}</strong> to confirm
          <input value={confirmName} onChange={(e) => setConfirmName(e.target.value)} aria-label="Organization name to confirm" autoComplete="off" required />
        </label>
        <label>
          Your password
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} aria-label="Your password" autoComplete="current-password" required />
        </label>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn danger" disabled={busy || confirmName !== orgName || !password}>
            {busy ? 'Deleting…' : 'Delete organization permanently'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export default function Settings() {
  const { org, setSession, user, signOut } = useSession();
  const [deleting, setDeleting] = useState(false);
  const [name, setName] = useState(org.name);
  const [s, setS] = useState(org.settings);
  const [msg, setMsg] = useState(null);
  const [error, setError] = useState(null);
  const set = (k) => (v) => setS({ ...s, [k]: v });

  async function save(e) {
    e.preventDefault();
    setError(null);
    setMsg(null);
    try {
      const { blurScreenshots, ...settings } = s; // derived on the server from screenshotBlur
      const updated = await api('/org', { method: 'PATCH', body: { name, settings } });
      setSession((cur) => ({ ...cur, user, org: updated }));
      setMsg('Settings saved. Desktop apps pick them up within a minute.');
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <>
      <PageHeader title="Settings" subtitle="Tracking and privacy policy for your whole organization" />
      <form className="settings" onSubmit={save}>
        <ErrorBox error={error} />
        {msg && <div className="alert success" role="status">{msg}</div>}
        <section className="card">
          <h2>Organization</h2>
          <label className="toggle-row"><div>Name</div><input value={name} onChange={(e) => setName(e.target.value)} aria-label="Organization name" required /></label>
          <label className="toggle-row"><div>Currency</div>
            <select value={s.currency} onChange={(e) => set('currency')(e.target.value)} aria-label="Currency">
              {['USD', 'EUR', 'GBP', 'IDR', 'SGD', 'MYR', 'AUD', 'JPY'].map((c) => <option key={c}>{c}</option>)}
            </select>
          </label>
          <NumberRow label="Default weekly limit (hours)" hint="Members above the limit are flagged on the dashboard" value={s.weeklyLimitHours} min={1} max={168} onChange={set('weeklyLimitHours')} />
        </section>
        <section className="card">
          <h2>Screenshots</h2>
          <Toggle label="Capture screenshots" hint="Taken at a random moment in each interval" checked={s.screenshotsEnabled} onChange={set('screenshotsEnabled')} />
          <NumberRow label="Screenshot interval (minutes)" value={s.screenshotIntervalMin} min={1} max={60} onChange={set('screenshotIntervalMin')} />
          <div className="toggle-row column">
            <div>
              <div>Blur level</div>
              <div className="muted small">Blurring happens on the employee's computer — the sharp image never leaves it. Applies to new screenshots.</div>
            </div>
            <BlurPicker value={s.screenshotBlur} onChange={set('screenshotBlur')} />
          </div>
        </section>
        <section className="card">
          <h2>Activity &amp; idle</h2>
          <NumberRow label="Idle timeout (minutes)" hint="After this long without keyboard/mouse input the member is asked to keep or discard the time" value={s.idleTimeoutMin} min={1} max={60} onChange={set('idleTimeoutMin')} />
          <Toggle label="Track applications" checked={s.trackApps} onChange={set('trackApps')} />
          <Toggle label="Track website domains" hint="Only the domain (e.g. github.com) is stored" checked={s.trackUrls} onChange={set('trackUrls')} />
        </section>
        <section className="card">
          <h2>Manual time</h2>
          <Toggle label="Require approval for manual time" hint="On: members' manual entries count only after a manager or owner approves them. Off: they are approved automatically." checked={s.manualTimeApproval} onChange={set('manualTimeApproval')} />
        </section>
        <div><button className="btn primary">Save settings</button></div>
      </form>
      <section className="card danger-zone settings">
        <h2>Danger zone</h2>
        <div className="toggle-row">
          <div>
            <div>Delete organization</div>
            <div className="muted small">Permanently removes the organization, all member accounts and all tracked data.</div>
          </div>
          <button type="button" className="btn danger" onClick={() => setDeleting(true)}>Delete organization…</button>
        </div>
      </section>
      {deleting && <DeleteOrgModal orgName={org.name} onClose={() => setDeleting(false)} onDeleted={signOut} />}
    </>
  );
}
