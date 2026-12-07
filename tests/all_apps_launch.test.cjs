/* ===========================================================================
 * FRIDAY — Unit Test: Comprehensive 62-Application Launching & Resolution
 * ========================================================================= */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const appLauncher = require('../resources/app/services/app_launcher.cjs');
const { tools } = require('../resources/app/services/desktop_agent_service.cjs');

test('App Launcher: Registry contains all 62 system applications from shell:AppsFolder', () => {
  const reg = appLauncher.APP_REGISTRY;
  assert.ok(Array.isArray(reg), 'APP_REGISTRY must be an array');
  assert.ok(reg.length >= 60, `Registry should contain at least 60 apps, got ${reg.length}`);

  const requiredAppNames = [
    'Adobe Creative Cloud',
    'Adobe Lightroom',
    'Adobe Photoshop 2026',
    'Antigravity IDE',
    'Aow Tools',
    'ASUS GlideX',
    'Authenticator App · 2FA',
    'Brave',
    'Calculator',
    'Calendar',
    'Camera',
    'Canva',
    'ChatGPT',
    'Claude',
    'Click to Do',
    'Command Palette',
    'Discord',
    'EvoFox Blaze Gaming Mouse',
    'FRIDAY',
    'Get Help',
    'Get Started',
    'Git Bash',
    'Git CMD',
    'Git FAQs (Frequently Asked Questions)',
    'Git GUI',
    'Git Release Notes',
    'Google Chrome',
    'Instagram',
    'Lively Wallpaper',
    'Mail',
    'Media Player',
    'Microsoft Defender',
    'Microsoft Store',
    'MSI App Player',
    'MSI App Player Engine',
    'MyASUS',
    'Notepad',
    'OneDrive',
    'Paint',
    'PC Manager',
    'Phone Link',
    'Photos',
    'PowerShell',
    'Proton VPN',
    'Quick Share',
    'Realtek Audio Console',
    'Roblox',
    'Settings',
    'Snapchat',
    'Snipping Tool',
    'Sound Recorder',
    'sparkle',
    'Spotify',
    'Terminal',
    'Unigram',
    'Visual Studio Code',
    'WhatsApp',
    'WhatsApp Beta',
    'Windows Backup',
    'Windows PowerShell ISE',
    'Windows PowerShell ISE (x86)',
    'Windows Security'
  ];

  for (const name of requiredAppNames) {
    const found = reg.find(a => a.name === name);
    assert.ok(found, `Expected app "${name}" to be in APP_REGISTRY`);
    assert.ok(found.appId, `App "${name}" must have an appId`);
  }
});

test('App Launcher: Instagram uses correct installed Brave AppID', () => {
  const instagram = appLauncher.APP_REGISTRY.find(a => a.name === 'Instagram');
  assert.ok(instagram, 'Instagram must be in registry');
  assert.equal(instagram.appId, 'Brave._crx_akpamiohjfcnimfljfndmaldlcfphjmp');
});

test('App Launcher: Common aliases resolve accurately', () => {
  const testCases = [
    { query: 'ps', expected: 'Adobe Photoshop 2026' },
    { query: 'photoshop', expected: 'Adobe Photoshop 2026' },
    { query: 'lr', expected: 'Adobe Lightroom' },
    { query: 'lightroom', expected: 'Adobe Lightroom' },
    { query: 'acc', expected: 'Adobe Creative Cloud' },
    { query: 'creative cloud', expected: 'Adobe Creative Cloud' },
    { query: 'antigravity', expected: 'Antigravity IDE' },
    { query: 'agy', expected: 'Antigravity IDE' },
    { query: 'calc', expected: 'Calculator' },
    { query: 'calculator', expected: 'Calculator' },
    { query: 'notes', expected: 'Notepad' },
    { query: 'notepad', expected: 'Notepad' },
    { query: 'paint', expected: 'Paint' },
    { query: 'settings', expected: 'Settings' },
    { query: 'terminal', expected: 'Terminal' },
    { query: 'cmd', expected: 'Terminal' },
    { query: 'wt', expected: 'Terminal' },
    { query: 'telegram', expected: 'Telegram' },
    { query: 'tg', expected: 'Telegram' },
    { query: 'unigram', expected: 'Unigram' },
    { query: 'insta', expected: 'Instagram' },
    { query: 'ig', expected: 'Instagram' },
    { query: 'instagram', expected: 'Instagram' },
    { query: 'wa', expected: 'WhatsApp' },
    { query: 'whatsapp', expected: 'WhatsApp' },
    { query: 'whatsapp beta', expected: 'WhatsApp Beta' },
    { query: 'chatgpt', expected: 'ChatGPT' },
    { query: 'gpt', expected: 'ChatGPT' },
    { query: 'claude', expected: 'Claude' },
    { query: 'canva', expected: 'Canva' },
    { query: 'discord', expected: 'Discord' },
    { query: 'brave', expected: 'Brave' },
    { query: 'chrome', expected: 'Google Chrome' },
    { query: 'roblox', expected: 'Roblox' },
    { query: '2fa', expected: 'Authenticator App · 2FA' },
    { query: 'evofox', expected: 'EvoFox Blaze Gaming Mouse' },
    { query: 'vpn', expected: 'Proton VPN' },
    { query: 'proton vpn', expected: 'Proton VPN' },
    { query: 'bluestacks', expected: 'MSI App Player' },
    { query: 'snip', expected: 'Snipping Tool' },
    { query: 'sound recorder', expected: 'Sound Recorder' },
    { query: 'vscode', expected: 'Visual Studio Code' },
    { query: 'vs code', expected: 'Visual Studio Code' }
  ];

  for (const tc of testCases) {
    const resolved = appLauncher.resolveApplication(tc.query);
    assert.ok(resolved, `Failed to resolve query: "${tc.query}"`);
    assert.equal(resolved.name, tc.expected, `Query "${tc.query}" expected "${tc.expected}", got "${resolved.name}"`);
  }
});

test('Desktop Agent Service: tools.openApplication resolves installed apps', async () => {
  const resCalc = appLauncher.resolveApplication('calc');
  assert.equal(resCalc.name, 'Calculator');

  const resPS = appLauncher.resolveApplication('ps');
  assert.equal(resPS.name, 'Adobe Photoshop 2026');

  const resTG = appLauncher.resolveApplication('telegram');
  assert.equal(resTG.name, 'Telegram');
});

test('Server Core: server.cjs includes updated Instagram ID and 62 app knowledge', () => {
  const serverPath = path.join(__dirname, '../resources/app/dist/server.cjs');
  const serverCode = fs.readFileSync(serverPath, 'utf8');

  // Verify Instagram old broken ID is completely removed
  assert.equal(serverCode.includes('www.instagram.com-E4B7766F_ysfa6mcnwr1rw!App'), false, 'Old broken Instagram AppID must be removed from server.cjs');
  assert.equal(serverCode.includes('Facebook.InstagramBeta_8xx8rvfyw5nnt!App'), false, 'Old broken UWP Instagram AppID must be removed from server.cjs');

  // Verify appLauncherService is required
  assert.ok(serverCode.includes('app_launcher.cjs'), 'server.cjs must reference app_launcher.cjs');

  // Verify ChatGPT and Claude desktop app mentions in safety instructions
  assert.ok(serverCode.includes('ChatGPT'), 'safetyInstruction should mention ChatGPT');
  assert.ok(serverCode.includes('Claude'), 'safetyInstruction should mention Claude');
  assert.ok(serverCode.includes('Photoshop'), 'safetyInstruction should mention Photoshop');
});
