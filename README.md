<p align="center">
  <a href="https://devlover-xyz.github.io/workpulse/"><img src="docs/images/dashboard-dark.png" alt="WorkPulse team dashboard" width="820"></a>
</p>

<h1 align="center">WorkPulse</h1>

<p align="center">
  <b>The open-source time tracker you host yourself.</b><br>
  A native macOS menu bar tracker with activity levels and optional blurred screenshots, plus a web
  dashboard with timesheets, kanban boards, reports and video meetings.
</p>

<p align="center">
  <a href="https://github.com/devlover-xyz/workpulse/actions/workflows/ci.yml"><img src="https://github.com/devlover-xyz/workpulse/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/devlover-xyz/workpulse/pkgs/container/workpulse"><img src="https://img.shields.io/badge/docker-ghcr.io%2Fdevlover-xyz%2Fworkpulse-2496ED?logo=docker&logoColor=white" alt="Docker image"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-green" alt="MIT License"></a>
  <img src="https://img.shields.io/badge/macOS-14%2B-black?logo=apple" alt="macOS 14+">
</p>

<p align="center">
  <a href="https://devlover-xyz.github.io/workpulse/">Website</a> ·
  <a href="docs/installation.md">Install</a> ·
  <a href="docs/desktop-app.md">Desktop app</a> ·
  <a href="docs/configuration.md">Configuration</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

---

Remote teams want to know where the time goes: for payroll, for client invoices, and to see who is
overloaded. Most trackers that do this are paid per seat and keep your team's screenshots in their
cloud.

**WorkPulse** runs on your own server. Each person tracks time with a light native Mac app, and
managers see the team in a web dashboard. It is free, MIT licensed, and has no seat limits.

## Features

| Area | What you get |
|---|---|
| **Desktop tracker** (native Swift, macOS 14+) | Start/stop per project or board card, timer in the menu bar, activity level from keyboard/mouse input counted per second (what you type is never recorded), idle detection with *Keep / Discard*, sleep detection, random screenshots with adjustable blur, app and website-domain tracking, offline queue with automatic sync, crash recovery, signed automatic updates |
| **Dashboard** | Who is working on what right now; any date range (today, last week, last month, this year…) with hours per day, projects, apps & websites, activity, earnings, weekly limits and pending manual time |
| **Timeline** | A 24-hour bar per day, 10-minute slots with activity and screenshots, time entries, apps and websites; delete time or add manual time |
| **Timesheets** | Weekly view, manual time with a required note and optional manager approval, overlap handling (replace the overlapping time), filters by type and status, **import from Clockify** xlsx/csv reports |
| **Boards** | A kanban board per project: drag and drop, rich-text descriptions, labels, members, due dates, checklists, comments, activity log, archive, search, calendar view; time per card, and *Start tracking* opens the Mac app on that card |
| **Reports** | Date ranges and presets, filters by member and project, total/tracked/manual/activity/idle/earnings, charts by day and project, CSV export |
| **Team & projects** | Owner/manager/member roles, hourly rates, weekly limits, deactivating accounts, projects with colours, clients and archive |
| **Settings** | Screenshot interval and blur (Off / Light / Medium / Strong, with preview), idle timeout, app/website tracking, manual time approval, currency |
| **Meetings** (optional) | Screen share, camera and mic with a self-hosted [LiveKit](https://livekit.io) server, from the Mac app or any browser |

<p align="center">
  <img src="docs/images/timeline-light.png" alt="Timeline with activity per 10-minute slot and blurred screenshots" width="49%">
  <img src="docs/images/boards-light.png" alt="Kanban board" width="49%">
</p>

## Quick start

```bash
docker run -d --name workpulse \
  -p 4000:4000 \
  -e JWT_SECRET="$(openssl rand -hex 32)" \
  -v workpulse-data:/data \
  ghcr.io/devlover-xyz/workpulse
```

Open **http://localhost:4000**, choose **Create a workspace** and add projects and members. Each
member then downloads the Mac app and signs in with the server URL:

**[⬇ Download WorkPulse for Mac](https://github.com/devlover-xyz/workpulse/releases/latest/download/WorkPulse.zip)**
(macOS 14+, Apple silicon). Unzip, move it to Applications and open it; the first time, allow it in
**System Settings → Privacy & Security → Open Anyway**. On Windows and Linux the team uses the
dashboard in a browser. See the [desktop app guide](docs/desktop-app.md) to build it from source.

Or run the server from source with [Bun](https://bun.sh) 1.2+:

```bash
bun install
bun run seed     # optional: demo data (demo@workpulse.test / password123)
bun run start    # http://localhost:4000
```

The [installation guide](docs/installation.md) covers Docker Compose, MySQL, HTTPS with Nginx,
backups and upgrades. [Configuration](docs/configuration.md) lists the environment variables,
organization settings and meeting setup.

## How it works

```
 Mac app (menu bar)  ──time, activity, screenshots──▶  WorkPulse server  ◀──  web dashboard
 Swift, offline queue                                  Bun + SQLite/MySQL      React, any browser
                                                       one Docker container
```

- **server/**: a [Hono](https://hono.dev) API on Bun with SQLite (`node:sqlite`) or MySQL. It also
  serves the dashboard. It runs on Node.js 22+ too.
- **web/**: React 18 + Vite + Recharts.
- **desktop/**: a Swift package. The sensors use system APIs directly: `CGEventSource` for idle time
  (one call per second), `NSWorkspace` for the active app, and `ScreenCaptureKit` for screenshots
  (once per interval). While the timer runs it uses about 75–80 MB of RAM and 0.3% CPU.

The tracker is macOS only for now. People on Windows or Linux can use the dashboard in a browser for
manual time, boards, reports and meetings. A tracker for another OS can use the same server API.

## Privacy

- Keystrokes are never recorded, only whether there was input in each second.
- Tracking only runs while the timer runs.
- Website tracking stores domains, never full URLs.
- The organization owner decides on screenshots, blur and app/website tracking.
- Everything stays on your server: no telemetry, no third-party cloud.

## Tests

```bash
cd server && bun test      # API tests (TEST_DATABASE_URL=mysql://… runs them against MySQL)
cd desktop && swift test   # tracker engine and update verification
bun run test:e2e           # Playwright: the browser and the real WorkPulse.app
```

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md), and report security
issues privately as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE). WorkPulse is not affiliated with Clockify, Hubstaff, Traqq or Apple.
