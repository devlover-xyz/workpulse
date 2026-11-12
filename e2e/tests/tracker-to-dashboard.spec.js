const { test, expect } = require('@playwright/test');
const fs = require('fs');
const { createOrg, uiLogin, localDate } = require('./helpers');
const { simulateWorkday } = require('./desktop');

test('time tracked by the native engine shows up across the dashboard', async ({ page }) => {
  const env = await createOrg({ memberRate: 30 });
  const sim = simulateWorkday(env);
  expect(sim).toMatchObject({ queued: 0, online: true, warnings: [] });
  // 30 min tracked, 26 of them with input -> 87% activity, earnings 0.5 h * 30 = 15
  await uiLogin(page, env.owner.user.email);

  // Dashboard
  const row = page.getByRole('table', { name: 'Team members' }).getByRole('row', { name: /Budi Santoso/ });
  await expect(row).toContainText('0h 30m');
  await expect(row).toContainText('87%');
  await expect(page.getByRole('img', { name: /Screenshot of Budi Santoso/ }).first()).toBeVisible();

  // Timeline for the member
  await row.getByRole('link', { name: 'Timeline →' }).click();
  await expect(page.getByTestId('timeline-total')).toHaveText('0h 30m');
  const entries = page.getByRole('table', { name: 'Time entries' });
  await expect(entries.getByRole('row')).toHaveCount(3); // header + 2 entries
  await expect(entries).toContainText('Website Redesign');
  await expect(entries).toContainText('Mobile App');
  await expect(entries).toContainText('0h 20m');
  await expect(entries).toContainText('0h 10m');
  await expect(page.getByRole('list', { name: 'Apps used' })).toContainText('Visual Studio Code');
  await expect(page.getByRole('list', { name: 'Apps used' })).toContainText('github.com');
  await expect(page.getByRole('list', { name: 'Apps used' })).toContainText('Figma');
  // one screenshot per 10-minute window, rendered in the slot grid
  const shots = page.getByRole('button', { name: /Open screenshot/ });
  await expect(shots).toHaveCount(3);
  await shots.first().click();
  const modal = page.getByRole('dialog');
  await expect(modal.getByRole('img')).toBeVisible();
  await expect(modal).toContainText('Visual Studio Code');
  await expect(modal).toContainText('blurred');
  await modal.getByRole('button', { name: 'Delete screenshot' }).click();
  await expect(shots).toHaveCount(2);

  // Reports for today
  await page.getByRole('link', { name: 'Reports' }).click();
  const today = localDate();
  await page.getByLabel('From date').fill(today);
  await page.getByLabel('To date').fill(today);
  await expect(page.getByTestId('report-total')).toHaveText('0h 30m');
  await expect(page.getByTestId('report-earnings')).toHaveText('$15.00');
  const byMember = page.getByRole('table', { name: 'Time by member' }).getByRole('row', { name: /Budi Santoso/ });
  await expect(byMember).toContainText('0.50');
  await expect(byMember).toContainText('87%');
  await expect(byMember).toContainText('0h 04m'); // idle
  const byProject = page.getByRole('table', { name: 'Time by project' });
  await expect(byProject.getByRole('row', { name: /Website Redesign/ })).toContainText('$10.00');
  await expect(byProject.getByRole('row', { name: /Mobile App/ })).toContainText('$5.00');

  // Filter by project
  await page.getByLabel('Project', { exact: true }).selectOption({ label: 'Mobile App' });
  await expect(page.getByTestId('report-total')).toHaveText('0h 10m');
  await page.getByLabel('Project', { exact: true }).selectOption({ label: 'All projects' });

  // CSV export
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const csv = fs.readFileSync(await (await downloadPromise).path(), 'utf8').trim().split('\n');
  expect(csv[0]).toContain('Member,Email,Project');
  expect(csv).toHaveLength(3);
  expect(csv.join('\n')).toMatch(/Budi Santoso,.*,Website Redesign,.*,0\.33,tracker,80,30,10\.00/);

  // Apps & websites
  await page.getByRole('link', { name: 'Apps & Websites' }).click();
  await page.getByLabel('From date').fill(today);
  await page.getByLabel('To date').fill(today);
  const apps = page.getByTestId('apps-list');
  await expect(apps).toContainText('Visual Studio Code');
  await expect(apps).toContainText('Figma');
  await expect(apps).toContainText('Google Chrome');
  await expect(page.getByTestId('websites-list')).toContainText('github.com');
});

test('a member only sees their own data', async ({ page }) => {
  const env = await createOrg();
  simulateWorkday(env);
  await uiLogin(page, env.member.user.email);
  await expect(page.getByRole('heading', { name: 'Hi, Budi' })).toBeVisible();
  const table = page.getByRole('table', { name: 'Team members' });
  await expect(table.getByRole('row')).toHaveCount(2);
  await expect(table).not.toContainText('Olivia Owner');
  for (const link of ['Team', 'Projects', 'Settings']) {
    await expect(page.getByRole('link', { name: link })).toHaveCount(0);
  }
  await page.goto('/team');
  await expect(page).toHaveURL(/\/$/);
  await page.goto('/timeline');
  await expect(page.getByTestId('timeline-total')).toHaveText('0h 30m');
  await expect(page.getByLabel('Member', { exact: true })).toHaveCount(0);
});
