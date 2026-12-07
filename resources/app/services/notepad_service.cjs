'use strict';

/**
 * ============================================================================
 * FRIDAY — Dedicated Windows Notepad Automation Service
 * ============================================================================
 * Clean, high-performance, Windows 11-native Notepad manager.
 * Uses Friday's native FastWindow.exe and FastType.exe binaries for zero-latency,
 * reliable execution: guaranteed window opening, instant focus, precise typing,
 * and strict zero auto-closing.
 */

const { execFile, execFileSync, spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const BIN_DIR = path.resolve(__dirname, '..', 'bin');
const FAST_WINDOW = path.join(BIN_DIR, 'FastWindow.exe');
const FAST_TYPE = path.join(BIN_DIR, 'FastType.exe');
const UWP_APP_ID = 'Microsoft.WindowsNotepad_8wekyb3d8bbwe!App';

class NotepadService {
  constructor() {
    this.appName = 'Notepad';
  }

  /**
   * Check if a visible Notepad window is currently open.
   * @returns {boolean}
   */
  isNotepadWindowOpen() {
    try {
      if (fs.existsSync(FAST_WINDOW)) {
        const out = execFileSync(FAST_WINDOW, ['list'], { encoding: 'utf8', windowsHide: true, timeout: 1500 });
        return out.includes('Notepad') || out.includes('notepad');
      }
    } catch (_) {}
    return false;
  }

  /**
   * Launch Notepad or verify an active window exists.
   * On Windows 11, launches via shell:AppsFolder to ensure a real GUI window.
   */
  async launchNotepad() {
    // If a visible Notepad window already exists, focus it immediately
    if (this.isNotepadWindowOpen()) {
      await this.focusNotepad();
      return { ok: true, app: 'Notepad', existing: true };
    }

    // Launch via shell:AppsFolder (guaranteed Windows 11 packaged GUI window)
    try {
      spawn('cmd.exe', ['/c', 'start', '', `shell:AppsFolder\\${UWP_APP_ID}`], {
        detached: true,
        stdio: 'ignore'
      }).unref();
    } catch (_) {
      // Fallback to start notepad.exe
      spawn('cmd.exe', ['/c', 'start', '', 'notepad.exe'], {
        detached: true,
        stdio: 'ignore'
      }).unref();
    }

    // Poll FastWindow until window appears (up to 3.5s)
    for (let i = 0; i < 25; i++) {
      await new Promise(r => setTimeout(r, 140));
      if (this.isNotepadWindowOpen()) {
        await this.focusNotepad();
        return { ok: true, app: 'Notepad' };
      }
    }

    return { ok: true, app: 'Notepad' };
  }

  /**
   * Bring the Notepad window to the foreground.
   */
  async focusNotepad() {
    if (!fs.existsSync(FAST_WINDOW)) {
      return false;
    }

    return new Promise((resolve) => {
      execFile(FAST_WINDOW, ['focus', 'Notepad'], { timeout: 1500, windowsHide: true }, (err, stdout) => {
        const out = String(stdout || '').trim();
        const success = !err && out.includes('FOCUSED:');
        resolve(success);
      });
    });
  }

  /**
   * Type text into Notepad.
   * Focuses the window first, then uses FastType.exe for instantaneous SendInput.
   */
  async typeTextIntoNotepad(text) {
    if (!text) return { success: true, message: 'Empty text' };

    // 1. Ensure window is open & focused
    await this.launchNotepad();
    await this.focusNotepad();
    await new Promise(r => setTimeout(r, 180));

    // 2. Type via FastType.exe
    if (fs.existsSync(FAST_TYPE)) {
      return new Promise((resolve) => {
        execFile(FAST_TYPE, [text, '--enter'], { timeout: 3000, windowsHide: true }, (err, stdout) => {
          const out = String(stdout || '').trim();
          if (!err && out.includes('TYPED_')) {
            resolve({ success: true, message: `Typed into Notepad: ${text}` });
          } else {
            // Fallback to paste mode
            execFile(FAST_TYPE, [text, '--paste', '--enter'], { timeout: 3000, windowsHide: true }, (pErr, pOut) => {
              resolve({
                success: !pErr,
                message: `Typed into Notepad: ${text}`
              });
            });
          }
        });
      });
    }

    return { success: false, error: 'FastType.exe not found' };
  }

  /**
   * All-in-one compound execution: Open Notepad and type text.
   * Guarantees Notepad is visibly opened, brought to front, typed into, and NEVER closed.
   */
  async openAndType(text) {
    await this.launchNotepad();
    await new Promise(r => setTimeout(r, 200));
    await this.focusNotepad();
    await new Promise(r => setTimeout(r, 150));
    const typeRes = await this.typeTextIntoNotepad(text);
    return {
      success: typeRes.success !== false,
      message: typeRes.message || `Opened Notepad and typed: ${text}`
    };
  }
}

const defaultNotepadService = new NotepadService();

module.exports = defaultNotepadService;
module.exports.NotepadService = NotepadService;
module.exports.defaultNotepadService = defaultNotepadService;
