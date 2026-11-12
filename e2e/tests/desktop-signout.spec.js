const { test, expect } = require('@playwright/test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PASSWORD, call, createOrg, uiLogin } = require('./helpers');
const { DesktopApp } = require('./desktop');

function profile(prefix) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const idleFile = path.join(userData, 'idle.txt');
  fs.writeFileSync(idleFile, '0');
  return { userData, idleFile };
}

async function signedInApp(env, prefix) {
  const { userData, idleFile } = profile(prefix);
  const app = await DesktopApp.launch(userData, idleFile);
  await app.send('login', { email: env.member.user.email, password: PASSWORD });
  await app.waitFor((st) => st.screen === 'tracker', { message: 'signed in' });
  expect((await app.send('start')).running).toBe(true);
  return { app, userData };
}

test('owner deletes the organization in Settings; the desktop app signs out and says why', async ({ page }) => {
  const env = await createOrg();
  const { app, userData } = await signedInApp(env, 'workpulse-deleted-');
  try {
    await uiLogin(page, env.owner.user.email);
    await page.goto('/settings');
    await page.getByRole('button', { name: 'Delete organization…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Delete organization' });
    const confirm = dialog.getByRole('button', { name: 'Delete organization permanently' });
    await expect(confirm).toBeDisabled();

    await dialog.getByLabel('Organization name to confirm').fill(`Org ${env.tag}`);
    await dialog.getByLabel('Your password').fill('wrong-password');
    await confirm.click();
    await expect(dialog.getByRole('alert')).toContainText('Incorrect password');
    await expect(page).toHaveURL(/\/settings/); // a wrong password does not sign the owner out

    await dialog.getByLabel('Your password').fill(PASSWORD);
    await confirm.click();
    await expect(page).toHaveURL(/\/login/);

    const s = await app.waitFor((st) => st.screen === 'login', { message: 'signed out after deletion' });
    expect(s.signOutNotice).toContain('no longer exists');
    expect(s.running).toBe(false);
  } finally {
    await app.quit();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('a deactivated member is signed out of the desktop app with the reason', async () => {
  const env = await createOrg();
  const { app, userData } = await signedInApp(env, 'workpulse-deactivated-');
  try {
    await call('PATCH', `/members/${env.member.user.id}`, { token: env.owner.token, body: { active: false } });
    const s = await app.waitFor((st) => st.screen === 'login', { message: 'signed out after deactivation' });
    expect(s.signOutNotice).toContain('deactivated');
  } finally {
    await app.quit();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});
