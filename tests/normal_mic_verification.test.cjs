const { test, describe } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

describe('Desktop Friday Normal Microphone Setup Verification', () => {
  test('dist/index.html is reverted to normal microphone capture without mixer or barge-in', () => {
    const indexPath = path.join(__dirname, '../resources/app/dist/index.html');
    const content = fs.readFileSync(indexPath, 'utf8');

    assert.ok(!content.includes('Friday Dual-Source Audio Mixer'), 'Must not contain Friday Dual-Source Audio Mixer');
    assert.ok(!content.includes('sysLoopbackStream'), 'Must not contain sysLoopbackStream');
    assert.ok(!content.includes('BARGE_IN_THRESHOLD'), 'Must not contain BARGE_IN_THRESHOLD');
    assert.ok(!content.includes('triggerBargeIn'), 'Must not contain triggerBargeIn');
    assert.ok(!content.includes('setSystemAudioDucking'), 'Must not contain setSystemAudioDucking');
    assert.ok(!content.includes('NOISE_GATE_THRESHOLD'), 'Must not contain NOISE_GATE_THRESHOLD');
  });

  test('electron main.cjs has no audio loopback in setDisplayMediaRequestHandler', () => {
    const mainPath = path.join(__dirname, '../resources/app/electron/main.cjs');
    const content = fs.readFileSync(mainPath, 'utf8');

    assert.ok(!content.includes("audio: 'loopback'"), "Must not request audio loopback");
    assert.ok(!content.includes('audio: "loopback"'), "Must not request audio loopback");
    assert.ok(content.includes('setDisplayMediaRequestHandler'), "setDisplayMediaRequestHandler should exist");
  });

  test('server.cjs has no barge-in interruption or model playback padding', () => {
    const serverPath = path.join(__dirname, '../resources/app/dist/server.cjs');
    const content = fs.readFileSync(serverPath, 'utf8');

    assert.ok(!content.includes('modelPlaybackEstimatedEndTime'), "Must not track modelPlaybackEstimatedEndTime");
    assert.ok(!content.includes('user_interrupt'), "Must not have user_interrupt barge-in handler");
    assert.ok(content.includes('currentSession.sendRealtimeInput'), "Must have standard audio forwarding");
  });
});
