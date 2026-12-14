import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import '@livekit/components-styles';
import {
  LiveKitRoom, RoomAudioRenderer, VideoTrack, Chat,
  useTracks, useLocalParticipant, useRoomContext, useIsSpeaking, useTrackMutedIndicator, useParticipants, useMediaDeviceSelect,
  isTrackReference,
} from '@livekit/components-react';
import { Track, VideoPresets, ScreenSharePresets } from 'livekit-client';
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

// Quality choices — the same three steps, labels and bitrates as the macOS app (Meet.swift).
const CAMERA_QUALITY = {
  low: { label: 'Low — 360p, saves data', preset: VideoPresets.h360 },
  standard: { label: 'Standard — 720p', preset: VideoPresets.h720 },
  high: { label: 'High — 1080p', preset: VideoPresets.h1080 },
};
const SCREEN_QUALITY = {
  low: { label: 'Low — 720p, 15 fps', preset: ScreenSharePresets.h720fps15 },
  standard: { label: 'Standard — 1080p, 15 fps', preset: ScreenSharePresets.h1080fps15 },
  high: { label: 'High — 1080p, 30 fps', preset: ScreenSharePresets.h1080fps30 },
};

/** A quality choice remembered in this browser. */
function useStoredQuality(key, table) {
  const [value, setValue] = useState(() => {
    try { const v = localStorage.getItem(key); return v in table ? v : 'standard'; } catch { return 'standard'; }
  });
  const set = (v) => { setValue(v); try { localStorage.setItem(key, v); } catch { /* private mode */ } };
  return [value, set];
}

function Call({ title, error }) {
  const [panel, setPanel] = useState(null); // 'chat' | 'settings' | null
  const chatOpen = panel === 'chat';
  const toggle = (name) => setPanel((p) => (p === name ? null : name));
  const [cameraQuality, setCameraQuality] = useStoredQuality('wp.meet.cameraQuality', CAMERA_QUALITY);
  const [screenQuality, setScreenQuality] = useStoredQuality('wp.meet.screenQuality', SCREEN_QUALITY);
  const [problem, setProblem] = useState(null);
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
        {panel === 'settings' && (
          <Settings onClose={() => setPanel(null)} onProblem={setProblem}
            cameraQuality={cameraQuality} setCameraQuality={setCameraQuality}
            screenQuality={screenQuality} setScreenQuality={setScreenQuality} />
        )}
      </div>
      {(problem || error) && <div className="gm-error" role="alert">{problem || error}</div>}
      <Bar title={title} panel={panel} onPanel={toggle} onProblem={setProblem}
        cameraQuality={cameraQuality} screenQuality={screenQuality} />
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

const cameraOptions = (quality) => [{ resolution: CAMERA_QUALITY[quality].preset.resolution }, { videoEncoding: CAMERA_QUALITY[quality].preset.encoding }];

/** Microphone, camera and quality choices, opened from the gear in the control bar. */
function Settings({ onClose, onProblem, cameraQuality, setCameraQuality, screenQuality, setScreenQuality }) {
  const { localParticipant: me, isCameraEnabled: cam } = useLocalParticipant();
  const mics = useMediaDeviceSelect({ kind: 'audioinput', requestPermissions: true });
  const cams = useMediaDeviceSelect({ kind: 'videoinput' });

  const pick = (devices) => (e) => devices.setActiveMediaDevice(e.target.value)
    .catch((err) => onProblem(`Couldn't switch device: ${err.message}`));

  // A published camera keeps the quality it started with, so take it down and publish it again.
  async function changeCameraQuality(e) {
    const quality = e.target.value;
    setCameraQuality(quality);
    try {
      const publication = me.getTrackPublication(Track.Source.Camera);
      if (publication?.track) await me.unpublishTrack(publication.track);
      if (cam) await me.setCameraEnabled(true, ...cameraOptions(quality));
    } catch (err) {
      onProblem(`Couldn't change camera quality: ${err.message}`);
    }
  }

  const devices = (list) => (list.devices.length === 0
    ? <option value="">No device found</option>
    : list.devices.map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label || 'Unnamed device'}</option>));

  return (
    <div className="gm-settings" role="dialog" aria-label="Settings">
      <div className="gm-settings-head">Settings<button type="button" onClick={onClose}>Done</button></div>
      <label>Microphone
        <select value={mics.activeDeviceId} onChange={pick(mics)}>{devices(mics)}</select>
      </label>
      <label>Camera
        <select value={cams.activeDeviceId} onChange={pick(cams)}>{devices(cams)}</select>
      </label>
      <label>Camera quality
        <select value={cameraQuality} onChange={changeCameraQuality}>
          {Object.entries(CAMERA_QUALITY).map(([k, q]) => <option key={k} value={k}>{q.label}</option>)}
        </select>
      </label>
      <label>Screen share quality
        <select value={screenQuality} onChange={(e) => setScreenQuality(e.target.value)}>
          {Object.entries(SCREEN_QUALITY).map(([k, q]) => <option key={k} value={k}>{q.label}</option>)}
        </select>
      </label>
      <p>Screen share quality applies the next time you present. You choose the screen or window when you press Present.</p>
    </div>
  );
}

function Bar({ title, panel, onPanel, onProblem, cameraQuality, screenQuality }) {
  const room = useRoomContext();
  const { localParticipant: me, isMicrophoneEnabled: mic, isCameraEnabled: cam, isScreenShareEnabled: share } = useLocalParticipant();
  const count = useParticipants().length;
  const clock = useClock();
  // Dismissing the browser's screen picker rejects with NotAllowedError: that is not a problem to report.
  const act = (fn, cancellable = false) => () => {
    onProblem(null);
    fn().catch((e) => { if (!(cancellable && e?.name === 'NotAllowedError')) onProblem(e?.message || 'Something went wrong'); });
  };
  const screen = SCREEN_QUALITY[screenQuality].preset;

  return (
    <div className="gm-bar">
      <div className="gm-bar-left">{clock}<span className="gm-sep">|</span><span className="gm-title">{title}</span></div>
      <div className="gm-bar-center">
        <BarButton icon={mic ? 'mic' : 'micOff'} off={!mic} label={mic ? 'Turn off microphone' : 'Turn on microphone'}
          onClick={act(() => me.setMicrophoneEnabled(!mic))} />
        <BarButton icon={cam ? 'camera' : 'cameraOff'} off={!cam} label={cam ? 'Turn off camera' : 'Turn on camera'}
          onClick={act(() => me.setCameraEnabled(!cam, ...cameraOptions(cameraQuality)))} />
        <BarButton icon="present" active={share} label={share ? 'Stop presenting' : 'Present now'}
          onClick={act(() => me.setScreenShareEnabled(!share, { resolution: screen.resolution }, { screenShareEncoding: screen.encoding }), true)} />
        <button className="gm-btn gm-hangup" onClick={() => room.disconnect()} aria-label="Leave call" title="Leave call">
          <MeetIcon name="hangup" />
        </button>
      </div>
      <div className="gm-bar-right">
        <span className="gm-count" title={`${count} in call`}><MeetIcon name="people" size={20} />{count}</span>
        <button className={`gm-btn gm-flat ${panel === 'chat' ? 'active' : ''}`} onClick={() => onPanel('chat')} aria-label="Chat with everyone" title="Chat with everyone">
          <MeetIcon name="chat" size={20} />
        </button>
        <button className={`gm-btn gm-flat ${panel === 'settings' ? 'active' : ''}`} onClick={() => onPanel('settings')} aria-label="Settings" title="Settings">
          <MeetIcon name="settings" size={20} />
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
