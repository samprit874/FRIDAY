'use strict';

const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const https = require('https');
const EventEmitter = require('events');

/**
 * Manages the Cloudflare Quick Tunnel on FRIDAY Desktop.
 * Exposes local signaling port 3001 to the global Cloudflare Edge Network.
 * Automatically publishes active WSS endpoint to the Render coordinator.
 */
class CloudflareTunnelManager extends EventEmitter {
  constructor(options = {}) {
    super();
    this.localPort = options.localPort || 3001;
    this.binPath = options.binPath || path.resolve(__dirname, '..', '..', '..', 'bin', 'cloudflared.exe');
    this.coordinatorUrl = options.coordinatorUrl || process.env.FRIDAY_CALL_COORDINATOR_URL || '';
    
    this.process = null;
    this.activeTunnelUrl = null;
    this.activeWssUrl = null;
    this.isRunning = false;
    this.restartTimer = null;
    this.publishTimer = null;
  }

  start() {
    if (this.isRunning) return;
    if (!fs.existsSync(this.binPath)) {
      console.error(`[TunnelManager] ⚠️ cloudflared.exe not found at: ${this.binPath}`);
      return;
    }

    this.isRunning = true;
    const configPath = path.resolve(__dirname, '..', '..', '..', 'bin', 'tunnel_config.yml');
    const isNamedTunnel = fs.existsSync(configPath);

    console.log(`[TunnelManager] 🚀 Starting Cloudflare Tunnel (${isNamedTunnel ? 'Named: friday-signal' : 'Quick Tunnel'})...`);

    const args = isNamedTunnel
      ? ['tunnel', '--config', configPath, 'run', 'friday-signal']
      : ['tunnel', '--url', `http://localhost:${this.localPort}`];

    this.process = spawn(this.binPath, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });

    if (isNamedTunnel) {
      this.activeTunnelUrl = 'https://fridayxyzsignal.dpdns.org';
      this.activeWssUrl = 'wss://fridayxyzsignal.dpdns.org/ws';
    }

    let emittedReady = false;
    const handleData = (data) => {
      const text = data.toString();
      if (isNamedTunnel) {
        if (!emittedReady && (text.includes('Registered tunnel connection') || text.includes('Connection registered'))) {
          emittedReady = true;
          console.log(`[TunnelManager] 🌐 Active Cloudflare Named Tunnel Online: ${this.activeTunnelUrl}`);
          console.log(`[TunnelManager] 📞 Active Signaling WSS: ${this.activeWssUrl}`);
          this.emit('tunnel_ready', {
            tunnelUrl: this.activeTunnelUrl,
            wssUrl: this.activeWssUrl
          });
          this.publishEndpoint(this.activeWssUrl);
        }
        return;
      }

      // Match https://*.trycloudflare.com
      const match = text.match(/https:\/\/([a-zA-Z0-9-]+)\.trycloudflare\.com/);
      if (match && (!this.activeTunnelUrl || this.activeTunnelUrl !== match[0])) {
        this.activeTunnelUrl = match[0];
        this.activeWssUrl = `wss://${match[1]}.trycloudflare.com/ws`;
        console.log(`[TunnelManager] 🌐 Active Cloudflare Tunnel Created: ${this.activeTunnelUrl}`);
        console.log(`[TunnelManager] 📞 Active Signaling WSS: ${this.activeWssUrl}`);

        this.emit('tunnel_ready', {
          tunnelUrl: this.activeTunnelUrl,
          wssUrl: this.activeWssUrl
        });

        this.publishEndpoint(this.activeWssUrl);
      }
    };

    this.process.stdout.on('data', handleData);
    this.process.stderr.on('data', handleData);

    this.process.on('close', (code) => {
      console.warn(`[TunnelManager] cloudflared process exited with code ${code}`);
      this.process = null;
      this.activeTunnelUrl = null;
      this.activeWssUrl = null;
      if (this.isRunning) {
        console.log('[TunnelManager] Scheduling restart in 5 seconds...');
        this.restartTimer = setTimeout(() => this.start(), 5000);
      }
    });

    this.process.on('error', (err) => {
      console.error('[TunnelManager] Process error:', err.message);
    });

    // Re-publish endpoint periodically (every 5 minutes) to ensure cloud coordinator always stays fresh
    this.publishTimer = setInterval(() => {
      if (this.activeWssUrl) {
        this.publishEndpoint(this.activeWssUrl);
      }
    }, 5 * 60 * 1000);
  }

  publishEndpoint(wssUrl, retryCount = 0) {
    if (!wssUrl) return;

    // 1. Publish to ntfy.sh (Native dual-stack IPv4 + IPv6 for Reliance Jio & cellular data)
    try {
      const ntfyReq = https.request({
        hostname: 'ntfy.sh',
        port: 443,
        path: '/friday_call_endpoint_928374/publish',
        method: 'POST',
        headers: {
          'Content-Type': 'text/plain',
          'Content-Length': Buffer.byteLength(wssUrl)
        },
        timeout: 8000
      }, (res) => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          console.log(`[TunnelManager] ✅ Successfully published endpoint to ntfy.sh (IPv6/Cellular coordinator): ${wssUrl}`);
        }
      });
      ntfyReq.on('error', (err) => console.warn(`[TunnelManager] ntfy.sh publish warning:`, err.message));
      ntfyReq.write(wssUrl);
      ntfyReq.end();
    } catch (e) {
      console.warn('[TunnelManager] ntfy.sh error:', e.message);
    }

    // 2. Publish to Render coordinator (Backup)
    try {
      const parsed = new URL(this.coordinatorUrl);
      const payload = JSON.stringify({ url: wssUrl });

      const req = https.request({
        hostname: parsed.hostname,
        port: parsed.port || 443,
        path: parsed.pathname + parsed.search,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload)
        },
        timeout: 10000
      }, (res) => {
        let respData = '';
        res.on('data', (d) => respData += d);
        res.on('end', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            console.log(`[TunnelManager] ✅ Successfully published endpoint to Render coordinator: ${wssUrl}`);
          } else {
            console.warn(`[TunnelManager] ⚠️ Render Coordinator returned HTTP ${res.statusCode}: ${respData}`);
            if (retryCount < 3) {
              setTimeout(() => this.publishEndpoint(wssUrl, retryCount + 1), 10000);
            }
          }
        });
      });

      req.on('error', (err) => {
        console.warn(`[TunnelManager] ⚠️ Render coordinator error (${err.message}).`);
      });

      req.write(payload);
      req.end();
    } catch (err) {
      console.error('[TunnelManager] publishEndpoint error:', err.message);
    }
  }

  stop() {
    this.isRunning = false;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (this.publishTimer) {
      clearInterval(this.publishTimer);
      this.publishTimer = null;
    }
    if (this.process) {
      console.log('[TunnelManager] Terminating cloudflared process...');
      try {
        this.process.kill('SIGTERM');
      } catch (e) {
        try { this.process.kill('SIGKILL'); } catch {}
      }
      this.process = null;
    }
    this.activeTunnelUrl = null;
    this.activeWssUrl = null;
  }
}

module.exports = { CloudflareTunnelManager };
