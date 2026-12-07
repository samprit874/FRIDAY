/* ===========================================================================
 * FRIDAY 2.0 — Agent Capability: Filesystem Operations
 * ---------------------------------------------------------------------------
 * Approved capability module for filesystem reads and writes.
 * Only callable via ExecutionGate with path checks & filesystem leases.
 * ========================================================================= */

'use strict';

const fs = require('fs');

function readFile(filePath, encoding = 'utf8') {
  return fs.readFileSync(filePath, encoding);
}

function writeFile(filePath, content, options = {}) {
  fs.writeFileSync(filePath, content, options);
  return true;
}

function deleteFile(filePath) {
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
    return true;
  }
  return false;
}

module.exports = {
  readFile,
  writeFile,
  deleteFile
};
