'use strict';

const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

/**
 * InteractionMemory
 * 
 * Persists user-taught physical screen targets for UI grounding.
 * Acts as a prior knowledge layer before heuristic grounding.
 */
class InteractionMemory {
  constructor(options = {}) {
    this.dataDir = options.dataDir || process.env.FRIDAY_DATA_DIR || process.cwd();
    this.dbPath = options.dbPath || path.join(this.dataDir, 'friday_project_index.sqlite');
    
    // Ensure directory exists
    const dir = path.dirname(this.dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    
    this.db = new DatabaseSync(this.dbPath);
    try {
      this.db.exec(`PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;`);
    } catch (e) {}
    this.initSchema();
    this.prepareStatements();
  }

  initSchema() {
    try {
      this.db.exec(`
      CREATE TABLE IF NOT EXISTS learned_interactions (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        application TEXT,
        windowTitle TEXT,
        absX REAL,
        absY REAL,
        relX REAL,
        relY REAL,
        normX REAL,
        normY REAL,
        screenshotBase64 TEXT,
        successes INTEGER DEFAULT 0,
        failures INTEGER DEFAULT 0,
        confidence REAL DEFAULT 1.0,
        createdAt INTEGER NOT NULL,
        updatedAt INTEGER NOT NULL,
        lastUsedAt INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_learned_interactions_name ON learned_interactions(name);
      CREATE INDEX IF NOT EXISTS idx_learned_interactions_name_nocase ON learned_interactions(name COLLATE NOCASE);
    `);
    } catch (e) {}
  }

  prepareStatements() {
    try {
      this.stmts = {
        insert: this.db.prepare(`
        INSERT INTO learned_interactions (
          id, name, application, windowTitle, absX, absY, relX, relY, normX, normY, screenshotBase64, createdAt, updatedAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          application = excluded.application,
          windowTitle = excluded.windowTitle,
          absX = excluded.absX,
          absY = excluded.absY,
          relX = excluded.relX,
          relY = excluded.relY,
          normX = excluded.normX,
          normY = excluded.normY,
          screenshotBase64 = excluded.screenshotBase64,
          updatedAt = excluded.updatedAt
      `),
      resolveByName: this.db.prepare('SELECT * FROM learned_interactions WHERE name = ? COLLATE NOCASE ORDER BY confidence DESC, updatedAt DESC LIMIT 1'),
      listAll: this.db.prepare('SELECT * FROM learned_interactions ORDER BY updatedAt DESC'),
      deleteByName: this.db.prepare('DELETE FROM learned_interactions WHERE name = ? COLLATE NOCASE'),
      recordSuccess: this.db.prepare('UPDATE learned_interactions SET successes = successes + 1, confidence = MIN(1.0, confidence + 0.05), lastUsedAt = ? WHERE id = ?'),
      recordFailure: this.db.prepare('UPDATE learned_interactions SET failures = failures + 1, confidence = MAX(0.0, confidence - 0.2), lastUsedAt = ? WHERE id = ?')
    };
    } catch (e) {
      this.stmts = {};
    }
  }

  /**
   * Save a new interaction anchor
   */
  teach(name, context) {
    const id = `im_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
    const now = Date.now();
    
    this.stmts.insert.run(
      id,
      name.trim(),
      context.application || null,
      context.windowTitle || null,
      context.absX || 0,
      context.absY || 0,
      context.relX || 0,
      context.relY || 0,
      context.normX || 0,
      context.normY || 0,
      context.screenshotBase64 || null,
      now,
      now
    );
    return id;
  }

  /**
   * Resolve an interaction by name
   */
  resolve(name) {
    try {
      const row = this.stmts.resolveByName.get(name.trim());
      return row || null;
    } catch (e) {
      return null;
    }
  }

  /**
   * List all learned interactions
   */
  list() {
    return this.stmts.listAll.all();
  }

  forget(name) {
    const info = this.stmts.deleteByName.run(name.trim());
    return info.changes > 0;
  }

  recordSuccess(id) {
    this.stmts.recordSuccess.run(Date.now(), id);
  }

  recordFailure(id) {
    this.stmts.recordFailure.run(Date.now(), id);
  }

  /**
   * Validates if a learned interaction is applicable to the current environment state.
   */
  validate(interaction, currentEnvState) {
    // If we have an active window, check if it matches the interaction context.
    if (!interaction) return false;
    
    // Low confidence targets shouldn't be blindly trusted
    if (interaction.confidence < 0.3) {
      return false;
    }

    if (currentEnvState && currentEnvState.activeWindow) {
      const activeWindow = currentEnvState.activeWindow;
      
      // Strict process match if recorded
      if (interaction.application && activeWindow.processName) {
        if (interaction.application.toLowerCase() !== activeWindow.processName.toLowerCase()) {
          return false;
        }
      }

      // Compute projected coordinate
      let projectedX = interaction.absX;
      let projectedY = interaction.absY;

      // If we recorded window-relative coordinates, they are far more reliable 
      // if the window has moved or resized.
      if (interaction.relX !== null && interaction.relY !== null && activeWindow.bounds) {
        projectedX = activeWindow.bounds.x + interaction.relX;
        projectedY = activeWindow.bounds.y + interaction.relY;
      }

      return {
        valid: true,
        projectedX: Math.round(projectedX),
        projectedY: Math.round(projectedY),
        confidence: interaction.confidence
      };
    }

    // If no environment state provided or no window data, fall back to absolute coords
    return {
      valid: true,
      projectedX: Math.round(interaction.absX),
      projectedY: Math.round(interaction.absY),
      confidence: interaction.confidence * 0.8 // penalty for lack of context
    };
  }
}

const defaultInteractionMemory = new InteractionMemory();

module.exports = {
  InteractionMemory,
  defaultInteractionMemory
};
