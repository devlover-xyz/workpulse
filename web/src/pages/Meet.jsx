import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import '@livekit/components-styles';
import { LiveKitRoom, VideoConference, formatChatMessageLinks } from '@livekit/components-react';
import { PageHeader, ErrorBox, Empty, useProjects } from '../components/ui.jsx';
import { api } from '../lib/api.js';

// A Google-Meet-style meeting room, powered by the self-hosted LiveKit SFU. Screen share, webcam,
// mic, participant grid and chat all come from LiveKit's prebuilt <VideoConference>. A mixed
// Mac/Windows team joins the same room: Mac users through the native app, everyone else here.
export default function Meet() {
  const [projects] = useProjects();
  const [params, setParams] = useSearchParams();
  const [config, setConfig] = useState(undefined); // undefined = loading
  const [conn, setConn] = useState(null); // { url, token, title } once joined
  const [room, setRoom] = useState('');
  const [error, setError] = useState(null);
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    api('/meet/config').then(setConfig).catch(() => setConfig({ enabled: false }));
  }, []);

  // Deep link / shared link: /meet?project=<id> or /meet?room=<name> joins straight away.
  const auto = useRef(false);
  useEffect(() => {
    if (auto.current || config === undefined || !config.enabled) return;
    const project = params.get('project');
    const roomName = params.get('room');
    if (project) { auto.current = true; join({ project }); }
    else if (roomName) { auto.current = true; setRoom(roomName); join({ room: roomName }); }
  }, [config]); // eslint-disable-line react-hooks/exhaustive-deps

  async function join(payload) {
    setError(null);
    setJoining(true);
    try {
      const res = await api('/meet/token', { method: 'POST', body: payload });
      setConn({ url: res.url, token: res.token, title: res.title });
    } catch (e) {
      setError(e.message);
    } finally {
      setJoining(false);
    }
  }

  function leave() {
    setConn(null);
    // Drop any ?project=/?room= so a leave doesn't immediately rejoin.
    if (params.get('project') || params.get('room')) setParams({}, { replace: true });
    auto.current = true; // don't auto-rejoin after an intentional leave
  }

  // In a call: hand the whole area to LiveKit's conference UI.
  if (conn) {
    return (
      <div className="meet-live" data-lk-theme="default">
        <LiveKitRoom
          serverUrl={conn.url}
          token={conn.token}
          connect
          video
          audio
          onDisconnected={leave}
          onError={(e) => setError(e.message)}
          style={{ height: '100%' }}
        >
          <VideoConference chatMessageFormatter={formatChatMessageLinks} />
        </LiveKitRoom>
      </div>
    );
  }

  return (
    <div>
      <PageHeader title="Meetings" subtitle="Video calls with screen share, webcam and mic — for your team on any device." />

      {config === undefined ? (
        <div className="muted">Loading…</div>
      ) : !config.enabled ? (
        <div className="card">
          <Empty>
            Meetings are not enabled on this server yet. An administrator can turn them on by setting
            {' '}<code>LIVEKIT_URL</code>, <code>LIVEKIT_API_KEY</code> and <code>LIVEKIT_API_SECRET</code>,
            then starting the LiveKit service (<code>docker compose --profile meet up -d</code>).
          </Empty>
        </div>
      ) : (
        <>
          <ErrorBox error={error} />

          <div className="card meet-lobby">
            <h3>Start an instant meeting</h3>
            <p className="muted small">Give it a name your teammates can recognise, then share the room name or the page link.</p>
            <form
              className="meet-adhoc"
              onSubmit={(e) => { e.preventDefault(); join({ room: room.trim() || 'general' }); }}
            >
              <input
                type="text"
                aria-label="Room name"
                placeholder="e.g. Daily standup"
                value={room}
                onChange={(e) => setRoom(e.target.value)}
                maxLength={80}
              />
              <button type="submit" className="btn primary" disabled={joining}>
                {joining ? 'Joining…' : 'Start / Join'}
              </button>
            </form>
          </div>

          <div className="card">
            <h3>Project rooms</h3>
            <p className="muted small">Each project has a standing room — anyone on the team can hop in.</p>
            {projects.length === 0 ? (
              <Empty>No projects yet.</Empty>
            ) : (
              <div className="meet-rooms">
                {projects.map((p) => (
                  <button
                    key={p.id}
                    className="meet-room-card"
                    onClick={() => join({ project: p.id })}
                    disabled={joining}
                  >
                    <span className="meet-room-dot" style={{ background: p.color || '#4f46e5' }} />
                    <span className="meet-room-name">{p.name}</span>
                    <span className="meet-room-go" aria-hidden>Join →</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
