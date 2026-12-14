import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { verify } from 'hono/jwt';
import { createLocalServer } from '../src/local.js';

const LIVEKIT = { url: 'wss://lk.example.test', apiKey: 'devkey', apiSecret: 'devsecretdevsecretdevsecret12345' };
let server, base, dataDir;

async function call(method, url, { token, body } = {}) {
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = text;
  try { data = JSON.parse(text); } catch { /* empty */ }
  return { status: res.status, data };
}

let ownerToken, ownerId, orgId, project;

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-meet-test-'));
  ({ server } = createLocalServer({ dbFile: ':memory:', dataDir, jwtSecret: 'test', livekit: LIVEKIT, port: 0 }));
  base = `http://127.0.0.1:${server.port}/api`;
  const reg = await call('POST', '/auth/register', { body: { orgName: 'Acme', name: 'Olivia', email: 'o@acme.test', password: 'password123' } });
  assert.equal(reg.status, 201);
  ownerToken = reg.data.token;
  ownerId = reg.data.user.id;
  orgId = reg.data.org.id;
  const projects = await call('GET', '/projects', { token: ownerToken });
  project = projects.data[0]; // the default "General" project created on register
});

after(() => {
  server?.stop(true);
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('config reports meetings enabled and exposes only the public URL', async () => {
  const res = await call('GET', '/meet/config', { token: ownerToken });
  assert.equal(res.status, 200);
  assert.equal(res.data.enabled, true);
  assert.equal(res.data.url, LIVEKIT.url);
  assert.equal(res.data.apiSecret, undefined);
});

test('token endpoint requires authentication', async () => {
  const res = await call('POST', '/meet/token', { body: { room: 'standup' } });
  assert.equal(res.status, 401);
});

test('mints a valid LiveKit token for an ad-hoc room, namespaced to the org', async () => {
  const res = await call('POST', '/meet/token', { token: ownerToken, body: { room: 'Daily Standup' } });
  assert.equal(res.status, 200);
  assert.equal(res.data.url, LIVEKIT.url);
  assert.equal(res.data.identity, ownerId);
  assert.ok(res.data.room.startsWith(`o-`), 'room is namespaced by org');
  assert.ok(res.data.room.includes('r-daily-standup'), 'free-form name is slugified');

  const claims = await verify(res.data.token, LIVEKIT.apiSecret, 'HS256');
  assert.equal(claims.iss, LIVEKIT.apiKey);
  assert.equal(claims.sub, ownerId);
  assert.equal(claims.video.room, res.data.room);
  assert.equal(claims.video.roomJoin, true);
  assert.equal(claims.video.canPublish, true);
  assert.equal(claims.video.canSubscribe, true);
  assert.ok(claims.exp > Math.floor(Date.now() / 1000));
});

test('a project room is validated against the org and named after the project', async () => {
  const res = await call('POST', '/meet/token', { token: ownerToken, body: { project: project.id } });
  assert.equal(res.status, 200);
  assert.equal(res.data.title, project.name);
  assert.ok(res.data.room.includes(`p-${project.id}`));
  const claims = await verify(res.data.token, LIVEKIT.apiSecret, 'HS256');
  assert.equal(claims.video.room, res.data.room);
});

test('a project from another org is rejected', async () => {
  const other = await call('POST', '/auth/register', { body: { orgName: 'Other', name: 'Ben', email: 'b@other.test', password: 'password123' } });
  const otherProjects = await call('GET', '/projects', { token: other.data.token });
  const foreign = otherProjects.data[0];
  const res = await call('POST', '/meet/token', { token: ownerToken, body: { project: foreign.id } });
  assert.equal(res.status, 404);
});

test('two orgs asking for the same room name get different (isolated) rooms', async () => {
  const other = await call('POST', '/auth/register', { body: { orgName: 'Third', name: 'Cal', email: 'c@third.test', password: 'password123' } });
  const a = await call('POST', '/meet/token', { token: ownerToken, body: { room: 'all-hands' } });
  const b = await call('POST', '/meet/token', { token: other.data.token, body: { room: 'all-hands' } });
  assert.notEqual(a.data.room, b.data.room);
});

test('returns 503 when LiveKit is not configured', async () => {
  const d2 = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-meet-off-'));
  const { server: off } = createLocalServer({ dbFile: ':memory:', dataDir: d2, jwtSecret: 'test', port: 0 });
  const offBase = `http://127.0.0.1:${off.port}/api`;
  const reg = await fetch(`${offBase}/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orgName: 'Z', name: 'Z', email: 'z@z.test', password: 'password123' }),
  }).then((r) => r.json());
  const res = await fetch(`${offBase}/meet/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${reg.token}` },
    body: JSON.stringify({ room: 'x' }),
  });
  assert.equal(res.status, 503);
  const cfg = await fetch(`${offBase}/meet/config`, { headers: { Authorization: `Bearer ${reg.token}` } }).then((r) => r.json());
  assert.equal(cfg.enabled, false);
  off.stop(true);
  fs.rmSync(d2, { recursive: true, force: true });
});
