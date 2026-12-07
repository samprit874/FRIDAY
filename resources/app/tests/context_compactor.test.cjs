/* ===========================================================================
 * FRIDAY 2.0 — Phase 7 Test Suite: Context Compactor (Astra §20)
 * ========================================================================= */

'use strict';

process.env.FRIDAY_RUNTIME = 'v2';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  ContextCompactor,
  DEFAULT_MAX_TOKENS,
  DEFAULT_THRESHOLD_RATIO
} = require('../agent/memory/context_compactor.cjs');

test('ContextCompactor: Estimates token count and evaluates threshold', () => {
  const compactor = new ContextCompactor({ maxTokens: 1000, thresholdRatio: 0.8 });

  const shortText = 'Hello world, this is a short test message.';
  const est = compactor.estimateTokens(shortText);
  assert(est > 5 && est < 20);

  // Less than 800 tokens: should not compact
  assert.equal(compactor.needsCompaction(shortText), false);

  // Large payload (> 800 tokens = ~3200 chars)
  const hugeText = 'A'.repeat(4000);
  assert.equal(compactor.needsCompaction(hugeText), true);
});

test('ContextCompactor: Extracts essential anchors without data loss', () => {
  const compactor = new ContextCompactor();

  const context = {
    goal: 'Build neural search pipeline',
    cwd: 'd:/testing/pipeline',
    steeringDirectives: ['Prioritize precision over recall'],
    activeLeases: ['workspace_fs', 'gpu_0'],
    touchedFiles: ['d:/file1.js', 'd:/file2.js', 'd:/file1.js'],
    verifiedFacts: ['Model weights downloaded'],
    latestError: null
  };

  const anchors = compactor.extractAnchors(context);
  assert.equal(anchors.goal, 'Build neural search pipeline');
  assert.equal(anchors.cwd, 'd:/testing/pipeline');
  assert.deepEqual(anchors.steeringDirectives, ['Prioritize precision over recall']);
  assert.deepEqual(anchors.activeLeases, ['workspace_fs', 'gpu_0']);
  // Deduplicates touchedFiles
  assert.deepEqual(anchors.touchedFiles, ['d:/file1.js', 'd:/file2.js']);
  assert.deepEqual(anchors.verifiedFacts, ['Model weights downloaded']);
});

test('ContextCompactor: Truncates oversized tool outputs preserving head and tail', () => {
  const compactor = new ContextCompactor();

  const longLines = [];
  for (let i = 1; i <= 50; i++) {
    longLines.push(`Line ${i}: Some detailed command execution log output`);
  }
  const longOutput = longLines.join('\n');

  const messages = [
    { role: 'user', content: 'Run test suite' },
    { role: 'tool', content: longOutput }
  ];

  const compacted = compactor.compactToolOutputs(messages, 200);
  assert.equal(compacted.length, 2);
  assert.equal(compacted[0].content, 'Run test suite');
  assert(compacted[1].compacted);
  assert(compacted[1].content.includes('Line 1:'));
  assert(compacted[1].content.includes('Line 50:'));
  assert(compacted[1].content.includes('compacted; ref:step_1'));
  assert(compacted[1].content.length < longOutput.length);
});

test('ContextCompactor: Heuristic compaction succeeds with mocked or fallback engine', async () => {
  // Pass mock gemini pool that fails so it tests the deterministic heuristic fallback
  const mockPool = {
    generateContent: async () => {
      throw new Error('Network simulated offline');
    }
  };

  const compactor = new ContextCompactor({
    maxTokens: 100,
    geminiPool: mockPool
  });

  const messages = [
    { role: 'user', content: 'Start task' },
    { role: 'tool', toolName: 'fs_read', content: 'config data line 1\nconfig data line 2\n'.repeat(50) },
    { role: 'tool', toolName: 'run_cmd', content: 'build output line 1\nbuild output line 2\n'.repeat(50) },
    { role: 'assistant', content: 'Next step: run migrations' }
  ];

  const res = await compactor.compactContext({
    goal: 'Run database migration',
    cwd: 'd:/app',
    messages
  }, { maxTokens: 100, keepRecentTurns: 1 });

  assert.equal(res.compacted, true);
  assert(res.compactedTokenEstimate <= res.originalTokenEstimate);
  assert.equal(res.anchors.goal, 'Run database migration');
  assert(res.messages.length > 0);
  assert(res.messages[0].content.includes('[COMPACTED_WORK_CONTEXT]'));
});
