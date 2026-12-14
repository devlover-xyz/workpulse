import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import '@livekit/components-styles';
import {
  LiveKitRoom, RoomAudioRenderer, VideoTrack, Chat,
  useTracks, useLocalParticipant, useRoomContext, useIsSpeaking, useTrackMutedIndicator, useParticipants,
  isTrackReference,
} from '@livekit/components-react';
import { Track } from 'livekit-client';
import { PageHeader, ErrorBox, Empty, useProjects } from '../components/ui.jsx';
import { MeetIcon } from '../components/MeetIcons.jsx';
import { api } from '../lib/api.js';

// Meetings on the self-hosted LiveKit SFU, laid out like Google Meet: a dark stage of tiles that
// always fits the window, a presentation view when someone shares their screen, and one control bar
// at the bottom. The macOS app (desktop/Sources/WorkPulse/MeetView.swift) mirrors this layout, the
// colours and the icons, and both join the same rooms.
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
    auto.current = true;
  }

  if (conn) {
    return (
      <div className="gm">
        {/* Join with the mic on and the camera off, like the desktop app. */}
        <LiveKitRoom serverUrl={conn.url} token={conn.token} connect audio video={false}
          onDisconnected={leave} onError={(e) => setError(e.message)} className="gm-room">
          <RoomAudioRenderer />
          <Call title={conn.title || 'Meeting'} error={error} />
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
        <div className="gm-lobby">
          <ErrorBox error={error} />
          <div className="card">
            <h3>New meeting</h3>
            <p className="muted small">Name the room, then share the name with your teammates.</p>
            <form className="gm-new" onSubmit={(e) => { e.preventDefault(); join({ room: room.trim() || 'general' }); }}>
              <input type="text" aria-label="Room name" placeholder="e.g. Daily standup" value={room}
                onChange={(e) => setRoom(e.target.value)} maxLength={80} />
              <button type="submit" className="btn primary gm-join" disabled={joining}>
                <MeetIcon name="camera" size={18} />{joining ? 'Joining…' : 'Start / Join'}
              </button>
            </form>
          </div>

          <div className="card">
            <h3>Project rooms</h3>
            <p className="muted small">Each project has a standing room — anyone on the team can hop in.</p>
            {projects.length === 0 ? <Empty>No projects yet.</Empty> : (
              <div className="gm-rooms">
                {projects.map((p) => (
                  <button key={p.id} className="gm-room-row" onClick={() => join({ project: p.id })} disabled={joining}>
                    <span className="gm-room-dot" style={{ background: p.color || '#4f46e5' }} />
                    <span className="gm-room-name">{p.name}</span>
                    <span className="gm-room-go"><MeetIcon name="camera" size={16} />Join</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** Largest 16:9 tile size at which `n` tiles fit a w×h box (same maths as the desktop app). */
function fitGrid(n, w, h, gap = 12) {
  let best = { cols: 1, tw: 0, th: 0 };
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const tw = Math.min((w - gap * (cols - 1)) / cols, ((h - gap * (rows - 1)) / rows) * (16 / 9));
    if (tw > best.tw) best = { cols, tw, th: tw * 9 / 16 };
  }
  return best;
}

function useSize() {
  const ref = useRef(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size];
}

function Call({ title, error }) {
  const [chatOpen, setChatOpen] = useState(false);
  const cameras = useTracks([{ source: Track.Source.Camera, withPlaceholder: true }]);
  const screens = useTracks([Track.Source.ScreenShare]);
  const screen = screens[0];

  return (
    <>
      <div className="gm-main">
        {screen ? (
          <div className="gm-present">
            <div className="gm-present-screen">
              <VideoTrack trackRef={screen} />
              <div className="gm-label">{nameOf(screen.participant)} is presenting</div>
            </div>
            <div className="gm-strip">
              {cameras.map((t) => <Tile key={t.participant.identity} trackRef={t} />)}
            </div>
          </div>
        ) : (
          <Grid tiles={cameras} />
        )}
        {chatOpen && (
          <aside className="gm-side" data-lk-theme="default">
            <div className="gm-side-head">In-call messages</div>
            <Chat />
          </aside>
        )}
      </div>
      {error && <div className="gm-error" role="alert">{error}</div>}
      <Bar title={title} chatOpen={chatOpen} onChat={() => setChatOpen((v) => !v)} />
    </>
  );
}

function Grid({ tiles }) {
  const [ref, size] = useSize();
  const { cols, tw, th } = fitGrid(Math.max(tiles.length, 1), size.w, size.h);
  return (
    <div className="gm-stage" ref={ref}>
      <div className="gm-grid" style={{ width: cols * tw + (cols - 1) * 12 }}>
        {tw > 0 && tiles.map((t) => <Tile key={t.participant.identity} trackRef={t} style={{ width: tw, height: th }} />)}
      </div>
    </div>
  );
}

const nameOf = (p) => (p.isLocal ? 'You' : p.name || p.identity);

function Tile({ trackRef, style }) {
  const p = trackRef.participant;
  const speaking = useIsSpeaking(p);
  const { isMuted: micMuted } = useTrackMutedIndicator({ participant: p, source: Track.Source.Microphone });
  const live = isTrackReference(trackRef) && !trackRef.publication.isMuted && (p.isLocal || trackRef.publication.isSubscribed);
  return (
    <div className={`gm-tile ${speaking ? 'speaking' : ''}`} style={style}>
      {live
        ? <VideoTrack trackRef={trackRef} className={p.isLocal ? 'mirror' : ''} />
        : <div className="gm-avatar">{(p.name || p.identity || '?').slice(0, 1).toUpperCase()}</div>}
      <div className="gm-label">
        {micMuted && <span className="gm-muted"><MeetIcon name="micOff" size={14} /></span>}
        {nameOf(p)}
      </div>
    </div>
  );
}

function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15000);
    return () => clearInterval(t);
  }, []);
  return now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function Bar({ title, chatOpen, onChat }) {
  const room = useRoomContext();
  const { localParticipant: me, isMicrophoneEnabled: mic, isCameraEnabled: cam, isScreenShareEnabled: share } = useLocalParticipant();
  const count = useParticipants().length;
  const clock = useClock();
  const act = (fn) => () => fn().catch(() => {}); // a cancelled screen picker is not an error

  return (
    <div className="gm-bar">
      <div className="gm-bar-left">{clock}<span className="gm-sep">|</span><span className="gm-title">{title}</span></div>
      <div className="gm-bar-center">
        <BarButton icon={mic ? 'mic' : 'micOff'} off={!mic} label={mic ? 'Turn off microphone' : 'Turn on microphone'}
          onClick={act(() => me.setMicrophoneEnabled(!mic))} />
        <BarButton icon={cam ? 'camera' : 'cameraOff'} off={!cam} label={cam ? 'Turn off camera' : 'Turn on camera'}
          onClick={act(() => me.setCameraEnabled(!cam))} />
        <BarButton icon="present" active={share} label={share ? 'Stop presenting' : 'Present now'}
          onClick={act(() => me.setScreenShareEnabled(!share))} />
        <button className="gm-btn gm-hangup" onClick={() => room.disconnect()} aria-label="Leave call" title="Leave call">
          <MeetIcon name="hangup" />
        </button>
      </div>
      <div className="gm-bar-right">
        <span className="gm-count" title={`${count} in call`}><MeetIcon name="people" size={20} />{count}</span>
        <button className={`gm-btn gm-flat ${chatOpen ? 'active' : ''}`} onClick={onChat} aria-label="Chat with everyone" title="Chat with everyone">
          <MeetIcon name="chat" size={20} />
        </button>
      </div>
    </div>
  );
}

function BarButton({ icon, off, active, label, onClick }) {
  return (
    <button className={`gm-btn ${off ? 'off' : ''} ${active ? 'active' : ''}`} onClick={onClick} aria-label={label} title={label}>
      <MeetIcon name={icon} />
    </button>
  );
}
