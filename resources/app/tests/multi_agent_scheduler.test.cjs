/* ===========================================================================
 * FRIDAY 2.0 — Test Suite: Multi-Agent Concurrency & Key Scheduler
 * ========================================================================= */

'use strict';

process.env.FRIDAY_RUNTIME = 'v2';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  ConcurrencyController,
  TASK_PRIORITIES,
  GeminiKeyPool,
  MODELS,
  TASK_CLASSES
} = require('../agent/index.cjs');

test('ConcurrencyController: Bounded concurrency limits active model calls', async () => {
  const controller = new ConcurrencyController({ maxConcurrency: 2 });
  assert.equal(controller.activeSlots, 0);

  const slot1 = await controller.acquireSlot(TASK_PRIORITIES.P1);
  assert.equal(controller.activeSlots, 1);

  const slot2 = await controller.acquireSlot(TASK_PRIORITIES.P1);
  assert.equal(controller.activeSlots, 2);

  // Third request must wait in queue
  let slot3Acquired = false;
  const p3 = controller.acquireSlot(TASK_PRIORITIES.P1).then(slot => {
    slot3Acquired = true;
    return slot;
  });

  assert.equal(slot3Acquired, false);
  assert.equal(controller.totalQueueDepth, 1);

  // Release slot 1 -> slot 3 unblocks
  slot1.release();
  const slot3 = await p3;
  assert.equal(slot3Acquired, true);
  assert.equal(controller.activeSlots, 2);

  slot2.release();
  slot3.release();
  assert.equal(controller.activeSlots, 0);
});

test('ConcurrencyController: P0 live responses preempt lower priority tasks', async () => {
  const controller = new ConcurrencyController({ maxConcurrency: 1 });
  const slot1 = await controller.acquireSlot(TASK_PRIORITIES.P1);

  const acquiredOrder = [];

  // Enqueue P2 background task
  const p2 = controller.acquireSlot(TASK_PRIORITIES.P2).then(s => {
    acquiredOrder.push('P2');
    s.release();
  });

  // Enqueue P0 live reply task
  const p0 = controller.acquireSlot(TASK_PRIORITIES.P0).then(s => {
    acquiredOrder.push('P0');
    s.release();
  });

  // Release initial slot
  slot1.release();

  await Promise.all([p2, p0]);

  // P0 must have executed before P2
  assert.equal(acquiredOrder[0], 'P0');
  assert.equal(acquiredOrder[1], 'P2');
});

test('GeminiKeyPool: Universal fallback enforces gemini-3.8-flash on failure', () => {
  const pool = new GeminiKeyPool({ keys: ['test-key-mock-valid-length-12345'] });
  
  // LIVE task class maps to LIVE primary (gemini-2.5-flash)
  assert.equal(pool.resolveModel(null, false, null, TASK_CLASSES.LIVE_REPLY), MODELS.LIVE);

  // PLANNING task class maps to HEAVY primary (gemini-3.8-flash)
  assert.equal(pool.resolveModel(null, false, null, TASK_CLASSES.PLANNING), MODELS.HEAVY);

  // Universal fallback is gemini-3.8-flash
  assert.equal(MODELS.FALLBACK_UNIVERSAL, 'gemini-3.8-flash');
});

test('GeminiKeyPool: generateContent and callWithKey strictly fallback to gemini-3.8-flash on any other model error', async () => {
  const pool = new GeminiKeyPool({ keys: ['test-key-mock-valid-length-12345'] });
  const entry = pool.pool[0];

  const attemptedModels = [];
  entry.client = {
    models: {
      generateContent: async ({ model }) => {
        attemptedModels.push(model);
        if (model !== 'gemini-3.8-flash') {
          throw new Error(`Model ${model} is not available (404)`);
        }
        return { text: 'Success on 3.8 flash' };
      }
    }
  };

  const res = await pool.generateContent({
    model: 'gemini-2.5-flash',
    contents: 'Hello'
  });

  assert.equal(res.model, 'gemini-3.8-flash');
  assert.equal(res.text, 'Success on 3.8 flash');
  assert.deepEqual(attemptedModels, ['gemini-2.5-flash', 'gemini-3.8-flash']);

  // Test callWithKey fallback
  const callWithKeyModels = [];
  const result = await pool.callWithKey(async (client, modelName) => {
    callWithKeyModels.push(modelName);
    if (modelName !== 'gemini-3.8-flash') {
      throw new Error(`Model ${modelName} returned 429`);
    }
    return `Success with ${modelName}`;
  }, { model: 'gemini-2.5-pro' });

  assert.equal(result, 'Success with gemini-3.8-flash');
  assert.deepEqual(callWithKeyModels, ['gemini-2.5-pro', 'gemini-3.8-flash']);
});

test('GeminiKeyPool: Discovers all 19 keys from secrets.json', () => {
  const pool = new GeminiKeyPool();
  assert.equal(pool.pool.length, 19, 'Must discover all 19 Gemini API keys from secrets.json');
  const metrics = pool.getStatus();
  assert.equal(metrics.totalKeys, 19);
  assert.equal(metrics.availableKeys, 19);
});

test('GeminiKeyPool: Distributes sequential calls evenly across all 19 keys', () => {
  const mockKeys = Array.from({ length: 19 }, (_, i) => `test-key-mock-valid-length-${String(i).padStart(4, '0')}`);
  const pool = new GeminiKeyPool({ keys: mockKeys });

  const pickedIds = [];
  for (let i = 0; i < 19; i++) {
    const entry = pool._selectKey();
    pickedIds.push(entry.id);
    entry.totalCalls++;
    entry.lastUsed = Date.now();
  }

  // All 19 keys must be picked exactly once across 19 sequential calls
  const uniqueCount = new Set(pickedIds).size;
  assert.equal(uniqueCount, 19, 'Must pick every single one of the 19 keys in sequence');
});

test('GeminiKeyPool: Concurrent agent execution isolates each agent to a distinct key', () => {
  const mockKeys = Array.from({ length: 19 }, (_, i) => `test-key-mock-valid-length-${String(i).padStart(4, '0')}`);
  const pool = new GeminiKeyPool({ keys: mockKeys });

  // Simulate 6 concurrent agents (Browser, Coding, Discord, Windows, Media, Vision)
  const concurrentPicks = [];
  for (let i = 0; i < 6; i++) {
    const entry = pool._selectKey();
    entry.activeRequests++; // simulated active request in flight
    concurrentPicks.push(entry.id);
  }

  const uniqueCount = new Set(concurrentPicks).size;
  assert.equal(uniqueCount, 6, 'All 6 concurrent agents must receive distinct keys without contention');
});

test('GeminiKeyPool: Rate-limited keys are isolated to cooldown without stalling rotation', () => {
  const mockKeys = Array.from({ length: 19 }, (_, i) => `test-key-mock-valid-length-${String(i).padStart(4, '0')}`);
  const pool = new GeminiKeyPool({ keys: mockKeys });

  pool._selectKey(); // Key 0
  pool._selectKey(); // Key 1

  // Mark Key 2 as rate-limited
  pool.pool[2].state = 'rate_limited';
  pool.pool[2].rateLimitUntil = Date.now() + 60000;

  // Next pick must cleanly skip Key 2 and pick Key 3
  const nextEntry = pool._selectKey();
  assert.ok(nextEntry.id.includes('0003'), 'Must skip rate-limited Key 2 and select Key 3');
});
