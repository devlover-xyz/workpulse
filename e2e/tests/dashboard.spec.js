const { randomUUID } = require('crypto');
const { test, expect } = require('@playwright/test');
const { call, createOrg, uiLogin, localDate } = require('./helpers');

const H = 3600 * 1000;
const iso = (ms) => new Date(ms).toISOString();

test('dashboard: week split tracked / manual, projects, latest time, apps and what needs attention', async ({ browser }) => {
  const env = await createOrg({ memberRate: 20, settings: { manualTimeApproval: true } });
  const now = Date.now();
  const tok = env.member.token;

  // Tracked today (2h ago → 30 min ago) on Website Redesign, with activity and apps.
  const start = now - 2 * H;
  const entry = randomUUID();
  await call('PUT', `/tracker/entries/${entry}`, { token: tok, body: { project_id: env.projects.website.id, start_at: iso(start), end_at: iso(now - 0.5 * H), running: false } });
  const samples = Array.from({ length: 90 }, (_, i) => ({ minute_at: iso(start + i * 60000), entry_id: entry, project_id: env.projects.website.id, total_seconds: 60, active_seconds: i % 5 ? 60 : 30 }));
  await call('POST', '/tracker/activity', { token: tok, body: { samples } });
  const hour = new Date(start); hour.setMinutes(0, 0, 0);
  await call('POST', '/tracker/apps', { token: tok, body: { usage: [
    { hour_at: hour.toISOString(), app: 'Visual Studio Code', seconds: 2400 },
    { hour_at: hour.toISOString(), app: 'Google Chrome', domain: 'github.com', seconds: 1200 },
  ] } });
  // Manual time: one approved on Mobile App, one still pending.
  const approved = await call('POST', '/entries', { token: tok, body: { start_at: iso(now - 26 * H), end_at: iso(now - 25 * H), project_id: env.projects.mobile.id, note: 'Client call' } });
  await call('PATCH', `/entries/${approved.id}`, { token: env.owner.token, body: { status: 'approved' } });
  await call('POST', '/entries', { token: tok, body: { start_at: iso(now - 28 * H), end_at: iso(now - 27.5 * H), note: 'Offline planning' } });

  for (const who of ['owner', 'member']) {
    const ctx = await browser.newContext({ viewport: { width: 1500, height: 1300 }, colorScheme: 'dark' });
    const page = await ctx.newPage();
    await uiLogin(page, env[who].user.email);

    await expect(page.getByRole('progressbar', { name: 'Week progress', exact: true })).toBeVisible();
    const projects = page.getByRole('list', { name: 'Projects in period' });
    await expect(projects).toContainText('Website Redesign');
    await expect(projects).toContainText('1h 30m');
    await expect(page.getByRole('list', { name: 'Top apps' })).toContainText('Visual Studio Code');
    await expect(page.getByRole('table', { name: 'Latest time' })).toContainText('Client call');
    await expect(page.getByRole('list', { name: 'Needs attention' })).toContainText('Offline planning');
    await expect(page.getByTestId('pending-count')).toHaveText('1');
    const row = page.getByRole('table', { name: 'Team members' }).getByRole('row', { name: /Budi Santoso/ });
    await expect(row).toContainText('$');
    if (who === 'owner') {
      await expect(page.getByText(/working now/)).toBeVisible();
      await expect(page.getByRole('list', { name: 'Needs attention' }).getByText('Review →')).toBeVisible();
    } else {
      await expect(page.getByRole('heading', { name: 'Hi, Budi' })).toBeVisible();
      await expect(page.getByText('waiting for approval')).toBeVisible();
    }
    if (process.env.WEB_SHOTS) await page.screenshot({ path: `${process.env.WEB_SHOTS}/dashboard-${who}.png`, fullPage: true });

    // Another day, through the URL: the day of the approved manual hour.
    const day = localDate(new Date(now - 25.5 * H));
    await page.goto(`/?from=${day}&to=${day}`);
    await expect(page.getByTestId('period-total')).toHaveText('1h 00m');
    const latest = page.getByRole('table', { name: 'Latest time' });
    await expect(latest).toContainText('Client call');
    await expect(latest).not.toContainText('Tracker');

    // The picker: a preset, then two days clicked on the calendar.
    const field = page.getByRole('button', { name: 'Date range' });
    await field.click();
    const pop = page.getByRole('dialog', { name: 'Choose dates' });
    if (process.env.WEB_SHOTS) await page.screenshot({ path: `${process.env.WEB_SHOTS}/dashboard-picker-${who}.png` });
    await pop.getByRole('button', { name: 'Today', exact: true }).click();
    await expect(pop).toBeHidden();
    await expect(page.getByTestId('period-total')).toHaveText('1h 30m');
    await expect(page.getByRole('button', { name: 'Next period' })).toBeDisabled();
    await field.click();
    const label = (d) => page.evaluate((x) => new Date(`${x}T12:00`).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }), d);
    await pop.getByRole('button', { name: await label(localDate(new Date(now))), exact: true }).first().click();
    await pop.getByRole('button', { name: await label(day), exact: true }).first().click();
    await expect(page).toHaveURL(new RegExp(`from=${day}&to=${localDate(new Date(now))}`));
    await expect(page.getByTestId('period-total')).toHaveText('2h 30m');
    // Previous period moves back by the same length.
    await page.getByRole('button', { name: 'Previous period' }).click();
    await expect(page).not.toHaveURL(new RegExp(`to=${localDate(new Date(now))}`));
    await ctx.close();
  }
});
