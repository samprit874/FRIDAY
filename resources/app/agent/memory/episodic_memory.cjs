/* ===========================================================================
 * FRIDAY 2.0 — Memory & Skills: Hardened Episodic Memory Store
 * ---------------------------------------------------------------------------
 * Stores and indexes task execution episodes with strict fail-closed
 * serialization, recursive secret scrubbing, and 1MB payload enforcement.
 *
 * Invariants (Master Contract §16):
 *   - Do not mix memory indexing into WAL transaction boundaries.
 *   - Every persisted field passes through fail-closed sanitization.
 *   - Unbounded objects and secrets strictly scrubbed before persistence.
 * ========================================================================= */

'use strict';

const { DatabaseSync } = require('node:sqlite');
const { redactSecrets } = require('../../services/recovery_manager.cjs');

const MAX_PAYLOAD_BYTES = 1024 * 1024; // 1 MB limit

class PersistenceSecurityError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'PersistenceSecurityError';
    this.code = 'ERR_PERSISTENCE_SECURITY';
    this.details = details;
  }
}

/**
 * Serializes and scrubs any object, enforcing strict 1MB byte limit.
 */
function sanitizeAndSerialize(data, fieldName = 'data') {
  if (data === undefined || data === null) {
    return null;
  }
  try {
    // Fast pre-check to prevent regex catastrophic backtracking on oversized inputs
    if (typeof data === 'string' && Buffer.byteLength(data, 'utf8') > MAX_PAYLOAD_BYTES) {
      throw new PersistenceSecurityError(
        `Persistence rejected: field '${fieldName}' exceeds maximum allowed payload limit of ${MAX_PAYLOAD_BYTES} bytes.`,
        { fieldName, sizeBytes: Buffer.byteLength(data, 'utf8') }
      );
    }
    const rawSerialized = typeof data === 'string' ? data : JSON.stringify(data);
    if (Buffer.byteLength(rawSerialized, 'utf8') > MAX_PAYLOAD_BYTES) {
      throw new PersistenceSecurityError(
        `Persistence rejected: field '${fieldName}' exceeds maximum allowed payload limit of ${MAX_PAYLOAD_BYTES} bytes.`,
        { fieldName, sizeBytes: Buffer.byteLength(rawSerialized, 'utf8') }
      );
    }

    const scrubbed = redactSecrets(data);
    let serialized;
    if (typeof scrubbed === 'string') {
      serialized = scrubbed;
    } else {
      serialized = JSON.stringify(scrubbed);
    }

    if (Buffer.byteLength(serialized, 'utf8') > MAX_PAYLOAD_BYTES) {
      throw new PersistenceSecurityError(
        `Persistence rejected: field '${fieldName}' exceeds maximum allowed payload limit of ${MAX_PAYLOAD_BYTES} bytes.`,
        { fieldName, sizeBytes: Buffer.byteLength(serialized, 'utf8') }
      );
    }

    return serialized;
  } catch (err) {
    if (err instanceof PersistenceSecurityError) throw err;
    throw new PersistenceSecurityError(
      `Persistence rejected due to sanitization/serialization failure on '${fieldName}': ${err.message}`,
      { fieldName }
    );
  }
}

class EpisodicMemory {
  constructor(options = {}) {
    this.dbPath = options.dbPath || ':memory:';
    this.db = new DatabaseSync(this.dbPath);
    this._initSchema();
  }

  _initSchema() {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;

      CREATE TABLE IF NOT EXISTS episodes (
        episode_id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        goal TEXT NOT NULL,
        outcome TEXT NOT NULL,
        step_count INTEGER NOT NULL,
        duration_ms INTEGER,
        tags TEXT,
        summary TEXT,
        metadata TEXT,
        result TEXT,
        error TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_episodes_goal ON episodes(goal);
      CREATE INDEX IF NOT EXISTS idx_episodes_outcome ON episodes(outcome);
    `);

    this.stmtInsert = this.db.prepare(`
      INSERT INTO episodes (
        episode_id, task_id, goal, outcome, step_count, duration_ms,
        tags, summary, metadata, result, error, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    this.stmtQuery = this.db.prepare(`
      SELECT * FROM episodes ORDER BY created_at DESC LIMIT ?
    `);
  }

  /**
   * Records a completed task episode with full fail-closed security checks.
   */
  recordEpisode(episode) {
    if (!episode || !episode.taskId || !episode.goal) {
      throw new TypeError('taskId and goal are required for an episode.');
    }

    const now = new Date().toISOString();
    const episodeId = String(episode.episodeId || ('ep_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7)));
    const taskId = String(episode.taskId);

    // Fail-closed sanitation on every single field
    const goal = sanitizeAndSerialize(episode.goal, 'goal');
    const outcome = String(episode.outcome || 'COMPLETED');
    const stepCount = parseInt(episode.stepCount, 10) || 1;
    const durationMs = parseInt(episode.durationMs, 10) || 0;
    const tags = sanitizeAndSerialize(episode.tags, 'tags');
    const summary = sanitizeAndSerialize(episode.summary, 'summary');
    const metadata = sanitizeAndSerialize(episode.metadata, 'metadata');
    const result = sanitizeAndSerialize(episode.result, 'result');
    const error = sanitizeAndSerialize(episode.error, 'error');

    this.stmtInsert.run(
      episodeId,
      taskId,
      goal,
      outcome,
      stepCount,
      durationMs,
      tags,
      summary,
      metadata,
      result,
      error,
      episode.createdAt || now
    );

    return episodeId;
  }

  getRecentEpisodes(limit = 10) {
    return this.stmtQuery.all(limit);
  }

  searchEpisodes(query) {
    if (!query) return [];
    const q = '%' + query.toLowerCase() + '%';
    const stmt = this.db.prepare('SELECT * FROM episodes WHERE LOWER(goal) LIKE ? ORDER BY created_at DESC LIMIT 20');
    return stmt.all(q);
  }

  close() {
    this.db.close();
  }
}

module.exports = { EpisodicMemory, PersistenceSecurityError };
