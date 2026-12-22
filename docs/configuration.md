# Configuration

- [Server environment variables](#server-environment-variables)
- [Organization settings](#organization-settings)
- [Roles](#roles)
- [Video meetings (optional)](#video-meetings-optional)

## Server environment variables

| Variable | Default | Description |
|---|---|---|
| `JWT_SECRET` | `dev-secret-change-me` | Signs login tokens. **Required** when `NODE_ENV=production` (the Docker image sets that). Use a long random value (`openssl rand -hex 32`) and keep it fixed. |
| `PORT` | `4000` | Port of the API and the dashboard. |
| `DATA_DIR` | `./data` (`/data` in Docker) | Screenshots, and the SQLite database when MySQL is not used. |
| `DB_FILE` | `$DATA_DIR/workpulse.db` | Path of the SQLite database. |
| `DATABASE_URL` | empty | `mysql://user:pass@host:3306/db` (or `…@localhost/db?socket=/path/mysqld.sock`) to use MySQL 8 / MariaDB 10.5+ instead of SQLite. |
| `DB_POOL_SIZE` | `10` | MySQL connection pool size. |
| `WEB_DIST` | `./web/dist` | Folder of the built dashboard. |
| `LIVEKIT_URL` | empty | Public `wss://` URL of your LiveKit server. Set all three `LIVEKIT_*` to turn meetings on. |
| `LIVEKIT_API_KEY` | empty | LiveKit API key. Only used to sign join tokens; it never leaves the server. |
| `LIVEKIT_API_SECRET` | empty | LiveKit API secret. |

The health check is `GET /api/health`, which returns `{"ok":true}`.

## Organization settings

The owner changes these in **Settings** in the dashboard. They apply to everyone in the organization,
and desktop apps pick them up within a minute.

| Setting | Default | Range |
|---|---|---|
| Screenshots | on | on / off |
| Screenshot interval | 10 minutes | 1–60 minutes; one random moment in each interval |
| Screenshot blur | Medium | Off, Light, Medium (text unreadable), Strong (only colours and shapes) |
| Idle timeout | 5 minutes | 1–60 minutes without input before the app asks to keep or discard the time |
| Track apps | on | records time per app |
| Track websites | on | records the domain of the active browser tab, never the full URL |
| Manual time needs approval | off | when on, members' manual time stays *pending* until a manager approves it, and pending time is not counted in reports |
| Weekly limit | 40 hours | 1–168; used for members who have no weekly limit of their own (set in **Team**) |
| Currency | USD | any 3-letter code, used for hourly rates and earnings |

## Roles

| Role | Can |
|---|---|
| **Owner** | Everything, including organization settings and deleting the organization. |
| **Manager** | See the whole team, manage members and projects, approve or reject manual time. |
| **Member** | Track time, add manual time, see their own timeline, timesheets and reports, use boards and meetings. |

## Video meetings (optional)

Meetings use a self-hosted [LiveKit](https://livekit.io) server (an SFU). WorkPulse only signs join
tokens; audio, video and screen sharing go from the clients straight to LiveKit.

1. Pick an API key and a long secret, and put them in `.env` next to `docker-compose.yml`:

   ```bash
   LIVEKIT_URL=wss://meet.example.com
   LIVEKIT_API_KEY=workpulse
   LIVEKIT_API_SECRET=paste-the-output-of-openssl-rand-hex-32
   ```

2. Start LiveKit with the repository's Compose file. It uses host networking and
   `deploy/livekit/livekit.yaml`:

   ```bash
   docker compose --profile meet up -d
   ```

3. Proxy the WebSocket to `127.0.0.1:7880`. LiveKit clients always connect to `<LIVEKIT_URL>/rtc`,
   so the simplest way is a `location /rtc` in the WorkPulse vhost, with `LIVEKIT_URL` set to the
   WorkPulse domain itself (`wss://workpulse.example.com`): no extra domain or certificate needed.

   ```nginx
   location /rtc {
       proxy_pass http://127.0.0.1:7880;
       proxy_http_version 1.1;
       proxy_set_header Upgrade $http_upgrade;
       proxy_set_header Connection "upgrade";
       proxy_set_header Host $host;
       proxy_read_timeout 86400s;
   }
   ```

   For a separate domain such as `meet.example.com`, `deploy/nginx/workpulse-meet.conf` is a ready
   vhost; add HTTPS with Certbot.
4. Open **UDP 50000–50200** and **TCP 7881** in the firewall. Media does not pass through Nginx.
5. Restart WorkPulse with the three `LIVEKIT_*` variables. The **Meetings** page and the
   *Start meeting* button in the Mac app are now enabled. Without them, both are hidden.

For development, run `livekit-server --dev` and start WorkPulse with
`LIVEKIT_URL=ws://localhost:7880 LIVEKIT_API_KEY=devkey LIVEKIT_API_SECRET=secret`.

Rooms are per organization, so people on the Mac app and people in a browser (on Windows, Linux or
macOS) join the same meeting.
