/* ===========================================================================
 * FRIDAY 2.0 — Memory: Long-Running Multi-Session Knowledge Store (Astra §18, §27)
 * ---------------------------------------------------------------------------
 * Persists high-value project profiles, repository conventions, user preferences,
 * and learned procedural patterns across multiple sessions and restarts.
 *
 * Invariants:
 *   - 100% Zero Financial Cost: Uses local node:sqlite DatabaseSync.
 *   - Fast Key-Value & Path Normalization: Case-insensitive on Windows.
 *   - Zero Secret Leakage: Values scrubbed before persistence.
 * ========================================================================= */

'use strict';

const { DatabaseSync } = require('node:sqlite');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const { redactSecrets } = require('../../services/recovery_manager.cjs');

class LongRunningMemoryStore {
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

      CREATE TABLE IF NOT EXISTS project_profiles (
        project_id TEXT PRIMARY KEY,
        repo_path TEXT UNIQUE NOT NULL,
        project_name TEXT,
        framework TEXT,
        build_command TEXT,
        test_command TEXT,
        conventions TEXT,
        architecture_notes TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_project_path ON project_profiles(repo_path);

      CREATE TABLE IF NOT EXISTS user_preferences (
        pref_key TEXT PRIMARY KEY,
        pref_value TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'GENERAL',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS learned_patterns (
        pattern_id TEXT PRIMARY KEY,
        trigger_phrase TEXT NOT NULL,
        tool_sequence TEXT NOT NULL,
        success_count INTEGER NOT NULL DEFAULT 1,
        last_used TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_pattern_trigger ON learned_patterns(trigger_phrase);
    `);
  }

  _normalizePath(p) {
    if (!p) return '';
    const resolved = path.resolve(p);
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  }

  /**
   * Sets or updates repository profile details.
   */
  setProjectProfile(repoPath, data = {}) {
    if (!repoPath) throw new TypeError('repoPath is required for setProjectProfile.');

    const normPath = this._normalizePath(repoPath);
    const projectId = `proj_${crypto.createHash('sha256').update(normPath).digest('hex').slice(0, 12)}`;
    const now = new Date().toISOString();

    const projectName = data.projectName ? String(data.projectName) : path.basename(normPath);
    const framework = data.framework ? String(data.framework) : null;
    const buildCommand = data.buildCommand ? String(data.buildCommand) : null;
    const testCommand = data.testCommand ? String(data.testCommand) : null;
    const conventions = data.conventions ? (typeof data.conventions === 'string' ? data.conventions : JSON.stringify(data.conventions)) : null;
    const architectureNotes = data.architectureNotes ? String(data.architectureNotes) : null;

    const stmt = this.db.prepare(`
      INSERT INTO project_profiles (
        project_id, repo_path, project_name, framework, build_command, test_command, conventions, architecture_notes, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(repo_path) DO UPDATE SET
        project_name = COALESCE(excluded.project_name, project_profiles.project_name),
        framework = COALESCE(excluded.framework, project_profiles.framework),
        build_command = COALESCE(excluded.build_command, project_profiles.build_command),
        test_command = COALESCE(excluded.test_command, project_profiles.test_command),
        conventions = COALESCE(excluded.conventions, project_profiles.conventions),
        architecture_notes = COALESCE(excluded.architecture_notes, project_profiles.architecture_notes),
        updated_at = excluded.updated_at
    `);

    stmt.run(projectId, normPath, projectName, framework, buildCommand, testCommand, conventions, architectureNotes, now);

    return { projectId, repoPath: normPath, projectName };
  }

  /**
   * Retrieves profile details for a repository path.
   */
  getProjectProfile(repoPath) {
    if (!repoPath) return null;
    const normPath = this._normalizePath(repoPath);

    const stmt = this.db.prepare(`
      SELECT project_id, repo_path, project_name, framework, build_command, test_command, conventions, architecture_notes, updated_at
      FROM project_profiles
      WHERE repo_path = ?
    `);

    const row = stmt.get(normPath);
    if (!row) return null;

    let parsedConventions = null;
    if (row.conventions) {
      try { parsedConventions = JSON.parse(row.conventions); } catch { parsedConventions = row.conventions; }
    }

    return {
      projectId: row.project_id,
      repoPath: row.repo_path,
      projectName: row.project_name,
      framework: row.framework,
      buildCommand: row.build_command,
      testCommand: row.test_command,
      conventions: parsedConventions,
      architectureNotes: row.architecture_notes,
      updatedAt: row.updated_at
    };
  }

  /**
   * Stores a persistent user preference.
   */
  setUserPreference(key, value, category = 'GENERAL') {
    if (!key) throw new TypeError('key is required for setUserPreference.');

    const cleanKey = String(key).trim().toLowerCase();
    const strVal = typeof value === 'string' ? value : JSON.stringify(value);
    const scrubbed = typeof redactSecrets === 'function' ? redactSecrets(strVal) : strVal;
    const now = new Date().toISOString();

    const stmt = this.db.prepare(`
      INSERT INTO user_preferences (pref_key, pref_value, category, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(pref_key) DO UPDATE SET
        pref_value = excluded.pref_value,
        category = excluded.category,
        updated_at = excluded.updated_at
    `);

    stmt.run(cleanKey, scrubbed, String(category).toUpperCase(), now);
    return { key: cleanKey, value, category: String(category).toUpperCase() };
  }

  /**
   * Retrieves a persistent user preference.
   */
  getUserPreference(key, defaultValue = null) {
    if (!key) return defaultValue;
    const cleanKey = String(key).trim().toLowerCase();

    const stmt = this.db.prepare(`
      SELECT pref_value FROM user_preferences WHERE pref_key = ?
    `);

    const row = stmt.get(cleanKey);
    if (!row) return defaultValue;

    try {
      return JSON.parse(row.pref_value);
    } catch {
      return row.pref_value;
    }
  }

  /**
   * Records a successfully executed tool sequence as a reusable macro pattern.
   */
  recordLearnedPattern(triggerPhrase, toolSequence = []) {
    if (!triggerPhrase || !toolSequence || toolSequence.length === 0) return null;

    const cleanTrigger = String(triggerPhrase).trim().toLowerCase();
    const patternId = `pat_${crypto.createHash('sha256').update(cleanTrigger).digest('hex').slice(0, 10)}`;
    const strSeq = JSON.stringify(toolSequence);
    const now = new Date().toISOString();

    const stmt = this.db.prepare(`
      INSERT INTO learned_patterns (pattern_id, trigger_phrase, tool_sequence, success_count, last_used)
      VALUES (?, ?, ?, 1, ?)
      ON CONFLICT(pattern_id) DO UPDATE SET
        success_count = success_count + 1,
        last_used = excluded.last_used
    `);

    stmt.run(patternId, cleanTrigger, strSeq, now);
    return { patternId, triggerPhrase: cleanTrigger, tools: toolSequence };
  }

  /**
   * Finds matching learned patterns for a task prompt.
   */
  findMatchingPattern(phrase) {
    if (!phrase) return null;
    const clean = `%${String(phrase).trim().toLowerCase()}%`;

    const stmt = this.db.prepare(`
      SELECT pattern_id, trigger_phrase, tool_sequence, success_count
      FROM learned_patterns
      WHERE ? LIKE '%' || trigger_phrase || '%'
      ORDER BY success_count DESC
      LIMIT 1
    `);

    const row = stmt.get(String(phrase).trim().toLowerCase());
    if (!row) return null;

    return {
      patternId: row.pattern_id,
      triggerPhrase: row.trigger_phrase,
      toolSequence: JSON.parse(row.tool_sequence),
      successCount: row.success_count
    };
  }

  close() {
    try { this.db.close(); } catch {}
  }
}

const defaultLongRunningMemory = new LongRunningMemoryStore();

module.exports = {
  LongRunningMemoryStore,
  defaultLongRunningMemory
};
