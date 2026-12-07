const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const APP_ROOT = path.resolve(__dirname, '..');

test('FRIDAY Call: Friday Direct Talk UI is completely removed from dist/index.html', () => {
  const htmlPath = path.join(APP_ROOT, 'dist', 'index.html');
  const content = fs.readFileSync(htmlPath, 'utf8');

  assert.doesNotMatch(content, /id=['"]fcall-friday-direct-row['"]/, 'index.html must not contain #fcall-friday-direct-row');
  assert.doesNotMatch(content, /id=['"]fcall-toggle-friday-talk['"]/, 'index.html must not contain #fcall-toggle-friday-talk');
  assert.doesNotMatch(content, /FRIDAY Direct Talk/i, 'index.html must not contain FRIDAY Direct Talk label');
  assert.doesNotMatch(content, /fcall-direct-badge/, 'index.html must not contain #fcall-direct-badge');
  assert.doesNotMatch(content, /__fridayDirectTalkEnabled/, 'index.html must not contain __fridayDirectTalkEnabled state');
});

test('FRIDAY Call: webrtc_call_client.js is restored to clean P2P audio without direct talk mixer or audio tapping', () => {
  const clientPath = path.join(APP_ROOT, 'electron', 'webrtc_call_client.js');
  const content = fs.readFileSync(clientPath, 'utf8');

  assert.doesNotMatch(content, /setDirectTalk/i, 'webrtc_call_client.js must not contain setDirectTalk');
  assert.doesNotMatch(content, /directTalkActive/i, 'webrtc_call_client.js must not contain directTalkActive');
  assert.doesNotMatch(content, /injectAiAudioChunk/i, 'webrtc_call_client.js must not contain injectAiAudioChunk');
  assert.doesNotMatch(content, /remoteAudioTapCtx/i, 'webrtc_call_client.js must not contain remoteAudioTapCtx');
  assert.doesNotMatch(content, /sendRemoteCallAudio/i, 'webrtc_call_client.js must not contain sendRemoteCallAudio');
});

test('FRIDAY Call: preload and overlay_preload have no direct talk or AI audio relay methods', () => {
  const preloadPath = path.join(APP_ROOT, 'electron', 'preload.cjs');
  const preloadContent = fs.readFileSync(preloadPath, 'utf8');

  assert.doesNotMatch(preloadContent, /setDirectTalk/, 'preload.cjs must not expose setDirectTalk');
  assert.doesNotMatch(preloadContent, /relayAiAudio/, 'preload.cjs must not expose relayAiAudio');
  assert.doesNotMatch(preloadContent, /onRemoteCallAudio/, 'preload.cjs must not expose onRemoteCallAudio');
  assert.doesNotMatch(preloadContent, /onDirectTalkChanged/, 'preload.cjs must not expose onDirectTalkChanged');

  const overlayPreloadPath = path.join(APP_ROOT, 'electron', 'overlay_preload.cjs');
  const overlayContent = fs.readFileSync(overlayPreloadPath, 'utf8');

  assert.doesNotMatch(overlayContent, /onDirectTalkChanged/, 'overlay_preload.cjs must not expose onDirectTalkChanged');
  assert.doesNotMatch(overlayContent, /onRelayAiAudio/, 'overlay_preload.cjs must not expose onRelayAiAudio');
  assert.doesNotMatch(overlayContent, /sendRemoteCallAudio/, 'overlay_preload.cjs must not expose sendRemoteCallAudio');
});

test('FRIDAY Call: main.cjs has no direct talk or relay IPC handlers', () => {
  const mainPath = path.join(APP_ROOT, 'electron', 'main.cjs');
  const content = fs.readFileSync(mainPath, 'utf8');

  assert.doesNotMatch(content, /friday:call-set-direct-talk/, 'main.cjs must not handle friday:call-set-direct-talk');
  assert.doesNotMatch(content, /friday:call-relay-ai-audio/, 'main.cjs must not handle friday:call-relay-ai-audio');
  assert.doesNotMatch(content, /friday:call-remote-audio-chunk/, 'main.cjs must not handle friday:call-remote-audio-chunk');
  assert.doesNotMatch(content, /directTalkActive/, 'main.cjs must not reference directTalkActive');
});

test('FRIDAY Call: screen_glow.html has no direct talk or AI audio relay listeners', () => {
  const screenGlowPath = path.join(APP_ROOT, 'electron', 'screen_glow.html');
  const content = fs.readFileSync(screenGlowPath, 'utf8');

  assert.doesNotMatch(content, /onDirectTalkChanged/, 'screen_glow.html must not listen to onDirectTalkChanged');
  assert.doesNotMatch(content, /onRelayAiAudio/, 'screen_glow.html must not listen to onRelayAiAudio');
});
