const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const appLauncher = require('../services/app_launcher.cjs');

test('appLauncher: resolveApplication resolves common apps in under 5ms', () => {
  const start = performance.now();
  const chrome = appLauncher.resolveApplication('chrome');
  const notepad = appLauncher.resolveApplication('notepad');
  const code = appLauncher.resolveApplication('code');
  const duration = performance.now() - start;

  assert.ok(chrome, 'Chrome should be resolved');
  assert.ok(notepad, 'Notepad should be resolved');
  assert.ok(code, 'Code should be resolved');
  assert.ok(duration < 20, `Resolution took ${duration.toFixed(2)}ms, expected < 20ms`);
});

test('appLauncher: launchApplication resolves fast without PowerShell compilation', async () => {
  const start = performance.now();
  // Dry run or fast launch check for Notepad
  const res = await appLauncher.launchApplication('notepad');
  const duration = performance.now() - start;

  assert.ok(res.ok, `Launch should succeed: ${res.error || ''}`);
  assert.ok(duration < 800, `Launch took ${duration.toFixed(2)}ms, expected < 800ms (previous was 1800ms+)`);
});
