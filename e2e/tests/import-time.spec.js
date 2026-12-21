const path = require('path');
const { test, expect } = require('@playwright/test');
const { call, createOrg, uiLogin } = require('./helpers');

const at = (date, hhmm) => new Date(`${date}T${hhmm}`).toISOString();
const hm = (iso) => {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

test('member imports a Clockify summary: replace is previewed, add keeps existing time', async ({ page }) => {
  const env = await createOrg();
  // Already recorded on 2 Dec: 09:30–10:30.
  await call('POST', '/entries', {
    token: env.member.token,
    body: { start_at: at('2026-12-02', '09:30'), end_at: at('2026-12-02', '10:30'), note: 'Standup', project_id: env.projects.mobile.id },
  });

  await uiLogin(page, env.member.user.email);
  await page.getByRole('link', { name: 'Timesheets' }).click();
  await page.getByRole('button', { name: 'Import' }).click();
  const dialog = page.getByRole('dialog', { name: 'Import time' });
  await dialog.getByLabel('File (.xlsx or .csv)').setInputFiles(path.join(__dirname, '../fixtures/clockify-summary.xlsx'));

  // Subtotal rows are dropped: one row per day, matched to the project by name.
  const rows = dialog.getByRole('table', { name: 'Rows to import' }).locator('tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('Website Redesign');
  await expect(rows.nth(0)).toContainText('2h 00m');

  // Replace (the default): 2 Dec takes 09:00–12:00 and replaces the hour already there.
  await expect(rows.nth(1)).toContainText('replaces 1h 00m');
  await expect(dialog.getByTestId('import-summary')).toContainText('replaces 1h 00m of existing time');

  // Add: the existing hour is kept, the 3 hours go around it.
  await dialog.getByLabel(/^Add/).check();
  await expect(rows.nth(1)).toContainText('split around existing time (2 entries)');
  await dialog.getByRole('button', { name: 'Import 2 rows' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('status')).toContainText('Imported 5h 00m as 3 entries');

  const entries = await call('GET', `/entries?from=${at('2026-12-01', '00:00')}&to=${at('2026-12-03', '00:00')}`, { token: env.member.token });
  const list = entries.map((e) => `${e.start_at < at('2026-12-02', '00:00') ? '1' : '2'} ${hm(e.start_at)}-${hm(e.end_at)} ${e.project_name}`).sort();
  expect(list).toEqual([
    '1 09:00-11:00 Website Redesign',
    '2 09:00-09:30 Website Redesign',
    '2 09:30-10:30 Mobile App',
    '2 10:30-13:00 Website Redesign',
  ]);
  expect(entries.find((e) => hm(e.start_at) === '10:30').note).toBe('Imported from clockify-summary.xlsx');
});
