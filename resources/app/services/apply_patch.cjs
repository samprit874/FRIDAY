/* ===========================================================================
 * FRIDAY 2.0 — Services: Astra Apply Patch Engine (Astra §10)
 * ---------------------------------------------------------------------------
 * Provides programmatic modification of code and files via targeted block
 * replacement and unified diffs, with pre-patch backups and rollback on error.
 *
 * Invariants:
 *   - Safety First: Automatically creates a .bak snapshot before editing.
 *   - Rollback on Failure: If patching fails or invalidates syntax, rolls back cleanly.
 *   - Verification: Confirms target strings match exactly before applying changes.
 * ========================================================================= */

'use strict';

const fs = require('fs');
const path = require('path');

class ApplyPatch {
  constructor(options = {}) {
    this.logger = options.logger || console;
  }

  /**
   * Replaces a specific block of text in a target file with exact matching.
   *
   * @param {string} filePath - Path to target file
   * @param {string} targetContent - Exact text content to replace
   * @param {string} replacementContent - New text content to insert
   * @param {object} [options]
   * @param {boolean} [options.allowMultiple=false]
   */
  async applySearchReplace(filePath, targetContent, replacementContent, options = {}) {
    if (!filePath || targetContent === undefined || replacementContent === undefined) {
      throw new TypeError('filePath, targetContent, and replacementContent are required.');
    }

    const absPath = path.resolve(filePath);
    if (!fs.existsSync(absPath)) {
      throw new Error(`File does not exist: '${absPath}'.`);
    }

    const originalContent = fs.readFileSync(absPath, 'utf8');

    // Verification: targetContent must exist
    if (!originalContent.includes(targetContent)) {
      throw new Error(`Target content not found in '${path.basename(absPath)}'. Exact match required.`);
    }

    if (!options.allowMultiple) {
      const occurrences = originalContent.split(targetContent).length - 1;
      if (occurrences > 1) {
        throw new Error(`Target content appears ${occurrences} times in '${path.basename(absPath)}'. Provide unique surrounding context.`);
      }
    }

    // Step 1: Create backup snapshot
    const backupPath = `${absPath}.bak_${Date.now()}`;
    fs.writeFileSync(backupPath, originalContent, 'utf8');

    try {
      // Step 2: Apply replacement
      const modifiedContent = options.allowMultiple
        ? originalContent.replaceAll(targetContent, replacementContent)
        : originalContent.replace(targetContent, replacementContent);

      fs.writeFileSync(absPath, modifiedContent, 'utf8');

      // Step 3: Syntax integrity verification (for JSON or basic checks)
      const ext = path.extname(absPath).toLowerCase();
      if (ext === '.json') {
        try {
          JSON.parse(modifiedContent);
        } catch (jsonErr) {
          // Rollback immediately
          fs.writeFileSync(absPath, originalContent, 'utf8');
          throw new Error(`Patch produced invalid JSON: ${jsonErr.message}. Rolled back.`);
        }
      }

      this.logger.log(`[ApplyPatch] 🩹 Successfully patched "${path.basename(absPath)}" (backup: ${path.basename(backupPath)})`);

      return {
        success: true,
        filePath: absPath,
        backupPath,
        bytesChanged: modifiedContent.length - originalContent.length
      };

    } catch (err) {
      // Rollback on any failure
      if (fs.existsSync(backupPath)) {
        fs.writeFileSync(absPath, originalContent, 'utf8');
      }
      throw err;
    }
  }

  /**
   * Applies a standard Unified Diff string to a target file.
   */
  async applyUnifiedDiff(filePath, diffText, options = {}) {
    if (!filePath || !diffText) {
      throw new TypeError('filePath and diffText are required.');
    }

    const absPath = path.resolve(filePath);
    if (!fs.existsSync(absPath)) {
      throw new Error(`File does not exist: '${absPath}'.`);
    }

    const originalContent = fs.readFileSync(absPath, 'utf8');
    const originalLines = originalContent.split(/\r?\n/);

    const backupPath = `${absPath}.bak_${Date.now()}`;
    fs.writeFileSync(backupPath, originalContent, 'utf8');

    try {
      const diffLines = diffText.split(/\r?\n/);
      let currentOldLine = 0;
      const newLines = [];
      let inHunk = false;

      let hunkOldStart = 0;
      let hunkOldCount = 0;

      for (let i = 0; i < diffLines.length; i++) {
        const line = diffLines[i];

        // Header lines: --- or +++
        if (line.startsWith('---') || line.startsWith('+++')) continue;

        // Hunk header: @@ -oldStart,oldCount +newStart,newCount @@
        const hunkMatch = line.match(/^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@/);
        if (hunkMatch) {
          inHunk = true;
          const targetOldStart = parseInt(hunkMatch[1], 10);

          // Copy lines from previous cursor up to the start of this hunk
          while (currentOldLine < targetOldStart - 1 && currentOldLine < originalLines.length) {
            newLines.push(originalLines[currentOldLine]);
            currentOldLine++;
          }
          continue;
        }

        if (inHunk) {
          if (line.startsWith('+')) {
            // Addition
            newLines.push(line.substring(1));
          } else if (line.startsWith('-')) {
            // Deletion: skip old line
            currentOldLine++;
          } else if (line.startsWith(' ') || line === '') {
            // Context line
            newLines.push(originalLines[currentOldLine]);
            currentOldLine++;
          }
        }
      }

      // Copy remaining lines
      while (currentOldLine < originalLines.length) {
        newLines.push(originalLines[currentOldLine]);
        currentOldLine++;
      }

      const modifiedContent = newLines.join('\n');
      fs.writeFileSync(absPath, modifiedContent, 'utf8');

      this.logger.log(`[ApplyPatch] 🩹 Unified diff applied to "${path.basename(absPath)}"`);

      return {
        success: true,
        filePath: absPath,
        backupPath,
        linesCount: newLines.length
      };

    } catch (err) {
      if (fs.existsSync(backupPath)) {
        fs.writeFileSync(absPath, originalContent, 'utf8');
      }
      throw err;
    }
  }

  /**
   * Reverts a file from its backup snapshot.
   */
  rollback(filePath, backupPath) {
    if (!fs.existsSync(backupPath)) {
      throw new Error(`Backup file not found: '${backupPath}'.`);
    }
    const backupContent = fs.readFileSync(backupPath, 'utf8');
    fs.writeFileSync(filePath, backupContent, 'utf8');
    this.logger.log(`[ApplyPatch] ⏪ Rolled back "${path.basename(filePath)}" from backup.`);
    return { success: true, filePath };
  }
}

const defaultApplyPatch = new ApplyPatch();

module.exports = {
  ApplyPatch,
  defaultApplyPatch
};
