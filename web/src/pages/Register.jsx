import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api.js';
import { ErrorBox } from '../components/ui.jsx';

export default function Register({ onSignIn }) {
  const [form, setForm] = useState({ orgName: '', name: '', email: '', password: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onSignIn(await api('/auth/register', { method: 'POST', body: form }));
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <div className="auth-page">
      <form className="auth-card" onSubmit={submit}>
        <div className="brand big"><img className="logo" src="/icon.svg" alt="" /> WorkPulse</div>
        <h1>Create your workspace</h1>
        <p className="muted">You will be the owner. Invite your team afterwards.</p>
        <ErrorBox error={error} />
        <label>Company / team name<input required value={form.orgName} onChange={set('orgName')} /></label>
        <label>Your name<input required autoComplete="name" value={form.name} onChange={set('name')} /></label>
        <label>Work email<input type="email" required autoComplete="username" value={form.email} onChange={set('email')} /></label>
        <label>Password<input type="password" required minLength={8} autoComplete="new-password" value={form.password} onChange={set('password')} /></label>
        <button className="btn primary" disabled={busy}>{busy ? 'Creating…' : 'Create workspace'}</button>
        <p className="muted small">Already have an account? <Link to="/login">Sign in</Link></p>
      </form>
    </div>
  );
}
