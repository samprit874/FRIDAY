/* ===========================================================================
 * FRIDAY 2.0 — Phase 7 Test Suite: Stateful Session Recovery (Astra §30)
 * ========================================================================= */

'use strict';

process.env.FRIDAY_RUNTIME = 'v2';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const {
  WorkContextJournal
} = require('../agent/memory/work_context_journal.cjs');
const {
  PersistentReasoningState
} = require('../agent/memory/persistent_reasoning.cjs');
const {
  StatefulRecoveryManager,
  RecoveryError
} = require('../agent/memory/stateful_recovery.cjs');

test('StatefulRecoveryManager: Detects interrupted/crashed sessions', () => {
  const journal = new WorkContextJournal({ dbPath: ':memory:' });
  const reasoning = new PersistentReasoningState({ dbPath: ':memory:' });
  const recovery = new StatefulRecoveryManager({ journal, reasoning });

  // Session 1: crashed mid-way (only steps recorded, no COMPLETE)
  journal.recordStep({
    sessionId: 'sess_crashed_1',
    stepIndex: 1,
    goal: 'Build server executable',
    actionType: 'TOOL_CALL',
    toolName: 'run_cmd'
  });
  journal.recordStep({
    sessionId: 'sess_crashed_1',
    stepIndex: 2,
    goal: 'Build server executable',
    actionType: 'TOOL_CALL',
    toolName: 'apply_patch'
  });

  // Session 2: cleanly completed
  journal.recordStep({
    sessionId: 'sess_clean_2',
    stepIndex: 1,
    goal: 'Format code',
    actionType: 'TOOL_CALL',
    toolName: 'run_cmd'
  });
  journal.recordStep({
    sessionId: 'sess_clean_2',
    stepIndex: 2,
    goal: 'Format code',
    actionType: 'COMPLETE'
  });

  const interrupted = recovery.detectInterruptedSessions();
  assert.equal(interrupted.length, 1);
  assert.equal(interrupted[0].sessionId, 'sess_crashed_1');
  assert.equal(interrupted[0].lastStepIndex, 2);
  assert.equal(interrupted[0].goal, 'Build server executable');

  journal.close();
  reasoning.close();
});

test('StatefulRecoveryManager: Reconciles file mutations against disk contents', () => {
  const journal = new WorkContextJournal({ dbPath: ':memory:' });
  const reasoning = new PersistentReasoningState({ dbPath: ':memory:' });
  const recovery = new StatefulRecoveryManager({ journal, reasoning });

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'friday_recovery_test_'));
  const fileA = path.join(tempDir, 'file_a.txt');
  const fileB = path.join(tempDir, 'file_b.txt');

  fs.writeFileSync(fileA, 'initial content of file a', 'utf8');
  const hashA = crypto.createHash('sha256').update('initial content of file a').digest('hex');

  // Record mutation for fileA with correct hash
  journal.recordFileMutation({
    sessionId: 'sess_reconcile_1',
    stepIndex: 1,
    filePath: fileA,
    action: 'MODIFY',
    afterHash: hashA
  });

  // Record mutation for fileB which does not exist on disk
  journal.recordFileMutation({
    sessionId: 'sess_reconcile_1',
    stepIndex: 2,
    filePath: fileB,
    action: 'CREATE',
    afterHash: 'some_hash_123'
  });

  const report = recovery.reconcileDiskState('sess_reconcile_1');
  assert.equal(report.isConsistent, false);
  assert.equal(report.checkedMutationsCount, 2);
  assert.equal(report.discrepancies.length, 1);
  assert.equal(report.discrepancies[0].filePath, fileB);
  assert.equal(report.discrepancies[0].status, 'FILE_MISSING_ON_DISK');

  // Cleanup temp dir
  try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
  journal.close();
  reasoning.close();
});

test('StatefulRecoveryManager: Prepares full resumption package', () => {
  const journal = new WorkContextJournal({ dbPath: ':memory:' });
  const reasoning = new PersistentReasoningState({ dbPath: ':memory:' });
  const recovery = new StatefulRecoveryManager({ journal, reasoning });

  const sessionId = 'sess_resume_1';

  journal.recordStep({
    sessionId,
    stepIndex: 1,
    goal: 'Migrate legacy protocol to WebSocket',
    actionType: 'TOOL_CALL',
    toolName: 'web_search'
  });

  journal.recordStep({
    sessionId,
    stepIndex: 2,
    goal: 'Migrate legacy protocol to WebSocket',
    actionType: 'TOOL_CALL',
    toolName: 'apply_patch'
  });

  reasoning.saveCheckpoint(sessionId, {
    stepIndex: 2,
    goal: 'Migrate legacy protocol to WebSocket',
    activeHypothesis: 'WebSocket heartbeat is required for keep-alive',
    verifiedFacts: ['Server supports WebSocket RFC 6455'],
    resolvedConstraints: ['Max frame size must be under 16MB']
  });

  const pkg = recovery.prepareResumptionPackage(sessionId);
  assert.equal(pkg.resumable, true);
  assert.equal(pkg.sessionId, sessionId);
  assert.equal(pkg.goal, 'Migrate legacy protocol to WebSocket');
  assert.equal(pkg.resumeFromStepIndex, 3);
  assert.equal(pkg.lastExecutedTool, 'apply_patch');
  assert.equal(pkg.activeHypothesis, 'WebSocket heartbeat is required for keep-alive');
  assert.deepEqual(pkg.verifiedFacts, ['Server supports WebSocket RFC 6455']);
  assert.deepEqual(pkg.resolvedConstraints, ['Max frame size must be under 16MB']);

  journal.close();
  reasoning.close();
});

test('StatefulRecoveryManager: Archives complete session snapshot', () => {
  const journal = new WorkContextJournal({ dbPath: ':memory:' });
  const reasoning = new PersistentReasoningState({ dbPath: ':memory:' });
  const recovery = new StatefulRecoveryManager({ journal, reasoning });

  const sessionId = 'sess_archive_1';
  journal.recordStep({
    sessionId,
    stepIndex: 1,
    goal: 'Archive test goal',
    actionType: 'TOOL_CALL',
    toolName: 'run_command'
  });

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'friday_archive_test_'));
  const res = recovery.archiveSession(sessionId, tempDir);
  assert.equal(res.archived, true);
  assert(fs.existsSync(res.outPath));

  const content = JSON.parse(fs.readFileSync(res.outPath, 'utf8'));
  assert.equal(content.sessionId, sessionId);
  assert.equal(content.steps.length, 1);

  // Cleanup
  try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
  journal.close();
  reasoning.close();
});
