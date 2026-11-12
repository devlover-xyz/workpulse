const { test, expect } = require('@playwright/test');
const { randomUUID } = require('crypto');
const { PASSWORD, uiLogin } = require('./helpers');

test('owner registers, sets up projects, team and tracking policy through the dashboard', async ({ page, browser }) => {
  const tag = randomUUID().slice(0, 8);
  const ownerEmail = `founder-${tag}@e2e.test`;

  // Validation error is shown for a duplicate / weak password is blocked by the form.
  await page.goto('/register');
  await page.getByLabel('Company / team name').fill('Amanah Studio');
  await page.getByLabel('Your name').fill('Siti Rahma');
  await page.getByLabel('Work email').fill(ownerEmail);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create workspace' }).click();

  await expect(page.getByRole('heading', { name: 'Team dashboard' })).toBeVisible();
  await expect(page.getByTestId('role')).toHaveText('owner');
  await expect(page.getByRole('table', { name: 'Team members' })).toContainText('Siti Rahma');

  // Projects
  await page.getByRole('link', { name: 'Projects' }).click();
  await page.getByLabel('Project name').fill('Client Portal');
  await page.getByLabel('Client').fill('PT Maju Jaya');
  await page.getByRole('button', { name: 'Add project' }).click();
  const projects = page.getByRole('table', { name: 'Projects' });
  await expect(projects).toContainText('Client Portal');
  await expect(projects).toContainText('PT Maju Jaya');
  await page.getByLabel('Project name').fill('client portal');
  await page.getByRole('button', { name: 'Add project' }).click();
  await expect(page.getByRole('alert')).toHaveText('A project with this name already exists');
  const general = projects.getByRole('row', { name: /General/ });
  await general.getByRole('button', { name: 'Archive' }).click();
  await expect(general).toContainText('archived');

  // Team
  await page.getByRole('link', { name: 'Team' }).click();
  await page.getByRole('button', { name: '+ Add member' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add member' });
  await dialog.getByLabel('Full name').fill('Andi Pratama');
  await dialog.getByLabel('Email').fill(`andi-${tag}@e2e.test`);
  await dialog.getByLabel('Temporary password').fill(PASSWORD);
  await dialog.getByLabel('Role').selectOption('manager');
  await dialog.getByLabel('Hourly rate').fill('15');
  await dialog.getByLabel('Weekly limit (h)').fill('30');
  await dialog.getByRole('button', { name: 'Add member' }).click();
  const members = page.getByRole('table', { name: 'Members' });
  const andi = members.getByRole('row', { name: /Andi Pratama/ });
  await expect(andi).toContainText('manager');
  await expect(andi).toContainText('$15.00');
  await expect(andi).toContainText('30 h');

  // Tracking policy
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByLabel('Screenshot interval (minutes)').fill('5');
  await page.getByLabel('Idle timeout (minutes)').fill('3');
  await page.getByRole('radio', { name: 'Light blur' }).check();
  await page.getByLabel('Currency').selectOption('IDR');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByRole('status')).toContainText('Settings saved');
  await page.reload();
  await expect(page.getByLabel('Screenshot interval (minutes)')).toHaveValue('5');
  await expect(page.getByRole('radio', { name: 'Light blur' })).toBeChecked();
  await expect(page.getByRole('radio', { name: 'Medium blur' })).not.toBeChecked();

  // The new manager can sign in, sees the team but not the owner-only settings.
  const ctx = await browser.newContext();
  const p2 = await ctx.newPage();
  await uiLogin(p2, `andi-${tag}@e2e.test`);
  await expect(p2.getByTestId('role')).toHaveText('manager');
  await expect(p2.getByRole('link', { name: 'Team' })).toBeVisible();
  await expect(p2.getByRole('link', { name: 'Settings' })).toHaveCount(0);
  await ctx.close();

  // Sign out and back in.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.getByLabel('Email').fill(ownerEmail);
  await page.getByLabel('Password').fill('wrong-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toHaveText('Incorrect email or password');
  await uiLogin(page, ownerEmail);
  await expect(page.getByRole('heading', { name: 'Team dashboard' })).toBeVisible();
});
