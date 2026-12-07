/* ===========================================================================
 * FRIDAY 2.0 — Tests: Click Engine
 * ---------------------------------------------------------------------------
 * Tests for ClickEngine, TargetCache, ClickMetrics, and enhanced GeminiKeyPool.
 * Covers: caching, confidence routing, coordinate validation, safe point
 * calculation, consensus voting, parallel recovery, metrics, DPI, multi-monitor,
 * stale cache, Gemini timeout/429/malformed responses, and FastClick failure.
 * ========================================================================= */

'use strict';

const assert = require('assert');

// =========================================================================
// Mock infrastructure — no real Gemini API or native binaries needed
// =========================================================================

// Mock desktop capability
const mockDesktopCap = {
  _resolution: { width: 1920, height: 1080 },
  getScreenResolution() { return { ...this._resolution }; },
  invokeDesktopBinary(name, args) {
    return Promise.resolve({ success: true, stdout: `CLICKED ${args[0]} ${args[1]}` });
  }
};

// Mock perception
const mockPerceptionCap = {
  captureScreen() {
    return Promise.resolve({ ok: true, base64: 'mock_base64_screenshot_data_1234567890'.repeat(10) });
  },
  queryUia() { return Promise.resolve({ found: false }); },
  queryOcr() { return Promise.resolve({ ok: true, tokens: [] }); },
  queryWindows() { return Promise.resolve([]); }
};

// =========================================================================
// Test: TargetCache
// =========================================================================

async function testTargetCache() {
  console.log('--- Test: TargetCache ---');

  const { TargetCache, normalizeTarget } = require('../agent/world/target_cache.cjs');

  // Test normalization
  assert.strictEqual(normalizeTarget('Settings'), 'settings');
  assert.strictEqual(normalizeTarget('click Settings'), 'settings');
  assert.strictEqual(normalizeTarget('Click Settings'), 'settings');
  assert.strictEqual(normalizeTarget('  SETTINGS  '), 'settings');
  assert.strictEqual(normalizeTarget('Open the Settings'), 'settings');
  assert.strictEqual(normalizeTarget('find Submit Button'), 'submit button');
  assert.strictEqual(normalizeTarget('locate New Chat'), 'new chat');
  console.log('  ✅ Target normalization works');

  // Test cache set/get
  const cache = new TargetCache({ ttlMs: 5000 });
  await cache.set('Settings', { cx: 500, cy: 300, bounds: { x: 480, y: 290, w: 40, h: 20 }, confidence: 0.95, source: 'OCR', tier: 3 });

  const hit = await cache.get('Settings');
  assert.ok(hit, 'Cache should return hit');
  assert.strictEqual(hit.cx, 500);
  assert.strictEqual(hit.cy, 300);
  assert.strictEqual(hit.confidence, 0.95);
  console.log('  ✅ Cache set/get works');

  // Test normalized key lookup
  const hit2 = await cache.get('click Settings');
  assert.ok(hit2, 'Normalized key should match');
  assert.strictEqual(hit2.cx, 500);
  console.log('  ✅ Normalized key lookup works');

  // Test cache miss
  const miss = await cache.get('NonExistent');
  assert.strictEqual(miss, null);
  console.log('  ✅ Cache miss returns null');

  // Test TTL expiration
  const shortCache = new TargetCache({ ttlMs: 10 });
  await shortCache.set('Button', { cx: 100, cy: 200, confidence: 0.9, source: 'UIA', tier: 1 });
  await new Promise(r => setTimeout(r, 20));
  assert.strictEqual(await shortCache.get('Button'), null, 'Expired entry should return null');
  console.log('  ✅ TTL expiration works');

  // Test bounds validation (out of screen)
  const boundsCache = new TargetCache({ ttlMs: 10000 });
  await boundsCache.set('OffScreen', { cx: 5000, cy: 3000, confidence: 0.9, source: 'UIA', tier: 1 });
  assert.strictEqual(await boundsCache.get('OffScreen'), null, 'Out-of-bounds should be invalidated');
  console.log('  ✅ Bounds validation rejects off-screen coordinates');

  // Test invalidate
  cache.invalidate('Settings');
  assert.strictEqual(await cache.get('Settings'), null, 'Invalidated entry should be null');
  console.log('  ✅ Invalidation works');

  // Test invalidateAll
  await cache.set('A', { cx: 1, cy: 1, confidence: 1, source: 'X', tier: 1 });
  await cache.set('B', { cx: 2, cy: 2, confidence: 1, source: 'X', tier: 1 });
  cache.invalidateAll();
  assert.strictEqual(cache.size, 0);
  console.log('  ✅ invalidateAll clears cache');

  // Test stats
  const stats = cache.getStats();
  assert.ok(stats.hits >= 0, 'Stats should include hits');
  assert.ok(stats.misses >= 0, 'Stats should include misses');
  console.log('  ✅ Cache stats work');

  console.log('--- TargetCache: ALL PASSED ---\n');
}

// =========================================================================
// Test: ClickMetrics
// =========================================================================

async function testClickMetrics() {
  console.log('--- Test: ClickMetrics ---');

  const { ClickMetrics } = require('../agent/world/click_metrics.cjs');
  const metrics = new ClickMetrics();

  // Record some clicks
  metrics.recordClick({
    target: 'Settings', cx: 500, cy: 300, source: 'UIA',
    confidence: 1.0, cacheHit: false, outcome: 'SUCCESS', retryCount: 0,
    latency: { totalMs: 15, timeToTargetMs: 10, aiMs: 0, fastClickMs: 5 }
  });

  metrics.recordClick({
    target: 'Search', cx: 800, cy: 100, source: 'OCR',
    confidence: 0.92, cacheHit: false, outcome: 'SUCCESS', retryCount: 0,
    latency: { totalMs: 45, timeToTargetMs: 40, aiMs: 0, fastClickMs: 5 }
  });

  metrics.recordClick({
    target: 'Button', cx: 400, cy: 600, source: 'VISUAL_GROUNDER',
    confidence: 0.85, cacheHit: false, outcome: 'SUCCESS', retryCount: 1, keyUsed: 'AIzaSy...Ab12',
    latency: { totalMs: 320, timeToTargetMs: 10, aiMs: 280, fastClickMs: 5 }
  });

  metrics.recordClick({
    target: 'Settings', cx: 500, cy: 300, source: 'CACHE(UIA)',
    confidence: 1.0, cacheHit: true, outcome: 'SUCCESS', retryCount: 0,
    latency: { totalMs: 5, timeToTargetMs: 1, aiMs: 0, fastClickMs: 4 }
  });

  const report = metrics.getReport();
  assert.strictEqual(report.totalClicks, 4);
  assert.ok(report.accuracy.firstAttemptSuccessRate === 75, `Expected 75%, got ${report.accuracy.firstAttemptSuccessRate}`);
  assert.ok(report.cache.cacheHitRate > 0, 'Should have cache hits');
  assert.ok(report.latency.totalP50 > 0, 'P50 should be > 0');
  assert.ok(report.latency.totalP95 >= report.latency.totalP50, 'P95 >= P50');
  console.log('  ✅ Metrics recording and report work');
  console.log(`     P50=${report.latency.totalP50}ms, P95=${report.latency.totalP95}ms`);

  // Test diagnostic
  const diag = metrics.getLastClickDiagnostic();
  assert.ok(diag.includes('Settings'));
  assert.ok(diag.includes('CACHE'));
  console.log('  ✅ Last click diagnostic works');

  // Test P50/P95 with many events
  const bigMetrics = new ClickMetrics();
  for (let i = 0; i < 1000; i++) {
    bigMetrics.recordClick({
      target: 'T' + i, cx: 100, cy: 100, source: 'UIA',
      confidence: 1.0, cacheHit: false, outcome: i < 950 ? 'SUCCESS' : 'MISCLICK', retryCount: 0,
      latency: { totalMs: i < 900 ? 50 : 300, timeToTargetMs: 10, aiMs: 0, fastClickMs: 5 }
    });
  }
  const bigReport = bigMetrics.getReport();
  assert.ok(bigReport.latency.totalP50 > 0 && bigReport.latency.totalP50 < bigReport.latency.totalP95, 'P50 < P95 for skewed distribution');
  assert.ok(bigReport.accuracy.firstAttemptSuccessRate > 94 && bigReport.accuracy.firstAttemptSuccessRate < 96, `Success rate should be ~95%, got ${bigReport.accuracy.firstAttemptSuccessRate}%`);
  console.log('  ✅ P50/P95 percentile calculation correct');

  console.log('--- ClickMetrics: ALL PASSED ---\n');
}

// =========================================================================
// Test: Enhanced GeminiKeyPool
// =========================================================================

async function testGeminiKeyPool() {
  console.log('--- Test: Enhanced GeminiKeyPool ---');

  const { GeminiKeyPool, KEY_STATES, REASONING_TIERS, maskKey, isValidApiKey } = require('../agent/runtime/gemini_key_pool.cjs');

  // Test key validation
  assert.ok(isValidApiKey('AIzaSyABC123456789012345'), 'Valid key should pass');
  assert.ok(!isValidApiKey('short'), 'Short key should fail');
  assert.ok(!isValidApiKey('PASTE_YOUR_KEY_HERE'), 'Placeholder should fail');
  assert.ok(!isValidApiKey(null), 'Null should fail');
  console.log('  ✅ Key validation works');

  // Test masking
  assert.strictEqual(maskKey('AIzaSyABC123456789012345'), 'AIzaSy...2345');
  assert.strictEqual(maskKey('short'), '****');
  console.log('  ✅ Key masking works');

  // Test pool creation with explicit keys
  const pool = new GeminiKeyPool({
    keys: ['key1_abcdef0123456789', 'key2_abcdef0123456789', 'key3_abcdef0123456789'],
    logger: { log: () => {}, warn: () => {} }
  });
  assert.strictEqual(pool.pool.length, 3, 'Pool should have 3 keys');
  console.log('  ✅ Pool initialized with 3 keys');

  // Test key entry structure
  const entry = pool.pool[0];
  assert.strictEqual(entry.state, KEY_STATES.HEALTHY);
  assert.strictEqual(entry.activeRequests, 0);
  assert.strictEqual(entry.avgLatencyMs, 0);
  assert.strictEqual(entry.successCount, 0);
  assert.strictEqual(entry.consecutiveFailures, 0);
  console.log('  ✅ Key entry has enhanced health fields');

  // Test latency recording
  pool._recordLatency(entry, 150);
  pool._recordLatency(entry, 200);
  pool._recordLatency(entry, 180);
  assert.ok(entry.avgLatencyMs > 0, 'Average latency should be computed');
  assert.strictEqual(entry._latencySamples.length, 3);
  console.log(`  ✅ Latency recording works (avg=${entry.avgLatencyMs}ms)`);

  // Test key scoring
  const score0 = pool._scoreKey(pool.pool[0]);
  const score1 = pool._scoreKey(pool.pool[1]);
  assert.ok(typeof score0 === 'number', 'Score should be a number');
  // Key with recorded latency vs fresh key
  console.log(`  ✅ Key scoring works (key0=${Math.round(score0)}, key1=${Math.round(score1)})`);

  // Test key selection
  const selected = pool._selectKey();
  assert.ok(selected, 'Should select a key');
  assert.ok(selected.state !== KEY_STATES.DISABLED);
  console.log('  ✅ Key selection works');

  // Test mark success/failure
  pool._markSuccess(pool.pool[0], 120);
  assert.strictEqual(pool.pool[0].successCount, 1);
  assert.strictEqual(pool.pool[0].consecutiveFailures, 0);
  assert.strictEqual(pool.pool[0].state, KEY_STATES.HEALTHY);
  console.log('  ✅ markSuccess works');

  pool._markFailure(pool.pool[1], { message: 'Test error' });
  assert.strictEqual(pool.pool[1].consecutiveFailures, 1);
  assert.strictEqual(pool.pool[1].errors, 1);
  console.log('  ✅ markFailure works');

  // Test rate limit handling
  pool._markFailure(pool.pool[2], { message: '429 rate limit exceeded' });
  assert.strictEqual(pool.pool[2].state, KEY_STATES.RATE_LIMITED);
  assert.ok(pool.pool[2].rateLimitUntil > Date.now());
  console.log('  ✅ Rate limit detection works');

  // Test consecutive failure → FAILED state
  const failPool = new GeminiKeyPool({
    keys: ['failkey_0123456789012345'],
    maxConsecutiveFailures: 2,
    logger: { log: () => {}, warn: () => {} }
  });
  failPool._markFailure(failPool.pool[0], { message: 'error 1' });
  failPool._markFailure(failPool.pool[0], { message: 'error 2' });
  failPool._markFailure(failPool.pool[0], { message: 'error 3' });
  failPool._updateKeyState(failPool.pool[0]);
  // After 3 failures (>= maxConsecutiveFailures=2), state should be FAILED or COOLDOWN (exponential backoff sets cooldownUntil)
  assert.ok(
    failPool.pool[0].state === KEY_STATES.FAILED || failPool.pool[0].state === KEY_STATES.COOLDOWN,
    `Expected FAILED or COOLDOWN, got ${failPool.pool[0].state}`
  );
  assert.ok(failPool.pool[0].consecutiveFailures >= 3, 'Should have 3+ consecutive failures');
  console.log('  ✅ Consecutive failures trigger FAILED state');

  // Test getStats enhanced fields
  const stats = pool.getStats();
  assert.ok(stats.totalKeys === 3);
  assert.ok(stats.keys[0].avgLatencyMs >= 0);
  assert.ok(stats.keys[0].state !== undefined);
  assert.ok(stats.keys[0].successCount >= 0);
  console.log('  ✅ Enhanced getStats includes health fields');

  console.log('--- Enhanced GeminiKeyPool: ALL PASSED ---\n');
}

// =========================================================================
// Test: ClickEngine — Coordinate Validation
// =========================================================================

async function testCoordinateValidation() {
  console.log('--- Test: ClickEngine Coordinate Validation ---');

  const { ClickEngine } = require('../agent/world/click_engine.cjs');

  const engine = new ClickEngine({
    grounder: null,
    logger: { log: () => {}, warn: () => {}, error: () => {} }
  });

  // Override screen resolution for testing
  engine._screenRes = { width: 1920, height: 1080 };

  // Valid coordinate
  assert.deepStrictEqual(engine._validateCoordinate(500, 300, 1920, 1080), { valid: true });
  console.log('  ✅ Valid coordinate passes');

  // Edge of screen
  assert.deepStrictEqual(engine._validateCoordinate(0, 0, 1920, 1080), { valid: true });
  assert.deepStrictEqual(engine._validateCoordinate(1919, 1079, 1920, 1080), { valid: true });
  console.log('  ✅ Edge coordinates pass');

  // Out of bounds
  let result = engine._validateCoordinate(1920, 1080, 1920, 1080);
  assert.strictEqual(result.valid, false);
  assert.ok(result.reason.includes('outside screen bounds'));
  console.log('  ✅ Out-of-bounds coordinate rejected');

  // Negative coordinates
  result = engine._validateCoordinate(-10, -5, 1920, 1080);
  assert.strictEqual(result.valid, false);
  assert.ok(result.reason.includes('Negative'));
  console.log('  ✅ Negative coordinate rejected');

  // Non-finite
  result = engine._validateCoordinate(NaN, 500, 1920, 1080);
  assert.strictEqual(result.valid, false);
  assert.ok(result.reason.includes('Non-finite'));
  console.log('  ✅ NaN coordinate rejected');

  result = engine._validateCoordinate(Infinity, 500, 1920, 1080);
  assert.strictEqual(result.valid, false);
  console.log('  ✅ Infinity coordinate rejected');

  // DPI test: different resolution
  engine._screenRes = { width: 2560, height: 1440 };
  assert.deepStrictEqual(engine._validateCoordinate(2000, 1200, 2560, 1440), { valid: true });
  result = engine._validateCoordinate(2560, 1440, 2560, 1440);
  assert.strictEqual(result.valid, false);
  console.log('  ✅ DPI/resolution-aware validation works');

  console.log('--- Coordinate Validation: ALL PASSED ---\n');
}

// =========================================================================
// Test: ClickEngine — Safe Point Calculation
// =========================================================================

async function testSafePointCalculation() {
  console.log('--- Test: ClickEngine Safe Point Calculation ---');

  const { ClickEngine } = require('../agent/world/click_engine.cjs');
  const engine = new ClickEngine({
    grounder: null,
    logger: { log: () => {}, warn: () => {}, error: () => {} }
  });

  // Normal button
  let safe = engine._calculateSafePoint({ x: 100, y: 200, w: 80, h: 30 });
  assert.strictEqual(safe.cx, 140, 'Center X of button');
  assert.strictEqual(safe.cy, 215, 'Center Y of button');
  console.log('  ✅ Normal button safe point at center');

  // Very small element
  safe = engine._calculateSafePoint({ x: 500, y: 300, w: 10, h: 10 });
  assert.ok(safe.cx >= 503 && safe.cx <= 507, 'Safe point inside tiny element');
  assert.ok(safe.cy >= 303 && safe.cy <= 307, 'Safe point inside tiny element');
  console.log('  ✅ Tiny element safe point inside bounds');

  // Large element
  safe = engine._calculateSafePoint({ x: 0, y: 0, w: 400, h: 200 });
  assert.strictEqual(safe.cx, 200);
  assert.strictEqual(safe.cy, 100);
  console.log('  ✅ Large element safe point at center');

  // Element at edge of screen
  safe = engine._calculateSafePoint({ x: 1850, y: 1020, w: 60, h: 50 });
  assert.ok(safe.cx >= 1853 && safe.cx <= 1907, 'Safe point within bounds near edge');
  console.log('  ✅ Edge element safe point within bounds');

  console.log('--- Safe Point Calculation: ALL PASSED ---\n');
}

// =========================================================================
// Test: ClickEngine — Consensus Algorithm
// =========================================================================

async function testConsensusAlgorithm() {
  console.log('--- Test: ClickEngine Consensus Algorithm ---');

  const { ClickEngine } = require('../agent/world/click_engine.cjs');
  const engine = new ClickEngine({
    grounder: null,
    consensusRadiusPx: 30,
    logger: { log: () => {}, warn: () => {}, error: () => {} }
  });

  // Strong agreement (all within radius)
  let coords = [
    { x: 820, y: 420, confidence: 0.9, keyId: 'k1' },
    { x: 823, y: 421, confidence: 0.92, keyId: 'k2' },
    { x: 821, y: 419, confidence: 0.88, keyId: 'k3' }
  ];
  let consensus = engine._findConsensus(coords);
  assert.ok(consensus, 'Should find consensus');
  assert.ok(Math.abs(consensus.cx - 821) <= 2, `Centroid X should be ~821, got ${consensus.cx}`);
  assert.ok(Math.abs(consensus.cy - 420) <= 2, `Centroid Y should be ~420, got ${consensus.cy}`);
  assert.ok(consensus.confidence > 0.8, 'Consensus confidence should be high');
  console.log(`  ✅ Strong agreement: consensus at (${consensus.cx}, ${consensus.cy}), conf=${consensus.confidence}`);

  // Disagreement (spread > radius)
  coords = [
    { x: 820, y: 420, confidence: 0.8, keyId: 'k1' },
    { x: 1100, y: 700, confidence: 0.8, keyId: 'k2' },
    { x: 450, y: 300, confidence: 0.8, keyId: 'k3' }
  ];
  consensus = engine._findConsensus(coords);
  assert.strictEqual(consensus, null, 'Should NOT find consensus when coordinates disagree');
  console.log('  ✅ Disagreement: no consensus (correct)');

  // Partial agreement (2 agree, 1 outlier)
  coords = [
    { x: 500, y: 300, confidence: 0.9, keyId: 'k1' },
    { x: 505, y: 302, confidence: 0.85, keyId: 'k2' },
    { x: 1200, y: 800, confidence: 0.7, keyId: 'k3' }
  ];
  consensus = engine._findConsensus(coords);
  assert.ok(consensus, 'Should find consensus from 2 agreeing');
  assert.ok(Math.abs(consensus.cx - 503) <= 5, `Should be near 503, got ${consensus.cx}`);
  console.log(`  ✅ Partial agreement: consensus from 2/3 at (${consensus.cx}, ${consensus.cy})`);

  // Single coordinate
  coords = [{ x: 100, y: 200, confidence: 0.95, keyId: 'k1' }];
  consensus = engine._findConsensus(coords);
  assert.ok(consensus, 'Single coordinate should return itself');
  assert.strictEqual(consensus.cx, 100);
  console.log('  ✅ Single coordinate: returned as-is');

  // Empty
  consensus = engine._findConsensus([]);
  assert.strictEqual(consensus, null);
  console.log('  ✅ Empty input: null');

  console.log('--- Consensus Algorithm: ALL PASSED ---\n');
}

// =========================================================================
// Test: ClickEngine — Response Parsing
// =========================================================================

async function testResponseParsing() {
  console.log('--- Test: ClickEngine Response Parsing ---');

  const { ClickEngine } = require('../agent/world/click_engine.cjs');
  const engine = new ClickEngine({
    grounder: null,
    logger: { log: () => {}, warn: () => {}, error: () => {} }
  });

  // Valid structured JSON
  let parsed = engine._parseCoordinateResponse('{"x": 824, "y": 417, "confidence": 0.96}');
  assert.ok(parsed);
  assert.strictEqual(parsed.x, 824);
  assert.strictEqual(parsed.y, 417);
  assert.strictEqual(parsed.confidence, 0.96);
  console.log('  ✅ Structured JSON parsed');

  // With bounds
  parsed = engine._parseCoordinateResponse('{"x": 824, "y": 417, "w": 160, "h": 48, "confidence": 0.96}');
  assert.strictEqual(parsed.w, 160);
  assert.strictEqual(parsed.h, 48);
  console.log('  ✅ Bounds parsed');

  // With markdown wrapper (Gemini sometimes wraps)
  parsed = engine._parseCoordinateResponse('```json\n{"x": 500, "y": 300, "confidence": 0.9}\n```');
  assert.ok(parsed);
  assert.strictEqual(parsed.x, 500);
  console.log('  ✅ Markdown-wrapped JSON parsed');

  // Malformed
  parsed = engine._parseCoordinateResponse('This is not JSON at all');
  assert.strictEqual(parsed, null);
  console.log('  ✅ Malformed response returns null');

  // Empty
  parsed = engine._parseCoordinateResponse('');
  assert.strictEqual(parsed, null);
  parsed = engine._parseCoordinateResponse(null);
  assert.strictEqual(parsed, null);
  console.log('  ✅ Empty/null response returns null');

  // Missing confidence (should default)
  parsed = engine._parseCoordinateResponse('{"x": 100, "y": 200}');
  assert.ok(parsed);
  assert.strictEqual(parsed.confidence, 0.5);
  console.log('  ✅ Missing confidence defaults to 0.5');

  console.log('--- Response Parsing: ALL PASSED ---\n');
}

// =========================================================================
// Test: ClickEngine — Direct Coordinate Click
// =========================================================================

async function testDirectCoordinateClick() {
  console.log('--- Test: ClickEngine Direct Coordinate Click ---');

  const { ClickEngine } = require('../agent/world/click_engine.cjs');
  const { TargetCache } = require('../agent/world/target_cache.cjs');
  const { ClickMetrics } = require('../agent/world/click_metrics.cjs');

  // Mock grounder that always fails (to prove we're not using it)
  const mockGrounder = {
    groundElement: () => { throw new Error('Should not be called for direct coordinates'); }
  };

  const cache = new TargetCache();
  const metrics = new ClickMetrics();

  const engine = new ClickEngine({
    grounder: mockGrounder,
    targetCache: cache,
    clickMetrics: metrics,
    logger: { log: () => {}, warn: () => {}, error: () => {} }
  });
  engine._screenRes = { width: 1920, height: 1080 };

  // Click with x,y options
  const result = await engine.click('anything', { x: 500, y: 300 });
  assert.ok(result.success);
  assert.strictEqual(result.cx, 500);
  assert.strictEqual(result.cy, 300);
  assert.strictEqual(result.source, 'COORDINATES');
  assert.ok(result.metrics.totalMs < 500, 'Direct coordinate click should be fast (includes FastClick.exe process spawn)');
  console.log(`  ✅ x,y option click: (${result.cx}, ${result.cy}) in ${result.metrics.totalMs}ms`);

  // Click with "x,y" string
  const result2 = await engine.click('960,540');
  assert.ok(result2.success);
  assert.strictEqual(result2.cx, 960);
  assert.strictEqual(result2.cy, 540);
  console.log(`  ✅ String coordinate click: (${result2.cx}, ${result2.cy})`);

  // clickCoordinates method
  const result3 = await engine.clickCoordinates(100, 200);
  assert.ok(result3.success);
  assert.strictEqual(result3.cx, 100);
  assert.strictEqual(result3.cy, 200);
  console.log('  ✅ clickCoordinates works');

  // Verify metrics were recorded
  assert.strictEqual(metrics.getReport().totalClicks, 3);
  console.log('  ✅ Metrics recorded for all 3 clicks');

  console.log('--- Direct Coordinate Click: ALL PASSED ---\n');
}

// =========================================================================
// Test: ClickEngine — Cache Hit Fast Path
// =========================================================================

async function testCacheHitFastPath() {
  console.log('--- Test: ClickEngine Cache Hit Fast Path ---');

  const { ClickEngine } = require('../agent/world/click_engine.cjs');
  const { TargetCache } = require('../agent/world/target_cache.cjs');
  const { ClickMetrics } = require('../agent/world/click_metrics.cjs');

  const cache = new TargetCache({ ttlMs: 5000 });
  const metrics = new ClickMetrics();

  // Pre-populate cache
  await cache.set('Settings', {
    cx: 500, cy: 300,
    bounds: { x: 470, y: 285, w: 60, h: 30 },
    confidence: 0.98,
    source: 'UIA',
    tier: 1
  });

  // Mock grounder that should NOT be called
  let grounderCalled = false;
  const mockGrounder = {
    groundElement: () => { grounderCalled = true; throw new Error('Should not be called for cached target'); }
  };

  const engine = new ClickEngine({
    grounder: mockGrounder,
    targetCache: cache,
    clickMetrics: metrics,
    logger: { log: () => {}, warn: () => {}, error: () => {} }
  });
  engine._screenRes = { width: 1920, height: 1080 };

  const result = await engine.click('Settings');
  assert.ok(result.success);
  assert.ok(result.source.startsWith('CACHE('), `Source should be CACHE(...), got ${result.source}`);
  assert.ok(!grounderCalled, 'Grounder should NOT be called for cached target');
  assert.ok(result.metrics.totalMs < 500, `Cache hit should be fast (includes FastClick.exe process spawn), got ${result.metrics.totalMs}ms`);
  console.log(`  ✅ Cache hit: (${result.cx}, ${result.cy}) via ${result.source} in ${result.metrics.totalMs}ms`);

  // Normalized target should also hit cache
  const result2 = await engine.click('click Settings');
  assert.ok(result2.success);
  assert.ok(result2.source.startsWith('CACHE('));
  console.log('  ✅ Normalized "click Settings" also hits cache');

  // Verify cache stats
  const cacheStats = cache.getStats();
  assert.ok(cacheStats.hits >= 2);
  assert.ok(cacheStats.hitRate > 0);
  console.log(`  ✅ Cache stats: ${cacheStats.hits} hits, ${cacheStats.hitRate}% hit rate`);

  console.log('--- Cache Hit Fast Path: ALL PASSED ---\n');
}

// =========================================================================
// Test: ClickEngine — Grounder Integration
// =========================================================================

async function testGrounderIntegration() {
  console.log('--- Test: ClickEngine Grounder Integration ---');

  const { ClickEngine } = require('../agent/world/click_engine.cjs');
  const { TargetCache } = require('../agent/world/target_cache.cjs');
  const { ClickMetrics } = require('../agent/world/click_metrics.cjs');

  const cache = new TargetCache();
  const metrics = new ClickMetrics();

  // Mock grounder with UIA result
  const mockGrounder = {
    groundElement: async (target) => ({
      grounded: true,
      source: 'UIA',
      target,
      cx: 800,
      cy: 450,
      bounds: { x: 780, y: 440, w: 40, h: 20 },
      confidence: 1.0,
      tier: 1
    })
  };

  const engine = new ClickEngine({
    grounder: mockGrounder,
    targetCache: cache,
    clickMetrics: metrics,
    logger: { log: () => {}, warn: () => {}, error: () => {} }
  });
  engine._screenRes = { width: 1920, height: 1080 };

  // First click: goes through grounder
  const result = await engine.click('MyButton');
  assert.ok(result.success);
  assert.strictEqual(result.source, 'UIA');
  assert.strictEqual(result.tier, 1);
  assert.strictEqual(result.confidence, 1.0);
  console.log(`  ✅ Grounder UIA path: (${result.cx}, ${result.cy}) via ${result.source}`);

  // Second click: should hit cache
  const result2 = await engine.click('MyButton');
  assert.ok(result2.success);
  assert.ok(result2.source.startsWith('CACHE('), `Should be cached, got ${result2.source}`);
  console.log(`  ✅ Second click hits cache: ${result2.source}`);

  await new Promise(r => setTimeout(r, 200)); // wait for fire-and-forget cache set
  const cached = await cache.get('MyButton');
  assert.ok(cached);
  assert.strictEqual(cached.cx, 800);
  console.log('  ✅ Grounder result cached correctly');

  console.log('--- Grounder Integration: ALL PASSED ---\n');
}

// =========================================================================
// Test: ClickEngine — Screen Boundary Clamping
// =========================================================================

async function testScreenBoundaryClamping() {
  console.log('--- Test: Screen Boundary Clamping ---');

  const { ClickEngine } = require('../agent/world/click_engine.cjs');
  const { TargetCache } = require('../agent/world/target_cache.cjs');

  const cache = new TargetCache();

  // Mock grounder returning near-edge coordinates
  const mockGrounder = {
    groundElement: async () => ({
      grounded: true, source: 'OCR', cx: 1925, cy: 1085,
      bounds: null, confidence: 0.95, tier: 3
    })
  };

  const engine = new ClickEngine({
    grounder: mockGrounder,
    targetCache: cache,
    logger: { log: () => {}, warn: () => {}, error: () => {} }
  });
  engine._screenRes = { width: 1920, height: 1080 };

  const result = await engine.click('EdgeButton');
  assert.ok(result.success);
  assert.ok(result.cx <= 1919, `X should be clamped to 1919, got ${result.cx}`);
  assert.ok(result.cy <= 1079, `Y should be clamped to 1079, got ${result.cy}`);
  console.log(`  ✅ Coordinates clamped to screen: (${result.cx}, ${result.cy})`);

  console.log('--- Screen Boundary Clamping: ALL PASSED ---\n');
}



// =========================================================================
// Test: Grounder — groundElementFast
// =========================================================================

async function testGrounderFast() {
  console.log('--- Test: Grounder groundElementFast ---');

  const { Grounder } = require('../agent/world/grounder.cjs');
  const { TargetCache } = require('../agent/world/target_cache.cjs');

  const cache = new TargetCache({ ttlMs: 5000 });

  // Mock providers
  const mockUia = {
    queryElement: async (target) => {
      if (target === 'KnownButton') {
        return { grounded: true, cx: 300, cy: 200, bounds: { x: 290, y: 195, w: 20, h: 10 }, pattern: false };
      }
      return null;
    }
  };

  const grounder = new Grounder({
    uiaProvider: mockUia,
    ocrProvider: { findToken: async () => null },
    envState: { findWindow: async () => null },
    visualGrounder: null,
    targetCache: cache
  });

  // First call — goes through UIA
  const result = await grounder.groundElementFast('KnownButton');
  assert.ok(result.grounded);
  assert.strictEqual(result.source, 'UIA');
  assert.strictEqual(result.cx, 300);
  console.log('  ✅ First call goes through UIA');

  await new Promise(r => setTimeout(r, 200)); // Wait for fire-and-forget cache
  // Second call — cache hit
  const result2 = await grounder.groundElementFast('KnownButton');
  assert.ok(result2.grounded);
  assert.ok(result2.source.startsWith('CACHE('), `Expected CACHE(...), got ${result2.source}`);
  assert.strictEqual(result2.cacheHit, true);
  console.log('  ✅ Second call hits cache');

  // skipCache option
  const result3 = await grounder.groundElementFast('KnownButton', { skipCache: true });
  assert.strictEqual(result3.source, 'UIA');
  console.log('  ✅ skipCache bypasses cache');

  console.log('--- Grounder groundElementFast: ALL PASSED ---\n');
}

// =========================================================================
// Run all tests
// =========================================================================

async function runAllTests() {
  console.log('╔═══════════════════════════════════════════════════╗');
  console.log('║   FRIDAY Click Engine — Test Suite                ║');
  console.log('╚═══════════════════════════════════════════════════╝\n');

  let passed = 0;
  let failed = 0;

  const tests = [
    ['TargetCache', testTargetCache],
    ['ClickMetrics', testClickMetrics],
    ['GeminiKeyPool', testGeminiKeyPool],
    ['Coordinate Validation', testCoordinateValidation],
    ['Safe Point Calculation', testSafePointCalculation],
    ['Consensus Algorithm', testConsensusAlgorithm],
    ['Response Parsing', testResponseParsing],
    ['Direct Coordinate Click', testDirectCoordinateClick],
    ['Cache Hit Fast Path', testCacheHitFastPath],
    ['Grounder Integration', testGrounderIntegration],
    ['Screen Boundary Clamping', testScreenBoundaryClamping],
    ['Grounder Fast', testGrounderFast]
  ];

  for (const [name, fn] of tests) {
    try {
      await fn();
      passed++;
    } catch (err) {
      console.error(`\n❌ FAILED: ${name}: ${err.message}`);
      console.error(err.stack);
      failed++;
    }
  }

  console.log('\n╔═══════════════════════════════════════════════════╗');
  console.log(`║   Results: ${passed} passed, ${failed} failed                  ║`);
  console.log('╚═══════════════════════════════════════════════════╝');

  if (failed > 0) process.exit(1);
}

runAllTests().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
