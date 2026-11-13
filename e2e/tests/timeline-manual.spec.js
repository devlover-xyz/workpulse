const { test, expect } = require('@playwright/test');
const { createOrg, uiLogin, localDate } = require('./helpers');

const yesterday = () => localDate(new Date(Date.now() - 24 * 3600 * 1000));

async function addManualTime(page, { start, end, note }) {
  await page.getByRole('button', { name: '+ Add manual time' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add manual time' });
  await expect(dialog.getByLabel('Date')).toHaveValue(yesterday()); // prefilled with the day being viewed
  await dialog.getByLabel('Start').fill(start);
  await dialog.getByLabel('End').fill(end);
  await dialog.getByLabel('Project').selectOption({ label: 'Website Redesign' });
  await dialog.getByLabel('Reason / note').fill(note);
  return dialog;
}

test('member adds manual time from the timeline and it is approved automatically by default', async ({ page }) => {
  const env = await createOrg();
  await uiLogin(page, env.member.user.email);
  await page.goto(`/timeline?date=${yesterday()}`);
  await expect(page.getByTestId('timeline-total')).toHaveText('0h 00m');

  const dialog = await addManualTime(page, { start: '13:00', end: '14:30', note: 'Site visit, laptop off' });
  await expect(dialog).toContainText('approved automatically');
  await dialog.getByRole('button', { name: 'Save time' }).click();
  await expect(dialog).toBeHidden();

  await expect(page.getByTestId('timeline-total')).toHaveText('1h 30m');
  const entries = page.getByRole('table', { name: 'Time entries' });
  await expect(entries).toContainText('Site visit, laptop off');
  await expect(entries.locator('.badge', { hasText: 'manual' })).not.toContainText('pending');
});

test('with approval required, a manager approves manual time on the member timeline', async ({ browser }) => {
  const env = await createOrg({ settings: { manualTimeApproval: true } });

  const memberCtx = await browser.newContext();
  const member = await memberCtx.newPage();
  await uiLogin(member, env.member.user.email);
  await member.goto(`/timeline?date=${yesterday()}`);
  const dialog = await addManualTime(member, { start: '08:00', end: '09:00', note: 'Morning standup at office' });
  await expect(dialog).toContainText('sent to your manager for approval');
  await dialog.getByRole('button', { name: 'Save time' }).click();
  await expect(dialog).toBeHidden();
  await expect(member.getByTestId('timeline-total')).toHaveText('0h 00m');
  await expect(member.getByTestId('timeline-pending')).toContainText('1h 00m waiting for approval');
  await expect(member.getByRole('button', { name: 'Approve' })).toHaveCount(0);
  await memberCtx.close();

  const ownerCtx = await browser.newContext();
  const owner = await ownerCtx.newPage();
  await uiLogin(owner, env.owner.user.email);
  await owner.goto(`/timeline?user=${env.member.user.id}&date=${yesterday()}`);
  const entries = owner.getByRole('table', { name: 'Time entries' });
  await expect(entries).toContainText('Morning standup at office');
  await entries.getByRole('button', { name: 'Approve' }).click();
  await expect(owner.getByTestId('timeline-total')).toHaveText('1h 00m');
  await expect(owner.getByTestId('timeline-pending')).toBeHidden();
  await ownerCtx.close();
});
