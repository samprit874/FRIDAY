const { execFileSync, execSync } = require('child_process');
const path = require('path');

const fastWindow = path.join(__dirname, '../bin/FastWindow.exe');
const psPath = path.join(__dirname, '../dist/media_control.ps1');

function getPlaybackState() {
  try {
    const raw = execSync(`powershell -NoProfile -ExecutionPolicy Bypass -File "${psPath}" -Action now_playing -TargetApp Spotify`, { timeout: 3000 }).toString();
    return JSON.parse(raw);
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

async function testKeys(keysDesc, sendKeysStr) {
  console.log(`\n--- Testing key sequence: ${keysDesc} ---`);
  // Ensure Spotify is restored and focused
  execFileSync(fastWindow, ['restore', 'Spotify']);
  await new Promise(r => setTimeout(r, 200));
  execFileSync(fastWindow, ['focus', 'Spotify']);
  await new Promise(r => setTimeout(r, 400));

  const ps = `
    $w = New-Object -ComObject WScript.Shell
    ${sendKeysStr}
  `;
  execSync(`powershell -NoProfile -NonInteractive -Command "${ps}"`);

  // Wait 1.5s
  await new Promise(r => setTimeout(r, 1500));
  const state = getPlaybackState();
  console.log(`Result: playback_state=${state.playback_state}, title=${state.title}, artist=${state.artist}`);
  return state.playback_state === 'Playing' && (state.title || '').toLowerCase().includes('believer');
}

async function run() {
  const initial = getPlaybackState();
  console.log('Initial state:', initial.playback_state, initial.title);

  // First ensure Spotify is paused
  if (initial.playback_state === 'Playing') {
    execSync(`powershell -NoProfile -ExecutionPolicy Bypass -File "${psPath}" -Action pause -TargetApp Spotify`);
    await new Promise(r => setTimeout(r, 500));
  }

  // Sequence A: Ctrl+L, "believer imagine dragons", ENTER, wait 1000ms, then ENTER
  let passed = await testKeys('Ctrl+L -> search -> ENTER -> ENTER', `
    $w.SendKeys('^l')
    Start-Sleep -Milliseconds 400
    $w.SendKeys('believer imagine dragons{ENTER}')
    Start-Sleep -Milliseconds 1200
    $w.SendKeys('{ENTER}')
  `);
  if (passed) { console.log('SUCCESS with Sequence A!'); return; }

  // Sequence B: Ctrl+L, "believer imagine dragons", ENTER, wait 1000ms, then DownArrow, ENTER
  passed = await testKeys('Ctrl+L -> search -> ENTER -> DOWN -> ENTER', `
    $w.SendKeys('^l')
    Start-Sleep -Milliseconds 400
    $w.SendKeys('believer imagine dragons{ENTER}')
    Start-Sleep -Milliseconds 1200
    $w.SendKeys('{DOWN}{ENTER}')
  `);
  if (passed) { console.log('SUCCESS with Sequence B!'); return; }

  // Sequence C: Ctrl+L, "believer imagine dragons", ENTER, wait 1000ms, then TAB, ENTER
  passed = await testKeys('Ctrl+L -> search -> ENTER -> TAB -> ENTER', `
    $w.SendKeys('^l')
    Start-Sleep -Milliseconds 400
    $w.SendKeys('believer imagine dragons{ENTER}')
    Start-Sleep -Milliseconds 1200
    $w.SendKeys('{TAB}{ENTER}')
  `);
  if (passed) { console.log('SUCCESS with Sequence C!'); return; }

  // Sequence D: Ctrl+K, "believer imagine dragons", ENTER, wait 1000ms, then Shift+Enter
  passed = await testKeys('Ctrl+K -> search -> Shift+Enter', `
    $w.SendKeys('^k')
    Start-Sleep -Milliseconds 400
    $w.SendKeys('believer imagine dragons{ENTER}')
    Start-Sleep -Milliseconds 1200
    $w.SendKeys('+{ENTER}')
  `);
  if (passed) { console.log('SUCCESS with Sequence D!'); return; }
}

run();
