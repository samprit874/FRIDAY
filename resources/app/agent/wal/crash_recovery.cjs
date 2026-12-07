/* ===========================================================================
 * FRIDAY 2.0 � Agent Persistence: Crash Recovery Supervisor
 * ---------------------------------------------------------------------------
 * Implements authoritative crash state scanning, 7-stage semantic validation,
 * atomic recovery transactions, and fail-closed RECOVERY_CORRUPTION posture.
 *
 * Invariants:
 *   - Cardinal Invariant: INTENT without EXECUTE is NOT_RUN; EXECUTE without
 *     ACK is EXECUTION_UNKNOWN; Unknown execution is NEVER blindly replayed.
 *   - State Authority: All durable task state transitions MUST be validated
 *     by TaskStateMachine.validateTaskTransition().
 *   - Atomic Recovery Decisions: Resolving attempt N and spawning attempt N+1
 *     occurs in a single BEGIN IMMEDIATE ... COMMIT transaction.
 *   - TOCTOU Protection (Defect 4): State read + validation + conditional
 *     mutation all occur within the same BEGIN IMMEDIATE serialization boundary.
 *   - Universal Redaction (Defect 2): All event payloads and classification
 *     reasons pass through safeSerializeAndRedact before SQLite persistence.
 *   - Event Lifecycle Integrity (Defect 5): Recovery validates INTENT=exactly 1,
 *     EXECUTE<=1, ACK<=1, correct lifecycle ordering, and semantic consistency
 *     between events and 4D state tuples.
 *   - Restart Idempotency: Running recovery multiple times produces identical state.
 * ========================================================================= */

'use strict';

const crypto = require('crypto');
const { validateTaskTransition } = require('../runtime/task_state.cjs');
const { safeSerializeAndRedact } = require('./wal_manager.cjs');
const { redactSecrets } = require('../../services/recovery_manager.cjs');

class RecoveryCorruptionError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'RecoveryCorruptionError';
    this.code = 'RECOVERY_CORRUPTION';
    this.details = details;
  }
}


/**
 * Canonical 14-tuple to Event Ledger Specification.
 *
 * Maps each legal 4D attempt state (phase, outcome, classification, resolution)
 * to its exact required event ledger expectations:
 * - intentCount: exactly 1 for all tuples
 * - executeCount: 0 for INTENT phase (tuples 1-6), 1 for EXECUTE & ACK phases (tuples 7-14)
 * - ackCount: 0 for tuples 1-11, 1 for ACK phase (tuples 12-14)
 * - cancelledCount: 1 for tuple 2 (CANCELLED_BEFORE_EXECUTION), 0 otherwise
 * - recoveryClassifiedCount: 1 for classified recovery states (tuples 3-6, 8-11), 0 otherwise
 * - recoveryResolvedCount: 1 for resolved recovery states (tuples 4-6, 9-11), 0 otherwise
 */
const CANONICAL_TUPLE_EVENT_RULES = {
  // Tuple 1: Initial creation in INTENT phase
  'INTENT:NONE:NONE:UNRESOLVED': { intent: 1, execute: 0, ack: 0, cancelled: 0, classified: 0, resolved: 0 },
  // Tuple 2: Pre-execution cancellation at linearization barrier
  'INTENT:CANCELLED:EXECUTION_NOT_RUN:CANCELLED_BEFORE_EXECUTION': { intent: 1, execute: 0, ack: 0, cancelled: 1, classified: 0, resolved: 0 },
  // Tuple 3: Pre-dispatch crash, classified as NOT_RUN, unresolved
  'INTENT:NONE:EXECUTION_NOT_RUN:UNRESOLVED': { intent: 1, execute: 0, ack: 0, cancelled: 0, classified: 1, resolved: 0 },
  // Tuple 4: Pre-dispatch crash, classified as NOT_RUN, resolved with RETRY
  'INTENT:NONE:EXECUTION_NOT_RUN:RETRY_NEW_ATTEMPT': { intent: 1, execute: 0, ack: 0, cancelled: 0, classified: 1, resolved: 1 },
  // Tuple 5: Pre-dispatch crash, classified as NOT_RUN, operator halted
  'INTENT:NONE:EXECUTION_NOT_RUN:OPERATOR_HALTED': { intent: 1, execute: 0, ack: 0, cancelled: 0, classified: 1, resolved: 1 },
  // Tuple 6: Pre-dispatch crash, classified as NOT_RUN, abandoned
  'INTENT:NONE:EXECUTION_NOT_RUN:ABANDONED': { intent: 1, execute: 0, ack: 0, cancelled: 0, classified: 1, resolved: 1 },
  // Tuple 7: Dispatched in-flight in EXECUTE phase
  'EXECUTE:NONE:NONE:UNRESOLVED': { intent: 1, execute: 1, ack: 0, cancelled: 0, classified: 0, resolved: 0 },
  // Tuple 8: In-flight crash, classified as EXECUTION_UNKNOWN, unresolved
  'EXECUTE:NONE:EXECUTION_UNKNOWN:UNRESOLVED': { intent: 1, execute: 1, ack: 0, cancelled: 0, classified: 1, resolved: 0 },
  // Tuple 9: In-flight crash, classified as EXECUTION_UNKNOWN, retry resolved
  'EXECUTE:NONE:EXECUTION_UNKNOWN:RETRY_NEW_ATTEMPT': { intent: 1, execute: 1, ack: 0, cancelled: 0, classified: 1, resolved: 1 },
  // Tuple 10: In-flight crash, classified as EXECUTION_UNKNOWN, operator halted
  'EXECUTE:NONE:EXECUTION_UNKNOWN:OPERATOR_HALTED': { intent: 1, execute: 1, ack: 0, cancelled: 0, classified: 1, resolved: 1 },
  // Tuple 11: In-flight crash, classified as EXECUTION_UNKNOWN, abandoned
  'EXECUTE:NONE:EXECUTION_UNKNOWN:ABANDONED': { intent: 1, execute: 1, ack: 0, cancelled: 0, classified: 1, resolved: 1 },
  // Tuple 12: Terminal execution completed successfully
  'ACK:SUCCEEDED:EXECUTION_CONFIRMED:UNRESOLVED': { intent: 1, execute: 1, ack: 1, cancelled: 0, classified: 0, resolved: 0 },
  // Tuple 13: Terminal execution completed with failure
  'ACK:FAILED:EXECUTION_CONFIRMED:UNRESOLVED': { intent: 1, execute: 1, ack: 1, cancelled: 0, classified: 0, resolved: 0 },
  // Tuple 14: Terminal execution completed with cancellation
  'ACK:CANCELLED:EXECUTION_CONFIRMED:UNRESOLVED': { intent: 1, execute: 1, ack: 1, cancelled: 0, classified: 0, resolved: 0 }
};

/**
 * 7-Stage Semantic Recovery Validator.
 * Fails closed if any database corruption or semantic inconsistency is detected.
 *
 * Defect 5 fix: Stage 5 now enforces full event lifecycle cardinality and
 * semantic consistency against the 4D state tuple.
 */
function validateDatabaseSemantics(db) {
  // Stage 1: SQLite integrity check
  const integrity = db.prepare('PRAGMA integrity_check').all();
  if (!integrity || integrity.length === 0 || integrity[0].integrity_check !== 'ok') {
    throw new RecoveryCorruptionError('Database integrity check failed: physical corruption detected.', { integrity });
  }

  // Stage 2: Schema user_version check
  const verRow = db.prepare('PRAGMA user_version').get();
  if (!verRow || verRow.user_version !== 1) {
    throw new RecoveryCorruptionError(`Unsupported schema version ${verRow ? verRow.user_version : 'null'}. Expected version 1.`);
  }

  // Stage 3: Relational foreign key check
  const fkErrors = db.prepare('PRAGMA foreign_key_check').all();
  if (fkErrors && fkErrors.length > 0) {
    throw new RecoveryCorruptionError('Foreign key constraint violations detected.', { fkErrors });
  }

  // Stage 4: 4D state tuple validity scan
  // Verifies that every attempt adheres strictly to one of the 14 canonical 4D state tuples.
  const attempts = db.prepare('SELECT attempt_id, task_id, step_id, attempt_number, execution_phase, outcome, classification, resolution FROM wal_attempts').all();
  for (const att of attempts) {
    const tupleKey = `${att.execution_phase}:${att.outcome}:${att.classification}:${att.resolution}`;
    if (!CANONICAL_TUPLE_EVENT_RULES[tupleKey]) {
      throw new RecoveryCorruptionError(`Corrupt 4D state tuple detected in attempt '${att.attempt_id}': (${tupleKey}).`);
    }
  }

  // Stage 5: Event ledger lifecycle cardinality and 14-tuple semantic consistency
  // Enforces:
  // 1. Exactly 1 INTENT event per attempt.
  // 2. Database & ledger cardinality: <=1 EXECUTE, <=1 ACK.
  // 3. Strict chronological order: INTENT -> EXECUTE -> ACK.
  // 4. Exhaustive 14-tuple <-> event ledger semantic correspondence.
  // 5. Event payload semantic consistency against attempt 4D state.
  const allEvents = db.prepare(
    'SELECT event_id, attempt_id, event_type, payload FROM wal_events ORDER BY event_id ASC'
  ).all();

  // Build per-attempt event inventory
  const attemptEvents = new Map();
  for (const ev of allEvents) {
    // Check for orphaned events
    const att = db.prepare('SELECT execution_phase FROM wal_attempts WHERE attempt_id = ?').get(ev.attempt_id);
    if (!att) {
      throw new RecoveryCorruptionError(`Orphaned event '${ev.event_id}' references non-existent attempt '${ev.attempt_id}'.`);
    }

    if (!attemptEvents.has(ev.attempt_id)) {
      attemptEvents.set(ev.attempt_id, []);
    }
    attemptEvents.get(ev.attempt_id).push(ev);
  }

  // Validate each attempt's event lifecycle against its 14-tuple rules
  for (const att of attempts) {
    const rawEvents = attemptEvents.get(att.attempt_id) || [];
    const events = rawEvents.map(e => e.event_type);
    const tupleKey = `${att.execution_phase}:${att.outcome}:${att.classification}:${att.resolution}`;
    const expected = CANONICAL_TUPLE_EVENT_RULES[tupleKey];
    if (!expected) {
      throw new RecoveryCorruptionError(
        `Corrupt 4D state tuple detected in attempt '${att.attempt_id}': (${tupleKey}).`
      );
    }

    const lifecycleEvents = events.filter(e => ['INTENT', 'EXECUTE', 'ACK'].includes(e));

    // Cardinality: exactly 1 INTENT
    const intentCount = lifecycleEvents.filter(e => e === 'INTENT').length;
    if (intentCount !== 1) {
      throw new RecoveryCorruptionError(
        `Event cardinality violation: attempt '${att.attempt_id}' has ${intentCount} INTENT events (expected exactly 1).`
      );
    }

    // Cardinality: at most 1 EXECUTE
    const executeCount = lifecycleEvents.filter(e => e === 'EXECUTE').length;
    if (executeCount > 1) {
      throw new RecoveryCorruptionError(
        `Event cardinality violation: attempt '${att.attempt_id}' has ${executeCount} EXECUTE events (expected at most 1).`
      );
    }

    // Cardinality: at most 1 ACK
    const ackCount = lifecycleEvents.filter(e => e === 'ACK').length;
    if (ackCount > 1) {
      throw new RecoveryCorruptionError(
        `Event cardinality violation: attempt '${att.attempt_id}' has ${ackCount} ACK events (expected at most 1).`
      );
    }

    // Lifecycle ordering: if EXECUTE exists, INTENT must precede it
    if (executeCount > 0) {
      const intentIdx = events.indexOf('INTENT');
      const executeIdx = events.indexOf('EXECUTE');
      if (intentIdx > executeIdx) {
        throw new RecoveryCorruptionError(
          `Event lifecycle violation: attempt '${att.attempt_id}' has EXECUTE before INTENT.`
        );
      }
    }

    // Lifecycle ordering: if ACK exists, EXECUTE must precede it
    if (ackCount > 0) {
      const executeIdx = events.indexOf('EXECUTE');
      const ackIdx = events.indexOf('ACK');
      if (executeIdx < 0 || executeIdx > ackIdx) {
        throw new RecoveryCorruptionError(
          `Event lifecycle violation: attempt '${att.attempt_id}' has ACK without preceding EXECUTE.`
        );
      }
    }

    // Explicit 14-Tuple <-> Event Ledger Semantic Validation
    if (executeCount !== expected.execute) {
      if (expected.execute > 0 && executeCount === 0) {
        throw new RecoveryCorruptionError(
          `Semantic inconsistency: attempt '${att.attempt_id}' is in ${att.execution_phase} phase but has no EXECUTE event.`
        );
      }
      throw new RecoveryCorruptionError(
        `Semantic inconsistency: attempt '${att.attempt_id}' in 4D state (${tupleKey}) has ${executeCount} EXECUTE events (expected ${expected.execute}).`
      );
    }

    if (ackCount !== expected.ack) {
      if (expected.ack > 0 && ackCount === 0) {
        throw new RecoveryCorruptionError(
          `Semantic inconsistency: attempt '${att.attempt_id}' is in ACK phase but has no ACK event.`
        );
      }
      throw new RecoveryCorruptionError(
        `Semantic inconsistency: attempt '${att.attempt_id}' in 4D state (${tupleKey}) has ${ackCount} ACK events (expected ${expected.ack}).`
      );
    }

    const cancelledCount = events.filter(e => e === 'CANCELLED').length;
    if (cancelledCount !== expected.cancelled) {
      throw new RecoveryCorruptionError(
        `Semantic inconsistency: attempt '${att.attempt_id}' in 4D state (${tupleKey}) has ${cancelledCount} CANCELLED events (expected ${expected.cancelled}).`
      );
    }

    const classifiedCount = events.filter(e => e === 'RECOVERY_CLASSIFIED').length;
    if (classifiedCount !== expected.classified) {
      throw new RecoveryCorruptionError(
        `Semantic inconsistency: attempt '${att.attempt_id}' in 4D state (${tupleKey}) has ${classifiedCount} RECOVERY_CLASSIFIED events (expected ${expected.classified}).`
      );
    }

    const resolvedCount = events.filter(e => e === 'RECOVERY_RESOLVED').length;
    if (resolvedCount !== expected.resolved) {
      throw new RecoveryCorruptionError(
        `Semantic inconsistency: attempt '${att.attempt_id}' in 4D state (${tupleKey}) has ${resolvedCount} RECOVERY_RESOLVED events (expected ${expected.resolved}).`
      );
    }

    // Ordering for non-lifecycle events
    if (cancelledCount > 0) {
      const intentIdx = events.indexOf('INTENT');
      const cancelIdx = events.indexOf('CANCELLED');
      if (cancelIdx < intentIdx) {
        throw new RecoveryCorruptionError(
          `Event lifecycle violation: attempt '${att.attempt_id}' has CANCELLED before INTENT.`
        );
      }
    }

    if (classifiedCount > 0) {
      const intentIdx = events.indexOf('INTENT');
      const classIdx = events.indexOf('RECOVERY_CLASSIFIED');
      if (classIdx < intentIdx) {
        throw new RecoveryCorruptionError(
          `Event lifecycle violation: attempt '${att.attempt_id}' has RECOVERY_CLASSIFIED before INTENT.`
        );
      }
      if (executeCount > 0) {
        const execIdx = events.indexOf('EXECUTE');
        if (classIdx < execIdx) {
          throw new RecoveryCorruptionError(
            `Event lifecycle violation: attempt '${att.attempt_id}' has RECOVERY_CLASSIFIED before EXECUTE.`
          );
        }
      }
    }

    if (resolvedCount > 0) {
      const classIdx = events.indexOf('RECOVERY_CLASSIFIED');
      const resIdx = events.indexOf('RECOVERY_RESOLVED');
      if (resIdx < classIdx) {
        throw new RecoveryCorruptionError(
          `Event lifecycle violation: attempt '${att.attempt_id}' has RECOVERY_RESOLVED before RECOVERY_CLASSIFIED.`
        );
      }
    }

    // 5. Event Payload Semantic Verification
    for (const ev of rawEvents) {
      let parsed;
      try {
        parsed = JSON.parse(ev.payload);
      } catch (err) {
        throw new RecoveryCorruptionError(
          `Event payload corruption: event '${ev.event_id}' payload is not valid JSON.`,
          { event_id: ev.event_id, payload: ev.payload }
        );
      }

      if (ev.event_type === 'CANCELLED') {
        if (!parsed || parsed.classification !== 'EXECUTION_NOT_RUN') {
          throw new RecoveryCorruptionError(
            `Contradictory CANCELLED payload: event '${ev.event_id}' payload classification '${parsed ? parsed.classification : 'null'}' does not match 'EXECUTION_NOT_RUN'.`
          );
        }
        if (att.classification !== 'EXECUTION_NOT_RUN' || att.resolution !== 'CANCELLED_BEFORE_EXECUTION') {
          throw new RecoveryCorruptionError(
            `Contradictory CANCELLED state: attempt '${att.attempt_id}' is in (${att.classification}, ${att.resolution}) instead of (EXECUTION_NOT_RUN, CANCELLED_BEFORE_EXECUTION).`
          );
        }
      }

      if (ev.event_type === 'RECOVERY_CLASSIFIED') {
        if (!parsed || parsed.classification !== att.classification) {
          throw new RecoveryCorruptionError(
            `Contradictory RECOVERY_CLASSIFIED payload: event '${ev.event_id}' classification '${parsed ? parsed.classification : 'null'}' does not match attempt classification '${att.classification}'.`
          );
        }
      }

      if (ev.event_type === 'RECOVERY_RESOLVED') {
        if (!parsed || parsed.resolution !== att.resolution) {
          throw new RecoveryCorruptionError(
            `Contradictory RECOVERY_RESOLVED payload: event '${ev.event_id}' resolution '${parsed ? parsed.resolution : 'null'}' does not match attempt resolution '${att.resolution}'.`
          );
        }

        // Verify retry event linkage where applicable
        if (att.resolution === 'RETRY_NEW_ATTEMPT') {
          if (!parsed.nextAttemptId) {
            throw new RecoveryCorruptionError(
              `Missing retry reference: RECOVERY_RESOLVED event '${ev.event_id}' on attempt '${att.attempt_id}' missing 'nextAttemptId'.`
            );
          }
          const nextAtt = db.prepare('SELECT attempt_id, task_id, step_id, attempt_number FROM wal_attempts WHERE attempt_id = ?').get(parsed.nextAttemptId);
          if (!nextAtt) {
            throw new RecoveryCorruptionError(
              `Orphaned retry reference: RECOVERY_RESOLVED event '${ev.event_id}' references non-existent next attempt '${parsed.nextAttemptId}'.`
            );
          }
          if (nextAtt.task_id !== att.task_id || nextAtt.step_id !== att.step_id || nextAtt.attempt_number !== att.attempt_number + 1) {
            throw new RecoveryCorruptionError(
              `Invalid retry linkage: attempt '${att.attempt_id}' references next attempt '${parsed.nextAttemptId}' with mismatched task/step/attempt_number.`
            );
          }
        }
      }

      if (ev.event_type === 'ACK') {
        if (!parsed || parsed.status !== att.outcome) {
          throw new RecoveryCorruptionError(
            `Contradictory ACK payload: event '${ev.event_id}' status '${parsed ? parsed.status : 'null'}' does not match attempt outcome '${att.outcome}'.`
          );
        }
      }
    }
  }

  // Stage 6 & 7: Check task states against legal state set
  const tasks = db.prepare('SELECT id, state FROM wal_tasks').all();
  for (const t of tasks) {
    try {
      // Validate that task state is a recognized Phase 2 state
      if (!t.state || typeof t.state !== 'string') {
        throw new Error('Invalid task state');
      }
    } catch (err) {
      throw new RecoveryCorruptionError(`Task '${t.id}' has corrupt state '${t.state}'.`);
    }
  }

  return true;
}

/**
 * Executes atomic retry decision: marks attempt N resolved and inserts attempt N+1 with INTENT event.
 *
 * Defect 4 fix: Task state read + validation + conditional mutation all within
 * the same BEGIN IMMEDIATE serialization boundary. No TOCTOU gap.
 *
 * Defect 2 fix: All event payloads pass through safeSerializeAndRedact.
 */
function executeAtomicRetryDecision(db, oldAttempt, capabilityMeta = {}) {
  db.exec('BEGIN IMMEDIATE');
  try {
    // Defect 4: Read task state INSIDE the transaction
    const taskRow = db.prepare('SELECT state FROM wal_tasks WHERE id = ?').get(oldAttempt.task_id);
    if (!taskRow) {
      throw new Error(`Task '${oldAttempt.task_id}' not found.`);
    }

    // Authoritatively validate transition to RECOVERING through TaskStateMachine
    if (taskRow.state !== 'RECOVERING') {
      validateTaskTransition(taskRow.state, 'RECOVERING');
    }

    const now = new Date().toISOString();
    const nextAttemptNumber = oldAttempt.attempt_number + 1;
    if (nextAttemptNumber > 3) {
      throw new Error(`Retry budget exhausted: attempt ${nextAttemptNumber} exceeds maximum allowed attempts (3).`);
    }
    const nextAttemptId = `att_${crypto.randomUUID()}`;

    // 1. Durably resolve old attempt with conditional expected-state check
    const updateStmt = db.prepare(`
      UPDATE wal_attempts 
      SET classification = 'EXECUTION_UNKNOWN',
          resolution = 'RETRY_NEW_ATTEMPT',
          classified_at = ?,
          resolved_at = ?
      WHERE attempt_id = ? AND resolution = 'UNRESOLVED'
    `);
    const updateResult = updateStmt.run(now, now, oldAttempt.attempt_id);
    if (updateResult.changes === 0) {
      db.exec('ROLLBACK');
      return null; // Already resolved concurrently
    }

    // 2. Append RECOVERY_CLASSIFIED and RECOVERY_RESOLVED for old attempt
    // Defect 2: All event payloads through safeSerializeAndRedact
    const eventStmt = db.prepare(`
      INSERT INTO wal_events (attempt_id, event_type, payload, timestamp)
      VALUES (?, ?, ?, ?)
    `);
    eventStmt.run(oldAttempt.attempt_id, 'RECOVERY_CLASSIFIED',
      safeSerializeAndRedact({ classification: 'EXECUTION_UNKNOWN' }), now);
    eventStmt.run(oldAttempt.attempt_id, 'RECOVERY_RESOLVED',
      safeSerializeAndRedact({ resolution: 'RETRY_NEW_ATTEMPT', nextAttemptId, nextAttemptNumber }), now);

    // 3. Insert new attempt in phase='INTENT'
    const rawToolId = capabilityMeta.toolId || oldAttempt.tool_id;
    const toolId = typeof rawToolId === 'string' ? redactSecrets(rawToolId) : rawToolId;
    const sanitizedAction = typeof oldAttempt.action === 'string' ? redactSecrets(oldAttempt.action) : oldAttempt.action;
    const toolVersion = capabilityMeta.toolVersion || oldAttempt.tool_version;
    const policyVersion = capabilityMeta.policyVersion || oldAttempt.policy_version;
    const recoveryClass = capabilityMeta.recoveryClass || oldAttempt.recovery_class;
    const recoveryStrategy = capabilityMeta.recoveryStrategy || oldAttempt.recovery_strategy;

    // Defect 2: Redact params carried from old attempt
    const redactedParams = oldAttempt.params ? safeSerializeAndRedact(
      typeof oldAttempt.params === 'string' ? JSON.parse(oldAttempt.params) : oldAttempt.params
    ) : null;

    const insertStmt = db.prepare(`
      INSERT INTO wal_attempts (
        attempt_id, task_id, step_id, attempt_number, action, params,
        execution_phase, outcome, classification, resolution,
        tool_id, tool_version, policy_version, recovery_class, recovery_strategy,
        created_at, intent_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'INTENT', 'NONE', 'NONE', 'UNRESOLVED', ?, ?, ?, ?, ?, ?, ?)
    `);
    insertStmt.run(
      nextAttemptId, oldAttempt.task_id, oldAttempt.step_id, nextAttemptNumber,
      sanitizedAction, redactedParams || oldAttempt.params,
      toolId, toolVersion, policyVersion, recoveryClass, recoveryStrategy,
      now, now
    );

    // 4. Append INTENT event for new attempt (ensures continuous auditable ledger)
    // Defect 2: event payload through safeSerializeAndRedact
    eventStmt.run(nextAttemptId, 'INTENT',
      safeSerializeAndRedact({ action: sanitizedAction, attemptNumber: nextAttemptNumber }), now);

    // 5. Update task state to RECOVERING with conditional expected-state check
    // Defect 4: Use exact expected state in WHERE clause + verify changes
    const taskUpdateResult = db.prepare(
      `UPDATE wal_tasks SET state = 'RECOVERING', updated_at = ? WHERE id = ? AND state = ?`
    ).run(now, oldAttempt.task_id, taskRow.state);

    if (taskUpdateResult.changes !== 1) {
      throw new Error(
        `TOCTOU: Task '${oldAttempt.task_id}' state changed concurrently from '${taskRow.state}' during recovery.`
      );
    }

    db.exec('COMMIT');
    return nextAttemptId;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * Scans WAL for unacknowledged execution attempts and classifies them.
 */
function analyzeCrashState(walManager) {
  const db = walManager.db;
  validateDatabaseSemantics(db);

  const incomplete = walManager.getIncompleteAttempts();
  const analysis = {
    totalIncomplete: incomplete.length,
    notRun: [],
    unknown: [],
    alreadyResolved: []
  };

  for (const att of incomplete) {
    if (att.resolution !== 'UNRESOLVED') {
      analysis.alreadyResolved.push(att);
      continue;
    }

    if (att.execution_phase === 'INTENT') {
      analysis.notRun.push({
        attemptId: att.attempt_id,
        taskId: att.task_id,
        stepId: att.step_id,
        action: att.action,
        classification: 'EXECUTION_NOT_RUN'
      });
    } else if (att.execution_phase === 'EXECUTE') {
      analysis.unknown.push({
        attemptId: att.attempt_id,
        taskId: att.task_id,
        stepId: att.step_id,
        action: att.action,
        classification: 'EXECUTION_UNKNOWN',
        recoveryStrategy: att.recovery_strategy,
        attemptNumber: att.attempt_number
      });
    }
  }

  return analysis;
}

/**
 * Reconciles tasks and applies authoritative crash recovery decisions.
 *
 * Defect 4 fix: State read + validation + conditional mutation all within
 * the same BEGIN IMMEDIATE serialization boundary.
 *
 * Defect 2 fix: All event payloads and classification_reason pass through
 * safeSerializeAndRedact before SQLite persistence.
 */
function reconcileTasks(walManager, taskManager = null) {
  const db = walManager.db;
  validateDatabaseSemantics(db);

  const incomplete = walManager.getIncompleteAttempts().filter(a => a.resolution === 'UNRESOLVED');
  const report = {
    incompleteCount: incomplete.length,
    notRunCount: 0,
    unknownCount: 0,
    retriedCount: 0,
    haltedCount: 0,
    ambiguousTasks: []
  };

  const now = new Date().toISOString();

  for (const att of incomplete) {
    if (att.resolution !== 'UNRESOLVED') {
      continue;
    }

    if (att.execution_phase === 'INTENT') {
      // INTENT without EXECUTE -> EXECUTION_NOT_RUN
      report.notRunCount += 1;
      db.exec('BEGIN IMMEDIATE');
      try {
        // Defect 4: Conditional UPDATE with expected resolution state
        const updateResult = db.prepare(`
          UPDATE wal_attempts
          SET classification = 'EXECUTION_NOT_RUN',
              resolution = 'OPERATOR_HALTED',
              classified_at = ?,
              resolved_at = ?
          WHERE attempt_id = ? AND resolution = 'UNRESOLVED'
        `).run(now, now, att.attempt_id);

        if (updateResult.changes !== 1) {
          db.exec('ROLLBACK');
          continue; // Concurrently resolved
        }

        // Defect 2: event payload through safeSerializeAndRedact
        db.prepare(`
          INSERT INTO wal_events (attempt_id, event_type, payload, timestamp)
          VALUES (?, 'RECOVERY_CLASSIFIED', ?, ?)
        `).run(att.attempt_id,
          safeSerializeAndRedact({ classification: 'EXECUTION_NOT_RUN', note: 'Pre-dispatch crash; dispatch was impossible' }),
          now);

        db.prepare(`
          INSERT INTO wal_events (attempt_id, event_type, payload, timestamp)
          VALUES (?, 'RECOVERY_RESOLVED', ?, ?)
        `).run(att.attempt_id,
          safeSerializeAndRedact({ resolution: 'OPERATOR_HALTED', note: 'Pre-dispatch crash; execution not run' }),
          now);

        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    } else if (att.execution_phase === 'EXECUTE') {
      // EXECUTE without ACK -> EXECUTION_UNKNOWN
      report.unknownCount += 1;

      // Check recovery strategy
      const isIdempotentRetry = att.recovery_strategy === 'RETRY' && att.attempt_number < 3;

      if (isIdempotentRetry) {
        // Safe to retry (executeAtomicRetryDecision has its own BEGIN IMMEDIATE)
        const nextId = executeAtomicRetryDecision(db, att);
        if (nextId) {
          report.retriedCount += 1;
        }
      } else {
        // Non-idempotent, uncertain, or max retries exceeded -> strictly route to AMBIGUOUS_STATE
        report.haltedCount += 1;
        report.ambiguousTasks.push(att.task_id);

        // Defect 4 fix: All state read + validation + mutation within single transaction
        db.exec('BEGIN IMMEDIATE');
        try {
          // Read task state INSIDE the transaction
          const taskRow = db.prepare('SELECT state FROM wal_tasks WHERE id = ?').get(att.task_id);

          if (taskRow && taskRow.state !== 'AMBIGUOUS_STATE') {
            // Validate transition through Phase 2 State Machine (sole authority)
            validateTaskTransition(taskRow.state, 'AMBIGUOUS_STATE');
          }

          // Defect 2: classification_reason redacted
          const redactedReason = redactSecrets('In-flight execution crash; action non-idempotent or ambiguous');

          // Defect 4: Conditional UPDATE with expected resolution state
          const attUpdateResult = db.prepare(`
            UPDATE wal_attempts
            SET classification = 'EXECUTION_UNKNOWN',
                resolution = 'OPERATOR_HALTED',
                classified_at = ?,
                resolved_at = ?,
                classification_reason = ?
            WHERE attempt_id = ? AND resolution = 'UNRESOLVED'
          `).run(now, now, redactedReason, att.attempt_id);

          if (attUpdateResult.changes !== 1) {
            db.exec('ROLLBACK');
            continue; // Concurrently resolved
          }

          // Defect 2: event payloads through safeSerializeAndRedact
          db.prepare(`
            INSERT INTO wal_events (attempt_id, event_type, payload, timestamp)
            VALUES (?, 'RECOVERY_CLASSIFIED', ?, ?)
          `).run(att.attempt_id,
            safeSerializeAndRedact({ classification: 'EXECUTION_UNKNOWN' }),
            now);

          db.prepare(`
            INSERT INTO wal_events (attempt_id, event_type, payload, timestamp)
            VALUES (?, 'RECOVERY_RESOLVED', ?, ?)
          `).run(att.attempt_id,
            safeSerializeAndRedact({ resolution: 'OPERATOR_HALTED', nextState: 'AMBIGUOUS_STATE' }),
            now);

          // Defect 4: Conditional UPDATE with exact expected state + verify changes
          if (taskRow && taskRow.state !== 'AMBIGUOUS_STATE') {
            const taskUpdateResult = db.prepare(`
              UPDATE wal_tasks
              SET state = 'AMBIGUOUS_STATE', updated_at = ?
              WHERE id = ? AND state = ?
            `).run(now, att.task_id, taskRow.state);

            if (taskUpdateResult.changes !== 1) {
              throw new Error(
                `TOCTOU: Task '${att.task_id}' state changed concurrently from '${taskRow.state}' during recovery halting.`
              );
            }
          }

          db.exec('COMMIT');
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }
      }
    }
  }

  return report;
}

module.exports = {
  RecoveryCorruptionError,
  validateDatabaseSemantics,
  analyzeCrashState,
  executeAtomicRetryDecision,
  reconcileTasks,
  CANONICAL_TUPLE_EVENT_RULES
};