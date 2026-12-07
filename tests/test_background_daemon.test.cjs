'use strict';

const assert = require('assert');
const http = require('http');
const fs = require('fs');
const path = require('path');

console.log('[TEST] Starting Background Daemon Unit & Integration Tests...');

// 1. Verify module exists and exports FridayBackgroundBridgeDaemon class
const daemonModulePath = path.join(__dirname, '..', 'services', 'friday_background_daemon.cjs');
assert.ok(fs.existsSync(daemonModulePath), `Daemon module file must exist at ${daemonModulePath}`);

const { FridayBackgroundBridgeDaemon } = require(daemonModulePath);
assert.strictEqual(typeof FridayBackgroundBridgeDaemon, 'function', 'FridayBackgroundBridgeDaemon must be a constructor');

async function runTests() {
  let mockServer;
  let receivedHeartbeat = false;
  let sentCommands = [];

  // Spin up a mock bot HTTP coordinator server
  mockServer = http.createServer((req, res) => {
    if (req.url === '/desktop/pending-commands') {
      receivedHeartbeat = true;
      const cmds = [...sentCommands];
      sentCommands = [];
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        ok: true,
        desktopOnline: true,
        commands: cmds,
        outbox: []
      }));
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
  const port = mockServer.address().port;
  const mockUrl = `http://127.0.0.1:${port}`;

  try {
    let toastReceived = null;
    let ringtoneStarted = false;
    let ringtoneStopped = false;

    const daemon = new FridayBackgroundBridgeDaemon({
      cloudUrls: [mockUrl],
      pollIntervalMs: 200,
      ringtoneDurationMs: 1000,
      audioPlayer: {
        play: () => { ringtoneStarted = true; },
        stop: () => { ringtoneStopped = true; }
      },
      notifier: {
        showToast: (title, body) => { toastReceived = { title, body }; }
      }
    });

    assert.strictEqual(daemon.isRunning, false, 'Daemon should start in stopped state');

    // Test 1: Start polling and verify heartbeat is sent
    daemon.start();
    assert.strictEqual(daemon.isRunning, true, 'Daemon should be running after start()');

    await new Promise((r) => setTimeout(r, 450));
    assert.strictEqual(receivedHeartbeat, true, 'Daemon must poll /desktop/pending-commands to keep desktop status online');

    // Test 2: Queue a call command and verify toast + ringtone triggers
    sentCommands.push({
      id: 'call-test-1',
      action: 'call',
      caller: 'Alex',
      message: 'Alex calling...',
      channel: '#general',
      channelId: '123456789'
    });

    let callEmitted = false;
    daemon.on('call', (data) => {
      callEmitted = true;
      assert.strictEqual(data.caller, 'Alex');
    });

    await new Promise((r) => setTimeout(r, 450));

    assert.strictEqual(callEmitted, true, 'Daemon must emit call event on incoming call command');
    assert.ok(toastReceived, 'Toast notification must be triggered on call');
    assert.ok(toastReceived.title.includes('Alex') || toastReceived.body.includes('Alex'), 'Toast must mention the caller');
    assert.strictEqual(ringtoneStarted, true, 'Ringtone audio must start playing on incoming call');

    // Stop call
    daemon.stopRingtone();
    assert.strictEqual(ringtoneStopped, true, 'stopRingtone() must stop audio playback');

    // Test 3: System notify command
    let notifyToast = null;
    daemon.notifier = {
      showToast: (title, body) => { notifyToast = { title, body }; }
    };
    sentCommands.push({
      id: 'notify-test-1',
      action: 'notify',
      message: 'Time for medicine!',
      requestedBy: 'Sam'
    });

    await new Promise((r) => setTimeout(r, 450));
    assert.ok(notifyToast, 'Daemon must display toast for !desktop notify');
    assert.strictEqual(notifyToast.body, 'Time for medicine!');

    // Test 4: Verify silent VBScript startup wrapper exists and references windowStyle 0
    const vbsPath = path.join(__dirname, '..', 'services', 'start_daemon_silent.vbs');
    assert.ok(fs.existsSync(vbsPath), `start_daemon_silent.vbs must exist at ${vbsPath}`);
    const vbsContent = fs.readFileSync(vbsPath, 'utf8');
    assert.ok(vbsContent.includes(', 0') || vbsContent.includes(',0'), 'VBScript must execute with window style 0 (SW_HIDE) for zero-flash startup');

    // Test 5: Verify startup registrar exists
    const regPath = path.join(__dirname, '..', 'services', 'register_startup.cjs');
    assert.ok(fs.existsSync(regPath), `register_startup.cjs must exist at ${regPath}`);

    daemon.stop();
    assert.strictEqual(daemon.isRunning, false, 'Daemon should be stopped after stop()');

    console.log('[TEST] ✅ ALL BACKGROUND DAEMON TESTS PASSED!');
  } finally {
    mockServer.close();
  }
}

runTests().catch((err) => {
  console.error('[TEST] ❌ Test Failed:', err);
  process.exit(1);
});
