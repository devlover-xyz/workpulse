const { randomUUID } = require('crypto');

const BASE = `http://localhost:${process.env.E2E_PORT || 4123}`;
const PASSWORD = 'password123';

async function call(method, path, { token, body } = {}) {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${data && data.error}`);
  return data;
}

/** Creates an isolated organization with an owner, a member and two projects via the API. */
async function createOrg({ memberRate = 25, settings } = {}) {
  const tag = randomUUID().slice(0, 8);
  const owner = await call('POST', '/auth/register', {
    body: { orgName: `Org ${tag}`, name: 'Olivia Owner', email: `owner-${tag}@e2e.test`, password: PASSWORD },
  });
  const memberUser = await call('POST', '/members', {
    token: owner.token,
    body: { name: 'Budi Santoso', email: `budi-${tag}@e2e.test`, password: PASSWORD, hourly_rate: memberRate },
  });
  const member = await call('POST', '/auth/login', { body: { email: memberUser.email, password: PASSWORD } });
  const website = await call('POST', '/projects', { token: owner.token, body: { name: 'Website Redesign', color: '#16a34a' } });
  const mobile = await call('POST', '/projects', { token: owner.token, body: { name: 'Mobile App', color: '#dc2626' } });
  if (settings) await call('PATCH', '/org', { token: owner.token, body: { settings } });
  return { tag, owner, member, projects: { website, mobile } };
}

async function uiLogin(page, email, password = PASSWORD) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('navigation', { name: 'Main' }).waitFor();
}

function localDate(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

module.exports = { BASE, PASSWORD, call, createOrg, uiLogin, localDate };
