'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');

class MemoryIndexer {
  constructor(dbPath = ':memory:') {
    this.dbPath = dbPath;
    this.db = new DatabaseSync(this.dbPath);
    this._initDb();
    this.memoryList = [];
  }

  _initDb() {
    this.db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
        id,
        category,
        text,
        tokenize = 'porter unicode61'
      );
    `);
  }

  /**
   * Populate the SQLite FTS table with an array of memories.
   * @param {Array<{id: string, category: string, text: string}>} memories
   * @returns {number} Count of memories indexed
   */
  indexMemories(memories) {
    if (!Array.isArray(memories)) return 0;
    this.memoryList = memories;
    this.db.exec('DELETE FROM memories_fts;');

    const insert = this.db.prepare('INSERT INTO memories_fts (id, category, text) VALUES (?, ?, ?);');
    let count = 0;
    for (const m of memories) {
      if (m && typeof m.text === 'string' && m.text.trim()) {
        const id = String(m.id || `m_${count}`);
        const category = String(m.category || 'general');
        const text = String(m.text).trim();
        insert.run(id, category, text);
        count++;
      }
    }
    return count;
  }

  /**
   * Search for memories matching query terms using FTS5 rank scoring.
   * @param {string} queryText
   * @param {number} limit
   * @returns {Array<{id: string, category: string, text: string}>}
   */
  searchMemories(queryText, limit = 5) {
    const clean = typeof queryText === 'string'
      ? queryText.replace(/[^a-zA-Z0-9_\s]/g, ' ').trim()
      : '';

    // If query is empty or trivial, return core identity memories
    if (!clean) {
      return this.getCoreIdentityMemories(limit);
    }

    const terms = clean.split(/\s+/).filter(w => w.length > 2);
    if (terms.length === 0) {
      return this.getCoreIdentityMemories(limit);
    }

    const ftsQuery = terms.join(' OR ');
    try {
      const stmt = this.db.prepare(`
        SELECT id, category, text, rank
        FROM memories_fts
        WHERE memories_fts MATCH ?
        ORDER BY rank
        LIMIT ?;
      `);
      const results = stmt.all(ftsQuery, limit);
      if (results && results.length > 0) {
        return results.map(r => ({ id: r.id, category: r.category, text: r.text }));
      }
    } catch (err) {
      console.warn('[MemoryIndexer] FTS search fallback:', err.message);
    }

    return this.getCoreIdentityMemories(limit);
  }

  /**
   * Retrieve baseline identity memories to always ground the companion persona.
   * @param {number} limit
   * @returns {Array<{id: string, category: string, text: string}>}
   */
  getCoreIdentityMemories(limit = 4) {
    const identityItems = this.memoryList.filter(m => m.category === 'identity');
    if (identityItems.length > 0) {
      return identityItems.slice(0, limit);
    }
    return this.memoryList.slice(0, limit);
  }

  /**
   * Format relevant memories into a concise context block for prompt injection.
   * @param {string} queryText
   * @param {number} maxItems
   * @returns {string}
   */
  formatRelevantMemories(queryText, maxItems = 5) {
    const matches = this.searchMemories(queryText, maxItems);
    if (!matches || matches.length === 0) return '';

    let block = '\n\n=== RELEVANT PERSISTENT RECOLLECTIONS ===\n';
    block += 'Integrate naturally and conversationally:\n';
    matches.forEach(m => {
      block += `* [${m.category.toUpperCase()}]: ${m.text}\n`;
    });
    block += '=======================================\n';
    return block;
  }
}

const defaultMemoryIndexer = new MemoryIndexer();

module.exports = {
  MemoryIndexer,
  defaultMemoryIndexer
};
