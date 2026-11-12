// @ts-check
const { defineConfig } = require('@playwright/test');
const path = require('path');

const PORT = Number(process.env.E2E_PORT || 4123);
const DATA_DIR = path.join(__dirname, '.data');

module.exports = defineConfig({
  testDir: './tests',
  timeout: 90_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    // Fresh database for every run; serves the built web dashboard + API on one port.
    command: `rm -rf "${DATA_DIR}" && bun ../server/src/index.js`,
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: false,
    env: {
      PORT: String(PORT),
      DATA_DIR,
      JWT_SECRET: 'e2e-secret',
      WEB_DIST: path.join(__dirname, '../web/dist'),
    },
  },
});
