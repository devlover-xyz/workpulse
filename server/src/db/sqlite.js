// Local database: SQLite via node:sqlite (works in Bun and Node 22+), exposed through the same
// async interface (get/all/run/batch) used by all route code.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MIGRATIONS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../migrations');

export function openSqlite(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  // Migrations, applied once each and recorded. Databases created before this table existed
  // have only run 0001_init.sql, which is idempotent, so replaying it once is harmless.
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  const applied = new Set(db.prepare('SELECT name FROM schema_migrations').all().map((r) => r.name));
  for (const f of fs.readdirSync(MIGRATIONS).filter((n) => n.endsWith('.sql')).sort()) {
    if (applied.has(f)) continue;
    db.exec('BEGIN');
    try {
      db.exec(fs.readFileSync(path.join(MIGRATIONS, f), 'utf8'));
      db.prepare('INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)').run(f, new Date().toISOString());
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
  const norm = (row) => (row ? { ...row } : null);
  return {
    dialect: 'sqlite',
    raw: db,
    async get(sql, ...params) { return norm(db.prepare(sql).get(...params)); },
    async all(sql, ...params) { return db.prepare(sql).all(...params).map(norm); },
    async run(sql, ...params) { return db.prepare(sql).run(...params); },
    /** Runs statements atomically. stmts: [sql, params][] */
    async batch(stmts) {
      db.exec('BEGIN');
      try {
        for (const [sql, params = []] of stmts) db.prepare(sql).run(...params);
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
    async close() { db.close(); },
  };
}
