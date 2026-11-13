const { test, expect } = require('@playwright/test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { BASE, call, createOrg, uiLogin } = require('./helpers');
const { DesktopApp, sleep } = require('./desktop');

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

test('native macOS app: sign in, track a project, handle idle, sync to the web dashboard', async ({ page }) => {
  const env = await createOrg({ settings: { idleTimeoutMin: 1 } });
  const { userData, idleFile, setIdle } = profile('workpulse-native-');
  // WP_E2E_WINDOWS: really put the idle window on screen, so its presence and size are checked.
  let app = await DesktopApp.launch(userData, idleFile, { env: { WP_E2E_WINDOWS: '1' } });

  try {
    // --- sign in
    let s = await app.waitFor((st) => st.screen === 'login', { message: 'login screen' });
    expect(s.serverURL).toBe(BASE);
    s = await app.send('login', { email: env.member.user.email, password: 'not-the-password' });
    expect(s.screen).toBe('login');
    expect(s.loginError).toBe('Incorrect email or password');
    s = await app.send('login', { email: env.member.user.email, password: 'password123' });
    expect(s).toMatchObject({ screen: 'tracker', user: 'Budi Santoso', loginError: null, running: false });
    expect(s.projects).toEqual(['General', 'Mobile App', 'Website Redesign']);

    // --- start tracking a project
    s = await app.send('select', { project: 'Website Redesign' });
    expect(s.selectedProject).toBe('Website Redesign');
    await app.send('start');
    s = await app.waitFor((st) => st.elapsed >= 3, { message: 'timer to run' });
    expect(s).toMatchObject({ running: true, currentProject: 'Website Redesign', activity: 100 });
    expect(s.menuBar).toMatch(/^0:00:0\d$/); // timer shown in the menu bar

    // --- a project added on the web while the app is running shows up after "Sync now"
    await call('POST', '/projects', { token: env.owner.token, body: { name: 'Brand New', color: '#2563eb' } });
    expect(app.state().projects).not.toContain('Brand New');
    s = await app.send('syncNow');
    expect(s.projects).toEqual(['Brand New', 'General', 'Mobile App', 'Website Redesign']);
    expect(s).toMatchObject({ running: true, currentProject: 'Website Redesign' });

    await uiLogin(page, env.owner.user.email);
    const row = page.getByRole('table', { name: 'Team members' }).getByRole('row', { name: /Budi Santoso/ });
    await expect(row).toContainText('Working on Website Redesign');

    // --- the member walks away: idle prompt, timer freezes, they come back and keep the time
    setIdle(75);
    s = await app.waitFor((st) => st.idle, { message: 'idle prompt' });
    const frozen = s.elapsed;
    // the small Keep / Discard window pops up, at its full size (title bar + question + buttons)
    s = await app.waitFor((st) => st.idleWindow, { message: 'idle window on screen' });
    expect(s.idleWindow.width).toBe(360);
    expect(s.idleWindow.height).toBeGreaterThan(150);
    await sleep(2000);
    expect(app.state().elapsed).toBe(frozen);
    setIdle(0);
    await app.waitFor((st) => st.idleReturned, { message: 'user returned' });
    s = await app.send('keep');
    expect(s.idle).toBe(false);
    expect(s.running).toBe(true);
    await app.waitFor((st) => st.idleWindow === null, { message: 'idle window to close after answering' });

    // --- away again; this time discard -> a fresh entry starts for the same project
    await sleep(1500);
    setIdle(75);
    await app.waitFor((st) => st.idle && st.idleWindow, { message: 'second idle prompt and window' });
    setIdle(0);
    s = await app.send('discard');
    expect(s).toMatchObject({ idle: false, running: true, currentProject: 'Website Redesign' });
    await app.waitFor((st) => st.elapsed >= 2, { message: 'new entry to run' });

    // --- stop; everything gets synced
    s = await app.send('stop');
    expect(s.running).toBe(false);
    s = await app.waitFor((st) => st.online && st.queued === 0, { message: 'sync' });
    // New workspace: everything this month was tracked today.
    expect(s.monthSeconds).toBeGreaterThan(0);
    expect(s.month).toBe(s.today);

    const entries = await call('GET', `/entries?${todayRange()}`, { token: env.member.token });
    expect(entries).toHaveLength(2);
    expect(entries.every((e) => e.source === 'tracker' && e.project_id === env.projects.website.id)).toBe(true);
    const timeline = await call('GET', `/timeline?${todayRange()}`, { token: env.member.token });
    expect(timeline.activity.length).toBeGreaterThan(0);
    const apps = await call('GET', `/reports/apps?${todayRange()}`, { token: env.member.token });
    expect(apps.apps.map((a) => a.app)).toContain('WorkPulse E2E');
    expect(apps.websites.map((w) => w.domain)).toContain('docs.example.com');

    // The web dashboard shows the member offline again with the tracked entries.
    await page.reload();
    await expect(row).toContainText('Offline');
    await row.getByRole('link', { name: 'Timeline →' }).click();
    await expect(page.getByRole('table', { name: 'Time entries' }).getByRole('row')).toHaveCount(3);

    // --- the session survives an app restart; sign out returns to the login screen
    await app.quit();
    app = await DesktopApp.launch(userData, idleFile);
    s = await app.waitFor((st) => st.screen === 'tracker', { message: 'restored session' });
    expect(s).toMatchObject({ user: 'Budi Santoso', running: false, selectedProject: 'Website Redesign' });
    s = await app.send('logout');
    expect(s.screen).toBe('login');
  } finally {
    await app.quit();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('native macOS app keeps tracking offline and syncs when the server is reachable again', async () => {
  const env = await createOrg();
  const { userData, idleFile } = profile('workpulse-offline-');
  let app = await DesktopApp.launch(userData, idleFile);
  try {
    await app.send('login', { email: env.member.user.email, password: 'password123' });
    await app.waitFor((st) => st.screen === 'tracker');
    await app.quit();

    // Point the saved session at an unreachable server to simulate losing the connection.
    const cfgFile = path.join(userData, 'config.json');
    const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
    fs.writeFileSync(cfgFile, JSON.stringify({ ...cfg, serverURL: 'http://127.0.0.1:9' }));
    app = await DesktopApp.launch(userData, idleFile);
    let s = await app.waitFor((st) => st.screen === 'tracker', { message: 'offline start' });
    expect(s.projects).toContain('Website Redesign'); // cached projects
    await app.send('select', { project: 'Mobile App' });
    await app.send('start');
    s = await app.waitFor((st) => !st.online && st.elapsed >= 3, { message: 'offline tracking' });
    s = await app.send('stop');
    expect(s.queued).toBeGreaterThan(0);
    await app.quit();

    // Connection restored: queued work is delivered on the next launch.
    fs.writeFileSync(cfgFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(cfgFile, 'utf8')), serverURL: BASE }));
    app = await DesktopApp.launch(userData, idleFile);
    await app.waitFor((st) => st.screen === 'tracker' && st.online && st.queued === 0, { message: 'replay' });
    const entries = await call('GET', `/entries?${todayRange()}`, { token: env.member.token });
    expect(entries).toHaveLength(1);
    expect(entries[0].project_id).toBe(env.projects.mobile.id);
    expect(entries[0].duration_seconds).toBeGreaterThanOrEqual(3);
  } finally {
    await app.quit();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('"Start tracking" on a board card opens the desktop app and tracks time on that card', async ({ page }) => {
  const env = await createOrg();
  const P = env.projects.website.id;
  const board = await call('GET', `/boards/${P}`, { token: env.member.token });
  const card = await call('POST', `/lists/${board.lists[0].id}/cards`, { token: env.member.token, body: { title: 'Design login page' } });
  const { userData, idleFile } = profile('workpulse-link-');
  const app = await DesktopApp.launch(userData, idleFile);

  try {
    await app.send('login', { email: env.member.user.email, password: 'password123' });

    // The button in the web card is a workpulse:// link with the project, card and card title.
    await uiLogin(page, env.member.user.email);
    await page.goto(`/boards/${P}?card=${card.id}`);
    const dialog = page.getByRole('dialog', { name: 'Card' });
    const start = dialog.getByRole('link', { name: '▶ Start tracking' });
    const href = await start.getAttribute('href');
    expect(href).toBe(`workpulse://start?project=${P}&card=${card.id}&title=Design%20login%20page`);
    await expect(dialog.getByRole('button', { name: '+ Log time' })).toBeVisible(); // manual time stays

    // The desktop app receives the link and starts the timer on the card.
    await app.send('openURL', { url: href });
    let s = await app.waitFor((st) => st.running && st.elapsed >= 2, { message: 'timer started by the link' });
    expect(s).toMatchObject({ currentProject: 'Website Redesign', selectedProject: 'Website Redesign', card: 'Design login page', cardId: card.id, linkNotice: null });
    const firstElapsed = s.elapsed;

    // Opening the same link again does not restart the timer.
    await app.send('openURL', { url: href });
    s = await app.waitFor((st) => st.elapsed > firstElapsed, { message: 'timer kept running' });
    expect(s.card).toBe('Design login page');

    // The card shows the live timer and the tracked time.
    await app.send('sync');
    await page.reload();
    await expect(dialog.getByRole('status').filter({ hasText: 'tracking this card now' })).toContainText('You are tracking this card now');
    await expect(dialog.getByRole('link', { name: '▶ Start tracking' })).toHaveCount(0);
    if (process.env.BOARD_SHOTS) await page.screenshot({ path: `${process.env.BOARD_SHOTS}/tracking.png` });
    if (process.env.BOARD_SHOTS) await app.send('snapshot', { file: `${process.env.BOARD_SHOTS}/desktop-card.png` });

    // A link to a project this account cannot see is refused with an explanation.
    await app.send('openURL', { url: 'workpulse://start?project=does-not-exist&card=nope' });
    s = await app.waitFor((st) => st.linkNotice, { message: 'refusal notice' });
    expect(s.linkNotice).toContain('not available');
    expect(s).toMatchObject({ running: true, card: 'Design login page' });

    // Choosing another project in the app leaves the card; stopping syncs the time to the card.
    await app.send('select', { project: 'Mobile App' });
    s = await app.waitFor((st) => st.currentProject === 'Mobile App', { message: 'project switch' });
    expect(s.card).toBeNull();
    await app.send('stop');
    await app.send('sync');
    const detail = await call('GET', `/cards/${card.id}`, { token: env.member.token });
    expect(detail.time.tracking).toEqual([]);
    expect(detail.time.entries).toHaveLength(1);
    expect(detail.time.entries[0]).toMatchObject({ source: 'tracker', user_id: env.member.user.id });
    expect(detail.time.seconds).toBeGreaterThanOrEqual(2);
  } finally {
    await app.quit();
  }
});
