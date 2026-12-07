'use strict';

/**
 * ============================================================================
 * FRIDAY — Headless Background Bridge Daemon
 * Standalone, ultra-lightweight (~20MB RAM) service.
 * Runs 24/7 on Windows boot with zero console/terminal window flash.
 * 
 * Responsibilities:
 * 1. Pings Discord Bot Cloud Coordinator (/desktop/pending-commands) every 2.5s.
 *    Keeps `!desktop status` reporting '🟢 Connected & Online' on Discord 24/7.
 * 2. Handles `!call sam` on Discord:
 *    Fires native Windows Toast notification + plays iPhone ringtone (iphone.mp3).
 * 3. Handles `!pc lock` and `!desktop notify <msg>` from Discord.
 * ============================================================================
 */

const EventEmitter = require('events');
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { spawn, execFile, exec } = require('child_process');

const APP_DIR = path.resolve(__dirname, '..');
const LOG_DIR = path.join(APP_DIR, 'logs');
const LOG_FILE = path.join(LOG_DIR, 'background_daemon.log');
const RINGTONE_DEFAULT_PATH = path.join(__dirname, 'iphone.mp3');
const FALLBACK_RINGTONE_PATH = path.join(APP_DIR, 'resources', 'app', 'electron', 'iphone.mp3');

function ensureLogDir() {
  try {
    if (!fs.existsSync(LOG_DIR)) fs.mkdirSync(LOG_DIR, { recursive: true });
  } catch {}
}

function logInfo(msg) {
  const line = `[${new Date().toISOString()}] [INFO] ${msg}\n`;
  ensureLogDir();
  try { fs.appendFileSync(LOG_FILE, line); } catch {}
  if (process.env.DEBUG_DAEMON) console.log(line.trim());
}

function logError(msg) {
  const line = `[${new Date().toISOString()}] [ERROR] ${msg}\n`;
  ensureLogDir();
  try { fs.appendFileSync(LOG_FILE, line); } catch {}
  if (process.env.DEBUG_DAEMON) console.error(line.trim());
}

function getRingtonePath() {
  if (fs.existsSync(RINGTONE_DEFAULT_PATH)) return RINGTONE_DEFAULT_PATH;
  if (fs.existsSync(FALLBACK_RINGTONE_PATH)) return FALLBACK_RINGTONE_PATH;
  return null;
}

// ─── Native Windows Toast Notifier ──────────────────────────────────────────
class WindowsToastNotifier {
  showToast(title, body, options = {}) {
    const safeTitle = (title || 'FRIDAY Notification').replace(/["`$\\]/g, ' ');
    const safeBody = (body || '').replace(/["`$\\]/g, ' ');
    const isCall = Boolean(options.isCall);

    const xmlText = isCall
      ? `<toast scenario="incomingCall">
    <visual>
        <binding template="ToastGeneric">
            <text>${safeTitle}</text>
            <text>${safeBody}</text>
        </binding>
    </visual>
    <actions>
        <action content="Dismiss" arguments="dismiss" activationType="system"/>
    </actions>
    <audio src="ms-winsoundevent:Notification.Looping.Call" loop="true"/>
</toast>`
      : `<toast duration="short">
    <visual>
        <binding template="ToastGeneric">
            <text>${safeTitle}</text>
            <text>${safeBody}</text>
        </binding>
    </visual>
</toast>`;

    const psScript = `
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
$app = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'
$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
$xml.LoadXml(@'
${xmlText}
'@)
$toast = [Windows.UI.Notifications.ToastNotification]::new($xml)
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app).Show($toast)
`;

    const b64 = Buffer.from(psScript, 'utf16le').toString('base64');
    try {
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', b64], {
        windowsHide: true,
        timeout: 6000
      }, (err) => {
        if (err) logError(`Toast notification error: ${err.message}`);
      });
    } catch (err) {
      logError(`Failed to spawn PowerShell toast: ${err.message}`);
    }
  }
}

// ─── Native Windows Audio Player (WMPlayer.OCX) ─────────────────────────────
class WindowsAudioPlayer {
  constructor() {
    this.activeProcess = null;
  }

  play(audioFilePath, durationMs = 25000) {
    this.stop();
    const resolvedPath = audioFilePath || getRingtonePath();
    if (!resolvedPath || !fs.existsSync(resolvedPath)) {
      logError(`Ringtone file not found at: ${resolvedPath}`);
      return;
    }

    const safeAudio = resolvedPath.replace(/\\/g, '/').replace(/'/g, "''");
    const seconds = Math.max(1, Math.round(durationMs / 1000));

    const psScript = `
$wmp = New-Object -ComObject WMPlayer.OCX
$wmp.settings.volume = 100
$wmp.settings.setMode('loop', $true)
$wmp.URL = '${safeAudio}'
$wmp.controls.play()
Start-Sleep -Seconds ${seconds}
$wmp.controls.stop()
`;

    const b64 = Buffer.from(psScript, 'utf16le').toString('base64');
    try {
      this.activeProcess = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', b64], {
        windowsHide: true,
        stdio: 'ignore'
      });

      this.activeProcess.on('exit', () => {
        this.activeProcess = null;
      });
    } catch (err) {
      logError(`Audio player spawn error: ${err.message}`);
    }
  }

  stop() {
    if (this.activeProcess && !this.activeProcess.killed) {
      try {
        this.activeProcess.kill();
      } catch {}
      this.activeProcess = null;
    }

    const stopScript = `
Get-Process powershell -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -like '*WMPlayer.OCX*' } | Stop-Process -Force -ErrorAction SilentlyContinue
`;
    const b64 = Buffer.from(stopScript, 'utf16le').toString('base64');
    try {
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', b64], {
        windowsHide: true,
        timeout: 3000
      }, () => {});
    } catch {}
  }
}

// ─── Core Daemon Class ──────────────────────────────────────────────────────
class FridayBackgroundBridgeDaemon extends EventEmitter {
  constructor(options = {}) {
    super();

    const sec = this._loadSecrets();
    this.botToken = options.botToken || sec.discordBotToken || sec.discordToken || null;
    this.cloudUrls = options.cloudUrls || this._loadCloudUrls(sec);
    this.pollIntervalMs = options.pollIntervalMs || 2500;
    this.ringtoneDurationMs = options.ringtoneDurationMs || 25000;
    this.notifier = options.notifier || new WindowsToastNotifier();
    this.audioPlayer = options.audioPlayer || new WindowsAudioPlayer();

    this.isRunning = false;
    this.pollTimer = null;
    this.isPolling = false;
    this.handledCommandIds = new Set();
    this.handledOutboxIds = new Set();
    this.lastSuccessfulHeartbeat = 0;
  }

  _loadSecrets() {
    const candidates = [
      path.join(APP_DIR, 'secrets.json'),
      path.join(APP_DIR, 'friday-discord-bot', 'secrets.json'),
      path.join(process.env.APPDATA || '', 'FRIDAY', 'secrets.json')
    ];
    for (const p of candidates) {
      try {
        if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf8'));
      } catch {}
    }
    return {};
  }

  _loadCloudUrls(sec = null) {
    const secrets = sec || this._loadSecrets();
    const urls = new Set();
    if (process.env.DISCORD_RENDER_URL) urls.add(process.env.DISCORD_RENDER_URL);
    if (secrets.discordRenderUrl) urls.add(secrets.discordRenderUrl);
    if (process.env.DISCORD_RAILWAY_URL) urls.add(process.env.DISCORD_RAILWAY_URL);
    if (secrets.discordRailwayUrl) urls.add(secrets.discordRailwayUrl);
    return Array.from(urls).map(u => u.trim().replace(/\/+$/, '')).filter(Boolean);
  }

  start() {
    if (this.isRunning) return;
    this.isRunning = true;
    logInfo('FridayBackgroundBridgeDaemon started.');

    this._scheduleNextPoll(100);
  }

  stop() {
    this.isRunning = false;
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    this.stopRingtone();
    logInfo('FridayBackgroundBridgeDaemon stopped.');
  }

  _scheduleNextPoll(delayMs = this.pollIntervalMs) {
    if (!this.isRunning) return;
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.pollTimer = setTimeout(async () => {
      await this.pollOnce();
      this._scheduleNextPoll();
    }, delayMs);
  }

  async pollOnce() {
    if (this.isPolling) return;
    this.isPolling = true;

    try {
      const urls = this.cloudUrls;
      const pollTasks = urls.map(async (url) => {
        try {
          const endpoint = `${url}/desktop/pending-commands`;
          const data = await this._httpGetJson(endpoint, 4500);

          if (data && data.ok) {
            this.lastSuccessfulHeartbeat = Date.now();
            this.emit('heartbeat', { url, timestamp: this.lastSuccessfulHeartbeat });

            if (Array.isArray(data.outbox) && data.outbox.length > 0) {
              await this._dispatchOutbox(data.outbox);
            }

            if (Array.isArray(data.commands) && data.commands.length > 0) {
              this._processCommands(data.commands);
            }
          }
        } catch (err) {
          // Cloud endpoint sleeping or transient network blip
        }
      });

      await Promise.allSettled(pollTasks);
    } finally {
      this.isPolling = false;
    }
  }

  async _dispatchOutbox(outboxItems) {
    if (!Array.isArray(outboxItems) || outboxItems.length === 0) return;
    const token = this.botToken;
    if (!token) return;

    for (const item of outboxItems) {
      if (!item.channelId) continue;
      const outKey = String(item.id || item.timestamp);
      if (this.handledOutboxIds.has(outKey)) continue;
      this.handledOutboxIds.add(outKey);
      if (this.handledOutboxIds.size > 200) {
        const oldest = this.handledOutboxIds.values().next().value;
        this.handledOutboxIds.delete(oldest);
      }

      try {
        const bodyObj = {};
        if (item.content) bodyObj.content = item.content;
        if (item.replyToId) {
          bodyObj.message_reference = { message_id: item.replyToId, fail_if_not_exists: false };
        }

        const res = await fetch(`https://discord.com/api/v10/channels/${item.channelId}/messages`, {
          method: 'POST',
          headers: {
            'Authorization': `Bot ${token}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(bodyObj)
        });

        if (res.ok) {
          logInfo(`[Residential Relay] ✅ Delivered outbox message to #${item.channelId}`);
        } else {
          logError(`[Residential Relay Error]: ${res.status} ${await res.text()}`);
        }
      } catch (err) {
        logError(`[Residential Relay Exception]: ${err.message}`);
      }
    }
  }

  _processCommands(commands) {
    for (const cmd of commands) {
      const cmdKey = String(cmd.id || `${cmd.action}-${cmd.timestamp || Date.now()}`);
      if (this.handledCommandIds.has(cmdKey)) continue;
      this.handledCommandIds.add(cmdKey);

      // Keep cache small
      if (this.handledCommandIds.size > 200) {
        const oldest = this.handledCommandIds.values().next().value;
        this.handledCommandIds.delete(oldest);
      }

      logInfo(`Received command: action=${cmd.action}, requestedBy=${cmd.caller || cmd.requestedBy}`);

      if (cmd.action === 'call') {
        const caller = cmd.caller || cmd.callerFull || cmd.requestedBy || 'Discord User';
        logInfo(`📞 Incoming Discord Call from ${caller}`);

        this.emit('call', { caller, ...cmd });

        // 1. Show Windows Toast Notification with incoming call scenario
        this.notifier.showToast(
          `📞 Incoming Discord Call`,
          `${caller} is calling you on Discord via FRIDAY!`,
          { isCall: true }
        );

        // 2. Play iPhone ringtone in background with volume 100
        this.audioPlayer.play(getRingtonePath(), this.ringtoneDurationMs);
      } else if (cmd.action === 'notify') {
        const msg = cmd.message || 'Notification from Discord';
        const sender = cmd.requestedBy || 'Discord';
        logInfo(`🔔 Desktop Notify: "${msg}" from ${sender}`);

        this.emit('notify', { message: msg, sender, ...cmd });

        this.notifier.showToast(`🔔 FRIDAY Notification`, msg);
      } else if (cmd.action === 'lock') {
        logInfo('🔒 Executing workstation lock...');
        this.emit('lock', cmd);
        exec('rundll32.exe user32.dll,LockWorkStation', (err) => {
          if (err) logError(`Workstation lock error: ${err.message}`);
        });
      }
    }
  }

  stopRingtone() {
    this.audioPlayer.stop();
  }

  _httpGetJson(targetUrl, timeoutMs = 4500) {
    return new Promise((resolve, reject) => {
      const urlObj = new URL(targetUrl);
      const isHttps = urlObj.protocol === 'https:';
      const client = isHttps ? https : http;

      const req = client.get(targetUrl, {
        headers: {
          'User-Agent': 'FRIDAY-Desktop-BackgroundDaemon/1.0',
          'x-friday-client': 'daemon'
        },
        timeout: timeoutMs
      }, (res) => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          return reject(new Error(`HTTP ${res.statusCode}`));
        }

        let body = '';
        res.setEncoding('utf8');
        res.on('data', chunk => body += chunk);
        res.on('end', () => {
          try {
            resolve(JSON.parse(body));
          } catch (e) {
            reject(e);
          }
        });
      });

      req.on('timeout', () => {
        req.destroy();
        reject(new Error('Timeout'));
      });

      req.on('error', reject);
    });
  }
}

// ─── Single-Instance Daemon Runner ──────────────────────────────────────────
const SINGLE_INSTANCE_PORT = 8769;

function enforceSingleInstance() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'running', service: 'friday-background-daemon' }));
    });

    server.once('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        logInfo('Another instance of FRIDAY Background Bridge is already running. Exiting silently.');
        process.exit(0);
      }
      reject(err);
    });

    server.listen(SINGLE_INSTANCE_PORT, '127.0.0.1', () => {
      logInfo(`Single-instance mutex lock acquired on port ${SINGLE_INSTANCE_PORT}.`);
      resolve(server);
    });
  });
}

if (require.main === module) {
  (async () => {
    try {
      await enforceSingleInstance();
      const daemon = new FridayBackgroundBridgeDaemon();
      daemon.start();

      process.on('SIGINT', () => { daemon.stop(); process.exit(0); });
      process.on('SIGTERM', () => { daemon.stop(); process.exit(0); });
    } catch (err) {
      logError(`Daemon startup failure: ${err.message}`);
      process.exit(1);
    }
  })();
}

module.exports = {
  FridayBackgroundBridgeDaemon,
  WindowsToastNotifier,
  WindowsAudioPlayer
};
