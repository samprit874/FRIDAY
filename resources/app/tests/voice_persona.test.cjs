'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const SERVER_FILE = path.join(__dirname, '..', 'dist', 'server.cjs');
const BUNDLE_FILE = path.join(__dirname, '..', 'dist', 'assets', 'index-BQZJz5n6.js');
const ROOT_SETTINGS = path.join(__dirname, '..', '..', '..', 'settings.json');
const APP_SETTINGS = path.join(__dirname, '..', 'settings.json');
const APPDATA_SETTINGS = path.join(process.env.APPDATA || '', 'FRIDAY', 'settings.json');

test('Backend voice default is Aoede and not Zephyr', () => {
  const serverContent = fs.readFileSync(SERVER_FILE, 'utf-8');
  assert.match(
    serverContent,
    /voiceName\s*=\s*currentSettings\.voiceName\s*\|\|\s*"Aoede"/,
    'server.cjs must default voiceName to Aoede'
  );
  assert.doesNotMatch(
    serverContent,
    /voiceName\s*=\s*currentSettings\.voiceName\s*\|\|\s*"Zephyr"/,
    'server.cjs must not default voiceName to Zephyr'
  );
});

test('Frontend UI voice options only contain Aoede and default to Aoede', () => {
  const bundleContent = fs.readFileSync(BUNDLE_FILE, 'utf-8');
  assert.match(
    bundleContent,
    /voiceName\|\|"Aoede"/,
    'index-BQZJz5n6.js must default voiceName to Aoede'
  );
  assert.doesNotMatch(
    bundleContent,
    /voiceName\|\|"Zephyr"/,
    'index-BQZJz5n6.js must not default voiceName to Zephyr'
  );

  // Check that other voices are deleted from the select dropdown
  const otherVoices = ['Zephyr', 'Achernar', 'Puck', 'Fenrir', 'Kore', 'Charon'];
  for (const voice of otherVoices) {
    assert.doesNotMatch(
      bundleContent,
      new RegExp(`value:"${voice}"`),
      `Frontend bundle must not contain option for ${voice}`
    );
  }

  // Ensure Aoede is present
  assert.match(
    bundleContent,
    /value:"Aoede"/,
    'Frontend bundle must contain option for Aoede'
  );
});

test('Settings files have voiceName set to Aoede', () => {
  if (fs.existsSync(ROOT_SETTINGS)) {
    const rootConfig = JSON.parse(fs.readFileSync(ROOT_SETTINGS, 'utf-8'));
    assert.strictEqual(rootConfig.voiceName, 'Aoede', 'Root settings.json must have voiceName Aoede');
  }

  if (fs.existsSync(APP_SETTINGS)) {
    const appConfig = JSON.parse(fs.readFileSync(APP_SETTINGS, 'utf-8'));
    assert.strictEqual(appConfig.voiceName, 'Aoede', 'resources/app/settings.json must have voiceName Aoede');
  }

  if (fs.existsSync(APPDATA_SETTINGS)) {
    const appDataConfig = JSON.parse(fs.readFileSync(APPDATA_SETTINGS, 'utf-8'));
    assert.strictEqual(appDataConfig.voiceName, 'Aoede', '%APPDATA%/FRIDAY/settings.json must have voiceName Aoede');
  }
});
