const assert = require('assert');
const path = require('path');
const { execSync } = require('child_process');
const appLauncher = require('../services/app_launcher.cjs');

async function runTests() {
  console.log('[TEST] Starting Telegram resolution & launcher tests...');

  // Test 1: Telegram query resolution should resolve to Telegram
  const resolvedTelegram = appLauncher.resolveApplication('telegram');
  console.log('[TEST] Resolved "telegram":', resolvedTelegram ? resolvedTelegram.name : null);
  assert(resolvedTelegram !== null, 'Should resolve "telegram"');
  assert.strictEqual(resolvedTelegram.name, 'Telegram', `Expected 'Telegram' but got '${resolvedTelegram.name}'`);
  assert(resolvedTelegram.aliases.includes('telegram'), 'Aliases must include "telegram"');
  assert(resolvedTelegram.processName.toLowerCase().includes('telegram'), 'ProcessName should be Telegram');

  // Test 2: Telegram desktop alias should resolve to Telegram
  const resolvedTelegramDesktop = appLauncher.resolveApplication('telegram desktop');
  assert(resolvedTelegramDesktop !== null, 'Should resolve "telegram desktop"');
  assert.strictEqual(resolvedTelegramDesktop.name, 'Telegram', `Expected 'Telegram' but got '${resolvedTelegramDesktop.name}'`);

  // Test 3: tg alias should resolve to Telegram
  const resolvedTg = appLauncher.resolveApplication('tg');
  assert(resolvedTg !== null, 'Should resolve "tg"');
  assert.strictEqual(resolvedTg.name, 'Telegram', `Expected 'Telegram' but got '${resolvedTg.name}'`);

  // Test 4: Unigram query should resolve to Unigram, not Telegram
  const resolvedUnigram = appLauncher.resolveApplication('unigram');
  assert(resolvedUnigram !== null, 'Should resolve "unigram"');
  assert.strictEqual(resolvedUnigram.name, 'Unigram', `Expected 'Unigram' but got '${resolvedUnigram.name}'`);

  // Test 5: Launching telegram via launchApplication brings real window to screen
  const launchRes = await appLauncher.launchApplication('telegram');
  console.log('[TEST] Launch application result for "telegram":', launchRes);
  assert.strictEqual(launchRes.ok, true, 'launchApplication for telegram should return ok: true');
  assert.strictEqual(launchRes.app, 'Telegram');

  // Test 6: Verify window is actually visible and restored on screen (not minimized to (-32000, -32000))
  const fastWindowBin = path.join(__dirname, '..', 'bin', 'FastWindow.exe');
  const listRaw = execSync(`"${fastWindowBin}" list`, { encoding: 'utf8' });
  const windows = JSON.parse(listRaw);
  const tgWindows = windows.filter(w => w.process && w.process.toLowerCase() === 'telegram' && w.title !== 'QTrayIconMessageWindow');
  console.log('[TEST] Active Telegram windows from FastWindow:', tgWindows);
  assert(tgWindows.length > 0, 'Telegram window must be active and visible in window list');
  const mainWindow = tgWindows[0];
  assert.strictEqual(mainWindow.minimized, false, 'Telegram main window must not be minimized');
  assert(mainWindow.w >= 200, `Telegram main window width (${mainWindow.w}) must be >= 200`);
  assert(mainWindow.h >= 200, `Telegram main window height (${mainWindow.h}) must be >= 200`);
  assert(mainWindow.x > -10000, `Telegram window x coordinate (${mainWindow.x}) must be on screen`);
  assert(mainWindow.y > -10000, `Telegram window y coordinate (${mainWindow.y}) must be on screen`);

  // Test 7: Non-existent app does NOT fake success or launch explorer documents
  const nonExistentRes = await appLauncher.launchApplication('TotallyNonExistentApp12345');
  console.log('[TEST] Launch result for non-existent app:', nonExistentRes);
  assert.strictEqual(nonExistentRes.ok, false, 'Non-existent app should return ok: false');

  console.log('[TEST] All Telegram launcher assertions passed with on-screen verification!');
}

runTests().catch(err => {
  console.error('[TEST ERROR]', err);
  process.exit(1);
});
