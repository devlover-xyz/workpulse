const { test, expect } = require('@playwright/test');
const { call, createOrg, uiLogin, localDate } = require('./helpers');
const { randomUUID } = require('node:crypto');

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

test('manual time over tracked time: the member sees what gets replaced, the manager approves it', async ({ browser }) => {
  const env = await createOrg({ settings: { manualTimeApproval: true } });
  // Tracked yesterday 10:00-11:40.
  const at = (hm) => new Date(`${yesterday()}T${hm}`).toISOString();
  await call('PUT', `/tracker/entries/${randomUUID()}`, {
    token: env.member.token, body: { start_at: at('10:00'), end_at: at('11:40'), running: false },
  });

  const memberCtx = await browser.newContext();
  const member = await memberCtx.newPage();
  await uiLogin(member, env.member.user.email);
  await member.goto(`/timeline?date=${yesterday()}`);
  await expect(member.getByTestId('timeline-total')).toHaveText('1h 40m');
  const dialog = await addManualTime(member, { start: '10:30', end: '11:50', note: 'Workshop' });
  await dialog.getByRole('button', { name: 'Save time' }).click();
  const preview = dialog.getByTestId('overlap-preview');
  await expect(preview).toContainText('keeps');
  await expect(preview).toContainText('1h 40m now → 1h 50m after saving');
  await expect(preview).toContainText('Nothing changes until your manager approves');
  await dialog.getByRole('button', { name: 'Replace existing time' }).click();
  await expect(dialog).toBeHidden();
  await expect(member.getByTestId('timeline-total')).toHaveText('1h 40m'); // pending: nothing replaced yet
  await memberCtx.close();

  const ownerCtx = await browser.newContext();
  const owner = await ownerCtx.newPage();
  await uiLogin(owner, env.owner.user.email);
  await owner.goto(`/timeline?user=${env.member.user.id}&date=${yesterday()}`);
  await owner.getByRole('table', { name: 'Time entries' }).getByRole('button', { name: 'Approve' }).click();
  const confirm = owner.getByRole('dialog', { name: 'Approve and replace overlapping time?' });
  await expect(confirm.getByTestId('overlap-preview')).toContainText('1h 40m now → 1h 50m after saving');
  await confirm.getByRole('button', { name: 'Approve and replace' }).click();
  await expect(confirm).toBeHidden();
  await expect(owner.getByTestId('timeline-total')).toHaveText('1h 50m');
  await ownerCtx.close();
});
