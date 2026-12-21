const { test, expect } = require('@playwright/test');
const { call, createOrg, uiLogin, localDate } = require('./helpers');

test('timesheet filters show only approved manual time', async ({ page }) => {
  const env = await createOrg({ settings: { manualTimeApproval: true } });
  const day = localDate(new Date(Date.now() - 24 * 3600 * 1000));
  const at = (hhmm) => new Date(`${day}T${hhmm}`).toISOString();
  const add = (start, end, note) => call('POST', '/entries', { token: env.member.token, body: { start_at: at(start), end_at: at(end), note } });
  const approved = await add('09:00', '10:00', 'Client visit');
  await call('PATCH', `/entries/${approved.id}`, { token: env.owner.token, body: { status: 'approved' } });
  await add('11:00', '11:30', 'Still waiting');
  await call('PUT', `/tracker/entries/${crypto.randomUUID()}`, { token: env.member.token, body: { start_at: at('13:00'), end_at: at('14:00'), running: false } });

  await uiLogin(page, env.owner.user.email);
  await page.getByRole('link', { name: 'Timesheets' }).click();
  await page.getByLabel('Member').selectOption({ label: 'Budi Santoso' });
  if (new Date().getDay() === 1) await page.getByRole('button', { name: 'Previous week' }).click();
  await expect(page.getByText('Still waiting').last()).toBeVisible();

  await page.getByLabel('Type').selectOption('manual');
  await page.getByLabel('Status').selectOption('approved');
  const card = page.locator('section.card').last();
  await expect(card.getByText('Client visit')).toBeVisible();
  await expect(card.getByText('Still waiting')).toHaveCount(0);
  await expect(card.locator('.badge', { hasText: 'tracker' })).toHaveCount(0);
  await expect(page.getByTestId('week-total')).toHaveText('1h 00m');
});
