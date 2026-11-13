-- Kanban boards: every project has one board made of lists and cards.
CREATE TABLE IF NOT EXISTS board_lists (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  name TEXT NOT NULL,
  pos REAL NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_board_lists_project ON board_lists (project_id);

CREATE TABLE IF NOT EXISTS cards (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  list_id TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  pos REAL NOT NULL,
  due_at TEXT,
  due_done INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cards_project ON cards (project_id);
CREATE INDEX IF NOT EXISTS idx_cards_list ON cards (list_id);

CREATE TABLE IF NOT EXISTS board_labels (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_board_labels_project ON board_labels (project_id);

CREATE TABLE IF NOT EXISTS card_labels (
  card_id TEXT NOT NULL,
  label_id TEXT NOT NULL,
  PRIMARY KEY (card_id, label_id)
);

CREATE TABLE IF NOT EXISTS card_members (
  card_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  PRIMARY KEY (card_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_card_members_user ON card_members (user_id);

CREATE TABLE IF NOT EXISTS card_checklists (
  id TEXT PRIMARY KEY,
  card_id TEXT NOT NULL,
  name TEXT NOT NULL,
  pos REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_card_checklists_card ON card_checklists (card_id);

CREATE TABLE IF NOT EXISTS card_checklist_items (
  id TEXT PRIMARY KEY,
  checklist_id TEXT NOT NULL,
  card_id TEXT NOT NULL,
  title TEXT NOT NULL,
  done INTEGER NOT NULL DEFAULT 0,
  pos REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_card_checklist_items_card ON card_checklist_items (card_id);

CREATE TABLE IF NOT EXISTS card_comments (
  id TEXT PRIMARY KEY,
  card_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_card_comments_card ON card_comments (card_id);

CREATE TABLE IF NOT EXISTS card_activity (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  card_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  type TEXT NOT NULL,
  data TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_card_activity_card ON card_activity (card_id);

-- Time can be logged against a card.
ALTER TABLE time_entries ADD COLUMN card_id TEXT;
CREATE INDEX IF NOT EXISTS idx_entries_card ON time_entries (card_id);
