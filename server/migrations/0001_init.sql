-- WorkPulse schema (applied by wrangler d1 migrations on Cloudflare, and on startup locally)
CREATE TABLE IF NOT EXISTS orgs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  settings TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner','manager','member')),
  hourly_rate REAL NOT NULL DEFAULT 0,
  weekly_limit_hours REAL,
  active INTEGER NOT NULL DEFAULT 1,
  last_seen_at TEXT,
  current_entry_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_users_org ON users(org_id);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  name TEXT NOT NULL,
  client TEXT,
  color TEXT NOT NULL DEFAULT '#4f46e5',
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_projects_org ON projects(org_id);

CREATE TABLE IF NOT EXISTS time_entries (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  project_id TEXT REFERENCES projects(id),
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('tracker','manual')),
  status TEXT NOT NULL DEFAULT 'approved' CHECK (status IN ('approved','pending','rejected')),
  note TEXT,
  reviewed_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_entries_user_start ON time_entries(user_id, start_at);
CREATE INDEX IF NOT EXISTS idx_entries_org_status ON time_entries(org_id, status);

-- Per-minute activity samples sent by the desktop tracker.
CREATE TABLE IF NOT EXISTS activity (
  user_id TEXT NOT NULL,
  minute_at TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  project_id TEXT,
  active_seconds INTEGER NOT NULL,
  total_seconds INTEGER NOT NULL,
  PRIMARY KEY (user_id, minute_at)
);
CREATE INDEX IF NOT EXISTS idx_activity_entry ON activity(entry_id);

-- Per-hour application / website usage (absolute values, idempotent upserts).
CREATE TABLE IF NOT EXISTS app_usage (
  user_id TEXT NOT NULL,
  hour_at TEXT NOT NULL,
  app TEXT NOT NULL,
  domain TEXT NOT NULL DEFAULT '',
  seconds INTEGER NOT NULL,
  PRIMARY KEY (user_id, hour_at, app, domain)
);

CREATE TABLE IF NOT EXISTS screenshots (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  entry_id TEXT,
  taken_at TEXT NOT NULL,
  file TEXT NOT NULL,
  blurred INTEGER NOT NULL DEFAULT 1,
  app TEXT,
  activity_pct INTEGER,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_screenshots_user_taken ON screenshots(user_id, taken_at);
