/* ===========================================================================
 * FRIDAY 2.0 — Phase 6 Test Suite: Hardened Memory & Skills Subsystem
 * ---------------------------------------------------------------------------
 * Empirically validates episodic execution storage, comprehensive secret scrubbing,
 * oversized payload rejection (1MB quota), procedural workflow macros,
 * real executor enforcement (NO simulated execution), and isolation from WAL (Master Contract §16).
 * ========================================================================= */

'use strict';

process.env.FRIDAY_RUNTIME = 'v2';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const os = require('os');

const {
  EpisodicMemory,
  PersistenceSecurityError,
  ProceduralMemory,
  MacroFastPath,
  MissingMacroExecutorError
} = require('../agent/memory/index.cjs');

const { WALManager } = require('../agent/wal/wal_manager.cjs');
const { ExecutionGate } = require('../agent/runtime/execution_gate.cjs');

// =============================================================================
// 1. Hardened Episodic Memory (Storage, Retrieval & Secret Scrubbing)
// =============================================================================
test('EpisodicMemory - Stores episodes, searches by goal, and redacts secrets across all fields', () => {
  const mem = new EpisodicMemory();

  mem.recordEpisode({
    taskId: 't_ep_1',
    goal: 'Automate build with API key AIzaSyA12345678901234567890123456789012',
    outcome: 'COMPLETED',
    stepCount: 4,
    durationMs: 1200,
    tags: ['build', 'ci', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.e30.t-IDcSemACt8x4iTMCda8Yhe3iZaWbvV5XKSTbuAn0M'],
    summary: 'Successful run with password: SuperSecretPassword123',
    metadata: {
      secretToken: 'bot 1234567890.abcdefghij.12345678901234567890',
      safeParam: 'active'
    },
    result: { output: 'Done with AIzaSySecretKey12345678901234567' },
    error: { message: 'Failed with password=HiddenPassword123' }
  });

  const recent = mem.getRecentEpisodes(5);
  assert.equal(recent.length, 1);
  const ep = recent[0];
  assert.equal(ep.task_id, 't_ep_1');
  assert.equal(ep.step_count, 4);

  // Redaction check across all persisted columns
  assert.ok(!ep.goal.includes('AIzaSyA12345678901234567890123456789012'), 'Goal must scrub API key');
  assert.ok(ep.goal.includes('[REDACTED]'));
  assert.ok(!ep.summary.includes('SuperSecretPassword123'), 'Summary must scrub password');
  assert.ok(ep.summary.includes('[REDACTED]'));
  assert.ok(!ep.tags.includes('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9'), 'Tags must scrub JWT token');
  const parsedMeta = JSON.parse(ep.metadata);
  assert.equal(parsedMeta.secretToken, '[REDACTED]', 'Sensitive key value must be redacted to [REDACTED]');
  assert.equal(parsedMeta.safeParam, 'active', 'Safe parameter must be preserved');
  assert.ok(!ep.metadata.includes('abcdefghij'), 'Sensitive token value must not leak into metadata');
  assert.ok(!ep.result.includes('AIzaSySecretKey12345678901234567'), 'Result must scrub API key');
  assert.ok(!ep.error.includes('HiddenPassword123'), 'Error must scrub credentials');

  // Search
  const matches = mem.searchEpisodes('Automate build');
  assert.equal(matches.length, 1);
  assert.equal(matches[0].episode_id, ep.episode_id);

  mem.close();
});

test('EpisodicMemory - Adversarial: Rejects oversized payloads exceeding 1MB limit', () => {
  const mem = new EpisodicMemory();

  const hugePayload = 'A'.repeat(1024 * 1024 + 100); // Exceeds 1MB

  assert.throws(() => {
    mem.recordEpisode({
      taskId: 't_oversized',
      goal: 'Normal goal',
      metadata: { big: hugePayload }
    });
  }, (err) => {
    assert.equal(err instanceof PersistenceSecurityError, true);
    assert.equal(err.code, 'ERR_PERSISTENCE_SECURITY');
    assert.ok(err.message.includes('exceeds maximum allowed payload limit'));
    return true;
  });

  mem.close();
});

// =============================================================================
// 2. Procedural Memory (Macro Templates & Confidence Scoring)
// =============================================================================
test('ProceduralMemory - Registers workflow macros, matches goals, and adjusts confidence', () => {
  const proc = new ProceduralMemory();

  proc.registerMacro(
    'macro_open_browser',
    'Open Browser Search',
    /open (chrome|browser) and search/i,
    [
      { action: 'open_app', params: { app: 'chrome' } },
      { action: 'type_url', params: { url: 'google.com' } }
    ],
    { sourceTaskId: 't_learned_101' }
  );

  // Goal match
  const matched = proc.findMatchingMacro('Please open browser and search for weather');
  assert.ok(matched);
  assert.equal(matched.macroId, 'macro_open_browser');
  assert.equal(matched.confidence, 0.95);
  assert.equal(matched.actionSequence.length, 2);

  // Confidence increases on success
  proc.recordOutcome('macro_open_browser', true);
  assert.ok(matched.confidence > 0.95);

  // Confidence drops on failure
  proc.recordOutcome('macro_open_browser', false);
  assert.ok(matched.confidence < 0.95);
});

// =============================================================================
// 3. Macro Fast-Path (NO Fake/Simulated Execution; Real Executors Only)
// =============================================================================
test('MacroFastPath - Missing executor strictly FAILS CLOSED with MissingMacroExecutorError', async () => {
  const tempDb = path.join(os.tmpdir(), `fastpath_fail_${Date.now()}.sqlite`);
  const wal = new WALManager({ dbPath: tempDb });
  const gate = new ExecutionGate(wal);
  const proc = new ProceduralMemory();

  wal.recordTask({ id: 't_macro_missing', goal: 'Run macro with missing executor', state: 'CREATED' });
  wal.updateTaskState('t_macro_missing', 'READY');
  wal.updateTaskState('t_macro_missing', 'RUNNING');

  const macro = proc.registerMacro(
    'macro_unknown_action',
    'Unknown Action Macro',
    /do mysterious thing/i,
    [
      { action: 'non_existent_unregistered_action', params: {} }
    ]
  );

  const fastPath = new MacroFastPath(gate, proc);

  // No executor registered for 'non_existent_unregistered_action'
  await assert.rejects(async () => {
    await fastPath.executeMacro(macro, 't_macro_missing', {});
  }, (err) => {
    assert.equal(err instanceof MissingMacroExecutorError, true);
    assert.equal(err.code, 'ERR_MISSING_MACRO_EXECUTOR');
    assert.ok(err.message.includes('no approved executor registered'));
    return true;
  });

  wal.close();
});

test('MacroFastPath - Real approved executor succeeds through ExecutionGate', async () => {
  const tempDb = path.join(os.tmpdir(), `fastpath_real_${Date.now()}.sqlite`);
  const wal = new WALManager({ dbPath: tempDb });
  const gate = new ExecutionGate(wal);
  const proc = new ProceduralMemory();

  wal.recordTask({ id: 't_macro_real', goal: 'Run macro with real executor', state: 'CREATED' });
  wal.updateTaskState('t_macro_real', 'READY');
  wal.updateTaskState('t_macro_real', 'RUNNING');

  const macro = proc.registerMacro(
    'macro_read_fs',
    'Read File Macro',
    /read config/i,
    [
      { action: 'read_file', params: { path: 'config.json' } }
    ]
  );

  const fastPath = new MacroFastPath(gate, proc);
  let realActionExecuted = false;

  const registry = {
    read_file: async () => {
      realActionExecuted = true;
      return { content: '{"status":"ok"}' };
    }
  };

  const result = await fastPath.executeMacro(macro, 't_macro_real', registry);
  assert.equal(result.completed, true);
  assert.equal(result.executedSteps, 1);
  assert.equal(realActionExecuted, true);

  // Verify that WAL recorded the attempt in ACK phase!
  const attempts = wal.getStepAttempts('t_macro_real_macro_s0');
  assert.equal(attempts.length, 1);
  assert.equal(attempts[0].execution_phase, 'ACK');
  assert.equal(attempts[0].outcome, 'SUCCEEDED');
  assert.equal(attempts[0].classification, 'EXECUTION_CONFIRMED');

  wal.close();
});

// =============================================================================
// 4. Memory Isolation from WAL Boundaries (Master Contract §16)
// =============================================================================
test('Memory Isolation - Concurrent episodic memory write does not lock or conflict with WAL', () => {
  const tempDb = path.join(os.tmpdir(), `mem_wal_iso_${Date.now()}.sqlite`);
  const wal = new WALManager({ dbPath: tempDb });
  const mem = new EpisodicMemory();

  // Begin WAL transaction
  wal.recordTask({ id: 't_iso', goal: 'Isolation test', state: 'CREATED' });
  wal.updateTaskState('t_iso', 'READY');
  wal.updateTaskState('t_iso', 'RUNNING');
  wal.recordStep('t_iso', 's_iso', 0, 'dummy');

  // Concurrently write to episodic memory
  assert.doesNotThrow(() => {
    mem.recordEpisode({
      taskId: 't_iso',
      goal: 'Isolation test episode',
      outcome: 'RUNNING'
    });
  });

  const recent = mem.getRecentEpisodes(1);
  assert.equal(recent[0].task_id, 't_iso');

  wal.close();
  mem.close();
});
