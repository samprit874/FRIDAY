const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { startServer } = require('../signaling-server/src/server.js');

const TEST_PORT = 3459;
const DESKTOP_TOKEN = 'test_desktop_token_999';
const ANDROID_TOKEN = 'test_android_token_888';

process.env.FRIDAY_CALL_TOKEN_DESKTOP = DESKTOP_TOKEN;
process.env.FRIDAY_CALL_TOKEN_ANDROID = ANDROID_TOKEN;

let serverInstance;
let CallManager;

before(async () => {
  serverInstance = await startServer(TEST_PORT);
  CallManager = require('../resources/app/services/call_manager.cjs');
});

after(async () => {
  if (serverInstance && serverInstance.closeAll) {
    await new Promise((resolve) => serverInstance.closeAll(resolve));
  }
});

describe('Desktop Call Manager Tests', () => {
  test('Initial state is OFFLINE and connects to signaling server as ONLINE', async () => {
    const cm = new CallManager({
      serverUrl: `ws://127.0.0.1:${TEST_PORT}/ws`,
      token: DESKTOP_TOKEN,
      autoReconnect: false
    });

    assert.strictEqual(cm.getState(), 'OFFLINE');

    await cm.connect();
    assert.strictEqual(cm.getState(), 'ONLINE');

    cm.disconnect();
    assert.strictEqual(cm.getState(), 'OFFLINE');
  });

  test('Receives incoming call and emits incoming-call event', async () => {
    const WebSocket = require('../resources/app/node_modules/ws');
    const cm = new CallManager({
      serverUrl: `ws://127.0.0.1:${TEST_PORT}/ws`,
      token: DESKTOP_TOKEN,
      autoReconnect: false
    });
    await cm.connect();

    // Mock Android client
    const androidWs = new WebSocket(`ws://127.0.0.1:${TEST_PORT}/ws`);
    await new Promise((r) => androidWs.once('open', r));
    androidWs.send(JSON.stringify({ type: 'auth', deviceId: 'android', token: ANDROID_TOKEN }));

    await new Promise((r) => setTimeout(r, 50));

    let incomingFired = false;
    cm.on('incoming-call', (callData) => {
      incomingFired = true;
      assert.strictEqual(callData.callId, 'test-mom-101');
      assert.strictEqual(callData.from, 'android');
    });

    androidWs.send(JSON.stringify({ type: 'call_request', callId: 'test-mom-101' }));
    await new Promise((r) => setTimeout(r, 100));

    assert.strictEqual(incomingFired, true);
    assert.strictEqual(cm.getState(), 'INCOMING');

    // Desktop accepts
    let acceptedFired = false;
    androidWs.on('message', (data) => {
      const msg = JSON.parse(data.toString());
      if (msg.type === 'call_accepted') {
        acceptedFired = true;
      }
    });

    cm.acceptCall('test-mom-101');
    await new Promise((r) => setTimeout(r, 100));

    assert.strictEqual(acceptedFired, true);
    assert.strictEqual(cm.getState(), 'CONNECTING');

    cm.disconnect();
    androidWs.close();
  });
});
