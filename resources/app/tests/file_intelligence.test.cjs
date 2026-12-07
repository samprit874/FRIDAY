/* ===========================================================================
 * FRIDAY 2.0 — Unit Test: Local File Intelligence & Document Search (Astra §7)
 * ========================================================================= */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const os = require('os');

process.env.FRIDAY_RUNTIME = 'v2';

const { FileIntelligence } = require('../services/file_intelligence.cjs');

test('FileIntelligence: searchFiles recursively finds matches with line numbers', async () => {
  const fi = new FileIntelligence({ logger: { log: () => {} } });

  // Search inside tests folder for "FRIDAY_RUNTIME"
  const searchDir = path.resolve(__dirname);
  const results = await fi.searchFiles(searchDir, 'FRIDAY_RUNTIME');

  assert.ok(results.length > 0);
  assert.ok(results[0].file.endsWith('.test.cjs'));
  assert.ok(results[0].line > 0);
  assert.match(results[0].lineContent, /FRIDAY_RUNTIME/);
});

test('FileIntelligence: readDocument returns line-numbered slices', async () => {
  const fi = new FileIntelligence({ logger: { log: () => {} } });
  const targetFile = path.resolve(__dirname, '../package.json');

  const doc = await fi.readDocument(targetFile, { startLine: 1, endLine: 5 });
  assert.equal(doc.file, targetFile);
  assert.equal(doc.startLine, 1);
  assert.equal(doc.endLine, 5);
  assert.equal(doc.showingLines, 5);
  assert.match(doc.content, /1: \{/);
  assert.match(doc.content, /2: /);
});

test('FileIntelligence: summarizeDirectory outputs clean directory tree', () => {
  const fi = new FileIntelligence({ logger: { log: () => {} } });
  const targetDir = path.resolve(__dirname, '../agent/runtime');

  const summary = fi.summarizeDirectory(targetDir, 1);
  assert.ok(summary.directory);
  assert.match(summary.structure, /agent_loop\.cjs/);
  assert.match(summary.structure, /gemini_key_pool\.cjs/);
});
