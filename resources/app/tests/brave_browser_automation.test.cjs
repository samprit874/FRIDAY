const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const appLauncher = require('../services/app_launcher.cjs');

test('appLauncher: "browser" alias resolves to Brave instead of Chrome', () => {
  const browserApp = appLauncher.resolveApplication('browser');
  assert.ok(browserApp, 'Browser application should be resolved');
  assert.equal(browserApp.processName.toLowerCase(), 'brave', 'Default browser process should be brave');
  assert.equal(browserApp.name, 'Brave', 'Default browser app name should be Brave');
});

test('server.cjs: browser helper logic targets Brave and removes Chrome-only constraints', () => {
  const serverPath = path.join(__dirname, '..', 'dist', 'server.cjs');
  const serverCode = fs.readFileSync(serverPath, 'utf8');

  // Verify getBraveExePath or Brave browser detection exists
  assert.ok(
    /BraveSoftware[\\\/]+Brave-Browser[\\\/]+Application[\\\/]+brave\.exe/i.test(serverCode),
    'server.cjs must include Brave executable detection paths'
  );

  // Verify Brave Local State profile detection exists
  assert.ok(
    /BraveSoftware[\\\/]+Brave-Browser[\\\/]+User Data/i.test(serverCode) ||
    /['"]BraveSoftware['"],\s*['"]Brave-Browser['"],\s*['"]User Data['"]/i.test(serverCode),
    'server.cjs must point profile resolver to Brave User Data'
  );

  // Verify YouTube Music instructions or comments no longer forbid Brave
  assert.ok(
    !serverCode.includes('NEVER Brave'),
    'server.cjs must not forbid Brave'
  );
  assert.ok(
    !serverCode.includes('ALWAYS use Google Chrome, NEVER Brave'),
    'server.cjs must not contain ALWAYS use Google Chrome constraint'
  );
});

test('server.cjs: YouTube Music PowerShell automation controls Brave process', () => {
  const serverPath = path.join(__dirname, '..', 'dist', 'server.cjs');
  const serverCode = fs.readFileSync(serverPath, 'utf8');

  assert.ok(
    serverCode.includes('Get-Process -Name brave'),
    'server.cjs must check for running brave process in YouTube Music automation'
  );
  assert.ok(
    serverCode.includes('function playYouTubeMusicInBrave'),
    'server.cjs must define playYouTubeMusicInBrave'
  );
});

test('server.cjs: new tab fallback opens brave://newtab', () => {
  const serverPath = path.join(__dirname, '..', 'dist', 'server.cjs');
  const serverCode = fs.readFileSync(serverPath, 'utf8');

  assert.ok(
    serverCode.includes('openUrlInBrowser("brave://newtab")'),
    'server.cjs new tab fallback should target brave://newtab'
  );
});

test('settings.json: includes braveProfile configuration', () => {
  const settingsPath = path.join(__dirname, '..', 'settings.json');
  const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));

  assert.ok(settings.braveProfile, 'settings.json must specify braveProfile');
  assert.equal(settings.braveProfile, 'Default', 'braveProfile default should be "Default"');
});

test('browser_agent.cjs: references Brave instead of Chrome', () => {
  const browserAgentPath = path.join(__dirname, '..', 'agent', 'agents', 'browser_agent.cjs');
  const code = fs.readFileSync(browserAgentPath, 'utf8');

  assert.ok(code.includes('Brave'), 'browser_agent.cjs must mention Brave');
  assert.ok(!code.includes('Specialized in Chrome'), 'browser_agent.cjs must not specify Specialized in Chrome');
});
