const { test, expect } = require('@playwright/test');
const { execFileSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { DesktopApp, DESKTOP, sleep } = require('./desktop');

const RELEASE_BIN = path.join(DESKTOP, '.build/release/WorkPulseRelease');
const plist = (app, key) => execFileSync('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, path.join(app, 'Contents/Info.plist')], { encoding: 'utf8' }).trim();
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

function buildApp(outDir, version, build, publicKey) {
  execFileSync(path.join(DESKTOP, 'scripts/build-app.sh'), [], {
    env: { WP_ALLOW_ADHOC: '1', ...process.env, OUT: outDir, WP_VERSION: version, WP_BUILD: String(build), WP_PUBLIC_KEY: publicKey },
    stdio: 'ignore',
    timeout: 300000,
  });
  return path.join(outDir, 'WorkPulse.app');
}

function sign(keyFile, archive, version, build, url) {
  return JSON.parse(execFileSync(RELEASE_BIN, ['sign', '--key', keyFile, '--archive', archive, '--version', version,
    '--build', String(build), '--url', url, '--notes', 'Faster sync'], { encoding: 'utf8' }));
}

test('OTA update: a forged update is refused, a signed update installs itself and relaunches', async () => {
  test.setTimeout(240000);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'workpulse-ota-'));
  const feedDir = path.join(tmp, 'feed');
  fs.mkdirSync(feedDir);
  const keyFile = path.join(tmp, 'release.key');
  const attackerKey = path.join(tmp, 'attacker.key');
  const publicKey = execFileSync(RELEASE_BIN, ['keygen', keyFile], { encoding: 'utf8' }).trim();
  execFileSync(RELEASE_BIN, ['keygen', attackerKey]);

  // Installed app 9.0.0 (build 100) and the new release 9.0.1 (build 101), both trusting `publicKey`.
  const installDir = path.join(tmp, 'Applications');
  fs.mkdirSync(installDir);
  const oldApp = buildApp(path.join(tmp, 'old'), '9.0.0', 100, publicKey);
  fs.renameSync(oldApp, path.join(installDir, 'WorkPulse.app'));
  const installed = path.join(installDir, 'WorkPulse.app');
  const newApp = buildApp(path.join(tmp, 'new'), '9.0.1', 101, publicKey);
  const zip = path.join(feedDir, 'WorkPulse-9.0.1.zip');
  execFileSync('/usr/bin/ditto', ['-c', '-k', '--keepParent', newApp, zip]);

  const server = http.createServer((req, res) => {
    const file = path.join(feedDir, path.basename(req.url));
    if (!fs.existsSync(file)) { res.writeHead(404).end(); return; }
    res.writeHead(200).end(fs.readFileSync(file));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const feed = `http://127.0.0.1:${server.address().port}`;

  const userData = path.join(tmp, 'profile');
  fs.mkdirSync(userData);
  const idleFile = path.join(userData, 'idle.txt');
  fs.writeFileSync(idleFile, '0');
  let app;
  let newPid;
  try {
    app = await DesktopApp.launch(userData, idleFile, {
      bin: path.join(installed, 'Contents/MacOS/WorkPulse'),
      env: { WP_UPDATE_FEED: `${feed}/latest.json` },
    });
    let s = await app.waitFor((st) => st.appBuild === 100);
    expect(s.appVersion).toBe('9.0.0');

    // 1) Up to date when the feed has nothing newer.
    fs.writeFileSync(path.join(feedDir, 'latest.json'), JSON.stringify(sign(keyFile, zip, '9.0.0', 100, `${feed}/WorkPulse-9.0.1.zip`)));
    s = await app.send('checkUpdate');
    expect(s.update).toBe('upToDate');

    // 2) Forged release (signed with someone else's key) is detected and refused.
    fs.writeFileSync(path.join(feedDir, 'latest.json'), JSON.stringify(sign(attackerKey, zip, '9.0.1', 101, `${feed}/WorkPulse-9.0.1.zip`)));
    s = await app.send('checkUpdate');
    expect(s).toMatchObject({ update: 'available', updateVersion: '9.0.1' });
    s = await app.send('installUpdate');
    expect(s.update).toBe('failed');
    expect(s.updateError).toContain('signature is invalid');
    expect(alive(s.pid)).toBe(true);
    expect(plist(installed, 'CFBundleVersion')).toBe('100');

    // 3) Genuine release: downloads, verifies, swaps the bundle and relaunches as 9.0.1.
    fs.writeFileSync(path.join(feedDir, 'latest.json'), JSON.stringify(sign(keyFile, zip, '9.0.1', 101, `${feed}/WorkPulse-9.0.1.zip`)));
    s = await app.send('checkUpdate');
    expect(s).toMatchObject({ update: 'available', updateVersion: '9.0.1' });
    const oldPid = s.pid;
    await app.send('installUpdate').catch(() => {}); // the app quits while handling this command
    await app.exited;
    s = await app.waitFor((st) => st.appBuild === 101 && st.pid !== oldPid, { timeout: 30000, message: 'relaunch as 9.0.1' });
    newPid = s.pid;
    expect(s.appVersion).toBe('9.0.1');
    expect(plist(installed, 'CFBundleShortVersionString')).toBe('9.0.1');
    expect(fs.existsSync(`${installed}.previous`)).toBe(false);
  } finally {
    // The relaunched app is not our child process: quit it through the automation channel.
    if (newPid && alive(newPid)) {
      fs.writeFileSync(path.join(userData, 'e2e', 'command.json'), JSON.stringify({ id: 'quit', cmd: 'quit' }));
      for (let i = 0; i < 100 && alive(newPid); i++) await sleep(100);
      if (alive(newPid)) process.kill(newPid, 'SIGKILL');
    }
    if (app && app.proc.exitCode === null) app.proc.kill('SIGKILL');
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
