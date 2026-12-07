/* ===========================================================================
 * FRIDAY 2.0 � Agent Persistence: High-Performance WAL Manager
 * ---------------------------------------------------------------------------
 * Implements the serialized SQLite Write-Ahead Log manager using Node 24's
 * native DatabaseSync engine.
 *
 * Invariants:
 *   - The Cardinal Invariant: INTENT is committed before authorization;
 *     EXECUTE is committed before external side-effect dispatch;
 *     ACK is committed only after definitive result.
 *   - Atomic Transactions: All state updates use BEGIN IMMEDIATE on a single
 *     serialized connection. No external I/O under the transaction lock.
 *   - Deep Fail-Closed Redaction: All persistent data is sanitized via redactSecrets().
 *   - Quota Enforcement: Total database size (db + wal + shm) <= 100MB.
 *   - Forensics: Historical attempts and events are permanent and immutable.
 *   - TaskStateMachine Authority: All task state transitions validated by
 *     Phase 2 TaskStateMachine before persistence. recordTask() does not
 *     contain its own authorization concept.
 *   - Cancellation Linearization: Cancel-vs-EXECUTE decision is made within
 *     a single BEGIN IMMEDIATE transaction. No nested WAL transactions.
 * ========================================================================= */

'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const { initSchema } = require('./wal_schema.cjs');
const { validateTaskTransition, isTerminalTaskState } = require('../runtime/task_state.cjs');
const { redactSecrets } = require('../../services/recovery_manager.cjs');

const MAX_PAYLOAD_BYTES = 1024 * 1024; // 1 MB
const MAX_DATABASE_BYTES = 100 * 1024 * 1024; // 100 MB
const MAX_ATTEMPTS_PER_STEP = 3;

class PersistenceSecurityError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PersistenceSecurityError';
    this.code = 'ERR_PERSISTENCE_SECURITY';
  }
}

class QuotaExceededError extends Error {
  constructor(message) {
    super(message);
    this.name = 'QuotaExceededError';
    this.code = 'ERR_QUOTA_EXCEEDED';
  }
}

/**
 * Sanitizes and safely serializes objects for SQLite JSON storage.
 * Fails closed if serialization or redaction fails.
 */
function safeSerializeAndRedact(data) {
  if (data === undefined || data === null) {
    return null;
  }
  try {
    const sanitized = redactSecrets(data);
    const json = JSON.stringify(sanitized);
    if (!json) return null;
    if (Buffer.byteLength(json, 'utf8') > MAX_PAYLOAD_BYTES) {
      throw new Error(`Payload size exceeds maximum allowed limit of ${MAX_PAYLOAD_BYTES} bytes.`);
    }
    return json;
  } catch (err) {
    throw new PersistenceSecurityError(`Persistence rejected due to redaction/serialization failure: ${err.message}`);
  }
}

/**
 * High-performance Write-Ahead Log Manager for FRIDAY 2.0.
 */
class WALManager {
  constructor(options = {}) {
    this.appRoot = options.appRoot || path.resolve(__dirname, '../../..');
    this.dbPath = options.dbPath || process.env.FRIDAY_WAL_PATH || path.join(this.appRoot, 'data', 'tasks', 'wal.sqlite');
    this.isClosed = false;

    // Ensure directory exists
    const dir = path.dirname(this.dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    // Open single serialized connection
    this.db = new DatabaseSync(this.dbPath);
    initSchema(this.db);
    this._prepareStatements();
  }

  _prepareStatements() {
    // Defect 3 fix: Separate INSERT (new task, no upsert) from UPDATE
    this.stmtInsertTaskNew = this.db.prepare(`
      INSERT INTO wal_tasks (id, goal, state, metadata, created_at, updated_at, completed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    this.stmtUpdateTask = this.db.prepare(`
      UPDATE wal_tasks
      SET goal = ?, state = ?, metadata = ?, updated_at = ?, completed_at = ?
      WHERE id = ?
    `);

    this.stmtGetTask = this.db.prepare('SELECT * FROM wal_tasks WHERE id = ?');
    this.stmtUpdateTaskState = this.db.prepare('UPDATE wal_tasks SET state = ?, updated_at = ?, completed_at = ? WHERE id = ?');

    this.stmtInsertStep = this.db.prepare(`
      INSERT OR IGNORE INTO wal_steps (step_id, task_id, step_index, action, created_at)
      VALUES (?, ?, ?, ?, ?)
    `);

    this.stmtGetStep = this.db.prepare('SELECT * FROM wal_steps WHERE step_id = ?');

    this.stmtInsertAttempt = this.db.prepare(`
      INSERT INTO wal_attempts (
        attempt_id, task_id, step_id, attempt_number, action, params,
        execution_phase, outcome, classification, resolution,
        tool_id, tool_version, policy_version, recovery_class, recovery_strategy,
        created_at, intent_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'INTENT', 'NONE', 'NONE', 'UNRESOLVED', ?, ?, ?, ?, ?, ?, ?)
    `);

    this.stmtGetAttempt = this.db.prepare('SELECT * FROM wal_attempts WHERE attempt_id = ?');
    this.stmtGetAttemptsByStep = this.db.prepare('SELECT * FROM wal_attempts WHERE step_id = ? ORDER BY attempt_number ASC');
    this.stmtGetIncompleteAttempts = this.db.prepare("SELECT * FROM wal_attempts WHERE execution_phase != 'ACK' ORDER BY created_at ASC");

    this.stmtCommitExecute = this.db.prepare(`
      UPDATE wal_attempts
      SET execution_phase = 'EXECUTE', execute_at = ?
      WHERE attempt_id = ? AND execution_phase = 'INTENT' AND outcome = 'NONE'
    `);

    this.stmtCommitAck = this.db.prepare(`
      UPDATE wal_attempts
      SET execution_phase = 'ACK',
          outcome = ?,
          classification = 'EXECUTION_CONFIRMED',
          ack_at = ?,
          result = ?,
          error = ?
      WHERE attempt_id = ? AND execution_phase = 'EXECUTE'
    `);

    this.stmtLinearizeCancel = this.db.prepare(`
      UPDATE wal_attempts
      SET outcome = 'CANCELLED',
          classification = 'EXECUTION_NOT_RUN',
          resolution = 'CANCELLED_BEFORE_EXECUTION',
          resolved_at = ?
      WHERE attempt_id = ? AND execution_phase = 'INTENT' AND outcome = 'NONE'
    `);

    this.stmtInsertEvent = this.db.prepare(`
      INSERT INTO wal_events (attempt_id, event_type, payload, timestamp)
      VALUES (?, ?, ?, ?)
    `);

    this.stmtGetEventsByAttempt = this.db.prepare('SELECT * FROM wal_events WHERE attempt_id = ? ORDER BY event_id ASC');
  }

  /**
   * Checks aggregate database storage size against the 100MB quota.
   */
  checkQuota() {
    let totalSize = 0;
    const paths = [
      this.dbPath,
      `${this.dbPath}-wal`,
      `${this.dbPath}-shm`
    ];

    for (const p of paths) {
      if (fs.existsSync(p)) {
        try {
          const stat = fs.statSync(p);
          totalSize += stat.size;
        } catch {
          // Ignore transient file lock stats
        }
      }
    }

    if (totalSize > MAX_DATABASE_BYTES) {
      throw new QuotaExceededError(`Aggregate WAL database size (${Math.round(totalSize / (1024 * 1024))}MB) exceeds maximum quota of 100MB.`);
    }

    return totalSize;
  }

  /**
   * Durably records a new Task.
   *
   * DEFECT 3 FIX: TaskStateMachine is the sole authority for task state.
   * - New tasks: initial state MUST be 'CREATED'. No alternate authorization.
   * - Existing tasks: state transition validated through validateTaskTransition().
   * - No ON CONFLICT upsert that could bypass state machine authority.
   */
  recordTask(task) {
    this.checkQuota();
    const now = new Date().toISOString();
    // Defect 2: redact all persisted fields through the single sanitization boundary
    const sanitizedGoal = typeof task.goal === 'string' ? redactSecrets(task.goal) : task.goal;
    const metadataJson = safeSerializeAndRedact(task.metadata || {});

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const existing = this.stmtGetTask.get(task.id);

      if (existing) {
        // Existing task: state transition must go through TaskStateMachine
        if (task.state !== existing.state) {
          validateTaskTransition(existing.state, task.state);
        }
        const completedAt = isTerminalTaskState(task.state) ? (task.completedAt || now) : null;
        this.stmtUpdateTask.run(
          sanitizedGoal,
          task.state,
          metadataJson,
          task.updatedAt || now,
          completedAt,
          task.id
        );
      } else {
        // New task: initial state MUST be 'CREATED'
        if (task.state !== 'CREATED') {
          throw new Error(
            `Cannot create new task with state '${task.state}'. ` +
            `New tasks must start in 'CREATED' state. Use updateTaskState() for transitions.`
          );
        }
        this.stmtInsertTaskNew.run(
          task.id,
          sanitizedGoal,
          task.state,
          metadataJson,
          task.createdAt || now,
          task.updatedAt || now,
          task.completedAt || null
        );
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  /**
   * Updates task state enforcing Phase 2 TaskStateMachine validity.
   */
  updateTaskState(taskId, nextState) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const current = this.stmtGetTask.get(taskId);
      if (!current) {
        throw new Error(`Cannot update state for non-existent task '${taskId}'.`);
      }

      // Strict validation through Phase 2 State Machine
      validateTaskTransition(current.state, nextState);

      const now = new Date().toISOString();
      const completedAt = isTerminalTaskState(nextState) ? now : null;

      // Defect 4: Conditional UPDATE with exact expected state
      const result = this.db.prepare(
        'UPDATE wal_tasks SET state = ?, updated_at = ?, completed_at = ? WHERE id = ? AND state = ?'
      ).run(nextState, now, completedAt, taskId, current.state);

      if (result.changes !== 1) {
        throw new Error(
          `TOCTOU: Task '${taskId}' state changed concurrently from '${current.state}' before transition to '${nextState}' could commit.`
        );
      }

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  /**
   * Records a logical task step.
   * Defect 2: Action field is redacted through the sanitization boundary.
   */
  recordStep(taskId, stepId, stepIndex, action) {
    const now = new Date().toISOString();
    // Defect 2 fix: redact action through the single sanitization boundary
    const sanitizedAction = typeof action === 'string' ? redactSecrets(action) : action;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.stmtInsertStep.run(stepId, taskId, stepIndex, sanitizedAction, now);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  /**
   * Creates a new execution attempt in INTENT phase.
   * Commits INTENT record and appends INTENT event atomically.
   */
  createAttempt(taskId, stepId, action, params, capabilityMeta = {}) {
    this.checkQuota();

    // Check attempt limits
    const existing = this.stmtGetAttemptsByStep.all(stepId);
    if (existing.length >= MAX_ATTEMPTS_PER_STEP) {
      throw new Error(`Maximum attempts per step (${MAX_ATTEMPTS_PER_STEP}) exceeded for step '${stepId}'.`);
    }

    const nextAttemptNumber = existing.length + 1;
    const attemptId = `att_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    // Defect 2: params redacted through sanitization boundary
    const paramsJson = safeSerializeAndRedact(params || {});
    // Defect 2: action and toolId redacted through sanitization boundary
    const sanitizedAction = typeof action === 'string' ? redactSecrets(action) : action;
    const rawToolId = capabilityMeta.toolId || capabilityMeta.tool_id || sanitizedAction;
    const sanitizedToolId = typeof rawToolId === 'string' ? redactSecrets(rawToolId) : rawToolId;

    const toolVersion = capabilityMeta.toolVersion || capabilityMeta.tool_version || '1.0.0';
    const policyVersion = capabilityMeta.policyVersion || capabilityMeta.policy_version || 'v2';
    const recoveryClass = capabilityMeta.recoveryClass || capabilityMeta.recovery_class || 'NON_IDEMPOTENT';
    const recoveryStrategy = capabilityMeta.recoveryStrategy || capabilityMeta.recovery_strategy || 'AMBIGUOUS';

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.stmtInsertAttempt.run(
        attemptId, taskId, stepId, nextAttemptNumber, sanitizedAction, paramsJson,
        sanitizedToolId, toolVersion, policyVersion, recoveryClass, recoveryStrategy,
        now, now
      );

      // Append INTENT event in same transaction
      // Defect 2: event payload redacted through sanitization boundary
      this.stmtInsertEvent.run(
        attemptId,
        'INTENT',
        safeSerializeAndRedact({ action: sanitizedAction, attemptNumber: nextAttemptNumber, params }),
        now
      );

      this.db.exec('COMMIT');
      return this.stmtGetAttempt.get(attemptId);
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  /**
   * Atomic cancel-vs-EXECUTE linearization point.
   *
   * DEFECT 1 FIX: One BEGIN IMMEDIATE transaction owns the complete
   * cancel-vs-EXECUTE decision. No nested WAL transaction. No JavaScript
   * mutex. Cancellation and EXECUTE are mutually exclusive conditional
   * transitions from INTENT within the same SQLite write lock.
   *
   * Returns:
   *   { cancelled: true }  � cancellation won, attempt is CANCELLED_BEFORE_EXECUTION
   *   { cancelled: false, attempt: {...} } � EXECUTE won, dispatch is authorized
   */
  commitExecuteWithCancellationCheck(attemptId, token) {
    const now = new Date().toISOString();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      // Under the write lock: initial inspection of the cancellation token state
      if (token && token.isCancellationRequested) {
        // Cancellation wins: transition INTENT -> CANCELLED_BEFORE_EXECUTION
        const cancelResult = this.stmtLinearizeCancel.run(now, attemptId);
        if (cancelResult.changes === 0) {
          // Attempt already moved past INTENT or already cancelled
          throw new Error(`Cannot cancel attempt '${attemptId}': not in INTENT phase or already cancelled.`);
        }
        const reason = (token.reason || 'Operation cancelled before dispatch.');
        this.stmtInsertEvent.run(
          attemptId,
          'CANCELLED',
          safeSerializeAndRedact({ reason, classification: 'EXECUTION_NOT_RUN' }),
          now
        );
        this.db.exec('COMMIT');
        return { cancelled: true };
      }

      // Stage EXECUTE under a savepoint within the outer BEGIN IMMEDIATE transaction
      // INVARIANT: Outer write lock remains continuously held; never released
      this.db.exec('SAVEPOINT stage_exec');
      const execResult = this.stmtCommitExecute.run(now, attemptId);
      if (execResult.changes === 0) {
        throw new Error(
          `Cannot commit EXECUTE for attempt '${attemptId}': attempt is not in INTENT phase or has been cancelled.`
        );
      }
      this.stmtInsertEvent.run(
        attemptId,
        'EXECUTE',
        safeSerializeAndRedact({ executedAt: now }),
        now
      );

      // Pre-commit verification: cancellation wins whenever requested before EXECUTE COMMIT
      if (token && token.isCancellationRequested) {
        // Revert staged EXECUTE back to savepoint WITHOUT releasing the outer BEGIN IMMEDIATE lock
        this.db.exec('ROLLBACK TO stage_exec');
        this.db.exec('RELEASE stage_exec');
        const cancelResult = this.stmtLinearizeCancel.run(now, attemptId);
        if (cancelResult.changes === 0) {
          throw new Error(`Cannot cancel attempt '${attemptId}': not in INTENT phase or already cancelled.`);
        }
        const reason = (token.reason || 'Operation cancelled before dispatch (pre-commit).');
        this.stmtInsertEvent.run(
          attemptId,
          'CANCELLED',
          safeSerializeAndRedact({ reason, classification: 'EXECUTION_NOT_RUN' }),
          now
        );
        this.db.exec('COMMIT');
        return { cancelled: true };
      }

      this.db.exec('RELEASE stage_exec');
      this.db.exec('COMMIT');
      return { cancelled: false, attempt: this.stmtGetAttempt.get(attemptId) };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch (_) {}
      throw err;
    }
  }

  linearizeCancellation(attemptId, reason = 'Cancelled before execution authorization.') {
    const now = new Date().toISOString();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = this.stmtLinearizeCancel.run(now, attemptId);
      if (result.changes === 0) {
        // Attempt already advanced beyond INTENT or cancelled
        this.db.exec('ROLLBACK');
        return false;
      }

      this.stmtInsertEvent.run(
        attemptId,
        'CANCELLED',
        safeSerializeAndRedact({ reason, classification: 'EXECUTION_NOT_RUN' }),
        now
      );

      this.db.exec('COMMIT');
      return true;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  /**
   * Commits EXECUTE phase barrier. Once committed, dispatch is authorized.
   * For cancellable paths, use commitExecuteWithCancellationCheck() instead.
   */
  commitExecute(attemptId) {
    const now = new Date().toISOString();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = this.stmtCommitExecute.run(now, attemptId);
      if (result.changes === 0) {
        throw new Error(`Cannot commit EXECUTE for attempt '${attemptId}': attempt is not in INTENT phase or has been cancelled.`);
      }

      this.stmtInsertEvent.run(
        attemptId,
        'EXECUTE',
        safeSerializeAndRedact({ executedAt: now }),
        now
      );

      this.db.exec('COMMIT');
      return this.stmtGetAttempt.get(attemptId);
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  /**
   * Commits ACK phase upon definitive completion.
   * Status must be SUCCEEDED, FAILED, or CANCELLED.
   */
  commitAck(attemptId, outcomeData = {}) {
    const status = outcomeData.status;
    if (!status || (status !== 'SUCCEEDED' && status !== 'FAILED' && status !== 'CANCELLED')) {
      throw new TypeError(`Invalid ACK outcome status '${status}'. Must be 'SUCCEEDED', 'FAILED', or 'CANCELLED'.`);
    }

    const now = new Date().toISOString();
    // Defect 2: result and error redacted through sanitization boundary
    const resultJson = safeSerializeAndRedact(outcomeData.result || null);
    const errorJson = safeSerializeAndRedact(outcomeData.error || null);

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const res = this.stmtCommitAck.run(status, now, resultJson, errorJson, attemptId);
      if (res.changes === 0) {
        throw new Error(`Cannot commit ACK for attempt '${attemptId}': attempt is not in EXECUTE phase.`);
      }

      // Defect 2: ACK event payload redacted
      this.stmtInsertEvent.run(
        attemptId,
        'ACK',
        safeSerializeAndRedact({ status, result: outcomeData.result, error: outcomeData.error }),
        now
      );

      this.db.exec('COMMIT');
      return this.stmtGetAttempt.get(attemptId);
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  /**
   * Retrieves an attempt by ID.
   */
  getAttempt(attemptId) {
    return this.stmtGetAttempt.get(attemptId) || null;
  }

  /**
   * Retrieves all attempts for a step.
   */
  getStepAttempts(stepId) {
    return this.stmtGetAttemptsByStep.all(stepId);
  }

  /**
   * Retrieves all incomplete attempts.
   */
  getIncompleteAttempts() {
    return this.stmtGetIncompleteAttempts.all();
  }

  /**
   * Retrieves task by ID.
   */
  getTask(taskId) {
    return this.stmtGetTask.get(taskId) || null;
  }

  /**
   * Retrieves events for an attempt in commit order (event_id ASC).
   */
  getAttemptEvents(attemptId) {
    return this.stmtGetEventsByAttempt.all(attemptId);
  }

  /**
   * Orderly shutdown of the WAL manager.
   * Runs checkpoint, but NEVER deletes -wal or -shm files.
   */
  close() {
    if (this.isClosed) return;
    this.isClosed = true;

    try {
      this.db.exec('PRAGMA wal_checkpoint(PASSIVE);');
    } catch {
      // Checkpoint failure is non-fatal; SQLite will checkpoint on next connection
    }

    try {
      this.db.close();
    } catch {
      // Close connection
    }
  }
}

module.exports = {
  WALManager,
  PersistenceSecurityError,
  QuotaExceededError,
  safeSerializeAndRedact,
  MAX_PAYLOAD_BYTES,
  MAX_DATABASE_BYTES,
  MAX_ATTEMPTS_PER_STEP
};