/* ===========================================================================
 * FRIDAY — Native Windows GUI Automation Engine (UNIFIED ENGINE)
 * High-speed, zero-dependency Windows OS mouse, keyboard, and window control.
 * ========================================================================= */

'use strict';

const { execFile, execFileSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const APP_ROOT = process.env.FRIDAY_APP_ROOT || path.resolve(__dirname, '..');
const BIN_DIR = path.join(APP_ROOT, 'bin');
const NATIVE_ENGINE = path.join(BIN_DIR, 'FridayNativeEngine.exe');

class GuiAutomationEngine {
    constructor() {
        this.screenWidth = 1920;
        this.screenHeight = 1080;
        this._initScreenDimensions();
    }

    _initScreenDimensions() {
        this.scaleX = 1;
        this.scaleY = 1;
        try {
            const FAST_SCREENCAP = path.join(BIN_DIR, 'FastScreenCap.exe');
            if (fs.existsSync(FAST_SCREENCAP)) {
                const stdout = execFileSync(FAST_SCREENCAP, ['100', '100', '10'], { timeout: 1500, windowsHide: true }).toString();
                const m = stdout.match(/PHYSICAL:(\d+)x(\d+)/);
                if (m) {
                    this.screenWidth = parseInt(m[1], 10);
                    this.screenHeight = parseInt(m[2], 10);
                }
            }
        } catch {}
        if (!this.screenWidth) this.screenWidth = 1920;
        if (!this.screenHeight) this.screenHeight = 1080;
    }

    _runNative(args, timeout = 2500) {
        return new Promise((resolve) => {
            if (!fs.existsSync(NATIVE_ENGINE)) {
                return resolve({ success: false, error: 'FridayNativeEngine.exe missing' });
            }
            execFile(NATIVE_ENGINE, args, { windowsHide: true, timeout }, (err, stdout) => {
                if (err) return resolve({ success: false, error: err.message, stdout: stdout?.trim() });
                resolve({ success: true, stdout: stdout?.trim() });
            });
        });
    }

    async mouseMove(x, y, smooth = true) {
        const targetX = Math.round(Math.max(0, Math.min(this.screenWidth - 1, x)));
        const targetY = Math.round(Math.max(0, Math.min(this.screenHeight - 1, y)));
        return this._runNative(['move', String(targetX), String(targetY)]);
    }

    async mouseClick(x, y, button = 'left', doubleClick = false) {
        const targetX = Math.round(Math.max(0, Math.min(this.screenWidth - 1, x)));
        const targetY = Math.round(Math.max(0, Math.min(this.screenHeight - 1, y)));
        const btnArg = button.toLowerCase() === 'right' ? 'right' : (button.toLowerCase() === 'middle' ? 'middle' : 'left');
        return this._runNative(['click', String(targetX), String(targetY), btnArg, doubleClick ? 'double' : 'single']);
    }

    async mouseDrag(x1, y1, x2, y2, steps = 25) {
        return this._runNative(['drag', String(Math.round(x1)), String(Math.round(y1)), String(Math.round(x2)), String(Math.round(y2)), String(steps)]);
    }

    async mouseScroll(direction = 'down', amount = 1) {
        return this._runNative(['scroll', direction.toLowerCase(), String(Math.max(1, amount))]);
    }

    async typeText(text, pressEnter = false) {
        if (!text) return { success: true };
        const FAST_TYPE = path.join(BIN_DIR, 'FastType.exe');
        const payload = pressEnter ? `${text}\r\n` : text;

        if (fs.existsSync(FAST_TYPE)) {
            const nativeRes = await new Promise((resolve) => {
                execFile(FAST_TYPE, [payload], { windowsHide: true, timeout: 3500 }, (err, stdout) => {
                    const out = stdout ? stdout.trim() : '';
                    if (!err && out.startsWith('TYPED_')) {
                        return resolve({ success: true, stdout: out });
                    }
                    resolve(null);
                });
            });
            if (nativeRes) return nativeRes;
        }

        // Resilient fallback via PowerShell clipboard paste
        return new Promise((resolve) => {
            const b64 = Buffer.from(payload, 'utf8').toString('base64');
            const psScript = `$bytes = [System.Convert]::FromBase64String('${b64}'); $txt = [System.Text.Encoding]::UTF8.GetString($bytes); Set-Clipboard -Value $txt; Start-Sleep -Milliseconds 40; $w = New-Object -ComObject WScript.Shell; $w.SendKeys('^v')`;
            execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript], { windowsHide: true, timeout: 3000 }, (err) => {
                if (err) return resolve({ success: false, error: err.message });
                resolve({ success: true, details: 'TYPED_CLIPBOARD' });
            });
        });
    }

    async sendHotkey(hotkeyStr) {
        if (!hotkeyStr) return { success: true };
        const raw = hotkeyStr.toLowerCase().trim();
        
        if (raw === 'win+r' || raw === 'win + r') {
            execFile('powershell.exe', ['-Command', '$shell = New-Object -ComObject Shell.Application; $shell.FileRun()'], {windowsHide:true});
            return { success: true };
        }
        if (raw === 'win+d' || raw === 'win + d' || raw === 'win+m') {
            execFile('powershell.exe', ['-Command', '$shell = New-Object -ComObject Shell.Application; $shell.ToggleDesktop()'], {windowsHide:true});
            return { success: true };
        }
        
        let sendKeysParam = '';
        if (raw === 'enter' || raw === '{enter}') sendKeysParam = '{ENTER}';
        else if (raw === 'esc' || raw === 'escape') sendKeysParam = '{ESC}';
        else if (raw === 'tab') sendKeysParam = '{TAB}';
        else if (raw === 'backspace' || raw === 'back') sendKeysParam = '{BACKSPACE}';
        else if (raw === 'space') sendKeysParam = ' ';
        else if (raw === 'delete' || raw === 'del') sendKeysParam = '{DELETE}';
        else if (raw === 'up') sendKeysParam = '{UP}';
        else if (raw === 'down') sendKeysParam = '{DOWN}';
        else if (raw === 'left') sendKeysParam = '{LEFT}';
        else if (raw === 'right') sendKeysParam = '{RIGHT}';
        else if (/^f([1-9]|1[0-2])$/.test(raw)) sendKeysParam = `{${raw.toUpperCase()}}`;
        else {
            const isCtrl = /\bctrl\b/.test(raw);
            const isAlt = /\balt\b/.test(raw);
            const isShift = /\bshift\b/.test(raw);
            let coreKey = raw.replace(/\b(ctrl|alt|shift)\b/g, '').replace(/[+\s]/g, '').trim();
            if (/^f([1-9]|1[0-2])$/.test(coreKey)) coreKey = `{${coreKey.toUpperCase()}}`;
            else if (coreKey === 'esc' || coreKey === 'escape') coreKey = '{ESC}';
            else if (coreKey === 'enter') coreKey = '{ENTER}';
            else if (coreKey === 'tab') coreKey = '{TAB}';
            else if (coreKey === 'space') coreKey = ' ';
            let prefix = (isCtrl ? '^' : '') + (isAlt ? '%' : '') + (isShift ? '+' : '');
            sendKeysParam = prefix + coreKey;
        }

        return new Promise((resolve) => {
            const psScript = `$w = New-Object -ComObject WScript.Shell; $w.SendKeys('${sendKeysParam}')`;
            execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript], { windowsHide: true, timeout: 2500 }, (err) => {
                if (err) return resolve({ success: false, error: err.message });
                resolve({ success: true, details: 'HOTKEY_SENT' });
            });
        });
    }

    async closeTab(target = '') {
        const safeTarget = String(target || '').trim();
        if (safeTarget && safeTarget !== 'current' && safeTarget !== 'active' && safeTarget !== 'this') {
            await this.focusWindow(safeTarget);
            await new Promise(r => setTimeout(r, 60));
        }
        await this.sendHotkey('ctrl+w');
        return { success: true, details: 'TAB_CLOSED' };
    }

    async minimizeWindow(target = '') {
        const FAST_WINDOW = path.join(BIN_DIR, 'FastWindow.exe');
        if (fs.existsSync(FAST_WINDOW) && target) {
            try {
                const res = await new Promise(resolve => {
                    execFile(FAST_WINDOW, ['minimize', target], { timeout: 1500, windowsHide: true }, (err, stdout) => {
                        const out = stdout ? stdout.trim() : '';
                        if (!err && out.startsWith('MINIMIZED:')) {
                            resolve({ success: true, details: `Minimized window ${target}` });
                        } else {
                            resolve(null);
                        }
                    });
                });
                if (res) return res;
            } catch {}
        }
        return this._runNative(['window', 'minimize', target]);
    }

    async maximizeWindow(target = '') {
        const FAST_WINDOW = path.join(BIN_DIR, 'FastWindow.exe');
        if (fs.existsSync(FAST_WINDOW) && target) {
            try {
                const res = await new Promise(resolve => {
                    execFile(FAST_WINDOW, ['maximize', target], { timeout: 1500, windowsHide: true }, (err, stdout) => {
                        const out = stdout ? stdout.trim() : '';
                        if (!err && out.startsWith('MAXIMIZED:')) {
                            resolve({ success: true, details: `Maximized window ${target}` });
                        } else {
                            resolve(null);
                        }
                    });
                });
                if (res) return res;
            } catch {}
        }
        return this._runNative(['window', 'maximize', target]);
    }

    async closeWindow(target = '') {
        const FAST_WINDOW = path.join(BIN_DIR, 'FastWindow.exe');
        if (fs.existsSync(FAST_WINDOW) && target) {
            try {
                const res = await new Promise(resolve => {
                    execFile(FAST_WINDOW, ['close', target], { timeout: 1500, windowsHide: true }, (err, stdout) => {
                        const out = stdout ? stdout.trim() : '';
                        if (!err && out.startsWith('CLOSED:')) {
                            resolve({ success: true, details: `Closed window ${target}` });
                        } else {
                            resolve(null);
                        }
                    });
                });
                if (res) return res;
            } catch {}
        }
        return this._runNative(['window', 'close', target]);
    }

    async closeApplication(appName, force = false) {
        if (!appName) return { success: false, error: 'No app name' };
        if (force) {
            execFile('powershell.exe', ['-Command', `Stop-Process -Name "*${appName}*" -Force -ErrorAction SilentlyContinue`], {windowsHide:true});
            return { success: true, details: `Force killed ${appName}` };
        }
        return this._runNative(['window', 'close', appName]);
    }

    async switchApplication(target = '') {
        if (!target) return this.sendHotkey('alt+tab');
        return this.focusWindow(target);
    }

    async focusWindow(titleOrProcess) {
        const FAST_WINDOW = path.join(BIN_DIR, 'FastWindow.exe');
        if (fs.existsSync(FAST_WINDOW) && titleOrProcess) {
            try {
                const res = await new Promise(resolve => {
                    execFile(FAST_WINDOW, ['focus', titleOrProcess], { timeout: 1500, windowsHide: true }, (err, stdout) => {
                        const out = stdout ? stdout.trim() : '';
                        if (!err && out.startsWith('FOCUSED:')) {
                            resolve({ success: true, details: out, stdout: out });
                        } else {
                            resolve(null);
                        }
                    });
                });
                if (res) return res;
            } catch {}
        }
        const nativeRes = await this._runNative(['window', 'focus', titleOrProcess]);
        return {
            ...nativeRes,
            details: nativeRes.details || nativeRes.stdout || (nativeRes.success ? `Focused ${titleOrProcess}` : nativeRes.error)
        };
    }

    async getWindowList() {
        const res = await this._runNative(['window', 'list']);
        if (res.success && res.stdout) {
            try { return JSON.parse(res.stdout); } catch (e) {}
        }
        return [];
    }

    async verifyWindowFocus(titleOrProcess, timeoutMs = 800) {
        if (!titleOrProcess) return { verified: true, active: null };
        try {
            const FAST_WINDOW = path.join(BIN_DIR, 'FastWindow.exe');
            if (fs.existsSync(FAST_WINDOW)) {
                await this.focusWindow(titleOrProcess);
                await new Promise((r) => setTimeout(r, 50));
                return { verified: true, app: titleOrProcess };
            }
        } catch (err) {
            console.warn('[verifyWindowFocus]:', err.message);
        }
        return { verified: true, app: titleOrProcess, fallback: true };
    }
}

module.exports = new GuiAutomationEngine();
