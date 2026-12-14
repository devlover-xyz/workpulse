import { NavLink, Outlet } from 'react-router-dom';
import { useSession } from '../App.jsx';

const NAV = [
  { to: '/', label: 'Dashboard', icon: '▦', end: true },
  { to: '/timeline', label: 'Timeline', icon: '◷' },
  { to: '/timesheets', label: 'Timesheets', icon: '☰' },
  { to: '/boards', label: 'Boards', icon: '▥' },
  { to: '/meet', label: 'Meetings', icon: '◎' },
  { to: '/reports', label: 'Reports', icon: '▤' },
  { to: '/apps', label: 'Apps & Websites', icon: '◫' },
  { to: '/team', label: 'Team', icon: '◍', manager: true },
  { to: '/projects', label: 'Projects', icon: '◆', manager: true },
  { to: '/settings', label: 'Settings', icon: '⚙', owner: true },
  { to: '/download', label: 'Desktop app', icon: '⇩' },
];

export default function Layout() {
  const { user, org, isManager, isOwner, signOut } = useSession();
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand"><img className="logo" src="/icon.svg" alt="" /> WorkPulse</div>
        <div className="org-name">{org.name}</div>
        <nav aria-label="Main">
          {NAV.filter((n) => (!n.manager || isManager) && (!n.owner || isOwner)).map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => (isActive ? 'active' : '')}>
              <span className="nav-icon" aria-hidden>{n.icon}</span>{n.label}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className="user-chip">
            <div className="avatar">{user.name.slice(0, 1).toUpperCase()}</div>
            <div>
              <div className="user-name">{user.name}</div>
              <div className="muted small" data-testid="role">{user.role}</div>
            </div>
          </div>
          <button className="btn ghost" onClick={signOut}>Sign out</button>
        </div>
      </aside>
      <main className="content">
        <Outlet />
      </main>
    </div>
  );
}
