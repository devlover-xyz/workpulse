// Writes a consistent snapshot of the live database (safe while the server is running).
//   bun server/src/backup.js /data/backup.db
import path from 'node:path';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const dataDir = process.env.DATA_DIR || path.resolve(import.meta.dir, '../../data');
const source = process.env.DB_FILE || path.join(dataDir, 'workpulse.db');
const target = process.argv[2] || path.join(dataDir, 'backup.db');
fs.rmSync(target, { force: true });
const db = new DatabaseSync(source);
db.prepare('VACUUM INTO ?').run(target);
db.close();
console.log(`Backup written to ${target}`);
