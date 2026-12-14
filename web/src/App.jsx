import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useState } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { api, auth } from './lib/api.js';
import Layout from './components/Layout.jsx';
import Login from './pages/Login.jsx';
import Register from './pages/Register.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Timeline from './pages/Timeline.jsx';
import Timesheets from './pages/Timesheets.jsx';
import Boards from './pages/Boards.jsx';
import Board from './pages/Board.jsx';
import Reports from './pages/Reports.jsx';
import Apps from './pages/Apps.jsx';
import Team from './pages/Team.jsx';
import Projects from './pages/Projects.jsx';
import Settings from './pages/Settings.jsx';
import Download from './pages/Download.jsx';

// The meeting page pulls in the LiveKit SDK (~1 MB), so load it only when someone opens it.
const Meet = lazy(() => import('./pages/Meet.jsx'));

const SessionContext = createContext(null);
export const useSession = () => useContext(SessionContext);

export default function App() {
  const [session, setSession] = useState(undefined); // undefined = loading, null = signed out

  const refresh = useCallback(async () => {
    if (!auth.token) return setSession(null);
    try {
      setSession(await api('/me'));
    } catch {
      setSession(null);
    }
  }, []);

  useEffect(() => {
    refresh();
    const onLogout = () => setSession(null);
    window.addEventListener('workpulse:logout', onLogout);
    return () => window.removeEventListener('workpulse:logout', onLogout);
  }, [refresh]);

  const signIn = (data) => {
    auth.set(data.token);
    setSession({ user: data.user, org: data.org });
  };
  const signOut = () => {
    auth.clear();
    setSession(null);
  };

  if (session === undefined) return <div className="center muted">Loading…</div>;

  const isManager = session && ['owner', 'manager'].includes(session.user.role);
  const isOwner = session?.user.role === 'owner';

  return (
    <SessionContext.Provider value={{ ...session, isManager, isOwner, signOut, refresh, setSession }}>
      <Routes>
        {!session ? (
          <>
            <Route path="/login" element={<Login onSignIn={signIn} />} />
            <Route path="/register" element={<Register onSignIn={signIn} />} />
            <Route path="*" element={<Navigate to="/login" replace />} />
          </>
        ) : (
          <Route element={<Layout />}>
            <Route path="/" element={<Dashboard />} />
            <Route path="/timeline" element={<Timeline />} />
            <Route path="/timesheets" element={<Timesheets />} />
            <Route path="/boards" element={<Boards />} />
            <Route path="/boards/:projectId" element={<Board />} />
            <Route path="/reports" element={<Reports />} />
            <Route path="/apps" element={<Apps />} />
            <Route path="/meet" element={<Suspense fallback={<div className="center muted">Loading…</div>}><Meet /></Suspense>} />
            {isManager && <Route path="/team" element={<Team />} />}
            {isManager && <Route path="/projects" element={<Projects />} />}
            {isOwner && <Route path="/settings" element={<Settings />} />}
            <Route path="/download" element={<Download />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        )}
      </Routes>
    </SessionContext.Provider>
  );
}
