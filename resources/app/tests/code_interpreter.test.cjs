/* ===========================================================================
 * FRIDAY 2.0 — Unit Test: Sandboxed Code Interpreter (Astra §8)
 * ========================================================================= */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');

process.env.FRIDAY_RUNTIME = 'v2';

const { CodeInterpreter } = require('../services/code_interpreter.cjs');

test('CodeInterpreter: Executes Node.js calculation script cleanly', async () => {
  const ci = new CodeInterpreter({ logger: { log: () => {} } });

  const script = `
    const nums = [1, 2, 3, 4, 5];
    const sum = nums.reduce((a, b) => a + b, 0);
    console.log("CALCULATED_SUM:" + sum);
  `;

  const res = await ci.executeCode('javascript', script);
  assert.equal(res.success, true);
  assert.equal(res.exitCode, 0);
  assert.match(res.stdout, /CALCULATED_SUM:15/);
  assert.ok(res.durationMs >= 0);
});

test('CodeInterpreter: Executes Python calculation script cleanly', async () => {
  const ci = new CodeInterpreter({ logger: { log: () => {} } });

  const script = `
import math
radius = 5
area = math.pi * (radius ** 2)
print(f"CALCULATED_AREA:{area:.2f}")
`;

  const res = await ci.executeCode('python', script);
  assert.equal(res.success, true);
  assert.equal(res.exitCode, 0);
  assert.match(res.stdout, /CALCULATED_AREA:78.54/);
});

test('CodeInterpreter: Timeout enforcement kills long-running processes', async () => {
  const ci = new CodeInterpreter({
    defaultTimeoutMs: 100,
    logger: { log: () => {} }
  });

  const infiniteLoop = `
    while (true) {}
  `;

  const res = await ci.executeCode('javascript', infiniteLoop, { timeoutMs: 100 });
  assert.equal(res.success, false);
  assert.equal(res.timedOut, true);
  assert.equal(res.exitCode, 124);
  assert.match(res.stderr, /timed out/);
});

test('CodeInterpreter: Rejects unsupported languages safely', async () => {
  const ci = new CodeInterpreter({ logger: { log: () => {} } });

  await assert.rejects(
    ci.executeCode('ruby', 'puts "hello"'),
    /Unsupported code interpreter language/
  );
});
