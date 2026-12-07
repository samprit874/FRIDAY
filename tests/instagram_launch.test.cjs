'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const appLauncher = require('../resources/app/services/app_launcher.cjs');
const { defaultTaskSequenceEngine } = require('../resources/app/services/task_sequence_engine.cjs');

test('Instagram Launch: launches Brave/PWA with remote debugging port 9222 argument', () => {
  const launcher = require('../resources/app/services/app_launcher.cjs');
  assert.equal(typeof launcher.getBraveLaunchArgs, 'function', 'getBraveLaunchArgs must be exported');
  const args = launcher.getBraveLaunchArgs();
  assert.ok(args.includes('--remote-debugging-port=9222'), 'Must include --remote-debugging-port=9222');
  const customArgs = launcher.getBraveLaunchArgs(['--profile-directory=Default', '--app-id=akpamiohjfcnimfljfndmaldlcfphjmp']);
  assert.ok(customArgs.includes('--remote-debugging-port=9222'));
  assert.ok(customArgs.includes('--profile-directory=Default'));
  assert.ok(customArgs.includes('--app-id=akpamiohjfcnimfljfndmaldlcfphjmp'));
});

test('Instagram Launch: resolves Instagram queries to installed Brave PWA', () => {
  const queries = [
    'instagram',
    'insta',
    'ig',
    'Instagram',
    'INSTA',
    'open instagram',
    'open instagram from brave browser',
    'instagram from brave browser',
    'instagram brave',
    'instagram desktop'
  ];
  for (const q of queries) {
    const resolved = appLauncher.resolveApplication(q);
    assert.ok(resolved, `Must resolve "${q}"`);
    assert.equal(resolved.name, 'Instagram');
    assert.equal(resolved.appId, 'Brave._crx_akpamiohjfcnimfljfndmaldlcfphjmp');
    assert.ok(resolved.targetPath, 'Must have targetPath');
    assert.ok(fs.existsSync(resolved.targetPath), `Target path must exist on disk: ${resolved.targetPath}`);
  }
});

test('Instagram Launch: launchApplication successfully executes and brings up Instagram without opening Documents folder', async () => {
  const result = await appLauncher.launchApplication('Instagram');
  assert.ok(result.ok, `Expected ok: true, got ${JSON.stringify(result)}`);
  assert.equal(result.app, 'Instagram');

  // Verify FastWindow list contains Brave / Instagram or process exists if screensaver active
  const fastWindowPath = path.join(__dirname, '../resources/app/bin/FastWindow.exe');
  if (fs.existsSync(fastWindowPath)) {
    const listOut = execSync(`"${fastWindowPath}" list`, { encoding: 'utf8' });
    const windows = JSON.parse(listOut);
    const isScreenSaverActive = windows.some(w => /\.scr$/i.test(w.process) || /screen saver/i.test(w.title));
    if (!isScreenSaverActive) {
      const hasBraveOrIg = windows.some(w => w.process === 'brave' || /instagram/i.test(w.title));
      assert.ok(hasBraveOrIg, 'Instagram/Brave window must be present in FastWindow list');
    } else {
      const tasklist = execSync('tasklist', { encoding: 'utf8' });
      assert.match(tasklist, /brave\.exe/i);
    }

    // Verify Documents folder is NOT in FastWindow list as a result of launching Instagram
    const hasDocumentsExplorer = windows.some(w => w.process === 'explorer' && /Documents/i.test(w.title));
    assert.equal(hasDocumentsExplorer, false, 'Documents folder must not be opened');
  }
});

test('TaskSequenceEngine: open instagram launches installed app via appLauncher', async () => {
  const res = await defaultTaskSequenceEngine.dispatchNativeStep('open instagram');
  assert.equal(res.success, true);
  assert.equal(res.action, 'launch');
  assert.equal(res.message, 'Launched Instagram');
});

test('TaskSequenceEngine: open instagram web opens website URL', async () => {
  const res = await defaultTaskSequenceEngine.dispatchNativeStep('open instagram web');
  assert.equal(res.success, true);
  assert.equal(res.action, 'open_website');
  assert.match(res.message, /instagram/i);
});
