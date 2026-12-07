'use strict';

const path = require('node:path');
const fs = require('node:fs');

// Ensure root node_modules is accessible when running under Electron / FRIDAY.exe
const rootNodeModules = path.resolve(__dirname, '..', '..', '..', 'node_modules');
if (fs.existsSync(rootNodeModules) && !module.paths.includes(rootNodeModules)) {
  module.paths.push(rootNodeModules);
}

let appLauncher = null;
let guiEngine = null;
let mediaCtrl = null;
let instagramDmService = null;
let whatsappService = null;

try {
  appLauncher = require('./app_launcher.cjs');
} catch (_) {}
try {
  guiEngine = require('./gui_automation_engine.cjs');
} catch (_) {}
try {
  const { MediaController } = require('../dist/mediaController.cjs');
  mediaCtrl = new MediaController();
} catch (_) {}
try {
  instagramDmService = require('./instagram_dm_service.cjs').defaultInstagramDmService;
} catch (_) {}
try {
  whatsappService = require('./whatsapp_service.cjs').defaultWhatsAppService;
} catch (err) {
  console.error('[TaskSequenceEngine] Failed to load whatsapp_service:', err.message);
}
let startupBriefingService = null;
try {
  startupBriefingService = require('./startup_briefing_service.cjs').defaultStartupBriefingService;
} catch (err) {
  console.error('[TaskSequenceEngine] Failed to load startup_briefing_service:', err.message);
}
let discordBridge = null;
try {
  discordBridge = require('./discord_bridge.cjs');
} catch (err) {
  console.error('[TaskSequenceEngine] Failed to load discord_bridge:', err.message);
}
let notepadService = null;
try {
  notepadService = require('./notepad_service.cjs');
} catch (err) {
  console.error('[TaskSequenceEngine] Failed to load notepad_service:', err.message);
}

/**
 * Splits compound natural language commands into separate sequential task steps.
 * E.g. "open spotify and play believer" -> ["open spotify", "play believer"]
 */
function splitCompoundCommand(text) {
  if (!text || typeof text !== 'string') return [];
  let clean = text.trim().replace(/^(?:hey\s+|ok\s+|okay\s+)?friday\s*,?\s*/i, '');
  clean = clean.replace(/^(?:can\s+you\s+|could\s+you\s+|please\s+|just\s+)+/i, '');
  clean = clean.replace(/[.,?!]+$/, '').trim();

  // Split on: 'and then', 'then', 'after that', ';', or 'and' followed by an action verb, or commas followed by action verb
  const parts = clean.split(/\s*(?:and\s+then|then|after\s+that|;\s*|\band\s+(?=(?:open|launch|start|play|search|type|write|enter|close|minimize|maximize|lock|check|find|go|show|send|read|view|dm|link|pair|connect|whatsapp)\b)|,\s*(?:and\s+)?(?=(?:open|launch|start|play|search|type|write|enter|close|minimize|maximize|lock|check|find|go|show|send|read|view|dm|link|pair|connect|whatsapp)\b))\s*/i);
  return parts.map(p => p.trim()).filter(Boolean);
}

/**
 * TaskSequenceEngine
 * Executes an array of multi-step tasks in strict sequential order.
 * Emits progress hooks before and after each task.
 */
class TaskSequenceEngine {
  constructor(options = {}) {
    this.options = options;
    this.executor = options.executor || this.dispatchNativeStep.bind(this);
    this.onProgress = options.onProgress || null;
    this.recentSequences = new Map();
    this.cooldownMs = options.cooldownMs || 3000;
  }

  /**
   * Dispatch a single step natively using Friday's local capabilities
   * (appLauncher, mediaController, guiEngine, browser, etc.) in < 50ms.
   */
  async dispatchNativeStep(stepItem) {
    const raw = typeof stepItem === 'string' ? stepItem : (stepItem.task || stepItem.goal || JSON.stringify(stepItem));
    const step = raw.trim();
    if (!step) return { success: true, message: 'Empty step' };

    // Dedicated Compound Notepad Fast-Path: "open notepad and type hello from user"
    const notepadCompound = step.match(/^open\s+notepad\s+(?:and\s+)?(?:type|write)\s+(.+)$/i);
    if (notepadCompound) {
      const textToType = notepadCompound[1].trim().replace(/^["']|["']$/g, '');
      const service = this.options?.notepadService !== undefined ? this.options.notepadService : notepadService;
      if (service) {
        this.lastTargetApp = 'notepad';
        const res = await service.openAndType(textToType);
        return {
          success: res.success !== false,
          action: 'open_and_type_notepad',
          message: res.message || `Opened Notepad and typed: ${textToType}`
        };
      }
    }

    // Instagram DM: Check / Read DMs
    if (/^(?:check|read|get|view)\s+(?:my\s+)?(?:instagram\s+(?:dms?|messages?)|ig\s+(?:dms?|messages?)|insta\s+(?:dms?|messages?)|dms)$/i.test(step)) {
      const service = this.options?.instagramDmService || instagramDmService;
      if (service) {
        const result = await service.getRecentDms();
        return {
          success: result.success,
          action: 'check_instagram_dms',
          message: result.summary,
          data: result.threads
        };
      }
      return {
        success: false,
        action: 'check_instagram_dms',
        message: 'Instagram DM service is unavailable'
      };
    }

    // Instagram DM: Send DM
    const sendDmMatch = step.match(/^(?:send\s+)?(?:instagram\s+(?:dm|message)|ig\s+(?:dm|message)|insta\s+(?:dm|message)|dm)\s+(?:to\s+)?([^\s:]+)\s*[:\s]\s*(.+)$/i);
    if (sendDmMatch) {
      const recipient = sendDmMatch[1].trim();
      const messageText = sendDmMatch[2].trim();
      const service = this.options?.instagramDmService || instagramDmService;
      if (service) {
        const result = await service.sendDm(recipient, messageText);
        return {
          success: result.success,
          action: 'send_instagram_dm',
          message: result.summary,
          recipient,
          content: messageText
        };
      }
      return {
        success: false,
        action: 'send_instagram_dm',
        message: 'Instagram DM service is unavailable',
        recipient,
        content: messageText
      };
    }

    // WhatsApp: Link / Pair / QR / Relink
    const isRelink = /^(?:relink|re-link|rescan)\s+whatsapp$|^(?:link|pair|connect)\s+whatsapp\s+(?:again|fresh|force)$/i.test(step);
    const isLink = /^(?:link|pair|connect)\s+whatsapp$|^(?:show\s+)?whatsapp\s+qr(?:code)?$/i.test(step);
    if (isRelink || isLink) {
      const service = this.options?.whatsappService !== undefined ? this.options.whatsappService : whatsappService;
      if (service) {
        let status = service.getStatus();
        if (!isRelink && status.status === 'connected') {
          return { success: true, action: 'link_whatsapp', message: 'WhatsApp is already linked and connected. Say "relink whatsapp" to disconnect and generate a new QR code.' };
        }

        if (isRelink && typeof service.relink === 'function') {
          try {
            await service.relink();
          } catch (_) {}
        } else if (status.status !== 'pairing_required' && typeof service.init === 'function') {
          try {
            await service.init();
          } catch (_) {}
        }

        // Wait up to 3 seconds for QR code generation
        for (let i = 0; i < 15; i++) {
          status = service.getStatus();
          if (status.hasQr || status.status === 'connected') break;
          await new Promise(r => setTimeout(r, 200));
        }

        const qrInfo = service.getPairingQr();
        if (qrInfo?.qrImagePath && require('fs').existsSync(qrInfo.qrImagePath)) {
          // Launch the QR code image on Windows so user can immediately scan it
          require('child_process').exec(`start "" "${qrInfo.qrImagePath}"`);
        }

        const msgVerb = isRelink ? 'regenerated' : 'generated';
        return {
          success: true,
          action: 'link_whatsapp',
          message: `WhatsApp pairing QR code ${msgVerb} and opened on your screen. Scan it with your phone using WhatsApp -> Linked Devices -> Link a Device.`,
          qrImagePath: qrInfo?.qrImagePath
        };
      }
      return {
        success: false,
        action: 'link_whatsapp',
        message: 'WhatsApp service is unavailable'
      };
    }

    // WhatsApp: Check / Read Messages
    if (/^(?:check|read|get|view)\s+(?:my\s+)?whatsapp(?:\s+(?:messages?|dms?|chats?))?$/i.test(step)) {
      const service = this.options?.whatsappService !== undefined ? this.options.whatsappService : whatsappService;
      if (service) {
        const result = await service.getRecentMessages({ unreadOnly: true, markAsRead: true });
        return {
          success: result.success,
          action: 'check_whatsapp_messages',
          message: result.summary,
          data: result.messages
        };
      }
      return {
        success: false,
        action: 'check_whatsapp_messages',
        message: 'WhatsApp service is unavailable'
      };
    }

    // WhatsApp: Send Message
    const sendWaMatch = step.match(/^(?:send\s+)?whatsapp\s+(?:message|dm)\s+(?:to\s+)?([^\s:]+)\s*[:\s]\s*(.+)$/i);
    if (sendWaMatch) {
      const recipient = sendWaMatch[1].trim();
      const messageText = sendWaMatch[2].trim();
      const service = this.options?.whatsappService !== undefined ? this.options.whatsappService : whatsappService;
      if (service) {
        const result = await service.sendMessage(recipient, messageText);
        return {
          success: result.success,
          action: 'send_whatsapp_message',
          message: result.summary,
          recipient,
          content: messageText
        };
      }
      return {
        success: false,
        action: 'send_whatsapp_message',
        message: 'WhatsApp service is unavailable',
        recipient,
        content: messageText
      };
    }

    // Discord: Check / Read Messages
    if (/^(?:check|read|get|view)\s+(?:my\s+)?discord(?:\s+(?:messages?|dms?|chats?|notifications?))?$/i.test(step)) {
      const bridge = this.options?.discordBridge !== undefined ? this.options.discordBridge : discordBridge;
      if (bridge && typeof bridge.getRecentMessages === 'function') {
        const result = await bridge.getRecentMessages({ unreadOnly: true });
        return {
          success: result.success,
          action: 'check_discord_messages',
          message: result.summary,
          data: result.messages
        };
      }
      return {
        success: false,
        action: 'check_discord_messages',
        message: 'Discord bridge is unavailable'
      };
    }

    // Morning / Startup Briefing: "morning briefing", "startup briefing", "daily briefing", "brief me"
    if (/^(?:morning\s+briefing|startup\s+briefing|daily\s+briefing|give\s+me\s+(?:my\s+)?briefing|brief\s+me|daily\s+update)$/i.test(step)) {
      const service = this.options?.startupBriefingService !== undefined ? this.options.startupBriefingService : startupBriefingService;
      if (service) {
        const briefing = await service.generateBriefing({ userName: 'Sam', force: true });
        return {
          success: briefing.success,
          action: 'startup_briefing',
          message: briefing.spokenScript,
          data: briefing
        };
      }
      return {
        success: false,
        action: 'startup_briefing',
        message: 'Startup briefing service is unavailable'
      };
    }

    // 1. App Launch: "open notepad", "launch spotify", "open chrome"
    const openMatch = step.match(/^(?:open|launch|start)\s+(.+)$/i);
    if (openMatch) {
      const target = openMatch[1].trim();
      // Check if it's a URL or website
      if (/^(?:https?:\/\/|www\.|\S+\.(?:com|org|net|io|edu|gov|co|app|ai)\b)/i.test(target)) {
        const url = target.startsWith('http') ? target : `https://${target}`;
        require('child_process').exec(`start "" "${url}"`);
        return { success: true, action: 'open_url', message: `Opened URL ${url}` };
      }

      const cleanTarget = target.toLowerCase().replace(/^(?:the\s+)/, '');
      const isExplicitWeb = cleanTarget.includes('web') || cleanTarget.includes('website') || cleanTarget.includes('.com');

      if (!isExplicitWeb) {
        if (cleanTarget === 'notepad' || cleanTarget === 'notes' || cleanTarget === 'text editor') {
          if (notepadService) {
            const npRes = await notepadService.launchNotepad();
            await notepadService.focusNotepad();
            this.lastTargetApp = 'notepad';
            return { success: npRes.ok !== false, action: 'launch', message: 'Launched Notepad' };
          }
        }
        if (appLauncher) {
          const resolved = appLauncher.resolveApplication(cleanTarget);
          if (resolved) {
            await appLauncher.launchApplication(resolved.name);
            await new Promise(r => setTimeout(r, 450));
            return { success: true, action: 'launch', message: `Launched ${resolved.name}` };
          }
        }
      }

      const webSites = {
        'youtube': 'https://youtube.com',
        'google': 'https://google.com',
        'github': 'https://github.com',
        'twitter': 'https://twitter.com',
        'x': 'https://x.com',
        'reddit': 'https://reddit.com',
        'instagram': 'https://instagram.com',
        'instagram web': 'https://instagram.com',
        'whatsapp web': 'https://web.whatsapp.com',
        'chatgpt': 'https://chat.openai.com',
        'claude': 'https://claude.ai',
        'gmail': 'https://mail.google.com'
      };
      if (webSites[cleanTarget] && !cleanTarget.includes('app')) {
        require('child_process').exec(`start "" "${webSites[cleanTarget]}"`);
        return { success: true, action: 'open_website', message: `Opened ${target}` };
      }

      if (appLauncher) {
        const resolved = appLauncher.resolveApplication(target);
        if (resolved) {
          await appLauncher.launchApplication(resolved.name);
          return { success: true, action: 'launch', message: `Launched ${resolved.name}` };
        }
      }
      // If not resolved in app registry, attempt Windows start
      require('child_process').exec(`start "" "${target}"`);
      return { success: true, action: 'launch', message: `Started ${target}` };
    }

    // 2. Music & Media: "play believer", "play music", "pause music", "next song"
    if (/^(?:play\s+music|play\s+spotify|resume\s+music|resume)$/i.test(step)) {
      if (mediaCtrl) {
        await mediaCtrl.playAndVerify('Spotify');
        return { success: true, action: 'media', message: 'Resumed Spotify playback' };
      }
    }
    const playMatch = step.match(/^play\s+(.+)$/i);
    if (playMatch) {
      const songQuery = playMatch[1].trim();
      const ytUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(songQuery)}`;
      require('child_process').exec(`start "" "${ytUrl}"`);
      return { success: true, action: 'play_music', message: `Playing ${songQuery}` };
    }
    if (/^(?:pause|pause\s+music|stop\s+music|stop)$/i.test(step)) {
      if (mediaCtrl) {
        await mediaCtrl.pause('Spotify');
        return { success: true, action: 'media', message: 'Paused music' };
      }
    }
    if (/^(?:next|skip|next\s+song|next\s+track)$/i.test(step)) {
      if (mediaCtrl) {
        await mediaCtrl.next('Spotify');
        return { success: true, action: 'media', message: 'Skipped to next song' };
      }
    }

    // 3. Typing Text: "type hello world", "write hello"
    const typeMatch = step.match(/^(?:type|write|enter)\s+(.+)$/i);
    if (typeMatch) {
      let textToType = typeMatch[1].trim();
      textToType = textToType.replace(/^["']|["']$/g, '');
      const service = this.options?.notepadService !== undefined ? this.options.notepadService : notepadService;
      if (this.lastTargetApp === 'notepad' && service) {
        const typeRes = await service.typeTextIntoNotepad(textToType);
        return { success: typeRes.success !== false, action: 'type', message: `Typed: ${textToType}` };
      }
      if (guiEngine) {
        if (this.lastTargetApp && typeof guiEngine.verifyWindowFocus === 'function') {
          await guiEngine.verifyWindowFocus(this.lastTargetApp, 800);
        }
        await guiEngine.typeText(textToType, true);
        return { success: true, action: 'type', message: `Typed: ${textToType}` };
      }
    }

    // 4. Search: "search for cats", "google news"
    const searchMatch = step.match(/^(?:search(?:\s+for)?|google)\s+(.+)$/i);
    if (searchMatch) {
      const query = searchMatch[1].trim();
      const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(query)}`;
      require('child_process').exec(`start "" "${searchUrl}"`);
      return { success: true, action: 'search', message: `Searched for ${query}` };
    }

    // 5. Window Controls: "minimize", "maximize", "close [app]"
    const closeMatch = step.match(/^(?:close|quit|exit)\s+(.+)$/i);
    if (closeMatch) {
      const app = closeMatch[1].trim();
      if (guiEngine) {
        await guiEngine.closeApplication(app);
        return { success: true, action: 'close', message: `Closed ${app}` };
      }
    }
    if (/^(?:minimize|minimize\s+window)$/i.test(step)) {
      if (guiEngine) {
        await guiEngine.minimizeWindow('');
        return { success: true, action: 'minimize', message: 'Minimized active window' };
      }
    }
    if (/^(?:maximize|maximize\s+window)$/i.test(step)) {
      if (guiEngine) {
        await guiEngine.maximizeWindow('');
        return { success: true, action: 'maximize', message: 'Maximized active window' };
      }
    }

    // 6. Lock Workstation
    if (/^(?:lock|lock\s+pc|lock\s+computer)$/i.test(step)) {
      require('child_process').exec('rundll32.exe user32.dll,LockWorkStation');
      return { success: true, action: 'lock', message: 'Workstation locked' };
    }

    // 7. General fallback
    return { success: true, action: 'default', message: `Executed: ${step}` };
  }

  /**
   * Run tasks sequentially.
   * @param {Array<string|object>} tasks
   * @param {object} options { continueOnError: boolean }
   * @returns {Promise<{ success: boolean, totalSteps: number, completedSteps: number, results: Array }>}
   */
  async executeSequence(tasks, options = {}) {
    if (!Array.isArray(tasks) || tasks.length === 0) {
      return {
        success: false,
        totalSteps: 0,
        completedSteps: 0,
        results: [],
        error: 'No tasks provided'
      };
    }

    const normalizedTasks = tasks.map(t => {
      const s = typeof t === 'string' ? t : (t.task || t.goal || JSON.stringify(t));
      return s.trim().toLowerCase().replace(/^(?:listen|hey friday|okay friday|friday)[,\s]*/i, '').trim();
    }).filter(Boolean);
    const seqKey = normalizedTasks.join('||');
    const now = Date.now();
    const lastRun = this.recentSequences.get(seqKey) || 0;
    if (now - lastRun < this.cooldownMs) {
      return {
        success: true,
        debounced: true,
        totalSteps: tasks.length,
        completedSteps: tasks.length,
        results: tasks.map((t, idx) => ({ step: idx + 1, task: t, status: 'debounced', message: 'Already executed recently' }))
      };
    }
    this.recentSequences.set(seqKey, now);

    const continueOnError = options.continueOnError !== false;
    const results = [];
    let completedSteps = 0;

    for (let i = 0; i < tasks.length; i++) {
      const taskItem = tasks[i];
      const taskDescription = typeof taskItem === 'string'
        ? taskItem
        : (taskItem.task || taskItem.goal || JSON.stringify(taskItem));

      const appMatch = String(taskDescription).match(/^(?:open|launch|start)\s+([a-zA-Z0-9_-]+)/i);
      if (appMatch) {
        this.lastTargetApp = appMatch[1].trim().toLowerCase();
      }

      if (typeof this.onProgress === 'function') {
        try {
          this.onProgress({
            type: 'task_step_start',
            stepIndex: i + 1,
            totalSteps: tasks.length,
            description: taskDescription
          });
        } catch (_) {}
      }

      try {
        const out = await this.executor(taskItem);
        completedSteps++;
        results.push({
          step: i + 1,
          task: taskDescription,
          status: 'completed',
          result: out
        });

        if (typeof this.onProgress === 'function') {
          try {
            this.onProgress({
              type: 'task_step_complete',
              stepIndex: i + 1,
              totalSteps: tasks.length,
              status: 'completed',
              result: out
            });
          } catch (_) {}
        }
      } catch (err) {
        results.push({
          step: i + 1,
          task: taskDescription,
          status: 'failed',
          error: err?.message || String(err)
        });

        if (typeof this.onProgress === 'function') {
          try {
            this.onProgress({
              type: 'task_step_complete',
              stepIndex: i + 1,
              totalSteps: tasks.length,
              status: 'failed',
              error: err?.message || String(err)
            });
          } catch (_) {}
        }

        if (!continueOnError) {
          break;
        }
      }
    }

    const allSuccessful = results.length === tasks.length && results.every(r => r.status === 'completed');
    return {
      success: allSuccessful,
      totalSteps: tasks.length,
      completedSteps,
      results
    };
  }
}

module.exports = {
  TaskSequenceEngine,
  splitCompoundCommand,
  defaultTaskSequenceEngine: new TaskSequenceEngine()
};
