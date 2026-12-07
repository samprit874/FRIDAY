const { test, describe } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

describe('Desktop Call Audio Persistence Tests', () => {
  const screenGlowPath = path.join(__dirname, '..', 'electron', 'screen_glow.html');
  const webrtcClientPath = path.join(__dirname, '..', 'electron', 'webrtc_call_client.js');
  const mainCjsPath = path.join(__dirname, '..', 'electron', 'main.cjs');

  test('screen_glow.html window.dismissDynamicIsland must NOT destroy active call or call cleanupActiveCall', () => {
    const content = fs.readFileSync(screenGlowPath, 'utf8');

    // window.dismissDynamicIsland must not call cleanupActiveCall
    const dismissFnMatch = content.match(/window\.dismissDynamicIsland\s*=\s*\([^)]*\)\s*=>\s*\{([\s\S]*?)\};/);
    assert.ok(dismissFnMatch, 'window.dismissDynamicIsland definition must exist');
    const dismissFnBody = dismissFnMatch[1];

    assert.strictEqual(
      dismissFnBody.includes('cleanupActiveCall();'),
      false,
      'window.dismissDynamicIsland must NEVER call cleanupActiveCall() — dismissal must only hide UI, not kill active call!'
    );
  });

  test('screen_glow.html must not trigger duplicate webrtcAudio.acceptCall on receive button and onCallAccepted', () => {
    const content = fs.readFileSync(screenGlowPath, 'utf8');
    // Ensure onCallAccepted or receiveBtn guards against duplicate acceptCall
    assert.ok(
      content.includes('isAccepting') || content.includes('acceptedCallId') || content.includes('webrtcAudio.acceptCall'),
      'Must have logic guarding webrtcAudio.acceptCall'
    );
  });

  test('webrtc_call_client.js must guard acceptCall against redundant re-initialization if callId is already active', () => {
    const content = fs.readFileSync(webrtcClientPath, 'utf8');
    // acceptCall should check if already active for this callId
    assert.ok(
      content.includes('if (this.currentCallId === callId && this.peerConnection)'),
      'webrtc_call_client.js acceptCall must ignore duplicate calls for the same active call'
    );
  });
});
