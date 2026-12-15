const { test, expect } = require('@playwright/test');
const { call, createOrg, uiLogin, localDate } = require('./helpers');

test('member requests manual time, manager approves it and it counts in reports', async ({ browser }) => {
  const env = await createOrg({ memberRate: 20, settings: { manualTimeApproval: true } });
  const yesterday = localDate(new Date(Date.now() - 24 * 3600 * 1000));
  // On Mondays "yesterday" belongs to the previous timesheet week.
  const showYesterdaysWeek = async (page) => {
    if (new Date().getDay() === 1) await page.getByRole('button', { name: 'Previous week' }).click();
  };

  const memberCtx = await browser.newContext();
  const member = await memberCtx.newPage();
  await uiLogin(member, env.member.user.email);
  await member.getByRole('link', { name: 'Timesheets' }).click();
  await member.getByRole('button', { name: '+ Add manual time' }).click();
  let dialog = member.getByRole('dialog', { name: 'Add manual time' });
  await dialog.getByLabel('Date').fill(yesterday);
  await dialog.getByLabel('Start').fill('09:00');
  await dialog.getByLabel('End').fill('11:30');
  await dialog.getByLabel('Project').selectOption({ label: 'Website Redesign' });
  await expect(dialog).toContainText('sent to your manager for approval');
  await dialog.getByLabel('Reason / note').fill('Workshop at client office (no laptop)');
  await dialog.getByRole('button', { name: 'Save time' }).click();
  await expect(dialog).toBeHidden();
  await showYesterdaysWeek(member);
  await expect(member.getByText('Workshop at client office')).toBeVisible();
  await expect(member.locator('.badge', { hasText: 'pending' })).toBeVisible();

  // Overlapping time asks before replacing what is there
  await member.getByRole('button', { name: '+ Add manual time' }).click();
  dialog = member.getByRole('dialog', { name: 'Add manual time' });
  await dialog.getByLabel('Date').fill(yesterday);
  await dialog.getByLabel('Start').fill('10:00');
  await dialog.getByLabel('End').fill('12:00');
  await dialog.getByLabel('Reason / note').fill('Overlap');
  await dialog.getByRole('button', { name: 'Save time' }).click();
  await expect(dialog.getByRole('alert')).toContainText('This time overlaps with time already recorded');
  await expect(dialog.getByTestId('overlap-preview')).toContainText('your manual time → added');
  if (process.env.WEB_SHOTS) await dialog.getByRole('alert').screenshot({ path: `${process.env.WEB_SHOTS}/manual-overlap.png` });
  await expect(dialog.getByRole('button', { name: 'Replace existing time' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  // Manager reviews
  const ownerCtx = await browser.newContext();
  const owner = await ownerCtx.newPage();
  await uiLogin(owner, env.owner.user.email);
  await expect(owner.getByTestId('pending-count')).toHaveText('1');
  await owner.getByTestId('pending-count').click();
  const pending = owner.getByRole('table', { name: 'Pending approvals' });
  await expect(pending).toContainText('Budi Santoso');
  await expect(pending).toContainText('2h 30m');
  await pending.getByRole('button', { name: 'Approve' }).click();
  await expect(pending).toBeHidden();

  // The member's timesheet now counts the approved time
  await owner.getByLabel('Member', { exact: true }).selectOption({ label: 'Budi Santoso' });
  await showYesterdaysWeek(owner);
  await expect(owner.getByTestId('week-total')).toHaveText('2h 30m');

  // Reports include approved manual time with earnings
  await owner.getByRole('link', { name: 'Reports' }).click();
  await owner.getByLabel('From date').fill(yesterday);
  await owner.getByLabel('To date').fill(yesterday);
  await owner.getByLabel('Member', { exact: true }).selectOption({ label: 'Budi Santoso' });
  await expect(owner.getByTestId('report-total')).toHaveText('2h 30m');
  await expect(owner.getByTestId('report-earnings')).toHaveText('$50.00');

  // Member sees it approved
  await member.reload();
  await showYesterdaysWeek(member);
  await expect(member.locator('.badge', { hasText: 'approved' })).toBeVisible();
  await memberCtx.close();
  await ownerCtx.close();
});

test('manager rejects manual time; deactivated members are locked out', async ({ page }) => {
  const env = await createOrg({ settings: { manualTimeApproval: true } });
  const start = new Date(Date.now() - 3 * 3600 * 1000);
  await call('POST', '/entries', {
    token: env.member.token,
    body: { start_at: start.toISOString(), end_at: new Date(start.getTime() + 3600 * 1000).toISOString(), note: 'Forgot to start timer' },
  });
  await uiLogin(page, env.owner.user.email);
  await page.getByRole('link', { name: 'Timesheets' }).click();
  const pending = page.getByRole('table', { name: 'Pending approvals' });
  await expect(pending).toContainText('Forgot to start timer');
  await pending.getByRole('button', { name: 'Reject' }).click();
  await expect(pending).toBeHidden();
  const summary = await call('GET', `/reports/summary?from=${new Date(Date.now() - 864e5).toISOString()}&to=${new Date().toISOString()}&user_id=${env.member.user.id}`, { token: env.owner.token });
  expect(summary.totals.seconds).toBe(0);

  await page.getByRole('link', { name: 'Team' }).click();
  const row = page.getByRole('table', { name: 'Members' }).getByRole('row', { name: /Budi Santoso/ });
  await row.getByRole('button', { name: 'Deactivate' }).click();
  await expect(row).toContainText('deactivated');

  const ctx = await page.context().browser().newContext();
  const p2 = await ctx.newPage();
  await p2.goto('/login');
  await p2.getByLabel('Email').fill(env.member.user.email);
  await p2.getByLabel('Password').fill('password123');
  await p2.getByRole('button', { name: 'Sign in' }).click();
  await expect(p2.getByRole('alert')).toHaveText('This account has been deactivated');
  await ctx.close();
});
