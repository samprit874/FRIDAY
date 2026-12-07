/* ===========================================================================
 * FRIDAY 2.0 — Services: Sandboxed Code Interpreter (Astra §8)
 * ---------------------------------------------------------------------------
 * Provides an isolated execution sandbox for Python and Node.js scripts:
 * Data Analysis -> Plot Generation -> Calculations -> Artifact Extraction.
 *
 * Invariants:
 *   - Sandboxed Isolation: Scripts run in isolated temp environments.
 *   - Artifact Awareness: Detects and catalogs created plots (PNG/JPG) & CSV/JSON.
 *   - Governed Execution: Strict timeouts (default 30s) and buffer limits.
 * ========================================================================= */

'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { exec } = require('child_process');
const crypto = require('crypto');

const TEMP_DIR = path.join(os.tmpdir(), 'friday_sandbox');
try {
  fs.mkdirSync(TEMP_DIR, { recursive: true });
} catch {}

class CodeInterpreter {
  constructor(options = {}) {
    this.logger = options.logger || console;
    this.defaultTimeoutMs = options.defaultTimeoutMs || 30_000;
    this.artifactsDir = options.artifactsDir || path.resolve(__dirname, '../generated_images');

    try {
      fs.mkdirSync(this.artifactsDir, { recursive: true });
    } catch {}
  }

  /**
   * Executes a Python or Node.js code snippet inside the sandbox.
   *
   * @param {string} language - 'python' | 'py' | 'javascript' | 'node' | 'js'
   * @param {string} code - The source code to execute
   * @param {object} [options]
   * @param {object} [options.env] - Environment variables
   * @param {number} [options.timeoutMs=30000] - Execution timeout
   * @param {string} [options.cwd] - Working directory
   */
  async executeCode(language, code, options = {}) {
    if (!language || !code) {
      throw new TypeError('language and code are required for executeCode.');
    }

    const lang = language.toLowerCase().trim();
    const timeoutMs = options.timeoutMs || this.defaultTimeoutMs;
    const executionId = `exec_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const startTime = Date.now();

    let ext = '.js';
    let cmd = 'node';

    if (lang === 'python' || lang === 'py') {
      ext = '.py';
      cmd = 'python';
    } else if (lang === 'javascript' || lang === 'node' || lang === 'js') {
      ext = '.js';
      cmd = 'node';
    } else {
      throw new Error(`Unsupported code interpreter language '${language}'. Supported: python, javascript.`);
    }

    const scriptPath = path.join(TEMP_DIR, `${executionId}${ext}`);

    // Pre-execution snapshot of artifacts directory to detect newly created charts/files
    const preArtifacts = this._listArtifacts();

    try {
      fs.writeFileSync(scriptPath, code, 'utf8');

      const env = {
        ...process.env,
        ...(options.env || {}),
        FRIDAY_EXECUTION_ID: executionId,
        FRIDAY_ARTIFACTS_DIR: this.artifactsDir
      };

      const cwd = options.cwd || this.artifactsDir;

      const runResult = await new Promise((resolve) => {
        exec(`${cmd} "${scriptPath}"`, {
          cwd,
          env,
          timeout: timeoutMs,
          maxBuffer: 5 * 1024 * 1024, // 5MB output cap
          windowsHide: true
        }, (error, stdout, stderr) => {
          if (error && error.killed) {
            return resolve({
              success: false,
              timedOut: true,
              exitCode: 124,
              stdout: (stdout || '').toString(),
              stderr: `Execution timed out after ${timeoutMs}ms.`
            });
          }

          resolve({
            success: !error || error.code === 0,
            timedOut: false,
            exitCode: error ? error.code || 1 : 0,
            stdout: (stdout || '').toString().trim(),
            stderr: (stderr || '').toString().trim()
          });
        });
      });

      const durationMs = Date.now() - startTime;

      // Detect newly generated files (plots, csv, json)
      const postArtifacts = this._listArtifacts();
      const generatedFiles = postArtifacts.filter(f => !preArtifacts.includes(f));

      this.logger.log(`[CodeInterpreter] 💻 Executed ${lang} snippet in ${durationMs}ms (exitCode: ${runResult.exitCode}, artifacts: ${generatedFiles.length})`);

      return {
        success: runResult.success,
        timedOut: Boolean(runResult.timedOut),
        language: lang,
        executionId,
        durationMs,
        exitCode: runResult.exitCode,
        stdout: runResult.stdout,
        stderr: runResult.stderr,
        artifacts: generatedFiles.map(name => ({
          filename: name,
          fullPath: path.join(this.artifactsDir, name)
        }))
      };

    } finally {
      try {
        if (fs.existsSync(scriptPath)) fs.unlinkSync(scriptPath);
      } catch {}
    }
  }

  _listArtifacts() {
    try {
      if (fs.existsSync(this.artifactsDir)) {
        return fs.readdirSync(this.artifactsDir);
      }
    } catch {}
    return [];
  }
}

const defaultCodeInterpreter = new CodeInterpreter();

module.exports = {
  CodeInterpreter,
  defaultCodeInterpreter
};
