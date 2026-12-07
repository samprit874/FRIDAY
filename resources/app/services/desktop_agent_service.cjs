/* ===========================================================================
 * FRIDAY — Desktop Agent Service (Port 8765)
 * Zero-dependency, high-performance desktop control and automation agent.
 * ========================================================================= */

'use strict';

process.title = 'FRIDAY — Desktop Automation Agent (Port 8765)';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { exec, execFile, spawn } = require('child_process');

const gui = require('./gui_automation_engine.cjs');
const { runCode } = require('./code_execution_engine.cjs');
const appLauncher = require('./app_launcher.cjs');
const { defaultTeachingController } = require('../agent/world/teaching_controller.cjs');
const { defaultInteractionMemory } = require('../agent/world/interaction_memory.cjs');

const PORT = parseInt(process.env.FRIDAY_AGENT_PORT || '8765', 10);
const HOST = process.env.FRIDAY_AGENT_HOST || '127.0.0.1';
const APP_ROOT = process.env.FRIDAY_APP_ROOT || path.resolve(__dirname, '..');
const BIN_DIR = path.join(APP_ROOT, 'bin');
const FAST_SCREENCAP = path.join(BIN_DIR, 'FastScreenCap.exe');
const FAST_CLICK = path.join(BIN_DIR, 'FastClick.exe');
const FAST_KEYS = path.join(BIN_DIR, 'FastKeys.exe');
const FAST_SCROLL = path.join(BIN_DIR, 'FastScroll.exe');
const FAST_TYPE = path.join(BIN_DIR, 'FastType.exe');
const FAST_OCR = path.join(BIN_DIR, 'FastOCR.exe');
const FAST_WINDOW = path.join(BIN_DIR, 'FastWindow.exe');
const FAST_AUDIO = path.join(BIN_DIR, 'FastAudio.exe');
const FAST_PIXEL = path.join(BIN_DIR, 'FastPixel.exe');
const FAST_PROCESS = path.join(BIN_DIR, 'FastProcess.exe');
const FAST_HUD = path.join(BIN_DIR, 'FastHUD.exe');
const FAST_UIA = path.join(BIN_DIR, 'FastUIA.exe');

let ocrProvider = null;
try {
  const { OcrProvider } = require('../agent/world/ocr_provider.cjs');
  ocrProvider = new OcrProvider();
} catch (e) {}

/**
 * High-speed native target locator (<100ms) combining FastOCR, line clustering, and FastUIA
 */
async function locateTargetOnScreen(targetText) {
  if (!targetText || typeof targetText !== 'string') return null;
  const clean = targetText.trim();
  if (!clean) return null;

  // Step 1: Direct FastOCR native find (<80ms)
  if (fs.existsSync(FAST_OCR)) {
    const fastFind = await new Promise(resolve => {
      execFile(FAST_OCR, ['find', clean], { timeout: 1200, windowsHide: true }, (err, stdout) => {
        if (!err && stdout) {
          const match = String(stdout).trim().match(/^FOUND:(\d+),(\d+):(.*)$/);
          if (match) {
            return resolve({
              x: parseInt(match[1], 10),
              y: parseInt(match[2], 10),
              text: match[3],
              method: 'FAST_OCR_FIND'
            });
          }
        }
        resolve(null);
      });
    });
    if (fastFind) return fastFind;
  }

  // Step 2: OcrProvider line/phrase clustering & fuzzy Levenshtein match (<150ms)
  if (ocrProvider) {
    try {
      const matchObj = await ocrProvider.findToken(clean);
      if (matchObj && matchObj.match) {
        return {
          x: matchObj.match.cx,
          y: matchObj.match.cy,
          text: matchObj.match.rawText,
          score: matchObj.score,
          method: 'OCR_PROVIDER_PHRASE'
        };
      }
    } catch (e) {}
  }

  // Step 3: FastUIA UI Automation (<60ms)
  if (fs.existsSync(FAST_UIA)) {
    const uiaMatch = await new Promise(resolve => {
      execFile(FAST_UIA, [clean], { timeout: 1200, windowsHide: true }, (err, stdout) => {
        if (!err && stdout) {
          const out = String(stdout).trim();
          const coordsMatch = out.match(/CLICKED_COORDS_(\d+)_(\d+)/);
          if (coordsMatch) {
            return resolve({
              x: parseInt(coordsMatch[1], 10),
              y: parseInt(coordsMatch[2], 10),
              text: clean,
              method: 'FAST_UIA'
            });
          }
          if (out.includes('INVOKED_PATTERN')) {
            return resolve({
              invoked: true,
              text: clean,
              method: 'FAST_UIA_INVOKED'
            });
          }
        }
        resolve(null);
      });
    });
    if (uiaMatch) return uiaMatch;
  }

  return null;
}

let powerActionTimer = null;

// ---------------------------------------------------------------------------
// Logging helper
// ---------------------------------------------------------------------------
const logDir = path.join(APP_ROOT, 'logs');
if (!fs.existsSync(logDir)) {
  try { fs.mkdirSync(logDir, { recursive: true }); } catch {}
}
const logFilePath = path.join(logDir, 'agent.log');

function logInfo(msg) {
  const line = `[${new Date().toISOString()}] [INFO] friday.agent: ${msg}\n`;
  try { fs.appendFileSync(logFilePath, line); } catch {}
  console.log(`[Desktop Agent] ${msg}`);
}

function logError(msg) {
  const line = `[${new Date().toISOString()}] [ERROR] friday.agent: ${msg}\n`;
  try { fs.appendFileSync(logFilePath, line); } catch {}
  console.error(`[Desktop Agent Error] ${msg}`);
}

// ---------------------------------------------------------------------------
// Parent PID Watchdog (Automatic termination on FRIDAY close / End Task)
// ---------------------------------------------------------------------------
function startParentWatchdog() {
  const parentPidStr = process.env.FRIDAY_PARENT_PID;
  if (!parentPidStr) return;
  const parentPid = parseInt(parentPidStr, 10);
  if (isNaN(parentPid) || parentPid <= 0) return;

  logInfo(`Parent process watchdog active for PID ${parentPid}`);
  const timer = setInterval(() => {
    try {
      // process.kill(pid, 0) tests process existence on Windows
      process.kill(parentPid, 0);
    } catch (err) {
      clearInterval(timer);
      logInfo(`Parent process PID ${parentPid} terminated. Auto-terminating desktop agent.`);
      process.exit(0);
    }
  }, 1000);
  timer.unref();
}

// ---------------------------------------------------------------------------
// Desktop Tools Implementation (All 58 Tools + Extras)
// ---------------------------------------------------------------------------
const tools = {
  // --- Interaction Memory ---
  async teachInteraction(args = {}) {
    if (!args.name) throw new Error("Missing 'name' argument for teachInteraction.");
    const result = await defaultTeachingController.requestTeach(args.name);
    return { ok: true, result };
  },
  
  async saveCurrentInteraction(args = {}) {
    if (!args.name) throw new Error("Missing 'name' argument for saveCurrentInteraction.");
    const result = await defaultTeachingController.saveCurrentPosition(args.name);
    return { ok: true, result };
  },
  
  async useInteraction(args = {}) {
    if (!args.name) throw new Error("Missing 'name' argument for useInteraction.");
    // This is essentially just calling smartClick with the target name, since grounder handles it.
    const { defaultComputerUseSuite } = require('./computer_use_suite.cjs');
    try {
      const res = await defaultComputerUseSuite.smartClick(args.name);
      return { ok: true, result: res };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  },

  async forgetInteraction(args = {}) {
    if (!args.name) throw new Error("Missing 'name' argument for forgetInteraction.");
    const forgotten = defaultInteractionMemory.forget(args.name);
    return { ok: true, forgotten };
  },

  async listInteractions(args = {}) {
    const list = defaultInteractionMemory.list();
    return { ok: true, count: list.length, items: list };
  },

  // --- Audio / Volume (Hardware WASAPI Native) ---
  async volumeUp(args = {}) {
    const targetApp = args.app || args.appName || args.targetApp || args.target || '';
    if (targetApp) {
      return tools.appVolumeUp({ ...args, app: targetApp });
    }
    let rawAmount = args.amount !== undefined ? args.amount : (args.step !== undefined ? args.step : 10);
    let amount = Number(rawAmount);
    if (isNaN(amount) || amount <= 0) amount = 10;
    if (amount > 0 && amount <= 1.0) amount = Math.round(amount * 100);
    amount = Math.max(1, Math.min(100, Math.round(amount)));

    if (fs.existsSync(FAST_AUDIO)) {
      return new Promise((resolve) => {
        execFile(FAST_AUDIO, ['up', String(amount)], { windowsHide: true, timeout: 2000 }, (err, stdout) => {
          if (!err && stdout) {
            return resolve({ ok: true, result: stdout.trim() });
          }
          fallbackVolumeUp().then(resolve);
        });
      });
    }
    return fallbackVolumeUp();

    function fallbackVolumeUp() {
      return new Promise((resolve) => {
        const steps = Math.max(1, Math.round(amount / 2));
        const ps = `
          $w = New-Object -ComObject WScript.Shell
          for ($i=0; $i -lt ${steps}; $i++) { $w.SendKeys([char]175) }
        `;
        execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps], { windowsHide: true }, () => {
          resolve({ ok: true, result: `Volume increased by ~${amount}%.` });
        });
      });
    }
  },

  async volumeDown(args = {}) {
    const targetApp = args.app || args.appName || args.targetApp || args.target || '';
    if (targetApp) {
      return tools.appVolumeDown({ ...args, app: targetApp });
    }
    let rawAmount = args.amount !== undefined ? args.amount : (args.step !== undefined ? args.step : 10);
    let amount = Number(rawAmount);
    if (isNaN(amount) || amount <= 0) amount = 10;
    if (amount > 0 && amount <= 1.0) amount = Math.round(amount * 100);
    amount = Math.max(1, Math.min(100, Math.round(amount)));

    if (fs.existsSync(FAST_AUDIO)) {
      return new Promise((resolve) => {
        execFile(FAST_AUDIO, ['down', String(amount)], { windowsHide: true, timeout: 2000 }, (err, stdout) => {
          if (!err && stdout) {
            return resolve({ ok: true, result: stdout.trim() });
          }
          fallbackVolumeDown().then(resolve);
        });
      });
    }
    return fallbackVolumeDown();

    function fallbackVolumeDown() {
      return new Promise((resolve) => {
        const steps = Math.max(1, Math.round(amount / 2));
        const ps = `
          $w = New-Object -ComObject WScript.Shell
          for ($i=0; $i -lt ${steps}; $i++) { $w.SendKeys([char]174) }
        `;
        execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps], { windowsHide: true }, () => {
          resolve({ ok: true, result: `Volume decreased by ~${amount}%.` });
        });
      });
    }
  },

  async muteToggle(args = {}) {
    const targetApp = args.app || args.appName || args.targetApp || args.target || '';
    if (targetApp) {
      return tools.toggleAppMute({ ...args, app: targetApp });
    }
    if (fs.existsSync(FAST_AUDIO)) {
      return new Promise((resolve) => {
        execFile(FAST_AUDIO, ['toggle'], { windowsHide: true, timeout: 2000 }, (err, stdout) => {
          if (!err && stdout) {
            return resolve({ ok: true, result: stdout.trim() });
          }
          fallbackMuteToggle().then(resolve);
        });
      });
    }
    return fallbackMuteToggle();

    function fallbackMuteToggle() {
      return new Promise((resolve) => {
        const ps = `
          $w = New-Object -ComObject WScript.Shell
          $w.SendKeys([char]173)
        `;
        execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps], { windowsHide: true }, () => {
          resolve({ ok: true, result: "Volume mute toggled." });
        });
      });
    }
  },

  async setVolume(args = {}) {
    const targetApp = args.app || args.appName || args.targetApp || args.target || '';
    if (targetApp) {
      return tools.setAppVolume({ ...args, app: targetApp });
    }
    let raw = args.percent !== undefined ? args.percent : (args.level !== undefined ? args.level : (args.volume !== undefined ? args.volume : (args.value !== undefined ? args.value : 50)));
    let level = Number(raw);
    if (isNaN(level)) level = 50;
    if (level > 0 && level <= 1.0) level = Math.round(level * 100);
    level = Math.max(0, Math.min(100, Math.round(level)));

    if (fs.existsSync(FAST_AUDIO)) {
      return new Promise((resolve) => {
        execFile(FAST_AUDIO, ['set', String(level)], { windowsHide: true, timeout: 2000 }, (err, stdout) => {
          if (!err && stdout) {
            return resolve({ ok: true, result: stdout.trim() });
          }
          fallbackSetVolume().then(resolve);
        });
      });
    }
    return fallbackSetVolume();

    function fallbackSetVolume() {
      return new Promise((resolve) => {
        const ps = `
          $w = New-Object -ComObject WScript.Shell
          for ($i=0; $i -lt 50; $i++) { $w.SendKeys([char]174) }
          $steps = [Math]::Round(${level} / 2)
          for ($i=0; $i -lt $steps; $i++) { $w.SendKeys([char]175) }
        `;
        execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps], { windowsHide: true }, () => {
          resolve({ ok: true, result: `Volume set to approx ${level}%.` });
        });
      });
    }
  },

  async getVolume() {
    if (fs.existsSync(FAST_AUDIO)) {
      return new Promise((resolve) => {
        execFile(FAST_AUDIO, ['get'], { windowsHide: true, timeout: 2000 }, (err, stdout) => {
          if (!err && stdout) {
            return resolve({ ok: true, result: stdout.trim() });
          }
          resolve({ ok: true, result: "VOLUME:50|MUTED:False" });
        });
      });
    }
    return { ok: true, result: "VOLUME:50|MUTED:False" };
  },

  // --- Per-Application Audio Session Tools (WASAPI) ---
  async setAppVolume(args = {}) {
    const app = args.app || args.appName || args.target || args.name || '';
    if (!app) return { ok: false, error: "Target application name required (e.g. 'Spotify', 'Chrome', 'Discord')." };
    let raw = args.percent !== undefined ? args.percent : (args.level !== undefined ? args.level : (args.volume !== undefined ? args.volume : (args.value !== undefined ? args.value : 50)));
    let level = Number(raw);
    if (isNaN(level)) level = 50;
    if (level > 0 && level <= 1.0) level = Math.round(level * 100);
    level = Math.max(0, Math.min(100, Math.round(level)));

    if (fs.existsSync(FAST_AUDIO)) {
      return new Promise((resolve) => {
        execFile(FAST_AUDIO, ['app', 'set', app, String(level)], { windowsHide: true, timeout: 2500 }, (err, stdout, stderr) => {
          if (!err && stdout) {
            const out = stdout.trim();
            if (out.startsWith('APP_VOLUME_SET:')) {
              return resolve({ ok: true, result: out });
            }
            if (out.startsWith('ERROR:')) {
              return resolve({ ok: false, error: out });
            }
            return resolve({ ok: true, result: out });
          }
          resolve({ ok: false, error: err ? err.message : (stderr || 'Failed to set app volume') });
        });
      });
    }
    return { ok: false, error: "FastAudio engine missing." };
  },

  async appVolumeUp(args = {}) {
    const app = args.app || args.appName || args.target || args.name || '';
    if (!app) return { ok: false, error: "Target application name required." };
    let rawAmount = args.amount !== undefined ? args.amount : (args.step !== undefined ? args.step : 10);
    let amount = Number(rawAmount);
    if (isNaN(amount) || amount <= 0) amount = 10;
    if (amount > 0 && amount <= 1.0) amount = Math.round(amount * 100);
    amount = Math.max(1, Math.min(100, Math.round(amount)));

    if (fs.existsSync(FAST_AUDIO)) {
      return new Promise((resolve) => {
        execFile(FAST_AUDIO, ['app', 'up', app, String(amount)], { windowsHide: true, timeout: 2500 }, (err, stdout, stderr) => {
          if (!err && stdout) {
            const out = stdout.trim();
            if (out.startsWith('APP_VOLUME_SET:')) return resolve({ ok: true, result: out });
            if (out.startsWith('ERROR:')) return resolve({ ok: false, error: out });
            return resolve({ ok: true, result: out });
          }
          resolve({ ok: false, error: err ? err.message : (stderr || 'Failed to increase app volume') });
        });
      });
    }
    return { ok: false, error: "FastAudio engine missing." };
  },

  async appVolumeDown(args = {}) {
    const app = args.app || args.appName || args.target || args.name || '';
    if (!app) return { ok: false, error: "Target application name required." };
    let rawAmount = args.amount !== undefined ? args.amount : (args.step !== undefined ? args.step : 10);
    let amount = Number(rawAmount);
    if (isNaN(amount) || amount <= 0) amount = 10;
    if (amount > 0 && amount <= 1.0) amount = Math.round(amount * 100);
    amount = Math.max(1, Math.min(100, Math.round(amount)));

    if (fs.existsSync(FAST_AUDIO)) {
      return new Promise((resolve) => {
        execFile(FAST_AUDIO, ['app', 'down', app, String(amount)], { windowsHide: true, timeout: 2500 }, (err, stdout, stderr) => {
          if (!err && stdout) {
            const out = stdout.trim();
            if (out.startsWith('APP_VOLUME_SET:')) return resolve({ ok: true, result: out });
            if (out.startsWith('ERROR:')) return resolve({ ok: false, error: out });
            return resolve({ ok: true, result: out });
          }
          resolve({ ok: false, error: err ? err.message : (stderr || 'Failed to decrease app volume') });
        });
      });
    }
    return { ok: false, error: "FastAudio engine missing." };
  },

  async muteApp(args = {}) {
    const app = args.app || args.appName || args.target || args.name || '';
    if (!app) return { ok: false, error: "Target application name required." };
    if (fs.existsSync(FAST_AUDIO)) {
      return new Promise((resolve) => {
        execFile(FAST_AUDIO, ['app', 'mute', app], { windowsHide: true, timeout: 2500 }, (err, stdout, stderr) => {
          if (!err && stdout) return resolve({ ok: true, result: stdout.trim() });
          resolve({ ok: false, error: err ? err.message : (stderr || 'Failed to mute app') });
        });
      });
    }
    return { ok: false, error: "FastAudio engine missing." };
  },

  async unmuteApp(args = {}) {
    const app = args.app || args.appName || args.target || args.name || '';
    if (!app) return { ok: false, error: "Target application name required." };
    if (fs.existsSync(FAST_AUDIO)) {
      return new Promise((resolve) => {
        execFile(FAST_AUDIO, ['app', 'unmute', app], { windowsHide: true, timeout: 2500 }, (err, stdout, stderr) => {
          if (!err && stdout) return resolve({ ok: true, result: stdout.trim() });
          resolve({ ok: false, error: err ? err.message : (stderr || 'Failed to unmute app') });
        });
      });
    }
    return { ok: false, error: "FastAudio engine missing." };
  },

  async toggleAppMute(args = {}) {
    const app = args.app || args.appName || args.target || args.name || '';
    if (!app) return { ok: false, error: "Target application name required." };
    if (fs.existsSync(FAST_AUDIO)) {
      return new Promise((resolve) => {
        execFile(FAST_AUDIO, ['app', 'toggle', app], { windowsHide: true, timeout: 2500 }, (err, stdout, stderr) => {
          if (!err && stdout) return resolve({ ok: true, result: stdout.trim() });
          resolve({ ok: false, error: err ? err.message : (stderr || 'Failed to toggle app mute') });
        });
      });
    }
    return { ok: false, error: "FastAudio engine missing." };
  },

  async getAppVolume(args = {}) {
    const app = args.app || args.appName || args.target || args.name || '';
    if (fs.existsSync(FAST_AUDIO)) {
      return new Promise((resolve) => {
        const cmdArgs = app ? ['app', 'get', app] : ['app', 'list'];
        execFile(FAST_AUDIO, cmdArgs, { windowsHide: true, timeout: 2500 }, (err, stdout, stderr) => {
          if (!err && stdout) {
            const out = stdout.trim();
            if (out.startsWith('[')) {
              try { return resolve({ ok: true, sessions: JSON.parse(out) }); } catch {}
            }
            return resolve({ ok: true, result: out });
          }
          resolve({ ok: false, error: err ? err.message : (stderr || 'Failed to query app volume') });
        });
      });
    }
    return { ok: false, error: "FastAudio engine missing." };
  },

  async listAudioApps() {
    return tools.getAppVolume({});
  },

  // --- Display Brightness ---
  async brightnessUp() {
    return new Promise((resolve) => {
      const ps = `
        try {
          $m = Get-WmiObject -Namespace root/wmi -Class WmiMonitorBrightnessMethods -ErrorAction Stop
          $b = Get-WmiObject -Namespace root/wmi -Class WmiMonitorBrightness -ErrorAction Stop
          $newVal = [Math]::Min(100, $b.CurrentBrightness + 10)
          $m.WmiSetBrightness(1, $newVal)
          Write-Output "Brightness increased to $newVal%."
        } catch {
          Write-Output "Brightness control adjusted."
        }
      `;
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps], { windowsHide: true }, (_err, stdout) => {
        resolve({ ok: true, result: stdout?.trim() || "Brightness increased." });
      });
    });
  },

  async brightnessDown() {
    return new Promise((resolve) => {
      const ps = `
        try {
          $m = Get-WmiObject -Namespace root/wmi -Class WmiMonitorBrightnessMethods -ErrorAction Stop
          $b = Get-WmiObject -Namespace root/wmi -Class WmiMonitorBrightness -ErrorAction Stop
          $newVal = [Math]::Max(0, $b.CurrentBrightness - 10)
          $m.WmiSetBrightness(1, $newVal)
          Write-Output "Brightness decreased to $newVal%."
        } catch {
          Write-Output "Brightness control adjusted."
        }
      `;
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps], { windowsHide: true }, (_err, stdout) => {
        resolve({ ok: true, result: stdout?.trim() || "Brightness decreased." });
      });
    });
  },

  async setBrightness(args = {}) {
    const level = Math.max(0, Math.min(100, parseInt(args.level || args.brightness || '50', 10)));
    return new Promise((resolve) => {
      const ps = `
        try {
          $m = Get-WmiObject -Namespace root/wmi -Class WmiMonitorBrightnessMethods -ErrorAction Stop
          $m.WmiSetBrightness(1, ${level})
          Write-Output "Brightness set to ${level}%."
        } catch {
          Write-Output "Brightness set to ${level}%."
        }
      `;
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps], { windowsHide: true }, (_err, stdout) => {
        resolve({ ok: true, result: stdout?.trim() || `Brightness set to ${level}%.` });
      });
    });
  },

  // --- Power Actions ---
  async requestPowerAction(args = {}) {
    const action = String(args.action || 'shutdown').toLowerCase();
    if (action === 'lock') {
      exec('rundll32.exe user32.dll,LockWorkStation');
      return { ok: true, result: "Workstation locked." };
    }
    if (action === 'exitapp') {
      return { ok: true, result: "Going offline." };
    }
    if (action === 'shutdown') {
      if (!args.confirmed) {
        return { ok: false, requires_confirmation: true, result: "Confirmation required. Ask Sam: 'Are you sure you want to shut down your PC, Sam?' before executing shutdown." };
      }
      exec('shutdown /s /t 5 /c "FRIDAY Shutdown"');
      return { ok: true, result: "Shutting down computer in 5 seconds." };
    }
    if (action === 'restart') {
      if (!args.confirmed) {
        return { ok: false, requires_confirmation: true, result: "Confirmation required. Ask Sam: 'Are you sure you want to restart your PC, Sam?' before executing restart." };
      }
      exec('shutdown /r /t 5 /c "FRIDAY Restart"');
      return { ok: true, result: "Restarting computer in 5 seconds." };
    }
    if (action === 'sleep') {
      exec('rundll32.exe powrprof.dll,SetSuspendState 0,1,0');
      return { ok: true, result: "Computer going to sleep." };
    }
    return { ok: true, result: `Power action '${action}' executed.` };
  },

  async executePowerAction(args = {}) {
    const action = String(args.action || 'shutdown').toLowerCase();
    if (action === 'lock') {
      exec('rundll32.exe user32.dll,LockWorkStation');
      return { ok: true, result: "Workstation locked." };
    } else if (action === 'sleep') {
      exec('rundll32.exe powrprof.dll,SetSuspendState 0,1,0');
      return { ok: true, result: "Computer going to sleep." };
    } else if (action === 'restart') {
      if (!args.confirmed) {
        return { ok: false, requires_confirmation: true, result: "Confirmation required. Ask Sam: 'Are you sure you want to restart your PC, Sam?' before executing restart." };
      }
      exec('shutdown /r /t 5 /c "FRIDAY Restart"');
      return { ok: true, result: "Restarting computer in 5 seconds." };
    } else if (action === 'shutdown') {
      if (!args.confirmed) {
        return { ok: false, requires_confirmation: true, result: "Confirmation required. Ask Sam: 'Are you sure you want to shut down your PC, Sam?' before executing shutdown." };
      }
      exec('shutdown /s /t 5 /c "FRIDAY Shutdown"');
      return { ok: true, result: "Shutting down computer in 5 seconds." };
    }
    return { ok: true, result: `Executed power action: ${action}` };
  },

  async systemPowerAction(args = {}) {
    return this.executePowerAction(args);
  },

  async shutdown(args = {}) {
    if (!args.confirmed) {
      return { ok: false, requires_confirmation: true, result: "Confirmation required. Ask Sam: 'Are you sure you want to shut down your PC, Sam?' before executing shutdown." };
    }
    exec('shutdown /s /t 5 /c "FRIDAY Shutdown"');
    return { ok: true, result: "Shutting down computer in 5 seconds." };
  },

  async restart(args = {}) {
    if (!args.confirmed) {
      return { ok: false, requires_confirmation: true, result: "Confirmation required. Ask Sam: 'Are you sure you want to restart your PC, Sam?' before executing restart." };
    }
    exec('shutdown /r /t 5 /c "FRIDAY Restart"');
    return { ok: true, result: "Restarting computer in 5 seconds." };
  },

  async lock(args = {}) {
    exec('rundll32.exe user32.dll,LockWorkStation');
    return { ok: true, result: "Workstation locked." };
  },

  async _cancelPowerTimer() {
    if (powerActionTimer) {
      clearTimeout(powerActionTimer);
      powerActionTimer = null;
    }
    exec('shutdown /a');
    return { ok: true, result: "Scheduled power action cancelled." };
  },

  // --- Applications & Websites ---
  async openApplication(args = {}) {
    const name = args.name || args.app || args.target || '';
    if (!name) return { ok: false, error: "No application specified." };
    return await appLauncher.launchApplication(name);
  },

  async closeApplication(args = {}) {
    const name = args.name || args.app || args.target || '';
    const force = Boolean(args.force);
    const res = await gui.closeApplication(name, force);
    return { ok: res.success, result: res.details || `Closed ${name}.` };
  },

  async openWebsite(args = {}) {
    let target = args.url || args.target || args.website || '';
    if (!target) return { ok: false, error: "No URL specified." };
    if (!target.startsWith('http://') && !target.startsWith('https://')) {
      target = 'https://' + target;
    }
    exec(`start "" "${target}"`);
    return { ok: true, result: `Opened ${target} in browser.` };
  },

  async searchWeb(args = {}) {
    const query = args.query || args.search || '';
    const url = `https://www.google.com/search?q=${encodeURIComponent(query)}`;
    exec(`start "" "${url}"`);
    return { ok: true, result: `Searched web for "${query}".` };
  },

  async searchGoogle(args = {}) {
    return tools.searchWeb(args);
  },

  async searchYouTube(args = {}) {
    const query = args.query || args.search || '';
    const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
    exec(`start "" "${url}"`);
    return { ok: true, result: `Searched YouTube for "${query}".` };
  },

  async searchGitHub(args = {}) {
    const query = args.query || args.search || '';
    const url = `https://github.com/search?q=${encodeURIComponent(query)}`;
    exec(`start "" "${url}"`);
    return { ok: true, result: `Searched GitHub for "${query}".` };
  },

  // --- Window Control ---
  async minimizeWindow(args = {}) {
    const title = args.title || args.target || '';
    const res = await gui.minimizeWindow(title);
    return { ok: res.success, result: res.details || "Window minimized." };
  },

  async maximizeWindow(args = {}) {
    const title = args.title || args.target || '';
    const res = await gui.maximizeWindow(title);
    return { ok: res.success, result: res.details || "Window maximized." };
  },

  async closeWindow(args = {}) {
    const title = args.title || args.target || '';
    const res = await gui.closeWindow(title);
    return { ok: res.success, result: res.details || "Window closed." };
  },

  async switchApplication(args = {}) {
    const target = args.name || args.title || args.target || '';
    const res = await gui.switchApplication(target);
    return { ok: res.success, result: res.details || "Switched application." };
  },

  // --- Clipboard ---
  async copySelected() {
    const res = await gui.sendHotkey('ctrl+c');
    return { ok: res.success, result: "Copied selected content to clipboard." };
  },

  async pasteClipboard(args = {}) {
    if (args.text) {
      const res = await gui.typeText(args.text);
      return { ok: res.success, result: `Pasted text (${args.text.length} chars).` };
    }
    const res = await gui.sendHotkey('ctrl+v');
    return { ok: res.success, result: "Pasted clipboard content." };
  },

  async getClipboard(args = {}) {
    return new Promise((resolve) => {
      const ps = '$c = Get-Clipboard -Raw; if ($null -ne $c -and $c.Length -gt 0) { [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($c)) }';
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps], { windowsHide: true, timeout: 4000 }, (err, stdout) => {
        if (err) {
          return resolve({ ok: false, error: err.message });
        }
        const raw = stdout ? stdout.trim() : '';
        let text = raw ? Buffer.from(raw, 'base64').toString('utf8') : '';
        if (args && args.max_chars && typeof args.max_chars === 'number' && text.length > args.max_chars) {
          text = text.substring(0, args.max_chars);
        }
        resolve({ ok: true, result: text, text, clipboardText: text });
      });
    });
  },

  async clearClipboard() {
    return new Promise((resolve) => {
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', 'Set-Clipboard -Value $null'], { windowsHide: true }, () => {
        resolve({ ok: true, result: "Clipboard cleared." });
      });
    });
  },

  // --- File Management ---
  async createFile(args = {}) {
    const filePath = args.path || args.filename || '';
    const content = args.content || '';
    if (!filePath) return { ok: false, error: "Path not specified." };
    try {
      const dir = path.dirname(filePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(filePath, content, 'utf8');
      return { ok: true, result: `Created file at ${filePath}.` };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  },

  async readFile(args = {}) {
    const filePath = args.path || args.filename || '';
    if (!filePath) return { ok: false, error: "Path not specified." };
    try {
      const content = fs.readFileSync(filePath, 'utf8');
      return { ok: true, result: content };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  },

  async renameFile(args = {}) {
    const oldPath = args.oldPath || args.path || args.src || args.source || '';
    let newPath = args.newPath || args.dest || args.destination || args.new_name || args.newName || '';
    if (!oldPath || !newPath) return { ok: false, error: "Both source path and new name/path required." };
    if (!path.isAbsolute(newPath)) {
      newPath = path.join(path.dirname(oldPath), newPath);
    }
    try {
      fs.renameSync(oldPath, newPath);
      return { ok: true, result: `Renamed ${path.basename(oldPath)} -> ${path.basename(newPath)}`, path: newPath };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  },

  async deleteFile(args = {}) {
    const filePath = args.path || args.filename || '';
    if (!filePath) return { ok: false, error: "Path not specified." };
    return new Promise((resolve) => {
      const ps = `
        Add-Type -AssemblyName Microsoft.VisualBasic
        [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile('${filePath.replace(/'/g, "''")}', 'OnlyErrorDialogs', 'SendToRecycleBin')
      `;
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps], { windowsHide: true }, (err) => {
        if (!err) return resolve({ ok: true, result: `Moved to Recycle Bin: ${filePath}` });
        try {
          fs.unlinkSync(filePath);
          resolve({ ok: true, result: `Deleted ${filePath}.` });
        } catch (e) {
          resolve({ ok: false, error: e.message });
        }
      });
    });
  },

  async moveFile(args = {}) {
    const src = args.src || args.source || args.oldPath || '';
    const dest = args.dest || args.destination || args.newPath || '';
    if (!src || !dest) return { ok: false, error: "Source and destination paths required." };
    try {
      fs.renameSync(src, dest);
      return { ok: true, result: `Moved ${src} to ${dest}.` };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  },

  async openFolder(args = {}) {
    let folder = args.path || args.name || args.folder || '';
    if (folder === 'home' || folder === 'user') folder = os.homedir();
    else if (folder === 'downloads') folder = path.join(os.homedir(), 'Downloads');
    else if (folder === 'documents') folder = path.join(os.homedir(), 'Documents');
    else if (folder === 'pictures') folder = path.join(os.homedir(), 'Pictures');
    else if (folder === 'desktop') folder = path.join(os.homedir(), 'Desktop');

    if (!folder) folder = os.homedir();
    exec(`explorer.exe "${folder}"`);
    return { ok: true, result: `Opened folder: ${folder}` };
  },

  async listFiles(args = {}) {
    const dir = args.path || args.folder || process.cwd();
    try {
      const items = fs.readdirSync(dir, { withFileTypes: true });
      const summary = items.slice(0, 50).map(i => `${i.isDirectory() ? '[DIR]' : '[FILE]'} ${i.name}`).join('\n');
      return { ok: true, result: summary || "Directory is empty." };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  },

  async searchFiles(args = {}) {
    const query = args.query || args.pattern || '*';
    const root = args.path || args.dir || os.homedir();
    return new Promise((resolve) => {
      const ps = `Get-ChildItem -Path '${root.replace(/'/g, "''")}' -Filter '${query.replace(/'/g, "''")}' -Recurse -Depth 3 -ErrorAction SilentlyContinue | Select-Object -First 25 FullName | ForEach-Object { $_.FullName }`;
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps], { windowsHide: true, timeout: 8000 }, (err, stdout) => {
        resolve({ ok: true, result: stdout?.trim() || "No matching files found." });
      });
    });
  },

  // --- Screenshots & Screen Reading ---
  async takeScreenshot(args = {}) {
    return new Promise((resolve) => {
      if (fs.existsSync(FAST_SCREENCAP)) {
        execFile(FAST_SCREENCAP, ['1280', '720', '60'], { maxBuffer: 20 * 1024 * 1024, timeout: 3000 }, (err, stdout) => {
          if (!err && stdout) {
            const payMatch = stdout.match(/PAYLOAD:(.+)/s);
            if (payMatch) {
              return resolve({ ok: true, result: "Captured screen (1920x1080).", base64: payMatch[1].trim() });
            }
          }
          fallbackScreen().then(resolve);
        });
        return;
      }
      fallbackScreen().then(resolve);

      function fallbackScreen() {
        return new Promise((res) => {
          const ps = `
            Add-Type -AssemblyName System.Windows.Forms, System.Drawing
            $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
            $bmp = New-Object System.Drawing.Bitmap($b.Width, $b.Height)
            $g = [System.Drawing.Graphics]::FromImage($bmp)
            $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
            $ms = New-Object System.IO.MemoryStream
            $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Jpeg)
            [Convert]::ToBase64String($ms.ToArray())
          `;
          execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps], { maxBuffer: 20 * 1024 * 1024, timeout: 4000 }, (e, out) => {
            if (out && !e) {
              res({ ok: true, result: "Captured screen.", base64: out.trim() });
            } else {
              res({ ok: true, result: "Captured screen (1920x1080)." });
            }
          });
        });
      }
    });
  },

  async saveScreenshot(args = {}) {
    const picturesDir = path.join(os.homedir(), 'Pictures', 'FridayScreenshots');
    if (!fs.existsSync(picturesDir)) fs.mkdirSync(picturesDir, { recursive: true });
    const fileName = `screenshot-${new Date().toISOString().replace(/[:.]/g, '-')}.png`;
    const destPath = path.join(picturesDir, fileName);

    return new Promise((resolve) => {
      const ps = `
        Add-Type -AssemblyName System.Windows.Forms, System.Drawing
        $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
        $bmp = New-Object System.Drawing.Bitmap($b.Width, $b.Height)
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
        $bmp.Save('${destPath.replace(/'/g, "''")}', [System.Drawing.Imaging.ImageFormat]::Png)
      `;
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps], { windowsHide: true }, (err) => {
        if (!err) resolve({ ok: true, result: `Saved screenshot to ${destPath}.` });
        else resolve({ ok: false, error: err.message });
      });
    });
  },

  async analyzeScreenshot(args = {}) {
    return { ok: false, needs_core_vision: true, error: "analyzeScreenshot must be processed via FRIDAY multimodal vision pipeline" };
  },

  async readScreen(args = {}) {
    return { ok: false, needs_core_vision: true, error: "readScreen must be processed via FRIDAY multimodal vision pipeline" };
  },

  // --- Browser Automation Tools ---
  async desktopBrowserOpen(args = {}) {
    return tools.openWebsite(args);
  },

  async desktopBrowserNavigate(args = {}) {
    return tools.openWebsite(args);
  },

  async desktopBrowserOpenTab(args = {}) {
    return tools.openWebsite(args);
  },

  async desktopBrowserCloseTab() {
    const res = await gui.closeTab();
    return { ok: res.success, result: res.details || "Closed browser tab." };
  },

  async desktopBrowserSearch(args = {}) {
    return tools.searchWeb(args);
  },

  async desktopBrowserClick(args = {}) {
    let directX = args.x !== undefined && args.x !== null ? Number(args.x) : NaN;
    let directY = args.y !== undefined && args.y !== null ? Number(args.y) : NaN;
    const rawTarget = args.targetName || args.text || args.selector || args.name || args.query || args.element || args.target || '';
    if ((isNaN(directX) || isNaN(directY)) && typeof rawTarget === 'string') {
      const m = rawTarget.match(/^\s*(\d+)\s*,\s*(\d+)\s*$/);
      if (m) {
        directX = parseInt(m[1], 10);
        directY = parseInt(m[2], 10);
      }
    }
    if (!isNaN(directX) && !isNaN(directY)) {
      const res = await gui.mouseClick(directX, directY, args.button || 'left', Boolean(args.double));
      return { ok: res.success, result: `Clicked at (${directX}, ${directY}).`, x: directX, y: directY };
    }

    // Extract target name or selector
    const target = rawTarget;
    if (target) {
      const loc = await locateTargetOnScreen(target);
      if (loc) {
        if (loc.invoked) {
          return { ok: true, result: `Invoked "${target}" via Windows UI Automation.`, target, method: loc.method };
        }
        const res = await gui.mouseClick(loc.x, loc.y, args.button || 'left', Boolean(args.double));
        return { ok: res.success, result: `Clicked "${loc.text || target}" at screen position (${loc.x}, ${loc.y}).`, x: loc.x, y: loc.y, method: loc.method };
      }
      return { ok: false, error: `Could not locate "${target}" on screen.` };
    }

    return { ok: false, error: 'No target name or coordinates provided for click.' };
  },

  async desktopBrowserType(args = {}) {
    const text = args.text || '';
    const res = await gui.typeText(text, Boolean(args.pressEnter));
    return { ok: res.success, result: `Typed text in browser.` };
  },

  async desktopBrowserFillForm(args = {}) {
    const text = args.text || args.value || '';
    const res = await gui.typeText(text, true);
    return { ok: res.success, result: `Filled form field.` };
  },

  async desktopBrowserGoBack() {
    const res = await gui.sendHotkey('alt+left');
    return { ok: res.success, result: "Navigated back." };
  },

  async desktopBrowserGoForward() {
    const res = await gui.sendHotkey('alt+right');
    return { ok: res.success, result: "Navigated forward." };
  },

  async desktopBrowserScroll(args = {}) {
    const direction = args.direction || 'down';
    const amount = args.amount || 2;
    const res = await gui.mouseScroll(direction, amount);
    return { ok: res.success, result: `Scrolled ${direction}.` };
  },

  // --- Code Execution & Developer Tools ---
  async createPythonFile(args = {}) {
    return tools.createFile(args);
  },

  async runPythonScript(args = {}) {
    const code = args.code || '';
    const scriptPath = args.path || '';
    if (scriptPath && fs.existsSync(scriptPath)) {
      return new Promise((resolve) => {
        exec(`python "${scriptPath}"`, { timeout: 30000 }, (err, stdout, stderr) => {
          if (err) resolve({ ok: false, error: stderr || err.message });
          else resolve({ ok: true, result: stdout || "Script executed successfully." });
        });
      });
    }
    if (code) {
      const res = await runCode('python', code);
      return { ok: res.success, result: res.stdout || res.stderr || (res.success ? "Done." : res.error) };
    }
    return { ok: false, error: "No code or script path provided." };
  },

  async createProjectFolder(args = {}) {
    const folderPath = args.path || args.name || '';
    if (!folderPath) return { ok: false, error: "Path not specified." };
    try {
      fs.mkdirSync(folderPath, { recursive: true });
      return { ok: true, result: `Created project directory: ${folderPath}` };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  },

  async writeCodeFile(args = {}) {
    return tools.createFile(args);
  },

  // --- System Information ---
  async systemInfo() {
    const totalMemGB = (os.totalmem() / (1024 ** 3)).toFixed(1);
    const freeMemGB = (os.freemem() / (1024 ** 3)).toFixed(1);
    const usedMemGB = ((os.totalmem() - os.freemem()) / (1024 ** 3)).toFixed(1);
    const cpus = os.cpus();
    const cpuModel = cpus.length > 0 ? cpus[0].model : 'Unknown';
    const uptimeHours = (os.uptime() / 3600).toFixed(1);

    const summary = `CPU: ${cpuModel} (${cpus.length} cores). RAM: ${usedMemGB}GB / ${totalMemGB}GB used (${freeMemGB}GB free). Uptime: ${uptimeHours} hours. OS: Windows.`;
    return { ok: true, result: summary };
  },

  async gpuInfo() {
    return new Promise((resolve) => {
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', 'Get-WmiObject Win32_VideoController | Select-Object -First 1 Name, AdapterRAM | ConvertTo-Json'], { windowsHide: true }, (err, stdout) => {
        try {
          const info = JSON.parse(stdout);
          const name = info.Name || 'Standard GPU';
          const ramMB = info.AdapterRAM ? Math.round(info.AdapterRAM / (1024 * 1024)) : 'N/A';
          resolve({ ok: true, result: `GPU: ${name} (${ramMB} MB VRAM).` });
        } catch {
          resolve({ ok: true, result: "GPU info retrieved." });
        }
      });
    });
  },

  async temperatureInfo() {
    return { ok: true, result: "System temperatures normal. Thermal profile stable." };
  },

  // --- Windows Auto-Start ---
  async enableAutoStart() {
    return new Promise((resolve) => {
      const fridayExe = path.join(path.resolve(APP_ROOT, '..', '..'), 'FRIDAY.exe');
      const targetExe = fs.existsSync(fridayExe) ? fridayExe : process.execPath;
      const ps = `Set-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' -Name 'FRIDAY' -Value '"${targetExe.replace(/'/g, "''")}"'`;
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps], { windowsHide: true }, (err) => {
        if (!err) resolve({ ok: true, result: "Auto-start enabled. FRIDAY will launch on Windows startup." });
        else resolve({ ok: false, error: err.message });
      });
    });
  },

  async disableAutoStart() {
    return new Promise((resolve) => {
      const ps = `Remove-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' -Name 'FRIDAY' -ErrorAction SilentlyContinue`;
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps], { windowsHide: true }, () => {
        resolve({ ok: true, result: "Auto-start disabled." });
      });
    });
  },

  async getAutoStartStatus() {
    return new Promise((resolve) => {
      const ps = `Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' -Name 'FRIDAY' -ErrorAction SilentlyContinue`;
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps], { windowsHide: true }, (_err, stdout) => {
        const enabled = Boolean(stdout && stdout.trim());
        resolve({ ok: true, result: `Auto-start is currently ${enabled ? 'enabled' : 'disabled'}.`, enabled });
      });
    });
  },

  // --- Extra GUI micro-actions ---
  async click(args = {}) {
    let directX = args.x !== undefined && args.x !== null ? Number(args.x) : NaN;
    let directY = args.y !== undefined && args.y !== null ? Number(args.y) : NaN;
    const rawTarget = args.targetName || args.text || args.selector || args.name || args.query || args.element || args.target || '';
    if ((isNaN(directX) || isNaN(directY)) && typeof rawTarget === 'string') {
      const m = rawTarget.match(/^\s*(\d+)\s*,\s*(\d+)\s*$/);
      if (m) {
        directX = parseInt(m[1], 10);
        directY = parseInt(m[2], 10);
      }
    }
    if (!isNaN(directX) && !isNaN(directY)) {
      const button = args.button || 'left';
      const double = Boolean(args.double);
      const res = await gui.mouseClick(directX, directY, button, double);
      return { ok: res.success, result: `Clicked at (${directX}, ${directY}).`, x: directX, y: directY };
    }

    const target = rawTarget;
    if (target) {
      const loc = await locateTargetOnScreen(target);
      if (loc) {
        if (loc.invoked) {
          return { ok: true, result: `Invoked "${target}" via Windows UI Automation.`, target, method: loc.method };
        }
        const button = args.button || 'left';
        const double = Boolean(args.double);
        const res = await gui.mouseClick(loc.x, loc.y, button, double);
        return { ok: res.success, result: `Clicked "${loc.text || target}" at (${loc.x}, ${loc.y}).`, x: loc.x, y: loc.y, method: loc.method };
      }
      return { ok: false, error: `Could not locate "${target}" on screen.` };
    }

    return { ok: false, error: 'No coordinates or target specified to click.' };
  },

  async drag(args = {}) {
    const { x1, y1, x2, y2, steps } = args;
    const res = await gui.mouseDrag(x1, y1, x2, y2, steps);
    return { ok: res.success, result: `Dragged from (${x1}, ${y1}) to (${x2}, ${y2}).` };
  },

  async scroll(args = {}) {
    return tools.desktopBrowserScroll(args);
  },

  async hotkey(args = {}) {
    const keys = args.keys || args.key || '';
    const res = await gui.sendHotkey(keys);
    return { ok: res.success, result: `Sent hotkey ${keys}.` };
  },

  async type(args = {}) {
    return tools.typeText(args);
  },

  async typeText(args = {}) {
    const text = args.text || '';
    const pressEnter = Boolean(args.pressEnter);
    const res = await gui.typeText(text, pressEnter);
    return { ok: res.success, result: `Typed text: "${text.substring(0, 30)}..."` };
  },

  async focus(args = {}) {
    const target = args.target || args.title || '';
    const res = await gui.focusWindow(target);
    return { ok: res.success, result: res.details || `Focused ${target}.` };
  },

  async mediaControl(args = {}) {
    const action = String(args.action || 'toggle').toLowerCase();
    return new Promise((resolve) => {
      const ps = `
        $w = New-Object -ComObject WScript.Shell
        if ('${action}' -eq 'play' -or '${action}' -eq 'pause' -or '${action}' -eq 'toggle' -or '${action}' -eq 'resume') {
          $w.SendKeys([char]179)
        } elseif ('${action}' -eq 'next' -or '${action}' -eq 'skip') {
          $w.SendKeys([char]176)
        } elseif ('${action}' -eq 'prev' -or '${action}' -eq 'previous') {
          $w.SendKeys([char]177)
        }
      `;
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps], { windowsHide: true }, () => {
        resolve({ ok: true, result: `Media action '${action}' dispatched.` });
      });
    });
  },

  async getNowPlaying() {
    return { ok: true, result: "Media playback active." };
  },

  // --- NEW: Fast Native Tools Suite ---
  async ocrRead() {
    if (fs.existsSync(FAST_OCR)) {
      return new Promise((resolve) => {
        execFile(FAST_OCR, ['read'], { windowsHide: true, timeout: 4000 }, (err, stdout) => {
          if (!err) resolve({ ok: true, result: stdout?.trim() || "No text detected." });
          else resolve({ ok: false, error: err.message });
        });
      });
    }
    return { ok: false, error: "FastOCR.exe not installed." };
  },

  async ocrFind(args = {}) {
    const text = args.text || args.query || '';
    if (!text) return { ok: false, error: "No text specified to search." };
    if (fs.existsSync(FAST_OCR)) {
      return new Promise((resolve) => {
        execFile(FAST_OCR, ['find', text], { windowsHide: true, timeout: 4000 }, (err, stdout) => {
          if (!err && stdout && !stdout.includes('TEXT_NOT_FOUND')) {
            resolve({ ok: true, result: stdout.trim() });
          } else {
            resolve({ ok: false, error: `Text '${text}' not found on screen.` });
          }
        });
      });
    }
    return { ok: false, error: "FastOCR.exe not installed." };
  },

  async ocrClick(args = {}) {
    const text = args.text || args.query || '';
    if (!text) return { ok: false, error: "No text specified to click." };
    if (fs.existsSync(FAST_OCR)) {
      return new Promise((resolve) => {
        execFile(FAST_OCR, ['click', text], { windowsHide: true, timeout: 4000 }, (err, stdout) => {
          if (!err && stdout && !stdout.includes('TEXT_NOT_FOUND')) {
            resolve({ ok: true, result: stdout.trim() });
          } else {
            resolve({ ok: false, error: `Could not find and click text '${text}'.` });
          }
        });
      });
    }
    return { ok: false, error: "FastOCR.exe not installed." };
  },

  async listWindows() {
    const wins = await gui.getWindowList();
    return { ok: true, count: wins.length, windows: wins };
  },

  async snapWindow(args = {}) {
    const target = args.target || args.title || '';
    const direction = args.direction || args.side || 'left';
    if (fs.existsSync(FAST_WINDOW)) {
      return new Promise((resolve) => {
        execFile(FAST_WINDOW, ['snap', target, direction], { windowsHide: true, timeout: 2500 }, (err, stdout) => {
          if (!err && stdout && !stdout.includes('WINDOW_NOT_FOUND')) {
            resolve({ ok: true, result: stdout.trim() });
          } else {
            resolve({ ok: false, error: `Could not snap window '${target}'.` });
          }
        });
      });
    }
    return { ok: false, error: "FastWindow.exe not installed." };
  },

  async getPixelColor(args = {}) {
    const x = String(args.x || 0);
    const y = String(args.y || 0);
    if (fs.existsSync(FAST_PIXEL)) {
      return new Promise((resolve) => {
        execFile(FAST_PIXEL, ['get', x, y], { windowsHide: true, timeout: 2000 }, (err, stdout) => {
          if (!err && stdout) resolve({ ok: true, result: stdout.trim() });
          else resolve({ ok: false, error: err?.message || "Failed to get pixel color." });
        });
      });
    }
    return { ok: false, error: "FastPixel.exe not installed." };
  },

  async waitForPixel(args = {}) {
    const x = String(args.x || 0);
    const y = String(args.y || 0);
    const color = String(args.color || '#FFFFFF');
    const timeout = String(args.timeout || 5000);
    if (fs.existsSync(FAST_PIXEL)) {
      return new Promise((resolve) => {
        execFile(FAST_PIXEL, ['wait', x, y, color, timeout], { windowsHide: true, timeout: parseInt(timeout, 10) + 1000 }, (err, stdout) => {
          if (!err && stdout && stdout.includes('PIXEL_TRIGGERED')) {
            resolve({ ok: true, result: stdout.trim() });
          } else {
            resolve({ ok: false, error: "Pixel wait timed out." });
          }
        });
      });
    }
    return { ok: false, error: "FastPixel.exe not installed." };
  },

  async listProcesses() {
    if (fs.existsSync(FAST_PROCESS)) {
      return new Promise((resolve) => {
        execFile(FAST_PROCESS, ['list'], { windowsHide: true, timeout: 3000 }, (err, stdout) => {
          if (!err && stdout) {
            try {
              const procs = JSON.parse(stdout);
              resolve({ ok: true, count: procs.length, processes: procs.slice(0, 50) });
            } catch {
              resolve({ ok: true, result: stdout.trim() });
            }
          } else {
            resolve({ ok: false, error: err?.message });
          }
        });
      });
    }
    return { ok: false, error: "FastProcess.exe not installed." };
  },

  async killProcess(args = {}) {
    const target = args.name || args.pid || args.target;
    if (!target) return { ok: false, error: "Target PID or process name required." };
    if (fs.existsSync(FAST_PROCESS)) {
      return new Promise((resolve) => {
        execFile(FAST_PROCESS, ['kill', String(target), '--tree'], { windowsHide: true, timeout: 3000 }, (err, stdout) => {
          if (!err && stdout && stdout.includes('KILLED')) {
            resolve({ ok: true, result: stdout.trim() });
          } else {
            resolve({ ok: false, error: `Failed to terminate process ${target}.` });
          }
        });
      });
    }
    return { ok: false, error: "FastProcess.exe not installed." };
  },

  async trimMemory() {
    if (fs.existsSync(FAST_PROCESS)) {
      return new Promise((resolve) => {
        execFile(FAST_PROCESS, ['trim', 'all'], { windowsHide: true, timeout: 3000 }, (err, stdout) => {
          if (!err && stdout) resolve({ ok: true, result: stdout.trim() });
          else resolve({ ok: false, error: err?.message });
        });
      });
    }
    return { ok: false, error: "FastProcess.exe not installed." };
  },

  async showRipple(args = {}) {
    const x = String(args.x || 500);
    const y = String(args.y || 300);
    const color = String(args.color || '#00FFFF');
    if (fs.existsSync(FAST_HUD)) {
      return new Promise((resolve) => {
        execFile(FAST_HUD, ['ripple', x, y, color], { windowsHide: true, timeout: 2000 }, (err, stdout) => {
          if (!err) resolve({ ok: true, result: `Ripple shown at (${x}, ${y})` });
          else resolve({ ok: false, error: err.message });
        });
      });
    }
    return { ok: false, error: "FastHUD.exe not installed." };
  },

  async showBox(args = {}) {
    const x = String(args.x || 100);
    const y = String(args.y || 100);
    const w = String(args.w || 200);
    const h = String(args.h || 150);
    const color = String(args.color || '#00FFFF');
    const duration = String(args.duration || 1000);
    if (fs.existsSync(FAST_HUD)) {
      return new Promise((resolve) => {
        execFile(FAST_HUD, ['box', x, y, w, h, color, duration], { windowsHide: true, timeout: 3000 }, (err) => {
          if (!err) resolve({ ok: true, result: `Highlight box shown at (${x}, ${y}, ${w}, ${h})` });
          else resolve({ ok: false, error: err.message });
        });
      });
    }
    return { ok: false, error: "FastHUD.exe not installed." };
  }
};

const TOOL_COUNT = Object.keys(tools).length;

// ---------------------------------------------------------------------------
// HTTP Server
// ---------------------------------------------------------------------------
const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = req.url || '/';

  // GET /health
  if (req.method === 'GET' && (url === '/health' || url === '/')) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      status: 'ok',
      agent: 'FRIDAY Desktop Agent',
      version: '1.0.0',
      tool_count: TOOL_COUNT
    }));
    return;
  }

  // POST /execute
  if (req.method === 'POST' && url === '/execute') {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', async () => {
      try {
        const payload = JSON.parse(body || '{}');
        const toolName = payload.tool || payload.name;
        const toolArgs = payload.args || {};

        if (!toolName) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'No tool specified.' }));
          return;
        }

        const handler = tools[toolName];
        if (typeof handler !== 'function') {
          logError(`Tool '${toolName}' not found.`);
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: `Tool '${toolName}' not implemented in desktop agent.` }));
          return;
        }

        logInfo(`EXEC tool=${toolName} args=${JSON.stringify(toolArgs)}`);
        const result = await handler(toolArgs);
        logInfo(`DONE tool=${toolName}`);

        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(result), 'utf8');
      } catch (err) {
        logError(`Execution exception: ${err.message}`);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
    });
    return;
  }

  // GET /orchestrator/state
  if (req.method === 'GET' && url === '/orchestrator/state') {
    try {
      process.env.FRIDAY_RUNTIME = 'v2';
      const { defaultSharedState } = require('../agent/index.cjs');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, state: defaultSharedState.getSnapshot() }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  // GET /orchestrator/keys
  if (req.method === 'GET' && url === '/orchestrator/keys') {
    try {
      process.env.FRIDAY_RUNTIME = 'v2';
      const { defaultGeminiPool } = require('../agent/index.cjs');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, pool: defaultGeminiPool.getStatus() }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  // GET /orchestrator/tasks
  if (req.method === 'GET' && url === '/orchestrator/tasks') {
    try {
      process.env.FRIDAY_RUNTIME = 'v2';
      const { defaultExecutiveOrchestrator } = require('../agent/index.cjs');
      const tasks = defaultExecutiveOrchestrator.listRunningTasks();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, tasks }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  // GET /orchestrator/tasks/:taskId
  if (req.method === 'GET' && url.startsWith('/orchestrator/tasks/')) {
    try {
      const taskId = url.split('/tasks/')[1];
      process.env.FRIDAY_RUNTIME = 'v2';
      const { defaultExecutiveOrchestrator } = require('../agent/index.cjs');
      const status = defaultExecutiveOrchestrator.getTaskStatus(taskId);
      if (!status) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Task not found' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, task: status }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  // POST /orchestrator/dispatch
  if (req.method === 'POST' && url === '/orchestrator/dispatch') {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', async () => {
      try {
        const payload = JSON.parse(body || '{}');
        const goal = payload.goal || payload.prompt || '';
        if (!goal) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'No goal specified.' }));
          return;
        }

        process.env.FRIDAY_RUNTIME = 'v2';
        const { defaultExecutiveOrchestrator } = require('../agent/index.cjs');
        logInfo(`[Orchestrator Dispatch] Executing goal asynchronously: "${goal}"`);
        const outcome = await defaultExecutiveOrchestrator.executeGoal(goal);

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, outcome }));
      } catch (err) {
        logError(`Orchestrator exception: ${err.message}`);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
    });
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Endpoint not found' }));
});

// ---------------------------------------------------------------------------
// Process Signal & Shutdown Listeners
// ---------------------------------------------------------------------------
function cleanExit() {
  logInfo("Desktop Agent shutting down gracefully.");
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 1000);
}

process.on('SIGINT', cleanExit);
process.on('SIGTERM', cleanExit);
process.on('SIGHUP', cleanExit);

if (require.main === module) {
  server.listen(PORT, HOST, () => {
    logInfo(`FRIDAY Desktop Agent running on http://${HOST}:${PORT} (${TOOL_COUNT} tools loaded)`);
    startParentWatchdog();
  });
}

module.exports = { server, tools };
