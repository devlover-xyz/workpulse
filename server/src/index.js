import path from 'node:path';
import { createLocalServer } from './local.js';
import { openMysql } from './db/mysql.js';

const here = import.meta.dir;
const dataDir = process.env.DATA_DIR || path.resolve(here, '../../data');
const jwtSecret = process.env.JWT_SECRET || 'dev-secret-change-me';
if (!process.env.JWT_SECRET && process.env.NODE_ENV === 'production') {
  console.error('JWT_SECRET must be set in production');
  process.exit(1);
}

// DATABASE_URL=mysql://user:pass@host:3306/workpulse selects MySQL; otherwise a SQLite file is used.
const db = process.env.DATABASE_URL ? await openMysql(process.env.DATABASE_URL) : undefined;

// Video meetings: set all three to enable them. LIVEKIT_URL is the public wss:// SFU URL the
// clients connect to; the API key/secret stay on the server and only sign join tokens.
const livekit = process.env.LIVEKIT_URL && process.env.LIVEKIT_API_KEY && process.env.LIVEKIT_API_SECRET
  ? { url: process.env.LIVEKIT_URL, apiKey: process.env.LIVEKIT_API_KEY, apiSecret: process.env.LIVEKIT_API_SECRET }
  : undefined;

const { url } = createLocalServer({
  db,
  dbFile: process.env.DB_FILE || path.join(dataDir, 'workpulse.db'),
  dataDir,
  jwtSecret,
  livekit,
  webDist: process.env.WEB_DIST || path.resolve(here, '../../web/dist'),
  port: Number(process.env.PORT || 4000),
});
console.log(`WorkPulse server listening on ${url} (${db ? 'MySQL' : 'SQLite'}, meetings ${livekit ? 'on' : 'off'})`);
