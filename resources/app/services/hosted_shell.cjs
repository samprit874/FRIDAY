/* ===========================================================================
 * FRIDAY 2.0 — Services: Hosted Sandboxed Shell (Astra §9)
 * ---------------------------------------------------------------------------
 * Managed, stateful command-line environment with working directory
 * persistence, environment variable tracking, and RiskPolicy governance.
 *
 * Invariants:
 *   - Stateful session: cd commands persistently update session cwd.
 *   - Security Boundary: Blocks destructive commands and Windows system attacks.
 *   - Timeout & Buffer Protection: Caps stdout/stderr to prevent memory exhaustion.
 * ========================================================================= */

'use strict';

const { exec } = require('child_process');
const path = require('path');
const fs = require('fs');
const { evaluateRisk, RISK_TIERS } = require('../agent/policy/risk_policy.cjs');

const FORBIDDEN_COMMANDS = [
  'rm -rf /',
  'format c:',
  'diskpart',
  'del /s /q c:\\windows',
  'rd /s /q c:\\windows',
  ':(){ :|:& };:'
];

class HostedShell {
  constructor(options = {}) {
    this.logger = options.logger || console;
    this.currentCwd = options.initialCwd || process.cwd();
    this.sessionEnv = { ...(options.env || {}) };
    this.defaultTimeoutMs = options.defaultTimeoutMs || 30_000;
  }

  /**
   * Executes a command inside the managed shell session.
   *
   * @param {string} commandLine - Shell command string to execute
   * @param {object} [options]
   * @param {number} [options.timeoutMs=30000]
   * @param {Function} [options.onOutput] - Streaming output callback
   */
  async executeCommand(commandLine, options = {}) {
    if (!commandLine || typeof commandLine !== 'string') {
      throw new TypeError('commandLine string is required.');
    }

    const cleanCommand = commandLine.trim();
    const timeoutMs = options.timeoutMs || this.defaultTimeoutMs;
    const startTime = Date.now();

    // 1. Security Check: Forbidden destructive signatures
    const lowerCmd = cleanCommand.toLowerCase();
    for (const forbidden of FORBIDDEN_COMMANDS) {
      if (lowerCmd.includes(forbidden)) {
        throw new Error(`[HostedShell] Command blocked by Security Policy: forbidden destructive command.`);
      }
    }

    // 2. RiskPolicy governance check
    const risk = evaluateRisk('shell_command', { command: cleanCommand, cwd: this.currentCwd });
    if (risk.tier === RISK_TIERS.TIER_4_CRITICAL && !risk.allowed) {
      throw new Error(`[HostedShell] Command blocked by RiskPolicy: ${risk.reason}`);
    }

    // 3. Handle 'cd' directory navigation natively to maintain session state
    const cdMatch = cleanCommand.match(/^cd(?:\s+(.*))?$/i);
    if (cdMatch) {
      const targetDir = (cdMatch[1] || '').trim();
      if (!targetDir) {
        return {
          success: true,
          stdout: this.currentCwd,
          stderr: '',
          exitCode: 0,
          cwd: this.currentCwd,
          durationMs: 0
        };
      }

      const resolved = path.resolve(this.currentCwd, targetDir);
      if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
        this.currentCwd = resolved;
        this.logger.log(`[HostedShell] 📁 Working directory updated to: "${this.currentCwd}"`);
        return {
          success: true,
          stdout: `Changed directory to ${this.currentCwd}`,
          stderr: '',
          exitCode: 0,
          cwd: this.currentCwd,
          durationMs: 0
        };
      } else {
        return {
          success: false,
          stdout: '',
          stderr: `The system cannot find the path specified: '${targetDir}'`,
          exitCode: 1,
          cwd: this.currentCwd,
          durationMs: 0
        };
      }
    }

    // 4. Execute external command
    const env = {
      ...process.env,
      ...this.sessionEnv
    };

    const runResult = await new Promise((resolve) => {
      exec(cleanCommand, {
        cwd: this.currentCwd,
        env,
        timeout: timeoutMs,
        maxBuffer: 5 * 1024 * 1024,
        windowsHide: true
      }, (error, stdout, stderr) => {
        if (error && error.killed) {
          return resolve({
            success: false,
            exitCode: 124,
            stdout: (stdout || '').toString(),
            stderr: `Command timed out after ${timeoutMs}ms.`
          });
        }

        resolve({
          success: !error || error.code === 0,
          exitCode: error ? error.code || 1 : 0,
          stdout: (stdout || '').toString().trim(),
          stderr: (stderr || '').toString().trim()
        });
      });
    });

    const durationMs = Date.now() - startTime;
    this.logger.log(`[HostedShell] 🧰 Executed "${cleanCommand.slice(0, 40)}" in ${durationMs}ms (exitCode: ${runResult.exitCode})`);

    return {
      success: runResult.success,
      command: cleanCommand,
      exitCode: runResult.exitCode,
      stdout: runResult.stdout,
      stderr: runResult.stderr,
      cwd: this.currentCwd,
      durationMs
    };
  }

  getCwd() {
    return this.currentCwd;
  }

  setCwd(newCwd) {
    const resolved = path.resolve(newCwd);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      throw new Error(`Directory does not exist: '${resolved}'.`);
    }
    this.currentCwd = resolved;
  }
}

const defaultHostedShell = new HostedShell();

module.exports = {
  HostedShell,
  defaultHostedShell
};
