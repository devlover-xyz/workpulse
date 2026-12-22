# Contributing to WorkPulse

Thanks for helping! Bug reports, ideas, documentation fixes and pull requests are all welcome.

## Project layout

```
server/   Hono API on Bun, SQLite (node:sqlite) or MySQL
          migrations/ and migrations-mysql/ hold the database schema
web/      React 18 + Vite + Recharts dashboard
desktop/  Swift package: WorkPulseCore (tracker engine, no UI, tested with XCTest),
          WorkPulse (SwiftUI menu bar app and macOS sensors), WorkPulseSim and
          WorkPulseRelease (test and release tools)
e2e/      Playwright tests: the browser, and the real WorkPulse.app
deploy/   deploy and backup scripts, Nginx and LiveKit config
docs/     documentation (also published on the website)
site/     the website (GitHub Pages)
```

## Development

You need [Bun](https://bun.sh) 1.2+, and for the desktop app macOS 14+ with Xcode 15.3+.

```bash
git clone https://github.com/amanahcodeworks/workpulse
cd workpulse
bun install
bun run seed          # demo organization: demo@workpulse.test / password123

bun run dev:server    # API on http://localhost:4000, reloads on change
bun run dev:web       # dashboard on http://localhost:5173, proxies /api to :4000

bun run desktop       # build and open the Mac app (see docs/desktop-app.md for signing)
```

## Tests

```bash
cd server && bun test                     # API tests (SQLite)
TEST_DATABASE_URL=mysql://root@127.0.0.1:3306 bun test   # the same against MySQL (temporary database)
cd desktop && swift test                  # tracker engine and update verification

bun run build                             # the e2e server serves web/dist
cd e2e && bunx playwright install chromium-headless-shell   # once
cd e2e && bunx playwright test --grep-invert "native macOS|OTA|desktop app"   # browser tests
cd e2e && bunx playwright test            # everything, including the real Mac app
```

The desktop e2e tests drive the real app through a test-only automation hook (`WP_E2E_DIR`) that calls
the same functions as the buttons. They need `bun run desktop:build` first.

## Pull requests

- Keep each change focused, and explain the problem it solves.
- Add or update tests for behaviour you change.
- Update `README.md` or `docs/` when you change how something is installed, configured or used.
- The app's interface is in English. Keep wording short and plain.
- Database changes need a migration for both SQLite (`server/migrations/`) and MySQL
  (`server/migrations-mysql/`).

## Privacy principles

WorkPulse watches people at work, so changes must keep these promises:

- Never record what someone types, only whether there was input.
- Track only while the timer runs.
- Websites are stored as domains, never full URLs.
- Organization owners control screenshots, blur and app/website tracking, and people can see what
  was recorded about them.

## Reporting bugs

Open an issue with the steps to reproduce, what you expected and what happened, and your version.
Remove passwords, tokens and personal data from logs. Report security issues privately, see
[SECURITY.md](SECURITY.md).
