// Creates a demo organization with a week of realistic tracked time.
// Usage: npm run seed -w server   (owner: demo@workpulse.test / password123)
import path from 'node:path';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { openSqlite } from './db/sqlite.js';
import { hashPassword } from './password.js';
import { uid, nowIso } from './util.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = process.env.DATA_DIR || path.resolve(here, '../../data');
const db = openSqlite(process.env.DB_FILE || path.join(dataDir, 'workpulse.db')).raw;
const tx = (d, fn) => { d.exec('BEGIN'); try { fn(); d.exec('COMMIT'); } catch (e) { d.exec('ROLLBACK'); throw e; } };

if (db.prepare('SELECT 1 FROM users WHERE email = ?').get('demo@workpulse.test')) {
  console.log('Demo data already exists (demo@workpulse.test / password123).');
  process.exit(0);
}

// Deterministic pseudo-random numbers so the demo looks the same every time.
let seed = 42;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

// Tiny blurred-looking "screenshot": a soft colour gradient PNG.
function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function gradientPng(w, h, hue) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const i = y * (w * 3 + 1) + 1 + x * 3;
      const band = y < h * 0.12 ? 40 : (x < w * 0.22 ? 70 : 0);
      raw[i] = Math.min(255, 180 + band - hue / 3 + x / 4);
      raw[i + 1] = Math.min(255, 190 + band - y / 3);
      raw[i + 2] = Math.min(255, 210 + band + hue / 6);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const orgId = uid();
const now = nowIso();
const pw = await hashPassword('password123');
const people = [
  { name: 'Demo Owner', email: 'demo@workpulse.test', role: 'owner', rate: 0 },
  { name: 'Budi Santoso', email: 'budi@workpulse.test', role: 'manager', rate: 25 },
  { name: 'Siti Rahma', email: 'siti@workpulse.test', role: 'member', rate: 18 },
  { name: 'Andi Pratama', email: 'andi@workpulse.test', role: 'member', rate: 15, limit: 30 },
  { name: 'Dewi Lestari', email: 'dewi@workpulse.test', role: 'member', rate: 20 },
].map((p) => ({ ...p, id: uid() }));
const projects = [
  { name: 'Website Redesign', color: '#16a34a', client: 'PT Maju Jaya' },
  { name: 'Mobile App', color: '#dc2626', client: 'Globex' },
  { name: 'Internal', color: '#4f46e5', client: null },
].map((p) => ({ ...p, id: uid() }));
const APPS = [['Visual Studio Code', ''], ['Google Chrome', 'github.com'], ['Google Chrome', 'stackoverflow.com'], ['Figma', ''], ['Slack', ''], ['Google Chrome', 'docs.google.com'], ['Terminal', '']];

const MIN = 60000;
const shotsDir = path.join(dataDir, 'screenshots', orgId);
fs.mkdirSync(shotsDir, { recursive: true });

tx(db, () => {
  db.prepare('INSERT INTO orgs (id, name, settings, created_at) VALUES (?, ?, ?, ?)').run(orgId, 'Amanah Codeworks (demo)', JSON.stringify({ currency: 'USD' }), now);
  for (const p of people) {
    db.prepare(`INSERT INTO users (id, org_id, name, email, password_hash, role, hourly_rate, weekly_limit_hours, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(p.id, orgId, p.name, p.email, pw, p.role, p.rate, p.limit ?? null, now);
  }
  for (const p of projects) {
    db.prepare('INSERT INTO projects (id, org_id, name, client, color, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(p.id, orgId, p.name, p.client, p.color, now);
  }
  const insEntry = db.prepare(`INSERT INTO time_entries (id, org_id, user_id, project_id, start_at, end_at, source, status, note, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const insAct = db.prepare('INSERT OR REPLACE INTO activity (user_id, minute_at, entry_id, project_id, active_seconds, total_seconds) VALUES (?, ?, ?, ?, ?, ?)');
  const insApp = db.prepare(`INSERT INTO app_usage (user_id, hour_at, app, domain, seconds) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (user_id, hour_at, app, domain) DO UPDATE SET seconds = MIN(3600, seconds + excluded.seconds)`);
  const insShot = db.prepare(`INSERT INTO screenshots (id, org_id, user_id, entry_id, taken_at, file, blurred, app, activity_pct, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`);

  const nowMs = Date.now();
  for (let d = 6; d >= 0; d--) {
    const day = new Date(); day.setHours(0, 0, 0, 0); day.setDate(day.getDate() - d);
    if ([0, 6].includes(day.getDay()) && d !== 0) continue; // weekends off (except today for the demo)
    for (const person of people.slice(1)) {
      const blocks = [[9, 12], [13, 17 + Math.floor(rnd() * 2)]];
      for (const [h1, h2] of blocks) {
        const start = day.getTime() + h1 * 3600000 + Math.floor(rnd() * 25) * MIN;
        let end = day.getTime() + h2 * 3600000 + Math.floor(rnd() * 20) * MIN;
        if (start >= nowMs - 10 * MIN) continue;
        end = Math.min(end, nowMs - 2 * MIN);
        const project = projects[Math.floor(rnd() * projects.length)];
        const entryId = uid();
        insEntry.run(entryId, orgId, person.id, project.id, new Date(start).toISOString(), new Date(end).toISOString(), 'tracker', 'approved', null, now, now);
        const focus = 0.55 + rnd() * 0.4;
        for (let t = start; t < end; t += MIN) {
          const active = Math.max(0, Math.min(60, Math.round(60 * (focus + (rnd() - 0.5) * 0.5))));
          insAct.run(person.id, new Date(t).toISOString(), entryId, project.id, active, 60);
          const [app, domain] = APPS[Math.floor(rnd() * APPS.length)];
          insApp.run(person.id, new Date(Math.floor(t / 3600000) * 3600000).toISOString(), app, domain, 60);
        }
        for (let w = start; w + 10 * MIN <= end; w += 10 * MIN) {
          const id = uid();
          const file = path.join(orgId, `${id}.png`);
          fs.writeFileSync(path.join(dataDir, 'screenshots', file), gradientPng(160, 100, Math.floor(rnd() * 120)));
          insShot.run(id, orgId, person.id, entryId, new Date(w + Math.floor(rnd() * 10) * MIN).toISOString(), file, APPS[Math.floor(rnd() * APPS.length)][0], Math.round(focus * 100), now);
        }
      }
    }
  }
  // One pending manual-time request so the approval flow is visible.
  const y = new Date(); y.setHours(0, 0, 0, 0); y.setDate(y.getDate() - 1);
  insEntry.run(uid(), orgId, people[3].id, projects[0].id, new Date(y.getTime() + 19 * 3600000).toISOString(),
    new Date(y.getTime() + 20.5 * 3600000).toISOString(), 'manual', 'pending', 'Client call from my phone', now, now);
});

console.log('Demo data created. Sign in with demo@workpulse.test / password123 (members: budi@, siti@, andi@, dewi@ — same password).');
