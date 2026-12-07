const { execSync } = require('child_process');
const path = require('path');

const ps = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class SpotifyMsg {
    [DllImport("user32.dll")]
    public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
}
"@
$p = Get-Process -Name Spotify -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero } | Select-Object -First 1
Write-Host "Spotify handle: $($p.MainWindowHandle)"
if ($p -and $p.MainWindowHandle -ne [IntPtr]::Zero) {
    # 0x0319 is WM_APPCOMMAND, 0x000E0000 is APPCOMMAND_MEDIA_PLAY_PAUSE
    [SpotifyMsg]::PostMessage($p.MainWindowHandle, 0x0319, [IntPtr]::Zero, [IntPtr]0x000E0000) | Out-Null
    Write-Host "Sent WM_APPCOMMAND to Spotify"
}
`;

try {
  execSync(`powershell -NoProfile -ExecutionPolicy Bypass -Command "${ps.replace(/\r?\n/g, ' ')}"`, { stdio: 'inherit' });
  
  setTimeout(() => {
    const psPath = path.join(__dirname, '../dist/media_control.ps1');
    const out = execSync(`powershell -NoProfile -ExecutionPolicy Bypass -File "${psPath}" -Action now_playing -TargetApp Spotify`).toString();
    console.log('Now playing after WM_APPCOMMAND:\n', out);
  }, 1000);
} catch (e) {
  console.error(e.message);
}
