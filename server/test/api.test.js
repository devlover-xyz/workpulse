import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createLocalServer } from '../src/local.js';
import { openMysql } from '../src/db/mysql.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
let server, base, dataDir, db, mysqlDbName;

async function call(method, url, { token, body } = {}) {
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = text;
  try { data = JSON.parse(text); } catch { /* csv / empty */ }
  return { status: res.status, data, headers: res.headers };
}

const iso = (ms) => new Date(ms).toISOString();
const H = 3600 * 1000;
let owner, member, member2, projectA, projectB;

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-test-'));
  // API_URL lets the same suite run against `wrangler dev` (Workers + D1 + R2).
  if (process.env.API_URL) {
    base = `${process.env.API_URL}/api`;
    return;
  }
  // TEST_DATABASE_URL=mysql://root@127.0.0.1:3306 runs the suite against MySQL in a throwaway database.
  if (process.env.TEST_DATABASE_URL) {
    const url = new URL(process.env.TEST_DATABASE_URL);
    mysqlDbName = `workpulse_test_${randomUUID().slice(0, 8)}`;
    url.pathname = `/${mysqlDbName}`;
    db = await openMysql(url.toString(), { createDatabase: true });
  }
  ({ server } = createLocalServer({ db, dbFile: ':memory:', dataDir, jwtSecret: 'test', port: 0 }));
  base = `http://127.0.0.1:${server.port}/api`;
});

after(async () => {
  server?.stop(true);
  if (mysqlDbName) {
    await db.pool.query(`DROP DATABASE \`${mysqlDbName}\``);
    await db.close();
  }
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('register validates input and creates org with owner + default project', async () => {
  const bad = await call('POST', '/auth/register', { body: { orgName: 'X', name: 'A', email: 'nope', password: 'short' } });
  assert.equal(bad.status, 400);
  const res = await call('POST', '/auth/register', { body: { orgName: 'Acme', name: 'Olivia Owner', email: 'Owner@Acme.test', password: 'password123' } });
  assert.equal(res.status, 201);
  assert.equal(res.data.user.role, 'owner');
  assert.equal(res.data.user.email, 'owner@acme.test');
  assert.equal(res.data.user.password_hash, undefined);
  assert.equal(res.data.org.settings.screenshotIntervalMin, 10);
  assert.equal(res.data.org.settings.screenshotBlur, 'medium');
  owner = res.data;
  const dup = await call('POST', '/auth/register', { body: { orgName: 'B', name: 'B', email: 'owner@acme.test', password: 'password123' } });
  assert.equal(dup.status, 409);
  const projects = await call('GET', '/projects', { token: owner.token });
  assert.deepEqual(projects.data.map((p) => p.name), ['General']);
});

test('login works and rejects bad credentials; protected routes need a token', async () => {
  assert.equal((await call('POST', '/auth/login', { body: { email: 'owner@acme.test', password: 'wrong-pass' } })).status, 401);
  const ok = await call('POST', '/auth/login', { body: { email: 'OWNER@acme.test', password: 'password123' } });
  assert.equal(ok.status, 200);
  assert.ok(ok.data.token);
  assert.equal((await call('GET', '/me')).status, 401);
  assert.equal((await call('GET', '/me', { token: 'garbage' })).status, 401);
});

test('owner manages members and projects; members cannot', async () => {
  const m = await call('POST', '/members', { token: owner.token, body: { name: 'Mia Member', email: 'mia@acme.test', password: 'password123', hourly_rate: 20 } });
  assert.equal(m.status, 201);
  const m2 = await call('POST', '/members', { token: owner.token, body: { name: 'Max Member', email: 'max@acme.test', password: 'password123', hourly_rate: 30, weekly_limit_hours: 1 } });
  assert.equal(m2.status, 201);
  member = (await call('POST', '/auth/login', { body: { email: 'mia@acme.test', password: 'password123' } })).data;
  member2 = (await call('POST', '/auth/login', { body: { email: 'max@acme.test', password: 'password123' } })).data;

  assert.equal((await call('POST', '/members', { token: member.token, body: { name: 'x', email: 'x@acme.test', password: 'password123' } })).status, 403);
  assert.equal((await call('POST', '/projects', { token: member.token, body: { name: 'Nope' } })).status, 403);
  const members = await call('GET', '/members', { token: member.token });
  assert.deepEqual(members.data.map((u) => u.email), ['mia@acme.test']);

  projectA = (await call('POST', '/projects', { token: owner.token, body: { name: 'Website', color: '#16a34a', client: 'Globex' } })).data;
  projectB = (await call('POST', '/projects', { token: owner.token, body: { name: 'Mobile App', color: '#dc2626' } })).data;
  assert.equal((await call('POST', '/projects', { token: owner.token, body: { name: 'website' } })).status, 409);
  assert.equal((await call('POST', '/projects', { token: owner.token, body: { name: 'Bad', color: 'red' } })).status, 400);
});

test('org settings are validated and only the owner can change them', async () => {
  assert.equal((await call('PATCH', '/org', { token: member.token, body: { settings: { idleTimeoutMin: 3 } } })).status, 403);
  assert.equal((await call('PATCH', '/org', { token: owner.token, body: { settings: { idleTimeoutMin: 0 } } })).status, 400);
  assert.equal((await call('PATCH', '/org', { token: owner.token, body: { settings: { hacker: true } } })).status, 400);
  const ok = await call('PATCH', '/org', { token: owner.token, body: { settings: { idleTimeoutMin: 3, blurScreenshots: false } } });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.settings.idleTimeoutMin, 3);
  assert.equal(ok.data.settings.screenshotIntervalMin, 10);
  assert.equal(ok.data.settings.screenshotBlur, 'none', 'legacy boolean maps to a blur level');
  // Blur levels
  assert.equal((await call('PATCH', '/org', { token: owner.token, body: { settings: { screenshotBlur: 'extreme' } } })).status, 400);
  const light = await call('PATCH', '/org', { token: owner.token, body: { settings: { screenshotBlur: 'light' } } });
  assert.equal(light.data.settings.screenshotBlur, 'light');
  assert.equal(light.data.settings.blurScreenshots, true);
  const none = await call('PATCH', '/org', { token: owner.token, body: { settings: { screenshotBlur: 'none' } } });
  assert.equal(none.data.settings.blurScreenshots, false);
  const cfg = await call('GET', '/tracker/config', { token: member.token });
  assert.equal(cfg.data.settings.idleTimeoutMin, 3);
  assert.equal(cfg.data.projects.length, 3);
});

test('tracker sync is idempotent and feeds reports', async () => {
  const entryId = randomUUID();
  const start = Date.parse('2026-11-10T02:00:00.000Z');
  const body = { project_id: projectA.id, start_at: iso(start), end_at: iso(start + H), running: true };
  assert.equal((await call('PUT', `/tracker/entries/${entryId}`, { token: member.token, body })).status, 200);
  assert.equal((await call('PUT', `/tracker/entries/${entryId}`, { token: member.token, body })).status, 200); // replay
  // Another user cannot hijack the entry id.
  assert.equal((await call('PUT', `/tracker/entries/${entryId}`, { token: member2.token, body })).status, 403);

  const samples = Array.from({ length: 60 }, (_, i) => ({
    minute_at: iso(start + i * 60000), entry_id: entryId, project_id: projectA.id, total_seconds: 60, active_seconds: i < 45 ? 60 : 0,
  }));
  assert.equal((await call('POST', '/tracker/activity', { token: member.token, body: { samples } })).status, 200);
  assert.equal((await call('POST', '/tracker/activity', { token: member.token, body: { samples } })).status, 200); // replay
  assert.equal((await call('POST', '/tracker/activity', { token: member.token, body: { samples: [{ ...samples[0], total_seconds: 99 }] } })).status, 400);

  const hour = '2026-11-10T02:00:00.000Z';
  await call('POST', '/tracker/apps', { token: member.token, body: { usage: [
    { hour_at: hour, app: 'Code', seconds: 2000 },
    { hour_at: hour, app: 'Google Chrome', domain: 'GitHub.com', seconds: 1000 },
  ] } });
  await call('POST', '/tracker/apps', { token: member.token, body: { usage: [{ hour_at: hour, app: 'Code', seconds: 2400 }] } });

  const shotId = randomUUID();
  const shot = { id: shotId, entry_id: entryId, taken_at: iso(start + 600000), image: PNG, blurred: true, app: 'Code', activity_pct: 80 };
  assert.equal((await call('POST', '/tracker/screenshots', { token: member.token, body: shot })).status, 201);
  assert.equal((await call('POST', '/tracker/screenshots', { token: member.token, body: shot })).data.duplicate, true);
  assert.equal((await call('POST', '/tracker/screenshots', { token: member.token, body: { ...shot, id: randomUUID(), image: 'data:text/html;base64,AAAA' } })).status, 400);

  // Stop the timer.
  await call('PUT', `/tracker/entries/${entryId}`, { token: member.token, body: { ...body, running: false } });

  const range = '?from=2026-11-10T00:00:00.000Z&to=2026-11-11T00:00:00.000Z&tz=0';
  const sum = await call('GET', `/reports/summary${range}`, { token: owner.token });
  assert.equal(sum.status, 200);
  const mia = sum.data.byMember.find((m) => m.name === 'Mia Member');
  assert.equal(mia.seconds, 3600);
  assert.equal(mia.tracked_seconds, 3600);
  assert.equal(mia.activity_pct, 75);
  assert.equal(mia.idle_seconds, 900);
  assert.equal(mia.earnings, 20);
  assert.equal(sum.data.byProject[0].name, 'Website');
  assert.deepEqual(sum.data.byDay, [{ date: '2026-11-10', seconds: 3600 }]);

  // Members only see themselves.
  const own = await call('GET', `/reports/summary${range}`, { token: member2.token });
  assert.deepEqual(own.data.byMember.map((m) => m.name), ['Max Member']);
  assert.equal((await call('GET', `/reports/summary${range}&user_id=${member.data?.user?.id || mia.user_id}`, { token: member2.token })).status, 403);

  const apps = await call('GET', `/reports/apps${range}`, { token: owner.token });
  assert.deepEqual(apps.data.apps.map((a) => [a.app, a.seconds]), [['Code', 2400], ['Google Chrome', 1000]]);
  assert.deepEqual(apps.data.websites.map((w) => w.domain), ['github.com']);

  const tl = await call('GET', `/timeline${range}&user_id=${mia.user_id}`, { token: owner.token });
  assert.equal(tl.data.entries.length, 1);
  assert.equal(tl.data.entries[0].activity_pct, 75);
  assert.equal(tl.data.activity.length, 60);
  assert.equal(tl.data.screenshots.length, 1);

  const img = await fetch(`${base}/screenshots/${shotId}/image?token=${owner.token}`);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/png');
  assert.equal((await fetch(`${base}/screenshots/${shotId}/image?token=${member2.token}`)).status, 404);
  // Query-string tokens are only accepted on the image route.
  assert.equal((await fetch(`${base}/me?token=${owner.token}`)).status, 401);

  const csv = await call('GET', `/reports/export.csv${range}`, { token: owner.token });
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  const lines = csv.data.trim().split('\n');
  assert.equal(lines.length, 2);
  assert.match(lines[1], /Mia Member,mia@acme.test,Website,.*,1\.00,tracker,75,20,20\.00/);
});

test('discarding idle time shrinks the entry and drops activity outside it', async () => {
  const entryId = randomUUID();
  const start = Date.parse('2026-11-09T05:00:00.000Z');
  await call('PUT', `/tracker/entries/${entryId}`, { token: member.token, body: { start_at: iso(start), end_at: iso(start + 30 * 60000) } });
  const samples = Array.from({ length: 30 }, (_, i) => ({ minute_at: iso(start + i * 60000), entry_id: entryId, total_seconds: 60, active_seconds: 30 }));
  await call('POST', '/tracker/activity', { token: member.token, body: { samples } });
  await call('PUT', `/tracker/entries/${entryId}`, { token: member.token, body: { start_at: iso(start), end_at: iso(start + 10 * 60000) } });
  const tl = await call('GET', `/timeline?from=2026-11-09T00:00:00Z&to=2026-11-10T00:00:00Z`, { token: member.token });
  assert.equal(tl.data.activity.length, 10);
  assert.equal(tl.data.entries[0].duration_seconds, 600);
});

test('members and managers can delete a range from the timeline: entries are split, activity and screenshots removed', async () => {
  const entryId = randomUUID();
  const start = Date.parse('2026-11-08T08:00:00.000Z');
  await call('PUT', `/tracker/entries/${entryId}`, { token: member.token, body: { start_at: iso(start), end_at: iso(start + H), running: false } });
  const samples = Array.from({ length: 60 }, (_, i) => ({ minute_at: iso(start + i * 60000), entry_id: entryId, total_seconds: 60, active_seconds: 30 }));
  await call('POST', '/tracker/activity', { token: member.token, body: { samples } });
  for (const m of [5, 25, 45]) {
    await call('POST', '/tracker/screenshots', { token: member.token, body: { id: randomUUID(), entry_id: entryId, taken_at: iso(start + m * 60000), image: PNG } });
  }
  const userId = member.user.id;
  const body = { user_id: userId, from: iso(start + 20 * 60000), to: iso(start + 30 * 60000) };

  // Another member cannot delete someone else's time; the member themselves can.
  assert.equal((await call('POST', '/timeline/delete-range', { token: member2.token, body })).status, 403);
  const res = await call('POST', '/timeline/delete-range', { token: member.token, body });
  assert.equal(res.status, 200);
  assert.deepEqual(res.data, { entries: 1, screenshots: 1, seconds: 600 });

  const tl = await call('GET', `/timeline?from=2026-11-08T00:00:00Z&to=2026-11-09T00:00:00Z`, { token: member.token });
  assert.deepEqual(tl.data.entries.map((e) => [e.start_at, e.end_at]), [
    [iso(start), iso(start + 20 * 60000)],
    [iso(start + 30 * 60000), iso(start + H)],
  ]);
  assert.equal(tl.data.activity.length, 50);
  assert.equal(tl.data.screenshots.length, 2);
  const tail = tl.data.entries[1];
  assert.ok(tl.data.activity.filter((a) => a.minute_at >= tail.start_at).every((a) => a.entry_id === tail.id));
  assert.equal(tail.activity_pct, 50);

  // Deleting a whole entry removes it.
  await call('POST', '/timeline/delete-range', { token: owner.token, body: { ...body, from: iso(start - H), to: iso(start + 20 * 60000) } });
  const tl2 = await call('GET', `/timeline?from=2026-11-08T00:00:00Z&to=2026-11-09T00:00:00Z`, { token: member.token });
  assert.equal(tl2.data.entries.length, 1);
});

test('boards: lists, cards, labels, members, checklists, comments, activity and card time', async () => {
  const P = projectB.id;
  // The first visit creates the three default lists and the colour labels; members can open boards too.
  let board = (await call('GET', `/boards/${P}`, { token: member.token })).data;
  assert.deepEqual(board.lists.map((l) => l.name), ['To do', 'In progress', 'Done']);
  assert.equal(board.labels.length, 6);
  assert.equal(board.cards.length, 0);
  assert.ok(board.members.some((m) => m.id === member2.user.id), 'members see the roster to assign cards');
  assert.equal(Object.keys(board.members[0]).sort().join(), 'id,name', 'only names are exposed');
  assert.equal((await call('GET', `/boards/${P}`, { token: owner.token })).data.lists.length, 3, 'defaults are created once');
  const [todo, doing, done] = board.lists;

  // Lists
  const review = await call('POST', `/boards/${P}/lists`, { token: member.token, body: { name: 'Review' } });
  assert.equal(review.status, 201);
  assert.ok(review.data.pos > done.pos);
  assert.equal((await call('POST', `/boards/${P}/lists`, { token: member.token, body: { name: '' } })).status, 400);
  assert.equal((await call('PATCH', `/lists/${review.data.id}`, { token: member.token, body: { name: 'QA', pos: (todo.pos + doing.pos) / 2 } })).data.name, 'QA');
  board = (await call('GET', `/boards/${P}`, { token: member.token })).data;
  assert.deepEqual(board.lists.map((l) => l.name), ['To do', 'QA', 'In progress', 'Done']);

  // Cards
  assert.equal((await call('POST', `/lists/${todo.id}/cards`, { token: member.token, body: {} })).status, 400);
  const a = (await call('POST', `/lists/${todo.id}/cards`, { token: member.token, body: { title: 'Design login page' } })).data;
  const b = (await call('POST', `/lists/${todo.id}/cards`, { token: owner.token, body: { title: 'Write API docs' } })).data;
  assert.ok(b.pos > a.pos);
  assert.equal(a.list_name, 'To do');
  assert.equal(a.activity[0].type, 'created');

  // Details: description, due date, labels, members
  const due = '2026-11-20T10:00:00.000Z';
  let card = (await call('PATCH', `/cards/${a.id}`, {
    token: member.token,
    body: { description: 'Use the new brand colours', due_at: due, label_ids: [board.labels[0].id, board.labels[1].id], member_ids: [member.user.id, member2.user.id] },
  })).data;
  assert.equal(card.description, 'Use the new brand colours');
  assert.equal(card.due_at, due);
  assert.equal(card.label_ids.length, 2);

  // Rich text descriptions are stored as a cleaned document: unknown nodes, attributes and
  // script links never reach other people's browsers.
  const rich = {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 9, onclick: 'x()' }, content: [{ type: 'text', text: 'Plan', marks: [{ type: 'bold' }, { type: 'evil' }] }] },
      { type: 'paragraph', content: [
        { type: 'text', text: 'docs', marks: [{ type: 'link', attrs: { href: 'https://example.com/a', onclick: 'x()' } }] },
        { type: 'text', text: 'bad', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] },
      ] },
      { type: 'script', content: [{ type: 'text', text: 'alert(1)' }] },
      { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'one' }] }] }] },
    ],
  };
  const saved = JSON.parse((await call('PATCH', `/cards/${a.id}`, { token: member.token, body: { description: JSON.stringify(rich) } })).data.description);
  assert.deepEqual(saved.content[0], { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Plan', marks: [{ type: 'bold' }] }] });
  assert.deepEqual(saved.content[1].content[0].marks, [{ type: 'link', attrs: { href: 'https://example.com/a', target: '_blank', rel: 'noopener noreferrer nofollow' } }]);
  assert.deepEqual(saved.content[1].content[1], { type: 'text', text: 'bad' });
  assert.equal(saved.content.length, 3);
  assert.equal(saved.content[2].type, 'bulletList');
  assert.ok(!JSON.stringify(saved).includes('script') && !JSON.stringify(saved).includes('onclick'));
  // An empty document clears the description; plain text still works.
  const emptyDoc = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph' }] });
  assert.equal((await call('PATCH', `/cards/${a.id}`, { token: member.token, body: { description: emptyDoc } })).data.description, null);
  assert.equal((await call('PATCH', `/cards/${a.id}`, { token: member.token, body: { description: 'Use the new brand colours' } })).data.description, 'Use the new brand colours');
  assert.deepEqual([...card.member_ids].sort(), [member.user.id, member2.user.id].sort());
  card = (await call('PATCH', `/cards/${a.id}`, { token: member.token, body: { label_ids: [board.labels[0].id], member_ids: [member.user.id], due_done: true } })).data;
  assert.deepEqual(card.label_ids, [board.labels[0].id]);
  assert.deepEqual(card.member_ids, [member.user.id]);
  assert.equal(card.due_done, true);
  assert.ok(card.activity.some((x) => x.type === 'member_removed' && x.data.name === member2.user.name));
  assert.equal((await call('PATCH', `/cards/${a.id}`, { token: member.token, body: { label_ids: ['nope'] } })).status, 400);
  assert.equal((await call('PATCH', `/cards/${a.id}`, { token: member.token, body: { member_ids: ['nope'] } })).status, 400);
  assert.equal((await call('PATCH', `/cards/${a.id}`, { token: member.token, body: { due_at: 'soon' } })).status, 400);

  // Labels can be renamed, added and removed
  const lbl = await call('POST', `/boards/${P}/labels`, { token: member.token, body: { name: 'Urgent', color: '#dc2626' } });
  assert.equal(lbl.status, 201);
  assert.equal((await call('POST', `/boards/${P}/labels`, { token: member.token, body: { name: 'x', color: 'red' } })).status, 400);
  assert.equal((await call('PATCH', `/labels/${board.labels[0].id}`, { token: member.token, body: { name: 'Design' } })).data.name, 'Design');
  await call('PATCH', `/cards/${a.id}`, { token: member.token, body: { label_ids: [board.labels[0].id, lbl.data.id] } });
  assert.equal((await call('DELETE', `/labels/${lbl.data.id}`, { token: member.token })).status, 204);
  assert.deepEqual((await call('GET', `/cards/${a.id}`, { token: member.token })).data.label_ids, [board.labels[0].id]);

  // Moving a card between lists is logged
  card = (await call('PATCH', `/cards/${a.id}`, { token: member.token, body: { list_id: doing.id } })).data;
  assert.equal(card.list_name, 'In progress');
  assert.deepEqual(card.activity[0].data, { from: 'To do', to: 'In progress' });
  await call('PATCH', `/cards/${b.id}`, { token: owner.token, body: { list_id: doing.id, pos: card.pos / 2 } });
  board = (await call('GET', `/boards/${P}`, { token: member.token })).data;
  assert.deepEqual(board.cards.filter((k) => k.list_id === doing.id).map((k) => k.title), ['Write API docs', 'Design login page']);

  // Checklists
  card = (await call('POST', `/cards/${a.id}/checklists`, { token: member.token, body: { name: 'Steps' } })).data;
  const cl = card.checklists[0];
  await call('POST', `/checklists/${cl.id}/items`, { token: member.token, body: { title: 'Wireframe' } });
  card = (await call('POST', `/checklists/${cl.id}/items`, { token: member.token, body: { title: 'Review with client' } })).data;
  assert.deepEqual(card.checklists[0].items.map((i) => i.title), ['Wireframe', 'Review with client']);
  card = (await call('PATCH', `/checklist-items/${card.checklists[0].items[0].id}`, { token: member2.token, body: { done: true } })).data;
  assert.equal(card.checklists[0].items[0].done, true);
  assert.equal(card.activity[0].type, 'item_done');
  card = (await call('DELETE', `/checklist-items/${card.checklists[0].items[1].id}`, { token: member.token })).data;
  assert.equal(card.checklists[0].items.length, 1);

  // Comments: only the author edits; author or a manager deletes
  card = (await call('POST', `/cards/${a.id}/comments`, { token: member.token, body: { body: 'First draft is up' } })).data;
  const comment = card.comments[0];
  assert.equal(comment.user_name, member.user.name);
  assert.equal((await call('PATCH', `/comments/${comment.id}`, { token: member2.token, body: { body: 'hijack' } })).status, 403);
  assert.equal((await call('DELETE', `/comments/${comment.id}`, { token: member2.token })).status, 403);
  assert.equal((await call('PATCH', `/comments/${comment.id}`, { token: member.token, body: { body: 'First draft is up (v2)' } })).data.comments[0].body, 'First draft is up (v2)');
  await call('POST', `/cards/${a.id}/comments`, { token: member2.token, body: { body: 'Looks good' } });

  // The board summarises each card
  board = (await call('GET', `/boards/${P}`, { token: member.token })).data;
  // The desktop tracker can run on a card (started from the board): the entry takes the card's
  // project, counts on the card, and the card shows who is tracking right now.
  const liveId = '11111111-2222-4333-8444-555555555555';
  const live = await call('PUT', `/tracker/entries/${liveId}`, {
    token: member.token, body: { card_id: a.id, start_at: '2026-11-02T03:00:00.000Z', end_at: '2026-11-02T03:30:00.000Z', running: true },
  });
  assert.equal(live.status, 200);
  assert.equal(live.data.card_id, a.id);
  assert.equal(live.data.project_id, a.project_id);
  await call('POST', '/tracker/heartbeat', { token: member.token, body: { current_entry_id: liveId } });
  let timed = (await call('GET', `/cards/${a.id}`, { token: owner.token })).data.time;
  assert.deepEqual(timed.tracking.map((t) => t.user_id), [member.user.id]);
  assert.ok(timed.entries.some((e) => e.id === liveId && e.source === 'tracker'));
  await call('PUT', `/tracker/entries/${liveId}`, {
    token: member.token, body: { card_id: a.id, start_at: '2026-11-02T03:00:00.000Z', end_at: '2026-11-02T03:30:00.000Z', running: false },
  });
  timed = (await call('GET', `/cards/${a.id}`, { token: owner.token })).data.time;
  assert.deepEqual(timed.tracking, []);
  // A card that no longer exists does not block the sync.
  const orphan = await call('PUT', '/tracker/entries/11111111-2222-4333-8444-666666666666', {
    token: member.token, body: { card_id: 'gone', start_at: '2026-11-02T04:00:00.000Z', end_at: '2026-11-02T04:10:00.000Z', running: false },
  });
  assert.equal(orphan.status, 200);
  assert.equal(orphan.data.card_id, null);

  const summary = board.cards.find((k) => k.id === a.id);
  assert.equal(summary.comments, 2);
  assert.equal(summary.check_total, 1);
  assert.equal(summary.check_done, 1);
  assert.equal(summary.has_description, true);
  assert.equal(summary.description, undefined);

  // Manual time can be logged against a card; the entry takes the card's project
  const day = Date.parse('2026-11-03T00:00:00.000Z');
  const entry = await call('POST', '/entries', { token: member.token, body: { card_id: a.id, project_id: projectA.id, start_at: iso(day + 2 * H), end_at: iso(day + 3.5 * H), note: 'Login page design' } });
  assert.equal(entry.status, 201);
  assert.equal(entry.data.project_id, P);
  assert.equal(entry.data.card_title, 'Design login page');
  assert.equal((await call('POST', '/entries', { token: member.token, body: { card_id: 'nope', start_at: iso(day + 5 * H), end_at: iso(day + 6 * H), note: 'x' } })).status, 400);
  card = (await call('GET', `/cards/${a.id}`, { token: member.token })).data;
  assert.equal(card.time.seconds, 5400 + 1800); // manual time + the tracked half hour above
  assert.equal(card.time.entries.length, 2);
  assert.equal((await call('GET', `/boards/${P}`, { token: member.token })).data.cards.find((k) => k.id === a.id).tracked_seconds, 5400 + 1800);
  assert.equal((await call('GET', `/timeline?from=${iso(day)}&to=${iso(day + 24 * H)}`, { token: member.token })).data.entries[0].card_title, 'Design login page');
  assert.deepEqual((await call('GET', `/cards?project_id=${P}`, { token: member.token })).data.map((k) => k.title), ['Write API docs', 'Design login page']);
  // Moving the entry to another project unlinks the card
  const moved = await call('PATCH', `/entries/${entry.data.id}`, { token: owner.token, body: { project_id: projectA.id } });
  assert.equal(moved.data.card_title, null);
  await call('PATCH', `/entries/${entry.data.id}`, { token: owner.token, body: { card_id: a.id } });

  // Board index counts open, overdue and "mine"
  await call('PATCH', `/cards/${b.id}`, { token: owner.token, body: { due_at: '2020-01-01T00:00:00.000Z' } });
  const index = (await call('GET', '/boards', { token: member.token })).data.find((p) => p.id === P);
  assert.equal(index.cards, 2);
  assert.equal(index.overdue, 1);
  assert.equal(index.mine, 1);

  // Archive and restore
  await call('PATCH', `/cards/${b.id}`, { token: member.token, body: { archived: true } });
  await call('PATCH', `/lists/${doing.id}`, { token: member.token, body: { archived: true } });
  board = (await call('GET', `/boards/${P}`, { token: member.token })).data;
  assert.deepEqual(board.lists.map((l) => l.name), ['To do', 'QA', 'Done']);
  assert.equal(board.cards.length, 0, 'cards of an archived list are hidden with it');
  const archive = (await call('GET', `/boards/${P}/archive`, { token: member.token })).data;
  assert.deepEqual(archive.cards.map((k) => k.title), ['Write API docs']);
  assert.deepEqual(archive.lists.map((l) => [l.name, l.cards]), [['In progress', 1]]);
  assert.equal((await call('PATCH', `/cards/${b.id}`, { token: member.token, body: { archived: false } })).status, 409);
  assert.equal((await call('POST', `/lists/${doing.id}/cards`, { token: member.token, body: { title: 'x' } })).status, 409);
  await call('PATCH', `/lists/${doing.id}`, { token: member.token, body: { archived: false } });
  assert.equal((await call('PATCH', `/cards/${b.id}`, { token: member.token, body: { archived: false } })).status, 200);
  assert.equal((await call('GET', `/boards/${P}`, { token: member.token })).data.cards.length, 2);

  // Deleting: managers or the creator. The logged time stays, unlinked.
  assert.equal((await call('DELETE', `/cards/${b.id}`, { token: member.token })).status, 403, 'created by the owner');
  assert.equal((await call('DELETE', `/cards/${a.id}`, { token: member.token })).status, 204, 'own card');
  assert.equal((await call('GET', `/cards/${a.id}`, { token: member.token })).status, 404);
  const kept = (await call('GET', `/entries?from=${iso(day)}&to=${iso(day + 24 * H)}`, { token: member.token })).data[0];
  assert.equal(kept.id, entry.data.id);
  assert.equal(kept.card_id, null);
  await call('DELETE', `/entries/${entry.data.id}`, { token: owner.token });

  // Other organizations cannot see or touch any of it
  const other = (await call('POST', '/auth/register', { body: { orgName: 'Other Co', name: 'Otto', email: 'otto@other.test', password: 'password123' } })).data;
  assert.equal((await call('GET', `/boards/${P}`, { token: other.token })).status, 404);
  assert.equal((await call('GET', `/cards/${b.id}`, { token: other.token })).status, 404);
  assert.equal((await call('PATCH', `/cards/${b.id}`, { token: other.token, body: { title: 'x' } })).status, 404);
  assert.equal((await call('POST', `/lists/${todo.id}/cards`, { token: other.token, body: { title: 'x' } })).status, 404);
  assert.equal((await call('PATCH', `/labels/${board.labels[0].id}`, { token: other.token, body: { name: 'x' } })).status, 404);
  assert.equal((await call('GET', `/cards?project_id=${P}`, { token: other.token })).status, 404);
  // Deleting an organization removes its boards
  const otherProject = (await call('GET', '/projects', { token: other.token })).data[0];
  const otherBoard = (await call('GET', `/boards/${otherProject.id}`, { token: other.token })).data;
  const otherCard = (await call('POST', `/lists/${otherBoard.lists[0].id}/cards`, { token: other.token, body: { title: 'Temp' } })).data;
  await call('POST', `/cards/${otherCard.id}/comments`, { token: other.token, body: { body: 'bye' } });
  assert.equal((await call('DELETE', '/org', { token: other.token, body: { confirm_name: 'Other Co', password: 'password123' } })).status, 204);
  assert.equal((await call('GET', '/boards', { token: owner.token })).status, 200);
});

test('manual time is auto-approved by default', async () => {
  const day = Date.parse('2026-11-12T00:00:00.000Z');
  const cfg = await call('GET', '/me', { token: member.token });
  assert.equal(cfg.data.org.settings.manualTimeApproval, false);
  const created = await call('POST', '/entries', { token: member.token, body: { project_id: projectB.id, start_at: iso(day + 5 * H), end_at: iso(day + 6 * H), note: 'Offline workshop' } });
  assert.equal(created.status, 201);
  assert.equal(created.data.status, 'approved');
  const tl = await call('GET', `/timeline?from=${iso(day)}&to=${iso(day + 24 * H)}`, { token: member.token });
  assert.deepEqual(tl.data.entries.map((e) => [e.source, e.status]), [['manual', 'approved']]);
  // Members cannot delete time once it is approved.
  assert.equal((await call('DELETE', `/entries/${created.data.id}`, { token: member.token })).status, 403);
  assert.equal((await call('DELETE', `/entries/${created.data.id}`, { token: owner.token })).status, 204);
});

test('manual time: needs a note, cannot overlap, requires approval when enabled, managers approve', async () => {
  const day = Date.parse('2026-11-10T00:00:00.000Z');
  const base2 = { project_id: projectB.id, start_at: iso(day + 5 * H), end_at: iso(day + 7 * H) };
  assert.equal((await call('PATCH', '/org', { token: owner.token, body: { settings: { manualTimeApproval: true } } })).status, 200);
  assert.equal((await call('POST', '/entries', { token: member.token, body: base2 })).status, 400); // no note
  const overlap = await call('POST', '/entries', { token: member.token, body: { ...base2, start_at: iso(day + 2.5 * H), note: 'meeting' } });
  assert.equal(overlap.status, 409);
  const future = await call('POST', '/entries', { token: member.token, body: { ...base2, start_at: iso(Date.now() + 2 * H), end_at: iso(Date.now() + 3 * H), note: 'x' } });
  assert.equal(future.status, 400);

  const created = await call('POST', '/entries', { token: member.token, body: { ...base2, note: 'Client meeting' } });
  assert.equal(created.status, 201);
  assert.equal(created.data.status, 'pending');
  assert.equal(created.data.source, 'manual');

  const range = '?from=2026-11-10T00:00:00.000Z&to=2026-11-11T00:00:00.000Z';
  let sum = await call('GET', `/reports/summary${range}&user_id=${created.data.user_id}`, { token: owner.token });
  assert.equal(sum.data.totals.seconds, 3600, 'pending time is not counted');

  assert.equal((await call('PATCH', `/entries/${created.data.id}`, { token: member.token, body: { status: 'approved' } })).status, 403);
  const pending = await call('GET', '/entries/pending', { token: owner.token });
  assert.equal(pending.data.length, 1);
  const approved = await call('PATCH', `/entries/${created.data.id}`, { token: owner.token, body: { status: 'approved' } });
  assert.equal(approved.data.status, 'approved');

  sum = await call('GET', `/reports/summary${range}&user_id=${created.data.user_id}`, { token: owner.token });
  assert.equal(sum.data.totals.seconds, 3 * 3600);
  assert.equal(sum.data.totals.manual_seconds, 2 * 3600);
  assert.equal(sum.data.totals.activity_pct, 75, 'manual time does not dilute activity');

  // Member cannot delete approved time; owner can.
  assert.equal((await call('DELETE', `/entries/${created.data.id}`, { token: member.token })).status, 403);
  assert.equal((await call('DELETE', `/entries/${created.data.id}`, { token: owner.token })).status, 204);

  // Owner-created manual time is auto-approved.
  const byOwner = await call('POST', '/entries', { token: owner.token, body: { ...base2, user_id: member2.user.id, note: 'Onboarding' } });
  assert.equal(byOwner.data.status, 'approved');
  assert.equal(byOwner.data.user_id, member2.user.id);
  await call('PATCH', '/org', { token: owner.token, body: { settings: { manualTimeApproval: false } } });
});

test('manual time can overwrite clashing time after confirmation; approval does the same', async () => {
  const day = Date.parse('2026-11-12T00:00:00.000Z');
  const at = (h, m = 0) => iso(day + h * H + m * 60000);
  const range = '?from=2026-11-12T00:00:00.000Z&to=2026-11-13T00:00:00.000Z';
  const entries = async () => (await call('GET', `/entries${range}&user_id=${member.user.id}`, { token: owner.token })).data
    .filter((e) => e.status !== 'rejected')
    .map((e) => `${e.source} ${e.start_at.slice(11, 16)}-${e.end_at.slice(11, 16)}`).sort();

  // Tracked 10:00-11:40 with activity each minute.
  const tracked = randomUUID();
  await call('PUT', `/tracker/entries/${tracked}`, { token: member.token, body: { project_id: projectA.id, start_at: at(10), end_at: at(11, 40), running: false } });
  const samples = Array.from({ length: 100 }, (_, i) => ({ minute_at: at(10, i), entry_id: tracked, project_id: projectA.id, total_seconds: 60, active_seconds: 60 }));
  await call('POST', '/tracker/activity', { token: member.token, body: { samples } });

  // Manual 10:30-11:50: refused first, listing what it clashes with.
  const body = { project_id: projectB.id, start_at: at(10, 30), end_at: at(11, 50), note: 'Workshop' };
  const refused = await call('POST', '/entries', { token: member.token, body });
  assert.equal(refused.status, 409);
  assert.equal(refused.data.code, 'overlap');
  assert.deepEqual(refused.data.conflicts.map((e) => e.id), [tracked]);
  assert.deepEqual(await entries(), ['tracker 10:00-11:40']);

  // Confirmed: the tracked entry keeps 10:00-10:30, the manual time takes 10:30-11:50.
  const saved = await call('POST', '/entries', { token: member.token, body: { ...body, overwrite: true } });
  assert.equal(saved.status, 201);
  assert.deepEqual(await entries(), ['manual 10:30-11:50', 'tracker 10:00-10:30']);
  const tl = await call('GET', `/timeline${range}&user_id=${member.user.id}`, { token: owner.token });
  assert.equal(tl.data.activity.filter((a) => a.entry_id === tracked).length, 30, 'activity in the replaced part is gone');

  // In the middle of an entry: it is split around the manual time.
  const s2 = await call('POST', '/entries', { token: member.token, body: { start_at: at(11), end_at: at(11, 20), note: 'Call', overwrite: true } });
  assert.equal(s2.status, 201);
  assert.deepEqual(await entries(), ['manual 10:30-11:00', 'manual 11:00-11:20', 'manual 11:20-11:50', 'tracker 10:00-10:30']);

  // The running timer is never overwritten.
  const running = randomUUID();
  await call('PUT', `/tracker/entries/${running}`, { token: member.token, body: { start_at: at(13), end_at: at(14), running: true } });
  await call('POST', '/tracker/heartbeat', { token: member.token, body: { current_entry_id: running } });
  const onTimer = await call('POST', '/entries', { token: member.token, body: { start_at: at(13, 30), end_at: at(14), note: 'x', overwrite: true } });
  assert.equal(onTimer.status, 409);
  assert.equal(onTimer.data.code, undefined);
  await call('PUT', `/tracker/entries/${running}`, { token: member.token, body: { start_at: at(13), end_at: at(14), running: false } });

  // With approval on, a pending entry replaces nothing until a manager approves with overwrite.
  await call('PATCH', '/org', { token: owner.token, body: { settings: { manualTimeApproval: true } } });
  const pending = await call('POST', '/entries', { token: member.token, body: { start_at: at(9, 30), end_at: at(10, 15), note: 'Early', overwrite: true } });
  assert.equal(pending.data.status, 'pending');
  assert.deepEqual((await entries()).filter((e) => e.startsWith('tracker')), ['tracker 10:00-10:30', 'tracker 13:00-14:00']);
  const approve = await call('PATCH', `/entries/${pending.data.id}`, { token: owner.token, body: { status: 'approved' } });
  assert.equal(approve.status, 409);
  assert.equal(approve.data.code, 'overlap');
  const approved = await call('PATCH', `/entries/${pending.data.id}`, { token: owner.token, body: { status: 'approved', overwrite: true } });
  assert.equal(approved.data.status, 'approved');
  assert.deepEqual(await entries(), ['manual 09:30-10:15', 'manual 10:30-11:00', 'manual 11:00-11:20', 'manual 11:20-11:50', 'tracker 10:15-10:30', 'tracker 13:00-14:00']);
  await call('PATCH', '/org', { token: owner.token, body: { settings: { manualTimeApproval: false } } });
});

test('importing time: replace cuts existing entries, add fills free time, dry run writes nothing', async () => {
  const dayOf = (d) => Date.parse(`${d}T00:00:00.000Z`);
  const row = (d, h, m, seconds, extra = {}) => ({
    date: d, day_start: iso(dayOf(d)), day_end: iso(dayOf(d) + 24 * H), start_at: iso(dayOf(d) + h * H + m * 60000), seconds, ...extra,
  });
  const entries = async (d) => (await call('GET', `/entries?from=${iso(dayOf(d))}&to=${iso(dayOf(d) + 24 * H)}&user_id=${member.user.id}`, { token: owner.token })).data
    .map((e) => `${e.source} ${e.start_at.slice(11, 16)}-${e.end_at.slice(11, 16)}`).sort();
  const track = async (d, h, minutes) => {
    const id = randomUUID();
    const start = dayOf(d) + h * H;
    await call('PUT', `/tracker/entries/${id}`, { token: member.token, body: { project_id: projectA.id, start_at: iso(start), end_at: iso(start + minutes * 60000), running: false } });
    const samples = Array.from({ length: minutes }, (_, i) => ({ minute_at: iso(start + i * 60000), entry_id: id, project_id: projectA.id, total_seconds: 60, active_seconds: 60 }));
    await call('POST', '/tracker/activity', { token: member.token, body: { samples } });
    return id;
  };
  const imp = (body) => call('POST', '/entries/import', { token: member.token, body: { source_name: 'clockify.xlsx', ...body } });

  await track('2026-11-20', 10, 120);
  // Dry runs: replace puts 2h at 09:00 over 1h of tracked time; add goes around the tracked time.
  const dryReplace = await imp({ mode: 'replace', dry_run: true, rows: [row('2026-11-20', 9, 0, 7200)] });
  assert.equal(dryReplace.status, 200);
  assert.deepEqual(dryReplace.data.rows[0].pieces.map((p) => `${p.start_at.slice(11, 16)}-${p.end_at.slice(11, 16)}`), ['09:00-11:00']);
  assert.equal(dryReplace.data.replaced_seconds, 3600);
  const dryAdd = await imp({ mode: 'add', dry_run: true, rows: [row('2026-11-20', 9, 0, 3 * 3600)] });
  assert.deepEqual(dryAdd.data.rows[0].pieces.map((p) => `${p.start_at.slice(11, 16)}-${p.end_at.slice(11, 16)}`), ['09:00-10:00', '12:00-14:00']);
  assert.equal(dryAdd.data.replaced_seconds, 0);
  assert.deepEqual(await entries('2026-11-20'), ['tracker 10:00-12:00']);

  // Replace, two rows back to back: the tracked entry keeps 11:30-12:00.
  const replaced = await imp({ mode: 'replace', rows: [row('2026-11-20', 9, 0, 3600, { project_id: projectA.id }), row('2026-11-20', 10, 0, 5400, { project_id: projectB.id, note: 'Design' })] });
  assert.equal(replaced.status, 201);
  assert.equal(replaced.data.entries, 2);
  assert.deepEqual(await entries('2026-11-20'), ['manual 09:00-10:00', 'manual 10:00-11:30', 'tracker 11:30-12:00']);
  const listed = (await call('GET', `/entries?from=${iso(dayOf('2026-11-20'))}&to=${iso(dayOf('2026-11-21'))}&user_id=${member.user.id}`, { token: owner.token })).data;
  assert.equal(listed.find((e) => e.start_at.slice(11, 16) === '10:00').note, 'Design (imported from clockify.xlsx)');
  assert.equal(listed.find((e) => e.start_at.slice(11, 16) === '10:00').status, 'approved');

  // Add: the same hour again goes to the first free time after 09:00.
  const added = await imp({ mode: 'add', rows: [row('2026-11-20', 9, 0, 3600)] });
  assert.equal(added.status, 201);
  assert.deepEqual(await entries('2026-11-20'), ['manual 09:00-10:00', 'manual 10:00-11:30', 'manual 12:00-13:00', 'tracker 11:30-12:00']);

  // A row that does not fit fails the whole import; nothing is written.
  const tooMuch = await imp({ mode: 'add', rows: [row('2026-11-20', 9, 0, 600), row('2026-11-20', 9, 0, 23 * 3600)] });
  assert.equal(tooMuch.status, 400);
  assert.equal(tooMuch.data.code, 'import_rows');
  assert.match(tooMuch.data.rows[1].error, /Not enough free time/);
  assert.equal(tooMuch.data.rows[0].error, undefined);
  assert.equal((await entries('2026-11-20')).length, 4);

  // Replace with exact times in the middle of one entry splits it in three, activity follows.
  const tracked = await track('2026-11-21', 10, 120);
  const split = await imp({ mode: 'replace', rows: [row('2026-11-21', 10, 20, 1200, { exact: true }), row('2026-11-21', 11, 0, 600, { exact: true })] });
  assert.equal(split.status, 201);
  assert.deepEqual(await entries('2026-11-21'), ['manual 10:20-10:40', 'manual 11:00-11:10', 'tracker 10:00-10:20', 'tracker 10:40-11:00', 'tracker 11:10-12:00']);
  const tl = await call('GET', `/timeline?from=${iso(dayOf('2026-11-21'))}&to=${iso(dayOf('2026-11-22'))}&user_id=${member.user.id}`, { token: owner.token });
  const byEntry = {};
  for (const a of tl.data.activity) byEntry[a.entry_id] = (byEntry[a.entry_id] || 0) + 1;
  const trackerEntries = tl.data.entries.filter((e) => e.source === 'tracker');
  assert.deepEqual(trackerEntries.map((e) => byEntry[e.id]), [20, 20, 50]);
  assert.equal(trackerEntries[0].id, tracked);

  // Rows of one import cannot overlap each other in replace mode; members import only for themselves.
  const clash = await imp({ mode: 'replace', dry_run: true, rows: [row('2026-11-22', 9, 0, 3600, { exact: true }), row('2026-11-22', 9, 30, 3600, { exact: true })] });
  assert.match(clash.data.rows[1].error, /another row/);
  const forOther = await imp({ mode: 'add', rows: [row('2026-11-22', 9, 0, 60, { user_id: member2.user.id })] });
  assert.equal(forOther.status, 403);
});

test('report day buckets respect the client timezone', async () => {
  // 2026-11-10 23:00Z..01:00Z next day for Max, in UTC+7 (tz=-420) that is all on 2026-11-11.
  const entryId = randomUUID();
  await call('PUT', `/tracker/entries/${entryId}`, { token: member2.token, body: { start_at: '2026-11-10T23:00:00.000Z', end_at: '2026-11-11T01:00:00.000Z' } });
  const utc = await call('GET', `/reports/summary?from=2026-11-10T00:00:00Z&to=2026-11-12T00:00:00Z&tz=0&user_id=${member2.user.id}`, { token: owner.token });
  assert.deepEqual(utc.data.byDay.map((d) => d.seconds), [2 * 3600 + 3600, 3600]);
  const wib = await call('GET', `/reports/summary?from=2026-11-09T17:00:00Z&to=2026-11-11T17:00:00Z&tz=-420&user_id=${member2.user.id}`, { token: owner.token });
  assert.deepEqual(wib.data.byDay, [{ date: '2026-11-10', seconds: 7200 }, { date: '2026-11-11', seconds: 7200 }]);
});

test('dashboard shows presence and weekly limit alerts', async () => {
  const now = Date.now();
  const entryId = randomUUID();
  await call('PUT', `/tracker/entries/${entryId}`, { token: member2.token, body: { project_id: projectB.id, start_at: iso(now - 2 * H), end_at: iso(now), running: true } });
  await call('POST', '/tracker/heartbeat', { token: member2.token, body: { current_entry_id: entryId } });
  const q = `?from=${iso(now - 12 * H)}&to=${iso(now + H)}&week_from=${iso(now - 6 * 24 * H)}&tz=0`;
  const d = await call('GET', `/dashboard${q}`, { token: owner.token });
  assert.equal(d.status, 200);
  const max = d.data.members.find((m) => m.name === 'Max Member');
  assert.equal(max.online, true);
  assert.equal(max.current_project, 'Mobile App');
  assert.equal(max.over_limit, true);
  assert.equal(d.data.online_count, 1);
  const mine = await call('GET', `/dashboard${q}`, { token: member.token });
  assert.deepEqual(mine.data.members.map((m) => m.name), ['Mia Member']);

  // The richer dashboard: whole week split tracked / manual, month, projects, recent entries.
  const full = await call('GET', `/dashboard${q}&week_to=${iso(now + 2 * 24 * H)}&month_from=${iso(now - 40 * 24 * H)}`, { token: owner.token });
  assert.equal(full.status, 200);
  assert.equal(full.data.week_days.length, 9);
  assert.equal(full.data.days.reduce((t, d) => t + d.seconds, 0), full.data.totals.seconds);
  assert.ok(full.data.projects.some((p) => p.name === 'Mobile App'));
  for (const d of full.data.week_days) assert.equal(d.tracked_seconds + d.manual_seconds, d.seconds);
  assert.ok(full.data.month_totals.seconds >= full.data.week_totals.seconds);
  assert.ok(full.data.week_projects.some((p) => p.name === 'Mobile App'));
  assert.ok(full.data.recent_entries.some((e) => e.id === entryId && e.user_name === 'Max Member'));
  assert.ok(Array.isArray(full.data.top_apps) && Array.isArray(full.data.pending_entries));
  const maxRow = full.data.members.find((m) => m.name === 'Max Member');
  assert.equal(maxRow.today_tracked_seconds + maxRow.today_manual_seconds, maxRow.today_seconds);
  // A member only sees their own entries.
  const mineFull = await call('GET', `/dashboard${q}&week_to=${iso(now + 2 * 24 * H)}`, { token: member.token });
  assert.ok(mineFull.data.recent_entries.every((e) => e.user_id === member.user.id));
  assert.equal(mineFull.data.month_totals, null);
});

test('deactivated members cannot sign in or use existing tokens', async () => {
  const res = await call('PATCH', `/members/${member2.user.id}`, { token: owner.token, body: { active: false } });
  assert.equal(res.data.active, false);
  assert.equal((await call('GET', '/me', { token: member2.token })).status, 401);
  assert.equal((await call('POST', '/auth/login', { body: { email: 'max@acme.test', password: 'password123' } })).status, 403);
  assert.equal((await call('PATCH', `/members/${owner.user.id}`, { token: owner.token, body: { active: false } })).status, 400);
});

test('other organizations are fully isolated', async () => {
  const other = (await call('POST', '/auth/register', { body: { orgName: 'Evil', name: 'Eve', email: 'eve@evil.test', password: 'password123' } })).data;
  assert.equal((await call('GET', `/timeline?from=2026-11-10T00:00:00Z&to=2026-11-11T00:00:00Z&user_id=${member.user.id}`, { token: other.token })).status, 404);
  assert.equal((await call('PATCH', `/projects/${projectA.id}`, { token: other.token, body: { name: 'pwned' } })).status, 404);
  const sum = await call('GET', '/reports/summary?from=2026-11-10T00:00:00Z&to=2026-11-11T00:00:00Z', { token: other.token });
  assert.equal(sum.data.totals.seconds, 0);
});

test('only the owner can delete the organization, with password and name confirmation', async () => {
  const org = (await call('POST', '/auth/register', { body: { orgName: 'Doomed Co', name: 'Dora', email: 'dora@doomed.test', password: 'password123' } })).data;
  const mgr = await call('POST', '/members', { token: org.token, body: { name: 'Mo', email: 'mo@doomed.test', password: 'password123', role: 'manager' } });
  assert.equal(mgr.status, 201);
  const mo = (await call('POST', '/auth/login', { body: { email: 'mo@doomed.test', password: 'password123' } })).data;
  const entryId = randomUUID();
  await call('PUT', `/tracker/entries/${entryId}`, { token: mo.token, body: { start_at: '2026-11-10T09:00:00.000Z', end_at: '2026-11-10T10:00:00.000Z' } });
  await call('POST', '/tracker/activity', { token: mo.token, body: { samples: [{ minute_at: '2026-11-10T09:00:00Z', entry_id: entryId, active_seconds: 30, total_seconds: 60 }] } });
  await call('POST', '/tracker/apps', { token: mo.token, body: { usage: [{ hour_at: '2026-11-10T09:00:00Z', app: 'Xcode', seconds: 600 }] } });
  const shot = await call('POST', '/tracker/screenshots', { token: mo.token, body: { id: randomUUID(), taken_at: '2026-11-10T09:30:00Z', entry_id: entryId, image: PNG } });
  assert.equal(shot.status, 201);
  const shotFile = path.join(dataDir, 'screenshots', org.org.id);
  if (!process.env.API_URL) assert.equal(fs.readdirSync(shotFile).length, 1);

  assert.equal((await call('DELETE', '/org', { token: mo.token, body: { confirm_name: 'Doomed Co', password: 'password123' } })).status, 403);
  assert.equal((await call('DELETE', '/org', { token: org.token, body: { confirm_name: 'doomed co', password: 'password123' } })).status, 400);
  assert.equal((await call('DELETE', '/org', { token: org.token, body: { confirm_name: 'Doomed Co', password: 'wrong-pass' } })).status, 403);
  assert.equal((await call('GET', '/me', { token: org.token })).status, 200);

  assert.equal((await call('DELETE', '/org', { token: org.token, body: { confirm_name: 'Doomed Co', password: 'password123' } })).status, 204);
  assert.equal((await call('GET', '/me', { token: org.token })).status, 401);
  assert.equal((await call('GET', '/me', { token: mo.token })).status, 401);
  assert.equal((await call('POST', '/auth/login', { body: { email: 'dora@doomed.test', password: 'password123' } })).status, 401);
  if (!process.env.API_URL) assert.equal(fs.readdirSync(shotFile).length, 0);
  // The email is free again, and other organizations are untouched.
  assert.equal((await call('POST', '/auth/register', { body: { orgName: 'Doomed Again', name: 'Dora', email: 'dora@doomed.test', password: 'password123' } })).status, 201);
  assert.equal((await call('GET', '/me', { token: owner.token })).status, 200);
  assert.ok((await call('GET', '/projects', { token: owner.token })).data.length > 0);
});
