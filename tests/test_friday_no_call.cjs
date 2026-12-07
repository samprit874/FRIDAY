const fs = require('fs');
const path = require('path');

const indexHtmlPath = path.join(__dirname, '..', 'resources', 'app', 'dist', 'index.html');
const mainCjsPath = path.join(__dirname, '..', 'resources', 'app', 'electron', 'main.cjs');
const preloadCjsPath = path.join(__dirname, '..', 'resources', 'app', 'electron', 'preload.cjs');

const indexHtml = fs.readFileSync(indexHtmlPath, 'utf8');
const mainCjs = fs.readFileSync(mainCjsPath, 'utf8');
const preloadCjs = fs.readFileSync(preloadCjsPath, 'utf8');

const violations = [];

if (indexHtml.includes('friday-bottomleft-call-widget') || indexHtml.includes('fcall-card') || indexHtml.includes('fcall-dock')) {
  violations.push('index.html still contains call widget (#friday-bottomleft-call-widget, #fcall-card, #fcall-dock)');
}

if (mainCjs.includes('callManager') || mainCjs.includes('DesktopCallManager') || mainCjs.includes('initCallManager')) {
  violations.push('main.cjs still contains DesktopCallManager or callManager');
}

if (mainCjs.includes('friday:call-start') || mainCjs.includes('friday:call-accept') || mainCjs.includes('friday:call-end')) {
  violations.push('main.cjs still contains friday:call-* IPC handlers');
}

if (mainCjs.includes('logCallDebug')) {
  violations.push('main.cjs still contains obsolete logCallDebug reference');
}

if (mainCjs.includes("['call home', 'call mom']") || mainCjs.includes("'CALL_HOME'")) {
  violations.push('main.cjs still contains "call home" / "call mom" voice commands');
}

if (preloadCjs.includes('friday:call-') || preloadCjs.includes('call:')) {
  violations.push('preload.cjs still contains calling contextBridge APIs');
}

if (violations.length > 0) {
  console.error('FAIL: Call references found in FRIDAY Desktop:');
  violations.forEach(v => console.error('  - ' + v));
  process.exit(1);
}

console.log('PASS: FRIDAY Desktop is completely free of calling UI, scripts, IPC, and voice commands.');
process.exit(0);
