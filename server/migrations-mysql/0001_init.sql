-- WorkPulse schema for MySQL 8 / MariaDB 10.5+ (applied once on startup, tracked in schema_migrations).
-- Mirrors migrations/0001_init.sql. Timestamps stay ISO-8601 UTC strings so the SQL is identical
-- across both databases; tables use a binary collation to match SQLite's case-sensitive text,
-- except users.email which is case-insensitive like SQLite's COLLATE NOCASE.
CREATE TABLE IF NOT EXISTS orgs (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  settings TEXT NOT NULL,
  created_at VARCHAR(32) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS users (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  org_id VARCHAR(64) NOT NULL,
  name VARCHAR(255) NOT NULL,
  email VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  role VARCHAR(16) NOT NULL,
  hourly_rate DOUBLE NOT NULL DEFAULT 0,
  weekly_limit_hours DOUBLE NULL,
  active TINYINT NOT NULL DEFAULT 1,
  last_seen_at VARCHAR(32) NULL,
  current_entry_id VARCHAR(64) NULL,
  created_at VARCHAR(32) NOT NULL,
  UNIQUE KEY uq_users_email (email),
  KEY idx_users_org (org_id),
  CONSTRAINT fk_users_org FOREIGN KEY (org_id) REFERENCES orgs(id),
  CONSTRAINT chk_users_role CHECK (role IN ('owner','manager','member'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS projects (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  org_id VARCHAR(64) NOT NULL,
  name VARCHAR(255) NOT NULL,
  client VARCHAR(255) NULL,
  color VARCHAR(16) NOT NULL DEFAULT '#4f46e5',
  archived TINYINT NOT NULL DEFAULT 0,
  created_at VARCHAR(32) NOT NULL,
  KEY idx_projects_org (org_id),
  CONSTRAINT fk_projects_org FOREIGN KEY (org_id) REFERENCES orgs(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS time_entries (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  org_id VARCHAR(64) NOT NULL,
  user_id VARCHAR(64) NOT NULL,
  project_id VARCHAR(64) NULL,
  start_at VARCHAR(32) NOT NULL,
  end_at VARCHAR(32) NOT NULL,
  source VARCHAR(16) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'approved',
  note TEXT NULL,
  reviewed_by VARCHAR(64) NULL,
  created_at VARCHAR(32) NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  KEY idx_entries_user_start (user_id, start_at),
  KEY idx_entries_org_status (org_id, status),
  CONSTRAINT fk_entries_org FOREIGN KEY (org_id) REFERENCES orgs(id),
  CONSTRAINT fk_entries_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_entries_project FOREIGN KEY (project_id) REFERENCES projects(id),
  CONSTRAINT chk_entries_source CHECK (source IN ('tracker','manual')),
  CONSTRAINT chk_entries_status CHECK (status IN ('approved','pending','rejected'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- Per-minute activity samples sent by the desktop tracker.
CREATE TABLE IF NOT EXISTS activity (
  user_id VARCHAR(64) NOT NULL,
  minute_at VARCHAR(32) NOT NULL,
  entry_id VARCHAR(64) NOT NULL,
  project_id VARCHAR(64) NULL,
  active_seconds INT NOT NULL,
  total_seconds INT NOT NULL,
  PRIMARY KEY (user_id, minute_at),
  KEY idx_activity_entry (entry_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- Per-hour application / website usage (absolute values, idempotent upserts).
CREATE TABLE IF NOT EXISTS app_usage (
  user_id VARCHAR(64) NOT NULL,
  hour_at VARCHAR(32) NOT NULL,
  app VARCHAR(200) NOT NULL,
  domain VARCHAR(200) NOT NULL DEFAULT '',
  seconds INT NOT NULL,
  PRIMARY KEY (user_id, hour_at, app, domain)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS screenshots (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  org_id VARCHAR(64) NOT NULL,
  user_id VARCHAR(64) NOT NULL,
  entry_id VARCHAR(64) NULL,
  taken_at VARCHAR(32) NOT NULL,
  file VARCHAR(255) NOT NULL,
  blurred TINYINT NOT NULL DEFAULT 1,
  app VARCHAR(200) NULL,
  activity_pct INT NULL,
  created_at VARCHAR(32) NOT NULL,
  KEY idx_screenshots_user_taken (user_id, taken_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
