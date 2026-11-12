const { test, expect } = require('@playwright/test');
const { createOrg, uiLogin } = require('./helpers');
const { simulateWorkday } = require('./desktop');

test('a member deletes a 10-minute slot of their own time from the timeline', async ({ page }) => {
  const env = await createOrg();
  expect(simulateWorkday(env)).toMatchObject({ queued: 0, online: true, warnings: [] });

  await uiLogin(page, env.member.user.email);
  await page.getByRole('link', { name: 'Timeline', exact: true }).click();
  await expect(page.getByTestId('timeline-total')).toHaveText('0h 30m');

  await page.getByRole('button', { name: 'Delete time…' }).click();
  await page.getByRole('button', { name: /Open screenshot/ }).first().click(); // selects the slot in select mode
  await expect(page.getByText('1 slot selected')).toBeVisible();
  await page.getByRole('button', { name: 'Delete selected' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();

  await expect(page.getByTestId('timeline-total')).not.toHaveText('0h 30m');
  await expect(page.getByRole('button', { name: 'Delete time…' })).toBeVisible();
});
