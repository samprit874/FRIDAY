const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const APP_ROOT = path.resolve(__dirname, '..');

test('Backend server.cjs does not broadcast user spoken text to UI clientWs', () => {
  const serverPath = path.join(APP_ROOT, 'dist', 'server.cjs');
  const serverContent = fs.readFileSync(serverPath, 'utf8');

  // Must not send userTextOutput to clientWs transcription
  assert.doesNotMatch(
    serverContent,
    /clientWs\.send\(JSON\.stringify\(\{\s*type:\s*["']transcription["'],\s*role:\s*["']user["'],\s*text:\s*userTextOutput\s*\}\)\)/,
    'server.cjs must not send userTextOutput in transcription messages to clientWs'
  );

  // Must retain dialogueHistory recording for Gemini context
  assert.match(
    serverContent,
    /dialogueHistory\.push\(\{\s*role:\s*["']user["'],\s*text:\s*userTextOutput/,
    'server.cjs must still push userTextOutput to dialogueHistory for AI context'
  );
});

test('Frontend bundle index-BQZJz5n6.js does not display user spoken messages in subtitles', () => {
  const bundlePath = path.join(APP_ROOT, 'dist', 'assets', 'index-BQZJz5n6.js');
  const bundleContent = fs.readFileSync(bundlePath, 'utf8');

  // Must not set user text into subtitle state (at(_)) on user transcription
  assert.doesNotMatch(
    bundleContent,
    /q==="user"\?\(at\(_\),Rt\(""\),xt\("thinking"\)\)/,
    'index-BQZJz5n6.js must not store user transcription text in subtitle state'
  );
});
