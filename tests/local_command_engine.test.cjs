const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const { LocalCommandEngine } = require('../resources/app/services/local_command_engine.cjs');

describe('Task 2: Offline Local Voice & Command Fallback', () => {
  const engine = new LocalCommandEngine();

  test('canHandleOffline identifies supported offline commands', () => {
    assert.equal(engine.canHandleOffline('turn up the volume'), true);
    assert.equal(engine.canHandleOffline('mute audio'), true);
    assert.equal(engine.canHandleOffline('pause media'), true);
    assert.equal(engine.canHandleOffline('open notepad'), true);
    assert.equal(engine.canHandleOffline('minimize window'), true);
    assert.equal(engine.canHandleOffline('lock screen'), true);
    // General queries cannot be handled offline
    assert.equal(engine.canHandleOffline('what is the capital of France?'), false);
    assert.equal(engine.canHandleOffline('write a python script for binary search'), false);
  });

  test('parseIntent accurately extracts intent for hardware commands', () => {
    const res1 = engine.parseIntent('turn the volume up to 80%');
    assert.equal(res1.type, 'hardware');
    assert.equal(res1.action, 'set_volume');
    assert.equal(res1.params.level, 80);

    const res2 = engine.parseIntent('mute');
    assert.equal(res2.type, 'hardware');
    assert.equal(res2.action, 'mute');

    const res3 = engine.parseIntent('next track');
    assert.equal(res3.type, 'hardware');
    assert.equal(res3.action, 'media_next');
  });

  test('parseIntent accurately extracts app launch and window actions', () => {
    const resApp = engine.parseIntent('open calculator');
    assert.equal(resApp.type, 'app');
    assert.equal(resApp.action, 'launch');
    assert.equal(resApp.params.appName, 'calculator');

    const resWin = engine.parseIntent('minimize this window');
    assert.equal(resWin.type, 'window');
    assert.equal(resWin.action, 'minimize');
  });

  test('executeOffline handles commands and produces voice response', async () => {
    // Mock execution
    const res = await engine.executeOffline('mute');
    assert.equal(res.success, true);
    assert.match(res.speech, /muted/i);
  });
});
