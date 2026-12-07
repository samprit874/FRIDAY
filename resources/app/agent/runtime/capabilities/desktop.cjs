/* ===========================================================================
 * FRIDAY 2.0 — Agent Capability: Desktop Win32 & Peripheral Automation
 * ---------------------------------------------------------------------------
 * Approved capability module for desktop UI, mouse, keyboard, and window ops.
 * Only callable via ExecutionGate with desktop leases acquired.
 * ========================================================================= */

'use strict';

const path = require('path');
const fs = require('fs');
const { execFile, execSync, execFileSync, spawn } = require('child_process');

const DEFAULT_BIN_DIR = path.resolve(__dirname, '../../../bin');

class PersistentClickWorker {
  constructor() {
    this.worker = null;
    this.pending = new Map();
    this.reqIdCounter = 1;
    this.buffer = '';
  }

  _start() {
    if (this.worker) return;
    const exePath = path.join(DEFAULT_BIN_DIR, 'FastClickIPC.exe');
    this.worker = spawn(exePath, [], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    
    this.worker.stdout.on('data', (data) => {
      this.buffer += data.toString();
      const lines = this.buffer.split('\n');
      this.buffer = lines.pop(); // keep remainder
      
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        
        const firstSpace = trimmed.indexOf(' ');
        if (firstSpace > 0) {
          const reqId = parseInt(trimmed.substring(0, firstSpace), 10);
          const payload = trimmed.substring(firstSpace + 1);
          
          if (this.pending.has(reqId)) {
            const resolver = this.pending.get(reqId);
            this.pending.delete(reqId);
            if (payload.startsWith('OK')) {
              resolver.resolve(payload.substring(3).trim());
            } else {
              resolver.reject(new Error(payload.substring(4).trim()));
            }
          }
        }
      }
    });

    this.worker.on('exit', () => {
      this.worker = null;
      for (const [id, resolver] of this.pending.entries()) {
        resolver.reject(new Error('Worker process exited unexpectedly.'));
      }
      this.pending.clear();
    });
  }

  _sendCommand(cmd) {
    if (!this.worker) this._start();
    return new Promise((resolve, reject) => {
      const id = this.reqIdCounter++;
      const timeout = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`Worker request timeout: ${cmd}`));
        }
      }, 5000);
      
      this.pending.set(id, { resolve: (res) => { clearTimeout(timeout); resolve(res); }, reject: (err) => { clearTimeout(timeout); reject(err); } });
      this.worker.stdin.write(`${id} ${cmd}\n`);
    });
  }

  async click(x, y, button = 'left', isDouble = false) {
    await this._sendCommand(`CLICK ${x} ${y} ${button} ${isDouble}`);
    return { success: true };
  }

  async hashRegion(x, y, w, h) {
    const res = await this._sendCommand(`HASH ${x} ${y} ${w} ${h}`);
    return res;
  }
}

const clickWorker = new PersistentClickWorker();


let cachedResolution = null;

function getScreenResolution() {
  if (cachedResolution) return cachedResolution;

  // 1. Query FastScreenCap for true physical hardware pixels (DPI-independent)
  try {
    const fastScreenCap = path.join(DEFAULT_BIN_DIR, 'FastScreenCap.exe');
    if (fs.existsSync(fastScreenCap)) {
      const out = execFileSync(fastScreenCap, ['100', '100', '10'], { windowsHide: true, timeout: 1500 }).toString();
      const m = out.match(/PHYSICAL:(\d+)x(\d+)/);
      if (m) {
        cachedResolution = { width: parseInt(m[1], 10), height: parseInt(m[2], 10) };
        return cachedResolution;
      }
    }
  } catch {}

  // 2. Query PowerShell with DPI-aware desktop metrics
  try {
    const out = execSync(
      'powershell -NoProfile -Command "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Screen]::PrimaryScreen.Bounds.Width; [System.Windows.Forms.Screen]::PrimaryScreen.Bounds.Height"',
      { windowsHide: true, timeout: 2000 }
    ).toString();
    const parts = out.trim().split(/\r?\n/).map(s => parseInt(s.trim(), 10)).filter(n => !isNaN(n));
    if (parts.length >= 2) {
      cachedResolution = { width: parts[0], height: parts[1] };
      return cachedResolution;
    }
  } catch {}

  cachedResolution = { width: 1920, height: 1080 };
  return cachedResolution;
}

/**
 * Invokes a native desktop automation binary.
 */
function invokeDesktopBinary(binaryName, args = [], options = {}) {
  const binDir = options.binDir || DEFAULT_BIN_DIR;
  const binaryPath = path.join(binDir, binaryName.endsWith('.exe') ? binaryName : `${binaryName}.exe`);
  const timeoutMs = options.timeoutMs || 10000;

  return new Promise((resolve) => {
    execFile(binaryPath, args, { timeout: timeoutMs, windowsHide: true }, (error, stdout, stderr) => {
      if (error) {
        return resolve({
          success: false,
          error: error.message,
          exitCode: error.code || 1,
          stdout: stdout ? stdout.toString() : '',
          stderr: stderr ? stderr.toString() : ''
        });
      }
      resolve({
        success: true,
        exitCode: 0,
        stdout: stdout ? stdout.toString().trim() : '',
        stderr: stderr ? stderr.toString().trim() : ''
      });
    });
  });
}

module.exports = {
  invokeDesktopBinary,
  getScreenResolution,
  executeClickIPC: (x, y, btn, dbl) => clickWorker.click(x, y, btn, dbl),
  capturePerceptualHash: (x, y, w, h) => clickWorker.hashRegion(x, y, w, h)
};

