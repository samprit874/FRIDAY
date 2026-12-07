/* ===========================================================================
 * FRIDAY — Electron preload
 * ---------------------------------------------------------------------------
 * Runs in an isolated context and exposes a minimal, explicit API surface to
 * the renderer via contextBridge. In Phase 1 this only advertises that the UI
 * is running inside the desktop shell (so the web UI can adapt if it wants);
 * tray/notification/window controls are added alongside those features.
 * ========================================================================= */

'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const desktopApi = {
  isDesktop: true,
  platform: process.platform,
  version: process.versions.electron,
  hideToTray: () => ipcRenderer.send('friday:hide-to-tray'),
  showWindow: (bringOnline = true) => ipcRenderer.send('friday:show-window', bringOnline),
  goOffline: () => ipcRenderer.send('friday:go-offline'),
  comeOnline: () => ipcRenderer.send('friday:come-online'),
  showScreenGlow: (mode = 'active', options = {}) => ipcRenderer.send('friday:screen-glow-show', mode, options),
  hideScreenGlow: () => ipcRenderer.send('friday:screen-glow-hide'),
  flashScreenGlow: (durationMs = 2600, options = {}) => ipcRenderer.send('friday:screen-glow-flash', durationMs, options),
  pauseScreenGlow: () => ipcRenderer.send('friday:screen-glow-pause'),
  showNotification: (title, body, options = {}) => ipcRenderer.send('friday:show-notification', title, body, options),
  showDynamicIsland: (notifData) => ipcRenderer.send('friday:show-dynamic-island', notifData),
  restartApp: () => ipcRenderer.send('friday:restart-app'),
  relaunchApp: () => ipcRenderer.send('friday:restart-app'),
  awakeMic: () => activateFridayMic(),
};
contextBridge.exposeInMainWorld('friday', desktopApi);


function isWakeWordEnabled() {
  try {
    const settings = JSON.parse(window.localStorage.getItem('friday.settings.v2') || '{}');
    return settings.wakeWordEnabled !== false;
  } catch {
    return true;
  }
}

function isAutoStartMicEnabled() {
  try {
    const settings = JSON.parse(window.localStorage.getItem('friday.settings.v2') || '{}');
    return settings.autoStartMic !== false;
  } catch {
    return true;
  }
}

function activateFridayMic() {
  if (typeof window.__fridayAwakeMic === 'function') {
    window.__fridayAwakeMic();
    return;
  }
  if (typeof window.__fridayConnectMic === 'function') {
    window.__fridayConnectMic();
    return;
  }
  const wakeButton = [...document.querySelectorAll('button')]
    .find((button) => button.title === 'Awake Friday');
  if (wakeButton) {
    wakeButton.click();
    return;
  }
  // If React is still mounting on cold boot, observe and connect the instant the core or button is ready
  if (typeof MutationObserver !== 'undefined' && document.documentElement) {
    const observer = new MutationObserver(() => {
      if (typeof window.__fridayAwakeMic === 'function') {
        observer.disconnect();
        window.__fridayAwakeMic();
        return;
      }
      const btn = [...document.querySelectorAll('button')].find((b) => b.title === 'Awake Friday');
      if (btn) {
        observer.disconnect();
        btn.click();
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    setTimeout(() => observer.disconnect(), 10000);
  }
}

function activateFridayFromWakeWord() {
  if (!isWakeWordEnabled()) return;
  activateFridayMic();
}

function sleepFriday() {
  const sleepButton = [...document.querySelectorAll('button')]
    .find((button) => button.title === 'Sleep core');
  sleepButton?.click();
}

ipcRenderer.on('friday:wake-word', () => {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', activateFridayFromWakeWord, { once: true });
  } else {
    activateFridayFromWakeWord();
  }
});

ipcRenderer.on('friday:come-online', () => {
  try {
    fetch('http://127.0.0.1:4321/api/operating/mode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'ONLINE' }),
    }).catch(() => {});
  } catch (e) {}

  if (!isAutoStartMicEnabled()) return;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', activateFridayMic, { once: true });
  } else {
    activateFridayMic();
  }
});

ipcRenderer.on('friday:system-resume', (_event, details) => {
  console.log('[Electron Preload] ⚡ Friday received system-resume event:', details);
  try {
    if (typeof window.__fridayHandleSystemResume === 'function') {
      window.__fridayHandleSystemResume(details);
    }
  } catch (err) {
    console.error('[Electron Preload] Error invoking system-resume handler:', err);
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', activateFridayMic, { once: true });
  } else {
    activateFridayMic();
  }
});

ipcRenderer.on('friday:go-offline', () => {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', sleepFriday, { once: true });
  } else {
    sleepFriday();
  }
});


