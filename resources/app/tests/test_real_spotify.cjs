const { execFileSync, execSync } = require('child_process');
const path = require('path');

const fastWindow = path.join(__dirname, '../bin/FastWindow.exe');
const psPath = path.join(__dirname, '../dist/media_control.ps1');

async function testFocusAndKeys() {
  console.log('1. Focus Spotify with FastWindow...');
  const foc = execFileSync(fastWindow, ['focus', 'Spotify'], { encoding: 'utf8' });
  console.log('Focus output:', foc.trim());
  
  await new Promise(r => setTimeout(r, 400));

  console.log('2. Send keys via PowerShell...');
  const ps = `
    $w = New-Object -ComObject WScript.Shell
    # Select all and type in search: Ctrl+L
    $w.SendKeys('^l')
    Start-Sleep -Milliseconds 400
    $w.SendKeys('believer{ENTER}')
    Start-Sleep -Milliseconds 1500
    $w.SendKeys('{ENTER}')
  `;
  execSync(`powershell -NoProfile -NonInteractive -Command "${ps.replace(/\r?\n/g, '; ')}"`);

  await new Promise(r => setTimeout(r, 2000));
  const res = execSync(`powershell -NoProfile -ExecutionPolicy Bypass -File "${psPath}" -Action now_playing -TargetApp Spotify`).toString();
  console.log('3. Now playing:\n', res);
}

testFocusAndKeys();
