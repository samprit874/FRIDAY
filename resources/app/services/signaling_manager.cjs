'use strict';

const { spawn, execFile } = require('child_process');
const path = require('path');
const fs = require('fs');
const http = require('http');
const EventEmitter = require('events');

/**
 * Manages the local FRIDAY Calling Signaling Server process (Port 3001).
 * Automatically starts the server when FRIDAY opens, binds USB ADB reverse,
 * and terminates cleanly when FRIDAY closes.
 */
class SignalingServerManager extends EventEmitter {
  constructor(options = {}) {
    super();
    this.port = options.port || 3001;
    this.projectRoot = path.resolve(__dirname, '..', '..', '..');
    this.serverScript = options.serverScript || path.join(this.projectRoot, 'signaling-server', 'src', 'server.js');
    this.adbPath = options.adbPath || path.join(this.projectRoot, 'platform-tools', 'adb.exe');

    this.process = null;
    this.isRunning = false;
    this.isOwnedProcess = false;
  }

  async isServerHealthy(timeoutMs = 1200) {
    return new Promise((resolve) => {
      const req = http.get(`http://127.0.0.1:${this.port}/health`, { timeout: timeoutMs }, (res) => {
        let body = '';
        res.on('data', (d) => { body += d; });
        res.on('end', () => {
          try {
            const data = JSON.parse(body);
            resolve(Boolean(data && data.ok));
          } catch {
            resolve(res.statusCode === 200);
          }
        });
      });

      req.on('error', () => resolve(false));
      req.on('timeout', () => {
        req.destroy();
        resolve(false);
      });
    });
  }

  setupAdbReverse() {
    if (!fs.existsSync(this.adbPath)) return;
    try {
      execFile(this.adbPath, ['reverse', `tcp:${this.port}`, `tcp:${this.port}`], { windowsHide: true, timeout: 3000 }, (err) => {
        if (!err) {
          console.log(`[SignalingManager] 🔌 ADB reverse tcp:${this.port} mapped successfully.`);
        }
      });
    } catch {
      // ADB optional
    }
  }

  async start() {
    // 1. Check if already responding
    const alreadyHealthy = await this.isServerHealthy(800);
    if (alreadyHealthy) {
      console.log(`[SignalingManager] ✅ Signaling server is already running on port ${this.port}.`);
      this.isRunning = true;
      this.isOwnedProcess = false;
      this.setupAdbReverse();
      this.emit('ready', { port: this.port, existing: true });
      return true;
    }

    if (!fs.existsSync(this.serverScript)) {
      console.error(`[SignalingManager] ❌ Server script not found at: ${this.serverScript}`);
      return false;
    }

    console.log(`[SignalingManager] 🚀 Spawning FRIDAY Signaling Server on port ${this.port}...`);
    this.process = spawn('node', [this.serverScript], {
      cwd: path.dirname(this.serverScript),
      windowsHide: true,
      env: {
        ...process.env,
        PORT: String(this.port)
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });

    this.isOwnedProcess = true;

    this.process.stdout.on('data', (d) => {
      const line = d.toString().trim();
      if (line) console.log(`[SignalingServer] ${line}`);
    });

    this.process.stderr.on('data', (d) => {
      const line = d.toString().trim();
      if (line) console.warn(`[SignalingServer:err] ${line}`);
    });

    this.process.on('close', (code) => {
      console.log(`[SignalingManager] Server process exited with code ${code}`);
      this.process = null;
      this.isRunning = false;
      this.emit('stopped', { code });
    });

    this.process.on('error', (err) => {
      console.error(`[SignalingManager] Failed to start process:`, err.message);
    });

    // Poll until healthy (max 10 seconds)
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 400));
      if (await this.isServerHealthy(600)) {
        console.log(`[SignalingManager] ✅ Signaling server online & healthy on port ${this.port}.`);
        this.isRunning = true;
        this.setupAdbReverse();
        this.emit('ready', { port: this.port, existing: false });
        return true;
      }
    }

    console.warn(`[SignalingManager] ⚠️ Server spawned but did not respond to /health in 10s.`);
    return false;
  }

  stop() {
    this.isRunning = false;
    if (this.process && this.isOwnedProcess) {
      console.log(`[SignalingManager] 🛑 Shutting down FRIDAY Signaling Server (PID ${this.process.pid})...`);
      try {
        if (process.platform === 'win32') {
          spawn('taskkill', ['/PID', String(this.process.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        } else {
          this.process.kill('SIGTERM');
        }
      } catch {
        try { this.process.kill('SIGKILL'); } catch {}
      }
      this.process = null;
      this.isOwnedProcess = false;
    }
  }
}

module.exports = { SignalingServerManager };
