const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const { DevBridgeServer, parseTerminalOutput, formatVoiceSummary } = require('../resources/app/services/dev_bridge.cjs');

describe('Task 3: Antigravity IDE & Terminal Bridge', () => {
  test('parseTerminalOutput extracts failing test names, errors, and line numbers', () => {
    const rawStderr = `
      ✖ failing tests:
      test at tests\\dev_bridge.test.cjs:30:1
      ✖ DevBridge: connection failure (4.3823ms)
        AssertionError [ERR_ASSERTION]: Expected status 200, got 500
        at TestContext.<anonymous> (D:\\testing\\FRIDAY\\tests\\dev_bridge.test.cjs:35:10)
    `;

    const parsed = parseTerminalOutput(rawStderr);
    assert.equal(parsed.hasFailure, true);
    assert.equal(parsed.failingTest, 'DevBridge: connection failure');
    assert.equal(parsed.file, 'tests\\dev_bridge.test.cjs');
    assert.equal(parsed.line, 35);
    assert.match(parsed.error, /Expected status 200/);
  });

  test('parseTerminalOutput identifies passing test runs', () => {
    const rawStdout = `
      ✔ DevBridge: server spins up successfully (2.1ms)
      ✔ DevBridge: client connects cleanly (1.5ms)
      ℹ tests 2
      ℹ pass 2
      ℹ fail 0
    `;

    const parsed = parseTerminalOutput(rawStdout);
    assert.equal(parsed.hasFailure, false);
    assert.equal(parsed.passedCount, 2);
    assert.equal(parsed.failedCount, 0);
  });

  test('formatVoiceSummary generates ADHD-friendly speech', () => {
    const failureInfo = {
      hasFailure: true,
      failingTest: 'DevBridge: connection failure',
      file: 'tests\\dev_bridge.test.cjs',
      line: 35,
      error: 'Expected status 200, got 500'
    };

    const speech = formatVoiceSummary(failureInfo);
    assert.match(speech, /dev_bridge\.test\.cjs/);
    assert.match(speech, /line 35/i);
    assert.match(speech, /Expected status 200/);

    const successInfo = {
      hasFailure: false,
      passedCount: 15,
      failedCount: 0
    };
    const passSpeech = formatVoiceSummary(successInfo);
    assert.match(passSpeech, /All 15 tests passed/i);
  });

  test('DevBridgeServer starts and stops without error', async () => {
    const server = new DevBridgeServer({ port: 9876 });
    const started = await server.start();
    assert.equal(started, true);
    assert.equal(server.isRunning(), true);

    const stopped = await server.stop();
    assert.equal(stopped, true);
    assert.equal(server.isRunning(), false);
  });
});
