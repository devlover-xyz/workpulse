import { Link } from 'react-router-dom';
import { useSession } from '../App.jsx';
import { api } from '../lib/api.js';
import { Empty, ErrorBox, PageHeader, useAsync } from '../components/ui.jsx';

export default function Boards() {
  const { isManager } = useSession();
  const { data, error } = useAsync(() => api('/boards'), []);
  return (
    <>
      <PageHeader title="Boards" subtitle="One task board per project: lists, cards, checklists and due dates">
        {isManager && <Link className="btn" to="/projects">Manage projects</Link>}
      </PageHeader>
      <ErrorBox error={error} />
      {!data ? <div className="muted">Loading…</div> : data.length === 0 ? (
        <section className="card"><Empty>No projects yet. {isManager ? 'Create a project to get its board.' : 'Ask a manager to create a project.'}</Empty></section>
      ) : (
        <div className="board-grid" role="list" aria-label="Boards">
          {data.map((b) => (
            <Link key={b.id} to={`/boards/${b.id}`} className="board-tile" role="listitem" style={{ '--tile': b.color }}>
              <div className="board-tile-name">{b.name}</div>
              {b.client && <div className="muted small">{b.client}</div>}
              <div className="board-tile-stats small">
                <span>{b.cards} card{b.cards === 1 ? '' : 's'}</span>
                {b.mine > 0 && <span className="mine">{b.mine} assigned to you</span>}
                {b.overdue > 0 && <span className="overdue">{b.overdue} overdue</span>}
              </div>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
