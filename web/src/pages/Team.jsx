import { useState } from 'react';
import { useSession } from '../App.jsx';
import { api } from '../lib/api.js';
import { fmtMoney, timeAgo } from '../lib/time.js';
import { Badge, ErrorBox, Modal, PageHeader, useAsync } from '../components/ui.jsx';

export default function Team() {
  const { user, isOwner, org } = useSession();
  const { data, error, reload } = useAsync(() => api('/members'), []);
  const [editing, setEditing] = useState(null); // {} = new member
  const [actionError, setActionError] = useState(null);

  async function toggleActive(m) {
    setActionError(null);
    try { await api(`/members/${m.id}`, { method: 'PATCH', body: { active: !m.active } }); reload(); } catch (err) { setActionError(err.message); }
  }

  const canEdit = (m) => m.id === user.id || (m.role === 'member') || (isOwner && m.role !== 'owner');
  return (
    <>
      <PageHeader title="Team" subtitle="Members, roles, hourly rates and weekly limits">
        <button className="btn primary" onClick={() => setEditing({})}>+ Add member</button>
      </PageHeader>
      <ErrorBox error={error || actionError} />
      <section className="card">
        <table className="table" aria-label="Members">
          <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Hourly rate</th><th>Weekly limit</th><th>Last seen</th><th>Status</th><th /></tr></thead>
          <tbody>
            {(data || []).map((m) => (
              <tr key={m.id} className={m.active ? '' : 'inactive'}>
                <td><strong>{m.name}</strong></td>
                <td>{m.email}</td>
                <td><Badge tone={m.role === 'owner' ? 'blue' : m.role === 'manager' ? 'amber' : 'gray'}>{m.role}</Badge></td>
                <td>{fmtMoney(m.hourly_rate, org.settings.currency)}</td>
                <td>{m.weekly_limit_hours ? `${m.weekly_limit_hours} h` : <span className="muted">org default ({org.settings.weeklyLimitHours} h)</span>}</td>
                <td className="muted">{timeAgo(m.last_seen_at)}</td>
                <td>{m.active ? <Badge tone="green">active</Badge> : <Badge tone="red">deactivated</Badge>}</td>
                <td className="actions">
                  {canEdit(m) && <button className="btn small" onClick={() => setEditing(m)}>Edit</button>}
                  {m.role !== 'owner' && m.id !== user.id && canEdit(m) && (
                    <button className="btn small ghost" onClick={() => toggleActive(m)}>{m.active ? 'Deactivate' : 'Reactivate'}</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {editing && <MemberModal member={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
    </>
  );
}

function MemberModal({ member, onClose, onSaved }) {
  const { isOwner } = useSession();
  const isNew = !member.id;
  const [form, setForm] = useState({
    name: member.name || '', email: member.email || '', password: '', role: member.role || 'member',
    hourly_rate: member.hourly_rate ?? 0, weekly_limit_hours: member.weekly_limit_hours ?? '',
  });
  const [error, setError] = useState(null);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setError(null);
    const body = {
      name: form.name,
      hourly_rate: Number(form.hourly_rate),
      weekly_limit_hours: form.weekly_limit_hours === '' ? null : Number(form.weekly_limit_hours),
    };
    if (isNew) Object.assign(body, { email: form.email, password: form.password, role: form.role });
    else {
      if (form.password) body.password = form.password;
      if (isOwner && member.role !== 'owner' && form.role !== member.role) body.role = form.role;
    }
    try {
      await api(isNew ? '/members' : `/members/${member.id}`, { method: isNew ? 'POST' : 'PATCH', body });
      onSaved();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <Modal title={isNew ? 'Add member' : `Edit ${member.name}`} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <ErrorBox error={error} />
        <label>Full name<input required value={form.name} onChange={set('name')} /></label>
        {isNew && <label>Email<input type="email" required value={form.email} onChange={set('email')} /></label>}
        <label>{isNew ? 'Temporary password' : 'New password (optional)'}
          <input type="password" minLength={8} required={isNew} value={form.password} onChange={set('password')} autoComplete="new-password" />
        </label>
        {member.role !== 'owner' && (
          <label>Role
            <select value={form.role} onChange={set('role')} disabled={!isNew && !isOwner}>
              <option value="member">Member</option>
              {isOwner && <option value="manager">Manager</option>}
            </select>
          </label>
        )}
        <div className="form-row">
          <label>Hourly rate<input type="number" min="0" step="0.01" value={form.hourly_rate} onChange={set('hourly_rate')} /></label>
          <label>Weekly limit (h)<input type="number" min="1" max="168" placeholder="Org default" value={form.weekly_limit_hours} onChange={set('weekly_limit_hours')} /></label>
        </div>
        {isNew && <p className="muted small">Share the email and temporary password with the member so they can sign in to the desktop app and dashboard.</p>}
        <div className="modal-foot">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary">{isNew ? 'Add member' : 'Save changes'}</button>
        </div>
      </form>
    </Modal>
  );
}
