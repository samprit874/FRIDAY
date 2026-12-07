/* ===========================================================================
 * FRIDAY 2.0 — Agent Persistence: WAL Schema & Database Engine
 * ---------------------------------------------------------------------------
 * Implements the SQLite schema, PRAGMA durability configuration, canonical
 * four-dimensional state tuple constraints, and lifecycle integrity triggers.
 *
 * Invariants:
 *   - Durability: PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL.
 *   - Forensic Immutability: Delete operations on wal_attempts and wal_events
 *     are strictly blocked by triggers (RAISE(ABORT)).
 *   - Lifecycle Progression: Triggers enforce INTENT -> EXECUTE -> ACK.
 *   - 4D State Space: Inline CHECK constraint rejects all non-canonical permutations.
 *   - Schema Version Gate: Controlled via PRAGMA user_version = 1.
 * ========================================================================= */

'use strict';

const SCHEMA_VERSION = 1;

const PRAGMAS = [
  'PRAGMA journal_mode = WAL;',
  'PRAGMA synchronous = FULL;',
  'PRAGMA foreign_keys = ON;',
  'PRAGMA busy_timeout = 5000;'
];

const SCHEMA_DDL = `
-- 1. Tasks Table (Durable Task Header)
CREATE TABLE IF NOT EXISTS wal_tasks (
  id TEXT PRIMARY KEY,
  goal TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN (
    'CREATED', 'PLANNING', 'READY', 'RUNNING', 'WAITING', 
    'VERIFYING', 'RECOVERING', 'BLOCKED', 'AMBIGUOUS_STATE', 
    'COMPLETED', 'FAILED', 'CANCELLED'
  )),
  metadata TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);

-- 2. Steps Table (Logical Step Identities)
CREATE TABLE IF NOT EXISTS wal_steps (
  step_id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES wal_tasks(id) ON DELETE RESTRICT,
  step_index INTEGER NOT NULL,
  action TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(task_id, step_index),
  UNIQUE(task_id, step_id)
);

-- 3. Attempts Table (Stateful Attempt Record with 4D CHECK)
CREATE TABLE IF NOT EXISTS wal_attempts (
  attempt_id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  step_id TEXT NOT NULL,
  attempt_number INTEGER NOT NULL CHECK(attempt_number >= 1 AND attempt_number <= 3),
  action TEXT NOT NULL,
  params TEXT,
  
  -- Decoupled 4D Dimensions
  execution_phase TEXT NOT NULL CHECK(execution_phase IN ('INTENT', 'EXECUTE', 'ACK')),
  outcome TEXT NOT NULL CHECK(outcome IN ('NONE', 'SUCCEEDED', 'FAILED', 'CANCELLED')),
  classification TEXT NOT NULL CHECK(classification IN ('NONE', 'EXECUTION_NOT_RUN', 'EXECUTION_UNKNOWN', 'EXECUTION_CONFIRMED')),
  resolution TEXT NOT NULL CHECK(resolution IN ('UNRESOLVED', 'RETRY_NEW_ATTEMPT', 'OPERATOR_HALTED', 'ABANDONED', 'CANCELLED_BEFORE_EXECUTION')),
  
  -- Capability Identity & Frozen Policy
  tool_id TEXT NOT NULL,
  tool_version TEXT NOT NULL,
  policy_version TEXT NOT NULL,
  recovery_class TEXT NOT NULL CHECK(recovery_class IN ('READ_ONLY', 'IDEMPOTENT', 'NON_IDEMPOTENT', 'UNKNOWN')),
  recovery_strategy TEXT NOT NULL CHECK(recovery_strategy IN ('VERIFY_THEN_RETRY', 'RETRY', 'AMBIGUOUS')),
  
  -- Observational Timestamps (RFC 3339 UTC)
  created_at TEXT NOT NULL,
  intent_at TEXT NOT NULL,
  execute_at TEXT,
  ack_at TEXT,
  classified_at TEXT,
  resolved_at TEXT,
  
  -- Outcome Payloads
  result TEXT,
  error TEXT,
  classification_reason TEXT,

  -- Cross-Entity Integrity Constraints
  FOREIGN KEY(task_id, step_id) REFERENCES wal_steps(task_id, step_id) ON DELETE RESTRICT,
  UNIQUE(step_id, attempt_number),

  -- Canonical 4D State Tuple Constraint (Tuples 1-14)
  CHECK (
    (execution_phase = 'INTENT'  AND outcome = 'NONE'      AND classification = 'NONE'              AND resolution = 'UNRESOLVED') OR
    (execution_phase = 'INTENT'  AND outcome = 'CANCELLED' AND classification = 'EXECUTION_NOT_RUN' AND resolution = 'CANCELLED_BEFORE_EXECUTION') OR
    (execution_phase = 'INTENT'  AND outcome = 'NONE'      AND classification = 'EXECUTION_NOT_RUN' AND resolution IN ('UNRESOLVED', 'RETRY_NEW_ATTEMPT', 'OPERATOR_HALTED', 'ABANDONED')) OR
    (execution_phase = 'EXECUTE' AND outcome = 'NONE'      AND classification = 'NONE'              AND resolution = 'UNRESOLVED') OR
    (execution_phase = 'EXECUTE' AND outcome = 'NONE'      AND classification = 'EXECUTION_UNKNOWN' AND resolution IN ('UNRESOLVED', 'RETRY_NEW_ATTEMPT', 'OPERATOR_HALTED', 'ABANDONED')) OR
    (execution_phase = 'ACK'     AND outcome IN ('SUCCEEDED', 'FAILED', 'CANCELLED') AND classification = 'EXECUTION_CONFIRMED' AND resolution = 'UNRESOLVED')
  )
);

-- 4. Append-Only Audit Event Ledger (Immutable Historical Evidence)
CREATE TABLE IF NOT EXISTS wal_events (
  event_id INTEGER PRIMARY KEY AUTOINCREMENT,
  attempt_id TEXT NOT NULL REFERENCES wal_attempts(attempt_id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL CHECK(event_type IN ('INTENT', 'EXECUTE', 'ACK', 'RECOVERY_CLASSIFIED', 'RECOVERY_RESOLVED', 'CANCELLED')),
  payload TEXT NOT NULL,
  timestamp TEXT NOT NULL
);

-- Indices
CREATE INDEX IF NOT EXISTS idx_wal_attempts_phase ON wal_attempts(execution_phase);
CREATE INDEX IF NOT EXISTS idx_wal_attempts_task_step ON wal_attempts(task_id, step_id);
CREATE INDEX IF NOT EXISTS idx_wal_tasks_state ON wal_tasks(state);
CREATE INDEX IF NOT EXISTS idx_wal_events_attempt ON wal_events(attempt_id);

-- Partial UNIQUE index: enforces at most 1 INTENT, 1 EXECUTE, 1 ACK per attempt
CREATE UNIQUE INDEX IF NOT EXISTS idx_wal_events_lifecycle_unique
ON wal_events(attempt_id, event_type)
WHERE event_type IN ('INTENT', 'EXECUTE', 'ACK');
`;

const TRIGGERS_DDL = `
-- Trigger 1: EXECUTE requires existing phase to be INTENT
CREATE TRIGGER IF NOT EXISTS trg_enforce_intent_before_execute
BEFORE UPDATE OF execution_phase ON wal_attempts
FOR EACH ROW
WHEN NEW.execution_phase = 'EXECUTE' AND OLD.execution_phase != 'INTENT'
BEGIN
  SELECT RAISE(ABORT, 'Lifecycle violation: EXECUTE requires existing phase to be INTENT.');
END;

-- Trigger 2: ACK requires existing phase to be EXECUTE
CREATE TRIGGER IF NOT EXISTS trg_enforce_execute_before_ack
BEFORE UPDATE OF execution_phase ON wal_attempts
FOR EACH ROW
WHEN NEW.execution_phase = 'ACK' AND OLD.execution_phase != 'EXECUTE'
BEGIN
  SELECT RAISE(ABORT, 'Lifecycle violation: ACK requires existing phase to be EXECUTE.');
END;

-- Trigger 3: Attempts in ACK phase are terminal and immutable
CREATE TRIGGER IF NOT EXISTS trg_immutable_ack_phase
BEFORE UPDATE ON wal_attempts
FOR EACH ROW
WHEN OLD.execution_phase = 'ACK'
BEGIN
  SELECT RAISE(ABORT, 'Terminal immutability violation: Attempts in ACK phase cannot be modified.');
END;

-- Trigger 4: Forensics preservation - Prohibit deletion of attempts
CREATE TRIGGER IF NOT EXISTS trg_prevent_attempt_deletion
BEFORE DELETE ON wal_attempts
FOR EACH ROW
BEGIN
  SELECT RAISE(ABORT, 'Forensic integrity violation: Execution attempts cannot be deleted.');
END;

-- Trigger 5: Forensics preservation - Prohibit deletion of events
CREATE TRIGGER IF NOT EXISTS trg_prevent_event_deletion
BEFORE DELETE ON wal_events
FOR EACH ROW
BEGIN
  SELECT RAISE(ABORT, 'Forensic integrity violation: WAL events cannot be deleted.');
END;

-- Trigger 6: Event-to-Attempt Structural Alignment Trigger
CREATE TRIGGER IF NOT EXISTS trg_validate_event_phase_alignment
BEFORE INSERT ON wal_events
FOR EACH ROW
BEGIN
  SELECT CASE
    WHEN NEW.event_type = 'INTENT' AND (SELECT execution_phase FROM wal_attempts WHERE attempt_id = NEW.attempt_id) != 'INTENT'
    THEN RAISE(ABORT, 'Event consistency violation: INTENT event requires attempt in INTENT phase.')
    WHEN NEW.event_type = 'EXECUTE' AND (SELECT execution_phase FROM wal_attempts WHERE attempt_id = NEW.attempt_id) != 'EXECUTE'
    THEN RAISE(ABORT, 'Event consistency violation: EXECUTE event requires attempt in EXECUTE phase.')
    WHEN NEW.event_type = 'ACK' AND (SELECT execution_phase FROM wal_attempts WHERE attempt_id = NEW.attempt_id) != 'ACK'
    THEN RAISE(ABORT, 'Event consistency violation: ACK event requires attempt in ACK phase.')
  END;
END;

-- Trigger 7: Event lifecycle ordering enforcement
CREATE TRIGGER IF NOT EXISTS trg_enforce_event_lifecycle_order
BEFORE INSERT ON wal_events
FOR EACH ROW
WHEN NEW.event_type IN ('EXECUTE', 'ACK')
BEGIN
  SELECT CASE
    WHEN NEW.event_type = 'EXECUTE' AND (SELECT COUNT(*) FROM wal_events
          WHERE attempt_id = NEW.attempt_id AND event_type = 'INTENT') = 0
    THEN RAISE(ABORT, 'Event lifecycle violation: EXECUTE event requires preceding INTENT event.')
    WHEN NEW.event_type = 'ACK' AND (SELECT COUNT(*) FROM wal_events
          WHERE attempt_id = NEW.attempt_id AND event_type = 'EXECUTE') = 0
    THEN RAISE(ABORT, 'Event lifecycle violation: ACK event requires preceding EXECUTE event.')
  END;
END;

-- Trigger 8: Event cardinality enforcement (belt-and-suspenders with partial unique index)
CREATE TRIGGER IF NOT EXISTS trg_enforce_event_cardinality
BEFORE INSERT ON wal_events
FOR EACH ROW
WHEN NEW.event_type IN ('INTENT', 'EXECUTE', 'ACK')
BEGIN
  SELECT CASE
    WHEN (SELECT COUNT(*) FROM wal_events
          WHERE attempt_id = NEW.attempt_id AND event_type = NEW.event_type) > 0
    THEN RAISE(ABORT, 'Event cardinality violation: duplicate lifecycle event for attempt.')
  END;
END;
`;

class UnsupportedSchemaVersionError extends Error {
  constructor(currentVersion, supportedVersion) {
    super(`UnsupportedSchemaVersionError: Database user_version ${currentVersion} exceeds supported version ${supportedVersion}.`);
    this.name = 'UnsupportedSchemaVersionError';
    this.code = 'ERR_UNSUPPORTED_SCHEMA_VERSION';
    this.currentVersion = currentVersion;
    this.supportedVersion = supportedVersion;
  }
}

/**
 * Initializes PRAGMAs, validates version, and applies schema DDL and triggers.
 */
function initSchema(db) {
  // 1. Configure essential PRAGMAs
  for (const pragma of PRAGMAS) {
    db.exec(pragma);
  }

  // 2. Read and validate user_version
  const row = db.prepare('PRAGMA user_version').get();
  const currentVersion = row ? row.user_version : 0;

  if (currentVersion === 0) {
    // Fresh database: apply DDL, triggers, and set version 1
    db.exec(SCHEMA_DDL);
    db.exec(TRIGGERS_DDL);
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);
  } else if (currentVersion === SCHEMA_VERSION) {
    // Current version: ensure tables and triggers exist
    db.exec(SCHEMA_DDL);
    db.exec(TRIGGERS_DDL);
  } else {
    // Newer schema: fail closed
    throw new UnsupportedSchemaVersionError(currentVersion, SCHEMA_VERSION);
  }

  return true;
}

module.exports = {
  SCHEMA_VERSION,
  SCHEMA_DDL,
  TRIGGERS_DDL,
  UnsupportedSchemaVersionError,
  initSchema
};
