// Launches and drives the native macOS app (desktop/build/WorkPulse.app) for end-to-end tests.
// The app's test-only automation hook (WP_E2E_DIR) runs commands through the same code paths
// as the UI buttons and publishes what the UI shows in state.json.
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const { BASE } = require('./helpers');

const DESKTOP = path.join(__dirname, '../../desktop');
const APP_BIN = path.join(DESKTOP, 'build/WorkPulse.app/Contents/MacOS/WorkPulse');
const SIM_BIN = path.join(DESKTOP, '.build/release/WorkPulseSim');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class DesktopApp {
  constructor(proc, dir) {
    this.proc = proc;
    this.dir = dir;
    this.exited = new Promise((r) => proc.once('exit', r));
  }

  static async launch(userData, idleFile, { bin = APP_BIN, env = {} } = {}) {
    const dir = path.join(userData, 'e2e');
    fs.mkdirSync(dir, { recursive: true });
    fs.rmSync(path.join(dir, 'state.json'), { force: true });
    fs.rmSync(path.join(dir, 'command.json'), { force: true });
    const proc = spawn(bin, [], {
      stdio: 'ignore',
      env: {
        ...process.env,
        WP_USER_DATA: userData,
        WP_E2E_DIR: dir,
        WP_FAKE_SENSORS: '1',
        WP_FAKE_IDLE_FILE: idleFile,
        WP_SYNC_MS: '1000',
        WP_DEFAULT_SERVER: BASE,
        ...env,
      },
    });
    const app = new DesktopApp(proc, dir);
    await app.waitFor(() => true, { message: 'app did not start' });
    return app;
  }

  state() {
    try {
      return JSON.parse(fs.readFileSync(path.join(this.dir, 'state.json'), 'utf8'));
    } catch {
      return null;
    }
  }

  async waitFor(predicate, { timeout = 15000, message = 'condition' } = {}) {
    const end = Date.now() + timeout;
    let s = null;
    while (Date.now() < end) {
      s = this.state();
      if (s && predicate(s)) return s;
      await sleep(100);
    }
    throw new Error(`Timed out waiting for ${message}. Last state: ${JSON.stringify(s)}`);
  }

  async send(cmd, args = {}) {
    const id = randomUUID();
    const tmp = path.join(this.dir, 'command.tmp');
    fs.writeFileSync(tmp, JSON.stringify({ id, cmd, ...args }));
    fs.renameSync(tmp, path.join(this.dir, 'command.json'));
    if (cmd === 'quit') return this.quit();
    return this.waitFor((s) => s.ack === id, { message: `ack of "${cmd}"` });
  }

  async quit() {
    if (this.proc.exitCode === null) {
      const tmp = path.join(this.dir, 'command.tmp');
      fs.writeFileSync(tmp, JSON.stringify({ id: randomUUID(), cmd: 'quit' }));
      fs.renameSync(tmp, path.join(this.dir, 'command.json'));
    }
    const done = await Promise.race([this.exited.then(() => true), sleep(10000).then(() => false)]);
    if (!done) {
      this.proc.kill('SIGKILL');
      throw new Error('WorkPulse did not quit gracefully within 10 s');
    }
  }
}

/** Runs the native tracking engine through a simulated 30-minute workday (see WorkPulseSim). */
function simulateWorkday(env) {
  const out = execFileSync(SIM_BIN, [
    '--server', BASE, '--token', env.member.token,
    '--project-a', env.projects.website.id, '--project-b', env.projects.mobile.id,
  ], { encoding: 'utf8', timeout: 60000 });
  return JSON.parse(out.trim().split('\n').pop());
}

module.exports = { DesktopApp, simulateWorkday, sleep, DESKTOP };
