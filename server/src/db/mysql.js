// Production database: MySQL 8 / MariaDB via mysql2, exposed through the same async interface
// (get/all/run/batch) as db/sqlite.js. Route SQL is written to run unchanged on both; the few
// dialect differences (upserts) go through `upsertSql` in util.js.
import mysql from 'mysql2/promise';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MIGRATIONS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../migrations-mysql');

/** Splits a migration file into statements (no stored procedures, so `;` at line end is enough). */
function statements(sqlText) {
  return sqlText
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n')
    .split(/;\s*(?:\n|$)/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** mysql://user:pass@host:3306/db[?socket=/var/run/mysqld/mysqld.sock] → mysql2 options. */
function connectionOptions(url, { withDatabase = true } = {}) {
  const u = new URL(url);
  if (u.protocol !== 'mysql:') throw new Error('DATABASE_URL must start with mysql://');
  const socketPath = u.searchParams.get('socket');
  return {
    ...(socketPath ? { socketPath } : { host: u.hostname || '127.0.0.1', port: Number(u.port || 3306) }),
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    ...(withDatabase ? { database: decodeURIComponent(u.pathname.replace(/^\//, '')) } : {}),
    charset: 'utf8mb4_bin',
  };
}

/**
 * @param {string} url mysql://user:pass@host:3306/database, or ?socket=/path/to/mysqld.sock to use a unix socket
 * @param {{ createDatabase?: boolean }} opts createDatabase: create the database if missing (tests)
 */
export async function openMysql(url, { createDatabase = false } = {}) {
  const parsed = new URL(url);
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (!database) throw new Error('DATABASE_URL must include a database name, e.g. mysql://user:pass@host/workpulse');

  if (createDatabase) {
    const admin = await mysql.createConnection(connectionOptions(url, { withDatabase: false }));
    await admin.query(`CREATE DATABASE IF NOT EXISTS \`${database.replace(/`/g, '')}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_bin`);
    await admin.end();
  }

  const pool = mysql.createPool({
    ...connectionOptions(url),
    connectionLimit: Number(process.env.DB_POOL_SIZE || 10),
    decimalNumbers: true, // SUM() returns DECIMAL; the routes do arithmetic on it
    supportBigNumbers: false,
    dateStrings: true,
    waitForConnections: true,
  });

  // Migrations, applied once each and recorded.
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name VARCHAR(255) NOT NULL PRIMARY KEY, applied_at VARCHAR(32) NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin`);
  const [done] = await pool.query('SELECT name FROM schema_migrations');
  const applied = new Set(done.map((r) => r.name));
  for (const f of fs.readdirSync(MIGRATIONS).filter((n) => n.endsWith('.sql')).sort()) {
    if (applied.has(f)) continue;
    for (const stmt of statements(fs.readFileSync(path.join(MIGRATIONS, f), 'utf8'))) await pool.query(stmt);
    await pool.query('INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)', [f, new Date().toISOString()]);
  }

  const norm = (row) => (row ? { ...row } : null);
  // pool.query (client-side escaping) rather than execute: LIMIT ? and mixed types just work.
  const q = async (sql, params) => (await pool.query(sql, params))[0];

  return {
    dialect: 'mysql',
    pool,
    async get(sql, ...params) { return norm((await q(sql, params))[0]); },
    async all(sql, ...params) { return (await q(sql, params)).map(norm); },
    async run(sql, ...params) { const r = await q(sql, params); return { changes: r.affectedRows }; },
    /** Runs statements atomically. stmts: [sql, params][] */
    async batch(stmts) {
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        for (const [sql, params = []] of stmts) await conn.query(sql, params);
        await conn.commit();
      } catch (err) {
        await conn.rollback().catch(() => {});
        throw err;
      } finally {
        conn.release();
      }
    },
    async close() { await pool.end(); },
  };
}
