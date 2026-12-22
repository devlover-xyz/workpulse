# Installing WorkPulse

WorkPulse has two parts:

- **The server** (Bun + SQLite or MySQL). It serves the API and the web dashboard on one port. Run it
  once for your whole team, on a VPS or any machine the team can reach.
- **The desktop tracker** (native macOS app, macOS 14+). Each person who tracks time installs it and
  signs in with the server's URL. See [the desktop app guide](desktop-app.md).

The web dashboard, timesheets, boards, reports and meetings work in any browser, so people on
Windows or Linux can still add manual time, plan work and join meetings.

- [Requirements](#requirements)
- [Option 1: Docker](#option-1-docker)
- [Option 2: Docker Compose](#option-2-docker-compose)
- [Option 3: From source with Bun](#option-3-from-source-with-bun)
- [First steps](#first-steps)
- [Using MySQL or MariaDB](#using-mysql-or-mariadb)
- [HTTPS with Nginx](#https-with-nginx)
- [Backups](#backups)
- [Upgrading](#upgrading)
- [Troubleshooting](#troubleshooting)

Settings and environment variables are listed in [Configuration](configuration.md).

## Requirements

| | Minimum |
|---|---|
| Server | Docker 24+, **or** [Bun](https://bun.sh) 1.2+ (Node.js 22+ also runs the server) |
| Machine | 1 vCPU, 1 GB RAM. Plan about 100–300 KB of disk per screenshot |
| Database | SQLite (built in, default), or MySQL 8 / MariaDB 10.5+ |
| Desktop tracker | macOS 14 Sonoma or newer on Apple silicon ([download](https://github.com/devlover-xyz/workpulse/releases/latest/download/WorkPulse.zip)). Building it needs Xcode 15.3+ (Swift 5.10) |

## Option 1: Docker

```bash
docker run -d --name workpulse \
  -p 4000:4000 \
  -e JWT_SECRET="$(openssl rand -hex 32)" \
  -v workpulse-data:/data \
  --restart unless-stopped \
  ghcr.io/devlover-xyz/workpulse
```

Open **http://localhost:4000**. The image runs in production mode, so `JWT_SECRET` is required: it
signs the login tokens. Keep the same value across restarts, or everyone is signed out.

The `/data` volume holds the SQLite database and the screenshots. Back it up (see [Backups](#backups)).

To build the image yourself instead: `docker build -t workpulse .` in a clone of the repository.

## Option 2: Docker Compose

`docker-compose.yml` in the repository is the setup used in production (MySQL on the host, Nginx in
front, optional LiveKit). For a simple start, create a folder with these two files:

```yaml
# docker-compose.yml
services:
  workpulse:
    image: ghcr.io/devlover-xyz/workpulse:latest
    restart: unless-stopped
    ports: ["4000:4000"]          # use "127.0.0.1:4000:4000" when Nginx runs on the same host
    environment:
      JWT_SECRET: ${JWT_SECRET:?Set JWT_SECRET in .env}
      DATABASE_URL: ${DATABASE_URL:-}   # empty = SQLite in the data volume
    volumes:
      - workpulse-data:/data
volumes:
  workpulse-data:
```

```bash
# .env (never commit it)
JWT_SECRET=paste-the-output-of-openssl-rand-hex-32
```

```bash
docker compose up -d
docker compose logs -f workpulse
```

## Option 3: From source with Bun

```bash
git clone https://github.com/devlover-xyz/workpulse
cd workpulse
bun install
bun run seed      # optional: demo organization (demo@workpulse.test / password123)
bun run start     # builds the dashboard, then serves everything on http://localhost:4000
```

In production, set `NODE_ENV=production` and a `JWT_SECRET`, and keep the process running with
systemd, pm2 or similar:

```bash
NODE_ENV=production JWT_SECRET=… PORT=4000 DATA_DIR=/var/lib/workpulse bun server/src/index.js
```

The server also runs on Node.js 22+: `node server/src/index.js` (build the dashboard first with
`bun run build`).

**Development** uses two terminals: `bun run dev:server` (API on :4000, reloads on change) and
`bun run dev:web` (Vite on :5173, proxies `/api` to :4000).

## First steps

1. Open the server in a browser and choose **Create a workspace**. You become the owner of that
   organization.
2. **Projects**: add the projects people track time on (name, colour, client).
3. **Team**: add members with their email, a temporary password, a role (owner, manager or member),
   an hourly rate and a weekly limit. Share the email and password with them.
4. **Settings**: choose the screenshot interval and blur level, the idle timeout, whether apps and
   websites are tracked, whether manual time needs approval, and the currency.
5. Each member [downloads the desktop app](desktop-app.md#install) and signs in with the server URL, which the
   dashboard's **Desktop app** page shows.

> Anyone who can open the server can create a new workspace. A new workspace is a separate
> organization: it cannot see your data. If you don't want that, keep the server on a private network
> or VPN, or block `/register` and `POST /api/auth/register` in your reverse proxy once your workspace
> exists.

## Using MySQL or MariaDB

Set `DATABASE_URL` and the server uses MySQL instead of SQLite. Tables are created on start
(`server/migrations-mysql/`).

```sql
CREATE DATABASE workpulse CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'workpulse'@'%' IDENTIFIED BY 'a-long-password';
GRANT ALL PRIVILEGES ON workpulse.* TO 'workpulse'@'%';
```

```bash
DATABASE_URL=mysql://workpulse:a-long-password@127.0.0.1:3306/workpulse
# or through the server's unix socket (mount /var/run/mysqld into the container):
DATABASE_URL=mysql://workpulse:a-long-password@localhost/workpulse?socket=/var/run/mysqld/mysqld.sock
```

Screenshots stay in `DATA_DIR` either way.

**Moving from SQLite to MySQL** (once; the script refuses to run when the MySQL database already has
data):

```bash
DATABASE_URL=mysql://… bun server/src/migrate-to-mysql.js data/workpulse.db
```

## HTTPS with Nginx

The desktop app and the browser send passwords and screenshots to the server, so use HTTPS for
anything outside your own machine. Bind the container to localhost (`-p 127.0.0.1:4000:4000`) and put
Nginx in front of it:

```nginx
server {
    listen 80;
    server_name workpulse.example.com;

    # Screenshots are uploaded as JSON (about 100–300 KB each).
    client_max_body_size 20M;

    location / {
        proxy_pass http://127.0.0.1:4000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 60s;
    }
}
```

```bash
sudo certbot --nginx -d workpulse.example.com --redirect
```

Caddy works too: `workpulse.example.com { reverse_proxy 127.0.0.1:4000 }`.

`deploy/deploy.sh` automates all of this over SSH (upload, `docker compose up`, Nginx vhost and
Certbot). Copy `.deploy.conf.example` to `.deploy.conf`, fill in your host and domain, then run
`bun run deploy -- --check` and `bun run deploy`.

## Backups

Back up the database **and** the screenshots.

- **SQLite in Docker**: make a consistent copy while the server runs, then copy the volume:

  ```bash
  docker exec workpulse bun server/src/backup.js /data/backup.db
  docker run --rm -v workpulse-data:/data -v "$PWD":/out alpine \
    tar czf /out/workpulse-$(date +%F).tar.gz -C /data .
  ```

- **MySQL**: `mysqldump --single-transaction workpulse > workpulse.sql`, plus the `/data` volume for
  screenshots.

- `deploy/backup.sh` does both over SSH for a server installed with `deploy/deploy.sh`.

## Upgrading

```bash
docker pull ghcr.io/devlover-xyz/workpulse
docker stop workpulse && docker rm workpulse
# run the same docker run command again (same JWT_SECRET, same volume)
```

With Compose: `docker compose pull && docker compose up -d`. From source: `git pull`, `bun install`,
then restart. Database changes are applied automatically on start. Back up first.

## Troubleshooting

| Problem | What to check |
|---|---|
| `JWT_SECRET must be set in production` | Pass `-e JWT_SECRET=…` (or put it in `.env` for Compose). |
| Everyone is signed out after a restart | `JWT_SECRET` changed. Keep it fixed. |
| Screenshots fail to upload behind a proxy | Raise the body size limit (`client_max_body_size 20M` in Nginx). |
| Desktop app cannot sign in | Use the full URL with `https://`, and check `https://your-server/api/health` returns `{"ok":true}`. |
| Meetings page says meetings are not enabled | Set the three `LIVEKIT_*` variables, see [Video meetings](configuration.md#video-meetings-optional). |

Still stuck? [Open an issue](https://github.com/devlover-xyz/workpulse/issues) with the server log
(`docker logs workpulse`), with passwords and tokens removed.
