'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const appLauncher = require('../resources/app/services/app_launcher.cjs');
const { TaskSequenceEngine, defaultTaskSequenceEngine } = require('../resources/app/services/task_sequence_engine.cjs');

test('App Launcher: Spotify launch does NOT minimize window', async () => {
  const launcherCode = fs.readFileSync(path.join(__dirname, '../resources/app/services/app_launcher.cjs'), 'utf8');
  assert.doesNotMatch(
    launcherCode,
    /FAST_WINDOW.*['"]minimize['"].*Spotify/i,
    'launchApplication must NOT minimize Spotify after launching'
  );
  assert.doesNotMatch(
    launcherCode,
    /Launched Spotify in background \(minimized\)/i,
    'Result message must NOT claim Spotify is minimized in background'
  );
});

test('App Launcher: Antigravity IDE does NOT have unescaped backslash with explorer.exe', () => {
  const launcherCode = fs.readFileSync(path.join(__dirname, '../resources/app/services/app_launcher.cjs'), 'utf8');
  assert.doesNotMatch(
    launcherCode,
    /spawn\(['"]explorer\.exe['"],\s*\[['"]shell:AppsFolder\\Google\.AntigravityIDE['"]\]\)/,
    'Must not pass unescaped shell:AppsFolder\\Google.AntigravityIDE to explorer.exe'
  );
});

test('App Launcher: Win32 applications are not passed to explorer.exe shell:AppsFolder', () => {
  const launcherCode = fs.readFileSync(path.join(__dirname, '../resources/app/services/app_launcher.cjs'), 'utf8');
  // Fast Path B should only match UWP packages with '!' (not simply any string with a dot '.')
  assert.doesNotMatch(
    launcherCode,
    /appId\.includes\(['"]\.['"]\)/,
    'Fast Path B must not treat any appId with a dot as a shell:AppsFolder UWP app'
  );
});

test('App Launcher: Resolves valid start menu shortcuts for Canva, Discord, and Spotify', () => {
  const resolvedCanva = appLauncher.resolveApplication('Canva');
  assert.ok(resolvedCanva, 'Canva must be resolved');

  const resolvedDiscord = appLauncher.resolveApplication('Discord');
  assert.ok(resolvedDiscord, 'Discord must be resolved');

  const resolvedSpotify = appLauncher.resolveApplication('Spotify');
  assert.ok(resolvedSpotify, 'Spotify must be resolved');
});

test('TaskSequenceEngine: Debounces rapid duplicate execution within cooldown window', async () => {
  let executedCount = 0;
  const engine = new TaskSequenceEngine({
    executor: async (step) => {
      executedCount++;
      return { success: true, step };
    }
  });

  const tasks = ['open notepad', 'open calculator'];
  const res1 = await engine.executeSequence(tasks);
  assert.equal(res1.completedSteps, 2);
  assert.equal(executedCount, 2);

  // Immediate second call with identical tasks within cooldown window should be debounced
  const res2 = await engine.executeSequence(tasks);
  assert.equal(res2.debounced, true);
  assert.equal(executedCount, 2, 'Second identical sequence within cooldown must not re-run steps');
});

