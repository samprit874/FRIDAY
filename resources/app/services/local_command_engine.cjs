/**
 * local_command_engine.cjs
 * Offline Local Voice & Command Fallback Engine for FRIDAY.
 * 
 * Executes hardware, app launcher, and window commands directly on the host
 * without needing cloud API or internet connectivity.
 */

const { exec } = require('child_process');
const path = require('path');

class LocalCommandEngine {
  constructor(options = {}) {
    this.appLauncher = options.appLauncher || null;
    this.guiAutomation = options.guiAutomation || null;
  }

  /**
   * Determine if the user transcript can be handled completely offline.
   */
  canHandleOffline(transcript) {
    if (!transcript || typeof transcript !== 'string') return false;
    const clean = transcript.toLowerCase().trim().replace(/^(hey\s+|ok\s+|okay\s+)?friday\s*,?\s*/i, '').trim();

    // Volume & Media
    if (/(?:turn\s+(?:up|down)\s+(?:the\s+)?volume|turn\s+(?:the\s+)?volume|volume\s+(?:up|down)|set\s+volume|mute|unmute|play|pause|resume|next\s+track|previous\s+track|stop\s+media)/i.test(clean)) {
      return true;
    }

    // App launch
    if (/^(?:open|launch|start)\s+[a-z0-9_\-\s]+$/i.test(clean) && !/(?:website|link|page|url|article|video|tab)/i.test(clean)) {
      return true;
    }

    // Window management
    if (/(?:minimize|maximize|restore|close\s+window|show\s+desktop|lock\s+screen)/i.test(clean)) {
      return true;
    }

    return false;
  }

  /**
   * Parse the user transcript into a structured offline action intent.
   */
  parseIntent(transcript) {
    if (!transcript) return { type: 'unknown', action: 'none', params: {} };
    let clean = transcript.toLowerCase().trim().replace(/^(hey\s+|ok\s+|okay\s+)?friday\s*,?\s*/i, '').trim();
    clean = clean.replace(/[.,?!]+$/, '').trim();

    // 1. Volume & Audio
    const volPctMatch = clean.match(/(?:turn\s+(?:up\s+|down\s+)?(?:the\s+)?volume\s+(?:up\s+|down\s+)?(?:to\s+)?|turn\s+(?:the\s+)?volume\s+(?:up\s+|down\s+)?(?:to\s+)?|set\s+(?:the\s+)?volume\s+(?:to\s+)?|volume\s+(?:to\s+)?)(\d+)\s*%/i);
    if (volPctMatch) {
      return { type: 'hardware', action: 'set_volume', params: { level: parseInt(volPctMatch[1], 10) } };
    }

    if (/(?:turn\s+(?:the\s+)?volume\s+up|turn\s+up\s+(?:the\s+)?volume|volume\s+up|increase\s+volume)/i.test(clean)) {
      return { type: 'hardware', action: 'volume_up', params: { step: 5 } };
    }

    if (/(?:turn\s+(?:the\s+)?volume\s+down|turn\s+down\s+(?:the\s+)?volume|volume\s+down|decrease\s+volume|lower\s+volume)/i.test(clean)) {
      return { type: 'hardware', action: 'volume_down', params: { step: 5 } };
    }

    if (/^(?:mute|mute\s+audio|mute\s+volume|silence\s+audio)$/i.test(clean)) {
      return { type: 'hardware', action: 'mute', params: {} };
    }

    if (/^(?:unmute|unmute\s+audio|unmute\s+volume|restore\s+audio)$/i.test(clean)) {
      return { type: 'hardware', action: 'unmute', params: {} };
    }

    // 2. Media Controls
    if (/(?:next\s+track|next\s+song|skip\s+song|next\s+video)/i.test(clean)) {
      return { type: 'hardware', action: 'media_next', params: {} };
    }

    if (/(?:previous\s+track|previous\s+song|prev\s+song)/i.test(clean)) {
      return { type: 'hardware', action: 'media_previous', params: {} };
    }

    if (/(?:pause\s+media|pause\s+music|pause\s+song|pause|stop\s+media)/i.test(clean)) {
      return { type: 'hardware', action: 'media_pause', params: {} };
    }

    if (/(?:play\s+media|play\s+music|play\s+song|resume\s+media|resume\s+music)/i.test(clean)) {
      return { type: 'hardware', action: 'media_play', params: {} };
    }

    // 3. System Lock / Desktop
    if (/lock\s+screen/i.test(clean)) {
      return { type: 'system', action: 'lock_screen', params: {} };
    }

    if (/show\s+desktop/i.test(clean)) {
      return { type: 'window', action: 'show_desktop', params: {} };
    }

    // 4. Window Controls
    if (/minimize\s+(?:this\s+)?window/i.test(clean)) {
      return { type: 'window', action: 'minimize', params: {} };
    }

    if (/maximize\s+(?:this\s+)?window/i.test(clean)) {
      return { type: 'window', action: 'maximize', params: {} };
    }

    if (/close\s+(?:this\s+)?window/i.test(clean)) {
      return { type: 'window', action: 'close', params: {} };
    }

    // 5. App Launch
    const appMatch = clean.match(/^(?:open|launch|start)\s+([a-z0-9_\-\s]+)$/i);
    if (appMatch) {
      return { type: 'app', action: 'launch', params: { appName: appMatch[1].trim() } };
    }

    return { type: 'unknown', action: 'none', params: {} };
  }

  /**
   * Execute an offline command and return the voice response.
   */
  async executeOffline(transcript, context = {}) {
    const intent = this.parseIntent(transcript);
    if (intent.type === 'unknown') {
      return { success: false, speech: "I'm offline and can't process that general query right now, Sam." };
    }

    try {
      if (intent.type === 'hardware') {
        const speech = await this._executeHardware(intent);
        return { success: true, intent, speech };
      }

      if (intent.type === 'app') {
        const speech = await this._executeApp(intent);
        return { success: true, intent, speech };
      }

      if (intent.type === 'window' || intent.type === 'system') {
        const speech = await this._executeSystem(intent);
        return { success: true, intent, speech };
      }
    } catch (err) {
      return { success: false, error: err.message, speech: `Offline execution failed: ${err.message}` };
    }

    return { success: false, speech: "Command parsed but could not be completed offline." };
  }

  _executeHardware(intent) {
    return new Promise((resolve) => {
      let psCommand = '';
      let speech = '';

      switch (intent.action) {
        case 'set_volume': {
          const lvl = intent.params.level;
          speech = `Volume set to ${lvl} percent.`;
          // Approximate volume steps
          psCommand = `$wscript = New-Object -ComObject WScript.Shell; for ($i=0; $i -lt 50; $i++) { $wscript.SendKeys([char]174) }; for ($i=0; $i -lt ${Math.round(lvl/2)}; $i++) { $wscript.SendKeys([char]175) }`;
          break;
        }
        case 'volume_up':
          speech = 'Volume raised.';
          psCommand = `$wscript = New-Object -ComObject WScript.Shell; for ($i=0; $i -lt 3; $i++) { $wscript.SendKeys([char]175) }`;
          break;
        case 'volume_down':
          speech = 'Volume lowered.';
          psCommand = `$wscript = New-Object -ComObject WScript.Shell; for ($i=0; $i -lt 3; $i++) { $wscript.SendKeys([char]174) }`;
          break;
        case 'mute':
          speech = 'Audio muted.';
          psCommand = `$wscript = New-Object -ComObject WScript.Shell; $wscript.SendKeys([char]173)`;
          break;
        case 'unmute':
          speech = 'Audio unmuted.';
          psCommand = `$wscript = New-Object -ComObject WScript.Shell; $wscript.SendKeys([char]173)`;
          break;
        case 'media_next':
          speech = 'Skipping to next track.';
          psCommand = `$wscript = New-Object -ComObject WScript.Shell; $wscript.SendKeys([char]176)`;
          break;
        case 'media_previous':
          speech = 'Going back to previous track.';
          psCommand = `$wscript = New-Object -ComObject WScript.Shell; $wscript.SendKeys([char]177)`;
          break;
        case 'media_pause':
        case 'media_play':
          speech = intent.action === 'media_pause' ? 'Media paused.' : 'Media playing.';
          psCommand = `$wscript = New-Object -ComObject WScript.Shell; $wscript.SendKeys([char]179)`;
          break;
        default:
          speech = 'Hardware command executed.';
      }

      if (!psCommand) return resolve(speech);

      exec(`powershell -NoProfile -Command "${psCommand}"`, () => {
        resolve(speech);
      });
    });
  }

  _executeApp(intent) {
    return new Promise((resolve) => {
      const appName = intent.params.appName;
      exec(`start ${appName}`, (err) => {
        if (err) {
          resolve(`Attempted to launch ${appName}.`);
        } else {
          resolve(`Opening ${appName} for you now.`);
        }
      });
    });
  }

  _executeSystem(intent) {
    return new Promise((resolve) => {
      if (intent.action === 'lock_screen') {
        exec('rundll32.exe user32.dll,LockWorkStation', () => {
          resolve('Screen locked.');
        });
        return;
      }
      if (intent.action === 'minimize') {
        exec('powershell -NoProfile -Command "(New-Object -ComObject Shell.Application).MinimizeAll()"', () => {
          resolve('Window minimized.');
        });
        return;
      }
      resolve('System action completed.');
    });
  }
}

const defaultLocalCommandEngine = new LocalCommandEngine();

module.exports = {
  LocalCommandEngine,
  defaultLocalCommandEngine
};
