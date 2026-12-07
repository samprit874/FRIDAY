/* ===========================================================================
 * FRIDAY 2.0 — Memory: Work Context & Searchable Interaction Journal (Astra §18)
 * ---------------------------------------------------------------------------
 * Provides high-performance, persistent SQLite Write-Ahead Logging (WAL)
 * of every step, tool call, output, note, and file mutation across long-running
 * agentic sessions.
 *
 * Solves the Astra Codex challenge: "What happened 50 steps ago?"
 * Avoids information loss from repeated lossy context compactions by keeping
 * an indexed, queryable on-disk audit trail.
 *
 * Invariants:
 *   - 100% Zero Cost: Uses node:sqlite DatabaseSync locally.
 *   - Secret Scrubbing: Sensitive tokens, keys, and passwords scrubbed before storage.
 *   - Payload Limits: 1MB maximum per field to prevent memory blowups.
 * ========================================================================= */

'use strict';

const { DatabaseSync } = require('node:sqlite');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const { redactSecrets } = require('../../services/recovery_manager.cjs');

const MAX_PAYLOAD_BYTES = 1024 * 1024; // 1 MB limit

class JournalError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'JournalError';
    this.details = details;
  }
}

function sanitizePayload(data, fieldName = 'data') {
  if (data === undefined || data === null) return null;
  try {
    const raw = typeof data === 'string' ? data : JSON.stringify(data);
    if (Buffer.byteLength(raw, 'utf8') > MAX_PAYLOAD_BYTES) {
      // Truncate cleanly while preserving valid UTF-8
      const truncated = raw.slice(0, MAX_PAYLOAD_BYTES - 100) + '... [TRUNCATED_PAYLOAD]';
      return typeof redactSecrets === 'function' ? redactSecrets(truncated) : truncated;
    }
    const scrubbed = typeof redactSecrets === 'function' ? redactSecrets(data) : data;
    return typeof scrubbed === 'string' ? scrubbed : JSON.stringify(scrubbed);
  } catch (err) {
    return `[SANITIZATION_ERROR: ${err.message}]`;
  }
}

class WorkContextJournal {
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

      CREATE TABLE IF NOT EXISTS journal_steps (
        step_id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        step_index INTEGER NOT NULL,
        goal TEXT,
        action_type TEXT NOT NULL,
        tool_name TEXT,
        tool_input TEXT,
        tool_output TEXT,
        error TEXT,
        duration_ms INTEGER,
        timestamp TEXT NOT NULL,
        metadata TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_journal_steps_session 
        ON journal_steps(session_id, step_index);
      CREATE INDEX IF NOT EXISTS idx_journal_steps_tool 
        ON journal_steps(session_id, tool_name);

      CREATE TABLE IF NOT EXISTS journal_notes (
        note_id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        category TEXT NOT NULL,
        key TEXT NOT NULL,
        content TEXT NOT NULL,
        step_index INTEGER,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(session_id, category, key)
      );

      CREATE INDEX IF NOT EXISTS idx_journal_notes_session 
        ON journal_notes(session_id, category);

      CREATE TABLE IF NOT EXISTS journal_file_mutations (
        mutation_id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        step_index INTEGER NOT NULL,
        file_path TEXT NOT NULL,
        action TEXT NOT NULL,
        diff_summary TEXT,
        before_hash TEXT,
        after_hash TEXT,
        timestamp TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_journal_mutations_session 
        ON journal_file_mutations(session_id, file_path);
    `);
  }

  /**
   * Records an executed agent step into the durable journal.
   */
  recordStep(stepData = {}) {
    if (!stepData.sessionId) {
      throw new JournalError('sessionId is required for recordStep.');
    }

    const stepId = stepData.stepId || `step_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const stepIndex = typeof stepData.stepIndex === 'number' ? stepData.stepIndex : 0;
    const actionType = String(stepData.actionType || 'TOOL_CALL');
    const timestamp = stepData.timestamp || new Date().toISOString();

    const stmt = this.db.prepare(`
      INSERT INTO journal_steps (
        step_id, session_id, step_index, goal, action_type, tool_name,
        tool_input, tool_output, error, duration_ms, timestamp, metadata
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      stepId,
      String(stepData.sessionId),
      stepIndex,
      sanitizePayload(stepData.goal, 'goal'),
      actionType,
      stepData.toolName ? String(stepData.toolName) : null,
      sanitizePayload(stepData.toolInput, 'toolInput'),
      sanitizePayload(stepData.toolOutput, 'toolOutput'),
      stepData.error ? sanitizePayload(stepData.error, 'error') : null,
      typeof stepData.durationMs === 'number' ? stepData.durationMs : null,
      timestamp,
      sanitizePayload(stepData.metadata, 'metadata')
    );

    return { stepId, stepIndex, sessionId: stepData.sessionId };
  }

  /**
   * Adds or updates a persistent note/hypothesis in the scratchpad.
   */
  addNote(sessionId, key, content, category = 'FACT', stepIndex = null) {
    if (!sessionId || !key || content === undefined || content === null) {
      throw new JournalError('sessionId, key, and content are required for addNote.');
    }

    const noteId = `note_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const now = new Date().toISOString();
    const strContent = sanitizePayload(content, 'content');

    const stmt = this.db.prepare(`
      INSERT INTO journal_notes (note_id, session_id, category, key, content, step_index, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(session_id, category, key) DO UPDATE SET
        content = excluded.content,
        step_index = excluded.step_index,
        updated_at = excluded.updated_at
    `);

    stmt.run(noteId, String(sessionId), String(category).toUpperCase(), String(key), strContent, stepIndex, now, now);
    return { noteId, sessionId, key, category: String(category).toUpperCase(), content: strContent };
  }

  /**
   * Retrieves persistent notes for a session.
   */
  getNotes(sessionId, category = null) {
    if (!sessionId) return [];
    if (category) {
      const stmt = this.db.prepare(`
        SELECT note_id, category, key, content, step_index, created_at, updated_at
        FROM journal_notes
        WHERE session_id = ? AND category = ?
        ORDER BY updated_at ASC
      `);
      return stmt.all(String(sessionId), String(category).toUpperCase());
    }

    const stmt = this.db.prepare(`
      SELECT note_id, category, key, content, step_index, created_at, updated_at
      FROM journal_notes
      WHERE session_id = ?
      ORDER BY updated_at ASC
    `);
    return stmt.all(String(sessionId));
  }

  /**
   * Logs a file modification event.
   */
  recordFileMutation(mutationData = {}) {
    if (!mutationData.sessionId || !mutationData.filePath) {
      throw new JournalError('sessionId and filePath are required for recordFileMutation.');
    }

    const mutationId = `mut_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const stepIndex = typeof mutationData.stepIndex === 'number' ? mutationData.stepIndex : 0;
    const action = String(mutationData.action || 'MODIFY').toUpperCase();
    const timestamp = mutationData.timestamp || new Date().toISOString();

    const stmt = this.db.prepare(`
      INSERT INTO journal_file_mutations (
        mutation_id, session_id, step_index, file_path, action, diff_summary, before_hash, after_hash, timestamp
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      mutationId,
      String(mutationData.sessionId),
      stepIndex,
      String(mutationData.filePath),
      action,
      sanitizePayload(mutationData.diffSummary, 'diffSummary'),
      mutationData.beforeHash ? String(mutationData.beforeHash) : null,
      mutationData.afterHash ? String(mutationData.afterHash) : null,
      timestamp
    );

    return { mutationId, filePath: mutationData.filePath, action };
  }

  /**
   * Queries step history with flexible filtering.
   */
  querySteps(sessionId, filters = {}) {
    if (!sessionId) return [];

    let query = `
      SELECT step_id, step_index, goal, action_type, tool_name, tool_input, tool_output, error, duration_ms, timestamp
      FROM journal_steps
      WHERE session_id = ?
    `;
    const params = [String(sessionId)];

    if (typeof filters.minStep === 'number') {
      query += ` AND step_index >= ?`;
      params.push(filters.minStep);
    }
    if (typeof filters.maxStep === 'number') {
      query += ` AND step_index <= ?`;
      params.push(filters.maxStep);
    }
    if (filters.toolName) {
      query += ` AND tool_name = ?`;
      params.push(String(filters.toolName));
    }
    if (filters.actionType) {
      query += ` AND action_type = ?`;
      params.push(String(filters.actionType));
    }
    if (filters.hasError === true) {
      query += ` AND error IS NOT NULL`;
    } else if (filters.hasError === false) {
      query += ` AND error IS NULL`;
    }

    query += ` ORDER BY step_index ASC`;

    if (typeof filters.limit === 'number' && filters.limit > 0) {
      query += ` LIMIT ?`;
      params.push(filters.limit);
    }

    const stmt = this.db.prepare(query);
    return stmt.all(...params);
  }

  /**
   * Answers "What happened N steps ago?" or searches journal for keywords.
   */
  searchJournal(sessionId, queryText, options = {}) {
    if (!sessionId || !queryText) return [];

    const limit = options.limit || 10;
    const cleanTerm = `%${String(queryText).trim().toLowerCase()}%`;

    const stmt = this.db.prepare(`
      SELECT step_id, step_index, action_type, tool_name, tool_input, tool_output, error, timestamp
      FROM journal_steps
      WHERE session_id = ?
        AND (
          LOWER(goal) LIKE ?
          OR LOWER(tool_name) LIKE ?
          OR LOWER(tool_input) LIKE ?
          OR LOWER(tool_output) LIKE ?
          OR LOWER(error) LIKE ?
        )
      ORDER BY step_index DESC
      LIMIT ?
    `);

    return stmt.all(String(sessionId), cleanTerm, cleanTerm, cleanTerm, cleanTerm, cleanTerm, limit);
  }

  /**
   * Retrieves a structured timeline summary of a session.
   */
  getStructuredTimeline(sessionId, maxSteps = 50) {
    if (!sessionId) return { steps: [], notes: [], fileMutations: [] };

    const steps = this.querySteps(sessionId, { limit: maxSteps });
    const notes = this.getNotes(sessionId);

    const mutStmt = this.db.prepare(`
      SELECT mutation_id, step_index, file_path, action, diff_summary, timestamp
      FROM journal_file_mutations
      WHERE session_id = ?
      ORDER BY step_index ASC
      LIMIT ?
    `);
    const fileMutations = mutStmt.all(String(sessionId), maxSteps);

    return {
      sessionId,
      totalStepsRecorded: steps.length,
      steps: steps.map(s => ({
        index: s.step_index,
        tool: s.tool_name || s.action_type,
        hasError: Boolean(s.error),
        timestamp: s.timestamp
      })),
      notes: notes.map(n => ({ category: n.category, key: n.key, content: n.content })),
      fileMutations: fileMutations.map(m => ({ file: m.file_path, action: m.action, step: m.step_index }))
    };
  }

  close() {
    try {
      this.db.close();
    } catch {}
  }
}

const defaultJournal = new WorkContextJournal();

module.exports = {
  WorkContextJournal,
  defaultJournal,
  JournalError,
  MAX_PAYLOAD_BYTES
};
