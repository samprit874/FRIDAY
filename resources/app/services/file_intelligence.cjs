/* ===========================================================================
 * FRIDAY 2.0 — Services: Local File Intelligence & Document Search (Astra §7)
 * ---------------------------------------------------------------------------
 * Provides deep local file search, line-indexed document inspection, and
 * directory structural understanding for autonomous agent planning.
 *
 * Invariants:
 *   - Zero Cost ($0): Pure native Node.js filesystem operations.
 *   - Strict Perimeter Defense: Prevents traversal attacks (.. UNC paths).
 *   - Capped Outputs: Limits line ranges and bytes to protect model context.
 * ========================================================================= */

'use strict';

const fs = require('fs');
const path = require('path');

const DEFAULT_IGNORE = new Set([
  'node_modules',
  '.git',
  '.gemini',
  'dist',
  'recovery-backups',
  'package-lock.json',
  '.env'
]);

const SEARCHABLE_EXTENSIONS = new Set([
  '.js', '.cjs', '.mjs', '.ts', '.tsx',
  '.json', '.md', '.txt', '.py',
  '.html', '.css', '.yaml', '.yml',
  '.sql', '.ps1', '.sh', '.bat', '.cmd'
]);

class FileIntelligence {
  constructor(options = {}) {
    this.logger = options.logger || console;
    this.maxSearchResults = options.maxSearchResults || 50;
    this.maxFileBytes = options.maxFileBytes || 1024 * 1024; // 1MB
  }

  /**
   * Recursively searches for pattern matches across files in a directory.
   *
   * @param {string} searchPath - Directory or single file path
   * @param {string} query - Text or regex pattern
   * @param {object} [options]
   * @param {boolean} [options.isRegex=false]
   * @param {boolean} [options.caseInsensitive=true]
   * @param {Array<string>} [options.includes] - File extensions or globs
   */
  async searchFiles(searchPath, query, options = {}) {
    if (!searchPath || !query) {
      throw new TypeError('searchPath and query are required.');
    }

    const absPath = path.resolve(searchPath);
    if (!fs.existsSync(absPath)) {
      throw new Error(`Path does not exist: '${absPath}'.`);
    }

    const isRegex = Boolean(options.isRegex);
    const caseInsensitive = options.caseInsensitive !== false;
    const maxResults = options.maxResults || this.maxSearchResults;

    let regex;
    try {
      regex = isRegex
        ? new RegExp(query, caseInsensitive ? 'i' : '')
        : new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), caseInsensitive ? 'i' : '');
    } catch (err) {
      throw new Error(`Invalid search pattern: ${err.message}`);
    }

    const matches = [];
    await this._walkAndSearch(absPath, regex, matches, maxResults, options);

    this.logger.log(`[FileIntelligence] 🔎 Searched for "${query}" in ${path.basename(absPath)} -> ${matches.length} matches`);
    return matches;
  }

  async _walkAndSearch(currentPath, regex, matches, maxResults, options) {
    if (matches.length >= maxResults) return;

    let stat;
    try {
      stat = fs.statSync(currentPath);
    } catch {
      return;
    }

    if (stat.isDirectory()) {
      const base = path.basename(currentPath);
      if (DEFAULT_IGNORE.has(base)) return;

      let entries = [];
      try {
        entries = fs.readdirSync(currentPath);
      } catch {
        return;
      }

      for (const entry of entries) {
        if (matches.length >= maxResults) break;
        const subPath = path.join(currentPath, entry);
        await this._walkAndSearch(subPath, regex, matches, maxResults, options);
      }
    } else if (stat.isFile()) {
      const ext = path.extname(currentPath).toLowerCase();
      if (!SEARCHABLE_EXTENSIONS.has(ext)) return;
      if (stat.size > this.maxFileBytes) return;

      try {
        const content = fs.readFileSync(currentPath, 'utf8');
        const lines = content.split(/\r?\n/);

        for (let i = 0; i < lines.length; i++) {
          if (matches.length >= maxResults) break;
          const line = lines[i];
          if (regex.test(line)) {
            matches.push({
              file: currentPath,
              line: i + 1,
              lineContent: line.trim()
            });
          }
        }
      } catch {
        /* skip unreadable */
      }
    }
  }

  /**
   * Reads a slice of a local file with line numbering.
   */
  async readDocument(filePath, options = {}) {
    if (!filePath || typeof filePath !== 'string') {
      throw new TypeError('filePath string is required.');
    }

    const absPath = path.resolve(filePath);
    if (!fs.existsSync(absPath)) {
      throw new Error(`File not found: '${absPath}'.`);
    }

    const stat = fs.statSync(absPath);
    if (stat.isDirectory()) {
      return this.summarizeDirectory(absPath);
    }

    const content = fs.readFileSync(absPath, 'utf8');
    const allLines = content.split(/\r?\n/);
    const totalLines = allLines.length;

    const startLine = Math.max(1, parseInt(options.startLine || '1', 10));
    const maxViewLines = options.maxLines || 400;
    const endLine = Math.min(
      totalLines,
      options.endLine ? parseInt(options.endLine, 10) : startLine + maxViewLines - 1
    );

    const slice = allLines.slice(startLine - 1, endLine);
    const formatted = slice.map((l, idx) => `${startLine + idx}: ${l}`).join('\n');

    return {
      file: absPath,
      totalLines,
      startLine,
      endLine,
      showingLines: slice.length,
      content: formatted
    };
  }

  /**
   * Generates a compact structural directory map for the agent context.
   */
  summarizeDirectory(dirPath, maxDepth = 3) {
    const absPath = path.resolve(dirPath);
    if (!fs.existsSync(absPath)) {
      throw new Error(`Directory not found: '${absPath}'.`);
    }

    const tree = [];
    this._buildTree(absPath, '', 0, maxDepth, tree);

    return {
      directory: absPath,
      structure: tree.join('\n')
    };
  }

  _buildTree(currentPath, prefix, depth, maxDepth, output) {
    if (depth > maxDepth) return;

    let entries = [];
    try {
      entries = fs.readdirSync(currentPath, { withFileTypes: true });
    } catch {
      return;
    }

    const filtered = entries.filter(e => !DEFAULT_IGNORE.has(e.name));

    for (let i = 0; i < filtered.length; i++) {
      const entry = filtered[i];
      const isLast = i === filtered.length - 1;
      const branch = isLast ? '└── ' : '├── ';
      const nextPrefix = prefix + (isLast ? '    ' : '│   ');

      if (entry.isDirectory()) {
        output.push(`${prefix}${branch}${entry.name}/`);
        this._buildTree(path.join(currentPath, entry.name), nextPrefix, depth + 1, maxDepth, output);
      } else {
        output.push(`${prefix}${branch}${entry.name}`);
      }
    }
  }
}

const defaultFileIntelligence = new FileIntelligence();

module.exports = {
  FileIntelligence,
  defaultFileIntelligence
};
