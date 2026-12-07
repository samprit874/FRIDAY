/* ===========================================================================
 * FRIDAY 2.0 — Memory: Persistent Reasoning State Engine (Astra §19)
 * ---------------------------------------------------------------------------
 * Persists reasoning state, working hypotheses, verified facts, resolved
 * constraints, and speculative branches across agent interruptions, re-planning,
 * and session boundaries.
 *
 * Avoids reconstructing complex chains-of-thought from scratch when resuming
 * or switching subtasks.
 *
 * Invariants:
 *   - 100% Zero Cost: Uses node:sqlite DatabaseSync.
 *   - Atomic Checkpointing: Reasoning states saved atomically with versioning.
 *   - Non-Destructive Branching: Exploratory branches do not overwrite main trunk.
 * ========================================================================= */

'use strict';

const { DatabaseSync } = require('node:sqlite');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');

class ReasoningError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'ReasoningError';
    this.details = details;
  }
}

class PersistentReasoningState {
  constructor(options = {}) {
    this.dbPath = options.dbPath || ':memory:';
    if (this.dbPath !== ':memory:') {
      const dir = path.dirname(path.resolve(this.dbPath));
      if (!fs.existsSync(dir)) {
        try { fs.mkdirSync(dir, { recursive: true }); } catch {}
      }
    }
    this.db = new DatabaseSync(this.dbPath);
    this._initSchema();
  }

  _initSchema() {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;

      CREATE TABLE IF NOT EXISTS reasoning_checkpoints (
        checkpoint_id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        step_index INTEGER NOT NULL,
        goal TEXT NOT NULL,
        active_hypothesis TEXT,
        verified_facts TEXT NOT NULL,
        pending_questions TEXT,
        resolved_constraints TEXT,
        branch_name TEXT NOT NULL DEFAULT 'main',
        timestamp TEXT NOT NULL,
        metadata TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_reasoning_task 
        ON reasoning_checkpoints(task_id, step_index);
      CREATE INDEX IF NOT EXISTS idx_reasoning_branch 
        ON reasoning_checkpoints(task_id, branch_name);

      CREATE TABLE IF NOT EXISTS reasoning_branches (
        branch_id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        branch_name TEXT NOT NULL,
        parent_checkpoint_id TEXT,
        status TEXT NOT NULL DEFAULT 'OPEN',
        conclusions TEXT,
        created_at TEXT NOT NULL,
        merged_at TEXT,
        UNIQUE(task_id, branch_name)
      );
    `);
  }

  /**
   * Persists a reasoning checkpoint for an active task.
   */
  saveCheckpoint(taskId, stateData = {}) {
    if (!taskId) throw new ReasoningError('taskId is required to save reasoning checkpoint.');

    const checkpointId = `rc_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const stepIndex = typeof stateData.stepIndex === 'number' ? stateData.stepIndex : 0;
    const goal = String(stateData.goal || '');
    const branchName = String(stateData.branchName || 'main');
    const timestamp = stateData.timestamp || new Date().toISOString();

    const verifiedFacts = JSON.stringify(Array.isArray(stateData.verifiedFacts) ? stateData.verifiedFacts : []);
    const pendingQuestions = JSON.stringify(Array.isArray(stateData.pendingQuestions) ? stateData.pendingQuestions : []);
    const resolvedConstraints = JSON.stringify(Array.isArray(stateData.resolvedConstraints) ? stateData.resolvedConstraints : []);
    const metadata = stateData.metadata ? JSON.stringify(stateData.metadata) : null;

    const stmt = this.db.prepare(`
      INSERT INTO reasoning_checkpoints (
        checkpoint_id, task_id, step_index, goal, active_hypothesis,
        verified_facts, pending_questions, resolved_constraints, branch_name, timestamp, metadata
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      checkpointId,
      String(taskId),
      stepIndex,
      goal,
      stateData.activeHypothesis ? String(stateData.activeHypothesis) : null,
      verifiedFacts,
      pendingQuestions,
      resolvedConstraints,
      branchName,
      timestamp,
      metadata
    );

    return { checkpointId, taskId, stepIndex, branchName };
  }

  /**
   * Loads the most recent reasoning checkpoint for a task and branch.
   */
  loadLatestCheckpoint(taskId, branchName = 'main') {
    if (!taskId) return null;

    const stmt = this.db.prepare(`
      SELECT checkpoint_id, task_id, step_index, goal, active_hypothesis,
             verified_facts, pending_questions, resolved_constraints, branch_name, timestamp, metadata
      FROM reasoning_checkpoints
      WHERE task_id = ? AND branch_name = ?
      ORDER BY step_index DESC, timestamp DESC
      LIMIT 1
    `);

    const row = stmt.get(String(taskId), String(branchName));
    if (!row) return null;

    return {
      checkpointId: row.checkpoint_id,
      taskId: row.task_id,
      stepIndex: row.step_index,
      goal: row.goal,
      activeHypothesis: row.active_hypothesis,
      verifiedFacts: JSON.parse(row.verified_facts || '[]'),
      pendingQuestions: JSON.parse(row.pending_questions || '[]'),
      resolvedConstraints: JSON.parse(row.resolved_constraints || '[]'),
      branchName: row.branch_name,
      timestamp: row.timestamp,
      metadata: row.metadata ? JSON.parse(row.metadata) : null
    };
  }

  /**
   * Appends a verified factual deduction to the reasoning state.
   */
  addVerifiedFact(taskId, fact, branchName = 'main') {
    if (!taskId || !fact) throw new ReasoningError('taskId and fact are required.');

    const latest = this.loadLatestCheckpoint(taskId, branchName);
    const facts = latest ? [...latest.verifiedFacts] : [];
    if (!facts.includes(fact)) {
      facts.push(fact);
    }

    return this.saveCheckpoint(taskId, {
      ...(latest || {}),
      stepIndex: latest ? latest.stepIndex + 1 : 0,
      verifiedFacts: facts,
      branchName
    });
  }

  /**
   * Forks an exploratory reasoning branch from the latest checkpoint.
   */
  forkBranch(taskId, branchName, initialHypothesis = null) {
    if (!taskId || !branchName) throw new ReasoningError('taskId and branchName are required.');

    const parent = this.loadLatestCheckpoint(taskId, 'main');
    const branchId = `branch_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const now = new Date().toISOString();

    const stmt = this.db.prepare(`
      INSERT INTO reasoning_branches (branch_id, task_id, branch_name, parent_checkpoint_id, status, created_at)
      VALUES (?, ?, ?, ?, 'OPEN', ?)
      ON CONFLICT(task_id, branch_name) DO UPDATE SET
        status = 'OPEN',
        merged_at = NULL
    `);
    stmt.run(branchId, String(taskId), String(branchName), parent ? parent.checkpointId : null, now);

    // Seed branch with parent's facts and initial hypothesis
    this.saveCheckpoint(taskId, {
      goal: parent ? parent.goal : '',
      stepIndex: parent ? parent.stepIndex : 0,
      activeHypothesis: initialHypothesis || (parent ? parent.activeHypothesis : null),
      verifiedFacts: parent ? parent.verifiedFacts : [],
      pendingQuestions: parent ? parent.pendingQuestions : [],
      resolvedConstraints: parent ? parent.resolvedConstraints : [],
      branchName
    });

    return { branchId, taskId, branchName };
  }

  /**
   * Merges conclusions from an exploratory branch back to the main trunk.
   */
  mergeBranch(taskId, branchName, conclusions = []) {
    if (!taskId || !branchName) throw new ReasoningError('taskId and branchName are required.');

    const branchCheckpoint = this.loadLatestCheckpoint(taskId, branchName);
    const mainCheckpoint = this.loadLatestCheckpoint(taskId, 'main');
    const now = new Date().toISOString();

    const mergedFacts = Array.from(new Set([
      ...(mainCheckpoint ? mainCheckpoint.verifiedFacts : []),
      ...(branchCheckpoint ? branchCheckpoint.verifiedFacts : []),
      ...(Array.isArray(conclusions) ? conclusions : [conclusions])
    ]));

    // Mark branch as MERGED
    const branchStmt = this.db.prepare(`
      UPDATE reasoning_branches
      SET status = 'MERGED', conclusions = ?, merged_at = ?
      WHERE task_id = ? AND branch_name = ?
    `);
    branchStmt.run(JSON.stringify(conclusions), now, String(taskId), String(branchName));

    // Commit merged state to main trunk
    return this.saveCheckpoint(taskId, {
      goal: mainCheckpoint ? mainCheckpoint.goal : (branchCheckpoint ? branchCheckpoint.goal : ''),
      stepIndex: (mainCheckpoint ? mainCheckpoint.stepIndex : 0) + 1,
      activeHypothesis: branchCheckpoint ? branchCheckpoint.activeHypothesis : null,
      verifiedFacts: mergedFacts,
      pendingQuestions: mainCheckpoint ? mainCheckpoint.pendingQuestions : [],
      resolvedConstraints: Array.from(new Set([
        ...(mainCheckpoint ? mainCheckpoint.resolvedConstraints : []),
        ...(branchCheckpoint ? branchCheckpoint.resolvedConstraints : [])
      ])),
      branchName: 'main',
      metadata: { mergedFromBranch: branchName, mergedAt: now }
    });
  }

  close() {
    try { this.db.close(); } catch {}
  }
}

const defaultReasoningState = new PersistentReasoningState();

module.exports = {
  PersistentReasoningState,
  defaultReasoningState,
  ReasoningError
};
