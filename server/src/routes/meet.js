// Video meetings (screen share + webcam + mic), served by a self-hosted LiveKit SFU.
// This route never relays media: it only mints a short-lived LiveKit access token so a signed-in
// user can join a room. The same token works for the web dashboard and the native macOS app, so a
// mixed Mac/Windows team meets in the same room. Rooms are namespaced per organization, so a token
// can only ever grant a room inside the caller's own org.
import { Hono } from 'hono';
import { sign } from 'hono/jwt';
import { HttpError, str, readJson } from '../util.js';

const TOKEN_TTL = 6 * 3600; // a meeting token is good for one sitting

// LiveKit room names allow a wide range of characters, but we keep them to a safe ascii slug so the
// same name round-trips through URLs, logs and the desktop app unchanged.
function slug(value, fallback) {
  const s = String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return s || fallback;
}

// A LiveKit access token is a plain JWT (HS256) signed with the LiveKit API secret, carrying a
// `video` grant. Generating it here avoids pulling in the LiveKit server SDK.
async function accessToken({ apiKey, apiSecret }, { identity, name, room, metadata }) {
  const now = Math.floor(Date.now() / 1000);
  return sign(
    {
      iss: apiKey,
      sub: identity,
      nbf: now,
      iat: now,
      exp: now + TOKEN_TTL,
      name,
      metadata: metadata ? JSON.stringify(metadata) : undefined,
      video: {
        room,
        roomJoin: true,
        canPublish: true,
        canSubscribe: true,
        canPublishData: true,
      },
    },
    apiSecret,
    'HS256',
  );
}

export function meetRoutes() {
  const r = new Hono();

  // Whether meetings are available (LiveKit configured) and the URL the client connects to.
  // The URL is public (clients need it); the API secret never leaves the server.
  r.get('/meet/config', (c) => {
    const lk = c.get('livekit');
    return c.json({ enabled: !!(lk && lk.url && lk.apiKey && lk.apiSecret), url: lk?.url || null });
  });

  // Mint a token to join a room. Body: { project?: <project id>, room?: <free-form name> }.
  // A project id is validated against the caller's org and names a stable per-project room; a
  // free-form name makes an ad-hoc room. Either way the room is namespaced to the org.
  r.post('/meet/token', async (c) => {
    const lk = c.get('livekit');
    if (!lk || !lk.url || !lk.apiKey || !lk.apiSecret) {
      throw new HttpError(503, 'Meetings are not enabled on this server');
    }
    const user = c.get('user');
    const org = c.get('org');
    const b = await readJson(c);

    let sub, title;
    if (b.project !== undefined && b.project !== null && b.project !== '') {
      const projectId = str(b.project, 'project', { max: 64 });
      const project = await c.get('db').get('SELECT id, name FROM projects WHERE id = ? AND org_id = ?', projectId, org.id);
      if (!project) throw new HttpError(404, 'Project not found');
      sub = `p-${projectId}`;
      title = project.name;
    } else {
      const name = str(b.room, 'room', { required: false, max: 80 }) || 'general';
      sub = `r-${slug(name, 'general')}`;
      title = name;
    }

    // Namespace by org so rooms never collide or leak across organizations.
    const room = `o-${slug(org.id, 'org')}--${sub}`;
    const token = await accessToken(lk, {
      identity: user.id,
      name: user.name,
      room,
      metadata: { name: user.name, role: user.role, orgId: org.id },
    });
    return c.json({ url: lk.url, token, identity: user.id, room, title });
  });

  return r;
}
