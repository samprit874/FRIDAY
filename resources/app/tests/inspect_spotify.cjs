const { execSync } = require('child_process');

const ps = `
$w = New-Object -ComObject WScript.Shell
$success = $w.AppActivate('Spotify')
Write-Host "AppActivate Spotify result: $success"
`;

try {
  const out = execSync(`powershell -NoProfile -NonInteractive -Command "${ps.replace(/\r?\n/g, ' ')}"`);
  console.log(out.toString());
} catch (e) {
  console.error(e.message);
}
