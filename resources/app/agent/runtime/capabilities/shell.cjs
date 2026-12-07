/* ===========================================================================
 * FRIDAY 2.0 — Agent Capability: Shell Execution
 * ---------------------------------------------------------------------------
 * Approved capability module for shell command execution.
 * Only callable via ExecutionGate.
 * ========================================================================= */

'use strict';

const { exec } = require('child_process');

/**
 * Executes a shell command with timeout and buffer limits.
 */
function executeShell(command, options = {}) {
  const timeoutMs = options.timeoutMs || 30000;
  const maxBuffer = options.maxBuffer || 1024 * 1024; // 1MB

  return new Promise((resolve, reject) => {
    exec(command, { timeout: timeoutMs, maxBuffer, windowsHide: true }, (error, stdout, stderr) => {
      if (error) {
        return resolve({
          success: false,
          exitCode: error.code || 1,
          stdout: stdout ? stdout.toString() : '',
          stderr: stderr ? stderr.toString() : error.message
        });
      }
      resolve({
        success: true,
        exitCode: 0,
        stdout: stdout ? stdout.toString() : '',
        stderr: stderr ? stderr.toString() : ''
      });
    });
  });
}

module.exports = {
  executeShell
};
