import { useEffect, useState } from 'react';
import { PageHeader } from '../components/ui.jsx';

export default function Download() {
  const server = window.location.origin;
  const [latest, setLatest] = useState(null);
  useEffect(() => {
    fetch('/downloads/latest.json', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then(setLatest)
      .catch(() => setLatest(null));
  }, []);

  return (
    <>
      <PageHeader title="Desktop app" subtitle="Native macOS menu bar tracker (macOS 14 or newer)" />
      <section className="card prose">
        <h2>1. Download &amp; install</h2>
        {latest ? (
          <p>
            <a className="btn primary" href="/downloads/WorkPulse.zip" download>Download WorkPulse {latest.version} for Mac</a>{' '}
            <span className="muted small">build {latest.build}{latest.publishedAt ? ` · ${new Date(latest.publishedAt).toLocaleDateString()}` : ''}</span>
          </p>
        ) : (
          <p>
            <a className="btn primary" href="https://github.com/devlover-xyz/workpulse/releases/latest/download/WorkPulse.zip">Download WorkPulse for Mac</a>{' '}
            <span className="muted small">latest release on GitHub</span>
          </p>
        )}
        <p>Unzip and move <strong>WorkPulse.app</strong> to <em>Applications</em>, then open it. The app is not notarised by Apple, so the first time macOS blocks it: open <strong>System Settings → Privacy &amp; Security</strong> and click <strong>Open Anyway</strong>.</p>
        <p className="muted">Requires macOS 14 or newer on Apple silicon. On Windows or Linux, use this dashboard in the browser to add time manually.</p>
        {latest?.notes && <p className="muted">What's new: {latest.notes}</p>}
        <h2>2. Sign in</h2>
        <p>Click the WorkPulse icon in the menu bar and sign in with this server URL and your WorkPulse email/password:</p>
        <pre data-testid="server-url">{server}</pre>
        <h2>3. Track</h2>
        <ul>
          <li>Pick a project and press <strong>Start</strong>. The timer runs in the menu bar; closing the popover keeps tracking.</li>
          <li>Activity is measured from keyboard/mouse input once per second — keystrokes are never recorded.</li>
          <li>When you are away longer than the idle timeout you will be asked to keep or discard that time.</li>
          <li>No internet? Tracking continues offline and syncs automatically when you're back.</li>
          <li>Grant <em>Screen Recording</em> (screenshots) and <em>Automation</em> (browser domains) when macOS asks.</li>
        </ul>
        <h2>Updates</h2>
        <p>WorkPulse checks for updates automatically. When a new version is available a banner with <strong>Install &amp; Restart</strong> appears — updates are cryptographically signed and verified before installing.</p>
      </section>
    </>
  );
}
