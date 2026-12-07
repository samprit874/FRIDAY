/* ===========================================================================
 * FRIDAY 2.0 — Unit Test: Gemini Multi-Key Equalized Pool & Heavy Router
 * ========================================================================= */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

process.env.FRIDAY_RUNTIME = 'v2';

const {
  GeminiKeyPool,
  REASONING_TIERS,
  MODEL_PROFILES,
  maskKey
} = require('../agent/runtime/gemini_key_pool.cjs');

test('GeminiKeyPool: maskKey redacts secret credentials safely', () => {
  assert.equal(maskKey(''), '[NO_KEY]');
  assert.equal(maskKey(null), '[NO_KEY]');
  assert.equal(maskKey('12345'), '****');
  assert.equal(maskKey('AIzaSyABCD1234EFGH5678IJKL'), 'AIzaSy...IJKL');
});

test('GeminiKeyPool: Explicit key loading, deduplication, and statistics', () => {
  const keys = [
    'AIzaSyKeyOne111111111111',
    'AIzaSyKeyTwo222222222222',
    'AIzaSyKeyOne111111111111' // duplicate
  ];

  const pool = new GeminiKeyPool({ keys, cooldownMs: 1000 });
  const stats = pool.getStats();

  assert.equal(stats.totalKeys, 2, 'Duplicates should be pruned');
  assert.equal(stats.availableKeys, 2);
  assert.equal(stats.coolingKeys, 0);
  assert.equal(stats.keys[0].id, 'AIzaSy...1111');
  assert.equal(stats.keys[1].id, 'AIzaSy...2222');
});

test('GeminiKeyPool: Model Resolution routes Heavy vs Fast correctly', () => {
  const pool = new GeminiKeyPool({ keys: ['AIzaSyDummy1234567890'] });

  // Low & Medium route to fast models
  assert.equal(pool.resolveModel(REASONING_TIERS.LOW), MODEL_PROFILES.FAST.primary);
  assert.equal(pool.resolveModel(REASONING_TIERS.MEDIUM), MODEL_PROFILES.FAST.primary);

  // High & XHigh strictly route to Heavy Frontier Models (gemini-2.5-pro)
  assert.equal(pool.resolveModel(REASONING_TIERS.HIGH), MODEL_PROFILES.HEAVY.primary);
  assert.equal(pool.resolveModel(REASONING_TIERS.XHIGH), MODEL_PROFILES.HEAVY.primary);

  // forceHeavy override
  assert.equal(pool.resolveModel(REASONING_TIERS.LOW, true), MODEL_PROFILES.HEAVY.primary);
});

test('GeminiKeyPool: Equalized Round-Robin Least-Pressure Key Selection', () => {
  const keys = [
    'AIzaSyKey111111111111111',
    'AIzaSyKey222222222222222',
    'AIzaSyKey333333333333333'
  ];
  const pool = new GeminiKeyPool({ keys, cooldownMs: 5000 });

  // Initially all have 0 active requests, selection rotates based on lastUsed
  const first = pool._selectKey();
  first.lastUsed = Date.now();
  first.totalCalls++;

  const second = pool._selectKey();
  second.lastUsed = Date.now();
  second.totalCalls++;

  const third = pool._selectKey();
  third.lastUsed = Date.now();
  third.totalCalls++;

  assert.notEqual(first.id, second.id);
  assert.notEqual(second.id, third.id);
  assert.notEqual(first.id, third.id);

  // If one key has higher activeRequests, it should be deprioritized
  pool.pool[0].activeRequests = 3;
  pool.pool[1].activeRequests = 0;
  pool.pool[2].activeRequests = 1;

  const leastLoaded = pool._selectKey();
  assert.equal(leastLoaded.id, pool.pool[1].id, 'Should select key with 0 active requests');
});

test('GeminiKeyPool: 429 Cooldown Isolation rotates past rate-limited keys', () => {
  const keys = [
    'AIzaSyKeyA11111111111111',
    'AIzaSyKeyB22222222222222'
  ];
  const pool = new GeminiKeyPool({ keys, cooldownMs: 10_000 });

  // Key A encounters a 429 rate limit
  pool.pool[0].cooldownUntil = Date.now() + 10_000;

  const selected = pool._selectKey();
  assert.equal(selected.id, pool.pool[1].id, 'Should immediately route traffic to Key B');

  const stats = pool.getStats();
  assert.equal(stats.availableKeys, 1);
  assert.equal(stats.coolingKeys, 1);
});
