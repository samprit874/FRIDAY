/* ===========================================================================
 * FRIDAY 2.0 — Agent Runtime: Perception Capability Sandbox
 * ---------------------------------------------------------------------------
 * Encapsulates all native OS inspection binaries (FastUIA, FastOCR, FastWindow,
 * FastScreenCap) with execution timeouts, exit code validation, and error translation.
 *
 * Invariants (Master Contract §6.1, §6.2, §16):
 *   - Perception modules are strictly read-only observation primitives.
 *   - Zero side-effect child_process calls outside runtime/capabilities/*.
 *   - Governed by fail-closed timeout and parameter sanitation.
 * ========================================================================= */

'use strict';

const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');

const APP_ROOT = process.env.FRIDAY_APP_ROOT || path.resolve(__dirname, '../../..');
const BIN_DIR = path.join(APP_ROOT, 'bin');

const FAST_UIA = path.join(BIN_DIR, 'FastUIA.exe');
const FAST_OCR = path.join(BIN_DIR, 'FastOCR.exe');
const FAST_WINDOW = path.join(BIN_DIR, 'FastWindow.exe');
const FAST_SCREENCAP = path.join(BIN_DIR, 'FastScreenCap.exe');

class PerceptionExecutionError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'PerceptionExecutionError';
    this.code = 'ERR_PERCEPTION_EXECUTION';
    this.details = details;
  }
}

/**
 * Runs a native binary with strict timeout and buffer limits.
 */
function runBinary(binPath, args = [], options = {}) {
  return new Promise((resolve, reject) => {
    if (!fs.existsSync(binPath)) {
      return reject(new PerceptionExecutionError("Perception binary not found: '" + binPath + "'.", { binPath }));
    }

    const timeoutMs = options.timeoutMs || 5000;
    const maxBuffer = options.maxBuffer || 10 * 1024 * 1024; // 10MB

    execFile(binPath, args, { timeout: timeoutMs, maxBuffer, windowsHide: true }, (err, stdout, stderr) => {
      if (err && err.killed) {
        return reject(new PerceptionExecutionError("Perception binary '" + path.basename(binPath) + "' timed out after " + timeoutMs + "ms.", { binPath, args }));
      }
      resolve({
        code: err ? err.code || 1 : 0,
        stdout: (stdout || '').toString().trim(),
        stderr: (stderr || '').toString().trim()
      });
    });
  });
}

/**
 * Queries Windows UI Automation tree via FastUIA.exe.
 */
async function queryUia(target, container = null, options = {}) {
  if (!target || typeof target !== 'string') {
    throw new TypeError('Target selector string is required for queryUia.');
  }

  const args = container ? [String(container), String(target)] : [String(target)];
  const res = await runBinary(FAST_UIA, args, options);

  const out = res.stdout;
  if (out === 'ELEMENT_NOT_FOUND') {
    return { found: false, output: out };
  }

  if (out === 'INVOKED_PATTERN') {
    return { found: true, pattern: true, output: out };
  }

  const coordsMatch = out.match(/CLICKED_COORDS_(\d+)_(\d+)/);
  if (coordsMatch) {
    const cx = parseInt(coordsMatch[1], 10);
    const cy = parseInt(coordsMatch[2], 10);
    return {
      found: true,
      cx,
      cy,
      bounds: { x: cx - 10, y: cy - 10, w: 20, h: 20 },
      output: out
    };
  }

  return { found: false, output: out };
}

/**
 * Queries optical text tokens via FastOCR.exe.
 */
async function queryOcr(mode = 'all', text = null, options = {}) {
  const args = [mode];
  if (text !== null && text !== undefined) {
    args.push(String(text));
  }

  const res = await runBinary(FAST_OCR, args, options);
  const out = res.stdout;

  if (mode === 'all') {
    try {
      const tokens = JSON.parse(out);
      return { ok: true, tokens: Array.isArray(tokens) ? tokens : [] };
    } catch {
      return { ok: true, tokens: [] };
    }
  }

  if (mode === 'find') {
    if (out === 'NOT_FOUND') {
      return { found: false };
    }
    const foundMatch = out.match(/^FOUND:(\d+),(\d+):(.*)$/);
    if (foundMatch) {
      return {
        found: true,
        x: parseInt(foundMatch[1], 10),
        y: parseInt(foundMatch[2], 10),
        text: foundMatch[3]
      };
    }
    return { found: false, output: out };
  }

  return { ok: true, output: out };
}

/**
 * Queries window enumeration and geometry via FastWindow.exe.
 */
async function queryWindows(cmd = 'list', args = [], options = {}) {
  const runArgs = [cmd, ...args];
  const res = await runBinary(FAST_WINDOW, runArgs, options);
  const out = res.stdout;

  if (cmd === 'list') {
    try {
      const list = JSON.parse(out);
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }

  if (cmd === 'bounds') {
    const m = out.match(/^BOUNDS:(-?\d+),(-?\d+),(\d+),(\d+)$/);
    if (m) {
      return {
        x: parseInt(m[1], 10),
        y: parseInt(m[2], 10),
        w: parseInt(m[3], 10),
        h: parseInt(m[4], 10)
      };
    }
    return null;
  }

  return out;
}

let _lastScreenshot = null;
let _lastScreenshotTime = 0;

/**
 * Captures physical display image payload via FastScreenCap.exe.
 * Includes a 500ms temporal cache to prevent redundant captures during same-tick operations.
 */
async function captureScreen(options = {}) {
  const now = Date.now();
  if (!options.force && _lastScreenshot && (now - _lastScreenshotTime < 500)) {
    return _lastScreenshot;
  }

  const res = await runBinary(FAST_SCREENCAP, [], options);
  const result = {
    ok: res.code === 0,
    payloadLength: res.stdout.length,
    hasPayload: res.stdout.length > 0,
    base64: res.stdout
  };

  if (result.ok && result.hasPayload) {
    _lastScreenshot = result;
    _lastScreenshotTime = now;
  }

  return result;
}

/**
 * Captures a cropped physical display region via FastScreenCap.exe.
 */
async function captureScreenCropped(x, y, w, h, options = {}) {
  const res = await runBinary(FAST_SCREENCAP, ['--crop', String(x), String(y), String(w), String(h)], options);
  return {
    ok: res.code === 0,
    payloadLength: res.stdout.length,
    hasPayload: res.stdout.length > 0,
    base64: res.stdout
  };
}

/**
 * Generates an ultra-fast structural hash of the current screen or a specific region for change detection.
 * @param {object} [bounds] - Optional { x, y, w, h } for regional hashing
 */
async function captureScreenHash(bounds = null, options = {}) {
  const args = ['--hash'];
  if (bounds) {
    args.push('--crop', String(bounds.x), String(bounds.y), String(bounds.w), String(bounds.h));
  }
  const res = await runBinary(FAST_SCREENCAP, args, options);
  return {
    ok: res.code === 0,
    hash: res.code === 0 ? res.stdout : null
  };
}

module.exports = {
  PerceptionExecutionError,
  queryUia,
  queryOcr,
  queryWindows,
  captureScreen,
  captureScreenCropped,
  captureScreenHash
};
