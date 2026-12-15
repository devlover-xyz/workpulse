const { test, expect } = require('@playwright/test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { call, createOrg } = require('./helpers');
const { DesktopApp } = require('./desktop');

const todayRange = () => {
  const from = new Date();
  from.setHours(0, 0, 0, 0);
  return `from=${from.toISOString()}&to=${new Date(from.getTime() + 864e5).toISOString()}`;
};

function profile(prefix) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const idleFile = path.join(userData, 'idle.txt');
  fs.writeFileSync(idleFile, '0');
  return { userData, idleFile, setIdle: (s) => fs.writeFileSync(idleFile, String(s)) };
}

/** A span `minutesAgo` back from now, on whole minutes (the form has no seconds). */
function span(minutesAgo, minutes) {
  const from = new Date(Date.now() - minutesAgo * 60000);
  from.setSeconds(0, 0);
  return { from: from.toISOString(), to: new Date(from.getTime() + minutes * 60000).toISOString() };
}

test('native macOS app: Stop from the idle prompt ends the entry when the user left', async () => {
  const env = await createOrg({ settings: { idleTimeoutMin: 1 } });
  const { userData, idleFile, setIdle } = profile('workpulse-idlestop-');
  const app = await DesktopApp.launch(userData, idleFile);
  try {
    await app.send('login', { email: env.member.user.email, password: 'password123' });
    await app.waitFor((st) => st.screen === 'tracker', { message: 'signed in' });
    await app.send('select', { project: 'Website Redesign' });
    await app.send('start');
    await app.waitFor((st) => st.elapsed >= 2, { message: 'timer to run' });

    setIdle(75);
    let s = await app.waitFor((st) => st.idle, { message: 'idle prompt' });
    if (process.env.DESKTOP_SHOTS) {
      await app.send('snapshot', { file: `${process.env.DESKTOP_SHOTS}/idle-window.png`, view: 'idle' });
      await app.send('snapshot', { file: `${process.env.DESKTOP_SHOTS}/idle-popover.png` });
    }
    setIdle(0);
    s = await app.send('stop');
    expect(s).toMatchObject({ running: false, idle: false, timer: '0:00:00' });
    s = await app.waitFor((st) => st.online && st.queued === 0, { message: 'sync' });

    // The entry ends where the user walked away, not when they pressed Stop.
    const entries = await call('GET', `/entries?${todayRange()}`, { token: env.member.token });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ project_id: env.projects.website.id });
    expect(entries[0].duration_seconds).toBeLessThan(30);
  } finally {
    await app.quit();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('native macOS app: add manual time, approved directly or sent for approval', async () => {
  const early = span(180, 45);
  const later = span(120, 30);
  test.skip(new Date(early.from).toDateString() !== new Date().toDateString(), 'the spans would start yesterday');

  const env = await createOrg();
  const { userData, idleFile } = profile('workpulse-manual-');
  const app = await DesktopApp.launch(userData, idleFile);
  try {
    await app.send('login', { email: env.member.user.email, password: 'password123' });
    await app.waitFor((st) => st.screen === 'tracker', { message: 'signed in' });
    let s = await app.send('openManual');
    expect(s.manualForm).toBe(true);
    if (process.env.DESKTOP_SHOTS) await app.send('snapshot', { file: `${process.env.DESKTOP_SHOTS}/manual-form.png` });

    // Refused before anything is sent: no note, end before start.
    s = await app.send('addManual', { project: 'Mobile App', ...early, note: '  ' });
    expect(s).toMatchObject({ manualForm: true, manualError: 'Please add a note explaining the manual time' });
    s = await app.send('addManual', { project: 'Mobile App', from: early.to, to: early.from, note: 'Call' });
    expect(s.manualError).toBe('The end time must be after the start time');

    // Approved right away (the org does not review manual time): the form closes, today grows.
    s = await app.send('addManual', { project: 'Mobile App', ...early, note: 'Client call from my phone' });
    expect(s).toMatchObject({ manualForm: false, manualError: null, manualNotice: 'added', today: '0h 45m' });
    if (process.env.DESKTOP_SHOTS) await app.send('snapshot', { file: `${process.env.DESKTOP_SHOTS}/manual-added.png` });

    // The same time again overlaps: the form lists the clash and asks before replacing it.
    await app.send('openManual');
    s = await app.send('addManual', { project: 'Mobile App', ...early, note: 'Again' });
    expect(s).toMatchObject({ manualForm: true, manualError: null, manualConflicts: 1 });
    if (process.env.DESKTOP_SHOTS) await app.send('snapshot', { file: `${process.env.DESKTOP_SHOTS}/manual-overlap.png` });
    // Confirmed: the new entry replaces the old one, today stays the same.
    s = await app.send('addManual', { project: 'Mobile App', ...early, note: 'Client call from my phone', overwrite: true });
    expect(s).toMatchObject({ manualForm: false, manualError: null, manualConflicts: null, manualNotice: 'added', today: '0h 45m' });

    // Once the org reviews manual time, it waits for a manager and does not count yet.
    await call('PATCH', '/org', { token: env.owner.token, body: { settings: { manualTimeApproval: true } } });
    s = await app.send('addManual', { project: 'Website Redesign', ...later, note: 'Workshop on site' });
    expect(s).toMatchObject({ manualForm: false, manualNotice: 'pending', today: '0h 45m' });

    const entries = await call('GET', `/entries?${todayRange()}&source=manual`, { token: env.member.token });
    expect(entries.map((e) => [e.project_id, e.status, e.duration_seconds, e.note]).sort()).toEqual([
      [env.projects.mobile.id, 'approved', 45 * 60, 'Client call from my phone'],
      [env.projects.website.id, 'pending', 30 * 60, 'Workshop on site'],
    ].sort());
  } finally {
    await app.quit();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});
