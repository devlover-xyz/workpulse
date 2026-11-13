-- Kanban boards: every project has one board made of lists and cards. Mirrors migrations/0002_boards.sql.
CREATE TABLE IF NOT EXISTS board_lists (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  org_id VARCHAR(64) NOT NULL,
  project_id VARCHAR(64) NOT NULL,
  name VARCHAR(255) NOT NULL,
  pos DOUBLE NOT NULL,
  archived TINYINT NOT NULL DEFAULT 0,
  created_at VARCHAR(32) NOT NULL,
  KEY idx_board_lists_project (project_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS cards (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  org_id VARCHAR(64) NOT NULL,
  project_id VARCHAR(64) NOT NULL,
  list_id VARCHAR(64) NOT NULL,
  title VARCHAR(500) NOT NULL,
  description TEXT NULL,
  pos DOUBLE NOT NULL,
  due_at VARCHAR(32) NULL,
  due_done TINYINT NOT NULL DEFAULT 0,
  archived TINYINT NOT NULL DEFAULT 0,
  created_by VARCHAR(64) NOT NULL,
  created_at VARCHAR(32) NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  KEY idx_cards_project (project_id),
  KEY idx_cards_list (list_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS board_labels (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  org_id VARCHAR(64) NOT NULL,
  project_id VARCHAR(64) NOT NULL,
  name VARCHAR(100) NOT NULL DEFAULT '',
  color VARCHAR(16) NOT NULL,
  KEY idx_board_labels_project (project_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS card_labels (
  card_id VARCHAR(64) NOT NULL,
  label_id VARCHAR(64) NOT NULL,
  PRIMARY KEY (card_id, label_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS card_members (
  card_id VARCHAR(64) NOT NULL,
  user_id VARCHAR(64) NOT NULL,
  PRIMARY KEY (card_id, user_id),
  KEY idx_card_members_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS card_checklists (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  card_id VARCHAR(64) NOT NULL,
  name VARCHAR(255) NOT NULL,
  pos DOUBLE NOT NULL,
  KEY idx_card_checklists_card (card_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS card_checklist_items (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  checklist_id VARCHAR(64) NOT NULL,
  card_id VARCHAR(64) NOT NULL,
  title VARCHAR(500) NOT NULL,
  done TINYINT NOT NULL DEFAULT 0,
  pos DOUBLE NOT NULL,
  KEY idx_card_checklist_items_card (card_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS card_comments (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  card_id VARCHAR(64) NOT NULL,
  user_id VARCHAR(64) NOT NULL,
  body TEXT NOT NULL,
  created_at VARCHAR(32) NOT NULL,
  updated_at VARCHAR(32) NOT NULL,
  KEY idx_card_comments_card (card_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS card_activity (
  id VARCHAR(64) NOT NULL PRIMARY KEY,
  org_id VARCHAR(64) NOT NULL,
  project_id VARCHAR(64) NOT NULL,
  card_id VARCHAR(64) NOT NULL,
  user_id VARCHAR(64) NOT NULL,
  type VARCHAR(32) NOT NULL,
  data TEXT NULL,
  created_at VARCHAR(32) NOT NULL,
  KEY idx_card_activity_card (card_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- Time can be logged against a card.
ALTER TABLE time_entries ADD COLUMN card_id VARCHAR(64) NULL, ADD KEY idx_entries_card (card_id);
