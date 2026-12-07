/* ===========================================================================
 * FRIDAY 2.0 -- Phase 3 Test Suite: WAL and Crash Recovery
 * ---------------------------------------------------------------------------
 * Exhaustive executable tests covering:
 *   1. Durability, PRAGMAs, and Schema Version Gate
 *   2. Canonical 14-Tuple 4D State Space and CHECK Constraint
 *   3. Database Triggers (Lifecycle Progression, Immutability, Event Alignment)
 *   4. ExecutionGate and Linearization Point (Pre-EXECUTE vs Post-EXECUTE)
 *   5. Fail-Closed Secret Redaction in Persistent SQLite Storage
 *   6. Child-Process SIGKILL Failure Injection Matrix
 *   7. Atomic Recovery-Decision and Retry Transaction
 *   8. Adversarial Concurrency (Races on Execution and Recovery)
 *   9. Malformed WAL and RECOVERY_CORRUPTION Posture
 *  10. AST Capability Boundary Scan
 *  11. Task State Machine Transition Guards
 *  12. V1 Runtime Isolation Boundary
 *  13. Defect 1: Cancellation Linearization (Single-Txn Lock Order)
 *  14. Defect 2: Universal Persistence Redaction (9-Sink Raw SQL Audit)
 *  15. Defect 3: TaskStateMachine Sole Authority (Zero Bypass)
 *  16. Defect 4: Recovery TOCTOU Elimination (Atomic Conditionals)
 *  17. Defect 5: Event-Ledger Cardinality and Semantic Integrity (Triggers & Indices)
 * ========================================================================= */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { execFile, spawn } = require('child_process');
const { DatabaseSync } = require('node:sqlite');
const { Worker } = require('node:worker_threads');

// Ensure FRIDAY_RUNTIME=v2 for in-process test runs
process.env.FRIDAY_RUNTIME = 'v2';

const {
  initSchema,
  SCHEMA_VERSION,
  UnsupportedSchemaVersionError
} = require('../agent/wal/wal_schema.cjs');

const {
  WALManager,
  PersistenceSecurityError,
  safeSerializeAndRedact
} = require('../agent/wal/wal_manager.cjs');

const {
  ExecutionGate,
  ExecutionGateSecurityError
} = require('../agent/runtime/execution_gate.cjs');

const {
  analyzeCrashState,
  executeAtomicRetryDecision,
  reconcileTasks,
  validateDatabaseSemantics,
  RecoveryCorruptionError,
  CANONICAL_TUPLE_EVENT_RULES
} = require('../agent/wal/crash_recovery.cjs');

const { CancellationTokenSource, OperationCancelledError } = require('../agent/runtime/cancellation.cjs');
const { IllegalStateTransitionError, TASK_STATES } = require('../agent/runtime/task_state.cjs');

// Use isolated temp directory per test suite run to prevent Windows file locking issues
const BASE_TEST_DIR = path.join(os.tmpdir(), `friday_wal_tests_${process.pid}`);
if (!fs.existsSync(BASE_TEST_DIR)) {
  fs.mkdirSync(BASE_TEST_DIR, { recursive: true });
}

function getTempDbFile(name = 'test') {
  return path.join(BASE_TEST_DIR, `${name}_${crypto.randomUUID()}.sqlite`);
}

/**
 * Helper to legally transition a task to RUNNING via Phase 2 State Machine:
 * CREATED -> READY -> RUNNING
 */
function recordRunningTask(wal, taskId, goal = 'test goal', metadata = {}) {
  wal.recordTask({ id: taskId, goal, state: 'CREATED', metadata });
  wal.updateTaskState(taskId, 'READY');
  wal.updateTaskState(taskId, 'RUNNING');
}

test.after(() => {
  try {
    fs.rmSync(BASE_TEST_DIR, { recursive: true, force: true });
  } catch {
    // Ignore cleanup lock on exit
  }
});

// =============================================================================
// 1. Durability, PRAGMAs, and Schema Version Gate
// =============================================================================
test('WAL Schema - PRAGMAs and Durability Configuration', () => {
  const dbFile = getTempDbFile('durability');
  const db = new DatabaseSync(dbFile);
  initSchema(db);

  const jMode = db.prepare('PRAGMA journal_mode').get();
  assert.equal(jMode.journal_mode.toLowerCase(), 'wal', 'Journal mode must be WAL');

  const sync = db.prepare('PRAGMA synchronous').get();
  assert.equal(sync.synchronous, 2, 'Synchronous must be FULL (2)');

  const fk = db.prepare('PRAGMA foreign_keys').get();
  assert.equal(fk.foreign_keys, 1, 'Foreign keys must be enabled (1)');

  const ver = db.prepare('PRAGMA user_version').get();
  assert.equal(ver.user_version, 1, 'Schema user_version must be 1');

  db.close();
});

test('WAL Schema - Version Gate fails closed on newer schema', () => {
  const dbFile = getTempDbFile('future_version');
  const db = new DatabaseSync(dbFile);
  db.exec('PRAGMA user_version = 99;');

  assert.throws(() => {
    initSchema(db);
  }, UnsupportedSchemaVersionError);

  db.close();
});

// =============================================================================
// 2. Canonical 14-Tuple 4D State Space and CHECK Constraint
// =============================================================================
test('WAL 4D State - All 14 canonical legal tuples succeed', () => {
  const dbFile = getTempDbFile('tuples_valid');
  const wal = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal, 't1', 'test goal');

  const legalTuples = [
    // Tuple 1: INTENT + NONE + NONE + UNRESOLVED
    { p: 'INTENT', o: 'NONE', c: 'NONE', r: 'UNRESOLVED' },
    // Tuple 2: INTENT + CANCELLED + EXECUTION_NOT_RUN + CANCELLED_BEFORE_EXECUTION
    { p: 'INTENT', o: 'CANCELLED', c: 'EXECUTION_NOT_RUN', r: 'CANCELLED_BEFORE_EXECUTION' },
    // Tuple 3: INTENT + NONE + EXECUTION_NOT_RUN + UNRESOLVED
    { p: 'INTENT', o: 'NONE', c: 'EXECUTION_NOT_RUN', r: 'UNRESOLVED' },
    // Tuple 4: INTENT + NONE + EXECUTION_NOT_RUN + RETRY_NEW_ATTEMPT
    { p: 'INTENT', o: 'NONE', c: 'EXECUTION_NOT_RUN', r: 'RETRY_NEW_ATTEMPT' },
    // Tuple 5: INTENT + NONE + EXECUTION_NOT_RUN + OPERATOR_HALTED
    { p: 'INTENT', o: 'NONE', c: 'EXECUTION_NOT_RUN', r: 'OPERATOR_HALTED' },
    // Tuple 6: INTENT + NONE + EXECUTION_NOT_RUN + ABANDONED
    { p: 'INTENT', o: 'NONE', c: 'EXECUTION_NOT_RUN', r: 'ABANDONED' },
    // Tuple 7: EXECUTE + NONE + NONE + UNRESOLVED
    { p: 'EXECUTE', o: 'NONE', c: 'NONE', r: 'UNRESOLVED' },
    // Tuple 8: EXECUTE + NONE + EXECUTION_UNKNOWN + UNRESOLVED
    { p: 'EXECUTE', o: 'NONE', c: 'EXECUTION_UNKNOWN', r: 'UNRESOLVED' },
    // Tuple 9: EXECUTE + NONE + EXECUTION_UNKNOWN + RETRY_NEW_ATTEMPT
    { p: 'EXECUTE', o: 'NONE', c: 'EXECUTION_UNKNOWN', r: 'RETRY_NEW_ATTEMPT' },
    // Tuple 10: EXECUTE + NONE + EXECUTION_UNKNOWN + OPERATOR_HALTED
    { p: 'EXECUTE', o: 'NONE', c: 'EXECUTION_UNKNOWN', r: 'OPERATOR_HALTED' },
    // Tuple 11: EXECUTE + NONE + EXECUTION_UNKNOWN + ABANDONED
    { p: 'EXECUTE', o: 'NONE', c: 'EXECUTION_UNKNOWN', r: 'ABANDONED' },
    // Tuple 12: ACK + SUCCEEDED + EXECUTION_CONFIRMED + UNRESOLVED
    { p: 'ACK', o: 'SUCCEEDED', c: 'EXECUTION_CONFIRMED', r: 'UNRESOLVED' },
    // Tuple 13: ACK + FAILED + EXECUTION_CONFIRMED + UNRESOLVED
    { p: 'ACK', o: 'FAILED', c: 'EXECUTION_CONFIRMED', r: 'UNRESOLVED' },
    // Tuple 14: ACK + CANCELLED + EXECUTION_CONFIRMED + UNRESOLVED
    { p: 'ACK', o: 'CANCELLED', c: 'EXECUTION_CONFIRMED', r: 'UNRESOLVED' }
  ];

  const now = new Date().toISOString();
  let counter = 1;

  for (const tup of legalTuples) {
    const attId = `att_test_${counter}`;
    const stepId = `step_tup_${counter}`;
    wal.recordStep('t1', stepId, counter, 'action_' + counter);

    wal.db.prepare(`
      INSERT INTO wal_attempts (
        attempt_id, task_id, step_id, attempt_number, action, params,
        execution_phase, outcome, classification, resolution,
        tool_id, tool_version, policy_version, recovery_class, recovery_strategy,
        created_at, intent_at
      ) VALUES (?, 't1', ?, 1, 'test_action', '{}', ?, ?, ?, ?, 'tool1', '1.0', 'v2', 'READ_ONLY', 'RETRY', ?, ?)
    `).run(attId, stepId, tup.p, tup.o, tup.c, tup.r, now, now);

    counter++;
  }

  wal.close();
});

test('WAL 4D State - Illegal state tuples strictly fail CHECK constraint', () => {
  const dbFile = getTempDbFile('tuples_illegal');
  const wal = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal, 't1', 'test goal');

  const illegalTuples = [
    // INTENT cannot be SUCCEEDED
    { p: 'INTENT', o: 'SUCCEEDED', c: 'NONE', r: 'UNRESOLVED' },
    // ACK cannot have outcome NONE
    { p: 'ACK', o: 'NONE', c: 'EXECUTION_CONFIRMED', r: 'UNRESOLVED' },
    // EXECUTE cannot claim EXECUTION_NOT_RUN
    { p: 'EXECUTE', o: 'NONE', c: 'EXECUTION_NOT_RUN', r: 'UNRESOLVED' },
    // ACK cannot claim EXECUTION_UNKNOWN
    { p: 'ACK', o: 'SUCCEEDED', c: 'EXECUTION_UNKNOWN', r: 'UNRESOLVED' },
    // INTENT cannot claim EXECUTION_CONFIRMED
    { p: 'INTENT', o: 'NONE', c: 'EXECUTION_CONFIRMED', r: 'UNRESOLVED' }
  ];

  const now = new Date().toISOString();
  let counter = 1;

  for (const tup of illegalTuples) {
    const attId = `att_illegal_${counter}`;
    const stepId = `step_ill_${counter}`;
    wal.recordStep('t1', stepId, counter, 'action_' + counter);

    assert.throws(() => {
      wal.db.prepare(`
        INSERT INTO wal_attempts (
          attempt_id, task_id, step_id, attempt_number, action, params,
          execution_phase, outcome, classification, resolution,
          tool_id, tool_version, policy_version, recovery_class, recovery_strategy,
          created_at, intent_at
        ) VALUES (?, 't1', ?, 1, 'test_action', '{}', ?, ?, ?, ?, 'tool1', '1.0', 'v2', 'READ_ONLY', 'RETRY', ?, ?)
      `).run(attId, stepId, tup.p, tup.o, tup.c, tup.r, now, now);
    }, /CHECK constraint failed/);

    counter++;
  }

  wal.close();
});

// =============================================================================
// 3. Database Triggers (Lifecycle Progression, Immutability, Event Alignment)
// =============================================================================
test('WAL Triggers - Enforce INTENT -> EXECUTE -> ACK and reject illegal skips', () => {
  const dbFile = getTempDbFile('triggers_lifecycle');
  const wal = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal, 't1', 'test goal');
  wal.recordStep('t1', 's1', 0, 'shell');
  const att = wal.createAttempt('t1', 's1', 'shell', { cmd: 'dir' });

  // Cannot jump INTENT -> ACK directly
  assert.throws(() => {
    wal.db.prepare(`
      UPDATE wal_attempts
      SET execution_phase = 'ACK', outcome = 'SUCCEEDED', classification = 'EXECUTION_CONFIRMED'
      WHERE attempt_id = ?
    `).run(att.attempt_id);
  }, /Lifecycle violation: ACK requires existing phase to be EXECUTE/);

  // Legal transition: INTENT -> EXECUTE
  wal.commitExecute(att.attempt_id);

  // Legal transition: EXECUTE -> ACK
  wal.commitAck(att.attempt_id, { status: 'SUCCEEDED', result: { out: 'ok' } });

  // Terminal immutability: Cannot mutate ACK attempt
  assert.throws(() => {
    wal.db.prepare(`
      UPDATE wal_attempts SET execution_phase = 'EXECUTE' WHERE attempt_id = ?
    `).run(att.attempt_id);
  }, /Terminal immutability violation/);

  wal.close();
});

test('WAL Triggers - Deletion of wal_attempts and wal_events is strictly blocked', () => {
  const dbFile = getTempDbFile('triggers_immutability');
  const wal = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal, 't1', 'test goal');
  wal.recordStep('t1', 's1', 0, 'shell');
  const att = wal.createAttempt('t1', 's1', 'shell', {});

  // Direct DELETE FROM wal_attempts is blocked by trigger
  assert.throws(() => {
    wal.db.prepare('DELETE FROM wal_attempts WHERE attempt_id = ?').run(att.attempt_id);
  }, /Forensic integrity violation: Execution attempts cannot be deleted/);

  // Direct DELETE FROM wal_events is blocked by trigger
  assert.throws(() => {
    wal.db.prepare('DELETE FROM wal_events WHERE attempt_id = ?').run(att.attempt_id);
  }, /Forensic integrity violation: WAL events cannot be deleted/);

  wal.close();
});

test('WAL Triggers - Event alignment trigger prevents mismatched event insertion', () => {
  const dbFile = getTempDbFile('triggers_event_alignment');
  const wal = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal, 't1', 'test goal');
  wal.recordStep('t1', 's1', 0, 'shell');
  const att = wal.createAttempt('t1', 's1', 'shell', {});

  // Attempt is in INTENT; inserting ACK event fails trigger (lifecycle or consistency)
  assert.throws(() => {
    wal.db.prepare(`
      INSERT INTO wal_events (attempt_id, event_type, payload, timestamp)
      VALUES (?, 'ACK', '{}', ?)
    `).run(att.attempt_id, new Date().toISOString());
  }, /Event (consistency|lifecycle) violation/);

  wal.close();
});

// =============================================================================
// 4. ExecutionGate and Linearization Point (Pre-EXECUTE vs Post-EXECUTE)
// =============================================================================
test('ExecutionGate - Pre-EXECUTE cancellation guarantees EXECUTION_NOT_RUN', async () => {
  const dbFile = getTempDbFile('gate_cancel_pre');
  const wal = new WALManager({ dbPath: dbFile });
  const gate = new ExecutionGate(wal);

  recordRunningTask(wal, 't1', 'test cancellation');
  wal.recordStep('t1', 's1', 0, 'read_file');

  const cts = new CancellationTokenSource();
  cts.cancel('User cancelled before execution barrier');

  let dispatched = false;
  await assert.rejects(async () => {
    await gate.dispatchAction('t1', 's1', 'read_file', {}, async () => {
      dispatched = true;
      return 'should not run';
    }, { approved: true }, cts.token);
  }, /Operation cancelled before dispatch/);

  assert.equal(dispatched, false, 'Action must never dispatch when cancelled before EXECUTE');

  const attempts = wal.getStepAttempts('s1');
  assert.equal(attempts.length, 1);
  const att = attempts[0];
  assert.equal(att.execution_phase, 'INTENT');
  assert.equal(att.outcome, 'CANCELLED');
  assert.equal(att.classification, 'EXECUTION_NOT_RUN');
  assert.equal(att.resolution, 'CANCELLED_BEFORE_EXECUTION');

  wal.close();
});

test('ExecutionGate - Normal execution commits INTENT -> EXECUTE -> ACK', async () => {
  const dbFile = getTempDbFile('gate_normal');
  const wal = new WALManager({ dbPath: dbFile });
  const gate = new ExecutionGate(wal);

  recordRunningTask(wal, 't1', 'test normal flow');
  wal.recordStep('t1', 's1', 0, 'read_file');

  let executionRan = false;
  const result = await gate.dispatchAction('t1', 's1', 'read_file', { path: 'file.txt' }, async () => {
    executionRan = true;
    return { data: 'file content' };
  });

  assert.equal(executionRan, true);
  assert.deepEqual(result, { data: 'file content' });

  const attempts = wal.getStepAttempts('s1');
  assert.equal(attempts.length, 1);
  const att = attempts[0];
  assert.equal(att.execution_phase, 'ACK');
  assert.equal(att.outcome, 'SUCCEEDED');
  assert.equal(att.classification, 'EXECUTION_CONFIRMED');

  const events = wal.getAttemptEvents(att.attempt_id);
  assert.equal(events.length, 3);
  assert.equal(events[0].event_type, 'INTENT');
  assert.equal(events[1].event_type, 'EXECUTE');
  assert.equal(events[2].event_type, 'ACK');

  wal.close();
});

// =============================================================================
// 5. Fail-Closed Secret Redaction in Persistent SQLite Storage
// =============================================================================
test('WAL Redaction - Passwords and API keys are scrubbed before persistence', () => {
  const dbFile = getTempDbFile('redaction_test');
  const wal = new WALManager({ dbPath: dbFile });

  wal.recordTask({
    id: 'task_secret',
    goal: 'Test goal with key AIzaSyA12345678901234567890123456789012',
    state: 'CREATED',
    metadata: {
      api_key: 'AIzaSySecretApiKey12345678901234567',
      password: 'SuperSecretPassword123'
    }
  });
  wal.updateTaskState('task_secret', 'READY');
  wal.updateTaskState('task_secret', 'RUNNING');

  wal.recordStep('task_secret', 's1', 0, 'exec_shell');
  const att = wal.createAttempt('task_secret', 's1', 'exec_shell', {
    auth_token: 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.e30.t-IDcSemACt8x4iTMCda8Yhe3iZaWbvV5XKSTbuAn0M',
    cmd: 'curl -H "Authorization: Bearer secret_token"'
  });

  wal.commitExecute(att.attempt_id);
  wal.commitAck(att.attempt_id, {
    status: 'FAILED',
    error: {
      message: 'Failed with token: AIzaSyA12345678901234567890123456789012',
      stack: 'Error: secret_token at line 1'
    }
  });

  // Verify raw SQLite contents directly
  const rowTask = wal.db.prepare('SELECT goal, metadata FROM wal_tasks WHERE id = ?').get('task_secret');
  assert.ok(!rowTask.goal.includes('AIzaSyA12345678901234567890123456789012'));
  assert.ok(rowTask.metadata.includes('[REDACTED]'));

  const rowAttempt = wal.db.prepare('SELECT params, error FROM wal_attempts WHERE attempt_id = ?').get(att.attempt_id);
  assert.ok(!rowAttempt.params.includes('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9'));
  assert.ok(!rowAttempt.error.includes('AIzaSyA12345678901234567890123456789012'));

  wal.close();
});

// =============================================================================
// 6. Child-Process SIGKILL Crash Injection Matrix
// =============================================================================
test('Crash Injection - Post-INTENT SIGKILL classifies as EXECUTION_NOT_RUN', async () => {
  const dbFile = getTempDbFile('crash_post_intent');

  // Run child process that writes INTENT and immediately exits with SIGKILL
  const childScript = `
    process.env.FRIDAY_RUNTIME = 'v2';
    const { WALManager } = require('./resources/app/agent/wal/wal_manager.cjs');
    const wal = new WALManager({ dbPath: ${JSON.stringify(dbFile)} });
    wal.recordTask({ id: 't_crash_1', goal: 'crash goal', state: 'CREATED' });
    wal.updateTaskState('t_crash_1', 'READY');
    wal.updateTaskState('t_crash_1', 'RUNNING');
    wal.recordStep('t_crash_1', 's_crash_1', 0, 'read_file');
    wal.createAttempt('t_crash_1', 's_crash_1', 'read_file', { target: 'test' });
    // Abrupt kill
    process.kill(process.pid, 'SIGKILL');
  `;

  await new Promise((resolve) => {
    const child = spawn(process.execPath, ['-e', childScript], { cwd: path.resolve(__dirname, '../../..') });
    child.on('exit', () => resolve());
  });

  // Reopen in supervisor
  const wal = new WALManager({ dbPath: dbFile });
  const analysis = analyzeCrashState(wal);

  assert.equal(analysis.notRun.length, 1);
  assert.equal(analysis.notRun[0].classification, 'EXECUTION_NOT_RUN');

  const report = reconcileTasks(wal);
  assert.equal(report.notRunCount, 1);

  const att = wal.getStepAttempts('s_crash_1')[0];
  assert.equal(att.classification, 'EXECUTION_NOT_RUN');
  assert.equal(att.resolution, 'OPERATOR_HALTED');

  wal.close();
});

test('Crash Injection - Post-EXECUTE SIGKILL on non-idempotent action halts in AMBIGUOUS_STATE', async () => {
  const dbFile = getTempDbFile('crash_post_execute');

  const childScript = `
    process.env.FRIDAY_RUNTIME = 'v2';
    const { WALManager } = require('./resources/app/agent/wal/wal_manager.cjs');
    const wal = new WALManager({ dbPath: ${JSON.stringify(dbFile)} });
    wal.recordTask({ id: 't_crash_2', goal: 'write file goal', state: 'CREATED' });
    wal.updateTaskState('t_crash_2', 'READY');
    wal.updateTaskState('t_crash_2', 'RUNNING');
    wal.recordStep('t_crash_2', 's_crash_2', 0, 'write_file');
    const att = wal.createAttempt('t_crash_2', 's_crash_2', 'write_file', { path: 'file.txt' }, {
      recoveryClass: 'NON_IDEMPOTENT',
      recoveryStrategy: 'AMBIGUOUS'
    });
    wal.commitExecute(att.attempt_id);
    // Abrupt termination while in EXECUTE
    process.kill(process.pid, 'SIGKILL');
  `;

  await new Promise((resolve) => {
    const child = spawn(process.execPath, ['-e', childScript], { cwd: path.resolve(__dirname, '../../..') });
    child.on('exit', () => resolve());
  });

  const wal = new WALManager({ dbPath: dbFile });
  const analysis = analyzeCrashState(wal);

  assert.equal(analysis.unknown.length, 1);
  assert.equal(analysis.unknown[0].classification, 'EXECUTION_UNKNOWN');

  const report = reconcileTasks(wal);
  assert.equal(report.haltedCount, 1);
  assert.deepEqual(report.ambiguousTasks, ['t_crash_2']);

  const task = wal.getTask('t_crash_2');
  assert.equal(task.state, 'AMBIGUOUS_STATE', 'Task must transition strictly to AMBIGUOUS_STATE');

  const att = wal.getStepAttempts('s_crash_2')[0];
  assert.equal(att.resolution, 'OPERATOR_HALTED');

  wal.close();
});

// =============================================================================
// 7. Atomic Recovery-Decision and Retry Transaction
// =============================================================================
test('Atomic Recovery - Idempotent in-flight retry atomically spawns attempt N+1 with INTENT event', () => {
  const dbFile = getTempDbFile('atomic_retry');
  const wal = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal, 't_retry', 'read file idempotent');
  wal.recordStep('t_retry', 's_retry', 0, 'read_file');
  const att1 = wal.createAttempt('t_retry', 's_retry', 'read_file', { path: 'data.txt' }, {
    recoveryClass: 'READ_ONLY',
    recoveryStrategy: 'RETRY'
  });
  wal.commitExecute(att1.attempt_id);

  // Run reconciliation
  const report = reconcileTasks(wal);
  assert.equal(report.retriedCount, 1);

  // Verify attempt 1 was resolved
  const att1Updated = wal.getAttempt(att1.attempt_id);
  assert.equal(att1Updated.classification, 'EXECUTION_UNKNOWN');
  assert.equal(att1Updated.resolution, 'RETRY_NEW_ATTEMPT');

  // Verify attempt 2 was created in INTENT phase
  const allAttempts = wal.getStepAttempts('s_retry');
  assert.equal(allAttempts.length, 2);
  const att2 = allAttempts[1];
  assert.equal(att2.attempt_number, 2);
  assert.equal(att2.execution_phase, 'INTENT');
  assert.equal(att2.outcome, 'NONE');

  // Verify INTENT event exists for attempt 2
  const att2Events = wal.getAttemptEvents(att2.attempt_id);
  assert.equal(att2Events.length, 1);
  assert.equal(att2Events[0].event_type, 'INTENT');

  wal.close();
});

test('Recovery Restart Idempotency - Running recovery multiple times produces identical state', () => {
  const dbFile = getTempDbFile('restart_idempotency');
  const wal = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal, 't_idem', 'idempotent restart');
  wal.recordStep('t_idem', 's_idem', 0, 'read_file');
  const att = wal.createAttempt('t_idem', 's_idem', 'read_file', {}, {
    recoveryStrategy: 'AMBIGUOUS'
  });
  wal.commitExecute(att.attempt_id);

  // First recovery run
  const report1 = reconcileTasks(wal);
  assert.equal(report1.haltedCount, 1);

  // Second recovery run (simulating supervisor reboot)
  const report2 = reconcileTasks(wal);
  assert.equal(report2.incompleteCount, 0, 'Already resolved attempts must not be re-processed');
  assert.equal(report2.retriedCount, 0);
  assert.equal(report2.haltedCount, 0);

  const attempts = wal.getStepAttempts('s_idem');
  assert.equal(attempts.length, 1, 'Zero duplicate attempts generated');

  wal.close();
});

// =============================================================================
// 8. Adversarial Concurrency (Races on Execution and Recovery)
// =============================================================================
test('Concurrency - Competing commitExecute calls on same attempt: exactly one succeeds', () => {
  const dbFile = getTempDbFile('race_execute');
  const wal = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal, 't_race', 'race test');
  wal.recordStep('t_race', 's_race', 0, 'shell');
  const att = wal.createAttempt('t_race', 's_race', 'shell', {});

  // First commit succeeds
  const res1 = wal.commitExecute(att.attempt_id);
  assert.equal(res1.execution_phase, 'EXECUTE');

  // Second concurrent commit fails closed
  assert.throws(() => {
    wal.commitExecute(att.attempt_id);
  }, /Cannot commit EXECUTE for attempt/);

  wal.close();
});

// =============================================================================
// 9. Malformed WAL and RECOVERY_CORRUPTION Posture
// =============================================================================
test('Corruption Posture - Corrupted records trip RECOVERY_CORRUPTION and fail closed', () => {
  const dbFile = getTempDbFile('corruption_test');
  const wal = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal, 't_corrupt', 'corrupt test');
  wal.recordStep('t_corrupt', 's_corrupt', 0, 'shell');
  const att = wal.createAttempt('t_corrupt', 's_corrupt', 'shell', {});

  // Directly tamper with database foreign keys or inject orphaned event
  wal.db.exec('PRAGMA foreign_keys = OFF;');
  wal.db.prepare(`
    INSERT INTO wal_events (attempt_id, event_type, payload, timestamp)
    VALUES ('non_existent_att_id', 'INTENT', '{}', '2026-09-04T00:00:00.000Z')
  `).run();
  wal.db.exec('PRAGMA foreign_keys = ON;');

  // Recovery must fail closed with RecoveryCorruptionError
  assert.throws(() => {
    reconcileTasks(wal);
  }, RecoveryCorruptionError);

  wal.close();
});

// =============================================================================
// 10. AST Capability Boundary Scan
// =============================================================================
test('AST Capability Boundary - Asserts zero unapproved side-effect imports outside capabilities/', () => {
  const agentDir = path.resolve(__dirname, '../agent');
  const files = [];

  function walk(dir) {
    for (const item of fs.readdirSync(dir)) {
      const full = path.join(dir, item);
      if (fs.statSync(full).isDirectory()) {
        walk(full);
      } else if (item.endsWith('.cjs')) {
        files.push(full);
      }
    }
  }
  walk(agentDir);

  const forbiddenPatterns = [
    /require\(['"](?:node:)?child_process['"]\)/,
    /require\(['"]node:child_process['"]\)/,
    /child_process\.(?:exec|spawn|execFile)/,
    /\bfetch\(/,
    /http\.request\(/,
    /https\.request\(/
  ];

  const approvedCapabilityDir = path.resolve(agentDir, 'runtime', 'capabilities');

  for (const file of files) {
    const isApprovedCapability = file.startsWith(approvedCapabilityDir);
    if (isApprovedCapability) {
      continue; // Approved executor modules
    }

    const content = fs.readFileSync(file, 'utf8');
    for (const pattern of forbiddenPatterns) {
      const match = pattern.exec(content);
      assert.equal(
        match,
        null,
        `Capability boundary violation: File '${path.relative(agentDir, file)}' directly accesses external side-effect API '${pattern.source}'. Must route through capabilities/!`
      );
    }
  }
});

// =============================================================================
// 11. Task State Machine Transition Guards
// =============================================================================
test('Task State Guard - Illegal state update in WALManager throws IllegalStateTransitionError', () => {
  const dbFile = getTempDbFile('task_state_guard');
  const wal = new WALManager({ dbPath: dbFile });

  // Defect 3: New task cannot be created directly in terminal state COMPLETED
  assert.throws(() => {
    wal.recordTask({ id: 't_term_fail', goal: 'terminal task', state: 'COMPLETED' });
  }, /New tasks must start in 'CREATED' state/);

  // Legal transition path to COMPLETED
  wal.recordTask({ id: 't_term', goal: 'terminal task', state: 'CREATED' });
  wal.updateTaskState('t_term', 'READY');
  wal.updateTaskState('t_term', 'RUNNING');
  wal.updateTaskState('t_term', 'COMPLETED');

  // Moving from terminal COMPLETED to RECOVERING is illegal in Phase 2 TaskStateMachine
  assert.throws(() => {
    wal.updateTaskState('t_term', 'RECOVERING');
  }, IllegalStateTransitionError);

  wal.close();
});

// =============================================================================
// 12. V1 Runtime Isolation Boundary
// =============================================================================
test('Isolation Boundary - Requiring agent/index.cjs under FRIDAY_RUNTIME=v1 throws RuntimeIsolationError', async () => {
  const script = `
    try {
      require('./resources/app/agent/index.cjs');
      console.log(JSON.stringify({ loaded: true }));
    } catch (err) {
      console.log(JSON.stringify({ loaded: false, code: err.code, name: err.name }));
    }
  `;

  const appRoot = path.resolve(__dirname, '../../..');
  const result = await new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      ['-e', script],
      { cwd: appRoot, env: { ...process.env, FRIDAY_RUNTIME: 'v1' } },
      (error, stdout, stderr) => {
        if (error) return reject(error);
        resolve(JSON.parse(stdout.trim()));
      }
    );
  });

  assert.equal(result.loaded, false);
  assert.equal(result.code, 'ERR_RUNTIME_ISOLATION');
});

// =============================================================================
// 13. Defect 1 Regression: Cancellation Linearization (Single-Txn Lock Order)
// =============================================================================
test('Defect 1 Regression - commitExecuteWithCancellationCheck atomically cancels before execution', () => {
  const dbFile = getTempDbFile('defect1_cancel');
  const wal = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal, 't_d1_cancel', 'defect 1 cancellation test');
  wal.recordStep('t_d1_cancel', 's_d1_1', 0, 'read_file');
  const att = wal.createAttempt('t_d1_cancel', 's_d1_1', 'read_file', { path: 'secret.txt' });

  // Pre-cancelled token
  const cts = new CancellationTokenSource();
  cts.cancel('Pre-execution cancellation requested');

  // Call the single-transaction linearization method
  const result = wal.commitExecuteWithCancellationCheck(att.attempt_id, cts.token);
  assert.equal(result.cancelled, true, 'Linearization must detect cancellation and return cancelled: true');

  // Verify attempt state in database
  const attInDb = wal.getAttempt(att.attempt_id);
  assert.equal(attInDb.execution_phase, 'INTENT', 'Phase remains INTENT (never reached EXECUTE)');
  assert.equal(attInDb.outcome, 'CANCELLED');
  assert.equal(attInDb.classification, 'EXECUTION_NOT_RUN');
  assert.equal(attInDb.resolution, 'CANCELLED_BEFORE_EXECUTION');

  // Verify event ledger: exactly INTENT and CANCELLED, zero EXECUTE
  const events = wal.getAttemptEvents(att.attempt_id);
  assert.equal(events.length, 2);
  assert.equal(events[0].event_type, 'INTENT');
  assert.equal(events[1].event_type, 'CANCELLED');
  assert.ok(!events.some(e => e.event_type === 'EXECUTE'), 'EXECUTE event must never be recorded for pre-cancelled action');

  // Re-calling commitExecute must fail closed
  assert.throws(() => {
    wal.commitExecute(att.attempt_id);
  }, /attempt is not in INTENT phase or has been cancelled/);

  wal.close();
});

test('Defect 1 Regression - commitExecuteWithCancellationCheck commits EXECUTE when token is uncancelled', () => {
  const dbFile = getTempDbFile('defect1_execute');
  const wal = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal, 't_d1_exec', 'defect 1 execute test');
  wal.recordStep('t_d1_exec', 's_d1_2', 0, 'read_file');
  const att = wal.createAttempt('t_d1_exec', 's_d1_2', 'read_file', { path: 'allowed.txt' });

  // Active (uncancelled) token
  const cts = new CancellationTokenSource();
  const result = wal.commitExecuteWithCancellationCheck(att.attempt_id, cts.token);

  assert.equal(result.cancelled, false);
  assert.equal(result.attempt.execution_phase, 'EXECUTE');

  // Late cancellation: after EXECUTE commits, cancelling token cannot reclassify attempt as NOT_RUN
  cts.cancel('Late cancellation after execute');
  const attAfterLateCancel = wal.getAttempt(att.attempt_id);
  assert.equal(attAfterLateCancel.execution_phase, 'EXECUTE', 'Late cancellation cannot rollback EXECUTE phase');

  // Acknowledging late cancellation must classify as EXECUTION_CONFIRMED (per 4D state tuple rules)
  wal.commitAck(att.attempt_id, { status: 'CANCELLED' });
  const attAck = wal.getAttempt(att.attempt_id);
  assert.equal(attAck.execution_phase, 'ACK');
  assert.equal(attAck.outcome, 'CANCELLED');
  assert.equal(attAck.classification, 'EXECUTION_CONFIRMED', 'Cancelled after EXECUTE must be EXECUTION_CONFIRMED');

  wal.close();
});

test('Defect 1 Regression - ExecutionGate dispatchAction throws OperationCancelledError without dispatching', async () => {
  const dbFile = getTempDbFile('defect1_gate');
  const wal = new WALManager({ dbPath: dbFile });
  const gate = new ExecutionGate(wal);

  recordRunningTask(wal, 't_d1_gate', 'defect 1 gate test');
  wal.recordStep('t_d1_gate', 's_d1_gate', 0, 'read_file');

  const cts = new CancellationTokenSource();
  cts.cancel('Explicit pre-dispatch abort');

  let actionExecuted = false;
  await assert.rejects(
    async () => {
      await gate.dispatchAction('t_d1_gate', 's_d1_gate', 'read_file', { path: 'file.txt' }, async () => {
        actionExecuted = true;
        return { success: true };
      }, { approved: true }, cts.token);
    },
    (err) => {
      assert.equal(err instanceof OperationCancelledError, true);
      assert.ok(err.message.includes('Operation cancelled before dispatch'));
      return true;
    }
  );

  assert.equal(actionExecuted, false, 'Action callback must never be executed');
  wal.close();
});

// =============================================================================
// 14. Defect 2: Universal Persistence Redaction (9-Sink Raw SQL Audit)
// =============================================================================
test('Defect 2 Regression - Raw SQLite queries verify zero secret leakage across all 9 persistence sinks', () => {
  const dbFile = getTempDbFile('defect2_redaction');
  const wal = new WALManager({ dbPath: dbFile });

  const RAW_SECRETS = [
    'AIzaSyB_SINK1_SECRET_KEY_1234567890',
    'SINK2_PASSWORD_xyz987',
    'SINK3_ACTION_BEARER_TOKEN_VALUE',
    'AIzaSyC_SINK4_ATT_ACTION_1234567890',
    'SINK5_PARAMS_VALUE_12345',
    'SINK6_OUTCOME_SECRET_VALUE',
    'AIzaSyD_SINK7_ERROR_123456789012345',
    'SINK8_REASON_SECRET_BEARER_TOKEN'
  ];

  // Sink 1 & 2: wal_tasks.goal and wal_tasks.metadata
  wal.recordTask({
    id: 't_leak_test',
    goal: `Task goal with secret ${RAW_SECRETS[0]}`,
    state: 'CREATED',
    metadata: {
      password: RAW_SECRETS[1],
      api_key: RAW_SECRETS[0]
    }
  });
  wal.updateTaskState('t_leak_test', 'READY');
  wal.updateTaskState('t_leak_test', 'RUNNING');

  // Sink 3: wal_steps.action
  wal.recordStep('t_leak_test', 's_leak_1', 0, `shell_with_Bearer ${RAW_SECRETS[2]}`);

  // Sink 4 & 5: wal_attempts.action and wal_attempts.params
  const att = wal.createAttempt(
    't_leak_test',
    's_leak_1',
    `tool_action_${RAW_SECRETS[3]}`,
    {
      secret_token: RAW_SECRETS[4],
      auth_bearer: `Bearer ${RAW_SECRETS[2]}`
    }
  );

  wal.commitExecute(att.attempt_id);

  // Sink 8: wal_attempts.classification_reason (updated while in EXECUTE phase, before terminal ACK)
  wal.db.prepare(`
    UPDATE wal_attempts
    SET classification_reason = ?
    WHERE attempt_id = ?
  `).run(safeSerializeAndRedact({ reason: `Recovery reason with Bearer ${RAW_SECRETS[7]}` }), att.attempt_id);

  // Sink 6 & 7: wal_attempts.outcome_payload and wal_attempts.error_details (via commitAck)
  wal.commitAck(att.attempt_id, {
    status: 'FAILED',
    result: { password: RAW_SECRETS[5] },
    error: {
      name: 'CustomError',
      message: `Failure with leaked key ${RAW_SECRETS[6]}`,
      stack: `Error at line 1: ${RAW_SECRETS[6]}`
    }
  });

  // Sink 9: wal_events.payload
  wal.db.prepare(`
    INSERT INTO wal_events (attempt_id, event_type, payload, timestamp)
    VALUES (?, 'RECOVERY_CLASSIFIED', ?, ?)
  `).run(att.attempt_id, safeSerializeAndRedact({ note: `Event note containing Bearer ${RAW_SECRETS[7]}` }), new Date().toISOString());

  // Raw SQLite Table Scans
  const taskRows = wal.db.prepare('SELECT * FROM wal_tasks').all();
  const stepRows = wal.db.prepare('SELECT * FROM wal_steps').all();
  const attemptRows = wal.db.prepare('SELECT * FROM wal_attempts').all();
  const eventRows = wal.db.prepare('SELECT * FROM wal_events').all();

  const allDbText = [
    JSON.stringify(taskRows),
    JSON.stringify(stepRows),
    JSON.stringify(attemptRows),
    JSON.stringify(eventRows)
  ].join('\n');

  for (const secret of RAW_SECRETS) {
    assert.equal(
      allDbText.includes(secret),
      false,
      `Defect 2 Redaction Failure: Raw SQLite storage contains unredacted secret '${secret}'!`
    );
  }

  wal.close();
});

// =============================================================================
// 15. Defect 3: TaskStateMachine Sole Authority (Zero Bypass)
// =============================================================================
test('Defect 3 Regression - recordTask rejects initial states other than CREATED', () => {
  const dbFile = getTempDbFile('defect3_init_states');
  const wal = new WALManager({ dbPath: dbFile });

  const nonCreatedStates = Object.values(TASK_STATES).filter(s => s !== 'CREATED');

  for (const st of nonCreatedStates) {
    assert.throws(
      () => {
        wal.recordTask({ id: `task_init_${st}`, goal: 'test', state: st });
      },
      (err) => {
        assert.ok(
          err.message.includes("New tasks must start in 'CREATED' state"),
          `Expected rejection of state '${st}' but got: ${err.message}`
        );
        return true;
      }
    );
  }

  wal.close();
});

test('Defect 3 Regression - recordTask on existing task adheres to TaskStateMachine transitions', () => {
  const dbFile = getTempDbFile('defect3_transitions');
  const wal = new WALManager({ dbPath: dbFile });

  // 1. Initial creation must be CREATED
  wal.recordTask({ id: 't_matrix', goal: 'matrix test', state: 'CREATED' });

  // 2. Illegal direct transition: CREATED -> COMPLETED
  assert.throws(() => {
    wal.recordTask({ id: 't_matrix', goal: 'matrix test', state: 'COMPLETED' });
  }, IllegalStateTransitionError);

  // 3. Legal transition: CREATED -> READY
  wal.recordTask({ id: 't_matrix', goal: 'matrix test', state: 'READY' });
  assert.equal(wal.getTask('t_matrix').state, 'READY');

  // 4. Illegal transition: READY -> AMBIGUOUS_STATE
  assert.throws(() => {
    wal.recordTask({ id: 't_matrix', goal: 'matrix test', state: 'AMBIGUOUS_STATE' });
  }, IllegalStateTransitionError);

  // 5. Legal transition: READY -> RUNNING
  wal.recordTask({ id: 't_matrix', goal: 'matrix test', state: 'RUNNING' });
  assert.equal(wal.getTask('t_matrix').state, 'RUNNING');

  // 6. Legal transition: RUNNING -> COMPLETED (terminal)
  wal.recordTask({ id: 't_matrix', goal: 'matrix test', state: 'COMPLETED' });
  assert.equal(wal.getTask('t_matrix').state, 'COMPLETED');

  // 7. Terminal immutability: COMPLETED -> any other state fails
  assert.throws(() => {
    wal.recordTask({ id: 't_matrix', goal: 'matrix test', state: 'READY' });
  }, IllegalStateTransitionError);

  wal.close();
});

test('Defect 3 Regression - Terminal task states cannot be modified via updateTaskState', () => {
  const dbFile = getTempDbFile('defect3_terminal');
  const wal = new WALManager({ dbPath: dbFile });

  // Create task and transition to FAILED
  wal.recordTask({ id: 't_failed', goal: 'fail test', state: 'CREATED' });
  wal.updateTaskState('t_failed', 'READY');
  wal.updateTaskState('t_failed', 'RUNNING');
  wal.updateTaskState('t_failed', 'FAILED');

  assert.throws(() => {
    wal.updateTaskState('t_failed', 'RECOVERING');
  }, IllegalStateTransitionError);

  // Create task and transition to CANCELLED
  wal.recordTask({ id: 't_cancelled', goal: 'cancel test', state: 'CREATED' });
  wal.updateTaskState('t_cancelled', 'CANCELLED');

  assert.throws(() => {
    wal.updateTaskState('t_cancelled', 'READY');
  }, IllegalStateTransitionError);

  wal.close();
});

// =============================================================================
// 16. Defect 4: Recovery TOCTOU Elimination (Atomic Conditionals)
// =============================================================================
test('Defect 4 Regression - reconcileTasks executes atomic conditional UPDATE under BEGIN IMMEDIATE', () => {
  const dbFile = getTempDbFile('defect4_toctou_reconcile');
  const wal = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal, 't_d4_rec', 'reconcile toctou');
  wal.recordStep('t_d4_rec', 's_d4_rec', 0, 'write_file');
  const att = wal.createAttempt('t_d4_rec', 's_d4_rec', 'write_file', {}, {
    recoveryClass: 'NON_IDEMPOTENT',
    recoveryStrategy: 'AMBIGUOUS'
  });
  wal.commitExecute(att.attempt_id);

  // Reconcile tasks runs inside BEGIN IMMEDIATE with expected-state matching
  const report = reconcileTasks(wal);
  assert.equal(report.haltedCount, 1);
  assert.equal(report.ambiguousTasks.length, 1);

  // Verify task transitioned safely to AMBIGUOUS_STATE
  const task = wal.getTask('t_d4_rec');
  assert.equal(task.state, 'AMBIGUOUS_STATE');

  // Verify second run is a no-op (idempotent, no TOCTOU clobbering)
  const report2 = reconcileTasks(wal);
  assert.equal(report2.haltedCount, 0);

  wal.close();
});

test('Defect 4 Regression - executeAtomicRetryDecision enforces conditional UPDATE and atomicity under transaction', () => {
  const dbFile = getTempDbFile('defect4_retry_decision');
  const wal = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal, 't_d4_retry', 'retry toctou');
  wal.recordStep('t_d4_retry', 's_d4_retry', 0, 'read_file');
  const att = wal.createAttempt('t_d4_retry', 's_d4_retry', 'read_file', { path: 'info.txt' }, {
    recoveryClass: 'READ_ONLY',
    recoveryStrategy: 'RETRY'
  });
  wal.commitExecute(att.attempt_id);

  const nextAttemptId = executeAtomicRetryDecision(wal.db, att);
  assert.ok(nextAttemptId, 'Retry decision must generate nextAttemptId');

  // Verify task was updated to RECOVERING under transaction lock
  const task = wal.getTask('t_d4_retry');
  assert.equal(task.state, 'RECOVERING');

  // Verify old attempt marked RETRY_NEW_ATTEMPT
  const oldAtt = wal.getAttempt(att.attempt_id);
  assert.equal(oldAtt.classification, 'EXECUTION_UNKNOWN');
  assert.equal(oldAtt.resolution, 'RETRY_NEW_ATTEMPT');

  // Verify new attempt is in INTENT phase
  const newAtt = wal.getAttempt(nextAttemptId);
  assert.equal(newAtt.execution_phase, 'INTENT');
  assert.equal(newAtt.attempt_number, 2);

  wal.close();
});

// =============================================================================
// 17. Defect 5: Event-Ledger Cardinality and Semantic Integrity (Triggers & Indices)
// =============================================================================
test('Defect 5 Regression - Partial UNIQUE index strictly rejects duplicate lifecycle events', () => {
  const dbFile = getTempDbFile('defect5_unique_index');
  const wal = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal, 't_d5', 'defect 5 test');
  wal.recordStep('t_d5', 's_d5', 0, 'shell');
  const att = wal.createAttempt('t_d5', 's_d5', 'shell', {});

  // Attempt is in INTENT (1 INTENT event already exists)
  // Attempting duplicate INTENT must fail with UNIQUE constraint or cardinality trigger
  assert.throws(() => {
    wal.db.prepare(`
      INSERT INTO wal_events (attempt_id, event_type, payload, timestamp)
      VALUES (?, 'INTENT', '{}', ?)
    `).run(att.attempt_id, new Date().toISOString());
  }, /(UNIQUE constraint failed|Event cardinality violation)/);

  // Transition to EXECUTE (inserts 1 EXECUTE event)
  wal.commitExecute(att.attempt_id);

  // Attempting duplicate EXECUTE must fail
  assert.throws(() => {
    wal.db.prepare(`
      INSERT INTO wal_events (attempt_id, event_type, payload, timestamp)
      VALUES (?, 'EXECUTE', '{}', ?)
    `).run(att.attempt_id, new Date().toISOString());
  }, /(UNIQUE constraint failed|Event cardinality violation)/);

  // Transition to ACK (inserts 1 ACK event)
  wal.commitAck(att.attempt_id, { status: 'SUCCEEDED' });

  // Attempting duplicate ACK must fail
  assert.throws(() => {
    wal.db.prepare(`
      INSERT INTO wal_events (attempt_id, event_type, payload, timestamp)
      VALUES (?, 'ACK', '{}', ?)
    `).run(att.attempt_id, new Date().toISOString());
  }, /(UNIQUE constraint failed|Event cardinality violation)/);

  wal.close();
});

test('Defect 5 Regression - Trigger trg_enforce_event_lifecycle_order rejects out-of-order event insertion', () => {
  const dbFile = getTempDbFile('defect5_lifecycle_order');
  const wal = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal, 't_d5_order', 'order test');
  wal.recordStep('t_d5_order', 's_d5_order', 0, 'shell');
  const att = wal.createAttempt('t_d5_order', 's_d5_order', 'shell', {});

  // Attempting to insert ACK event directly while in INTENT phase fails triggers
  assert.throws(() => {
    wal.db.prepare(`
      INSERT INTO wal_events (attempt_id, event_type, payload, timestamp)
      VALUES (?, 'ACK', '{}', ?)
    `).run(att.attempt_id, new Date().toISOString());
  }, /Event (consistency|lifecycle) violation/);

  wal.close();
});

test('Defect 5 Regression - validateDatabaseSemantics detects corrupt ledger cardinality', () => {
  const dbFile = getTempDbFile('defect5_semantics');
  const wal = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal, 't_d5_sem', 'semantics test');
  wal.recordStep('t_d5_sem', 's_d5_sem', 0, 'shell');
  const att = wal.createAttempt('t_d5_sem', 's_d5_sem', 'shell', {});

  // Legally transition attempt to EXECUTE phase directly on wal_attempts
  // while bypassing wal_events (simulating SQLite ledger desync corruption)
  wal.db.prepare(`
    UPDATE wal_attempts
    SET execution_phase = 'EXECUTE'
    WHERE attempt_id = ?
  `).run(att.attempt_id);

  // wal_attempts is in EXECUTE phase, but wal_events only has 1 INTENT event (0 EXECUTE events)
  // Stage 5 of validateDatabaseSemantics MUST catch this mismatch and fail closed
  assert.throws(() => {
    validateDatabaseSemantics(wal.db);
  }, (err) => {
    assert.equal(err instanceof RecoveryCorruptionError, true);
    assert.ok(err.message.includes('is in EXECUTE phase but has no EXECUTE event'));
    return true;
  });

  wal.close();
});

// =============================================================================
// 18. Defect 1: Deterministic Race Tests (Linearization Order & Serialization)
// =============================================================================
test('Defect 1 Deterministic Race - Competing SQLite writer wins cancel before EXECUTE commit', () => {
  const dbFile = getTempDbFile('d1_race_cancel_wins');
  const wal1 = new WALManager({ dbPath: dbFile });
  const wal2 = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal1, 't_d1_r1', 'race cancel wins');
  wal1.recordStep('t_d1_r1', 's_d1_r1', 0, 'network_call');
  const att = wal1.createAttempt('t_d1_r1', 's_d1_r1', 'network_call', {});

  // Competing writer (wal2) acquires BEGIN IMMEDIATE and commits cancellation first
  const cancelWon = wal2.linearizeCancellation(att.attempt_id, 'Worker 2 cancelled before dispatch');
  assert.equal(cancelWon, true, 'Competing cancellation must succeed');

  // Dispatch thread (wal1) attempts commitExecuteWithCancellationCheck with active (uncancelled) token
  const cts = new CancellationTokenSource();
  assert.throws(
    () => {
      wal1.commitExecuteWithCancellationCheck(att.attempt_id, cts.token);
    },
    (err) => {
      assert.ok(
        err.message.includes('attempt is not in INTENT phase or has been cancelled'),
        `Expected cancellation rejection but got: ${err.message}`
      );
      return true;
    }
  );

  // Authoritative database verification: attempt is strictly CANCELLED_BEFORE_EXECUTION
  const attFinal = wal1.getAttempt(att.attempt_id);
  assert.equal(attFinal.execution_phase, 'INTENT');
  assert.equal(attFinal.outcome, 'CANCELLED');
  assert.equal(attFinal.classification, 'EXECUTION_NOT_RUN');
  assert.equal(attFinal.resolution, 'CANCELLED_BEFORE_EXECUTION');

  // Event ledger contains INTENT and CANCELLED, zero EXECUTE
  const events = wal1.getAttemptEvents(att.attempt_id);
  assert.equal(events.length, 2);
  assert.equal(events[0].event_type, 'INTENT');
  assert.equal(events[1].event_type, 'CANCELLED');

  wal1.close();
  wal2.close();
});

test('Defect 1 Deterministic Race - EXECUTE commit wins before competing SQLite cancel attempt', () => {
  const dbFile = getTempDbFile('d1_race_exec_wins');
  const wal1 = new WALManager({ dbPath: dbFile });
  const wal2 = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal1, 't_d1_r2', 'race exec wins');
  wal1.recordStep('t_d1_r2', 's_d1_r2', 0, 'network_call');
  const att = wal1.createAttempt('t_d1_r2', 's_d1_r2', 'network_call', {});

  // Dispatch thread (wal1) commits EXECUTE first under BEGIN IMMEDIATE
  const cts = new CancellationTokenSource();
  const execResult = wal1.commitExecuteWithCancellationCheck(att.attempt_id, cts.token);
  assert.equal(execResult.cancelled, false);
  assert.equal(execResult.attempt.execution_phase, 'EXECUTE');

  // Competing writer (wal2) subsequently attempts cancellation
  const cancelResult = wal2.linearizeCancellation(att.attempt_id, 'Late cancel attempt');
  assert.equal(cancelResult, false, 'Cancellation must be rejected once EXECUTE is committed');

  // Authoritative database verification: attempt remains in EXECUTE phase
  const attFinal = wal1.getAttempt(att.attempt_id);
  assert.equal(attFinal.execution_phase, 'EXECUTE');
  assert.equal(attFinal.outcome, 'NONE');

  // Event ledger has INTENT and EXECUTE, zero CANCELLED
  const events = wal1.getAttemptEvents(att.attempt_id);
  assert.equal(events.length, 2);
  assert.equal(events[0].event_type, 'INTENT');
  assert.equal(events[1].event_type, 'EXECUTE');

  wal1.close();
  wal2.close();
});

test('Defect 1 Deterministic Race - Cancellation dynamic observation inside BEGIN IMMEDIATE barrier', () => {
  const dbFile = getTempDbFile('d1_dynamic_token');
  const wal = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal, 't_d1_r3', 'dynamic token race');
  wal.recordStep('t_d1_r3', 's_d1_r3', 0, 'read_file');
  const att = wal.createAttempt('t_d1_r3', 's_d1_r3', 'read_file', {});

  // Dynamic token whose getter transitions to cancelled upon first inspection
  let observedCount = 0;
  const dynamicToken = {
    get isCancellationRequested() {
      observedCount++;
      return true; // Cancelled at observation barrier
    },
    reason: 'Dynamic barrier cancellation triggered'
  };

  const res = wal.commitExecuteWithCancellationCheck(att.attempt_id, dynamicToken);
  assert.equal(res.cancelled, true);
  assert.ok(observedCount >= 1, 'Token must have been observed under write lock');

  const attFinal = wal.getAttempt(att.attempt_id);
  assert.equal(attFinal.execution_phase, 'INTENT');
  assert.equal(attFinal.classification, 'EXECUTION_NOT_RUN');
  assert.equal(attFinal.resolution, 'CANCELLED_BEFORE_EXECUTION');

  wal.close();
});

test('Defect 1 Deterministic Race - Late cancellation arriving after EXECUTE commit authorizes dispatch and confirms execution', async () => {
  const dbFile = getTempDbFile('d1_late_cancel_gate');
  const wal = new WALManager({ dbPath: dbFile });
  const gate = new ExecutionGate(wal);

  recordRunningTask(wal, 't_d1_r4', 'late cancel gate');
  wal.recordStep('t_d1_r4', 's_d1_r4', 0, 'compute');

  const cts = new CancellationTokenSource();
  let executed = false;

  const result = await gate.dispatchAction(
    't_d1_r4',
    's_d1_r4',
    'compute',
    {},
    async () => {
      executed = true;
      // Cancellation arrives while external executor is physically running
      cts.cancel('Interrupted while executing');
      return { partial: true };
    },
    { approved: true },
    cts.token
  );

  assert.equal(executed, true, 'Execution callback must have executed');
  assert.deepEqual(result, { partial: true });

  // Verify attempt is marked CANCELLED but classified as EXECUTION_CONFIRMED (never EXECUTION_NOT_RUN)
  const attFinal = wal.getStepAttempts('s_d1_r4')[0];
  assert.equal(attFinal.execution_phase, 'ACK');
  assert.equal(attFinal.outcome, 'CANCELLED');
  assert.equal(attFinal.classification, 'EXECUTION_CONFIRMED');

  wal.close();
});

// =============================================================================
// 19. Defect 4: Deterministic Competing-Writer Tests (Stale Validation Cannot Commit)
// =============================================================================
test('Defect 4 Deterministic Race - Competing writer resolves attempt before reconcileTasks commit', () => {
  const dbFile = getTempDbFile('d4_competing_reconcile_att');
  const wal1 = new WALManager({ dbPath: dbFile });
  const wal2 = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal1, 't_d4_cw1', 'competing reconcile att');
  wal1.recordStep('t_d4_cw1', 's_d4_cw1', 0, 'shell');
  const att = wal1.createAttempt('t_d4_cw1', 's_d4_cw1', 'shell', {});

  // wal1 observes incomplete attempts while resolution is 'UNRESOLVED'
  const incompleteBefore = wal1.getIncompleteAttempts().filter(a => a.resolution === 'UNRESOLVED');
  assert.equal(incompleteBefore.length, 1);

  // Competing writer (wal2) mutates attempt resolution to OPERATOR_HALTED first
  const now = new Date().toISOString();
  const updateRes = wal2.db.prepare(`
    UPDATE wal_attempts
    SET classification = 'EXECUTION_NOT_RUN',
        resolution = 'OPERATOR_HALTED',
        classified_at = ?,
        resolved_at = ?
    WHERE attempt_id = ? AND resolution = 'UNRESOLVED'
  `).run(now, now, att.attempt_id);
  assert.equal(updateRes.changes, 1);

  wal2.db.prepare(`
    INSERT INTO wal_events (attempt_id, event_type, payload, timestamp)
    VALUES (?, 'RECOVERY_CLASSIFIED', ?, ?)
  `).run(att.attempt_id, safeSerializeAndRedact({ classification: 'EXECUTION_NOT_RUN' }), now);
  wal2.db.prepare(`
    INSERT INTO wal_events (attempt_id, event_type, payload, timestamp)
    VALUES (?, 'RECOVERY_RESOLVED', ?, ?)
  `).run(att.attempt_id, safeSerializeAndRedact({ resolution: 'OPERATOR_HALTED' }), now);

  // Now wal1 runs reconcileTasks. Because the attempt is already resolved,
  // conditional UPDATE finds changes === 0 and skips without clobbering.
  const report = reconcileTasks(wal1);
  assert.equal(report.notRunCount, 0, 'Reconcile must skip concurrently resolved attempt');

  // Verify attempt has wal2's timestamp and no duplicate events exist
  const events = wal1.getAttemptEvents(att.attempt_id);
  const resolvedEvents = events.filter(e => e.event_type === 'RECOVERY_RESOLVED');
  assert.equal(resolvedEvents.length, 1, 'Exactly one RECOVERY_RESOLVED event must exist');

  wal1.close();
  wal2.close();
});

test('Defect 4 Deterministic Race - Competing writer mutates task state before reconcileTasks task halting', () => {
  const dbFile = getTempDbFile('d4_competing_reconcile_task');
  const wal1 = new WALManager({ dbPath: dbFile });
  const wal2 = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal1, 't_d4_cw2', 'competing reconcile task');
  wal1.recordStep('t_d4_cw2', 's_d4_cw2', 0, 'rm_rf');
  const att = wal1.createAttempt('t_d4_cw2', 's_d4_cw2', 'rm_rf', {}, {
    recoveryClass: 'NON_IDEMPOTENT',
    recoveryStrategy: 'AMBIGUOUS'
  });
  wal1.commitExecute(att.attempt_id);

  // Competing writer (wal2) terminates task to CANCELLED concurrently
  wal2.updateTaskState('t_d4_cw2', 'CANCELLED');
  assert.equal(wal2.getTask('t_d4_cw2').state, 'CANCELLED');

  // Now reconcileTasks on wal1 runs.
  // When attempting to transition task to AMBIGUOUS_STATE, TaskStateMachine
  // rejects CANCELLED -> AMBIGUOUS_STATE transition, rolling back the transaction.
  assert.throws(
    () => {
      reconcileTasks(wal1);
    },
    (err) => {
      assert.ok(
        err.message.includes('Terminal state') || err.message.includes('cannot be transitioned'),
        `Expected terminal state rejection but got: ${err.message}`
      );
      return true;
    }
  );

  // Verify task remains safely in CANCELLED state (not clobbered to AMBIGUOUS_STATE)
  assert.equal(wal1.getTask('t_d4_cw2').state, 'CANCELLED');

  wal1.close();
  wal2.close();
});

test('Defect 4 Deterministic Race - Competing writer resolves attempt before executeAtomicRetryDecision', () => {
  const dbFile = getTempDbFile('d4_competing_retry_att');
  const wal1 = new WALManager({ dbPath: dbFile });
  const wal2 = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal1, 't_d4_cw3', 'competing retry att');
  wal1.recordStep('t_d4_cw3', 's_d4_cw3', 0, 'fetch_data');
  const att = wal1.createAttempt('t_d4_cw3', 's_d4_cw3', 'fetch_data', {}, {
    recoveryClass: 'READ_ONLY',
    recoveryStrategy: 'RETRY'
  });
  wal1.commitExecute(att.attempt_id);

  // Worker 1 holds oldAttempt representation in memory
  const oldAttempt = wal1.getAttempt(att.attempt_id);

  // Competing writer (wal2) resolves oldAttempt to OPERATOR_HALTED first
  const now = new Date().toISOString();
  wal2.db.prepare(`
    UPDATE wal_attempts
    SET classification = 'EXECUTION_UNKNOWN',
        resolution = 'OPERATOR_HALTED',
        classified_at = ?,
        resolved_at = ?
    WHERE attempt_id = ? AND resolution = 'UNRESOLVED'
  `).run(now, now, att.attempt_id);

  // Worker 1 invokes executeAtomicRetryDecision
  // Conditional UPDATE WHERE resolution = 'UNRESOLVED' returns changes: 0 and aborts
  const nextId = executeAtomicRetryDecision(wal1.db, oldAttempt);
  assert.equal(nextId, null, 'Stale retry decision must return null and abort');

  // Verify no attempt 2 was created
  const attempts = wal1.getStepAttempts('s_d4_cw3');
  assert.equal(attempts.length, 1);

  wal1.close();
  wal2.close();
});

test('Defect 4 Deterministic Race - Competing writer mutates task to terminal before executeAtomicRetryDecision', () => {
  const dbFile = getTempDbFile('d4_competing_retry_task');
  const wal1 = new WALManager({ dbPath: dbFile });
  const wal2 = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal1, 't_d4_cw4', 'competing retry task');
  wal1.recordStep('t_d4_cw4', 's_d4_cw4', 0, 'fetch_data');
  const att = wal1.createAttempt('t_d4_cw4', 's_d4_cw4', 'fetch_data', {}, {
    recoveryClass: 'READ_ONLY',
    recoveryStrategy: 'RETRY'
  });
  wal1.commitExecute(att.attempt_id);

  const oldAttempt = wal1.getAttempt(att.attempt_id);

  // Competing writer terminates task to FAILED
  wal2.updateTaskState('t_d4_cw4', 'FAILED');

  // Worker 1 invokes executeAtomicRetryDecision: task is FAILED (terminal)
  // Transition FAILED -> RECOVERING is rejected by TaskStateMachine
  assert.throws(
    () => {
      executeAtomicRetryDecision(wal1.db, oldAttempt);
    },
    (err) => {
      assert.ok(
        err.message.includes('Terminal state') || err.message.includes('cannot be transitioned'),
        `Expected terminal transition failure but got: ${err.message}`
      );
      return true;
    }
  );

  // Verify transaction rolled back cleanly: oldAttempt is still UNRESOLVED, no attempt 2
  const attAfter = wal1.getAttempt(att.attempt_id);
  assert.equal(attAfter.resolution, 'UNRESOLVED');
  assert.equal(wal1.getStepAttempts('s_d4_cw4').length, 1);

  wal1.close();
  wal2.close();
});

// =============================================================================
// 20. Defect 5: Complete 14-Tuple <-> Event-Ledger Semantic Validation & Corruption
// =============================================================================
test('Defect 5 Regression - Explicit 14-tuple mapping covers all canonical 4D states with valid ledgers', () => {
  const dbFile = getTempDbFile('d5_all_14_tuples');
  const wal = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal, 't_d5_all', 'all 14 tuples');

  const now = new Date().toISOString();
  let counter = 1;

  for (const [tupleKey, rules] of Object.entries(CANONICAL_TUPLE_EVENT_RULES)) {
    const [phase, outcome, classification, resolution] = tupleKey.split(':');
    const attId = `att_canon_${counter}`;
    const stepId = `step_canon_${counter}`;
    const nextAttId = `att_canon_${counter}_next`;
    wal.recordStep('t_d5_all', stepId, counter, 'action_' + counter);

    // Lifecycle step 1: Attempt created in INTENT phase
    wal.db.prepare(`
      INSERT INTO wal_attempts (
        attempt_id, task_id, step_id, attempt_number, action, params,
        execution_phase, outcome, classification, resolution,
        tool_id, tool_version, policy_version, recovery_class, recovery_strategy,
        created_at, intent_at
      ) VALUES (?, 't_d5_all', ?, 1, 'action', '{}', 'INTENT', 'NONE', 'NONE', 'UNRESOLVED', 't1', '1.0', 'v2', 'READ_ONLY', 'RETRY', ?, ?)
    `).run(attId, stepId, now, now);

    // Always exactly 1 INTENT event
    wal.db.prepare(`
      INSERT INTO wal_events (attempt_id, event_type, payload, timestamp)
      VALUES (?, 'INTENT', ?, ?)
    `).run(attId, safeSerializeAndRedact({ intent: true }), now);

    // If pre-execution cancelled: CANCELLED event with valid payload
    if (rules.cancelled > 0) {
      wal.db.prepare(`
        INSERT INTO wal_events (attempt_id, event_type, payload, timestamp)
        VALUES (?, 'CANCELLED', ?, ?)
      `).run(attId, safeSerializeAndRedact({ classification: 'EXECUTION_NOT_RUN', reason: 'cancelled' }), now);
    }

    // If advanced to EXECUTE: transition attempt and insert EXECUTE event
    if (rules.execute > 0) {
      wal.db.prepare(`
        UPDATE wal_attempts SET execution_phase = 'EXECUTE' WHERE attempt_id = ?
      `).run(attId);

      wal.db.prepare(`
        INSERT INTO wal_events (attempt_id, event_type, payload, timestamp)
        VALUES (?, 'EXECUTE', ?, ?)
      `).run(attId, safeSerializeAndRedact({ executedAt: now }), now);
    }

    // If recovery classified: payload matches classification
    if (rules.classified > 0) {
      wal.db.prepare(`
        INSERT INTO wal_events (attempt_id, event_type, payload, timestamp)
        VALUES (?, 'RECOVERY_CLASSIFIED', ?, ?)
      `).run(attId, safeSerializeAndRedact({ classification }), now);
    }

    // If recovery resolved: payload matches resolution
    if (rules.resolved > 0) {
      const resPayload = { resolution };
      if (resolution === 'RETRY_NEW_ATTEMPT') {
        resPayload.nextAttemptId = nextAttId;
        resPayload.nextAttemptNumber = 2;
        // Insert referenced next attempt so linkage check succeeds
        wal.db.prepare(`
          INSERT INTO wal_attempts (
            attempt_id, task_id, step_id, attempt_number, action, params,
            execution_phase, outcome, classification, resolution,
            tool_id, tool_version, policy_version, recovery_class, recovery_strategy,
            created_at, intent_at
          ) VALUES (?, 't_d5_all', ?, 2, 'action', '{}', 'INTENT', 'NONE', 'NONE', 'UNRESOLVED', 't1', '1.0', 'v2', 'READ_ONLY', 'RETRY', ?, ?)
        `).run(nextAttId, stepId, now, now);

        wal.db.prepare(`
          INSERT INTO wal_events (attempt_id, event_type, payload, timestamp)
          VALUES (?, 'INTENT', ?, ?)
        `).run(nextAttId, safeSerializeAndRedact({ intent: true }), now);
      }

      wal.db.prepare(`
        INSERT INTO wal_events (attempt_id, event_type, payload, timestamp)
        VALUES (?, 'RECOVERY_RESOLVED', ?, ?)
      `).run(attId, safeSerializeAndRedact(resPayload), now);
    }

    // If advanced to ACK: transition attempt and insert ACK event
    if (rules.ack > 0) {
      wal.db.prepare(`
        UPDATE wal_attempts
        SET execution_phase = 'ACK', outcome = ?, classification = ?, resolution = ?
        WHERE attempt_id = ?
      `).run(outcome, classification, resolution, attId);

      wal.db.prepare(`
        INSERT INTO wal_events (attempt_id, event_type, payload, timestamp)
        VALUES (?, 'ACK', ?, ?)
      `).run(attId, safeSerializeAndRedact({ status: outcome }), now);
    } else {
      // Update non-ACK attempt outcome, classification, resolution without re-setting execution_phase
      wal.db.prepare(`
        UPDATE wal_attempts
        SET outcome = ?, classification = ?, resolution = ?
        WHERE attempt_id = ?
      `).run(outcome, classification, resolution, attId);
    }

    counter++;
  }

  // All 14 tuples must pass validateDatabaseSemantics
  assert.doesNotThrow(() => {
    validateDatabaseSemantics(wal.db);
  });

  wal.close();
});

test('Defect 5 Regression - Corruption: Attempt with 0 INTENT events trips RecoveryCorruptionError', () => {
  const dbFile = getTempDbFile('d5_corrupt_no_intent');
  const wal = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal, 't_d5_c1', 'no intent test');
  wal.recordStep('t_d5_c1', 's_d5_c1', 0, 'action');
  const now = new Date().toISOString();

  // Attempt in INTENT phase with NO events in wal_events
  wal.db.prepare(`
    INSERT INTO wal_attempts (
      attempt_id, task_id, step_id, attempt_number, action, params,
      execution_phase, outcome, classification, resolution,
      tool_id, tool_version, policy_version, recovery_class, recovery_strategy,
      created_at, intent_at
    ) VALUES ('att_c1', 't_d5_c1', 's_d5_c1', 1, 'action', '{}', 'INTENT', 'NONE', 'NONE', 'UNRESOLVED', 't1', '1.0', 'v2', 'READ_ONLY', 'RETRY', ?, ?)
  `).run(now, now);

  assert.throws(
    () => {
      validateDatabaseSemantics(wal.db);
    },
    (err) => {
      assert.equal(err instanceof RecoveryCorruptionError, true);
      assert.ok(err.message.includes('expected exactly 1'));
      return true;
    }
  );

  wal.close();
});

test('Defect 5 Regression - Corruption: Attempt with EXECUTE before INTENT trips RecoveryCorruptionError', () => {
  const dbFile = getTempDbFile('d5_corrupt_exec_order');
  const wal = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal, 't_d5_c2', 'exec order test');
  wal.recordStep('t_d5_c2', 's_d5_c2', 0, 'action');
  const now = new Date().toISOString();

  // Create attempt in EXECUTE phase
  wal.db.prepare(`
    INSERT INTO wal_attempts (
      attempt_id, task_id, step_id, attempt_number, action, params,
      execution_phase, outcome, classification, resolution,
      tool_id, tool_version, policy_version, recovery_class, recovery_strategy,
      created_at, intent_at
    ) VALUES ('att_c2', 't_d5_c2', 's_d5_c2', 1, 'action', '{}', 'EXECUTE', 'NONE', 'NONE', 'UNRESOLVED', 't1', '1.0', 'v2', 'READ_ONLY', 'RETRY', ?, ?)
  `).run(now, now);

  // Disable triggers temporarily to simulate corrupt ledger insertion
  // In SQLite, inserting EXECUTE with lower event_id than INTENT
  wal.db.exec('DROP TRIGGER IF EXISTS trg_enforce_event_lifecycle_order');
  wal.db.exec('DROP TRIGGER IF EXISTS trg_validate_event_phase_alignment');
  wal.db.exec('DROP TRIGGER IF EXISTS trg_enforce_event_cardinality');
  wal.db.prepare("INSERT INTO wal_events (attempt_id, event_type, payload, timestamp) VALUES ('att_c2', 'EXECUTE', '{}', ?)").run(now);
  wal.db.prepare("INSERT INTO wal_events (attempt_id, event_type, payload, timestamp) VALUES ('att_c2', 'INTENT', '{}', ?)").run(now);

  assert.throws(
    () => {
      validateDatabaseSemantics(wal.db);
    },
    (err) => {
      assert.equal(err instanceof RecoveryCorruptionError, true);
      assert.ok(err.message.includes('EXECUTE before INTENT'));
      return true;
    }
  );

  wal.close();
});

test('Defect 5 Regression - Corruption: Attempt in INTENT phase with spurious EXECUTE event trips RecoveryCorruptionError', () => {
  const dbFile = getTempDbFile('d5_corrupt_spurious_exec');
  const wal = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal, 't_d5_c3', 'spurious exec test');
  wal.recordStep('t_d5_c3', 's_d5_c3', 0, 'action');
  const att = wal.createAttempt('t_d5_c3', 's_d5_c3', 'action', {});

  // Drop alignment trigger temporarily to simulate ledger desync corruption
  wal.db.exec('DROP TRIGGER IF EXISTS trg_validate_event_phase_alignment');
  wal.db.prepare("INSERT INTO wal_events (attempt_id, event_type, payload, timestamp) VALUES (?, 'EXECUTE', '{}', ?)").run(att.attempt_id, new Date().toISOString());

  // Attempt is in INTENT:NONE:NONE:UNRESOLVED (expected execute: 0, got execute: 1)
  assert.throws(
    () => {
      validateDatabaseSemantics(wal.db);
    },
    (err) => {
      assert.equal(err instanceof RecoveryCorruptionError, true);
      assert.ok(err.message.includes('has 1 EXECUTE events (expected 0)'));
      return true;
    }
  );

  wal.close();
});

test('Defect 5 Regression - Corruption: Pre-cancelled attempt missing CANCELLED event trips RecoveryCorruptionError', () => {
  const dbFile = getTempDbFile('d5_corrupt_missing_cancelled');
  const wal = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal, 't_d5_c4', 'missing cancelled test');
  wal.recordStep('t_d5_c4', 's_d5_c4', 0, 'action');
  const now = new Date().toISOString();

  // Attempt in Tuple 2 (CANCELLED_BEFORE_EXECUTION) but only INTENT event is in wal_events
  wal.db.prepare(`
    INSERT INTO wal_attempts (
      attempt_id, task_id, step_id, attempt_number, action, params,
      execution_phase, outcome, classification, resolution,
      tool_id, tool_version, policy_version, recovery_class, recovery_strategy,
      created_at, intent_at
    ) VALUES ('att_c4', 't_d5_c4', 's_d5_c4', 1, 'action', '{}', 'INTENT', 'CANCELLED', 'EXECUTION_NOT_RUN', 'CANCELLED_BEFORE_EXECUTION', 't1', '1.0', 'v2', 'READ_ONLY', 'RETRY', ?, ?)
  `).run(now, now);

  wal.db.prepare("INSERT INTO wal_events (attempt_id, event_type, payload, timestamp) VALUES ('att_c4', 'INTENT', '{}', ?)").run(now);

  assert.throws(
    () => {
      validateDatabaseSemantics(wal.db);
    },
    (err) => {
      assert.equal(err instanceof RecoveryCorruptionError, true);
      assert.ok(err.message.includes('has 0 CANCELLED events (expected 1)'));
      return true;
    }
  );

  wal.close();
});

test('Defect 5 Regression - Corruption: Non-canonical 4D state tuple trips RecoveryCorruptionError', () => {
  const dbFile = getTempDbFile('d5_corrupt_illegal_tuple');
  const wal = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal, 't_d5_c5', 'illegal tuple test');
  wal.recordStep('t_d5_c5', 's_d5_c5', 0, 'action');
  const now = new Date().toISOString();

  // Insert raw attempt with illegal combination (disabled CHECK by direct SQL or corrupt schema bypass)
  // We can insert a state that violates canonical tuple rules: e.g. INTENT with SUCCEEDED outcome
  // Note: SQLite table CHECK constraint rejects on INSERT, so we simulate reading corrupt row
  // by querying validateDatabaseSemantics on a mock / testing DB where CHECK was bypassed
  const { DatabaseSync } = require('node:sqlite');
  const mockDb = new DatabaseSync(':memory:');
  mockDb.exec(`
    PRAGMA user_version = 1;
    CREATE TABLE wal_attempts (
      attempt_id TEXT PRIMARY KEY,
      task_id TEXT,
      step_id TEXT,
      attempt_number INTEGER,
      execution_phase TEXT,
      outcome TEXT,
      classification TEXT,
      resolution TEXT
    );
    CREATE TABLE wal_events (
      event_id INTEGER PRIMARY KEY,
      attempt_id TEXT,
      event_type TEXT,
      payload TEXT
    );
    CREATE TABLE wal_tasks (
      id TEXT PRIMARY KEY,
      state TEXT
    );
    INSERT INTO wal_attempts VALUES ('att_bad', 't1', 's1', 1, 'INTENT', 'SUCCEEDED', 'NONE', 'UNRESOLVED');
    INSERT INTO wal_events VALUES (1, 'att_bad', 'INTENT', '{}');
    INSERT INTO wal_tasks VALUES ('t1', 'RUNNING');
  `);

  assert.throws(
    () => {
      validateDatabaseSemantics(mockDb);
    },
    (err) => {
      assert.equal(err instanceof RecoveryCorruptionError, true);
      assert.ok(err.message.includes('Corrupt 4D state tuple detected'));
      return true;
    }
  );

  mockDb.close();
  wal.close();
});

test('Defect 5 Regression - Corruption: RETRY_NEW_ATTEMPT missing RECOVERY_RESOLVED event trips RecoveryCorruptionError', () => {
  const dbFile = getTempDbFile('d5_corrupt_missing_resolved');
  const wal = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal, 't_d5_c6', 'missing resolved test');
  wal.recordStep('t_d5_c6', 's_d5_c6', 0, 'action');
  const now = new Date().toISOString();

  // Attempt in Tuple 4 (INTENT:NONE:EXECUTION_NOT_RUN:RETRY_NEW_ATTEMPT)
  // but only INTENT and RECOVERY_CLASSIFIED events exist (missing RECOVERY_RESOLVED)
  wal.db.prepare(`
    INSERT INTO wal_attempts (
      attempt_id, task_id, step_id, attempt_number, action, params,
      execution_phase, outcome, classification, resolution,
      tool_id, tool_version, policy_version, recovery_class, recovery_strategy,
      created_at, intent_at
    ) VALUES ('att_c6', 't_d5_c6', 's_d5_c6', 1, 'action', '{}', 'INTENT', 'NONE', 'EXECUTION_NOT_RUN', 'RETRY_NEW_ATTEMPT', 't1', '1.0', 'v2', 'READ_ONLY', 'RETRY', ?, ?)
  `).run(now, now);

  wal.db.prepare("INSERT INTO wal_events (attempt_id, event_type, payload, timestamp) VALUES ('att_c6', 'INTENT', ?, ?)").run(safeSerializeAndRedact({ intent: true }), now);
  wal.db.prepare("INSERT INTO wal_events (attempt_id, event_type, payload, timestamp) VALUES ('att_c6', 'RECOVERY_CLASSIFIED', ?, ?)").run(safeSerializeAndRedact({ classification: 'EXECUTION_NOT_RUN' }), now);

  assert.throws(
    () => {
      validateDatabaseSemantics(wal.db);
    },
    (err) => {
      assert.equal(err instanceof RecoveryCorruptionError, true);
      assert.ok(err.message.includes('has 0 RECOVERY_RESOLVED events (expected 1)'));
      return true;
    }
  );

  wal.close();
});

test('Defect 5 Regression - Corruption: Out-of-order RECOVERY_RESOLVED before RECOVERY_CLASSIFIED trips RecoveryCorruptionError', () => {
  const dbFile = getTempDbFile('d5_corrupt_resolved_order');
  const wal = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal, 't_d5_c7', 'resolved order test');
  wal.recordStep('t_d5_c7', 's_d5_c7', 0, 'action');
  const now = new Date().toISOString();

  wal.db.prepare(`
    INSERT INTO wal_attempts (
      attempt_id, task_id, step_id, attempt_number, action, params,
      execution_phase, outcome, classification, resolution,
      tool_id, tool_version, policy_version, recovery_class, recovery_strategy,
      created_at, intent_at
    ) VALUES ('att_c7', 't_d5_c7', 's_d5_c7', 1, 'action', '{}', 'INTENT', 'NONE', 'EXECUTION_NOT_RUN', 'RETRY_NEW_ATTEMPT', 't1', '1.0', 'v2', 'READ_ONLY', 'RETRY', ?, ?)
  `).run(now, now);

  wal.db.prepare("INSERT INTO wal_events (attempt_id, event_type, payload, timestamp) VALUES ('att_c7', 'INTENT', ?, ?)").run(safeSerializeAndRedact({ intent: true }), now);
  // Invert event order: insert RECOVERY_RESOLVED first, then RECOVERY_CLASSIFIED
  wal.db.prepare("INSERT INTO wal_events (attempt_id, event_type, payload, timestamp) VALUES ('att_c7', 'RECOVERY_RESOLVED', ?, ?)").run(safeSerializeAndRedact({ resolution: 'RETRY_NEW_ATTEMPT' }), now);
  wal.db.prepare("INSERT INTO wal_events (attempt_id, event_type, payload, timestamp) VALUES ('att_c7', 'RECOVERY_CLASSIFIED', ?, ?)").run(safeSerializeAndRedact({ classification: 'EXECUTION_NOT_RUN' }), now);

  assert.throws(
    () => {
      validateDatabaseSemantics(wal.db);
    },
    (err) => {
      assert.equal(err instanceof RecoveryCorruptionError, true);
      assert.ok(err.message.includes('RECOVERY_RESOLVED before RECOVERY_CLASSIFIED'));
      return true;
    }
  );

  wal.close();
});

// =============================================================================
// 21. Defect 1: Formal Pre-Commit Linearization Race
// =============================================================================
test('Defect 1 Deterministic Race - Cancellation requested after token observation but before EXECUTE COMMIT', () => {
  const dbFile = getTempDbFile('d1_precommit_cancel');
  const wal = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal, 't_d1_pc', 'precommit cancellation race');
  wal.recordStep('t_d1_pc', 's_d1_pc', 0, 'write_db');
  const att = wal.createAttempt('t_d1_pc', 's_d1_pc', 'write_db', {});

  // Construct dynamic token:
  // 1st observation (initial check inside BEGIN IMMEDIATE) returns false
  // 2nd observation (pre-commit check before COMMIT) returns true
  let checkCount = 0;
  const dynamicToken = {
    get isCancellationRequested() {
      checkCount++;
      return checkCount > 1; // Flips to true after initial check
    },
    reason: 'Cancellation arrived right before COMMIT'
  };

  const res = wal.commitExecuteWithCancellationCheck(att.attempt_id, dynamicToken);
  assert.equal(res.cancelled, true, 'Cancellation before EXECUTE COMMIT must win and cancel attempt');

  // Verify authoritative database state: strictly CANCELLED_BEFORE_EXECUTION
  const attFinal = wal.getAttempt(att.attempt_id);
  assert.equal(attFinal.execution_phase, 'INTENT');
  assert.equal(attFinal.outcome, 'CANCELLED');
  assert.equal(attFinal.classification, 'EXECUTION_NOT_RUN');
  assert.equal(attFinal.resolution, 'CANCELLED_BEFORE_EXECUTION');

  // Event ledger contains INTENT and CANCELLED, zero EXECUTE
  const events = wal.getAttemptEvents(att.attempt_id);
  assert.equal(events.length, 2);
  assert.equal(events[0].event_type, 'INTENT');
  assert.equal(events[1].event_type, 'CANCELLED');

  wal.close();
});

test('Defect 1 Concurrency Regression - Genuine worker thread writer is locked out during pre-commit savepoint cancellation', async () => {
  const dbFile = getTempDbFile('d1_genuine_concurrency');
  const wal = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal, 't_d1_conc', 'genuine concurrency');
  wal.recordStep('t_d1_conc', 's_d1_conc', 0, 'critical_payment');
  const att = wal.createAttempt('t_d1_conc', 's_d1_conc', 'critical_payment', { amount: 500 });

  const shared = new Int32Array(new SharedArrayBuffer(16));
  // shared[0]: state machine (0=init, 1=T2 attempt lock, 2=T2 reported blocked, 3=T1 committed, 4=T2 finished post-commit attempt)
  // shared[1]: t2Blocked (1=true, 0=false)
  // shared[2]: t2Changes (result of T2 UPDATE attempt)

  const workerCode = `
  const { workerData } = require('node:worker_threads');
  const { DatabaseSync } = require('node:sqlite');
  const shared = new Int32Array(workerData.sharedBuffer);
  const db2 = new DatabaseSync(workerData.dbFile);
  db2.exec('PRAGMA busy_timeout = 20;');

  // Phase 1: Wait for T1 to enter pre-commit cancellation interval
  while (Atomics.load(shared, 0) === 0) {
    Atomics.wait(shared, 0, 0, 50);
  }

  // T1 is inside BEGIN IMMEDIATE / pre-commit interval:
  // T2 attempts to acquire write transaction
  let blocked = false;
  try {
    db2.exec('BEGIN IMMEDIATE;');
    // If lock somehow succeeded, revert it
    db2.exec('ROLLBACK;');
  } catch (err) {
    if (err.message.includes('locked') || err.message.includes('busy')) {
      blocked = true;
    }
  }
  Atomics.store(shared, 1, blocked ? 1 : 0);
  Atomics.store(shared, 0, 2); // Signal T1 that T2 attempt finished
  Atomics.notify(shared, 0);

  // Phase 2: Wait for T1 to commit cancellation
  while (Atomics.load(shared, 0) === 2) {
    Atomics.wait(shared, 0, 2, 50);
  }

  // T1 committed: T2 attempts to commit EXECUTE on the attempt
  let changes = -1;
  try {
    db2.exec('BEGIN IMMEDIATE;');
    const res = db2.prepare(
      "UPDATE wal_attempts SET execution_phase = 'EXECUTE' WHERE attempt_id = ? AND execution_phase = 'INTENT' AND outcome = 'NONE';"
    ).run(workerData.attemptId);
    changes = res.changes;
    db2.exec('COMMIT;');
  } catch (err) {
    try { db2.exec('ROLLBACK;'); } catch (_) {}
    changes = 0;
  }
  Atomics.store(shared, 2, changes);
  Atomics.store(shared, 0, 4); // Signal done
  Atomics.notify(shared, 0);
  db2.close();
  `;

  const worker = new Worker(workerCode, {
    eval: true,
    workerData: { dbFile, attemptId: att.attempt_id, sharedBuffer: shared.buffer }
  });

  let checkCount = 0;
  const dynamicToken = {
    get isCancellationRequested() {
      checkCount++;
      if (checkCount === 1) {
        // Initial observation: not cancelled yet
        return false;
      }
      // Second observation (pre-commit verification under continuous BEGIN IMMEDIATE):
      // Signal T2 in worker thread to attempt BEGIN IMMEDIATE while T1 holds write lock
      Atomics.store(shared, 0, 1);
      Atomics.notify(shared, 0);

      // Wait for T2 to attempt lock and record result
      while (Atomics.load(shared, 0) === 1) {
        Atomics.wait(shared, 0, 1, 50);
      }

      // Return true to trigger pre-commit savepoint rollback & cancellation
      return true;
    },
    reason: 'Cancellation requested during genuine concurrency test'
  };

  // T1 executes commitExecuteWithCancellationCheck
  const result = wal.commitExecuteWithCancellationCheck(att.attempt_id, dynamicToken);
  assert.equal(result.cancelled, true, 'T1 must successfully commit cancellation');

  // Verify T2 was blocked while T1 held lock during pre-commit check
  const t2Blocked = Atomics.load(shared, 1) === 1;
  assert.equal(t2Blocked, true, 'T2 must be physically blocked by T1 continuous write lock');

  // Signal T2 that T1 has committed cancellation
  Atomics.store(shared, 0, 3);
  Atomics.notify(shared, 0);

  // Wait for T2 to attempt post-cancellation commit
  while (Atomics.load(shared, 0) === 3) {
    Atomics.wait(shared, 0, 3, 50);
  }

  const t2Changes = Atomics.load(shared, 2);
  assert.equal(t2Changes, 0, 'T2 cannot commit EXECUTE on cancelled attempt');

  // Verify database state: strictly CANCELLED_BEFORE_EXECUTION
  const attFinal = wal.getAttempt(att.attempt_id);
  assert.equal(attFinal.execution_phase, 'INTENT');
  assert.equal(attFinal.outcome, 'CANCELLED');
  assert.equal(attFinal.classification, 'EXECUTION_NOT_RUN');
  assert.equal(attFinal.resolution, 'CANCELLED_BEFORE_EXECUTION');

  // Event ledger contains INTENT and CANCELLED, zero EXECUTE
  const events = wal.getAttemptEvents(att.attempt_id);
  assert.equal(events.length, 2);
  assert.equal(events[0].event_type, 'INTENT');
  assert.equal(events[1].event_type, 'CANCELLED');

  await worker.terminate();
  wal.close();
});

// =============================================================================
// 22. Defect 5: Event Payload Semantic Validation & Direct Corruption Tests
// =============================================================================
test('Defect 5 Regression - Payload Corruption: CANCELLED event with contradictory classification trips RecoveryCorruptionError', () => {
  const dbFile = getTempDbFile('d5_corrupt_payload_cancelled');
  const wal = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal, 't_d5_p1', 'cancelled payload test');
  wal.recordStep('t_d5_p1', 's_d5_p1', 0, 'action');
  const now = new Date().toISOString();

  // Attempt in Tuple 2 (CANCELLED_BEFORE_EXECUTION)
  wal.db.prepare(`
    INSERT INTO wal_attempts (
      attempt_id, task_id, step_id, attempt_number, action, params,
      execution_phase, outcome, classification, resolution,
      tool_id, tool_version, policy_version, recovery_class, recovery_strategy,
      created_at, intent_at
    ) VALUES ('att_p1', 't_d5_p1', 's_d5_p1', 1, 'action', '{}', 'INTENT', 'CANCELLED', 'EXECUTION_NOT_RUN', 'CANCELLED_BEFORE_EXECUTION', 't1', '1.0', 'v2', 'READ_ONLY', 'RETRY', ?, ?)
  `).run(now, now);

  wal.db.prepare("INSERT INTO wal_events (attempt_id, event_type, payload, timestamp) VALUES ('att_p1', 'INTENT', '{}', ?)").run(now);
  // Contradictory payload: claims EXECUTION_CONFIRMED instead of EXECUTION_NOT_RUN
  wal.db.prepare("INSERT INTO wal_events (attempt_id, event_type, payload, timestamp) VALUES ('att_p1', 'CANCELLED', ?, ?)").run(
    safeSerializeAndRedact({ classification: 'EXECUTION_CONFIRMED' }), now
  );

  assert.throws(
    () => {
      validateDatabaseSemantics(wal.db);
    },
    (err) => {
      assert.equal(err instanceof RecoveryCorruptionError, true);
      assert.ok(err.message.includes('Contradictory CANCELLED payload'));
      return true;
    }
  );

  wal.close();
});

test('Defect 5 Regression - Payload Corruption: RECOVERY_CLASSIFIED with contradictory classification trips RecoveryCorruptionError', () => {
  const dbFile = getTempDbFile('d5_corrupt_payload_classified');
  const wal = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal, 't_d5_p2', 'classified payload test');
  wal.recordStep('t_d5_p2', 's_d5_p2', 0, 'action');
  const now = new Date().toISOString();

  // Attempt in Tuple 3 (EXECUTION_NOT_RUN)
  wal.db.prepare(`
    INSERT INTO wal_attempts (
      attempt_id, task_id, step_id, attempt_number, action, params,
      execution_phase, outcome, classification, resolution,
      tool_id, tool_version, policy_version, recovery_class, recovery_strategy,
      created_at, intent_at
    ) VALUES ('att_p2', 't_d5_p2', 's_d5_p2', 1, 'action', '{}', 'INTENT', 'NONE', 'EXECUTION_NOT_RUN', 'UNRESOLVED', 't1', '1.0', 'v2', 'READ_ONLY', 'RETRY', ?, ?)
  `).run(now, now);

  wal.db.prepare("INSERT INTO wal_events (attempt_id, event_type, payload, timestamp) VALUES ('att_p2', 'INTENT', '{}', ?)").run(now);
  // Contradictory payload: claims EXECUTION_UNKNOWN on an EXECUTION_NOT_RUN attempt
  wal.db.prepare("INSERT INTO wal_events (attempt_id, event_type, payload, timestamp) VALUES ('att_p2', 'RECOVERY_CLASSIFIED', ?, ?)").run(
    safeSerializeAndRedact({ classification: 'EXECUTION_UNKNOWN' }), now
  );

  assert.throws(
    () => {
      validateDatabaseSemantics(wal.db);
    },
    (err) => {
      assert.equal(err instanceof RecoveryCorruptionError, true);
      assert.ok(err.message.includes('Contradictory RECOVERY_CLASSIFIED payload'));
      return true;
    }
  );

  wal.close();
});

test('Defect 5 Regression - Payload Corruption: RECOVERY_RESOLVED with contradictory resolution trips RecoveryCorruptionError', () => {
  const dbFile = getTempDbFile('d5_corrupt_payload_resolved');
  const wal = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal, 't_d5_p3', 'resolved payload test');
  wal.recordStep('t_d5_p3', 's_d5_p3', 0, 'action');
  const now = new Date().toISOString();

  // Attempt in Tuple 5 (OPERATOR_HALTED)
  wal.db.prepare(`
    INSERT INTO wal_attempts (
      attempt_id, task_id, step_id, attempt_number, action, params,
      execution_phase, outcome, classification, resolution,
      tool_id, tool_version, policy_version, recovery_class, recovery_strategy,
      created_at, intent_at
    ) VALUES ('att_p3', 't_d5_p3', 's_d5_p3', 1, 'action', '{}', 'INTENT', 'NONE', 'EXECUTION_NOT_RUN', 'OPERATOR_HALTED', 't1', '1.0', 'v2', 'READ_ONLY', 'RETRY', ?, ?)
  `).run(now, now);

  wal.db.prepare("INSERT INTO wal_events (attempt_id, event_type, payload, timestamp) VALUES ('att_p3', 'INTENT', '{}', ?)").run(now);
  wal.db.prepare("INSERT INTO wal_events (attempt_id, event_type, payload, timestamp) VALUES ('att_p3', 'RECOVERY_CLASSIFIED', ?, ?)").run(
    safeSerializeAndRedact({ classification: 'EXECUTION_NOT_RUN' }), now
  );
  // Contradictory payload: claims ABANDONED on an OPERATOR_HALTED attempt
  wal.db.prepare("INSERT INTO wal_events (attempt_id, event_type, payload, timestamp) VALUES ('att_p3', 'RECOVERY_RESOLVED', ?, ?)").run(
    safeSerializeAndRedact({ resolution: 'ABANDONED' }), now
  );

  assert.throws(
    () => {
      validateDatabaseSemantics(wal.db);
    },
    (err) => {
      assert.equal(err instanceof RecoveryCorruptionError, true);
      assert.ok(err.message.includes('Contradictory RECOVERY_RESOLVED payload'));
      return true;
    }
  );

  wal.close();
});

test('Defect 5 Regression - Payload Corruption: RETRY_NEW_ATTEMPT with missing nextAttemptId trips RecoveryCorruptionError', () => {
  const dbFile = getTempDbFile('d5_corrupt_missing_next_id');
  const wal = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal, 't_d5_p4', 'missing nextAttemptId test');
  wal.recordStep('t_d5_p4', 's_d5_p4', 0, 'action');
  const now = new Date().toISOString();

  // Attempt in Tuple 4 (RETRY_NEW_ATTEMPT)
  wal.db.prepare(`
    INSERT INTO wal_attempts (
      attempt_id, task_id, step_id, attempt_number, action, params,
      execution_phase, outcome, classification, resolution,
      tool_id, tool_version, policy_version, recovery_class, recovery_strategy,
      created_at, intent_at
    ) VALUES ('att_p4', 't_d5_p4', 's_d5_p4', 1, 'action', '{}', 'INTENT', 'NONE', 'EXECUTION_NOT_RUN', 'RETRY_NEW_ATTEMPT', 't1', '1.0', 'v2', 'READ_ONLY', 'RETRY', ?, ?)
  `).run(now, now);

  wal.db.prepare("INSERT INTO wal_events (attempt_id, event_type, payload, timestamp) VALUES ('att_p4', 'INTENT', '{}', ?)").run(now);
  wal.db.prepare("INSERT INTO wal_events (attempt_id, event_type, payload, timestamp) VALUES ('att_p4', 'RECOVERY_CLASSIFIED', ?, ?)").run(
    safeSerializeAndRedact({ classification: 'EXECUTION_NOT_RUN' }), now
  );
  // Missing nextAttemptId in payload
  wal.db.prepare("INSERT INTO wal_events (attempt_id, event_type, payload, timestamp) VALUES ('att_p4', 'RECOVERY_RESOLVED', ?, ?)").run(
    safeSerializeAndRedact({ resolution: 'RETRY_NEW_ATTEMPT' }), now
  );

  assert.throws(
    () => {
      validateDatabaseSemantics(wal.db);
    },
    (err) => {
      assert.equal(err instanceof RecoveryCorruptionError, true);
      assert.ok(err.message.includes("missing 'nextAttemptId'"));
      return true;
    }
  );

  wal.close();
});

test('Defect 5 Regression - Payload Corruption: RETRY_NEW_ATTEMPT with orphaned nextAttemptId trips RecoveryCorruptionError', () => {
  const dbFile = getTempDbFile('d5_corrupt_orphaned_next_id');
  const wal = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal, 't_d5_p5', 'orphaned nextAttemptId test');
  wal.recordStep('t_d5_p5', 's_d5_p5', 0, 'action');
  const now = new Date().toISOString();

  // Attempt in Tuple 4 (RETRY_NEW_ATTEMPT)
  wal.db.prepare(`
    INSERT INTO wal_attempts (
      attempt_id, task_id, step_id, attempt_number, action, params,
      execution_phase, outcome, classification, resolution,
      tool_id, tool_version, policy_version, recovery_class, recovery_strategy,
      created_at, intent_at
    ) VALUES ('att_p5', 't_d5_p5', 's_d5_p5', 1, 'action', '{}', 'INTENT', 'NONE', 'EXECUTION_NOT_RUN', 'RETRY_NEW_ATTEMPT', 't1', '1.0', 'v2', 'READ_ONLY', 'RETRY', ?, ?)
  `).run(now, now);

  wal.db.prepare("INSERT INTO wal_events (attempt_id, event_type, payload, timestamp) VALUES ('att_p5', 'INTENT', '{}', ?)").run(now);
  wal.db.prepare("INSERT INTO wal_events (attempt_id, event_type, payload, timestamp) VALUES ('att_p5', 'RECOVERY_CLASSIFIED', ?, ?)").run(
    safeSerializeAndRedact({ classification: 'EXECUTION_NOT_RUN' }), now
  );
  // Orphaned nextAttemptId: points to non-existent attempt 'att_ghost'
  wal.db.prepare("INSERT INTO wal_events (attempt_id, event_type, payload, timestamp) VALUES ('att_p5', 'RECOVERY_RESOLVED', ?, ?)").run(
    safeSerializeAndRedact({ resolution: 'RETRY_NEW_ATTEMPT', nextAttemptId: 'att_ghost' }), now
  );

  assert.throws(
    () => {
      validateDatabaseSemantics(wal.db);
    },
    (err) => {
      assert.equal(err instanceof RecoveryCorruptionError, true);
      assert.ok(err.message.includes('references non-existent next attempt'));
      return true;
    }
  );

  wal.close();
});

test('Defect 5 Regression - Payload Corruption: ACK event with contradictory status trips RecoveryCorruptionError', () => {
  const dbFile = getTempDbFile('d5_corrupt_payload_ack');
  const wal = new WALManager({ dbPath: dbFile });

  recordRunningTask(wal, 't_d5_p6', 'ack payload test');
  wal.recordStep('t_d5_p6', 's_d5_p6', 0, 'action');
  const now = new Date().toISOString();

  // 1. Create attempt in INTENT phase and insert INTENT event
  wal.db.prepare(`
    INSERT INTO wal_attempts (
      attempt_id, task_id, step_id, attempt_number, action, params,
      execution_phase, outcome, classification, resolution,
      tool_id, tool_version, policy_version, recovery_class, recovery_strategy,
      created_at, intent_at
    ) VALUES ('att_p6', 't_d5_p6', 's_d5_p6', 1, 'action', '{}', 'INTENT', 'NONE', 'NONE', 'UNRESOLVED', 't1', '1.0', 'v2', 'READ_ONLY', 'RETRY', ?, ?)
  `).run(now, now);
  wal.db.prepare("INSERT INTO wal_events (attempt_id, event_type, payload, timestamp) VALUES ('att_p6', 'INTENT', '{}', ?)").run(now);

  // 2. Advance to EXECUTE phase and insert EXECUTE event
  wal.db.prepare("UPDATE wal_attempts SET execution_phase = 'EXECUTE' WHERE attempt_id = 'att_p6'").run();
  wal.db.prepare("INSERT INTO wal_events (attempt_id, event_type, payload, timestamp) VALUES ('att_p6', 'EXECUTE', '{}', ?)").run(now);

  // 3. Advance to ACK phase with outcome FAILED
  wal.db.prepare("UPDATE wal_attempts SET execution_phase = 'ACK', outcome = 'FAILED', classification = 'EXECUTION_CONFIRMED', resolution = 'UNRESOLVED' WHERE attempt_id = 'att_p6'").run();

  // 4. Insert contradictory ACK payload: claims SUCCEEDED on an attempt whose outcome is FAILED
  wal.db.prepare("INSERT INTO wal_events (attempt_id, event_type, payload, timestamp) VALUES ('att_p6', 'ACK', ?, ?)").run(
    safeSerializeAndRedact({ status: 'SUCCEEDED' }), now
  );

  assert.throws(
    () => {
      validateDatabaseSemantics(wal.db);
    },
    (err) => {
      assert.equal(err instanceof RecoveryCorruptionError, true);
      assert.ok(err.message.includes('Contradictory ACK payload'));
      return true;
    }
  );

  wal.close();
});
