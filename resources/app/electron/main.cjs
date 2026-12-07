/* ===========================================================================
 * FRIDAY — Electron main process
 * ========================================================================= */

'use strict';

const { app, BrowserWindow, Menu, shell, dialog, session, desktopCapturer, Tray, nativeImage, ipcMain, screen, powerMonitor } = require('electron');
app.setName('FRIDAY');
process.title = 'FRIDAY — Main App Supervisor';
const path = require('path');
const http = require('http');
const net = require('net');
const { spawn, execSync, exec, execFile } = require('child_process');
const fs = require('fs');

// --- Constants -------------------------------------------------------------
const SERVER_PORT = 3000;
const SERVER_ORIGIN = `http://localhost:${SERVER_PORT}`;
const SERVER_READY_TIMEOUT_MS = 40_000;

const APP_ROOT = app.isPackaged
  ? path.join(process.resourcesPath, 'app')
  : path.join(__dirname, '..');

const SERVER_ENTRY = path.join(APP_ROOT, 'dist', 'server.cjs');


/** @type {import('child_process').ChildProcess | null} */
let serverProcess = null;
/** @type {import('child_process').ChildProcess | null} */
let agentProcess = null;
/** @type {import('child_process').ChildProcess | null} */
let wakeWordProcess = null;
/** @type {BrowserWindow | null} */
let mainWindow = null;
/** @type {import('electron').Tray | null} */
let tray = null;
let isQuitting = false;
let isBackendReady = false;


let CloudflareTunnelManager = null;
let tunnelManager = null;
try {
  CloudflareTunnelManager = require(path.join(APP_ROOT, 'services', 'tunnel_manager.cjs')).CloudflareTunnelManager;
} catch (e) {
  try {
    CloudflareTunnelManager = require(path.join(__dirname, '..', 'services', 'tunnel_manager.cjs')).CloudflareTunnelManager;
  } catch {}
}

let SignalingServerManager = null;
let signalingManager = null;
try {
  SignalingServerManager = require(path.join(APP_ROOT, 'services', 'signaling_manager.cjs')).SignalingServerManager;
} catch (e) {
  try {
    SignalingServerManager = require(path.join(__dirname, '..', 'services', 'signaling_manager.cjs')).SignalingServerManager;
  } catch {}
}

function broadcastToAllOverlaysAndMain(channel, ...args) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.webContents.send(channel, ...args);
    } catch { }
  }
  if (Array.isArray(screenGlowWindows)) {
    for (const win of screenGlowWindows) {
      if (win && !win.isDestroyed()) {
        try {
          win.webContents.send(channel, ...args);
        } catch { }
      }
    }
  }
}




// ---------------------------------------------------------------------------
// Process cleanup helpers
// ---------------------------------------------------------------------------
function killPidTreeSync(pid) {
  if (!pid) return;
  try {
    try { process.kill(pid, 'SIGKILL'); } catch { }
    const fastProc = path.join(APP_ROOT, 'bin', 'FastProcess.exe');
    if (fs.existsSync(fastProc)) {
      try {
        const { execFileSync } = require('child_process');
        execFileSync(fastProc, ['kill', String(pid), '--tree'], { windowsHide: true, timeout: 800, stdio: 'ignore' });
        return;
      } catch { }
    }
    if (process.platform === 'win32') {
      spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).unref();
    } else {
      try { process.kill(-pid, 'SIGKILL'); } catch { }
    }
  } catch {
    /* best-effort */
  }
}

function checkPortInUse(port, timeoutMs = 80) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    socket.once('error', () => {
      socket.destroy();
      resolve(false);
    });
    socket.connect(port, '127.0.0.1');
  });
}

async function cleanupStalePorts(ports) {
  if (process.platform !== 'win32') return;
  try {
    const checks = await Promise.all(ports.map(async (port) => ({ port, inUse: await checkPortInUse(port) })));
    const portsInUse = checks.filter((c) => c.inUse).map((c) => c.port);
    if (portsInUse.length === 0) return; // All ports free: zero execSync overhead!

    for (const port of portsInUse) {
      try {
        const out = execSync(`netstat -ano | findstr :${port}`, {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
          timeout: 1500,
        });
        const lines = out.split('\n');
        for (const line of lines) {
          const parts = line.trim().split(/\s+/);
          if (parts.length >= 5 && parts[1].endsWith(`:${port}`) && parts[3] === 'LISTENING') {
            const pid = parseInt(parts[4], 10);
            if (pid && pid !== process.pid) {
              console.log(`[Startup] Freeing stale port ${port} held by PID ${pid}`);
              killPidTreeSync(pid);
            }
          }
        }
      } catch {
        /* best-effort */
      }
    }
  } catch {
    /* best-effort */
  }
}

// ---------------------------------------------------------------------------
// Single-instance guard
// ---------------------------------------------------------------------------
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=256');

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.exit(0);
} else {
  app.on('second-instance', () => {
    // Restore and focus UI
    if (!mainWindow || mainWindow.isDestroyed()) {
      if (isBackendReady) {
        createMainWindow();
      }
    } else {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
      mainWindow.setAlwaysOnTop(true);
      mainWindow.setAlwaysOnTop(false);
    }
  });
  app.whenReady().then(bootstrap);
}

// ---------------------------------------------------------------------------
// Backend lifecycle
// ---------------------------------------------------------------------------
/** @type {import('child_process').ChildProcess | null} */
let backupProcess = null;

function startBackupDaemon(dataDir) {
  const appRoot = APP_ROOT;
  const projectRoot = path.resolve(appRoot, '..', '..');
  const backupScript = path.join(projectRoot, 'data', 'memory_backup.cjs');
  if (!fs.existsSync(backupScript)) {
    console.warn('[Backup] memory_backup.cjs not found at', backupScript, '- backups disabled.');
    return null;
  }
  const backupDir = path.join(projectRoot, 'data', 'memories');
  const backupExe = path.join(APP_ROOT, 'bin', 'FRIDAY-MemoryBackup.exe');
  const child = fs.existsSync(backupExe)
    ? spawn(backupExe, ['--source', path.join(dataDir, 'memories.json'), '--backup-dir', backupDir, '--port', '3030'], {
      cwd: projectRoot,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', FRIDAY_PARENT_PID: String(process.pid), FRIDAY_DATA_DIR: dataDir },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    : spawn(process.execPath, ['--max-old-space-size=64', backupScript, '--source', path.join(dataDir, 'memories.json'), '--backup-dir', backupDir, '--port', '3030'], {
      cwd: projectRoot,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', FRIDAY_PARENT_PID: String(process.pid), FRIDAY_DATA_DIR: dataDir },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
  const logDir = path.join(APP_ROOT, 'logs');
  if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });
  const logStream = fs.createWriteStream(path.join(logDir, 'memory_backup.log'), { flags: 'a' });
  child.stdout?.pipe(logStream);
  child.stderr?.pipe(logStream);
  child.on('exit', (code, signal) => {
    if (isQuitting) return;
    const now = Date.now();
    if (now - backupDaemonCrashWindowStart > BACKUP_DAEMON_WINDOW_MS) {
      backupDaemonCrashWindowStart = now;
      backupDaemonCrashCount = 0;
    }
    backupDaemonCrashCount += 1;
    if (backupDaemonCrashCount > BACKUP_DAEMON_MAX_CRASHES) {
      console.warn(
        `[Backup] memory_backup daemon crashed ${backupDaemonCrashCount} times in ` +
        `${Math.round(BACKUP_DAEMON_WINDOW_MS / 1000)}s; giving up auto-restart.`,
      );
      return;
    }
    console.warn(`[Backup] memory_backup daemon exited (code=${code}, signal=${signal}); restarting in 3s.`);
    setTimeout(() => startBackupDaemon(dataDir), 3000);
  });
  backupProcess = child;
  console.log('[Backup] memory_backup daemon started on http://127.0.0.1:3030');
  return child;
}

function startBackend() {
  if (!fs.existsSync(SERVER_ENTRY)) {
    throw new Error(
      `Backend bundle not found at ${SERVER_ENTRY}. Run "npm run build" first.`,
    );
  }

  const dataDir = app.getPath('userData');

  const agentExe = app.isPackaged
    ? (fs.existsSync(path.join(process.resourcesPath, 'agent', 'friday-agent.exe'))
      ? path.join(process.resourcesPath, 'agent', 'friday-agent.exe')
      : path.join(process.resourcesPath, 'agent', 'friday-agent.exe'))
    : path.join(APP_ROOT, 'agent_dist', 'friday-agent', 'friday-agent.exe');

  const env = {
    ...process.env,
    NODE_ENV: 'production',
    ELECTRON_RUN_AS_NODE: '1',
    FRIDAY_LAUNCHED_BY: 'electron',
    FRIDAY_PARENT_PID: String(process.pid),
    FRIDAY_DATA_DIR: dataDir,
    FRIDAY_APP_ROOT: APP_ROOT,
  };
  if (fs.existsSync(agentExe)) {
    env.FRIDAY_AGENT_EXE = agentExe;
  }

  // Always spawn Node directly via process.execPath with ELECTRON_RUN_AS_NODE: '1'.
  // Direct spawn establishes native Node IPC channel ('ipc'), guaranteeing that
  // desktop_notify messages (such as incoming Discord call Dynamic Island popups)
  // are delivered immediately to Electron.
  serverProcess = spawn(process.execPath, ['--max-old-space-size=256', SERVER_ENTRY], {
    cwd: APP_ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    windowsHide: true,
  });

  serverProcess.on('message', (msg) => {
    if (msg && (msg.type === 'desktop_notify' || msg.type === 'show-dynamic-island')) {
      const notif = msg.data || msg.payload || msg;
      showDynamicIslandOnDesktop(notif);
      try {
        if (notif && (notif.type === 'call' || (typeof notif.message === 'string' && notif.message.toLowerCase().includes('calling')))) {
          const caller = notif.from || notif.author || 'Discord';
          const { Notification } = require('electron');
          if (Notification && Notification.isSupported()) {
            const sysNotif = new Notification({
              title: `📞 Incoming Discord Call from ${caller}`,
              body: notif.message || `${caller} is calling you on Discord!`,
              silent: false
            });
            sysNotif.show();
          }
        }
      } catch { }
    } else if (msg && (msg.type === 'restart_app' || msg.type === 'restart')) {
      console.log('[Electron] 🔄 Restarting FRIDAY Desktop application via backend request...');
      isQuitting = true;
      cleanupAllProcessesSync();
      app.relaunch();
      app.exit(0);
    } else if (msg && (msg.type === 'go_offline' || msg.type === 'go-offline' || msg.type === 'hide-to-tray' || msg.type === 'hide_to_tray')) {
      console.log('[Electron] 🌙 Backend requested go_offline. Minimizing FRIDAY to system tray...');
      hideMainWindowToTray();
    } else if (msg && msg.type === 'chess_overlay_update') {
      const payload = msg.data || { active: false };
      latestChessOverlayState = payload;
      try {
        const primaryWin = screenGlowWindows.find((w) => w && !w.isDestroyed() && w.isPrimaryOverlay) || screenGlowWindows[0];
        if (primaryWin && !primaryWin.isDestroyed()) {
          if (payload && payload.active) {
            primaryWin.setIgnoreMouseEvents(true);
            primaryWin.showInactive();
            primaryWin.setAlwaysOnTop(true, 'screen-saver');
          }
          primaryWin.webContents.executeJavaScript(
            `window.updateChessOverlay && window.updateChessOverlay(${JSON.stringify(payload)});`
          ).catch(() => {});
        }
      } catch (err) {
        console.warn('[Electron] chess_overlay_update error:', err.message);
      }
    } else if (msg && msg.type === 'friday_capture_screen') {
      const reqId = msg.id;
      desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: 1920, height: 1080 }
      }).then((sources) => {
        const primary = sources.find((s) => s.id.startsWith('screen:')) || sources[0];
        if (primary && primary.thumbnail && !primary.thumbnail.isEmpty()) {
          const jpegBuf = primary.thumbnail.toJPEG(80);
          const size = primary.thumbnail.getSize();
          serverProcess.send({
            type: 'friday_capture_screen_reply',
            id: reqId,
            ok: true,
            base64: jpegBuf.toString('base64'),
            width: size.width || 1920,
            height: size.height || 1080
          });
        } else {
          serverProcess.send({
            type: 'friday_capture_screen_reply',
            id: reqId,
            ok: false,
            error: 'No screen source found or thumbnail empty'
          });
        }
      }).catch((err) => {
        console.error('[Electron] friday_capture_screen error:', err);
        serverProcess.send({
          type: 'friday_capture_screen_reply',
          id: reqId,
          ok: false,
          error: err.message
        });
      });
    }
  });

  const logDir = path.join(APP_ROOT, 'logs');
  if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });
  const logStream = fs.createWriteStream(path.join(logDir, 'backend_spawn.log'), { flags: 'a' });
  serverProcess.stdout?.pipe(logStream);
  serverProcess.stderr?.pipe(logStream);

  serverProcess.on('exit', (code, signal) => {
    if (!isQuitting) {
      dialog.showErrorBox(
        'FRIDAY backend stopped',
        `The FRIDAY backend process exited unexpectedly (code ${code}, signal ${signal}).`,
      );
      app.exit(1);
    }
  });
}

function stopBackend() {
  if (serverProcess) {
    const pid = serverProcess.pid;
    try { serverProcess.removeAllListeners(); } catch { }
    killPidTreeSync(pid);
    serverProcess = null;
  }
}

function stopBackupDaemon() {
  if (backupProcess) {
    const pid = backupProcess.pid;
    try { backupProcess.removeAllListeners(); } catch { }
    killPidTreeSync(pid);
    backupProcess = null;
  }
}

// ---------------------------------------------------------------------------
// Desktop Agent lifecycle (Port 8765)
// ---------------------------------------------------------------------------
let agentCrashCount = 0;
let agentCrashWindowStart = Date.now();
const AGENT_MAX_CRASHES = 3;
const AGENT_WINDOW_MS = 60_000;

function startDesktopAgent() {
  if (agentProcess) return agentProcess;

  // Clean up any stale port 8765 process first
  cleanupStalePorts([8765]);

  const serviceScript = path.join(APP_ROOT, 'services', 'desktop_agent_service.cjs');
  const agentBinExe = path.join(APP_ROOT, 'bin', 'FRIDAY-DesktopAgent.exe');
  const agentExe = app.isPackaged
    ? (fs.existsSync(path.join(process.resourcesPath, 'agent', 'friday-agent.exe'))
      ? path.join(process.resourcesPath, 'agent', 'friday-agent.exe')
      : (fs.existsSync(agentBinExe) ? agentBinExe : null))
    : (fs.existsSync(agentBinExe) ? agentBinExe : path.join(APP_ROOT, 'agent_dist', 'friday-agent', 'friday-agent.exe'));

  const env = {
    ...process.env,
    NODE_ENV: 'production',
    ELECTRON_RUN_AS_NODE: '1',
    FRIDAY_LAUNCHED_BY: 'electron',
    FRIDAY_PARENT_PID: String(process.pid),
    FRIDAY_DATA_DIR: app.getPath('userData'),
    FRIDAY_APP_ROOT: APP_ROOT,
    FRIDAY_AGENT_PORT: '8765',
    FRIDAY_AGENT_HOST: '127.0.0.1',
  };

  let child = null;
  if (fs.existsSync(serviceScript)) {
    child = spawn(process.execPath, [serviceScript], {
      cwd: APP_ROOT,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
  } else if (agentExe && fs.existsSync(agentExe)) {
    child = spawn(agentExe, [], {
      cwd: path.dirname(agentExe),
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
  } else {
    console.warn('[Desktop Agent] No agent runner found at', serviceScript);
    return null;
  }

  const logDir = path.join(APP_ROOT, 'logs');
  if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });
  const logStream = fs.createWriteStream(path.join(logDir, 'agent_spawn.log'), { flags: 'a' });
  child.stdout?.pipe(logStream);
  child.stderr?.pipe(logStream);

  child.on('exit', (code, signal) => {
    agentProcess = null;
    if (isQuitting) return;
    const now = Date.now();
    if (now - agentCrashWindowStart > AGENT_WINDOW_MS) {
      agentCrashWindowStart = now;
      agentCrashCount = 0;
    }
    agentCrashCount += 1;
    if (agentCrashCount > AGENT_MAX_CRASHES) {
      console.warn(
        `[Desktop Agent] Agent crashed ${agentCrashCount} times in ` +
        `${Math.round(AGENT_WINDOW_MS / 1000)}s; giving up auto-restart.`
      );
      return;
    }
    console.warn(`[Desktop Agent] Agent exited (code=${code}, signal=${signal}); restarting in 3s.`);
    setTimeout(() => {
      if (!isQuitting) startDesktopAgent();
    }, 3000);
  });

  agentProcess = child;
  console.log(`[Desktop Agent] Friday desktop agent started on http://127.0.0.1:8765 (PID ${child.pid})`);
  return child;
}

function stopDesktopAgent() {
  if (agentProcess) {
    const pid = agentProcess.pid;
    try { agentProcess.removeAllListeners(); } catch { }
    killPidTreeSync(pid);
    agentProcess = null;
  }
}

let backupDaemonCrashCount = 0;
let backupDaemonCrashWindowStart = Date.now();
const BACKUP_DAEMON_MAX_CRASHES = 3;
const BACKUP_DAEMON_WINDOW_MS = 60_000;

// ---------------------------------------------------------------------------
// Wake word lifecycle
// ---------------------------------------------------------------------------
let wakeWordFailCount = 0;

function updateTrayMenu() {
  if (!tray || tray.isDestroyed()) return;
  const isVisible = mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isMinimized();
  const contextMenu = Menu.buildFromTemplate([
    {
      label: isVisible ? 'FRIDAY (Online / On Screen)' : 'FRIDAY (Offline / Minimized to Tray)',
      enabled: false,
    },
    { type: 'separator' },
    {
      label: 'Open FRIDAY / Come Online',
      click: () => {
        showAndFocusMainWindow(true);
      },
    },
    {
      label: 'Go Offline (Minimize to Tray)',
      click: () => {
        hideMainWindowToTray();
      },
    },
    { type: 'separator' },
    {
      label: '🔄 Restart FRIDAY Desktop',
      click: () => {
        console.log('[Tray] 🔄 Restarting FRIDAY Desktop application...');
        isQuitting = true;
        cleanupAllProcessesSync();
        app.relaunch();
        app.exit(0);
      },
    },
    {
      label: 'Exit FRIDAY',
      click: () => {
        isQuitting = true;
        cleanupAllProcessesSync();
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(contextMenu);
}

function createTray() {
  if (tray && !tray.isDestroyed()) return;

  const iconPath = path.join(APP_ROOT, 'assets', 'tray-icon.png');
  let trayIcon;
  if (fs.existsSync(iconPath)) {
    trayIcon = nativeImage.createFromPath(iconPath);
  } else {
    trayIcon = nativeImage.createEmpty();
  }

  tray = new Tray(trayIcon);
  tray.setToolTip('FRIDAY — Desktop Voice AI');

  updateTrayMenu();

  tray.on('click', () => {
    showAndFocusMainWindow(true);
  });

  tray.on('double-click', () => {
    showAndFocusMainWindow(true);
  });
}


function showAndFocusMainWindow(bringOnline = true) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    if (isBackendReady) {
      createMainWindow();
    }
  } else {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    mainWindow.setAlwaysOnTop(true);
    mainWindow.setAlwaysOnTop(false);
  }
  updateTrayMenu();
  if (bringOnline && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('friday:come-online');
    mainWindow.webContents.send('friday:wake-word');
  }
}

function hideMainWindowToTray() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.hide();
    try {
      session.defaultSession.clearCache().catch(() => {});
      if (typeof global.gc === 'function') {
        global.gc();
      }
    } catch { }
  }
  updateTrayMenu();
}

function startWakeWordListener() {
  if (wakeWordProcess || process.platform !== 'win32' || wakeWordFailCount >= 3) return;

  const wakeScript = [
    'Add-Type -AssemblyName System.Speech',
    '$recognizer = $null',
    'try { $recognizer = New-Object -TypeName System.Speech.Recognition.SpeechRecognitionEngine -ArgumentList "en-US" } catch { try { $recognizer = New-Object -TypeName System.Speech.Recognition.SpeechRecognitionEngine } catch {} }',
    'if (-not $recognizer) { [Console]::Error.WriteLine("NO_RECOGNIZER"); exit 1 }',
    '$choices = New-Object System.Speech.Recognition.Choices',
    "[void]$choices.Add('hey friday')",
    "[void]$choices.Add('hey fridays')",
    "[void]$choices.Add('hey friday''s')",
    "[void]$choices.Add('friday come online buddy')",
    "[void]$choices.Add('friday come online')",
    "[void]$choices.Add('hey friday come online buddy')",
    "[void]$choices.Add('hey friday come online')",
    "[void]$choices.Add('come online buddy')",
    "[void]$choices.Add('come online friday')",
    "[void]$choices.Add('come online')",
    "[void]$choices.Add('wake up friday')",
    "[void]$choices.Add('friday wake up')",
    "[void]$choices.Add('awake friday')",
    "[void]$choices.Add('friday')",
    '$builder = New-Object System.Speech.Recognition.GrammarBuilder',
    '[void]$builder.Append($choices)',
    '$recognizer.LoadGrammar((New-Object System.Speech.Recognition.Grammar $builder))',
    '$recognizer.SetInputToDefaultAudioDevice()',
    '$script:lastMeter = [DateTime]::MinValue',
    '$recognizer.add_AudioLevelUpdated({ param($sender, $event) if ($event.AudioLevel -gt 4 -and (([DateTime]::UtcNow - $script:lastMeter).TotalSeconds -ge 2)) { $script:lastMeter = [DateTime]::UtcNow; [Console]::Out.WriteLine((\'AUDIO|\' + $event.AudioLevel)) } })',
    '$recognizer.add_SpeechRecognized({ param($sender, $event) $text = $event.Result.Text; $confidence = $event.Result.Confidence; [Console]::Out.WriteLine((\'HEARD|\' + $text + \'|\' + $confidence)); if ($confidence -ge 0.45) { [Console]::Out.WriteLine(\'WAKE\') } })',
    '$recognizer.RecognizeAsync([System.Speech.Recognition.RecognizeMode]::Multiple)',
    'while ($true) { Start-Sleep -Seconds 1 }',
  ].join('; ');

  try {
    wakeWordProcess = spawn('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy', 'Bypass',
      '-Command', wakeScript,
    ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });

    wakeWordProcess.stdout?.on('data', (chunk) => {
      const output = chunk.toString();
      if (output.includes('HEARD|')) {
        console.log('[Wake word]', output.trim());
      }
      if (output.includes('AUDIO|')) {
        console.log('[Wake word] Microphone activity:', output.trim());
      }
      if (output.includes('WAKE')) {
        console.log('[Wake word] Activated FRIDAY via voice recognition.');
        showAndFocusMainWindow(true);
      }
    });
    wakeWordProcess.stderr?.on('data', (chunk) => {
      const msg = chunk.toString();
      if (msg.includes('NO_RECOGNIZER')) {
        wakeWordFailCount = 99;
      }
      console.warn('[Wake word] Windows recognition error:', msg);
    });
    wakeWordProcess.on('exit', (code) => {
      wakeWordProcess = null;
      if (code !== 0) wakeWordFailCount++;
      if (!isQuitting && wakeWordFailCount < 3) setTimeout(startWakeWordListener, 2000);
    });
  } catch (error) {
    console.warn('[Wake word] Could not start Windows recognition:', error);
    wakeWordProcess = null;
  }
}

function stopWakeWordListener() {
  if (wakeWordProcess) {
    const pid = wakeWordProcess.pid;
    try { wakeWordProcess.removeAllListeners(); } catch { }
    killPidTreeSync(pid);
    wakeWordProcess = null;
  }
}

let hasCleanedUp = false;

function cleanupAllProcessesSync() {
  if (hasCleanedUp) return;
  hasCleanedUp = true;
  destroyScreenGlowWindows();
  if (tray && !tray.isDestroyed()) {
    try { tray.destroy(); } catch { }
    tray = null;
  }
  stopDesktopAgent();
  stopWakeWordListener();
  stopBackupDaemon();
  if (tunnelManager) {
    try { tunnelManager.stop(); } catch { }
    tunnelManager = null;
  }
  if (signalingManager) {
    try { signalingManager.stop(); } catch { }
    signalingManager = null;
  }
  stopBackend();
}

/** Poll the backend until it answers, or reject on timeout (adaptive fast interval). */
function waitForBackend(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let delay = 35;
  return new Promise((resolve, reject) => {
    const tryOnce = () => {
      const req = http.get(SERVER_ORIGIN, (res) => {
        res.resume();
        resolve();
      });
      req.on('error', () => {
        if (Date.now() > deadline) {
          reject(new Error('Backend did not become ready in time.'));
        } else {
          delay = Math.min(delay + 15, 180);
          setTimeout(tryOnce, delay);
        }
      });
      req.setTimeout(1000, () => req.destroy());
    };
    tryOnce();
  });
}

// ---------------------------------------------------------------------------
// Screen Glow Overlay Windows (Gemini Live Glowing Blue Perimeter)
// ---------------------------------------------------------------------------
/** @type {BrowserWindow[]} */
let screenGlowWindows = [];
let currentGlowState = 'hide';
let latestChessOverlayState = { active: false };
let glowFlashTimeout = null;

function createScreenGlowWindows() {
  destroyScreenGlowWindows();
  try {
    const displays = screen.getAllDisplays();
    const primaryDisplay = screen.getPrimaryDisplay();
    const glowHtmlPath = path.join(__dirname, 'screen_glow.html');

    for (const display of displays) {
      const isPrimary = (display.id === primaryDisplay.id);
      const { x, y, width, height } = display.bounds;
      const win = new BrowserWindow({
        title: 'FRIDAY — Screen Glow & Dynamic Island Overlay',
        x,
        y,
        width,
        height,
        frame: false,
        transparent: true,
        alwaysOnTop: true,
        focusable: false,
        skipTaskbar: true,
        hasShadow: false,
        resizable: false,
        movable: false,
        enableLargerThanScreen: true,
        backgroundColor: '#00000000',
        show: false,
        webPreferences: {
          preload: path.join(__dirname, 'overlay_preload.cjs'),
          contextIsolation: true,
          nodeIntegration: false,
          backgroundThrottling: false,
        },
      });

      win.isPrimaryOverlay = isPrimary;
      win.setIgnoreMouseEvents(true);
      win.setAlwaysOnTop(true, 'screen-saver');
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

      win.loadFile(glowHtmlPath, { query: { primary: isPrimary ? '1' : '0' } });

      win.webContents.on('console-message', (_e, level, message, line, sourceId) => {
        console.log(`[Overlay Console lvl=${level}] ${message} (${sourceId}:${line})`);
      });

      win.webContents.on('did-finish-load', () => {
        if (currentGlowState !== 'hide' && currentGlowState !== 'inactive') {
          win.showInactive();
          win.setAlwaysOnTop(true, 'screen-saver');
          win.webContents.executeJavaScript(`window.setGlowState && window.setGlowState(${JSON.stringify(currentGlowState)});`).catch(() => { });
        }
        if (isPrimary && latestChessOverlayState && latestChessOverlayState.active) {
          win.setIgnoreMouseEvents(true);
          win.showInactive();
          win.setAlwaysOnTop(true, 'screen-saver');
          win.webContents.executeJavaScript(`window.updateChessOverlay && window.updateChessOverlay(${JSON.stringify(latestChessOverlayState)});`).catch(() => { });
        }
      });

      win.on('closed', () => {
        screenGlowWindows = screenGlowWindows.filter((w) => w !== win);
      });

      screenGlowWindows.push(win);
    }
  } catch (err) {
    console.error('[Electron] Error creating screen glow windows:', err);
  }
}

function destroyScreenGlowWindows() {
  for (const win of screenGlowWindows) {
    try {
      if (!win.isDestroyed()) {
        try { win.setIgnoreMouseEvents(false); } catch { }
        try { win.hide(); } catch { }
        try { win.destroy(); } catch { }
      }
    } catch { }
  }
  screenGlowWindows = [];
}

let lastIslandShowTime = 0;
let lastIslandCallId = null;

function showDynamicIslandOnDesktop(notifData) {
  const now = Date.now();
  const callId = notifData?.callId || null;
  if (callId && callId === lastIslandCallId && now - lastIslandShowTime < 6000) {
    return;
  }
  lastIslandShowTime = now;
  if (callId) lastIslandCallId = callId;

  const notifMsg = (notifData?.message || notifData?.text || '').toLowerCase();
  // Do NOT show text message popups for call commands — only dedicated call popups (type === 'call') should show
  if (notifData?.type !== 'call' && (notifMsg.includes('!call') || notifMsg.includes('!ring') || notifMsg.includes('call sam') || notifMsg.includes('call baby') || notifMsg.includes('call him'))) {
    return;
  }

  if (screenGlowWindows.length === 0) {
    createScreenGlowWindows();
  }

  const primaryWin = screenGlowWindows.find(w => w && !w.isDestroyed() && w.isPrimaryOverlay) || screenGlowWindows[0];

  for (const win of screenGlowWindows) {
    try {
      if (!win.isDestroyed()) {
        if (win !== primaryWin && screenGlowWindows.length > 1) {
          win.hide();
          continue;
        }

        try {
          const display = screen.getPrimaryDisplay();
          const islandWidth = 520;
          const islandHeight = 110;
          const islandX = display.bounds.x + Math.round((display.bounds.width - islandWidth) / 2);
          const islandY = display.bounds.y;
          win.setBounds({ x: islandX, y: islandY, width: islandWidth, height: islandHeight });
        } catch (err) {
          console.warn('[Overlay] Bounds adjust note:', err.message);
        }

        win.setIgnoreMouseEvents(false);
        win.show();
        win.setAlwaysOnTop(true, 'screen-saver');
        win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
        const notifJson = JSON.stringify(notifData || {});
        if (win.webContents.isLoading()) {
          win.webContents.once('did-finish-load', () => {
            try {
              if (!win.isDestroyed()) {
                win.setIgnoreMouseEvents(false);
                win.show();
                win.setAlwaysOnTop(true, 'screen-saver');
                win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
                win.webContents.executeJavaScript(`window.showDynamicIsland && window.showDynamicIsland(${notifJson});`).catch(() => { });
              }
            } catch { }
          });
        } else {
          win.webContents.executeJavaScript(`window.showDynamicIsland && window.showDynamicIsland(${notifJson});`).catch(() => { });
        }
      }
    } catch (e) {
      console.error('[Electron] Error triggering Dynamic Island on desktop overlay:', e);
    }
  }
}

function dismissDynamicIslandOnDesktop(force = false) {
  for (const win of screenGlowWindows) {
    try {
      if (!win.isDestroyed()) {
        win.webContents.executeJavaScript(`
          try {
            if (typeof window.dismissDynamicIsland === 'function') window.dismissDynamicIsland(${force ? 'true' : 'false'});
            document.querySelectorAll('audio').forEach(a => {
              try {
                a.pause();
                a.currentTime = 0;
              } catch (err) {}
            });
          } catch (e) {}
        `).catch(() => { });
        setTimeout(() => {
          try {
            if ((currentGlowState === 'hide' || currentGlowState === 'inactive') && !win.isDestroyed()) {
              win.setIgnoreMouseEvents(true);
              win.hide();
            }
          } catch { }
        }, 500);
      }
    } catch (e) {
      console.error('[Electron] Error dismissing Dynamic Island:', e);
    }
  }
}

function setScreenGlowState(mode, options = {}) {
  currentGlowState = mode;
  if (glowFlashTimeout) {
    clearTimeout(glowFlashTimeout);
    glowFlashTimeout = null;
  }

  if (screenGlowWindows.length === 0 && mode !== 'hide' && mode !== 'inactive' && mode) {
    createScreenGlowWindows();
  }

  for (const win of screenGlowWindows) {
    try {
      if (!win.isDestroyed()) {
        if (mode === 'hide' || mode === 'inactive' || !mode) {
          win.webContents.executeJavaScript(`window.setGlowState && window.setGlowState('hide');`).catch(() => { });
          setTimeout(() => {
            try {
              if ((currentGlowState === 'hide' || currentGlowState === 'inactive') && !win.isDestroyed()) {
                win.setIgnoreMouseEvents(true);
                win.hide();
              }
            } catch { }
          }, 450);
        } else {
          try {
            const display = screen.getDisplayMatching(win.getBounds());
            win.setBounds(display.bounds);
          } catch { }
          win.setIgnoreMouseEvents(true);
          win.showInactive();
          win.setAlwaysOnTop(true, 'screen-saver');
          const optsJson = JSON.stringify(options);
          win.webContents.executeJavaScript(`window.setGlowState && window.setGlowState(${JSON.stringify(mode)}, ${optsJson});`).catch(() => { });
        }
      }
    } catch (e) {
      console.error('[Electron] Error updating screen glow window:', e);
    }
  }

  if (mode === 'flash') {
    const duration = options.duration || 2600;
    glowFlashTimeout = setTimeout(() => {
      setScreenGlowState('hide');
    }, duration);
  }
}

// ---------------------------------------------------------------------------
// Windows
// ---------------------------------------------------------------------------

function createMainWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    const currentUrl = mainWindow.webContents.getURL();
    if (!currentUrl || currentUrl === 'about:blank' || !currentUrl.startsWith(SERVER_ORIGIN)) {
      mainWindow.loadURL(SERVER_ORIGIN);
    }
    return;
  }
  const iconPath = path.join(APP_ROOT, 'assets', 'icon.ico');
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 940,
    minHeight: 600,
    frame: true,
    resizable: true,
    minimizable: true,
    maximizable: true,
    closable: true,
    show: true,
    backgroundColor: '#0a0a0f',
    autoHideMenuBar: true,
    title: 'FRIDAY — Interactive Voice AI',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: true,
    },
  });

  Menu.setApplicationMenu(null);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http') && !url.startsWith(SERVER_ORIGIN)) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });

  const rendererLogPath = path.join(APP_ROOT, 'logs', 'renderer.log');
  // Rotate or truncate renderer.log on startup if larger than 2MB
  try {
    if (fs.existsSync(rendererLogPath) && fs.statSync(rendererLogPath).size > 2 * 1024 * 1024) {
      fs.writeFileSync(rendererLogPath, `[${new Date().toISOString()}] [Log rotated after exceeding 2MB]\n`);
    }
  } catch { }

  const IGNORED_RENDERER_LOG_SUBSTRINGS = [
    'Speech listener active',
    'Speech recognition launch warning',
    'The ScriptProcessorNode is deprecated',
    '[Friday WS Status]:'
  ];

  let logBuffer = [];
  let logFlushTimer = null;
  const flushRendererLogs = () => {
    if (logBuffer.length === 0) return;
    const batch = logBuffer.join('\n') + '\n';
    logBuffer = [];
    fs.appendFile(rendererLogPath, batch, () => { });
  };

  const logRenderer = (msg) => {
    if (typeof msg === 'string' && IGNORED_RENDERER_LOG_SUBSTRINGS.some(s => msg.includes(s))) {
      return;
    }
    logBuffer.push(`[${new Date().toISOString()}] ${msg}`);
    if (logBuffer.length >= 20) {
      flushRendererLogs();
    } else if (!logFlushTimer) {
      logFlushTimer = setTimeout(() => {
        logFlushTimer = null;
        flushRendererLogs();
      }, 1500);
    }
  };

  mainWindow.webContents.on('console-message', (event, level, message, line, sourceId) => {
    logRenderer(`[Console L${level}] ${message} (${sourceId}:${line})`);
  });

  mainWindow.webContents.on('render-process-gone', (event, details) => {
    logRenderer(`[Renderer Process Gone] ${JSON.stringify(details)}`);
    if (!isQuitting && details.reason !== 'clean-exit') {
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          console.log('[Electron] Reloading main window after renderer termination...');
          mainWindow.loadURL(SERVER_ORIGIN);
        }
      }, 1000);
    }
  });

  mainWindow.webContents.on('did-fail-load', (event, errorCode, errorDescription, validatedURL) => {
    logRenderer(`[Failed Load ${errorCode}] ${errorDescription} at ${validatedURL}`);
    if (errorCode === -3) return;
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.loadURL(SERVER_ORIGIN);
      }
    }, 1200);
  });

  mainWindow.once('ready-to-show', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      mainWindow.focus();
      // STAGE 1: Instantly activate the talking system upon window show
      try {
        mainWindow.webContents.send('friday:come-online');
        mainWindow.webContents.send('friday:wake-word');
      } catch { }
    }
    updateTrayMenu();
  });

  mainWindow.webContents.on('did-finish-load', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      // Ensure talking system is awake and connected immediately
      try {
        mainWindow.webContents.send('friday:come-online');
        mainWindow.webContents.send('friday:wake-word');
      } catch { }
    }
  });

  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      hideMainWindowToTray();
    }
  });

  mainWindow.on('show', () => updateTrayMenu());
  mainWindow.on('hide', () => updateTrayMenu());
  mainWindow.on('minimize', () => updateTrayMenu());
  mainWindow.on('restore', () => updateTrayMenu());

  mainWindow.on('closed', () => {
    mainWindow = null;
    updateTrayMenu();
  });

  mainWindow.loadURL(SERVER_ORIGIN);
}

function setupMediaCapturer() {
  try {
    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
      callback(true);
    });
    session.defaultSession.setPermissionCheckHandler((webContents, permission) => {
      return true;
    });
    session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
      desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: 0, height: 0 },
        fetchWindowIcons: false
      }).then((sources) => {
        if (sources.length > 0) {
          callback({ video: sources[0] });
        } else {
          callback({});
        }
      }).catch((err) => {
        console.error('[Electron] desktopCapturer error in setDisplayMediaRequestHandler:', err);
        callback({});
      });
    });
  } catch (e) {
    console.warn('[Electron] Could not setup display media handler:', e);
  }
}

let backendWsClient = null;
let lastWsNotifTimestamp = 0;

function connectBackendNotificationWebSocket() {
  try {
    const WebSocket = require('ws');
    if (backendWsClient && (backendWsClient.readyState === WebSocket.OPEN || backendWsClient.readyState === WebSocket.CONNECTING)) {
      return;
    }
    const ws = new WebSocket(`ws://127.0.0.1:${SERVER_PORT}`);
    backendWsClient = ws;

    ws.on('open', () => {
      console.log(`[Electron] ⚡ Connected to backend WebSocket notification channel (ws://127.0.0.1:${SERVER_PORT})`);
    });

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg && msg.type === 'discord_notify' && msg.data) {
          const now = Date.now();
          if (now - lastWsNotifTimestamp > 1500) {
            lastWsNotifTimestamp = now;
            console.log('[Electron] 🔔 Received discord_notify via WebSocket fallback, displaying Dynamic Island.');
            showDynamicIslandOnDesktop(msg.data);
          }
        }
      } catch { }
    });

    ws.on('close', () => {
      backendWsClient = null;
      if (!isQuitting) setTimeout(connectBackendNotificationWebSocket, 3000);
    });

    ws.on('error', () => {
      try { ws.close(); } catch { }
    });
  } catch (err) {
    console.warn('[Electron] WebSocket fallback client warning:', err.message);
  }
}

async function bootstrap() {
  app.setAppUserModelId('com.friday.desktop');
  setupMediaCapturer();
  createTray();

  try {
    await cleanupStalePorts([SERVER_PORT, 3030, 8765]);

    // =========================================================================
    // STAGE 1 (VERY FIRST): Activate Talking System & Voice Bridge
    // =========================================================================
    console.log('[Bootstrap] 🎙️ Stage 1: Activating Talking System (Voice Backend Priority)...');
    startBackend();
    await waitForBackend(SERVER_READY_TIMEOUT_MS);
    isBackendReady = true;
    connectBackendNotificationWebSocket();
    createMainWindow();

    // =========================================================================
    // STAGE 2 (SECOND): Activate All Application Opening Features
    // =========================================================================
    console.log('[Bootstrap] 🚀 Stage 2: Activating Application Opening & Desktop Automation Agent...');
    startDesktopAgent();

    // =========================================================================
    // STAGE 3 (THIRD): Activate Background Daemons & Overlay Services (Deferred)
    // =========================================================================
    console.log('[Bootstrap] ⚙️ Stage 3: Scheduling Deferred Background Daemons & Wake Word...');
    const dataDir = app.getPath('userData');
    setTimeout(() => {
      try { startWakeWordListener(); } catch (e) { console.warn('[Bootstrap] Wake word listener error:', e); }
      try { startBackupDaemon(dataDir); } catch (e) { console.warn('[Bootstrap] Backup daemon error:', e); }
      try { createScreenGlowWindows(); } catch (e) { console.warn('[Bootstrap] Screen glow error:', e); }
    }, 1500);

    try {
      screen.on('display-metrics-changed', () => {
        if (currentGlowState !== 'hide' && currentGlowState !== 'inactive') {
          createScreenGlowWindows();
        }
      });
      screen.on('display-added', () => {
        if (currentGlowState !== 'hide' && currentGlowState !== 'inactive') {
          createScreenGlowWindows();
        }
      });
      screen.on('display-removed', () => {
        if (currentGlowState !== 'hide' && currentGlowState !== 'inactive') {
          createScreenGlowWindows();
        }
      });
    } catch (e) { }
  } catch (err) {
    dialog.showErrorBox(
      'FRIDAY failed to start',
      `${err instanceof Error ? err.message : String(err)}`,
    );
    cleanupAllProcessesSync();
    app.exit(1);
  }
}

// ---------------------------------------------------------------------------
// IPC Handlers
// ---------------------------------------------------------------------------
ipcMain.on('friday:hide-to-tray', () => {
  hideMainWindowToTray();
});

ipcMain.on('friday:show-window', (_event, bringOnline = true) => {
  showAndFocusMainWindow(bringOnline);
});

ipcMain.on('friday:go-offline', () => {
  hideMainWindowToTray();
});

ipcMain.on('friday:come-online', () => {
  showAndFocusMainWindow(true);
});

ipcMain.on('friday:screen-glow-show', (_event, mode = 'active', options = {}) => {
  setScreenGlowState(mode, options);
});

ipcMain.on('friday:screen-glow-hide', () => {
  setScreenGlowState('hide');
});

ipcMain.on('friday:screen-glow-flash', (_event, durationMs = 2600, options = {}) => {
  setScreenGlowState('flash', { ...options, duration: durationMs });
});

ipcMain.on('friday:screen-glow-pause', () => {
  setScreenGlowState('paused');
});

ipcMain.on('friday:show-dynamic-island', (_event, notifData) => {
  showDynamicIslandOnDesktop(notifData);
});

ipcMain.on('friday:overlay-mouse', (event, ignore) => {
  const senderWin = BrowserWindow.fromWebContents(event.sender);
  if (senderWin && !senderWin.isDestroyed()) {
    try {
      if (ignore) {
        senderWin.setIgnoreMouseEvents(true);
      } else {
        senderWin.setIgnoreMouseEvents(false);
      }
    } catch { }
  }
});

function isDiscordRunning() {
  return new Promise((resolve) => {
    if (process.platform === 'win32') {
      execFile('tasklist', ['/FI', 'IMAGENAME eq Discord.exe', '/NH'], { windowsHide: true, timeout: 2000 }, (err, stdout) => {
        if (!err && stdout && /discord\.exe/i.test(stdout)) {
          return resolve(true);
        }
        execFile('tasklist', ['/FI', 'IMAGENAME eq DiscordCanary.exe', '/NH'], { windowsHide: true, timeout: 1500 }, (err2, stdout2) => {
          if (!err2 && stdout2 && /discordcanary\.exe/i.test(stdout2)) {
            return resolve(true);
          }
          execFile('tasklist', ['/FI', 'IMAGENAME eq DiscordPTB.exe', '/NH'], { windowsHide: true, timeout: 1500 }, (err3, stdout3) => {
            if (!err3 && stdout3 && /discordptb\.exe/i.test(stdout3)) {
              return resolve(true);
            }
            execFile('tasklist', ['/FI', 'IMAGENAME eq DiscordDevelopment.exe', '/NH'], { windowsHide: true, timeout: 1500 }, (err4, stdout4) => {
              if (!err4 && stdout4 && /discorddevelopment\.exe/i.test(stdout4)) {
                return resolve(true);
              }
              resolve(false);
            });
          });
        });
      });
    } else if (process.platform === 'darwin') {
      execFile('pgrep', ['-i', 'Discord'], { timeout: 2000 }, (err, stdout) => {
        resolve(!err && Boolean(stdout && stdout.trim()));
      });
    } else {
      execFile('pgrep', ['-i', 'discord'], { timeout: 2000 }, (err, stdout) => {
        resolve(!err && Boolean(stdout && stdout.trim()));
      });
    }
  });
}

async function openRealDiscordApp() {
  try {
    const running = await isDiscordRunning();
    if (running) {
      console.log('[Discord] 💬 Discord is already open and running. Skipping protocol launch to avoid resetting to home page.');
      if (process.platform === 'win32') {
        exec('powershell -NoProfile -NonInteractive -Command "(New-Object -ComObject WScript.Shell).AppActivate(\'Discord\')"', { windowsHide: true, timeout: 1500 }, () => { });
      }
      return;
    }

    console.log('[Discord] 🚀 Discord is not running. Launching Discord desktop application...');
    const { shell } = require('electron');
    shell.openExternal('discord://').catch(() => {
      exec('start discord:', (err) => {
        if (err) {
          shell.openExternal('https://discord.com/channels/@me').catch(() => { });
        }
      });
    });
  } catch (err) {
    try {
      exec('start discord:');
    } catch { }
  }
}

ipcMain.on('friday:open-discord-app', () => {
  openRealDiscordApp();
});

let lastCallActionTimestamp = 0;

ipcMain.on('friday:call-action', async (_event, actionData) => {
  const action = actionData?.action; // 'receive' | 'decline' | 'end' | 'reject' | 'no_answer' | 'timeout'

  const now = Date.now();
  if (now - lastCallActionTimestamp < 1500) {
    console.log('[Electron Call Action] ⏳ Ignored duplicate call action within 1.5s window.');
    return;
  }
  lastCallActionTimestamp = now;

  // Discord Call handling (matches type: 'call', type: 'discord_call', or when callId/channelId present)
  if (actionData?.type === 'call' || actionData?.type === 'discord_call' || actionData?.callId || actionData?.channelId) {
    if (action === 'receive' || action === 'accepted') {
      openRealDiscordApp();
    }
    const caller = actionData?.caller || actionData?.from || actionData?.author || 'Caller';
    const channelId = actionData?.channelId || null;
    const channelName = actionData?.channel || 'friday-chat';
    const targetChannel = channelId || channelName;
    const callId = actionData?.callId || null;

    let normalizedStatus = 'no_answer';
    let text = '';
    if (action === 'receive' || action === 'accepted') {
      normalizedStatus = 'accepted';
      text = `🟢 **Call Received!**\nThe user received the call! 📞✨`;
    } else if (action === 'decline' || action === 'reject' || action === 'busy' || action === 'cut') {
      normalizedStatus = 'declined';
      text = `🔴 **Call Declined**\nThe user declined the call.`;
    } else if (action === 'no_answer' || action === 'timeout') {
      normalizedStatus = 'no_answer';
      text = `⏳ **No Answer**\nNo answer from the user. 🔔`;
    }

    console.log(`[Electron Call Action] 📞 Reporting call status "${normalizedStatus}" for ${caller} (${targetChannel}, callId: ${callId || 'none'})`);

    // 1. Post to Cloud Bot /desktop/call-status endpoint (primary mechanism)
    let reportedToCloud = false;
    try {
      const secretsCandidates = [
        path.join(APP_ROOT, 'secrets.json'),
        path.join(process.cwd(), 'secrets.json'),
        path.join(__dirname, '..', 'secrets.json')
      ];
      let cloudBotUrl = 'https://friday-discord-bot-tn2k.onrender.com';
      let secret = '820e083c27f5';
      for (const p of secretsCandidates) {
        if (fs.existsSync(p)) {
          const sec = JSON.parse(fs.readFileSync(p, 'utf8'));
          if (sec.discordRenderUrl || sec.discordRailwayUrl) cloudBotUrl = sec.discordRenderUrl || sec.discordRailwayUrl;
          if (sec.dashboardPassword) secret = sec.dashboardPassword;
        }
      }

      const res = await fetch(`${cloudBotUrl}/desktop/call-status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-friday-secret': secret },
        body: JSON.stringify({ callId, status: normalizedStatus, channelId: channelId || targetChannel })
      }).catch((e) => {
        console.warn('[Call Status Dispatch Error]:', e.message);
        return null;
      });

      if (res && res.ok) {
        reportedToCloud = true;
      }
    } catch (e) {
      console.warn('[Call Status Dispatch Exception]:', e.message);
    }

    // 2. Direct message fallback only if /desktop/call-status was not processed
    if (!reportedToCloud && text) {
      if (serverProcess && typeof serverProcess.send === 'function') {
        try {
          serverProcess.send({
            type: 'discord_send',
            channel: targetChannel,
            channelId: channelId,
            channelName: channelName,
            message: text
          });
        } catch (e) { }
      }
    }
  }
});

ipcMain.on('friday:show-notification', (_event, title, body, options = {}) => {
  const { Notification } = require('electron');
  if (Notification && Notification.isSupported()) {
    try {
      const notif = new Notification({
        title: title || 'FRIDAY Remote Notification',
        body: body || '',
        silent: false,
        ...options
      });
      notif.show();
    } catch { }
  }
});

ipcMain.on('friday:restart-app', () => {
  console.log('[Electron] 🔄 Restarting FRIDAY Desktop application via renderer IPC...');
  isQuitting = true;
  cleanupAllProcessesSync();
  app.relaunch();
  app.exit(0);
});

// ---------------------------------------------------------------------------
// System Power & Laptop Lid Open / Wake Handlers (powerMonitor)
// ---------------------------------------------------------------------------
function handleSystemResumeOrWake(triggerReason = 'resume') {
  console.log(`[PowerMonitor] ⚡ System resume/wake event detected (reason: ${triggerReason}). Re-warming FRIDAY...`);

  // 1. Immediately wake/restore main window if open or bring to front
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.webContents.send('friday:system-resume', { reason: triggerReason, timestamp: Date.now() });
      mainWindow.webContents.send('friday:come-online');
      mainWindow.webContents.send('friday:wake-word');
    } catch (err) {
      console.warn('[PowerMonitor] Failed to dispatch resume IPC to renderer:', err);
    }
  }

  // 2. Refresh Screen Glow windows if needed
  if (screenGlowWindows.length === 0 && currentGlowState !== 'hide' && currentGlowState !== 'inactive') {
    try { createScreenGlowWindows(); } catch { }
  }

  // 3. Re-verify wake word background listener on Windows
  if (process.platform === 'win32' && !wakeWordProcess && wakeWordFailCount < 3) {
    try { startWakeWordListener(); } catch { }
  }
}

if (powerMonitor) {
  powerMonitor.on('resume', () => {
    handleSystemResumeOrWake('resume');
  });

  powerMonitor.on('unlock-screen', () => {
    handleSystemResumeOrWake('unlock-screen');
  });

  powerMonitor.on('suspend', () => {
    console.log('[PowerMonitor] 🌙 System entering sleep / suspend.');
    if (mainWindow && !mainWindow.isDestroyed()) {
      try {
        mainWindow.webContents.send('friday:system-suspend');
      } catch { }
    }
  });
}

// ---------------------------------------------------------------------------
// App lifecycle
// ---------------------------------------------------------------------------
app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0 && isBackendReady) createMainWindow();
});

app.on('window-all-closed', () => {
  if (isQuitting) {
    cleanupAllProcessesSync();
    if (process.platform !== 'darwin') {
      app.exit(0);
    }
  }
});

app.on('before-quit', () => {
  isQuitting = true;
  cleanupAllProcessesSync();
});

app.on('will-quit', () => {
  cleanupAllProcessesSync();
});

process.on('exit', () => {
  cleanupAllProcessesSync();
});
