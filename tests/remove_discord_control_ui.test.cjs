'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const APP_ROOT = path.resolve(__dirname, '..', 'resources', 'app');
const indexHtml = () => fs.readFileSync(path.join(APP_ROOT, 'dist', 'index.html'), 'utf8');
const minimalCss = () => fs.readFileSync(path.join(APP_ROOT, 'dist', 'assets', 'friday-minimal.css'), 'utf8');
const serverCjs = () => fs.readFileSync(path.join(APP_ROOT, 'dist', 'server.cjs'), 'utf8');
const preloadCjs = () => fs.readFileSync(path.join(APP_ROOT, 'electron', 'preload.cjs'), 'utf8');
const mainCjs = () => fs.readFileSync(path.join(APP_ROOT, 'electron', 'main.cjs'), 'utf8');

describe('Discord Control UI and Backend Functions Removal', () => {
  test('dist/index.html has no Discord Control UI, button, modal, CSS, or functions', () => {
    const html = indexHtml();
    const forbidden = [
      'FRIDAY Discord Control',
      'friday-discord-modal',
      'friday-header-discord-btn',
      'friday-discord-styles',
      'friday-dc-card',
      'openDiscordModal',
      'closeDiscordModal',
      'toggleDiscordModal',
      'initDiscordHUD',
      'fetchDiscordStatus',
      'fetchDiscordChannels',
      'fetchDiscordActivity',
      'updateDiscordStatusUI',
      'attachHeaderDiscordTrigger',
      '__fridayOpenDiscordModal',
      '__updateFridayDiscordStatus',
      '__appendFridayDiscordActivity',
      '/api/discord/',
      "messageType === 'discord_status'",
      "messageType === 'discord_activity'",
      'Ctrl+Shift+D'
    ];
    for (const token of forbidden) {
      assert.equal(html.includes(token), false, `index.html should not contain "${token}"`);
    }
    // Dynamic Island desktop notification handler must still work
    assert.equal(html.includes("messageType === 'discord_notify'"), true, 'index.html should retain discord_notify Dynamic Island bridge');
    assert.equal(html.includes('window.friday?.showDynamicIsland'), true, 'index.html should retain window.friday?.showDynamicIsland');
  });

  test('dist/assets/friday-minimal.css has no Discord header button or modal styles', () => {
    const css = minimalCss();
    const forbidden = [
      '.friday-header-discord-btn',
      '#friday-header-discord-btn',
      '.friday-dc-card',
      '.friday-dc-btn',
      '.friday-dc-tab',
      'Discord Trigger Button',
      'Discord Modal Buttons'
    ];
    for (const token of forbidden) {
      assert.equal(css.includes(token), false, `friday-minimal.css should not contain "${token}"`);
    }
  });

  test('dist/server.cjs has no /api/discord/* UI routes or status/activity broadcasters', () => {
    const srv = serverCjs();
    const forbidden = [
      '/api/discord/status',
      '/api/discord/restart',
      '/api/discord/start',
      '/api/discord/stop',
      '/api/discord/render-url',
      '/api/discord/sleep',
      '/api/discord/wake',
      '/api/discord/channels',
      '/api/discord/send',
      '/api/discord/sync-memories',
      '/api/discord/activity',
      '/api/discord/config',
      'broadcastDiscordStatus',
      'broadcastDiscordActivity',
      'type: "discord_status"',
      'type: "discord_activity"'
    ];
    for (const token of forbidden) {
      assert.equal(srv.includes(token), false, `server.cjs should not contain "${token}"`);
    }
    // Non-UI server routes and notification bridge must remain intact
    assert.equal(srv.includes('/api/app/restart'), true, 'server.cjs should keep /api/app/restart');
    assert.equal(srv.includes('/api/screen/notify'), true, 'server.cjs should keep /api/screen/notify');
    assert.equal(srv.includes('/api/screen/glow'), true, 'server.cjs should keep /api/screen/glow');
  });

  test('electron/preload.cjs and electron/main.cjs have no openDiscordModal IPC hooks', () => {
    const preload = preloadCjs();
    const main = mainCjs();
    assert.equal(preload.includes('openDiscordModal'), false, 'preload.cjs should not expose openDiscordModal');
    assert.equal(preload.includes('friday:open-discord-modal'), false, 'preload.cjs should not reference friday:open-discord-modal');
    assert.equal(main.includes('friday:open-discord-modal'), false, 'main.cjs should not listen to friday:open-discord-modal');
  });
});
