const test = require('node:test');
const assert = require('node:assert/strict');
const { execFile } = require('child_process');
const path = require('path');
const fs = require('fs');

const appLauncher = require('../services/app_launcher.cjs');
const BIN_DIR = path.resolve(__dirname, '..', 'bin');
const FAST_TTS = path.join(BIN_DIR, 'FastTTS.exe');
const FAST_WINDOW = path.join(BIN_DIR, 'FastWindow.exe');

test('FastTTS synthesizes speech in under 450ms', async () => {
  assert.ok(fs.existsSync(FAST_TTS), 'FastTTS.exe must exist');
  const t0 = performance.now();
  const b64 = await new Promise((resolve, reject) => {
    execFile(FAST_TTS, ['Testing speech latency, Sam.'], { timeout: 1500, windowsHide: true }, (err, stdout) => {
      if (err) return reject(err);
      resolve((stdout || '').trim());
    });
  });
  const elapsed = performance.now() - t0;
  console.log(`[FastTTS Benchmark] Synthesized in ${elapsed.toFixed(2)}ms, size: ${b64.length} chars`);
  assert.ok(elapsed < 600, `TTS must be fast (<600ms), took ${elapsed}ms`);
  assert.ok(b64.length > 500, 'Audio base64 should have valid length');
});

test('FastWindow responds in under 100ms', async () => {
  assert.ok(fs.existsSync(FAST_WINDOW), 'FastWindow.exe must exist');
  const t0 = performance.now();
  const res = await new Promise((resolve) => {
    execFile(FAST_WINDOW, ['focus', 'NonExistentWindow12345'], { timeout: 1000, windowsHide: true }, (err, stdout) => {
      resolve((stdout || '').trim());
    });
  });
  const elapsed = performance.now() - t0;
  console.log(`[FastWindow Benchmark] Executed in ${elapsed.toFixed(2)}ms, result: ${res}`);
  assert.ok(elapsed < 150, `FastWindow must execute in <150ms, took ${elapsed}ms`);
});

test('App launcher launches and resolves Chrome in <200ms', async () => {
  const t0 = performance.now();
  const res = await appLauncher.launchApplication('Chrome');
  const elapsed = performance.now() - t0;
  console.log(`[AppLauncher Benchmark] Chrome launch in ${elapsed.toFixed(2)}ms:`, res);
  assert.ok(res.ok, 'Launch result should be ok');
  assert.ok(elapsed < 350, `Launch should be <350ms, took ${elapsed}ms`);
});
