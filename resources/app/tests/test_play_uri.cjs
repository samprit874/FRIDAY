const { execSync } = require('child_process');
const path = require('path');

async function testPlayUri() {
  const trackId = '6VRghJeP6I0w1KxkdWFfIh'; // Believer - Imagine Dragons
  console.log('Testing: spotify:track:' + trackId + ':play');
  
  execSync(`cmd.exe /c start spotify:track:${trackId}:play`);
  
  // Wait 2.5 seconds
  await new Promise(r => setTimeout(r, 2500));
  
  const psPath = path.join(__dirname, '../dist/media_control.ps1');
  const now = execSync(`powershell -NoProfile -ExecutionPolicy Bypass -File "${psPath}" -Action now_playing -TargetApp Spotify`).toString();
  console.log('Now playing result:\n', now);
}

testPlayUri();
