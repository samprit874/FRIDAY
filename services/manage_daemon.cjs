'use strict';

const http = require('http');
const path = require('path');
const fs = require('fs');
const { execSync, spawn } = require('child_process');
const { isRegistered, registerStartup, unregisterStartup, shortcutPath } = require('./register_startup.cjs');
const { WindowsToastNotifier, WindowsAudioPlayer } = require('./friday_background_daemon.cjs');

const DAEMON_PORT = 8769;

function getRunningProcess() {
  try {
    const cmd = `$conn = Get-NetTCPConnection -LocalPort ${DAEMON_PORT} -State Listen -ErrorAction SilentlyContinue; if ($conn) { $p = Get-Process -Id $conn.OwningProcess[0] -ErrorAction SilentlyContinue; if ($p) { Write-Output "$($p.Id) $($p.WorkingSet64)" } }`;
    const out = execSync(`powershell -NoProfile -Command "${cmd}"`, { encoding: 'utf8' }).trim();
    if (!out) return null;

    const match = out.match(/^(\d+)\s+(\d+)/);
    if (match) {
      return {
        pid: parseInt(match[1], 10),
        memoryMb: Math.round(parseInt(match[2], 10) / (1024 * 1024))
      };
    }
  } catch {}
  return null;
}

function checkPortStatus() {
  return new Promise((resolve) => {
    const req = http.get(`http://127.0.0.1:${DAEMON_PORT}`, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        try {
          resolve(JSON.parse(body));
        } catch {
          resolve({ status: 'running' });
        }
      });
    });
    req.on('error', () => resolve(null));
    req.setTimeout(1500, () => {
      req.destroy();
      resolve(null);
    });
  });
}

async function showStatus() {
  const proc = getRunningProcess();
  const portInfo = await checkPortStatus();
  const registered = isRegistered();

  console.log('\n======================================================');
  console.log('   FRIDAY Headless Background Bridge Daemon Status    ');
  console.log('======================================================');
  console.log(`• Daemon State:         ${proc ? '🟢 RUNNING' : '🔴 STOPPED'}`);
  if (proc) {
    console.log(`• Process ID:           ${proc.pid}`);
    console.log(`• RAM Footprint:        ~${proc.memoryMb} MB (Zero UI / Headless)`);
  }
  console.log(`• Loopback Port (${DAEMON_PORT}):   ${portInfo ? '🟢 Bound & Active' : '🔴 Inactive'}`);
  console.log(`• Windows Boot Startup: ${registered ? '🟢 Registered in Startup' : '🔴 Not registered'}`);
  console.log(`• Shortcut Path:        ${shortcutPath}`);
  console.log('======================================================\n');
}

function startDaemon() {
  const proc = getRunningProcess();
  if (proc) {
    console.log(`[Manage] ℹ️ Daemon is already running (PID: ${proc.pid}).`);
    return;
  }

  const vbsPath = path.join(__dirname, 'start_daemon_silent.vbs');
  execSync(`wscript.exe "${vbsPath}"`);
  console.log('[Manage] 🚀 Launched FRIDAY Background Bridge silently in background (0ms terminal flash).');
}

function stopDaemon() {
  const proc = getRunningProcess();
  if (!proc) {
    console.log('[Manage] ℹ️ Daemon is not currently running.');
    return;
  }

  try {
    process.kill(proc.pid);
    console.log(`[Manage] 🛑 Stopped daemon process (PID: ${proc.pid}).`);
  } catch (e) {
    execSync(`powershell -NoProfile -Command "Stop-Process -Id ${proc.pid} -Force -ErrorAction SilentlyContinue"`);
    console.log(`[Manage] 🛑 Force stopped daemon process (PID: ${proc.pid}).`);
  }
}

function testCall() {
  console.log('[Manage] 🧪 Testing Incoming Call Alert (Toast + iPhone Ringtone)...');
  const notifier = new WindowsToastNotifier();
  const player = new WindowsAudioPlayer();

  notifier.showToast('📞 Incoming Discord Call (Test)', 'A friend is calling you on Discord via FRIDAY!', { isCall: true });
  player.play(path.join(__dirname, 'iphone.mp3'), 8000);
  console.log('[Manage] ✅ Fired test toast and playing ringtone for 8 seconds.');
}

async function main() {
  const cmd = process.argv[2] || 'status';
  switch (cmd.toLowerCase()) {
    case 'status':
      await showStatus();
      break;
    case 'start':
      startDaemon();
      await new Promise(r => setTimeout(r, 1000));
      await showStatus();
      break;
    case 'stop':
      stopDaemon();
      await new Promise(r => setTimeout(r, 500));
      await showStatus();
      break;
    case 'restart':
      stopDaemon();
      await new Promise(r => setTimeout(r, 1000));
      startDaemon();
      await new Promise(r => setTimeout(r, 1000));
      await showStatus();
      break;
    case 'register-startup':
      registerStartup();
      break;
    case 'unregister-startup':
      unregisterStartup();
      break;
    case 'test-call':
      testCall();
      break;
    default:
      console.log('Usage: node manage_daemon.cjs [status|start|stop|restart|test-call|register-startup|unregister-startup]');
  }
}

main().catch(console.error);
