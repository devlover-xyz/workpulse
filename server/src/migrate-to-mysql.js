// One-time copy of an existing SQLite database into MySQL (screenshot files stay where they are).
//   DATABASE_URL=mysql://user:pass@host:3306/workpulse bun server/src/migrate-to-mysql.js [/data/workpulse.db]
// Refuses to run when the MySQL database already holds organizations, so it cannot double-import.
import path from 'node:path';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { openMysql } from './db/mysql.js';

const dataDir = process.env.DATA_DIR || path.resolve(import.meta.dir, '../../data');
const source = process.argv[2] || process.env.DB_FILE || path.join(dataDir, 'workpulse.db');
if (!process.env.DATABASE_URL) {
  console.error('Set DATABASE_URL=mysql://user:pass@host:3306/database');
  process.exit(1);
}
if (!fs.existsSync(source)) {
  console.error(`SQLite database not found: ${source}`);
  process.exit(1);
}

// Parents before children so foreign keys hold.
const TABLES = [
  'orgs', 'users', 'projects', 'time_entries', 'activity', 'app_usage', 'screenshots',
  'board_lists', 'cards', 'board_labels', 'card_labels', 'card_members', 'card_checklists',
  'card_checklist_items', 'card_comments', 'card_activity',
];
const CHUNK = 500;

const sqlite = new DatabaseSync(source);
const mysql = await openMysql(process.env.DATABASE_URL);
try {
  const existing = await mysql.get('SELECT COUNT(*) AS n FROM orgs');
  if (existing.n > 0) throw new Error(`MySQL database already has ${existing.n} organization(s); refusing to import`);

  const stmts = [];
  const counts = {};
  for (const table of TABLES) {
    // Databases from before a migration simply do not have its tables yet.
    const exists = sqlite.prepare("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
    const rows = exists ? sqlite.prepare(`SELECT * FROM ${table}`).all() : [];
    counts[table] = rows.length;
    if (!rows.length) continue;
    const cols = Object.keys(rows[0]);
    for (let i = 0; i < rows.length; i += CHUNK) {
      const chunk = rows.slice(i, i + CHUNK);
      const values = chunk.map(() => `(${cols.map(() => '?').join(', ')})`).join(', ');
      stmts.push([`INSERT INTO ${table} (${cols.join(', ')}) VALUES ${values}`, chunk.flatMap((r) => cols.map((c) => r[c]))]);
    }
  }
  await mysql.batch(stmts); // all or nothing

  for (const table of TABLES) {
    const { n } = await mysql.get(`SELECT COUNT(*) AS n FROM ${table}`);
    if (n !== counts[table]) throw new Error(`${table}: copied ${n} of ${counts[table]} rows`);
    console.log(`${table.padEnd(21)} ${n}`);
  }
  console.log('Import complete.');
} catch (err) {
  console.error(`Import failed: ${err.message}`);
  process.exitCode = 1;
} finally {
  sqlite.close();
  await mysql.close();
}
