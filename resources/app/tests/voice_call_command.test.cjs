const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const APP_ROOT = path.resolve(__dirname, '..');

test('Voice Command: main.cjs includes Call Home grammar choices and dispatches CALL_HOME', () => {
  const mainPath = path.join(APP_ROOT, 'electron', 'main.cjs');
  const content = fs.readFileSync(mainPath, 'utf8');

  // Must include grammar choices for calling
  assert.match(content, /\$choices\.Add\(['"]call home['"]\)/i, 'main.cjs must register "call home" choice in speech recognition');
  assert.match(content, /\$choices\.Add\(['"]call my phone['"]\)/i, 'main.cjs must register "call my phone" choice');
  
  // Must distinguish CALL_HOME from standard WAKE
  assert.match(content, /CALL_HOME/, 'Speech recognition handler must emit CALL_HOME for call commands');
  
  // Must trigger callManager.startCall when CALL_HOME is received
  assert.match(content, /callManager\.startCall\(['"]android['"]\)/, 'main.cjs must start outgoing call to android upon CALL_HOME');
});

test('Voice Command: server.cjs registers callHome tool and dispatches start_call message', () => {
  const serverPath = path.join(APP_ROOT, 'dist', 'server.cjs');
  const content = fs.readFileSync(serverPath, 'utf8');

  // Must declare callHome in tools functionDeclarations
  assert.match(content, /name:\s*['"]callHome['"]/, 'server.cjs must declare callHome function');
  
  // Must have tool call dispatch for callHome
  assert.match(content, /fc\.name === ['"]callHome['"]/, 'server.cjs must handle callHome tool call');
  
  // Must dispatch start_call to clientWs
  assert.match(content, /type:\s*['"]start_call['"]/, 'server.cjs must emit start_call message over WebSocket');
});

test('Voice Command: index.html handles start_call WebSocket message', () => {
  const htmlPath = path.join(APP_ROOT, 'dist', 'index.html');
  const content = fs.readFileSync(htmlPath, 'utf8');

  assert.match(content, /messageType === ['"]start_call['"]/, 'index.html must handle start_call message type');
});
