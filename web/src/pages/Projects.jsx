import { useState } from 'react';
import { api } from '../lib/api.js';
import { Badge, ErrorBox, PageHeader, useProjects } from '../components/ui.jsx';

const COLORS = ['#4f46e5', '#16a34a', '#dc2626', '#ea580c', '#0891b2', '#9333ea', '#ca8a04', '#db2777'];

export default function Projects() {
  const [projects, reload] = useProjects(true);
  const [form, setForm] = useState({ name: '', client: '', color: COLORS[1] });
  const [error, setError] = useState(null);

  async function run(fn) {
    setError(null);
    try { await fn(); reload(); } catch (err) { setError(err.message); }
  }

  const add = (e) => {
    e.preventDefault();
    run(async () => {
      await api('/projects', { method: 'POST', body: { name: form.name, client: form.client || null, color: form.color } });
      setForm({ name: '', client: '', color: COLORS[(COLORS.indexOf(form.color) + 1) % COLORS.length] });
    });
  };

  return (
    <>
      <PageHeader title="Projects" subtitle="Members pick a project in the desktop app before they start tracking" />
      <ErrorBox error={error} />
      <form className="card inline-form" onSubmit={add} aria-label="New project">
        <input required placeholder="Project name" aria-label="Project name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <input placeholder="Client (optional)" aria-label="Client" value={form.client} onChange={(e) => setForm({ ...form, client: e.target.value })} />
        <div className="swatches" role="radiogroup" aria-label="Color">
          {COLORS.map((c) => (
            <button type="button" key={c} role="radio" aria-checked={form.color === c} aria-label={c} className={`swatch ${form.color === c ? 'on' : ''}`} style={{ background: c }} onClick={() => setForm({ ...form, color: c })} />
          ))}
        </div>
        <button className="btn primary">Add project</button>
      </form>
      <section className="card">
        <table className="table" aria-label="Projects">
          <thead><tr><th>Project</th><th>Client</th><th>Status</th><th /></tr></thead>
          <tbody>
            {projects.map((p) => (
              <tr key={p.id} className={p.archived ? 'inactive' : ''}>
                <td><span className="dot" style={{ background: p.color }} /><strong>{p.name}</strong></td>
                <td>{p.client || <span className="muted">—</span>}</td>
                <td>{p.archived ? <Badge>archived</Badge> : <Badge tone="green">active</Badge>}</td>
                <td className="actions">
                  <button className="btn small ghost" onClick={() => run(() => api(`/projects/${p.id}`, { method: 'PATCH', body: { archived: !p.archived } }))}>
                    {p.archived ? 'Restore' : 'Archive'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
