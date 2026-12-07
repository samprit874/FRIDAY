/* ===========================================================================
 * FRIDAY 2.0 — Unit Test: Astra Asynchronous Non-Blocking Tool Registry
 * ========================================================================= */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.FRIDAY_RUNTIME = 'v2';

const {
  AsyncToolRegistry
} = require('../agent/runtime/async_tool_registry.cjs');
const { RISK_TIERS } = require('../agent/policy/risk_policy.cjs');

test('AsyncToolRegistry: Tool registration and declaration generation', () => {
  const registry = new AsyncToolRegistry({ logger: { log: () => {} } });

  registry.registerTool({
    name: 'custom_echo',
    description: 'Echoes test message',
    parameters: { type: 'object', properties: { msg: { type: 'string' } } },
    riskTier: RISK_TIERS.TIER_0_SAFE,
    execute: async (params) => ({ echo: params.msg })
  });

  assert.equal(registry.hasTool('custom_echo'), true);
  assert.equal(registry.hasTool('nonexistent'), false);

  const decls = registry.getToolDeclarations();
  const found = decls.find(d => d.name === 'custom_echo');
  assert.ok(found);
  assert.equal(found.description, 'Echoes test message');
  assert.equal(found.riskTier, RISK_TIERS.TIER_0_SAFE);
});

test('AsyncToolRegistry: Asynchronous execution and progress streaming', async () => {
  const registry = new AsyncToolRegistry({ logger: { log: () => {} } });

  const progressUpdates = [];
  registry.registerTool({
    name: 'stream_action',
    description: 'Streams multiple progress steps',
    execute: async (params, context, onProgress) => {
      onProgress({ percent: 25, stage: 'stage_1' });
      await new Promise(r => setTimeout(r, 20));
      onProgress({ percent: 75, stage: 'stage_2' });
      await new Promise(r => setTimeout(r, 20));
      return { completed: true };
    }
  });

  const res = await registry.executeTool(
    'stream_action',
    {},
    { taskId: 'task_stream_1' },
    (p) => progressUpdates.push(p)
  );

  assert.equal(res.success, true);
  assert.equal(res.result.completed, true);
  assert.equal(progressUpdates.length, 2);
  assert.equal(progressUpdates[0].stage, 'stage_1');
  assert.equal(progressUpdates[1].stage, 'stage_2');
});

test('AsyncToolRegistry: Timeout enforcement fails safely', async () => {
  const registry = new AsyncToolRegistry({ logger: { log: () => {} } });

  registry.registerTool({
    name: 'slow_tool',
    description: 'Sleeps longer than timeout',
    timeoutMs: 50,
    execute: async () => {
      await new Promise(r => setTimeout(r, 300));
      return { done: true };
    }
  });

  const res = await registry.executeTool('slow_tool', {}, { taskId: 'task_timeout_1' });
  assert.equal(res.success, false);
  assert.match(res.error, /timed out after 50ms/);
});

test('AsyncToolRegistry: Built-in wait_condition delay execution', async () => {
  const registry = new AsyncToolRegistry({ logger: { log: () => {} } });

  const start = Date.now();
  const res = await registry.executeTool('wait_condition', { ms: 60 });
  const elapsed = Date.now() - start;

  assert.equal(res.success, true);
  assert.equal(res.result.waitedMs, 60);
  assert.ok(elapsed >= 50);
});
