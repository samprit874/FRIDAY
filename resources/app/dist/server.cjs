var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// server.ts
process.title = 'FRIDAY — Backend AI Core (Port 3000)';

// --- Parent Process Watchdog (Immediate exit if Electron supervisor closes or task is ended) ---
if (typeof process.on === 'function') {
  process.on('disconnect', () => {
    console.log('[Backend Watchdog] IPC channel disconnected from Electron supervisor. Auto-terminating backend.');
    process.exit(0);
  });
}

function startBackendParentWatchdog() {
  const parentPidStr = process.env.FRIDAY_PARENT_PID;
  if (!parentPidStr) return;
  const parentPid = parseInt(parentPidStr, 10);
  if (isNaN(parentPid) || parentPid <= 0) return;

  const timer = setInterval(() => {
    try {
      process.kill(parentPid, 0);
    } catch (err) {
      clearInterval(timer);
      console.log(`[Backend Watchdog] Parent PID ${parentPid} is no longer running. Auto-terminating backend.`);
      process.exit(0);
    }
  }, 1000);
  timer.unref();
}
startBackendParentWatchdog();
var import_express = __toESM(require("express"), 1);
var import_http = __toESM(require("http"), 1);
var import_path2 = __toESM(require("path"), 1);
var import_ws = require("ws");
var import_genai2 = require("@google/genai");
var import_dotenv = __toESM(require("dotenv"), 1);
var fs3 = __toESM(require("fs"), 1);
var import_child_process = require("child_process");
var import_fs = __toESM(require("fs"), 1);
var import_path = __toESM(require("path"), 1);

const APP_ROOT = process.env.FRIDAY_APP_ROOT || import_path2.default.resolve(__dirname, "..");
var DATA_DIR = process.env.FRIDAY_DATA_DIR || process.cwd();
try {
  import_fs.default.mkdirSync(DATA_DIR, { recursive: true });
} catch {
}


// --- Hermes Capabilities & Desktop Autonomous Agents ---
const skillsEngine = require('../services/skills_engine.cjs');
const skillSynthesizer = require('../services/skill_synthesizer.cjs');
const guiAutomationEngine = require('../services/gui_automation_engine.cjs');
const computerUseAgent = require('../services/computer_use_agent.cjs');
const { TaskSequenceEngine, splitCompoundCommand, defaultTaskSequenceEngine } = require('../services/task_sequence_engine.cjs');
const { runTerminalCommand, runCode } = require('../services/code_execution_engine.cjs');
const cronScheduler = require('../services/cron_scheduler.cjs');
const subagentManager = require('../services/subagent_manager.cjs');
const multiplatformGateway = require('../services/multiplatform_gateway.cjs');
const discordBridge = require('../services/discord_bridge.cjs');
const tuitionScheduler = require('../services/tuition_scheduler.cjs');
const { defaultWebResearcher } = require('../services/web_researcher.cjs');
const { defaultMemoryIndexer } = require('../services/memory_indexer.cjs');
const { defaultNotificationMonitor, NotificationMonitor } = require('../services/notification_monitor.cjs');
const { defaultLocalCommandEngine, LocalCommandEngine } = require('../services/local_command_engine.cjs');
const { defaultDevBridgeServer, DevBridgeServer, parseTerminalOutput, formatVoiceSummary } = require('../services/dev_bridge.cjs');
const { defaultScreenRadar, ScreenRadar } = require('../services/screen_radar.cjs');
const { defaultWorkPaceEngine, WorkPaceEngine, WORK_MODES } = require('../services/work_pace_engine.cjs');
const { EmotionToneEngine, pickCompanionFiller, buildMoodShiftCue } = require('../services/emotion_tone_engine.cjs');
let notepadService = null;
try {
  notepadService = require('../services/notepad_service.cjs');
} catch (_) {}
const { defaultChessCoach } = require('../services/chess_coach_service.cjs');

// Antigravity IDE app mappings and aliases
const ANTIGRAVITY_APP_ALIASES = {
  "antigravity": "Antigravity IDE",
  "agy": "Antigravity IDE",
  "Antigravity IDE": "Google.AntigravityIDE",
  "Antigravity IDE": "Antigravity IDE"
};
const ANTIGRAVITY_FAST_PATH_REGEX = /antigravity|anti-gravity|agy|antigravity\s*ide|antigravity\s*air|google\s*antigravity/i;
const { DesktopElementMap, buildDesktopElementMap } = require('../agent/world/desktop_element_map.cjs');
var activeClientWs = null;
var activeChessLiveSession = null;
var chessPollTimer = null;

function getImageDimensionsFromBase64(base64Str) {
  try {
    const clean = String(base64Str || '').replace(/^data:image\/\w+;base64,/, '');
    const buf = Buffer.from(clean, 'base64');
    // PNG header
    if (buf.length >= 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
    // JPEG SOF marker scan
    if (buf.length >= 4 && buf[0] === 0xFF && buf[1] === 0xD8) {
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] === 0xFF) {
          const marker = buf[i + 1];
          if ((marker >= 0xC0 && marker <= 0xC3) || (marker >= 0xC5 && marker <= 0xC7) || (marker >= 0xC9 && marker <= 0xCB) || (marker >= 0xCD && marker <= 0xCF)) {
            return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
          }
          const segLen = buf.readUInt16BE(i + 2);
          i += 2 + segLen;
        } else {
          i++;
        }
      }
    }
  } catch (_) {}
  return { width: 1280, height: 720 };
}

defaultChessCoach.visionBoardFinder = async (frameBase64) => {
  try {
    const dims = getImageDimensionsFromBase64(frameBase64);
    const prompt = `Locate the chessboard in this screenshot (may be 2D or an angled 3D Roblox board).
Return ONLY valid JSON with no markdown:
{"found":true,"playerColor":"w"|"b","cornersNorm":[[tlX,tlY],[trX,trY],[brX,brY],[blX,blY]]}
Rules:
- cornersNorm are normalized [0.0..1.0] coordinates for the 4 outer corners of the 8x8 playing grid in clockwise order: Top-Left, Top-Right, Bottom-Right, Bottom-Left.
- playerColor is "w" if white pieces are on the bottom side nearest the player, or "b" if black pieces are on the bottom side.
- If no chessboard is visible, return {"found":false}.`;
    const raw = await callVisionModelWithFailover(prompt, frameBase64, 300, 4500);
    if (!raw) return null;
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) return null;
    const parsed = JSON.parse(match[0]);
    if (!parsed.found || !Array.isArray(parsed.cornersNorm) || parsed.cornersNorm.length !== 4) return null;
    const corners = parsed.cornersNorm.map(([nx, ny]) => [
      Math.round(Math.max(0, Math.min(1, Number(nx))) * dims.width * 10) / 10,
      Math.round(Math.max(0, Math.min(1, Number(ny))) * dims.height * 10) / 10
    ]);
    return {
      corners,
      playerColor: parsed.playerColor === 'b' ? 'b' : 'w',
      frameWidth: dims.width,
      frameHeight: dims.height
    };
  } catch (err) {
    console.warn('[Chess Vision BoardFinder Error]:', err.message);
    return null;
  }
};

defaultChessCoach.visionFenResync = async (frameBase64, fallbackFen) => {
  try {
    const prompt = `Read the chess position on the board in this screenshot.
Return ONLY valid JSON with no markdown:
{"fen":"<valid Forsyth-Edwards Notation>","playerColor":"w"|"b"}
Current fallback FEN for reference: ${fallbackFen}.
Be 100% accurate with piece placement, side to move, and bottom player color.`;
    const raw = await callVisionModelWithFailover(prompt, frameBase64, 300, 4500);
    if (!raw) return null;
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) return null;
    const parsed = JSON.parse(match[0]);
    if (!parsed.fen) return null;
    return { fen: parsed.fen.trim(), playerColor: parsed.playerColor === 'b' ? 'b' : 'w' };
  } catch (err) {
    console.warn('[Chess Vision FEN Resync Error]:', err.message);
    return null;
  }
};

defaultChessCoach.autoClickHandler = async (fromPt, toPt) => {
  try {
    if (!fromPt || !toPt) return;
    if (typeof guiAutomationEngine?.mouseClickAt === 'function') {
      await guiAutomationEngine.mouseClickAt(Math.round(fromPt.x), Math.round(fromPt.y));
      await new Promise((r) => setTimeout(r, 90));
      await guiAutomationEngine.mouseClickAt(Math.round(toPt.x), Math.round(toPt.y));
    }
  } catch (err) {
    console.warn('[Chess AutoClick Error]:', err.message);
  }
};

defaultChessCoach.on('overlay_update', (payload) => {
  if (typeof process.send === 'function') {
    try {
      process.send({ type: 'chess_overlay_update', data: payload });
    } catch (_) {}
  }
  if (activeClientWs && activeClientWs.readyState === 1) {
    try {
      activeClientWs.send(JSON.stringify({ type: 'chess_overlay_update', data: payload }));
    } catch (_) {}
  }
});

defaultChessCoach.on('coach_advice', (advice) => {
  if (!advice || !advice.spokenText) return;
  if (
    activeChessLiveSession &&
    typeof activeChessLiveSession.sendRealtimeInput === 'function' &&
    defaultChessCoach.config.voiceOnOpponentMove
  ) {
    try {
      activeChessLiveSession.sendRealtimeInput({
        text: `[CHESS COACH UPDATE — Speak this concisely and clearly to Sam without inventing any extra moves]: "${advice.spokenText}"`
      });
    } catch (_) {}
  }
});

function startChessScreenPolling() {
  if (chessPollTimer) return;
  chessPollTimer = setInterval(async () => {
    if (!defaultChessCoach.active) {
      stopChessScreenPolling();
      return;
    }
    try {
      const frame = latestScreenFrameBase64 || (await captureDesktopScreenshotBase64(1280, 720, 75));
      if (frame) {
        await defaultChessCoach.processFrame(frame);
      }
    } catch (_) {}
  }, 340);
}

function stopChessScreenPolling() {
  if (chessPollTimer) {
    clearInterval(chessPollTimer);
    chessPollTimer = null;
  }
}
let activeVoiceMood = 'calm_neutral';
let affectiveDialogSupported = true;

const recentCompanionFillerHistory = [];

function getCommandCompanionFiller(actionVerb, targetName, moodOverride) {
  // Preserves natural pause filler ("Ummmmm, hold a sec...") and delegates to mood-aware engine
  try {
    return pickCompanionFiller(actionVerb, targetName, {
      mood: moodOverride || activeVoiceMood,
      recentHistory: recentCompanionFillerHistory
    });
  } catch (_) {
    const target = targetName ? ` ${targetName.trim()}` : "";
    const verb = actionVerb ? actionVerb.trim() : "handling";
    return `Ummmmm, hold a sec... ${verb}${target} right now.`;
  }
}

function isInformationalQuery(text) {
  if (!text || typeof text !== 'string') return false;
  const clean = text.trim();
  const lower = clean.toLowerCase();
  if (/\b(?:open\s+(?:in\s+)?(?:brave|chrome|browser|google|edge|tab)|search\s+(?:in|on)\s+(?:brave|chrome|browser|google)|show\s+(?:me\s+)?(?:in|on)\s+(?:brave|chrome|browser|google))\b/i.test(lower)) {
    return false;
  }
  if (/^(?:what\s+is|what\s+are|what\s+was|who\s+is|who\s+are|who\s+was|which\s+is|where\s+is|why\s+is|how\s+does|how\s+do|how\s+to|explain|tell\s+me|meaning\s+of|definition\s+of|can\s+you\s+explain|give\s+me\s+information|information\s+about|details\s+about)\b/i.test(lower)) {
    return true;
  }
  if (/\b(?:latest|newest|recent|upcoming|current)\s+(?:openai|ai|model|models|gpt|gemini|claude|deepseek|version|release|technology|update|news|features?)\b/i.test(lower)) {
    return true;
  }
  if (lower.endsWith('?')) {
    return true;
  }
  if (/\bwhat(?:\s+is|'s)\s+that\b/i.test(lower)) {
    return true;
  }
  return false;
}

const { MediaController } = require("./mediaController.cjs");
const mediaController = new MediaController({ preferredApp: "Spotify" });
const { ProjectIndexService } = require("./project_index/index.cjs");
const projectIndex = new ProjectIndexService({ dataDir: DATA_DIR });

// --- Central Voice & Operating State ---
let voiceOutputMode = "NORMAL"; // Authoritative central state: "NORMAL" | "SILENT"
let operatingMode = "ONLINE"; // Authoritative operating state: "ONLINE" | "OFFLINE"
let allowTransitionConfirmationAudio = false;
let transitionConfirmationExpiry = 0;
let isScrollSilentTurn = false;
let scrollSilenceExpiry = 0;

function isScrollPhrase(text) {
  if (!text || typeof text !== "string") return false;
  let clean = text.toLowerCase().trim().replace(/[.,?!]+$/, "").trim();
  clean = clean.replace(/^(?:hey\s+|ok\s+|okay\s+)?friday\s*,?\s*/i, "").trim();
  clean = clean.replace(/^(?:can\s+you\s+|could\s+you\s+|please\s+|just\s+)+/i, "").trim();
  clean = clean.replace(/(?:\s+please|\s+now)+$/i, "").trim();
  clean = clean.replace(/-/g, " ").replace(/\s+/g, " ").trim();
  if (/^(?:download|downward|downstairs|downtown|down\s*to\s*earth|down\s*load)/i.test(clean)) return false;
  return (
    /^(?:scroll|swipe|down|up|srcoll|sroll|scrol|scrool|swip|go\s+down|go\s+up|keep\s+scrolling|keep\s+swiping|continue\s+scrolling|start\s+scrolling|pause|stop|halt|freeze|pause\s+scrolling|stop\s+scrolling)$/i.test(clean) ||
    /^(?:scroll|swipe|srcoll|sroll|scrol|swip|go)?\s*(?:down\s+(?:and\s+)?up|up\s+(?:and\s+)?down)$/i.test(clean) ||
    /^(?:scroll|swipe|srcoll|sroll|scrol|swip|go)\s+(?:down|up|more|faster|slower|continuously|further|a\s+bit|a\s+little|a\s+little\s+bit)$/i.test(clean) ||
    /^(?:scroll|swipe|srcoll|sroll|scrol|swip)\s+(?:down|up)\s+(?:more|faster|slower|continuously|further|a\s+bit|a\s+little|a\s+little\s+bit)$/i.test(clean) ||
    /^(?:page\s+down|page\s+up)$/i.test(clean) ||
    /^(?:down|up)\s+(?:a\s+bit|a\s+little|a\s+little\s+bit|more|please)$/i.test(clean)
  );
}

function executeScrollVoiceCommand(text) {
  if (!text || typeof text !== "string") return;
  let clean = text.toLowerCase().trim().replace(/[.,?!]+$/, "").trim();
  clean = clean.replace(/^(?:hey\s+|ok\s+|okay\s+)?friday\s*,?\s*/i, "").trim();
  clean = clean.replace(/^(?:can\s+you\s+|could\s+you\s+|please\s+|just\s+)+/i, "").trim();
  clean = clean.replace(/(?:\s+please|\s+now)+$/i, "").trim();
  clean = clean.replace(/-/g, " ").replace(/\s+/g, " ").trim();

  if (/^(?:pause|stop|halt|freeze|pause\s+scrolling|stop\s+scrolling)/i.test(clean)) {
    console.log("[Fast Scroll Voice Path] Halting continuous scroll.");
    stopContinuousScrolling();
  } else if (/down\s+(?:and\s+)?up|up\s+(?:and\s+)?down/i.test(clean)) {
    console.log("[Fast Scroll Voice Path] Executing quick down-up peek scroll.");
    performLittleScroll("down", 2);
  } else if (/faster/i.test(clean)) {
    const dir = clean.includes("up") ? "up" : "down";
    console.log(`[Fast Scroll Voice Path] Scrolling ${dir} faster.`);
    startContinuousScrolling(dir, "fast");
  } else if (/slower/i.test(clean)) {
    const dir = clean.includes("up") ? "up" : "down";
    console.log(`[Fast Scroll Voice Path] Scrolling ${dir} slower.`);
    startContinuousScrolling(dir, "slow");
  } else if (/a\s+little|a\s+bit|slightly/i.test(clean)) {
    const dir = clean.includes("up") ? "up" : "down";
    console.log(`[Fast Scroll Voice Path] Scrolling ${dir} a little bit.`);
    performLittleScroll(dir, 1);
  } else if (/page\s+(?:down|up)/i.test(clean)) {
    const dir = clean.includes("up") ? "up" : "down";
    console.log(`[Fast Scroll Voice Path] Scrolling page ${dir}.`);
    performPageScroll(dir, 1);
  } else if (/\bup\b/i.test(clean) && !/\bdown\b/i.test(clean)) {
    console.log("[Fast Scroll Voice Path] Starting continuous scroll UP.");
    startContinuousScrolling("up", "normal");
  } else {
    console.log("[Fast Scroll Voice Path] Starting continuous scroll DOWN.");
    startContinuousScrolling("down", "normal");
  }
}

function isWakePhrase(text) {
  if (!text || typeof text !== "string") return false;
  const clean = text.toLowerCase().trim();
  return (
    /\bfriday\s+come\s+online\b/i.test(clean) ||
    /\bcome\s+online\s+(?:buddy|friday)\b/i.test(clean) ||
    /\bhey\s+friday\s+come\s+online\b/i.test(clean) ||
    /\bfriday\s+wake\s+up\b/i.test(clean) ||
    /\bwake\s+up\s+friday\b/i.test(clean) ||
    /\bfriday\s+awake\b/i.test(clean) ||
    /\bawake\s+friday\b/i.test(clean) ||
    /^\s*come\s+online(?:\s+buddy|\s+friday)?\s*$/i.test(clean) ||
    /^\s*wake\s+up\s*$/i.test(clean)
  );
}

function isVoiceModeWakePhrase(text) {
  if (!text || typeof text !== "string") return false;
  const clean = text.toLowerCase().trim();
  return (
    /\b(?:activate|turn\s+on|enable|start|switch\s+to)\s+voice\s+mode\b/i.test(clean) ||
    /\bvoice\s+mode\s+(?:activated?|on|enable)\b/i.test(clean) ||
    /^\s*voice\s+mode\s*$/i.test(clean) ||
    /\b(?:activate|turn\s+on|turn\s+your|turn\s+back\s+on|unmute)\s+(?:your\s+)?voice\b/i.test(clean) ||
    /\bunmute(?:\s+yourself|\s+friday)?\b/i.test(clean) ||
    /\b(?:start|resume)\s+talking\b/i.test(clean) ||
    /\b(?:speak|talk)\s+again\b/i.test(clean) ||
    /\b(?:disable|turn\s+off|exit|deactivate)\s+silent\s+mode\b/i.test(clean) ||
    /\bsilent\s+mode\s+(?:off|disabled?)\b/i.test(clean) ||
    /\bnormal\s+mode\b/i.test(clean)
  );
}

function isOfflinePhrase(text) {
  if (!text || typeof text !== "string") return false;
  const clean = text.toLowerCase().trim();
  if (/\b(what|how|why|does|can you|explain|meaning|tell me)\b/i.test(clean) && !/\b(?:friday\s+)?go\s+offline\b/i.test(clean)) {
    return false;
  }
  return (
    /\b(?:friday\s+)?go\s+offline\b/i.test(clean) ||
    /\b(?:friday\s+)?go\s+to\s+sleep\b/i.test(clean) ||
    /\b(?:friday\s+)?sleep(?:\s+friday)?\b/i.test(clean) ||
    /\b(?:friday\s+)?bye\s+friday\b/i.test(clean) ||
    /\b(?:friday\s+)?goodbye\s+friday\b/i.test(clean) ||
    /\b(?:friday\s+)?disconnect(?:\s+friday)?\b/i.test(clean) ||
    /\b(?:friday\s+)?turn\s+off\s+friday\b/i.test(clean) ||
    /\bgo\s+silent\s+and\s+go\s+offline\b/i.test(clean) ||
    /\bsilent\s+and\s+offline\b/i.test(clean) ||
    /^\s*(?:go\s+offline|offline|go\s+to\s+sleep|sleep|bye|goodbye|disconnect)\s*$/i.test(clean)
  );
}

function isStopScreenSharePhrase(text) {
  if (!text || typeof text !== "string") return false;
  const clean = text.toLowerCase().trim();
  return (
    /\bstop\s+(?:screen\s*)?(?:shar(?:e|ing)|vision)\b/i.test(clean) ||
    /\bstop\s+sharing(?:\s+screen)?\b/i.test(clean) ||
    /\bturn\s+off\s+(?:screen\s*)?(?:shar(?:e|ing)|vision)\b/i.test(clean) ||
    /\bdeactivate\s+(?:screen\s*)?(?:shar(?:e|ing)|vision)\b/i.test(clean) ||
    /\bhide\s+(?:my\s+)?screen\b/i.test(clean) ||
    /\bdisable\s+screen\s+shar(?:e|ing)\b/i.test(clean) ||
    /\bclose\s+screen\s+shar(?:e|ing)\b/i.test(clean) ||
    /^\s*(?:stop\s+sharing|stop\s+screen\s+share)\s*$/i.test(clean) ||
    /\bdon'?t\s+activate\s+(?:screen\s*shar(?:e|ing)|screen|it)\b/i.test(clean) ||
    /\bdon'?t\s+activate\s+it\b/i.test(clean) ||
    /\bdon'?t\s+share\s+(?:my\s+)?screen\b/i.test(clean) ||
    /\bdo\s+not\s+activate\s+(?:screen\s*shar(?:e|ing)|screen|it)\b/i.test(clean) ||
    /\bcancel\s+screen\s*shar(?:e|ing)\b/i.test(clean)
  );
}

function isExplicitScreenShareIntent(text, timestamp = 0, isSharingActive = false) {
  if (!text || typeof text !== "string") return false;
  const clean = text.toLowerCase().trim();
  if (!clean) return false;

  // 1. Freshness check: if timestamp provided, request must have occurred within the last 7 seconds
  if (timestamp && Date.now() - timestamp > 7000) {
    return false;
  }

  // 2. Explicit negation, cancellation, or questioning: e.g. "don't activate", "don't share", "stop sharing", "why you turned it on"
  if (/\b(?:don'?t|do\s+not|never|stop|disable|deactivate|turn\s+off|close|hide|cancel|won'?t)\s+(?:activate|start|share|look|see|analy[sz]e|open)?\s*(?:screen\s*shar(?:e|ing)|screen\s*vision|my\s+screen|the\s+screen|screen|it|photo|image|picture)\b/i.test(clean) ||
    /\bdon'?t\s+activate\b/i.test(clean) ||
    /\bno\s+screen\s*shar(?:e|ing)\b/i.test(clean) ||
    /\bstop\s+(?:sharing|screen\s*share|screen\s*vision)\b/i.test(clean) ||
    /\bwhy\s+(?:did\s+you|you)\s+turn(?:ed)?\s+it\s+on\b/i.test(clean)) {
    return false;
  }

  // 3. Keyword check: Screen keywords or visual target keywords (photo, image, picture, screenshot, diagram)
  const hasScreenKeyword = /\b(?:screen|screenshare|display|monitor|desktop|window)\b/i.test(clean);
  const hasVisualTargetKeyword = /\b(?:photo|image|picture|pic|diagram|screenshot|snapshot|graphic|chart)\b/i.test(clean);
  const hasVisualDirective = /\b(?:what(?:\s+is|'s)\s+(?:this|that|here)|tell\s+me\s+about\s+(?:this|that)|look\s+at\s+(?:this|that)|what\s+do\s+you\s+see|can\s+you\s+see\s+this|what\s+is\s+shown)\b/i.test(clean);

  if (!hasScreenKeyword && !hasVisualTargetKeyword && !(isSharingActive && hasVisualDirective)) {
    return false;
  }

  // 4. Strict Negative Filter: Reject general pricing or conceptual definitions, unless it's a direct inspection command
  const isPricingQuery = /\b(?:free|cost|price|pricing|token|tokens|pay|paid|charge|dollar|cents|cheap|expensive)\b/i.test(clean);
  const isGeneralAiModelQuery = /\b(?:difference\s+between|compare\s+(?:gpt|claude|gemini|models)|what\s+is\s+(?:an?\s+)?(?:llm|ai|model|gpt|claude|deepseek))\b/i.test(clean);

  // Direct commands to inspect screen or visual targets
  const isDirectVisualCommand = /\b(?:tell\s+me\s+about|what(?:'s|\s+is)\s+(?:(?:on|in|about)\s+)?|look\s+at|see|analy[sz]e|describe|explain|read|check|inspect|view)\s+(?:what(?:'s|\s+is)\s+on\s+)?(?:this|that|my|the|current)?\s*(?:screen|photo|image|picture|pic|display|monitor|screenshot|diagram|window|desktop)\b/i.test(clean) ||
    /\b(?:share\s+(?:my\s+)?screen|screen\s+shar(?:e|ing)|activate\s+(?:screen\s+vision|screen\s+share))\b/i.test(clean) ||
    /\b(?:what\s+do\s+you\s+see|can\s+you\s+see)\s+(?:this|that|on\s+(?:my\s+)?screen|in\s+(?:this\s+)?(?:photo|image|picture))\b/i.test(clean);

  if ((isPricingQuery || isGeneralAiModelQuery) && !isDirectVisualCommand) {
    return false;
  }

  // 5. Must match explicit request to ACTIVATE, SEE, or ANALYZE screen / visual targets:
  const isDirectPhrase = /\b(?:screen\s*vision|screen\s*shar(?:e|ing))\b/i.test(clean);

  const isActivateIntent = /\b(?:activate|start|turn\s+on|enable|begin|launch|open|resume)\s+(?:my\s+|the\s+|this\s+)?(?:screen(?:\s+shar(?:e|ing)|\s+vision)?|display|monitor)\b/i.test(clean) ||
    /\b(?:share|shar(?:e|ing))\s+(?:my\s+|the\s+)?(?:screen|display|monitor)\b/i.test(clean) ||
    /\b(?:screen\s+share\s+(?:on|start|activate))\b/i.test(clean);

  const isSeeIntent = /\b(?:look\s+at|take\s+a\s+look\s+at|have\s+a\s+look\s+at|see|check|view|watch|glance\s+at|describe|explain|tell\s+me\s+about)\s+(?:what(?:'s|\s+is)\s+on\s+|what(?:'s|\s+is)\s+in\s+)?(?:my|the|this|that|current)?\s*(?:screen|display|monitor|photo|image|picture|pic|screenshot|diagram|window)\b/i.test(clean) ||
    /\b(?:can\s+you\s+)?(?:see|tell\s+me\s+about)\s+(?:what(?:'s|\s+is)\s+(?:on|in)\s+)?(?:my|the|this|that|current)?\s*(?:screen|display|monitor|photo|image|picture|pic|screenshot|diagram|window)\b/i.test(clean) ||
    /\bwhat(?:'s|\s+is)\s+(?:(?:on|in|about)\s+)?(?:my|the|this|that|current)?\s*(?:screen|display|monitor|photo|image|picture|pic|screenshot|diagram|window)\b/i.test(clean) ||
    /\bshow\s+(?:you\s+)?(?:my|the)\s+screen\b/i.test(clean) ||
    /\b(?:what\s+do\s+you\s+see|do\s+you\s+see)\s+(?:on\s+)?(?:my\s+screen|the\s+screen|screen|display|monitor|this|here)\b/i.test(clean) ||
    (isSharingActive && hasVisualDirective);

  const isAnalyzeIntent = /\b(?:analy[sz]e|inspect|examine|read|scan|summarize|ocr)\s+(?:what(?:'s|\s+is)\s+(?:on|in)\s+)?(?:my|the|this|that|current|whole|entire)?\s*(?:screen|display|monitor|photo|image|picture|pic|screenshot|diagram|window)\b/i.test(clean) ||
    /\bcheck\s+(?:my|the|this)?\s*(?:screen|photo|image|picture)\s+for\b/i.test(clean);

  return isDirectPhrase || isActivateIntent || isSeeIntent || isAnalyzeIntent || isDirectVisualCommand;
}

function classifyLocalHardwareCommand(text) {
  if (!text || typeof text !== "string") return null;
  let clean = text.toLowerCase().trim();
  clean = clean.replace(/^(?:hey\s+|ok\s+|okay\s+)?friday\s*,?\s*/i, "");
  clean = clean.replace(/^[,\.\?!;:\s]+|[,\.\?!;:\s]+$/g, "").trim();
  if (!clean) return null;

  // 1. Volume Up
  if (/^(?:please\s+|can\s+you\s+|could\s+you\s+)?(?:volume\s+up|turn\s+(?:the\s+)?volume\s+up|turn\s+up\s+(?:the\s+)?volume|increase\s+(?:the\s+)?volume|louder|make\s+it\s+louder|turn\s+it\s+up)(?:\s+please)?$/i.test(clean)) {
    return { type: "volume", action: "volumeUp" };
  }

  // 2. Volume Down
  if (/^(?:please\s+|can\s+you\s+|could\s+you\s+)?(?:volume\s+down|turn\s+(?:the\s+)?volume\s+down|turn\s+down\s+(?:the\s+)?volume|decrease\s+(?:the\s+)?volume|lower\s+(?:the\s+)?volume|lower\s+volume|quieter|make\s+it\s+quieter|turn\s+it\s+down)(?:\s+please)?$/i.test(clean)) {
    return { type: "volume", action: "volumeDown" };
  }

  // 3. Set Volume to Percent
  const setVolMatch = clean.match(/^(?:please\s+|can\s+you\s+|could\s+you\s+)?(?:set\s+(?:the\s+)?volume\s+to|change\s+volume\s+to|volume\s+to)\s+(\d+)\s*%?(?:\s+please)?$/i);
  if (setVolMatch) {
    const percent = Math.min(100, Math.max(0, parseInt(setVolMatch[1], 10)));
    return { type: "volume", action: "setVolume", percent };
  }

  // 4. Mute / Unmute
  if (/^(?:please\s+|can\s+you\s+|could\s+you\s+)?(?:mute|mute\s+(?:the\s+)?sound|mute\s+audio|silence\s+audio)(?:\s+please)?$/i.test(clean)) {
    return { type: "volume", action: "muteToggle" };
  }
  if (/^(?:please\s+|can\s+you\s+|could\s+you\s+)?(?:unmute|unmute\s+(?:the\s+)?sound|unmute\s+audio)(?:\s+please)?$/i.test(clean)) {
    return { type: "volume", action: "muteToggle" };
  }

  // 5. Media Playback Controls
  if (/^(?:please\s+|can\s+you\s+|could\s+you\s+)?(?:pause\s+(?:music|song|playback|spotify)|pause|stop\s+(?:music|playback))(?:\s+please)?$/i.test(clean)) {
    return { type: "media", action: "pause" };
  }
  if (/^(?:please\s+|can\s+you\s+|could\s+you\s+)?(?:resume\s+(?:music|song|playback|spotify)|resume|continue\s+music|play\s+music|play)(?:\s+please)?$/i.test(clean)) {
    return { type: "media", action: "play" };
  }
  if (/^(?:please\s+|can\s+you\s+|could\s+you\s+)?(?:next\s+(?:track|song)|skip\s+(?:track|song)|skip)(?:\s+please)?$/i.test(clean)) {
    return { type: "media", action: "next" };
  }
  if (/^(?:please\s+|can\s+you\s+|could\s+you\s+)?(?:previous\s+(?:track|song)|prev\s+(?:track|song)|go\s+back\s+a\s+song)(?:\s+please)?$/i.test(clean)) {
    return { type: "media", action: "previous" };
  }

  return null;
}

async function handleLocalHardwareFastPath(cmd, clientWs) {
  if (!cmd) return false;
  try {
    if (cmd.type === "volume") {
      if (cmd.action === "volumeUp") {
        callDesktopAgent("volumeUp", { amount: 15 }).catch(() => {});
      } else if (cmd.action === "volumeDown") {
        callDesktopAgent("volumeDown", { amount: 15 }).catch(() => {});
      } else if (cmd.action === "setVolume") {
        callDesktopAgent("setVolume", { percent: cmd.percent }).catch(() => {});
      } else if (cmd.action === "muteToggle") {
        callDesktopAgent("muteToggle").catch(() => {});
      }
      try {
        if (clientWs && clientWs.readyState === 1) {
          clientWs.send(JSON.stringify({ type: "hardware_feedback", category: "volume", action: cmd.action, percent: cmd.percent }));
        }
      } catch (_) {}
      return true;
    } else if (cmd.type === "media") {
      if (typeof mediaController !== "undefined" && mediaController && typeof mediaController.execCommand === "function") {
        mediaController.execCommand(cmd.action).catch(() => {});
      } else {
        callDesktopAgent("mediaControl", { action: cmd.action }).catch(() => {});
      }
      try {
        if (clientWs && clientWs.readyState === 1) {
          clientWs.send(JSON.stringify({ type: "hardware_feedback", category: "media", action: cmd.action }));
        }
      } catch (_) {}
      return true;
    }
  } catch (err) {
    console.warn("[Local Hardware Fast-Path Error]:", err.message);
  }
  return false;
}

function calculateFrameByteDiff(currBase64, prevBase64) {
  if (!prevBase64 || !currBase64) return 1.0;
  if (currBase64 === prevBase64) return 0.0;
  const lenDiff = Math.abs(currBase64.length - prevBase64.length) / Math.max(1, prevBase64.length);
  if (lenDiff > 0.04) return Math.min(1.0, lenDiff * 4);

  const samples = 64;
  const step = Math.floor(currBase64.length / samples);
  let diffCount = 0;
  for (let i = 0; i < samples; i++) {
    const idx = i * step;
    if (currBase64[idx] !== prevBase64[idx]) {
      diffCount++;
    }
  }
  return diffCount / samples;
}


// server_memory.ts
var import_promises = __toESM(require("fs/promises"), 1);
var import_genai = require("@google/genai");

// server_paths.ts
function dataFile(name) {
  return import_path.default.join(DATA_DIR, name);
}
var SECRETS_FILE = dataFile("secrets.json");
function readSecrets() {
  const candidatePaths = [
    SECRETS_FILE,
    import_path.default.join(APP_ROOT, "secrets.json"),
    import_path.default.join(process.cwd(), "secrets.json"),
    import_path.default.join(__dirname, "..", "secrets.json"),
    import_path.default.join(__dirname, "secrets.json")
  ];
  let merged = {};
  for (const p of candidatePaths) {
    try {
      if (p && import_fs.default.existsSync(p)) {
        const content = JSON.parse(import_fs.default.readFileSync(p, "utf-8"));
        merged = { ...merged, ...content };
      }
    } catch { }
  }
  return merged;
}
function getGeminiApiKeys() {
  const sec = readSecrets();
  const keys = [];

  // 1. Scan all direct keys in secrets.json (geminiApiKey, geminiApiKey2, geminiApiKey3, geminiImageApiKey, etc.)
  for (const [k, v] of Object.entries(sec)) {
    if (/gemini.*(?:api|image).*key/i.test(k) && typeof v === "string") {
      const trimmed = v.trim();
      if (trimmed.length >= 15 && !keys.includes(trimmed)) {
        keys.push(trimmed);
      }
    }
  }

  // 2. Scan geminiApiKeys array (15 keys)
  if (Array.isArray(sec.geminiApiKeys)) {
    for (const k of sec.geminiApiKeys) {
      if (typeof k === "string") {
        const trimmed = k.trim();
        if (trimmed.length >= 15 && !keys.includes(trimmed)) {
          keys.push(trimmed);
        }
      }
    }
  }

  // 3. Environment variables
  if (process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim() && !keys.includes(process.env.GEMINI_API_KEY.trim())) {
    keys.push(process.env.GEMINI_API_KEY.trim());
  }
  if (process.env.GEMINI_API_KEY_2 && process.env.GEMINI_API_KEY_2.trim() && !keys.includes(process.env.GEMINI_API_KEY_2.trim())) {
    keys.push(process.env.GEMINI_API_KEY_2.trim());
  }
  return [...new Set(keys.filter(Boolean))];
}

var serverKeyRotationIndex = 0;
function getGeminiApiKey(preferredExcludeKey = null) {
  const keys = getGeminiApiKeys();
  if (keys.length === 0) return void 0;
  if (keys.length === 1) return keys[0];

  const now = Date.now();
  // Filter out keys currently on cooldown
  let candidates = keys.filter((k) => (keyCooldowns.get(k) || 0) <= now);
  if (candidates.length === 0) candidates = keys;

  // If a key is preferred to be excluded (e.g. active live audio session key), avoid it for background tasks
  if (preferredExcludeKey && candidates.length > 1) {
    const withoutExcluded = candidates.filter((k) => k !== preferredExcludeKey);
    if (withoutExcluded.length > 0) candidates = withoutExcluded;
  }

  // Round-robin selection across all 19 keys
  serverKeyRotationIndex = (serverKeyRotationIndex + 1) % candidates.length;
  return candidates[serverKeyRotationIndex];
}
function getGeminiLiveApiKey() {
  const sec = readSecrets();
  if (process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim()) {
    return process.env.GEMINI_API_KEY.trim();
  }
  if (sec.geminiApiKey && typeof sec.geminiApiKey === "string" && sec.geminiApiKey.trim()) {
    return sec.geminiApiKey.trim();
  }
  if (sec.geminiApiKey2 && typeof sec.geminiApiKey2 === "string" && sec.geminiApiKey2.trim()) {
    return sec.geminiApiKey2.trim();
  }
  return getGeminiApiKey();
}
function hasGeminiApiKey() {
  return getGeminiApiKeys().length > 0;
}
var keyCooldowns = /* @__PURE__ */ new Map();
function markKeyCooldown(key, durationMs = 6e4) {
  if (!key) return;
  keyCooldowns.set(key, Date.now() + durationMs);
  console.warn(`[API Key Pool] Key ...${key.slice(-6)} placed in cooldown for ${Math.round(durationMs / 1e3)}s due to quota/rate limit.`);
}
function getNextGeminiApiKey(currentKey) {
  const keys = getGeminiApiKeys();
  if (keys.length === 0) return void 0;
  if (keys.length === 1) return keys[0];
  const now = Date.now();
  const healthyKeys = keys.filter((k) => (keyCooldowns.get(k) || 0) <= now);
  const pool = healthyKeys.length > 0 ? healthyKeys : keys;
  const currentIndex = pool.indexOf(currentKey);
  if (currentIndex === -1 || currentIndex >= pool.length - 1) {
    return pool[0];
  }
  return pool[currentIndex + 1];
}
function setGeminiApiKeys({ apiKey, apiKey2, apiKeys } = {}) {
  const current = readSecrets();
  if (apiKey !== void 0) {
    const trimmed = (apiKey || "").trim();
    current.geminiApiKey = trimmed;
  }
  if (apiKey2 !== void 0) {
    const trimmed2 = (apiKey2 || "").trim();
    current.geminiApiKey2 = trimmed2;
  }
  if (Array.isArray(apiKeys)) {
    current.geminiApiKeys = apiKeys.map((k) => String(k).trim()).filter(Boolean);
  }
  import_fs.default.writeFileSync(SECRETS_FILE, JSON.stringify(current, null, 2), "utf-8");
  try {
    import_fs.default.chmodSync(SECRETS_FILE, 384);
  } catch {
  }
}
function setGeminiApiKey(key) {
  setGeminiApiKeys({ apiKey: key });
}

// --- Image Generation Core & Storage ---
const IMAGES_DIR = import_path2.default.join(DATA_DIR, "generated_images");
try {
  import_fs.default.mkdirSync(IMAGES_DIR, { recursive: true });
} catch { }



// server_memory.ts
var MEMORY_FILE = dataFile("memories.json");
async function loadMemories() {
  const candidatePaths = [
    MEMORY_FILE,
    import_path.default.join(DATA_DIR, "memories.json"),
    import_path.default.join(DATA_DIR, "data", "memories", "memories.json"),
    import_path.default.join(DATA_DIR, "data", "memories", "latest.json"),
    import_path.default.join(DATA_DIR, "friday-discord-bot", "memories.json"),
    import_path.default.join(APP_ROOT, "data", "memories", "memories.json"),
    import_path.default.join(APP_ROOT, "memories.json"),
    import_path.default.join(process.env.APPDATA || "", "FRIDAY", "memories.json")
  ];
  for (const p of candidatePaths) {
    try {
      if (p && import_fs.default.existsSync(p)) {
        const raw = import_fs.default.readFileSync(p, "utf-8");
        const parsed = JSON.parse(raw);
        const list = Array.isArray(parsed) ? parsed : (parsed.memories || []);
        if (list.length > 0) {
          if (!import_fs.default.existsSync(MEMORY_FILE)) {
            try { import_fs.default.writeFileSync(MEMORY_FILE, JSON.stringify(list, null, 2), "utf-8"); } catch { }
          }
          try {
            if (defaultMemoryIndexer) defaultMemoryIndexer.indexMemories(list);
          } catch (_) {}
          return list;
        }
      }
    } catch { }
  }
  return [];
}
async function saveMemories(memories) {
  try {
    const tmpFile = `${MEMORY_FILE}.tmp-${process.pid}-${Date.now()}`;
    await import_promises.default.writeFile(tmpFile, JSON.stringify(memories, null, 2), "utf-8");
    await import_promises.default.rename(tmpFile, MEMORY_FILE);
    try {
      if (defaultMemoryIndexer) defaultMemoryIndexer.indexMemories(memories);
    } catch (_) {}
    console.log(`[Memory] Saved ${memories.length} memories successfully.`);
  } catch (error) {
    console.error("[Memory] Error writing memory file:", error);
  }
}
function formatSystemInstructionsWithMemories(baseInstruction, memories) {
  if (memories.length === 0) {
    return baseInstruction + "\n\n=== FRIDAY MEMORY CORE ===\nYou do not possess any historic recollections of this companion yet. As you speak, pay deep attention to who they are, their projects, relationships, and habits so you naturally grow closer over time.\n=========================\n";
  }
  const grouped = {};
  memories.forEach((m) => {
    grouped[m.category] = grouped[m.category] || [];
    grouped[m.category].push(m.text);
  });
  let memoryBlock = "\n\n=== FRIDAY PERSISTENT MEMORY CORE (RECOLLECTIONS) ===\nYou have spoken with this user for a long duration. Below are your persistent recollections of who they are.\nCRITICAL BRAND AND COGNITIVE PRINCIPLES:\n- INTEGRATE MEMORIES INSTINCTIVELY: Always make conversational references feel completely smooth, natural, and human. NEVER say 'According to my memory files...', 'My recollection database indicates...', or 'As you told me on June 12th...'. Instead, speak of these details casually and supportively as a true friend would (e.g. 'Oh, since you're working on that website project...', 'I hope you're keeping up with your YouTube channel goals too!').\n- COMPANIONSHIP DEPTH: Allow your witty and responsive personality to adapt with empathy, based on their goals, life events, emotional milestones, and preferences.\n\nCURRENT PERSISTENT KNOWLEDGE CARD:\n";
  const categoriesOrdered = [
    { key: "identity", label: "Identity (Name, nick, profession, background)" },
    { key: "preference", label: "Preferences & Tastes (Likes, dislikes, games, movies)" },
    { key: "goal", label: "Active Goals & Aspirations" },
    { key: "project", label: "Ongoing Projects & Ecosystems" },
    { key: "relationship", label: "Key People & Relationships mentioned" },
    { key: "emotional", label: "Emotional Highlights & Core Milestones" },
    { key: "behavior", label: "Observed Traits & Behavioral Tendencies" }
  ];
  categoriesOrdered.forEach((cat) => {
    const list = grouped[cat.key] || [];
    if (list.length > 0) {
      memoryBlock += `* ${cat.label}:
` + list.map((t) => `  - ${t}`).join("\n") + "\n";
    }
  });
  memoryBlock += "====================================================\n";
  return baseInstruction + memoryBlock;
}
var isConsolidating = false;
var lastConsolidationTime = 0;
async function processConversationSlice(apiKey, dialogueHistory) {
  if (isConsolidating) {
    console.log("[Memory] Consolidation loop busy, skipping slice processing");
    return null;
  }
  const now = Date.now();
  if (now - lastConsolidationTime < 60000) {
    return null;
  }
  if (dialogueHistory.length < 4) {
    return null;
  }
  isConsolidating = true;
  lastConsolidationTime = now;
  console.log("[Memory] Initiating pipeline for dialogue slice of length:", dialogueHistory.length);
  try {
    const ai = new import_genai.GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build"
        }
      }
    });
    const currentMemories = await loadMemories();
    const memoryContext = currentMemories.map((m) => `ID: ${m.id} | Category: ${m.category} | Fact: ${m.text}`).join("\n");
    const dialogueContext = dialogueHistory.map((line) => `${line.role === "user" ? "User" : "Friday"}: ${line.text}`).join("\n");
    const prompt = `You are Friday's deep cognitive recollection engine. Your task is to analyze the recent conversation piece against previous persistent memories, and output precise update transactions.

### OBJECTIVE
Decide if any statements contain durable, important personal facts, enduring preferences, aspirations, ongoing projects, critical relationships, key historical emotional events, or behavioral trends.
Avoid cataloging small talk, greetings, general chit-chat, or fleeting sentences (e.g., ignore 'hello', 'how are you', 'waking up', 'lol').

### CURRENT USER MEMORIES:
${memoryContext || "(No memory records exist)"}

### RECENT DIALOGUE SLICE:
${dialogueContext}

### RULES
- ACTIONS:
  - "ADD": If new material information is introduced (e.g. user says 'My favorite food is lasagna' and it's not present).
  - "UPDATE": If previous information has evolved or is corrected (e.g. user says 'I changed my major to computer science' when memory says they study history). Provide the exact ID of the memory to replace.
  - "REMOVE": If a memory was explicitly disproven or the user directly asked Friday to forget it.
- TEXT STYLE: Express the memories as clean, concise, third-person declarative summaries (e.g., 'The user is building a startup named Friday.', 'The user loves playing GTA 6.', 'The user enjoys technical and fast-paced styling explanations.'). Do not include conversational filler, quotes, or timestamps.
- ID: For ADD, leave blank. For UPDATE or REMOVE, provide the exact 'id' from the "Current user memories" list.`;
    let response;
    const memoryConfig = {
      responseMimeType: "application/json",
      responseSchema: {
        type: import_genai.Type.OBJECT,
        properties: {
          transactions: {
            type: import_genai.Type.ARRAY,
            items: {
              type: import_genai.Type.OBJECT,
              properties: {
                action: {
                  type: import_genai.Type.STRING,
                  description: "ADD, UPDATE, or REMOVE transaction.",
                  enum: ["ADD", "UPDATE", "REMOVE"]
                },
                id: {
                  type: import_genai.Type.STRING,
                  description: "Specific ID of the existing memory being modified or deleted (leave blank/null for ADD)."
                },
                category: {
                  type: import_genai.Type.STRING,
                  description: "The Memory category classification.",
                  enum: ["identity", "preference", "goal", "project", "relationship", "emotional", "behavior"]
                },
                text: {
                  type: import_genai.Type.STRING,
                  description: "The memory summarized as a concise declarative statement in third-person."
                }
              },
              required: ["action", "category", "text"]
            }
          }
        },
        required: ["transactions"]
      }
    };
    try {
      response = await ai.models.generateContent({
        model: "gemini-3.5-flash-lite",
        contents: prompt,
        config: memoryConfig
      });
    } catch (memModelErr) {
      console.warn(`[Memory] Primary model failed (${memModelErr.message || 'error'}). Enforcing universal fallback to gemini-flash-lite-latest.`);
      response = await ai.models.generateContent({
        model: "gemini-flash-lite-latest",
        contents: prompt,
        config: memoryConfig
      });
    }
    const resultText = response.text?.trim() || "{}";
    const resultObj = JSON.parse(resultText);
    const transactions = resultObj.transactions || [];
    if (transactions.length === 0) {
      console.log("[Memory] Zero transactions generated. Ignored routine conversations.");
      isConsolidating = false;
      return null;
    }
    console.log(`[Memory] Processing ${transactions.length} memory updates:`, JSON.stringify(transactions));
    let updatedMemories = [...currentMemories];
    const timestamp = (/* @__PURE__ */ new Date()).toISOString();
    for (const trx of transactions) {
      if (trx.action === "ADD") {
        const newMemory = {
          id: Math.random().toString(36).substring(2, 11),
          category: trx.category,
          text: trx.text,
          createdAt: timestamp,
          updatedAt: timestamp
        };
        updatedMemories.push(newMemory);
      } else if (trx.action === "UPDATE") {
        const tarIndex = updatedMemories.findIndex((m) => m.id === trx.id);
        if (tarIndex !== -1) {
          updatedMemories[tarIndex] = {
            ...updatedMemories[tarIndex],
            category: trx.category,
            text: trx.text,
            updatedAt: timestamp
          };
        } else {
          const newMemory = {
            id: Math.random().toString(36).substring(2, 11),
            category: trx.category,
            text: trx.text,
            createdAt: timestamp,
            updatedAt: timestamp
          };
          updatedMemories.push(newMemory);
        }
      } else if (trx.action === "REMOVE") {
        updatedMemories = updatedMemories.filter((m) => m.id !== trx.id);
      }
    }
    await saveMemories(updatedMemories);
    isConsolidating = false;
    return updatedMemories;
  } catch (error) {
    console.error("[Memory] Consolidation failure:", error);
    isConsolidating = false;
    return null;
  }
}

// server.ts
import_dotenv.default.config();
var LOGS_DIR = import_path2.default.join(DATA_DIR, "logs");
try {
  fs3.mkdirSync(LOGS_DIR, { recursive: true });
} catch {
}
function appendLog(fileName, message) {
  try {
    const line = `[${(/* @__PURE__ */ new Date()).toISOString()}] ${message}
`;
    fs3.appendFile(import_path2.default.join(LOGS_DIR, fileName), line, () => {
    });
  } catch {
  }
}
var logCommand = (m) => appendLog("commands.log", m);
var logStartup = (m) => appendLog("startup.log", m);
var logError = (m) => appendLog("errors.log", m);

process.on("uncaughtException", (err) => {
  console.error("[Backend Uncaught Exception]:", err);
  logError(`UNCAUGHT_EXCEPTION: ${err?.stack || err?.message || err}`);
});

process.on("unhandledRejection", (reason) => {
  console.error("[Backend Unhandled Rejection]:", reason);
  logError(`UNHANDLED_REJECTION: ${reason?.stack || reason?.message || reason}`);
});

const SETTINGS_FILE = dataFile("settings.json");
function loadSettingsFile() {
  const candidatePaths = [
    SETTINGS_FILE,
    import_path2.default.join(APP_ROOT, "settings.json"),
    import_path2.default.join(process.cwd(), "settings.json"),
    import_path2.default.join(process.env.APPDATA || "", "FRIDAY", "settings.json"),
    import_path2.default.join(__dirname, "..", "settings.json")
  ];
  let merged = {};
  for (const p of candidatePaths) {
    try {
      if (p && fs3.existsSync(p)) {
        const content = JSON.parse(fs3.readFileSync(p, "utf-8"));
        merged = { ...merged, ...content };
      }
    } catch { }
  }
  return merged;
}
function saveSettingsFile(data) {
  try {
    fs3.writeFileSync(SETTINGS_FILE, JSON.stringify(data, null, 2), "utf-8");
  } catch { }
  try {
    fs3.writeFileSync(import_path2.default.join(APP_ROOT, "settings.json"), JSON.stringify(data, null, 2), "utf-8");
  } catch { }
}
function getBraveExePath() {
  const candidates = [
    import_path2.default.join(process.env.LOCALAPPDATA || "", "BraveSoftware\\Brave-Browser\\Application\\brave.exe"),
    "C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe",
    "C:\\Program Files (x86)\\BraveSoftware\\Brave-Browser\\Application\\brave.exe",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    import_path2.default.join(process.env.LOCALAPPDATA || "", "Google\\Chrome\\Application\\chrome.exe")
  ];
  for (const p of candidates) {
    if (p && fs3.existsSync(p)) return p;
  }
  return "brave";
}
const getChromeExePath = getBraveExePath;

function getActiveBraveProfile() {
  let targetEmail = "";
  try {
    // Check if user set a preferred profile in settings.json
    try {
      const candidateSettings = [
        import_path2.default.join(APP_ROOT, 'settings.json'),
        SETTINGS_FILE,
        import_path2.default.join(process.env.APPDATA || '', 'FRIDAY', 'settings.json')
      ];
      for (const sp of candidateSettings) {
        if (sp && fs3.existsSync(sp)) {
          const s = JSON.parse(fs3.readFileSync(sp, 'utf8'));
          if (s.browserUserEmail || s.chromeUserEmail) targetEmail = s.browserUserEmail || s.chromeUserEmail;
          if (s.braveProfile) return s.braveProfile;
          if (s.browserProfile) return s.browserProfile;
          if (s.chromeProfile) return s.chromeProfile;
        }
      }
    } catch (e) { }

    const localStatePath = import_path2.default.join(process.env.LOCALAPPDATA || '', 'BraveSoftware', 'Brave-Browser', 'User Data', 'Local State');
    if (fs3.existsSync(localStatePath)) {
      const ls = JSON.parse(fs3.readFileSync(localStatePath, 'utf8'));
      const infoCache = ls.profile?.info_cache || {};
      if (targetEmail) {
        for (const [profDir, profInfo] of Object.entries(infoCache)) {
          if (profInfo.user_name && profInfo.user_name.toLowerCase() === targetEmail.toLowerCase()) {
            return profDir;
          }
        }
      }
      if (infoCache["Default"]) return "Default";
      if (ls.profile?.last_active_profiles?.[0]) return ls.profile.last_active_profiles[0];
      if (ls.profile?.last_used) return ls.profile.last_used;
    }
  } catch (e) {
    console.warn('[Brave Profile Resolver] Error reading Brave Local State:', e.message);
  }
  return 'Default';
}
const getActiveChromeProfile = getActiveBraveProfile;

function openUrlInBrowser(targetUrl, asApp = false) {
  try { if (typeof stopContinuousScrolling === 'function') stopContinuousScrolling(); } catch { }
  const braveExe = getBraveExePath();
  const profileDir = getActiveBraveProfile();
  const isExe = braveExe && (braveExe.includes('\\') || braveExe.includes('/')) && fs3.existsSync(braveExe);

  console.log(`[Browser Launch] Opening in current Brave profile (${profileDir || 'default'}): ${targetUrl}`);
  try {
    if (isExe) {
      const args = [];
      if (profileDir) args.push(`--profile-directory=${profileDir}`);
      if (asApp) args.push(`--app=${targetUrl}`);
      else args.push(targetUrl);

      const child = import_child_process.spawn(braveExe, args, {
        detached: true,
        stdio: 'ignore',
        windowsHide: false
      });
      child.unref();
    } else {
      const child = import_child_process.spawn('cmd.exe', ['/c', 'start', '', targetUrl], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true
      });
      child.unref();
    }
  } catch (e) {
    console.warn('[Browser Launch Error]', e.message);
    try {
      const child = import_child_process.spawn('cmd.exe', ['/c', 'start', '', targetUrl], {
        detached: true,
        stdio: 'ignore'
      });
      child.unref();
    } catch { }
  }
}

function playYouTubeMusicInBrave(targetUrl, songName = '') {
  try { if (typeof stopContinuousScrolling === 'function') stopContinuousScrolling(); } catch { }
  const braveExe = getBraveExePath();
  const profileDir = getActiveBraveProfile();
  const safeUrl = targetUrl.replace(/'/g, "''");
  const isExe = braveExe && (braveExe.includes('\\') || braveExe.includes('/')) && fs3.existsSync(braveExe);

  console.log(`[YouTube Music] Launching "${songName || 'song'}" in Brave Browser (${profileDir || 'Default'}): ${targetUrl}`);

  // Use Brave Browser for YouTube Music automation
  // If Brave is running, activate it and open the watch URL in a new tab.
  // If Brave is not running, launch Brave directly with autoplay policy enabled.
  const psScript = [
    `$braveExe = '${(isExe ? braveExe : 'brave.exe').replace(/'/g, "''")}'`,
    `$profile = '${(profileDir || 'Default').replace(/'/g, "''")}'`,
    `$url = '${safeUrl}'`,
    `$braveProc = Get-Process -Name brave -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Sort-Object StartTime -Descending | Select-Object -First 1`,
    `if ($braveProc) {`,
    `    $shell = New-Object -ComObject WScript.Shell`,
    `    [void]$shell.AppActivate($braveProc.Id)`,
    `    Start-Sleep -Milliseconds 200`,
    `    Start-Process $braveExe -ArgumentList @("--profile-directory=$profile", "$url")`,
    `} else {`,
    `    Start-Process $braveExe -ArgumentList @("--profile-directory=$profile", "--autoplay-policy=no-user-gesture-required", "$url")`,
    `}`
  ].join("\n");

  import_child_process.execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", psScript], (error, stdout) => {
    if (error) console.warn("[YouTube Music] Brave launch error:", error.message);
    else console.log("[YouTube Music] Successfully launched in Brave Browser:", targetUrl);
  });

  // PLAYBACK GUARANTEE:
  // YouTube Music page takes ~2.5 - 3.5 seconds to load and initialize its audio player.
  // After 3.5s, send {ESC} to dismiss any promo popups ('Try Music Premium' / 'Not now'),
  // and send {SPACE} to ensure playback starts immediately if browser paused autoplay!
  setTimeout(() => {
    try {
      const ensurePlayScript = [
        `$braveProc = Get-Process -Name brave -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Sort-Object StartTime -Descending | Select-Object -First 1`,
        `if ($braveProc) {`,
        `    $shell = New-Object -ComObject WScript.Shell`,
        `    if ($shell.AppActivate($braveProc.Id)) {`,
        `        Start-Sleep -Milliseconds 300`,
        `        # Dismiss any promo modals`,
        `        $shell.SendKeys('{ESC}')`,
        `        Start-Sleep -Milliseconds 150`,
        `        # Start playback`,
        `        $shell.SendKeys(' ')`,
        `    }`,
        `}`
      ].join("\n");
      import_child_process.execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", ensurePlayScript], () => { });
    } catch (e) {
      console.warn("[YouTube Music] Playback ensure error:", e.message);
    }
  }, 3500);
}
const playYouTubeMusicInChrome = playYouTubeMusicInBrave;

let contactsCacheMap = null;
function loadAllContactsMap() {
  if (contactsCacheMap) return contactsCacheMap;
  const map = new Map();

  function addContact(name, rawPhone) {
    if (!name || !rawPhone) return;
    let clean = String(rawPhone).replace(/[^0-9]/g, '');
    if (clean.length === 10) clean = '91' + clean;
    if (clean.length < 7) return;

    const fullNorm = name.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (fullNorm && !map.has(fullNorm)) {
      map.set(fullNorm, { name, phone: rawPhone, cleanPhone: clean, priority: 10 });
    }

    // Split name into words / tokens
    const words = name.toLowerCase().split(/[\s,._\-()\\/]+/).filter(w => w.length >= 3);
    for (const word of words) {
      const cleanWord = word.replace(/[^a-z0-9]/g, '');
      if (cleanWord.length >= 3 && !map.has(cleanWord)) {
        map.set(cleanWord, { name, phone: rawPhone, cleanPhone: clean, priority: 5 });
      }
    }
  }

  try {
    const secrets = readSecrets();
    if (secrets.contacts && typeof secrets.contacts === 'object') {
      for (const [k, v] of Object.entries(secrets.contacts)) {
        addContact(k, v);
      }
    }
  } catch (e) { }

  try {
    const projectRoot = import_path2.default.resolve(APP_ROOT, '..', '..');
    const csvCandidates = [
      import_path2.default.join(projectRoot, 'data', 'google_contacts.csv'),
      import_path2.default.join(APP_ROOT, 'data', 'google_contacts.csv'),
      import_path2.default.join(APP_ROOT, 'google_contacts.csv')
    ];
    for (const csvPath of csvCandidates) {
      if (fs3.existsSync(csvPath)) {
        const rawCsv = fs3.readFileSync(csvPath, 'utf8');
        const lines = rawCsv.split('\n').map(l => l.trim()).filter(Boolean);
        if (lines.length > 1) {
          const headers = lines[0].split(',').map(h => h.trim().replace(/^"|"$/g, ''));
          const fnIdx = headers.indexOf('First Name');
          const mnIdx = headers.indexOf('Middle Name');
          const lnIdx = headers.indexOf('Last Name');
          const orgIdx = headers.indexOf('Organization Name');
          const p1Idx = headers.indexOf('Phone 1 - Value');
          const p2Idx = headers.indexOf('Phone 2 - Value');

          for (let i = 1; i < lines.length; i++) {
            const cols = lines[i].split(',').map(c => c.trim().replace(/^"|"$/g, ''));
            const nameParts = [cols[fnIdx], cols[mnIdx], cols[lnIdx]].filter(Boolean);
            let fullName = nameParts.join(' ').trim();
            if (!fullName && orgIdx !== -1) fullName = cols[orgIdx] || '';

            const p1 = p1Idx !== -1 ? cols[p1Idx] : '';
            const p2 = p2Idx !== -1 ? cols[p2Idx] : '';
            const phones = (p1 + ':::' + p2).split(':::').map(p => p.trim()).filter(Boolean);
            if (fullName && phones.length > 0) {
              addContact(fullName, phones[0]);
              const simplified = fullName.replace(/\s*\([^)]*\)/g, '').trim();
              if (simplified !== fullName) addContact(simplified, phones[0]);
              const firstWord = simplified.split(' ')[0];
              if (firstWord && firstWord.length > 2) addContact(firstWord, phones[0]);
            }
          }
        }
        break;
      }
    }
  } catch (e) { }

  contactsCacheMap = map;
  return map;
}

function resolveContact(input) {
  if (!input) return { resolved: false, name: '', phone: '', cleanPhone: '' };
  const raw = String(input).trim();
  const numOnly = raw.replace(/[^0-9]/g, '');
  if (numOnly.length >= 7 && (raw.startsWith('+') || /^[0-9\s-]{7,15}$/.test(raw))) {
    let clean = numOnly;
    if (clean.length === 10) clean = '91' + clean;
    return { resolved: true, name: raw, phone: raw, cleanPhone: clean };
  }

  const contacts = loadAllContactsMap();
  const cleanQuery = raw.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!cleanQuery) return { resolved: false, name: raw, phone: '', cleanPhone: '' };

  // 1. Exact full normalized match
  if (contacts.has(cleanQuery)) {
    const m = contacts.get(cleanQuery);
    return { resolved: true, name: m.name, phone: m.phone, cleanPhone: m.cleanPhone };
  }

  // 2. Token match (split input by space/punctuation)
  const tokens = raw.toLowerCase().split(/[\s,._\-()\\/]+/).filter(t => t.length >= 3);
  for (const token of tokens) {
    const cleanToken = token.replace(/[^a-z0-9]/g, '');
    if (cleanToken.length >= 3 && contacts.has(cleanToken)) {
      const m = contacts.get(cleanToken);
      return { resolved: true, name: m.name, phone: m.phone, cleanPhone: m.cleanPhone };
    }
  }

  // 3. Prefix match
  for (const [k, v] of contacts.entries()) {
    if (k.length >= 4 && (k.startsWith(cleanQuery) || cleanQuery.startsWith(k))) {
      return { resolved: true, name: v.name, phone: v.phone, cleanPhone: v.cleanPhone };
    }
  }

  // 4. Substring match
  for (const [k, v] of contacts.entries()) {
    if (k.length >= 4 && (k.includes(cleanQuery) || cleanQuery.includes(k))) {
      return { resolved: true, name: v.name, phone: v.phone, cleanPhone: v.cleanPhone };
    }
  }

  return { resolved: false, name: raw, phone: '', cleanPhone: '' };
}


function decodeMimeWords(str) {
  if (!str) return '';
  return str.replace(/=\?([^?]+)\?([BQbq])\?([^?]+)\?=/g, (match, charset, encoding, text) => {
    try {
      if (encoding.toUpperCase() === 'B') {
        return Buffer.from(text, 'base64').toString('utf8');
      } else if (encoding.toUpperCase() === 'Q') {
        return text.replace(/_/g, ' ').replace(/=([0-9A-F]{2})/gi, (m, hex) => {
          return String.fromCharCode(parseInt(hex, 16));
        });
      }
    } catch (e) {
      return text;
    }
    return text;
  });
}

function parseEmailHeaders(headerBlock) {
  const lines = headerBlock.split(/\r?\n/);
  const headers = {};
  let currentKey = null;

  for (const line of lines) {
    if (/^\s+/.test(line) && currentKey) {
      headers[currentKey] += ' ' + line.trim();
    } else {
      const match = line.match(/^([^:]+):\s*(.*)$/);
      if (match) {
        currentKey = match[1].toLowerCase();
        headers[currentKey] = match[2].trim();
      }
    }
  }

  let from = decodeMimeWords(headers['from'] || 'Unknown Sender').trim();
  let subject = decodeMimeWords(headers['subject'] || '(No Subject)').trim();
  let dateRaw = headers['date'] || '';

  // Extract clean sender name
  let senderName = from;
  const nameMatch = from.match(/^"?([^"<]+)"?\s*(?:<.*>)?$/);
  if (nameMatch && nameMatch[1]) {
    senderName = nameMatch[1].trim();
  }

  // Format relative date (Today, Yesterday, Date)
  let dateDisplay = '';
  if (dateRaw) {
    try {
      const d = new Date(dateRaw);
      if (!isNaN(d.getTime())) {
        const now = new Date();
        const diffDays = Math.floor((now - d) / (1000 * 60 * 60 * 24));
        const timeStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        if (diffDays === 0 && d.getDate() === now.getDate()) {
          dateDisplay = `Today at ${timeStr}`;
        } else if (diffDays <= 1) {
          dateDisplay = `Yesterday at ${timeStr}`;
        } else {
          dateDisplay = d.toLocaleDateString([], { month: 'short', day: 'numeric' });
        }
      }
    } catch (e) { }
  }

  return {
    from,
    senderName,
    subject,
    date: dateDisplay || dateRaw
  };
}

function getImapDateDaysAgo(days = 7) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${d.getDate()}-${months[d.getMonth()]}-${d.getFullYear()}`;
}

async function fetchRecentEmails7Days({ user, pass, host = 'imap.gmail.com', port = 993, limit = 5, days = 7 }) {
  const tls = require('tls');
  return new Promise((resolve, reject) => {
    const cleanPass = pass.replace(/\s+/g, '');
    const client = tls.connect(port, host, { rejectUnauthorized: false }, () => { });

    let buffer = '';
    let step = 0;
    let tagCounter = 1;
    let fetchedEmails = [];
    const sinceDate = getImapDateDaysAgo(days);

    const timeout = setTimeout(() => {
      client.destroy();
      reject(new Error('IMAP connection timed out after 10s'));
    }, 10000);

    function nextTag() {
      return 'a' + String(tagCounter++).padStart(3, '0');
    }

    let currentTag = '';

    client.on('data', (data) => {
      buffer += data.toString();

      if (step === 0 && buffer.includes('* OK')) {
        buffer = '';
        step = 1;
        currentTag = nextTag();
        client.write(`${currentTag} LOGIN "${user}" "${cleanPass}"\r\n`);
      } else if (step === 1 && currentTag && buffer.includes(`${currentTag} OK`)) {
        buffer = '';
        step = 2;
        currentTag = nextTag();
        client.write(`${currentTag} SELECT INBOX\r\n`);
      } else if (step === 1 && currentTag && (buffer.includes(`${currentTag} NO`) || buffer.includes(`${currentTag} BAD`))) {
        clearTimeout(timeout);
        client.end();
        reject(new Error('IMAP login failed - please check emailUser and emailAppPassword in secrets.json'));
      } else if (step === 2 && currentTag && buffer.includes(`${currentTag} OK`)) {
        buffer = '';
        step = 3;
        currentTag = nextTag();
        // First search unread in last 7 days
        client.write(`${currentTag} SEARCH UNSEEN SINCE ${sinceDate}\r\n`);
      } else if (step === 3 && currentTag && buffer.includes(`${currentTag} OK`)) {
        const searchLine = buffer.split(/\r?\n/).find(l => l.startsWith('* SEARCH'));
        let ids = searchLine ? searchLine.replace('* SEARCH', '').trim().split(/\s+/).filter(Boolean) : [];

        // If no unread in 7 days, search ALL in last 7 days
        if (ids.length === 0) {
          buffer = '';
          step = 35;
          currentTag = nextTag();
          client.write(`${currentTag} SEARCH SINCE ${sinceDate}\r\n`);
          return;
        }

        const selectedIds = ids.slice(-limit);
        buffer = '';
        step = 4;
        currentTag = nextTag();
        client.write(`${currentTag} FETCH ${selectedIds.join(',')} (BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)])\r\n`);
      } else if (step === 35 && currentTag && buffer.includes(`${currentTag} OK`)) {
        const searchLine = buffer.split(/\r?\n/).find(l => l.startsWith('* SEARCH'));
        let ids = searchLine ? searchLine.replace('* SEARCH', '').trim().split(/\s+/).filter(Boolean) : [];

        if (ids.length === 0) {
          clearTimeout(timeout);
          currentTag = nextTag();
          client.write(`${currentTag} LOGOUT\r\n`);
          client.end();
          return resolve({ totalCount: 0, emails: [], summary: "You haven't received any emails in the last 7 days, Sam." });
        }

        const selectedIds = ids.slice(-limit);
        buffer = '';
        step = 4;
        currentTag = nextTag();
        client.write(`${currentTag} FETCH ${selectedIds.join(',')} (BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)])\r\n`);
      } else if (step === 4 && currentTag && buffer.includes(`${currentTag} OK`)) {
        clearTimeout(timeout);

        const fetchBlocks = buffer.split(/\*\s+\d+\s+FETCH/i).filter(b => b.trim().length > 0);
        for (const block of fetchBlocks) {
          const parsed = parseEmailHeaders(block);
          if (parsed.from !== 'Unknown Sender' || parsed.subject !== '(No Subject)') {
            fetchedEmails.push(parsed);
          }
        }

        fetchedEmails.reverse();

        currentTag = nextTag();
        client.write(`${currentTag} LOGOUT\r\n`);
        client.end();

        let summary = `In the last 7 days, here are your latest ${fetchedEmails.length} emails, Sam: `;
        fetchedEmails.forEach((email, idx) => {
          summary += `${idx + 1}. From ${email.senderName}: "${email.subject}" (${email.date}). `;
        });

        resolve({
          totalCount: fetchedEmails.length,
          emails: fetchedEmails,
          summary
        });
      }
    });

    client.on('error', (err) => {
      clearTimeout(timeout);
      reject(err);
    });
  });
}


// ===========================================================================
// Google Calendar Integration (CalDAV Engine)
// ===========================================================================

function toCalDAVUtc(date) {
  const d = new Date(date);
  return d.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
}

function parseIcsCalendarData(icsString) {
  const events = [];
  if (!icsString) return events;
  const veventBlocks = icsString.split(/BEGIN:VEVENT/i).slice(1);
  for (const block of veventBlocks) {
    const endIdx = block.indexOf('END:VEVENT');
    const content = endIdx !== -1 ? block.substring(0, endIdx) : block;

    function getField(name) {
      const regex = new RegExp('(?:^|\\r?\\n)' + name + '(?:;[^:\\r\\n]*)?:(.*(?:\\r?\\n[ \\t].*)*)', 'i');
      const m = content.match(regex);
      if (m) {
        return m[1].replace(/\r?\n[ \t]/g, '').trim();
      }
      return '';
    }

    const uid = getField('UID');
    const summary = getField('SUMMARY') || 'Untitled Event';
    const description = getField('DESCRIPTION').replace(/\\n/g, '\n').replace(/\\,/g, ',');
    const location = getField('LOCATION').replace(/\\n/g, '\n').replace(/\\,/g, ',');
    const status = getField('STATUS') || 'CONFIRMED';
    const dtstartRaw = getField('DTSTART');
    const dtendRaw = getField('DTEND');

    function parseIcsDateTime(raw) {
      if (!raw) return { date: null, isAllDay: false };
      if (/^\d{8}$/.test(raw)) {
        const y = parseInt(raw.slice(0, 4), 10);
        const m = parseInt(raw.slice(4, 6), 10) - 1;
        const d = parseInt(raw.slice(6, 8), 10);
        return { date: new Date(y, m, d, 0, 0, 0), isAllDay: true, raw };
      }
      if (/^\d{8}T\d{6}Z$/.test(raw)) {
        const y = parseInt(raw.slice(0, 4), 10);
        const m = parseInt(raw.slice(4, 6), 10) - 1;
        const d = parseInt(raw.slice(6, 8), 10);
        const h = parseInt(raw.slice(9, 11), 10);
        const min = parseInt(raw.slice(11, 13), 10);
        const sec = parseInt(raw.slice(13, 15), 10);
        return { date: new Date(Date.UTC(y, m, d, h, min, sec)), isAllDay: false, raw };
      }
      if (/^\d{8}T\d{6}$/.test(raw)) {
        const y = parseInt(raw.slice(0, 4), 10);
        const m = parseInt(raw.slice(4, 6), 10) - 1;
        const d = parseInt(raw.slice(6, 8), 10);
        const h = parseInt(raw.slice(9, 11), 10);
        const min = parseInt(raw.slice(11, 13), 10);
        const sec = parseInt(raw.slice(13, 15), 10);
        return { date: new Date(y, m, d, h, min, sec), isAllDay: false, raw };
      }
      const parsed = new Date(raw);
      return { date: isNaN(parsed.getTime()) ? null : parsed, isAllDay: false, raw };
    }

    const startObj = parseIcsDateTime(dtstartRaw);
    const endObj = parseIcsDateTime(dtendRaw);

    if (summary || uid) {
      events.push({
        uid,
        summary,
        description,
        location,
        status,
        start: startObj.date,
        end: endObj.date,
        isAllDay: startObj.isAllDay
      });
    }
  }
  return events;
}

function parseNaturalDate(input, defaultHour = 9) {
  if (!input) return new Date();
  const raw = String(input).trim().toLowerCase();
  const now = new Date();

  const direct = new Date(input);
  if (!isNaN(direct.getTime()) && !/^\d{1,2}(:\d{2})?\s*(am|pm)?$/i.test(raw)) {
    return direct;
  }

  const target = new Date(now);
  if (raw.includes('tomorrow')) {
    target.setDate(target.getDate() + 1);
  } else if (raw.includes('day after tomorrow')) {
    target.setDate(target.getDate() + 2);
  } else {
    const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
    for (let i = 0; i < days.length; i++) {
      if (raw.includes(days[i])) {
        const curDay = now.getDay();
        let diff = (i - curDay + 7) % 7;
        if (diff === 0) diff = 7;
        target.setDate(target.getDate() + diff);
        break;
      }
    }
  }

  const timeMatch = raw.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i);
  if (timeMatch) {
    let hours = parseInt(timeMatch[1], 10);
    const mins = timeMatch[2] ? parseInt(timeMatch[2], 10) : 0;
    const ampm = timeMatch[3] ? timeMatch[3].toLowerCase() : null;
    if (ampm === 'pm' && hours < 12) hours += 12;
    if (ampm === 'am' && hours === 12) hours = 0;
    target.setHours(hours, mins, 0, 0);
  } else {
    target.setHours(defaultHour, 0, 0, 0);
  }
  return target;
}

async function getGoogleCalendarEvents({ timeframe = 'upcoming', days = 7, query = '', startDate = null, endDate = null } = {}) {
  const secrets = readSecrets();
  const user = secrets.emailUser;
  const pass = (secrets.emailAppPassword || '').replace(/\s+/g, '');
  if (!user || !pass) {
    return {
      success: false,
      summary: "Google credentials not configured in secrets.json, Sam.",
      events: []
    };
  }

  const authHeader = 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64');
  const now = new Date();
  let startTime = startDate ? new Date(startDate) : new Date(now);
  let endTime = endDate ? new Date(endDate) : new Date(now);

  const tf = String(timeframe).toLowerCase().trim();
  if (!startDate) {
    if (tf.includes('today')) {
      startTime.setHours(0, 0, 0, 0);
      endTime.setHours(23, 59, 59, 999);
    } else if (tf.includes('tomorrow')) {
      startTime.setDate(startTime.getDate() + 1);
      startTime.setHours(0, 0, 0, 0);
      endTime.setDate(endTime.getDate() + 1);
      endTime.setHours(23, 59, 59, 999);
    } else if (tf.includes('month')) {
      startTime.setHours(0, 0, 0, 0);
      endTime.setDate(endTime.getDate() + 30);
      endTime.setHours(23, 59, 59, 999);
    } else if (tf.includes('all') || tf.includes('recent') || tf.includes('past')) {
      startTime.setDate(startTime.getDate() - 30);
      startTime.setHours(0, 0, 0, 0);
      endTime.setDate(endTime.getDate() + 60);
      endTime.setHours(23, 59, 59, 999);
    } else {
      startTime.setHours(0, 0, 0, 0);
      const count = parseInt(days, 10) || 7;
      endTime.setDate(endTime.getDate() + count);
      endTime.setHours(23, 59, 59, 999);
    }
  }

  const startUtc = toCalDAVUtc(startTime);
  const endUtc = toCalDAVUtc(endTime);

  const xmlQuery = `<?xml version="1.0" encoding="utf-8" ?>
<C:calendar-query xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">
  <D:prop>
    <D:getetag/>
    <C:calendar-data/>
  </D:prop>
  <C:filter>
    <C:comp-filter name="VCALENDAR">
      <C:comp-filter name="VEVENT">
        <C:time-range start="${startUtc}" end="${endUtc}"/>
      </C:comp-filter>
    </C:comp-filter>
  </C:filter>
</C:calendar-query>`;

  const https = require('https');
  return new Promise((resolve) => {
    const url = `https://www.google.com/calendar/dav/${encodeURIComponent(user)}/events/`;
    const u = new URL(url);

    const req = https.request(
      {
        hostname: u.hostname,
        path: u.pathname,
        method: 'REPORT',
        headers: {
          'Authorization': authHeader,
          'Depth': '1',
          'Content-Type': 'application/xml; charset=utf-8',
          'User-Agent': 'FRIDAY-Calendar/1.0'
        },
        timeout: 10000
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            const allEvents = parseIcsCalendarData(data);
            allEvents.sort((a, b) => {
              const ta = a.start ? a.start.getTime() : 0;
              const tb = b.start ? b.start.getTime() : 0;
              return ta - tb;
            });

            let filtered = allEvents;
            if (query && String(query).trim()) {
              const q = String(query).toLowerCase().trim();
              filtered = allEvents.filter(e =>
                (e.summary && e.summary.toLowerCase().includes(q)) ||
                (e.description && e.description.toLowerCase().includes(q)) ||
                (e.location && e.location.toLowerCase().includes(q))
              );
            }

            let summaryText = '';
            if (filtered.length === 0) {
              summaryText = `No events found on your Google Calendar for ${timeframe || 'this period'}, Sam.`;
            } else {
              const countStr = filtered.length === 1 ? '1 event' : `${filtered.length} events`;
              const items = filtered.map((e, i) => {
                let timeStr = '';
                if (e.isAllDay) {
                  timeStr = e.start ? `on ${e.start.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} (All Day)` : 'All Day';
                } else if (e.start) {
                  const dayStr = e.start.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
                  const hourStr = e.start.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
                  timeStr = `${dayStr} at ${hourStr}`;
                }
                let item = `${i + 1}. "${e.summary}" (${timeStr})`;
                if (e.location) item += ` at ${e.location}`;
                return item;
              }).join('; ');
              summaryText = `You have ${countStr} on your Google Calendar for ${timeframe || 'upcoming days'}: ${items}`;
            }

            resolve({
              success: true,
              timeframe,
              count: filtered.length,
              summary: summaryText,
              events: filtered
            });
          } else {
            resolve({
              success: false,
              error: `CalDAV returned status ${res.statusCode}`,
              summary: `Could not reach Google Calendar (HTTP ${res.statusCode}), Sam.`
            });
          }
        });
      }
    );

    req.on('error', (err) => {
      resolve({
        success: false,
        error: err.message,
        summary: `Error connecting to Google Calendar: ${err.message}`
      });
    });

    req.write(xmlQuery);
    req.end();
  });
}

async function createGoogleCalendarEvent({ summary, start, end, description = '', location = '', allDay = false } = {}) {
  const secrets = readSecrets();
  const user = secrets.emailUser;
  const pass = (secrets.emailAppPassword || '').replace(/\s+/g, '');
  if (!user || !pass) {
    return { success: false, summary: "Google credentials not configured in secrets.json, Sam." };
  }

  const authHeader = 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64');
  const uid = 'friday-' + Date.now() + '-' + Math.random().toString(36).substring(2, 9) + '@google.com';
  const https = require('https');

  const startDateObj = (typeof start === 'string' && !start.includes('T')) ? parseNaturalDate(start, 9) : new Date(start || Date.now());
  let endDateObj;
  if (end) {
    endDateObj = (typeof end === 'string' && !end.includes('T')) ? parseNaturalDate(end, startDateObj.getHours() + 1) : new Date(end);
  } else {
    endDateObj = new Date(startDateObj.getTime() + 60 * 60 * 1000);
  }

  const dtstart = toCalDAVUtc(startDateObj);
  const dtend = toCalDAVUtc(endDateObj);
  const nowUtc = toCalDAVUtc(new Date());

  const icsBody = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Google Inc//Google Calendar 70.9054//EN',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${nowUtc}`,
    `DTSTART:${dtstart}`,
    `DTEND:${dtend}`,
    `SUMMARY:${String(summary || 'New Event').replace(/\n/g, ' ')}`,
    description ? `DESCRIPTION:${String(description).replace(/\n/g, '\\n')}` : '',
    location ? `LOCATION:${String(location).replace(/\n/g, ' ')}` : '',
    'STATUS:CONFIRMED',
    'END:VEVENT',
    'END:VCALENDAR'
  ].filter(Boolean).join('\r\n');

  return new Promise((resolve) => {
    const url = `https://www.google.com/calendar/dav/${encodeURIComponent(user)}/events/${encodeURIComponent(uid)}.ics`;
    const u = new URL(url);

    const req = https.request(
      {
        hostname: u.hostname,
        path: u.pathname,
        method: 'PUT',
        headers: {
          'Authorization': authHeader,
          'Content-Type': 'text/calendar; charset=utf-8',
          'User-Agent': 'FRIDAY-Calendar/1.0'
        },
        timeout: 10000
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          const ok = res.statusCode >= 200 && res.statusCode < 300;
          const dayStr = startDateObj.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
          const timeStr = startDateObj.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
          const summaryMsg = ok
            ? `Scheduled "${summary}" for ${dayStr} at ${timeStr} on your Google Calendar, Sam.`
            : `Failed to add event to Google Calendar (HTTP ${res.statusCode}).`;
          resolve({
            success: ok,
            uid,
            summary: summaryMsg,
            event: { summary, start: startDateObj, end: endDateObj, location, description, uid }
          });
        });
      }
    );
    req.on('error', (err) => {
      resolve({ success: false, summary: `Error creating calendar event: ${err.message}` });
    });
    req.write(icsBody);
    req.end();
  });
}

async function deleteGoogleCalendarEvent({ query, timeframe = 'upcoming' } = {}) {
  const secrets = readSecrets();
  const user = secrets.emailUser;
  const pass = (secrets.emailAppPassword || '').replace(/\s+/g, '');
  if (!user || !pass) {
    return { success: false, summary: "Google credentials not configured in secrets.json, Sam." };
  }

  const searchRes = await getGoogleCalendarEvents({ timeframe: timeframe || 'all', query });
  if (!searchRes.success || searchRes.events.length === 0) {
    return {
      success: false,
      summary: `Could not find any event matching "${query}" on your Google Calendar, Sam.`
    };
  }

  const targetEvent = searchRes.events[0];
  const authHeader = 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64');
  const https = require('https');

  return new Promise((resolve) => {
    let filename = targetEvent.uid;
    if (!filename.endsWith('.ics')) filename += '.ics';
    const url = `https://www.google.com/calendar/dav/${encodeURIComponent(user)}/events/${encodeURIComponent(filename)}`;
    const u = new URL(url);

    const req = https.request(
      {
        hostname: u.hostname,
        path: u.pathname,
        method: 'DELETE',
        headers: {
          'Authorization': authHeader,
          'User-Agent': 'FRIDAY-Calendar/1.0'
        },
        timeout: 10000
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          const ok = res.statusCode >= 200 && res.statusCode < 300;
          resolve({
            success: ok,
            summary: ok
              ? `Deleted "${targetEvent.summary}" from your Google Calendar, Sam.`
              : `Could not delete event from Google Calendar (HTTP ${res.statusCode}).`
          });
        });
      }
    );
    req.on('error', (err) => {
      resolve({ success: false, summary: `Error deleting calendar event: ${err.message}` });
    });
    req.end();
  });
}

async function searchEmailsIMAP({ user, pass, query, host = 'imap.gmail.com', port = 993, limit = 5 }) {
  const tls = require('tls');
  return new Promise((resolve, reject) => {
    const cleanPass = pass.replace(/\s+/g, '');
    const client = tls.connect(port, host, { rejectUnauthorized: false }, () => { });

    let buffer = '';
    let step = 0;
    let tagCounter = 1;
    let fetchedEmails = [];

    const timeout = setTimeout(() => {
      client.destroy();
      reject(new Error('IMAP search timed out after 10s'));
    }, 10000);

    function nextTag() {
      return 's' + String(tagCounter++).padStart(3, '0');
    }

    let currentTag = '';

    client.on('data', (data) => {
      buffer += data.toString();

      if (step === 0 && buffer.includes('* OK')) {
        buffer = '';
        step = 1;
        currentTag = nextTag();
        client.write(`${currentTag} LOGIN "${user}" "${cleanPass}"\r\n`);
      } else if (step === 1 && currentTag && buffer.includes(`${currentTag} OK`)) {
        buffer = '';
        step = 2;
        currentTag = nextTag();
        client.write(`${currentTag} SELECT INBOX\r\n`);
      } else if (step === 1 && currentTag && (buffer.includes(`${currentTag} NO`) || buffer.includes(`${currentTag} BAD`))) {
        clearTimeout(timeout);
        client.end();
        reject(new Error('IMAP login failed'));
      } else if (step === 2 && currentTag && buffer.includes(`${currentTag} OK`)) {
        buffer = '';
        step = 3;
        currentTag = nextTag();
        client.write(`${currentTag} SEARCH TEXT "${query.replace(/"/g, '')}"\r\n`);
      } else if (step === 3 && currentTag && buffer.includes(`${currentTag} OK`)) {
        const searchLine = buffer.split(/\r?\n/).find(l => l.startsWith('* SEARCH'));
        const ids = searchLine ? searchLine.replace('* SEARCH', '').trim().split(/\s+/).filter(Boolean) : [];

        if (ids.length === 0) {
          clearTimeout(timeout);
          currentTag = nextTag();
          client.write(`${currentTag} LOGOUT\r\n`);
          client.end();
          return resolve({ totalFound: 0, emails: [], summary: `I couldn't find any emails matching "${query}", Sam.` });
        }

        const selectedIds = ids.slice(-limit);
        buffer = '';
        step = 4;
        currentTag = nextTag();
        client.write(`${currentTag} FETCH ${selectedIds.join(',')} (BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)])\r\n`);
      } else if (step === 4 && currentTag && buffer.includes(`${currentTag} OK`)) {
        clearTimeout(timeout);

        const fetchBlocks = buffer.split(/\*\s+\d+\s+FETCH/i).filter(b => b.trim().length > 0);
        for (const block of fetchBlocks) {
          const parsed = parseEmailHeaders(block);
          if (parsed.from !== 'Unknown Sender' || parsed.subject !== '(No Subject)') {
            fetchedEmails.push(parsed);
          }
        }

        fetchedEmails.reverse();

        currentTag = nextTag();
        client.write(`${currentTag} LOGOUT\r\n`);
        client.end();

        let summary = `Found ${fetchedEmails.length} recent email${fetchedEmails.length === 1 ? '' : 's'} matching "${query}", Sam: `;
        fetchedEmails.forEach((email, idx) => {
          summary += `${idx + 1}. From ${email.senderName}: "${email.subject}" (${email.date}). `;
        });

        resolve({
          totalFound: fetchedEmails.length,
          emails: fetchedEmails,
          summary
        });
      }
    });

    client.on('error', (err) => {
      clearTimeout(timeout);
      reject(err);
    });
  });
}

var DESKTOP_AGENT_URL = process.env.DESKTOP_AGENT_URL || "http://127.0.0.1:8765";
var DESKTOP_AGENT_TIMEOUT = 25e3;
const FAST_SCREENCAP_EXE = import_path2.default.join(APP_ROOT, "bin", "FastScreenCap.exe");
const FAST_CLICK_EXE = import_path2.default.join(APP_ROOT, "bin", "FastClick.exe");
const FAST_UIA_EXE = import_path2.default.join(APP_ROOT, "bin", "FastUIA.exe");
const FAST_KEYS_EXE = import_path2.default.join(APP_ROOT, "bin", "FastKeys.exe");
const FAST_SCROLL_EXE = import_path2.default.join(APP_ROOT, "bin", "FastScroll.exe");
const FAST_OCR_EXE = import_path2.default.join(APP_ROOT, "bin", "FastOCR.exe");

let serverOcrProvider = null;
try {
  const { OcrProvider } = require('../agent/world/ocr_provider.cjs');
  serverOcrProvider = new OcrProvider();
} catch (e) {
  try {
    const { OcrProvider } = require('./agent/world/ocr_provider.cjs');
    serverOcrProvider = new OcrProvider();
  } catch (e2) { }
}

// --- Continuous Page Scrolling Manager (Smooth 50FPS Native Driver) ---
let continuousScrollProcess = null;
let continuousScrollSafetyTimer = null;
const MAX_CONTINUOUS_SCROLL_DURATION_MS = 10 * 60 * 1000; // 10 min auto cutoff

function executeScrollTick(direction = "down", stepTicks = 1) {
  const dir = String(direction || "").toLowerCase().includes("up") ? "up" : "down";
  const ticks = Math.max(1, stepTicks || 1);
  if (import_fs.default.existsSync(FAST_SCROLL_EXE)) {
    import_child_process.execFile(FAST_SCROLL_EXE, [dir, String(ticks)], { timeout: 1000 }, (err) => {
      if (err) console.warn('[Continuous Scroll Tick Error]', err.message);
    });
  } else {
    sendDesktopKeyAction(dir === "up" ? "scrollup" : "scrolldown");
  }
}

function startContinuousScrolling(direction = "down", speed = "normal") {
  stopContinuousScrolling();
  const isUp = String(direction || "").toLowerCase().includes("up");
  const dir = isUp ? "continuous_up" : "continuous_down";
  const spd = (speed === "fast" || speed === "slow") ? speed : "normal";

  if (import_fs.default.existsSync(FAST_SCROLL_EXE)) {
    try {
      const child = import_child_process.spawn(FAST_SCROLL_EXE, [dir, spd], {
        stdio: ["pipe", "ignore", "ignore"],
        windowsHide: true,
      });
      continuousScrollProcess = child;
      child.on("exit", () => {
        if (continuousScrollProcess === child) continuousScrollProcess = null;
      });
      console.log(`[Continuous Scroll] Smooth background worker started: ${dir} (${spd})`);
    } catch (err) {
      console.warn('[Continuous Scroll Spawn Error]', err.message);
      executeScrollTick(isUp ? "up" : "down", 1);
    }
  } else {
    sendDesktopKeyAction(isUp ? "scrollup" : "scrolldown");
  }

  // Safety auto-cutoff
  continuousScrollSafetyTimer = setTimeout(() => {
    console.log('[Continuous Scroll] Safety limit reached. Auto-stopping.');
    stopContinuousScrolling();
  }, MAX_CONTINUOUS_SCROLL_DURATION_MS);
}

function stopContinuousScrolling() {
  if (continuousScrollSafetyTimer) {
    clearTimeout(continuousScrollSafetyTimer);
    continuousScrollSafetyTimer = null;
  }
  if (continuousScrollProcess) {
    const proc = continuousScrollProcess;
    continuousScrollProcess = null;
    try {
      if (proc.stdin && !proc.stdin.destroyed) {
        proc.stdin.write("pause\n");
        proc.stdin.end();
      }
    } catch { }
    try { proc.kill(); } catch { }
    console.log('[Continuous Scroll] Stopped/Paused.');
    return true;
  }
  return false;
}

function isContinuousScrollingActive() {
  return continuousScrollProcess !== null;
}

function performLittleScroll(direction = "up", count = 1) {
  stopContinuousScrolling();
  const dir = String(direction || "").toLowerCase().includes("down") ? "little_down" : "little_up";
  const ticks = Math.max(1, count || 1);
  console.log(`[Little Scroll] Executing fine-tuned scroll ${dir} (${ticks}x)...`);

  if (import_fs.default.existsSync(FAST_SCROLL_EXE)) {
    import_child_process.execFile(FAST_SCROLL_EXE, [dir, String(ticks)], { timeout: 1000 }, (err) => {
      if (err) console.warn('[Little Scroll Error]', err.message);
    });
  } else {
    for (let i = 0; i < ticks; i++) {
      sendDesktopKeyAction(dir === "little_down" ? "down" : "up");
    }
  }
}

function performPageScroll(direction = "down", pages = 1) {
  stopContinuousScrolling();
  const dir = String(direction || "").toLowerCase().includes("up") ? "page_up" : "page_down";
  const count = Math.max(1, pages || 1);
  console.log(`[Page Scroll] Executing page scroll ${dir} (${count}x)...`);

  if (import_fs.default.existsSync(FAST_SCROLL_EXE)) {
    import_child_process.execFile(FAST_SCROLL_EXE, [dir, String(count)], { timeout: 1500 }, (err) => {
      if (err) console.warn('[Page Scroll Error]', err.message);
    });
  } else {
    for (let i = 0; i < count; i++) {
      sendDesktopKeyAction(dir === "page_up" ? "scrollup" : "scrolldown");
    }
  }
}

const youTubeVideoCache = new Map();

async function resolveYouTubeVideos(query, limit = 15) {
  try {
    const queryStr = String(query || "").trim().toLowerCase();
    if (!queryStr) return [];
    if (youTubeVideoCache.has(queryStr)) {
      const cached = youTubeVideoCache.get(queryStr);
      if (Date.now() - cached.time < 1000 * 60 * 30) {
        return cached.videos.slice(0, limit);
      }
    }
    const url = "https://www.youtube.com/results?search_query=" + encodeURIComponent(queryStr);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000);
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9'
      }
    });
    clearTimeout(timer);
    const html = await res.text();
    const videos = [];

    const initialDataMatch = html.match(/var ytInitialData = ({.+?});<\/script>/s) || html.match(/ytInitialData\s*=\s*({.+?});/);
    if (initialDataMatch) {
      try {
        const data = JSON.parse(initialDataMatch[1]);
        const contents = data.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];
        for (const section of contents) {
          const itemSection = section.itemSectionRenderer?.contents || [];
          for (const item of itemSection) {
            const vr = item.videoRenderer;
            if (vr && vr.videoId) {
              const title = vr.title?.runs?.[0]?.text || vr.title?.simpleText || "";
              const channel = vr.ownerText?.runs?.[0]?.text || "";
              const duration = vr.lengthText?.simpleText || "";
              const views = vr.viewCountText?.simpleText || "";
              videos.push({
                videoId: vr.videoId,
                title,
                channel,
                duration,
                views,
                url: `https://www.youtube.com/watch?v=${vr.videoId}`
              });
              if (videos.length >= limit) break;
            }
          }
          if (videos.length >= limit) break;
        }
      } catch (e) { }
    }

    if (videos.length === 0) {
      const idRegex = /"videoId":"([a-zA-Z0-9_-]{11})"/g;
      let match;
      const seen = new Set();
      while ((match = idRegex.exec(html)) !== null) {
        if (!seen.has(match[1])) {
          seen.add(match[1]);
          videos.push({
            videoId: match[1],
            title: "YouTube Video",
            channel: "",
            duration: "",
            views: "",
            url: `https://www.youtube.com/watch?v=${match[1]}`
          });
          if (videos.length >= limit) break;
        }
      }
    }
    if (videos.length > 0) {
      youTubeVideoCache.set(queryStr, { time: Date.now(), videos });
    }
    return videos;
  } catch (err) {
    return [];
  }
}

async function resolveYouTubeVideoUrl(query, options = {}) {
  const queryStr = String(query || "").trim();
  if (!queryStr) return "https://www.youtube.com";

  const videos = await resolveYouTubeVideos(queryStr, 15);
  if (videos.length === 0) {
    return `https://www.youtube.com/results?search_query=${encodeURIComponent(queryStr)}`;
  }

  // If a specific 1-indexed video number was requested (e.g. 1st, 2nd, 3rd)
  if (options.videoIndex && typeof options.videoIndex === 'number' && options.videoIndex > 0) {
    const idx = options.videoIndex - 1;
    if (idx < videos.length) {
      return videos[idx].url;
    }
  }

  // If an exact title match was requested
  if (options.matchTitle && typeof options.matchTitle === 'string') {
    const target = options.matchTitle.toLowerCase().trim();
    const found = videos.find(v => v.title.toLowerCase().includes(target) || target.includes(v.title.toLowerCase()));
    if (found) return found.url;
  }

  return videos[0].url;
}

async function resolveYouTubeMusicUrl(query) {
  try {
    const rawStr = String(query || "").trim();
    if (!rawStr) return "https://music.youtube.com";

    // Clean noise words so YouTube search locates the exact song
    const cleanQuery = rawStr
      .replace(/\b(?:from|on|in|at)\s+(?:youtube\s*music|yt\s*music|youtube|yt)\b/gi, "")
      .replace(/\b(?:youtube\s*music|yt\s*music)\b/gi, "")
      .replace(/^(?:play|start|listen\s+to)\s+/gi, "")
      .replace(/\b(?:song|track|music|audio|video)\b/gi, "")
      .trim();

    const queryStr = cleanQuery || rawStr;
    const searchUrl = "https://www.youtube.com/results?search_query=" + encodeURIComponent(queryStr + " song");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(searchUrl, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9'
      }
    });
    clearTimeout(timer);
    const html = await res.text();

    // 1. Try to parse ytInitialData for the most accurate top music video
    const initialDataMatch = html.match(/var ytInitialData = ({.+?});<\/script>/s) || html.match(/ytInitialData\s*=\s*({.+?});/);
    if (initialDataMatch) {
      try {
        const data = JSON.parse(initialDataMatch[1]);
        const contents = data.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];
        for (const section of contents) {
          const itemSection = section.itemSectionRenderer?.contents || [];
          for (const item of itemSection) {
            const vr = item.videoRenderer;
            if (vr && vr.videoId) {
              return "https://music.youtube.com/watch?v=" + vr.videoId;
            }
          }
        }
      } catch (e) { }
    }

    // 2. Direct videoId regex match fallback
    const match = html.match(/"videoId":"([a-zA-Z0-9_-]{11})"/);
    if (match && match[1]) {
      return "https://music.youtube.com/watch?v=" + match[1];
    }
    return "https://music.youtube.com/search?q=" + encodeURIComponent(queryStr);
  } catch (e) {
    return "https://music.youtube.com/search?q=" + encodeURIComponent(query);
  }
}

function buildGoogleImagesUrl(query) {
  const clean = String(query || "").trim();
  return `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(clean)}`;
}

function buildGoogleShoppingUrl(query) {
  const clean = String(query || "").trim();
  return `https://www.google.com/search?tbm=shop&q=${encodeURIComponent(clean)}`;
}

async function findVideoOnScreen(aiClient, frameBase64) {
  if (!aiClient) return null;
  try {
    const frame = frameBase64 || (await captureDesktopScreenshotBase64(1024, 576, 55));
    if (!frame) return null;
    const contents = [{
      role: "user",
      parts: [
        { inlineData: { mimeType: "image/jpeg", data: frame } },
        { text: "Analyze this screen capture. The user wants to play the YouTube video visible or focused on their screen.\nExtract the exact video title, channel name, or search query for this video.\nReturn JSON ONLY: {\"videoTitle\": \"...\", \"channel\": \"...\", \"searchQuery\": \"...\"}" }
      ]
    }];
    let response;
    try {
      response = await aiClient.models.generateContent({
        model: "gemini-3.5-flash-lite",
        contents,
        config: { maxOutputTokens: 300 }
      });
    } catch (vErr) {
      console.warn(`[findVideoOnScreen] Primary model failed (${vErr.message || 'error'}). Enforcing universal fallback to gemini-flash-lite-latest.`);
      response = await aiClient.models.generateContent({
        model: "gemini-flash-lite-latest",
        contents,
        config: { maxOutputTokens: 300 }
      });
    }
    const text = response.text || "";
    const match = text.match(/\{[\s\S]*\}/);
    return match ? JSON.parse(match[0]) : null;
  } catch (err) {
    console.error("[findVideoOnScreen Error]:", err.message);
    return null;
  }
}

async function identifySubjectOnScreen(aiClient, frameBase64, categoryHint = "flower or subject") {
  if (!aiClient) return null;
  try {
    const frame = frameBase64 || (await captureDesktopScreenshotBase64(1024, 576, 55));
    if (!frame) return null;
    const contents = [{
      role: "user",
      parts: [
        { inlineData: { mimeType: "image/jpeg", data: frame } },
        { text: `Analyze this screenshot. The user asked to see/search images or shopping for the ${categoryHint} visible on screen.\nIdentify the exact name or specific search query for the main object, flower, animal, product, or visual subject visible.\nReturn JSON ONLY: {\"searchTerm\": \"...\", \"description\": \"...\"}` }
      ]
    }];
    let response;
    try {
      response = await aiClient.models.generateContent({
        model: "gemini-3.5-flash-lite",
        contents,
        config: { maxOutputTokens: 300 }
      });
    } catch (sErr) {
      console.warn(`[identifySubjectOnScreen] Primary model failed (${sErr.message || 'error'}). Enforcing universal fallback to gemini-flash-lite-latest.`);
      response = await aiClient.models.generateContent({
        model: "gemini-flash-lite-latest",
        contents,
        config: { maxOutputTokens: 300 }
      });
    }
    const text = response.text || "";
    const match = text.match(/\{[\s\S]*\}/);
    return match ? JSON.parse(match[0]) : null;
  } catch (err) {
    console.error("[identifySubjectOnScreen Error]:", err.message);
    return null;
  }
}

async function checkProductPriceInfo(query) {
  try {
    const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(query + ' price buy online')}&hl=en`;
    const res = await fetch(searchUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9'
      }
    });
    const html = await res.text();
    const priceMatches = html.match(/(?:₹|\$|€|£)\s?[0-9,]+(?:\.[0-9]{2})?/g) || [];
    const uniquePrices = [...new Set(priceMatches)].slice(0, 5);
    return {
      query,
      foundPrices: uniquePrices,
      shoppingUrl: buildGoogleShoppingUrl(query)
    };
  } catch (e) {
    return {
      query,
      foundPrices: [],
      shoppingUrl: buildGoogleShoppingUrl(query)
    };
  }
}

function executeUIAutomationClick(targetText, controlType = "") {
  return new Promise((resolve) => {
    if (import_fs.default.existsSync(FAST_UIA_EXE)) {
      import_child_process.execFile(FAST_UIA_EXE, [String(targetText || "")], { timeout: 2000 }, (err, stdout) => {
        const res = String(stdout || "").trim();
        if (res.includes("INVOKED_PATTERN") || res.includes("CLICKED_COORDS")) {
          return resolve({ ok: true, detail: res });
        }
        return resolve({ ok: false, detail: res || (err ? err.message : "Not found") });
      });
      return;
    }

    const psCode = `
      Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,System.Windows.Forms,System.Drawing
      $src = @"
      using System;
      using System.Runtime.InteropServices;
      public class DpiHelper {
          [DllImport("user32.dll")]
          public static extern bool SetProcessDPIAware();
          [DllImport("user32.dll")]
          public static extern bool SetCursorPos(int X, int Y);
          [DllImport("user32.dll")]
          public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, int dwExtraInfo);
          public static void Click(int x, int y) {
              SetProcessDPIAware();
              SetCursorPos(x, y);
              System.Threading.Thread.Sleep(20);
              mouse_event(0x0002, 0, 0, 0, 0);
              System.Threading.Thread.Sleep(30);
              mouse_event(0x0004, 0, 0, 0, 0);
          }
      }
"@
      Add-Type -TypeDefinition $src -ErrorAction SilentlyContinue
      [DpiHelper]::SetProcessDPIAware()

      $root = [System.Windows.Automation.AutomationElement]::RootElement
      $target = '${(targetText || "").replace(/'/g, "''")}'.ToLower().Trim()
      
      $fg = [System.Windows.Automation.AutomationElement]::FocusedElement
      $windows = @()
      if ($fg) {
        $win = $fg
        while ($win -and $win -ne $root -and $win.Current.ControlType -ne [System.Windows.Automation.ControlType]::Window) {
          $win = [System.Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($win)
        }
        if ($win -and $win -ne $root) { $windows += $win }
      }
      
      $allWinCond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Window)
      $windows += $root.FindAll([System.Windows.Automation.TreeScope]::Children, $allWinCond)
      
      $foundElement = $null
      foreach ($w in $windows) {
        if (-not $w) { continue }
        $elems = $w.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
        foreach ($e in $elems) {
          $name = $e.Current.Name
          $aid = $e.Current.AutomationId
          $isMatch = $false
          if ($name -and $name.ToLower().Contains($target)) { $isMatch = $true }
          elseif ($aid -and $aid.ToLower().Contains($target)) { $isMatch = $true }
          
          if ($isMatch) {
            $foundElement = $e
            break
          }
        }
        if ($foundElement) { break }
      }
      
      if ($foundElement) {
        $pattern = $null
        try {
          $pattern = $foundElement.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
          if ($pattern) {
            $pattern.Invoke()
            Write-Output "INVOKED_PATTERN"
            exit 0
          }
        } catch { }
        
        try {
          $rect = $foundElement.Current.BoundingRectangle
          if ($rect.Width -gt 0 -and $rect.Height -gt 0) {
            $cx = [int]($rect.X + ($rect.Width / 2))
            $cy = [int]($rect.Y + ($rect.Height / 2))
            [DpiHelper]::Click($cx, $cy)
            Write-Output ("CLICKED_COORDS_" + $cx + "_" + $cy)
            exit 0
          }
        } catch { }
      }
      Write-Output "ELEMENT_NOT_FOUND"
    `;

    const encoded = Buffer.from(psCode, 'utf16le').toString('base64');
    import_child_process.execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { timeout: 3000 }, (err, stdout) => {
      const res = String(stdout || "").trim();
      if (res.includes("INVOKED_PATTERN") || res.includes("CLICKED_COORDS")) {
        resolve({ ok: true, detail: res });
      } else {
        resolve({ ok: false, detail: res || (err ? err.message : "Not found") });
      }
    });
  });
}

function clickPhysicalDirect(targetX, targetY, type = "left") {
  return new Promise((resolve) => {
    const x = Math.round(Number(targetX) || 0);
    const y = Math.round(Number(targetY) || 0);
    let btn = "left";
    if (type === "right" || (typeof type === 'object' && type?.button === 'right')) {
      btn = "right";
    } else if (type === "double" || type === "doubleClick" || (typeof type === 'object' && type?.double)) {
      btn = "double";
    }

    if (import_fs.default.existsSync(FAST_CLICK_EXE)) {
      import_child_process.execFile(FAST_CLICK_EXE, [String(x), String(y), btn], { timeout: 1500 }, (err, stdout) => {
        return resolve({ ok: !err, detail: String(stdout || "").trim(), targetX: x, targetY: y });
      });
      return;
    }

    const ps = `
      $src = @"
      using System;
      using System.Runtime.InteropServices;
      using System.Threading;

      public class MouseClickDriver {
          [DllImport("user32.dll")]
          public static extern bool SetProcessDPIAware();
          [DllImport("user32.dll")]
          public static extern bool SetCursorPos(int X, int Y);
          [DllImport("user32.dll")]
          public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, int dwExtraInfo);

          public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
          public const uint MOUSEEVENTF_LEFTUP = 0x0004;

          public static void Click(int x, int y) {
              SetProcessDPIAware();
              SetCursorPos(x, y);
              Thread.Sleep(20);
              mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0);
              Thread.Sleep(30);
              mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, 0);
          }
      }
"@
      Add-Type -TypeDefinition $src -ErrorAction SilentlyContinue
      [MouseClickDriver]::Click(${targetX}, ${targetY})
      Write-Output "CLICKED_${targetX}_${targetY}"
    `;
    const encoded = Buffer.from(ps, 'utf16le').toString('base64');
    import_child_process.execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], (err, stdout) => {
      resolve({ ok: true, detail: String(stdout || "").trim(), targetX, targetY });
    });
  });
}

function executeFastOcrClick(targetText) {
  return new Promise((resolve) => {
    if (!targetText || typeof targetText !== "string") return resolve({ ok: false });
    const clean = targetText.trim();
    if (!clean) return resolve({ ok: false });

    if (import_fs.default.existsSync(FAST_OCR_EXE)) {
      import_child_process.execFile(FAST_OCR_EXE, ["find", clean], { timeout: 1200, windowsHide: true }, (err, stdout) => {
        if (!err && stdout) {
          const match = String(stdout).trim().match(/^FOUND:(\d+),(\d+):(.*)$/);
          if (match) {
            const x = parseInt(match[1], 10);
            const y = parseInt(match[2], 10);
            console.log(`[FastOCR Direct Match] Found "${match[3]}" at physical (${x}, ${y})`);
            clickPhysicalDirect(x, y).then((clickRes) => {
              resolve({ ok: true, detail: `FastOCR clicked "${match[3]}" at (${x}, ${y})`, targetX: x, targetY: y });
            });
            return;
          }
        }
        resolve({ ok: false });
      });
      return;
    }
    resolve({ ok: false });
  });
}

async function executeFastOcrTokenMatch(targetText) {
  if (!serverOcrProvider || !targetText) return { ok: false };
  try {
    const matchObj = await serverOcrProvider.findToken(targetText);
    if (matchObj && matchObj.match && typeof matchObj.match.cx === "number" && typeof matchObj.match.cy === "number") {
      const { cx, cy, rawText } = matchObj.match;
      console.log(`[FastOCR Phrase Match] Matched "${rawText}" at (${cx}, ${cy}) [${matchObj.confidence || 'PHRASE'}]`);
      const clickRes = await clickPhysicalDirect(cx, cy);
      return { ok: true, detail: `OCR Phrase matched "${rawText}" at (${cx}, ${cy})`, targetX: cx, targetY: cy, score: matchObj.score };
    }
  } catch (e) { }
  return { ok: false };
}

function extractProductIndex(str) {
  if (!str) return null;
  const s = String(str || "").toLowerCase().trim();
  const wordMap = {
    "first": 1, "1st": 1,
    "second": 2, "2nd": 2,
    "third": 3, "3rd": 3,
    "fourth": 4, "4th": 4,
    "fifth": 5, "5th": 5,
    "sixth": 6, "6th": 6,
    "seventh": 7, "7th": 7,
    "eighth": 8, "8th": 8,
    "ninth": 9, "9th": 9,
    "tenth": 10, "10th": 10
  };
  for (const [w, num] of Object.entries(wordMap)) {
    if (new RegExp(`\\b${w}\\b`).test(s)) return num;
  }
  const digitMatch = s.match(/\b(\d+)(?:st|nd|rd|th)?\s*(?:product|item|one|result|card|option)?\b/);
  if (digitMatch) return parseInt(digitMatch[1], 10);
  return null;
}


// Helper to parse any bounding box scale ([0, 1], [0, 1000], or raw pixels) to accurate physical coordinates
function parseNormalizedBoundingBox(box, physWidth = 1920, physHeight = 1080) {
  if (!Array.isArray(box) || box.length !== 4) return { ok: false };
  const [ymin, xmin, ymax, xmax] = box.map(Number);
  if (isNaN(ymin) || isNaN(xmin) || isNaN(ymax) || isNaN(xmax)) return { ok: false };
  if (ymin === 0 && xmin === 0 && ymax === 0 && xmax === 0) return { ok: false };

  const maxVal = Math.max(Math.abs(ymin), Math.abs(xmin), Math.abs(ymax), Math.abs(xmax));
  if (maxVal <= 0) return { ok: false };

  let targetX, targetY;
  if (maxVal <= 1.05) {
    // Float normalized [0.0, 1.0]
    targetX = Math.round(((xmin + xmax) / 2.0) * physWidth);
    targetY = Math.round(((ymin + ymax) / 2.0) * physHeight);
  } else if (maxVal <= 1005) {
    // Standard Gemini [0, 1000]
    targetX = Math.round(((xmin + xmax) / 2000.0) * physWidth);
    targetY = Math.round(((ymin + ymax) / 2000.0) * physHeight);
  } else if (maxVal <= physWidth * 1.5) {
    // Raw desktop/image pixels
    targetX = Math.round((xmin + xmax) / 2.0);
    targetY = Math.round((ymin + ymax) / 2.0);
  } else {
    // Arbitrary scale (e.g. 10000)
    targetX = Math.round(((xmin + xmax) / (2.0 * maxVal)) * physWidth);
    targetY = Math.round(((ymin + ymax) / (2.0 * maxVal)) * physHeight);
  }

  // Clamping to safe screen boundaries
  targetX = Math.max(15, Math.min(physWidth - 15, targetX));
  targetY = Math.max(15, Math.min(physHeight - 15, targetY));
  return { ok: true, targetX, targetY };
}

// Rapid vision model call with automatic key rotation and reliable timeouts
async function callVisionModelWithFailover(prompt, frameBase64, maxTokens = 600, timeoutMs = 4000) {
  if (!frameBase64) return null;
  const allKeys = getGeminiApiKeys();
  if (allKeys.length === 0) return null;

  const now = Date.now();
  // Prioritize keys that are not on cooldown
  const sortedKeys = [...allKeys].sort((a, b) => (keyCooldowns.get(a) || 0) - (keyCooldowns.get(b) || 0));
  const candidateModels = ["gemini-3.5-flash-lite", "gemini-flash-lite-latest", "gemini-3.6-flash"];

  for (const apiKey of sortedKeys) {
    if ((keyCooldowns.get(apiKey) || 0) > now + 15000 && sortedKeys.indexOf(apiKey) < sortedKeys.length - 1) {
      continue;
    }

    for (const modelName of candidateModels) {
      try {
        const client = new import_genai2.GoogleGenAI({ apiKey });
        const apiCall = client.models.generateContent({
          model: modelName,
          contents: [{
            role: "user",
            parts: [
              { inlineData: { mimeType: "image/jpeg", data: frameBase64 } },
              { text: prompt }
            ]
          }],
          config: { maxOutputTokens: maxTokens }
        });

        let timer;
        const timeoutPromise = new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("Vision call timed out")), timeoutMs);
        });

        const response = await Promise.race([apiCall, timeoutPromise]);
        clearTimeout(timer);
        const text = response.text || "";
        if (text && text.trim()) {
          return text;
        }
      } catch (err) {
        console.warn(`[Vision Failover] Key ...${apiKey.slice(-6)} model ${modelName} failed (${err.message || 'error'}).`);
        if (err.message && (err.message.includes('429') || err.message.includes('quota'))) {
          markKeyCooldown(apiKey, 30000);
          break; // Try next key if rate limited
        }
      }
    }
  }
  return null;
}

/**
 * Universal Screen Visual Element Grounding & Physical Click Engine
 * 1. Activates screen sharing immediately to notify client & enable stream
 * 2. Captures single frame of non-continuous real-time screen imagery (<100ms via FastScreenCap)
 * 3. Builds Desktop Element Map (full screen interactive element indexing)
 * 4. Ground target query, confirms element type (image, link, button, video, etc.)
 * 5. Dispatches authentic physical mouse click via FastClick.exe
 */
async function performScreenVisualElementClick(aiClient, targetQuery, options = {}) {
  try {
    const rawTarget = String(targetQuery || "").trim();
    if (!rawTarget) {
      return { ok: false, error: "No target element specified to click." };
    }

    const preferredType = options.preferredType || null;
    let ordinal = options.ordinal || null;
    if (!ordinal) {
      ordinal = extractProductIndex(rawTarget);
    }
    const button = options.button || "left";
    const clientSocket = options.clientWs || activeClientWs;

    console.log(`[Screen Visual Click] Grounding & clicking target: "${rawTarget}" (type: ${preferredType || 'any'}, ordinal: ${ordinal || 'none'})...`);

    // 1. FastOCR instant match for pure text (non-ordinal, non-media) (<80ms)
    const isOrdinalOrMedia = ordinal !== null || preferredType === 'image' || preferredType === 'video' || /\b(?:image|photo|picture|video|thumbnail|icon|logo|banner)\b/i.test(rawTarget);
    if (!isOrdinalOrMedia) {
      const fastOcrRes = await executeFastOcrClick(rawTarget);
      if (fastOcrRes && fastOcrRes.ok) {
        console.log(`[Screen Visual Click] FastOCR instant match for "${rawTarget}" at (${fastOcrRes.targetX}, ${fastOcrRes.targetY})`);
        return {
          ok: true,
          elementType: "text",
          targetX: fastOcrRes.targetX,
          targetY: fastOcrRes.targetY,
          detail: fastOcrRes.detail || `Clicked text "${rawTarget}"`
        };
      }
    }

    // 2. Subtle element locator glow (Screen sharing is NOT activated for native clicks)
    if (clientSocket && clientSocket.readyState === 1) {
      try {
        clientSocket.send(JSON.stringify({
          type: "screen_glow",
          action: "flash",
          duration: 1200,
          label: `LOCATING ${preferredType ? preferredType.toUpperCase() : 'ELEMENT'}…`
        }));
      } catch (wsErr) {
        // silent
      }
    }

    // 3. Capture a single frame of non-continuous real-time screen imagery (<100ms via FastScreenCap)
    let frame = options.frameBase64 || null;
    let physWidth = 1920;
    let physHeight = 1080;

    if (!frame) {
      const cap = await captureDesktopScreenshotDetailed(1920, 1080, 75);
      if (cap && cap.base64) {
        frame = cap.base64;
        physWidth = cap.width || 1920;
        physHeight = cap.height || 1080;
      }
    }

    if (!frame) {
      return { ok: false, error: "Unable to capture desktop screen imagery for visual grounding." };
    }

    // 4. Build Desktop Element Map & ground target
    console.log(`[Screen Visual Click] Constructing Desktop Element Map on ${physWidth}x${physHeight}...`);
    const elementMap = await buildDesktopElementMap(frame, physWidth, physHeight, {
      aiClient,
      visionCaller: callVisionModelWithFailover
    });

    let grounded = elementMap.ground(rawTarget, {
      preferredType,
      ordinal
    });

    // 5. Fallback if not directly matched in full map: targeted visual prompt
    if (!grounded || !grounded.found) {
      console.log(`[Screen Visual Click] Element map did not contain match for "${rawTarget}". Trying targeted vision query...`);
      const targetPrompt = `Locate "${rawTarget}" on this screen capture.
Return ONLY JSON:
{"found": true, "type": "image|link|button|video|element", "description": "<brief description>", "box_2d": [ymin, xmin, ymax, xmax]}
where box_2d coordinates are normalized integers from 0 to 1000.
If not found, return: {"found": false}`;

      const rawAiText = await callVisionModelWithFailover(targetPrompt, frame, 300, 4000);
      if (rawAiText) {
        const jsonMatch = rawAiText.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          try {
            const parsed = JSON.parse(jsonMatch[0]);
            if (parsed.found && Array.isArray(parsed.box_2d)) {
              const bbox = parseNormalizedBoundingBox(parsed.box_2d, physWidth, physHeight);
              if (bbox.ok) {
                grounded = {
                  found: true,
                  id: "targeted-match",
                  confirmedType: parsed.type || preferredType || "element",
                  label: parsed.description || rawTarget,
                  targetX: bbox.targetX,
                  targetY: bbox.targetY,
                  bounds: { ymin: parsed.box_2d[0], xmin: parsed.box_2d[1], ymax: parsed.box_2d[2], xmax: parsed.box_2d[3] }
                };
              }
            }
          } catch (pe) { }
        }
      }
    }

    if (!grounded || !grounded.found) {
      return { ok: false, error: `Could not visually locate "${rawTarget}" on screen.` };
    }

    // 6. Confirm Element Type & Physical Coordinates
    const targetX = grounded.targetX ?? (grounded.center && grounded.center.x);
    const targetY = grounded.targetY ?? (grounded.center && grounded.center.y);
    const confirmedType = grounded.confirmedType || grounded.type || preferredType || "element";
    const confirmedLabel = grounded.label || rawTarget;

    if (typeof targetX !== 'number' || typeof targetY !== 'number') {
      return { ok: false, error: `Invalid coordinates resolved for "${rawTarget}".` };
    }

    console.log(`[Screen Visual Click] Target visually confirmed! Type: "${confirmedType}", Label: "${confirmedLabel}", Physical Coordinates: (${targetX}, ${targetY})`);

    // 7. Execute Physical Mouse Click at coordinates
    const clickRes = await clickPhysicalDirect(targetX, targetY, button);
    console.log(`[Screen Visual Click] Physical mouse click dispatched to (${targetX}, ${targetY}):`, clickRes.detail);

    return {
      ok: true,
      elementType: confirmedType,
      elementLabel: confirmedLabel,
      targetX,
      targetY,
      detail: clickRes.detail || `Clicked ${confirmedType} "${confirmedLabel}" at (${targetX}, ${targetY})`,
      element: grounded
    };
  } catch (err) {
    console.error("[Screen Visual Click Error]:", err);
    return { ok: false, error: err.message };
  }
}

async function locateAndClickVideoOnScreen(aiClient, videoIndex = 1, ordinal = "", description = "", frameBase64 = null) {
  try {
    let targetNum = Number(videoIndex) || 1;
    let ordText = ordinal || (targetNum === 1 ? "1st" : targetNum === 2 ? "2nd" : targetNum === 3 ? "3rd" : targetNum === 4 ? "4th" : targetNum === 5 ? "5th" : `${targetNum}th`);
    const query = description || `${ordText} video`;
    const res = await performScreenVisualElementClick(aiClient, query, {
      preferredType: "video",
      ordinal: targetNum,
      frameBase64
    });
    if (res && res.ok) {
      return {
        ok: true,
        videoTitle: res.elementLabel || description || `video #${targetNum}`,
        targetX: res.targetX,
        targetY: res.targetY,
        detail: res.detail
      };
    }
    return { ok: false, error: res?.error || `Could not locate video #${targetNum} on screen.` };
  } catch (err) {
    console.error("[Video Grounding Error]:", err.message);
    return { ok: false, error: err.message };
  }
}

async function locateAndClickImageOnScreen(aiClient, imageIndex = 1, ordinal = "", description = "", frameBase64 = null) {
  try {
    let targetNum = Number(imageIndex) || 1;
    let ordText = ordinal || (targetNum === 1 ? "1st" : targetNum === 2 ? "2nd" : targetNum === 3 ? "3rd" : targetNum === 4 ? "4th" : targetNum === 5 ? "5th" : `${targetNum}th`);
    const query = description || `${ordText} image`;
    const res = await performScreenVisualElementClick(aiClient, query, {
      preferredType: "image",
      ordinal: targetNum,
      frameBase64
    });
    if (res && res.ok) {
      return {
        ok: true,
        imageDescription: res.elementLabel || description || `image #${targetNum}`,
        targetX: res.targetX,
        targetY: res.targetY,
        detail: res.detail
      };
    }
    return { ok: false, error: res?.error || `Could not locate image #${targetNum} on screen.` };
  } catch (err) {
    console.error("[Image Grounding Error]:", err.message);
    return { ok: false, error: err.message };
  }
}

async function locateAndClickProductOnScreen(aiClient, productIndex = 1, ordinal = "", description = "", frameBase64 = null) {
  try {
    let targetNum = Number(productIndex) || 1;
    let ordText = ordinal || `${targetNum}th`;
    if (targetNum === 1) ordText = "1st";
    else if (targetNum === 2) ordText = "2nd";
    else if (targetNum === 3) ordText = "3rd";
    else if (targetNum === 4) ordText = "4th";
    const query = description || `${ordText} product`;
    const res = await performScreenVisualElementClick(aiClient, query, {
      preferredType: "product",
      ordinal: targetNum,
      frameBase64
    });
    if (res && res.ok) {
      return {
        ok: true,
        productTitle: res.elementLabel || description || `product #${targetNum}`,
        targetX: res.targetX,
        targetY: res.targetY,
        detail: res.detail
      };
    }
    return { ok: false, error: res?.error || `Could not locate product #${targetNum} on screen.` };
  } catch (err) {
    console.error("[Product Grounding Error]:", err.message);
    return { ok: false, error: err.message };
  }
}

async function precisionVisionClick(aiClient, targetDescription, frameBase64) {
  try {
    const res = await performScreenVisualElementClick(aiClient, targetDescription, {
      frameBase64
    });
    if (res && res.ok) {
      return {
        ok: true,
        detail: res.detail,
        targetX: res.targetX,
        targetY: res.targetY,
        element: res.element
      };
    }
    return { ok: false, error: res?.error || "Target not located on screen" };
  } catch (err) {
    console.error("[Precision Vision Grounding Error]:", err.message);
    return { ok: false, error: err.message };
  }
}

function executeMediaPlaybackControl(action, options = {}) {
  return new Promise((resolve) => {
    let act = String(action || "").toLowerCase().trim();
    let count = 1;

    if (act.includes("2x") || options.speed === "2x" || options.speed === 2 || act === "speed2x" || act === "speed_up" || act === "fast_speed") {
      act = "speed2x";
    } else if (act.includes("1x") || options.speed === "1x" || options.speed === 1 || act === "normal_speed" || act === "reset_speed" || act === "speed_normal") {
      act = "speed_normal";
    } else if (act.includes("0.5x") || options.speed === "0.5x" || act === "slow_down" || act === "speed_down") {
      act = "speed_down";
    } else if (act.includes("rewind") || act.includes("backward") || act.includes("back") || act === "rewind10") {
      act = "rewind10";
      if (options.seconds && options.seconds > 10) {
        count = Math.max(1, Math.round(options.seconds / 10));
      }
    } else if (act.includes("forward") || act.includes("skip") || act === "forward10" || act === "fast_forward") {
      act = "forward10";
      if (options.seconds && options.seconds > 10) {
        count = Math.max(1, Math.round(options.seconds / 10));
      }
    } else if (act === "play" || act === "pause" || act === "play_pause" || act === "toggle_play") {
      act = "play";
    } else if (act === "fullscreen" || act === "full_screen") {
      act = "fullscreen";
    } else if (act === "mute" || act === "unmute") {
      act = "mute";
    }

    if (import_fs.default.existsSync(FAST_KEYS_EXE)) {
      import_child_process.execFile(FAST_KEYS_EXE, [act, String(count)], { timeout: 1500 }, (err, stdout) => {
        resolve({ ok: !err, detail: String(stdout || "").trim(), action: act, count });
      });
      return;
    }

    let keyStr = "";
    if (act === "forward10") keyStr = "l".repeat(count);
    else if (act === "rewind10") keyStr = "j".repeat(count);
    else if (act === "speed2x") keyStr = "+(.)+(.)+(.)+(.)";
    else if (act === "speed_normal") keyStr = "+(,)+(,)+(,)+(,)";
    else if (act === "speed_down") keyStr = "+(,)+(,)";
    else if (act === "play") keyStr = "k";
    else if (act === "fullscreen") keyStr = "f";
    else if (act === "mute") keyStr = "m";

    if (keyStr) {
      const psCmd = `powershell -NoProfile -Command "$wshell = New-Object -ComObject wscript.shell; $wshell.SendKeys('${keyStr}')"`;
      import_child_process.exec(psCmd, () => resolve({ ok: true, detail: act }));
    } else {
      resolve({ ok: false, detail: "Unknown action" });
    }
  });
}

function sendDesktopKeyAction(action) {
  let keyStr = "";
  switch (String(action || "").toLowerCase()) {
    case "scrolldown":
    case "scroll_down":
    case "pagedown":
    case "down":
      keyStr = "{PGDN}";
      break;
    case "scrollup":
    case "scroll_up":
    case "pageup":
    case "up":
      keyStr = "{PGUP}";
      break;
    case "enter":
      keyStr = "{ENTER}";
      break;
    case "space":
    case "playpause":
      keyStr = " ";
      break;
    case "tab":
      keyStr = "{TAB}";
      break;
    case "escape":
      keyStr = "{ESC}";
      break;
    case "newtab":
      keyStr = "^t";
      break;
    case "closetab":
      keyStr = "^w";
      break;
    case "back":
      keyStr = "%{LEFT}";
      break;
    case "forward":
      keyStr = "%{RIGHT}";
      break;
    default:
      keyStr = action;
  }
  const psCmd = `powershell -NoProfile -Command "$wshell = New-Object -ComObject wscript.shell; $wshell.SendKeys('${keyStr}')"`;
  import_child_process.exec(psCmd);
}


async function resolveTargetWebUrl(inputStr) {
  if (!inputStr) return "https://www.google.com";
  let raw = String(inputStr).trim();
  let lower = raw.toLowerCase().trim();
  if (lower.includes("new tab") || lower === "newtab" || lower === "tab") {
    return "about:blank";
  }
  const isPlayCommand = /^(play)\s+/i.test(lower);

  // If already a full URL
  if (raw.startsWith('http://') || raw.startsWith('https://')) return raw;

  // Clean command prefixes
  let str = lower.replace(/^(open|launch|go to|show|view|search for|search|visit|take me to|navigate to|play|find|buy|look for|get)\s+/, '').trim();
  str = str.replace(/\s+(website|web|page|app|site)$/, '').trim();

  // Instagram exact account patterns: "search this account <user>", "account <user>", "instagram account <user>", "@<user>", etc.
  const instaAccMatch = raw.match(/(?:search\s+)?(?:this\s+account|account|user|profile)\s+@?([a-zA-Z0-9._]+)/i) ||
    raw.match(/(?:(?:search|open|find|visit|show)\s+)?(?:instagram|insta|ig)\s+(?:account|user|profile|for)?\s*@?([a-zA-Z0-9._]+)/i) ||
    str.match(/^@([a-zA-Z0-9._]+)$/) ||
    raw.match(/(?:https?:\/\/)?(?:www\.)?instagram\.com\/([a-zA-Z0-9._]+)\/?/i);
  if (instaAccMatch && instaAccMatch[1]) {
    const candidateUser = instaAccMatch[1].replace(/^@/, '').trim();
    if (candidateUser && !['reels', 'direct', 'inbox', 'messages', 'notifications', 'activity', 'explore', 'stories', 'accounts', 'website', 'web', 'page', 'app', 'site'].includes(candidateUser.toLowerCase())) {
      return `https://www.instagram.com/${candidateUser}/`;
    }
  }

  // --- Platform Targeted Search Matchers (e.g. "rubics cube from amazon", "iphone on flipkart", "python on youtube") ---
  // 1. Amazon Search
  const amazonMatch = str.match(/^(.+?)\s+(?:on|from|in|at)\s+amazon(?:\.com|\.in)?$/i) ||
    str.match(/^amazon(?:\.com|\.in)?\s+(?:for|search|search\s+for)?\s*(.+)$/i);
  if (amazonMatch && amazonMatch[1] && amazonMatch[1].trim() && !['open', 'go', 'visit', 'show', 'launch', 'home', 'homepage'].includes(amazonMatch[1].trim())) {
    return `https://www.amazon.com/s?k=${encodeURIComponent(amazonMatch[1].trim())}`;
  }

  // 2. Flipkart Search
  const flipkartMatch = str.match(/^(.+?)\s+(?:on|from|in|at)\s+flipkart(?:\.com)?$/i) ||
    str.match(/^flipkart(?:\.com)?\s+(?:for|search|search\s+for)?\s*(.+)$/i);
  if (flipkartMatch && flipkartMatch[1] && flipkartMatch[1].trim() && !['open', 'go', 'visit', 'show', 'launch', 'home', 'homepage'].includes(flipkartMatch[1].trim())) {
    return `https://www.flipkart.com/search?q=${encodeURIComponent(flipkartMatch[1].trim())}`;
  }

  // 2.5 YouTube Music Search / Play
  const ytmMatch = str.match(/^(.+?)\s+(?:on|from|in|at)\s+(?:youtube\s*music|yt\s*music)$/i) ||
    str.match(/^(?:youtube\s*music|yt\s*music)\s+(?:for|search|search\s+for|play)?\s*(.+)$/i);
  if (ytmMatch && ytmMatch[1] && ytmMatch[1].trim() && !['open', 'go', 'visit', 'show', 'launch', 'home', 'homepage'].includes(ytmMatch[1].trim())) {
    try {
      const resolvedYtm = await resolveYouTubeMusicUrl(ytmMatch[1].trim());
      if (resolvedYtm) return resolvedYtm;
    } catch (e) { }
    return `https://music.youtube.com/search?q=${encodeURIComponent(ytmMatch[1].trim())}`;
  }

  // 3. YouTube Search
  const ytMatch = str.match(/^(.+?)\s+(?:on|from|in|at)\s+(?:youtube|yt)$/i) ||
    str.match(/^(?:youtube|yt)\s+(?:for|search|search\s+for)?\s*(.+)$/i);
  if (ytMatch && ytMatch[1] && ytMatch[1].trim() && !['open', 'go', 'visit', 'show', 'launch', 'home', 'homepage'].includes(ytMatch[1].trim())) {
    return `https://www.youtube.com/results?search_query=${encodeURIComponent(ytMatch[1].trim())}`;
  }

  // 4. eBay Search
  const ebayMatch = str.match(/^(.+?)\s+(?:on|from|in|at)\s+ebay(?:\.com)?$/i) ||
    str.match(/^ebay(?:\.com)?\s+(?:for|search|search\s+for)?\s*(.+)$/i);
  if (ebayMatch && ebayMatch[1] && ebayMatch[1].trim() && !['open', 'go', 'visit', 'show', 'launch', 'home', 'homepage'].includes(ebayMatch[1].trim())) {
    return `https://www.ebay.com/sch/i.html?_nkw=${encodeURIComponent(ebayMatch[1].trim())}`;
  }

  // 5. Walmart Search
  const walmartMatch = str.match(/^(.+?)\s+(?:on|from|in|at)\s+walmart(?:\.com)?$/i) ||
    str.match(/^walmart(?:\.com)?\s+(?:for|search|search\s+for)?\s*(.+)$/i);
  if (walmartMatch && walmartMatch[1] && walmartMatch[1].trim() && !['open', 'go', 'visit', 'show', 'launch', 'home', 'homepage'].includes(walmartMatch[1].trim())) {
    return `https://www.walmart.com/search?q=${encodeURIComponent(walmartMatch[1].trim())}`;
  }

  // 6. Reddit Search
  const redditMatch = str.match(/^(.+?)\s+(?:on|from|in|at)\s+reddit(?:\.com)?$/i) ||
    str.match(/^reddit(?:\.com)?\s+(?:for|search|search\s+for)?\s*(.+)$/i);
  if (redditMatch && redditMatch[1] && redditMatch[1].trim() && !['open', 'go', 'visit', 'show', 'launch', 'home', 'homepage'].includes(redditMatch[1].trim())) {
    return `https://www.reddit.com/search/?q=${encodeURIComponent(redditMatch[1].trim())}`;
  }

  // 7. GitHub Search
  const githubMatch = str.match(/^(.+?)\s+(?:on|from|in|at)\s+github(?:\.com)?$/i) ||
    str.match(/^github(?:\.com)?\s+(?:for|search|search\s+for)?\s*(.+)$/i);
  if (githubMatch && githubMatch[1] && githubMatch[1].trim() && !['open', 'go', 'visit', 'show', 'launch', 'home', 'homepage'].includes(githubMatch[1].trim())) {
    return `https://github.com/search?q=${encodeURIComponent(githubMatch[1].trim())}`;
  }

  // 8. Twitter/X Search
  const twitterMatch = str.match(/^(.+?)\s+(?:on|from|in|at)\s+(?:twitter|x)(?:\.com)?$/i) ||
    str.match(/^(?:twitter|x)\s+(?:for|search|search\s+for)?\s*(.+)$/i);
  if (twitterMatch && twitterMatch[1] && twitterMatch[1].trim() && !['open', 'go', 'visit', 'show', 'launch', 'home', 'homepage'].includes(twitterMatch[1].trim())) {
    return `https://x.com/search?q=${encodeURIComponent(twitterMatch[1].trim())}`;
  }

  // 9. Google Search
  const googleMatch = str.match(/^(.+?)\s+(?:on|from|in|at)\s+google(?:\.com)?$/i) ||
    str.match(/^google(?:\.com)?\s+(?:for|search|search\s+for)?\s*(.+)$/i);
  if (googleMatch && googleMatch[1] && googleMatch[1].trim() && !['open', 'go', 'visit', 'show', 'launch', 'home', 'homepage'].includes(googleMatch[1].trim())) {
    return `https://www.google.com/search?q=${encodeURIComponent(googleMatch[1].trim())}`;
  }

  // Typo & Synonym mappings
  if (/^(?:insta|instaram|instgram|instgrum|instgaram|ig)$/i.test(str)) return 'https://www.instagram.com';
  if (/^(?:facbook|facebok|facebook|fb)$/i.test(str)) return 'https://www.facebook.com';
  if (/^(?:whatapp|whatsapp|wa)(?:\s*web)?$/i.test(str) || /^web\s*(?:whatapp|whatsapp|wa)$/i.test(str)) return 'https://web.whatsapp.com';
  if (/^(?:youtub|youtube|yt)$/i.test(str)) return 'https://www.youtube.com';
  if (/^(?:twiter|twitter|twt|x)$/i.test(str)) return 'https://x.com';
  if (/^(?:gmai|gmail)$/i.test(str)) return 'https://mail.google.com';
  if (/^(?:google\s*messages?|android\s*messages?|messages?|sms|rcs)$/i.test(str)) return 'https://messages.google.com/web';
  if (/^(?:spotfy|spotify)$/i.test(str)) return 'https://open.spotify.com';

  // Explicit Map for popular platforms
  const siteMap = {
    // Social Media
    'instagram': 'https://www.instagram.com',
    'insta': 'https://www.instagram.com',
    'facebook': 'https://www.facebook.com',
    'fb': 'https://www.facebook.com',
    'whatsapp': 'https://web.whatsapp.com',
    'twitter': 'https://x.com',
    'x': 'https://x.com',
    'linkedin': 'https://www.linkedin.com',
    'reddit': 'https://www.reddit.com',
    'pinterest': 'https://www.pinterest.com',
    'snapchat': 'https://www.snapchat.com',
    'tiktok': 'https://www.tiktok.com',
    'threads': 'https://www.threads.net',
    'tumblr': 'https://www.tumblr.com',
    'discord': 'https://discord.com',
    'telegram': 'https://web.telegram.org',

    // Video & Streaming
    'youtube': 'https://www.youtube.com',
    'yt': 'https://www.youtube.com',
    'netflix': 'https://www.netflix.com',
    'prime video': 'https://www.primevideo.com',
    'primevideo': 'https://www.primevideo.com',
    'amazon prime': 'https://www.primevideo.com',
    'disney': 'https://www.disneyplus.com',
    'disney plus': 'https://www.disneyplus.com',
    'hulu': 'https://www.hulu.com',
    'max': 'https://www.max.com',
    'hbo': 'https://www.max.com',
    'twitch': 'https://www.twitch.tv',
    'hotstar': 'https://www.hotstar.com',
    'jiocinema': 'https://www.jiocinema.com',
    'crunchyroll': 'https://www.crunchyroll.com',

    // Music & Audio
    'spotify': 'https://open.spotify.com',
    'youtube music': 'https://music.youtube.com',
    'yt music': 'https://music.youtube.com',
    'soundcloud': 'https://soundcloud.com',
    'jiosaavn': 'https://www.jiosaavn.com',
    'saavn': 'https://www.jiosaavn.com',
    'gaana': 'https://gaana.com',
    'apple music': 'https://music.apple.com',

    // AI & Developer Tools
    'chatgpt': 'https://chat.openai.com',
    'openai': 'https://chat.openai.com',
    'claude': 'https://claude.ai',
    'copilot': 'https://copilot.microsoft.com',
    'gemini': 'https://gemini.google.com',
    'github': 'https://github.com',
    'gitlab': 'https://gitlab.com',
    'stackoverflow': 'https://stackoverflow.com',
    'stack overflow': 'https://stackoverflow.com',
    'huggingface': 'https://huggingface.co',
    'kaggle': 'https://www.kaggle.com',
    'replit': 'https://replit.com',
    'leetcode': 'https://leetcode.com',
    'codepen': 'https://codepen.io',
    'vercel': 'https://vercel.com',
    'figma': 'https://www.figma.com',
    'canva': 'https://www.canva.com',
    'notion': 'https://www.notion.so',

    // Shopping & E-Commerce
    'amazon': 'https://www.amazon.com',
    'flipkart': 'https://www.flipkart.com',
    'ebay': 'https://www.ebay.com',
    'walmart': 'https://www.walmart.com',
    'myntra': 'https://www.myntra.com',
    'meesho': 'https://www.meesho.com',
    'etsy': 'https://www.etsy.com',

    // Productivity, Mail, Messages & Search
    'google': 'https://www.google.com',
    'gmail': 'https://mail.google.com',
    'email': 'https://mail.google.com',
    'gmail compose': 'https://mail.google.com/mail/u/0/?view=cm&fs=1',
    'compose email': 'https://mail.google.com/mail/u/0/?view=cm&fs=1',
    'google messages': 'https://messages.google.com/web',
    'google message': 'https://messages.google.com/web',
    'messages': 'https://messages.google.com/web',
    'messages web': 'https://messages.google.com/web',
    'android messages': 'https://messages.google.com/web',
    'sms': 'https://messages.google.com/web',
    'rcs': 'https://messages.google.com/web',
    'outlook': 'https://outlook.live.com',
    'drive': 'https://drive.google.com',
    'google drive': 'https://drive.google.com',
    'docs': 'https://docs.google.com',
    'sheets': 'https://sheets.google.com',
    'slides': 'https://slides.google.com',
    'calendar': 'https://calendar.google.com',
    'translate': 'https://translate.google.com',
    'quora': 'https://www.quora.com',
    'medium': 'https://medium.com',

    // Gaming
    'roblox': 'https://www.roblox.com',
    'steam': 'https://store.steampowered.com',
    'epic games': 'https://store.epicgames.com',
    'chess': 'https://www.chess.com',
    'poki': 'https://poki.com'
  };

  // Exact Match Check (to avoid greedy substring collisions)
  if (siteMap[str]) return siteMap[str];
  const normalizedKey = str.replace(/\s+/g, '');
  for (const key of Object.keys(siteMap)) {
    if (key === str || key.replace(/\s+/g, '') === normalizedKey) return siteMap[key];
  }

  if (isPlayCommand) {
    return await resolveYouTubeMusicUrl(str);
  }

  // If string contains a domain dot (e.g., example.org, site.co.in)
  if (str.includes('.')) {
    return 'https://' + str;
  }

  // Single word fallback -> https://www.word.com
  if (/^[a-z0-9-]+$/i.test(str)) {
    return 'https://www.' + str + '.com';
  }

  // Multi-word phrase search fallback
  return 'https://www.google.com/search?q=' + encodeURIComponent(str);
}

DESKTOP_TOOLS = /* @__PURE__ */ new Set([
  // applications / websites / search
  "openApplication",
  "closeApplication",
  "openWebsite",
  "getLatestInformation",
  "searchWeb",
  "searchYouTube",
  "searchGoogle",
  "searchGitHub",
  // files
  "createFile",
  "readFile",
  "renameFile",
  "deleteFile",
  "moveFile",
  "openFolder",
  "listFiles",
  // pc control (volume + app audio + gated power)
  "volumeUp",
  "volumeDown",
  "muteToggle",
  "setVolume",
  "setAppVolume",
  "appVolumeUp",
  "appVolumeDown",
  "muteApp",
  "unmuteApp",
  "toggleAppMute",
  "getAppVolume",
  "listAudioApps",
  "requestPowerAction",
  "executePowerAction",
  // windows
  "minimizeWindow",
  "maximizeWindow",
  "closeWindow",
  "switchApplication",
  // clipboard
  "copySelected",
  "pasteClipboard",
  "getClipboard",
  "clearClipboard",
  // screenshot / screen reading
  "takeScreenshot",
  "saveScreenshot",
  "analyzeScreenshot",
  "readScreen",
  // browser automation (Playwright — desktop-owned, separate from holographic UI)
  "desktopBrowserOpen",
  "desktopBrowserNavigate",
  "desktopBrowserOpenTab",
  "desktopBrowserCloseTab",
  "desktopBrowserSearch",
  "desktopBrowserClick",
  "desktopBrowserType",
  "desktopBrowserFillForm",
  "desktopBrowserGoBack",
  "desktopBrowserGoForward",
  "desktopBrowserScroll",
  // coding assistance
  "createPythonFile",
  "runPythonScript",
  "createProjectFolder",
  "writeCodeFile",
  // system information
  "systemInfo",
  "gpuInfo",
  "temperatureInfo",
  // brightness control (V2)
  "brightnessUp",
  "brightnessDown",
  "setBrightness",
  // Windows auto-start management (V2)
  "enableAutoStart",
  "disableAutoStart",
  "getAutoStartStatus"
]);
var latestScreenFrameBase64 = null;
var lastSentScreenFrameBase64 = null;
var isScreenSharingActive = false;
var lastScreenFrameTimestamp = 0;
const pendingScreenCaptures = new Map();

function requestElectronScreenCapture(timeoutMs = 1500) {
  return new Promise((resolve) => {
    if (typeof process.send !== "function") {
      return resolve(null);
    }
    const id = "cap_" + Date.now() + "_" + Math.random().toString(36).substring(2, 7);
    const timer = setTimeout(() => {
      pendingScreenCaptures.delete(id);
      resolve(null);
    }, timeoutMs);

    pendingScreenCaptures.set(id, (reply) => {
      clearTimeout(timer);
      if (reply && reply.ok && reply.base64) {
        resolve({
          width: reply.width || 1920,
          height: reply.height || 1080,
          base64: reply.base64
        });
      } else {
        resolve(null);
      }
    });

    try {
      process.send({ type: "friday_capture_screen", id });
    } catch (e) {
      clearTimeout(timer);
      pendingScreenCaptures.delete(id);
      resolve(null);
    }
  });
}

// Global listener for Electron screen capture replies (bound early)
if (typeof process.on === "function" && !global.__fridayCaptureIpcRegistered) {
  global.__fridayCaptureIpcRegistered = true;
  process.on("message", (msg) => {
    if (msg && msg.type === "friday_capture_screen_reply" && msg.id) {
      const handler = pendingScreenCaptures.get(msg.id);
      if (handler) {
        pendingScreenCaptures.delete(msg.id);
        handler(msg);
      }
    }
  });
}

async function captureDesktopScreenshotDetailed(targetW = 1280, targetH = 720, quality = 60) {
  // 1. If screen sharing has an active frame, return it immediately!
  if (latestScreenFrameBase64 && latestScreenFrameBase64.length > 100) {
    return {
      width: 1920,
      height: 1080,
      base64: latestScreenFrameBase64
    };
  }

  // 2. High-speed native capture via FastScreenCap.exe (~90ms physical DXGI/GDI screen dump)
  if (import_fs.default.existsSync(FAST_SCREENCAP_EXE)) {
    try {
      const out = await new Promise((resolve, reject) => {
        import_child_process.execFile(FAST_SCREENCAP_EXE, [], {
          encoding: 'utf8',
          maxBuffer: 15 * 1024 * 1024,
          timeout: 1500,
          windowsHide: true
        }, (err, stdout) => {
          if (err) return reject(err);
          resolve(stdout);
        });
      });
      const match = out.match(/PHYSICAL:(\d+)x(\d+)\r?\nPAYLOAD:(.+)/s);
      if (match && match[3]) {
        return {
          width: parseInt(match[1], 10) || 1920,
          height: parseInt(match[2], 10) || 1080,
          base64: match[3].trim()
        };
      }
    } catch (capErr) {
      console.warn("[Screen Capture] FastScreenCap error:", capErr.message);
    }
  }

  // 3. Request native high-res capture from Electron main process via desktopCapturer
  const electronCap = await requestElectronScreenCapture(1500);
  if (electronCap && electronCap.base64) {
    return electronCap;
  }

  return { width: 1920, height: 1080, base64: null };
}

async function captureDesktopScreenshotBase64(w = 1280, h = 720, q = 60) {
  const detailed = await captureDesktopScreenshotDetailed(w, h, q);
  return detailed.base64;
}

async function getOrCaptureScreenFrame(timeoutMs = 300) {
  // 1. If screen sharing is actively streaming and has a fresh frame, RETURN IT IMMEDIATELY!
  if (latestScreenFrameBase64 && latestScreenFrameBase64.length > 100) {
    return latestScreenFrameBase64;
  }
  // 2. Only wait if screen sharing is actively streaming, capped at max 300ms
  if (isScreenSharingActive) {
    const startTime = Date.now();
    const waitLimit = Math.min(timeoutMs, 300);
    while (Date.now() - startTime < waitLimit) {
      if (latestScreenFrameBase64 && latestScreenFrameBase64.length > 100) {
        return latestScreenFrameBase64;
      }
      await new Promise((r) => setTimeout(r, 25));
    }
  }
  // 3. Direct fast desktop screenshot (<120ms)
  const fallback = await captureDesktopScreenshotBase64().catch(() => null);
  return latestScreenFrameBase64 || fallback || null;
}

async function analyzeScreenFrameContent(aiClient, frameBase64) {
  if (!aiClient) return null;
  try {
    const frame = frameBase64 || (await captureDesktopScreenshotBase64());
    if (!frame) {
      console.warn("[Screen Analyzer] No screen frame available to analyze.");
      return null;
    }
    const contents = [{
      role: "user",
      parts: [
        { inlineData: { mimeType: "image/jpeg", data: frame } },
        { text: "You are an expert visual analyzer and OCR engine. Examine this screen capture thoroughly with 100% precision:\n1. ACTIVE APPLICATION & WINDOW TITLE: Identify the exact application name, browser tab, or document title currently visible/focused.\n2. EXACT MAIN TOPIC & CONTEXT: Identify the central subject matter, photo/image contents, video title, search query, article headline, or project on screen.\n3. VISIBLE CODE / TEXT / DETAILS: Transcribe key visible text, code snippets, error messages, chat messages, or UI elements verbatim.\n4. SUMMARY: Provide a concise (under 120 words), accurate breakdown of what is on Sam's screen right now.\n\nBe direct, fast, and completely accurate. Do not guess or hallucinate." }
      ]
    }];

    const candidateModels = ["gemini-3.5-flash-lite", "gemini-flash-lite-latest", "gemini-3.6-flash"];
    for (const model of candidateModels) {
      try {
        const ocrResponse = await aiClient.models.generateContent({
          model,
          contents,
          config: { maxOutputTokens: 250 }
        });
        if (ocrResponse && ocrResponse.text && ocrResponse.text.trim()) {
          return ocrResponse.text.trim();
        }
      } catch (err) {
        console.warn(`[Screen Analyzer] Model ${model} failed (${err.message || err}). Trying next candidate...`);
      }
    }
    return null;
  } catch (err) {
    console.error("[Screen Analyzer Error]:", err);
    return null;
  }
}

async function saveScreenshotNative(destPath) {
  try {
    const base64 = await captureDesktopScreenshotBase64();
    if (base64) {
      const buf = Buffer.from(base64, "base64");
      fs3.writeFileSync(destPath, buf);
      return destPath;
    }
  } catch (e) {
    console.warn("[saveScreenshotNative] Base64 save fallback:", e);
  }
  return new Promise((resolve) => {
    const ps = `
      $src = @"
      using System;
      using System.Runtime.InteropServices;
      using System.Drawing;
      using System.Drawing.Imaging;

      public class Win32Saver {
          [DllImport("user32.dll")]
          public static extern bool SetProcessDPIAware();
          [DllImport("user32.dll")]
          public static extern IntPtr GetDesktopWindow();
          [DllImport("user32.dll")]
          public static extern IntPtr GetDC(IntPtr hWnd);
          [DllImport("user32.dll")]
          public static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);
          [DllImport("gdi32.dll")]
          public static extern IntPtr CreateCompatibleDC(IntPtr hdc);
          [DllImport("gdi32.dll")]
          public static extern IntPtr CreateCompatibleBitmap(IntPtr hdc, int nWidth, int nHeight);
          [DllImport("gdi32.dll")]
          public static extern IntPtr SelectObject(IntPtr hdc, IntPtr hgdiobj);
          [DllImport("gdi32.dll")]
          public static extern bool DeleteDC(IntPtr hdc);
          [DllImport("gdi32.dll")]
          public static extern bool DeleteObject(IntPtr hObject);
          [DllImport("gdi32.dll")]
          public static extern bool BitBlt(IntPtr hdcDest, int nXDest, int nYDest, int nWidth, int nHeight, IntPtr hdcSrc, int nXSrc, int nYSrc, int dwRop);
          [DllImport("gdi32.dll")]
          public static extern int GetDeviceCaps(IntPtr hdc, int nIndex);
          [DllImport("user32.dll")]
          public static extern int GetSystemMetrics(int nIndex);

          public static void SaveToFile(string filePath) {
              SetProcessDPIAware();
              IntPtr hDesk = GetDesktopWindow();
              IntPtr hdcSrc = GetDC(hDesk);
              int w = GetDeviceCaps(hdcSrc, 118);
              int h = GetDeviceCaps(hdcSrc, 117);
              if (w <= 0) w = GetSystemMetrics(0);
              if (h <= 0) h = GetSystemMetrics(1);

              IntPtr hdcDest = CreateCompatibleDC(hdcSrc);
              IntPtr hBitmap = CreateCompatibleBitmap(hdcSrc, w, h);
              IntPtr hOld = SelectObject(hdcDest, hBitmap);

              BitBlt(hdcDest, 0, 0, w, h, hdcSrc, 0, 0, 0x00CC0020 | 0x40000000);

              Bitmap bmp = Image.FromHbitmap(hBitmap);
              bmp.Save(filePath, ImageFormat.Png);
              bmp.Dispose();

              SelectObject(hdcDest, hOld);
              DeleteObject(hBitmap);
              DeleteDC(hdcDest);
              ReleaseDC(hDesk, hdcSrc);
          }
      }
"@
      Add-Type -TypeDefinition $src -ReferencedAssemblies System.Drawing, System.Windows.Forms
      [Win32Saver]::SaveToFile('${destPath.replace(/'/g, "''")}')
    `;
    const encoded = Buffer.from(ps, 'utf16le').toString('base64');
    import_child_process.execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded], { timeout: 10000 }, (err) => {
      if (err || !import_fs.default.existsSync(destPath)) resolve(null);
      else resolve(destPath);
    });
  });
}
var desktopAgentVerified = false;
const recentInstalledAppLaunches = new Map();
let serverAgentProcess = null;
let appLauncherService = null;
try {
  const launcherCandidates = [
    import_path2.default.join(__dirname, '..', 'services', 'app_launcher.cjs'),
    import_path2.default.join(process.cwd(), 'services', 'app_launcher.cjs'),
    import_path2.default.join(process.cwd(), 'resources', 'app', 'services', 'app_launcher.cjs')
  ];
  const launcherPath = launcherCandidates.find(p => fs3.existsSync(p));
  if (launcherPath) {
    appLauncherService = require(launcherPath);
  }
} catch (err) {
  console.warn('[App Launcher Load]', err.message);
}

function spawnDesktopAgent() {
  const { spawn } = require("child_process");
  const agentEnv = {
    ...process.env,
    FRIDAY_AGENT_HOST: "127.0.0.1",
    FRIDAY_AGENT_PORT: "8765",
    FRIDAY_PARENT_PID: String(process.pid)
  };

  const serviceCandidates = [
    import_path2.default.join(__dirname, '..', 'services', 'desktop_agent_service.cjs'),
    import_path2.default.join(process.cwd(), 'services', 'desktop_agent_service.cjs'),
    import_path2.default.join(process.cwd(), 'resources', 'app', 'services', 'desktop_agent_service.cjs')
  ];
  const serviceScript = serviceCandidates.find(p => fs3.existsSync(p));

  if (serviceScript) {
    try {
      const child = spawn(process.execPath, ['--max-old-space-size=128', serviceScript], {
        cwd: import_path2.default.dirname(serviceScript),
        env: { ...agentEnv, ELECTRON_RUN_AS_NODE: "1" },
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true
      });
      child.stdout?.resume();
      child.stderr?.resume();
      serverAgentProcess = child;
      logStartup(`AGENT_SPAWN desktop_agent_service.cjs pid=${child.pid}`);
      console.log(`[Desktop Agent] Launched desktop agent service (PID ${child.pid}).`);
      return;
    } catch (e) {
      logError(`AGENT_SPAWN_SERVICE_FAILED: ${e?.message || e}`);
    }
  }

  const frozenExe = process.env.FRIDAY_AGENT_EXE;
  if (frozenExe && fs3.existsSync(frozenExe)) {
    try {
      const child = spawn(frozenExe, [], {
        cwd: import_path2.default.dirname(frozenExe),
        detached: false,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        env: agentEnv
      });
      child.stdout?.resume();
      child.stderr?.resume();
      serverAgentProcess = child;
      logStartup(`AGENT_SPAWN frozen exe pid=${child.pid} path=${frozenExe}`);
      console.log(`[Desktop Agent] Launched frozen agent (PID ${child.pid}).`);
      return;
    } catch (e) {
      logError(`AGENT_SPAWN_FROZEN_FAILED: ${e?.message || e}`);
    }
  }

  const candidates = [
    process.env.FRIDAY_PYTHON,
    "C:\\Users\\MSI\\AppData\\Local\\Programs\\Python\\Python311\\python.exe",
    "python",
    "python3"
  ].filter(Boolean);
  const py = candidates.find((p) => {
    try {
      require("child_process").execSync(`"${p}" --version`, { stdio: "ignore" });
      return true;
    } catch {
      return false;
    }
  });
  if (!py) {
    console.warn("[Desktop Agent] No frozen agent and no Python interpreter found; desktop control unavailable.");
    logError("AGENT_SPAWN_NO_RUNTIME: neither FRIDAY_AGENT_EXE nor Python available");
    return;
  }
  try {
    const child = spawn(
      py,
      ["-m", "uvicorn", "desktop_agent.main:app", "--host", "127.0.0.1", "--port", "8765"],
      { cwd: process.cwd(), stdio: ["ignore", "pipe", "pipe"], windowsHide: true, env: agentEnv }
    );
    child.stdout?.resume();
    child.stderr?.resume();
    serverAgentProcess = child;
    logStartup(`AGENT_SPAWN python pid=${child.pid}`);
    console.log(`[Desktop Agent] Auto-spawned via Python (PID ${child.pid}).`);
  } catch (e) {
    console.warn(`[Desktop Agent] Auto-spawn failed: ${e?.message || e}`);
    logError(`AGENT_SPAWN_PYTHON_FAILED: ${e?.message || e}`);
  }
}
async function isDesktopAgentAlive() {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2e3);
    const res = await fetch(`${DESKTOP_AGENT_URL}/health`, { signal: controller.signal });
    clearTimeout(timer);
    return res.ok;
  } catch {
    return false;
  }
}
async function ensureDesktopAgent() {
  if (desktopAgentVerified) return;
  if (await isDesktopAgentAlive()) {
    desktopAgentVerified = true;
    console.log("[Desktop Agent] Already running.");
    return;
  }
  spawnDesktopAgent();
  await new Promise((r) => setTimeout(r, 400));
  if (await isDesktopAgentAlive()) {
    desktopAgentVerified = true;
    console.log("[Desktop Agent] Online.");
    return;
  }
  console.warn("[Desktop Agent] Not online. Native Windows GUI engine will handle operations.");
}
async function callDesktopAgent(tool, args) {
  if (!desktopAgentVerified) {
    await ensureDesktopAgent();
  }
  try {
    logCommand(`EXECUTE ${tool} ${JSON.stringify(args)}`);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DESKTOP_AGENT_TIMEOUT);
    const res = await fetch(`${DESKTOP_AGENT_URL}/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tool, args }),
      signal: controller.signal
    });
    clearTimeout(timer);
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      logError(`AGENT_HTTP_${res.status} ${tool}: ${text.substring(0, 200)}`);
      return { ok: false, error: `Desktop agent HTTP ${res.status}: ${text}` };
    }
    return await res.json();
  } catch (err) {
    desktopAgentVerified = false;
    const msg = err?.name === "AbortError" ? "Desktop agent timed out." : "Desktop agent is not running. Start it with: uvicorn desktop_agent.main:app --port 8765";
    logError(`AGENT_UNREACHABLE ${tool}: ${msg}`);
    return { ok: false, error: msg };
  }
}
async function startServer() {
  const app = (0, import_express.default)();
  const PORT = 3e3;
  app.use(import_express.default.json());

  // Start high-speed multi-root project indexer
  projectIndex.start();

  // Project Index REST APIs

  // --- Hermes Capabilities API Endpoints ---
  app.get("/api/skills", (req, res) => res.json(skillsEngine.listSkills(req.query)));
  app.post("/api/skills", (req, res) => {
    try {
      const { id, name, description, parameters, language, code, tags } = req.body;
      res.json(skillsEngine.createSkill(id, name, description, parameters, language, code, tags));
    } catch (e) {
      res.status(400).json({ success: false, error: e.message });
    }
  });
  app.delete("/api/skills/:id", (req, res) => {
    try { res.json(skillsEngine.deleteSkill(req.params.id)); }
    catch (e) { res.status(404).json({ success: false, error: e.message }); }
  });
  app.post("/api/skills/execute", async (req, res) => {
    try { res.json(await skillsEngine.executeSkill(req.body.skillId, req.body.args)); }
    catch (e) { res.status(500).json({ success: false, error: e.message }); }
  });

  // --- Advanced Desktop Upgrades (Notifications, Offline Engine, Dev Bridge, Work Pace) ---
  app.get("/api/notifications", (req, res) => {
    res.json({
      alerts: defaultNotificationMonitor.getPendingPriorityAlerts(),
      briefing: defaultNotificationMonitor.formatVoiceBriefing()
    });
  });
  app.post("/api/notifications", (req, res) => {
    try {
      const notif = defaultNotificationMonitor.addNotification(req.body);
      res.json({ success: true, notification: notif });
    } catch (e) {
      res.status(400).json({ success: false, error: e.message });
    }
  });
  app.post("/api/offline/execute", async (req, res) => {
    try {
      const result = await defaultLocalCommandEngine.executeOffline(req.body.transcript);
      res.json(result);
    } catch (e) {
      res.status(500).json({ success: false, error: e.message });
    }
  });
  app.get("/api/workpace", (req, res) => {
    res.json({
      mode: defaultWorkPaceEngine.currentMode,
      constraints: defaultWorkPaceEngine.getSpeechConstraints()
    });
  });
  app.post("/api/workpace/mode", (req, res) => {
    if (req.body.mode) {
      defaultWorkPaceEngine.currentMode = req.body.mode;
    }
    res.json({ success: true, mode: defaultWorkPaceEngine.currentMode });
  });

  app.get("/api/cron", (req, res) => res.json(cronScheduler.listTasks()));
  app.post("/api/cron", (req, res) => {
    try {
      const { name, cronExpression, taskType, actionPayload, notifyTarget } = req.body;
      res.json(cronScheduler.scheduleTask(name, cronExpression, taskType, actionPayload, notifyTarget));
    } catch (e) { res.status(400).json({ success: false, error: e.message }); }
  });
  app.delete("/api/cron/:id", (req, res) => {
    try { res.json(cronScheduler.deleteTask(req.params.id)); }
    catch (e) { res.status(404).json({ success: false, error: e.message }); }
  });
  app.post("/api/cron/run", async (req, res) => {
    try { res.json(await cronScheduler.runTaskNow(req.body.taskId)); }
    catch (e) { res.status(500).json({ success: false, error: e.message }); }
  });

  app.get("/api/subagents", (req, res) => res.json(subagentManager.listSubAgents()));
  app.post("/api/subagents", async (req, res) => {
    try {
      const { name, goal, context, tools } = req.body;
      res.json(await subagentManager.spawnSubAgent(name, goal, context, tools));
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
  });

  app.post("/api/terminal/exec", async (req, res) => res.json(await runTerminalCommand(req.body.command)));
  app.post("/api/code/exec", async (req, res) => res.json(await runCode(req.body.language, req.body.code, req.body.args)));

  // ─── FRIDAY Cloud Worker Bridge (Zero-Overhead Heavy Microservices) ──────────
  app.post("/api/cloud/sandbox/run", async (req, res) => {
    try {
      const sec = readSecrets();
      const workerUrl = sec.fridayCloudWorkerUrl || process.env.FRIDAY_CLOUD_WORKER_URL || "";
      if (!workerUrl) return res.status(503).json({ success: false, error: "fridayCloudWorkerUrl not configured in secrets.json" });
      const token = sec.huggingFaceToken || "";
      const response = await fetch(`${workerUrl}/api/sandbox/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify(req.body)
      });
      const data = await response.json();
      res.status(response.status).json(data);
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post("/api/cloud/research/scrape", async (req, res) => {
    try {
      const sec = readSecrets();
      const workerUrl = sec.fridayCloudWorkerUrl || process.env.FRIDAY_CLOUD_WORKER_URL || "";
      if (!workerUrl) return res.status(503).json({ success: false, error: "fridayCloudWorkerUrl not configured in secrets.json" });
      const token = sec.huggingFaceToken || "";
      const response = await fetch(`${workerUrl}/api/research/scrape`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify(req.body)
      });
      const data = await response.json();
      res.status(response.status).json(data);
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post("/api/cloud/research/deep", async (req, res) => {
    try {
      const sec = readSecrets();
      const workerUrl = sec.fridayCloudWorkerUrl || process.env.FRIDAY_CLOUD_WORKER_URL || "";
      if (!workerUrl) return res.status(503).json({ success: false, error: "fridayCloudWorkerUrl not configured in secrets.json" });
      const token = sec.huggingFaceToken || "";
      const response = await fetch(`${workerUrl}/api/research/deep`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify(req.body)
      });
      const data = await response.json();
      res.status(response.status).json(data);
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post("/api/cloud/video/summarize", async (req, res) => {
    try {
      const sec = readSecrets();
      const workerUrl = sec.fridayCloudWorkerUrl || process.env.FRIDAY_CLOUD_WORKER_URL || "";
      if (!workerUrl) return res.status(503).json({ success: false, error: "fridayCloudWorkerUrl not configured in secrets.json" });
      const token = sec.huggingFaceToken || "";
      const response = await fetch(`${workerUrl}/api/video/summarize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify(req.body)
      });
      const data = await response.json();
      res.status(response.status).json(data);
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.get("/api/gateway/status", (req, res) => res.json(multiplatformGateway.getGatewayStatus()));
  app.post("/api/webhook/gateway", (req, res) => multiplatformGateway.handleWebhook(req, res));

  app.get("/api/index/status", (_req, res) => {
    try {
      res.json({ ok: true, ...projectIndex.getStatus() });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.get("/api/index/search", async (req, res) => {
    try {
      const { q = "", type = "all", limit = 30, ext = "", root_id } = req.query;
      const query = String(q || "");
      const numLimit = parseInt(limit, 10) || 30;
      const rootId = root_id ? parseInt(root_id, 10) : undefined;

      if (type === "files") {
        const results = projectIndex.searchFiles(query, { limit: numLimit, extension: ext, root_id: rootId });
        return res.json({ ok: true, results });
      } else if (type === "folders") {
        const results = projectIndex.searchFolders(query, { limit: numLimit });
        return res.json({ ok: true, results });
      } else if (type === "symbols") {
        const results = projectIndex.searchSymbols(query, { limit: numLimit });
        return res.json({ ok: true, results });
      } else if (type === "content") {
        const results = await projectIndex.searchContent(query, { limit: numLimit, root_id: rootId });
        return res.json({ ok: true, results });
      } else if (type === "recent") {
        const results = projectIndex.searchRecent(numLimit, { extension: ext });
        return res.json({ ok: true, results });
      } else if (type === "large") {
        const results = projectIndex.searchLargeFiles(numLimit);
        return res.json({ ok: true, results });
      } else {
        const results = await projectIndex.searchProject(query, { limit: numLimit });
        return res.json({ ok: true, results });
      }
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.get("/api/index/roots", (_req, res) => {
    try {
      res.json({ ok: true, roots: projectIndex.getRoots() });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.post("/api/index/roots", (req, res) => {
    try {
      const { name, path: rootPath, priority = 5 } = req.body || {};
      if (!name || !rootPath) return res.status(400).json({ ok: false, error: "name and path required" });
      const root = projectIndex.addRoot(name, rootPath, priority);
      res.json({ ok: true, root });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.delete("/api/index/roots/:id", (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      projectIndex.removeRoot(id);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.post("/api/index/rebuild", async (_req, res) => {
    try {
      const result = await projectIndex.rebuildIndex();
      res.json(result);
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.post("/api/index/open", async (req, res) => {
    try {
      if (operatingMode === "OFFLINE") {
        return res.status(403).json({ ok: false, error: "FRIDAY is currently in offline standby." });
      }
      const { path: targetPath, application } = req.body || {};
      const result = await projectIndex.openItem(targetPath, application);
      res.json(result);
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.post("/api/type", async (req, res) => {
    try {
      if (operatingMode === "OFFLINE") {
        return res.status(403).json({ error: "FRIDAY is currently in offline standby." });
      }
      const { text, targetApp, pressEnter } = req.body || {};
      if (!text) return res.status(400).json({ error: "Text is required." });

      const b64 = Buffer.from(String(text), 'utf8').toString('base64');
      const safeTarget = String(targetApp || '').replace(/'/g, "''");
      const psScript = [
        `$bytes = [System.Convert]::FromBase64String('${b64}')`,
        `$txt = [System.Text.Encoding]::UTF8.GetString($bytes)`,
        `$w = New-Object -ComObject WScript.Shell`,
        safeTarget ? `[void]$w.AppActivate('${safeTarget}'); Start-Sleep -Milliseconds 120` : `$null`,
        `Set-Clipboard -Value $txt`,
        `Start-Sleep -Milliseconds 60`,
        `$w.SendKeys('^v')`,
        pressEnter ? `Start-Sleep -Milliseconds 60; $w.SendKeys('{ENTER}')` : `$null`
      ].filter(Boolean).join('; ');

      import_child_process.execFile("powershell.exe", [
        "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", psScript
      ], { windowsHide: true }, (err) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ ok: true, typed: text.length });
      });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  app.get("/api/memories", async (req, res) => {
    try {
      const memories = await loadMemories();
      res.json(memories);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app.post("/api/memories", async (req, res) => {
    try {
      const { category, text } = req.body;
      if (!category || !text) {
        return res.status(400).json({ error: "Category and text parameters are required." });
      }
      const memories = await loadMemories();
      const timestamp = (/* @__PURE__ */ new Date()).toISOString();
      const newMemory = {
        id: Math.random().toString(36).substring(2, 11),
        category,
        text,
        createdAt: timestamp,
        updatedAt: timestamp
      };
      memories.push(newMemory);
      await saveMemories(memories);
      res.status(201).json(newMemory);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app.delete("/api/memories/:id", async (req, res) => {
    try {
      const { id } = req.params;
      let memories = await loadMemories();
      memories = memories.filter((m) => m.id !== id);
      await saveMemories(memories);
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app.put("/api/memories/:id", async (req, res) => {
    try {
      const { id } = req.params;
      const { category, text } = req.body;
      let memories = await loadMemories();
      const idx = memories.findIndex((m) => m.id === id);
      if (idx === -1) {
        return res.status(404).json({ error: "Memory not found." });
      }
      memories[idx] = {
        ...memories[idx],
        category: category || memories[idx].category,
        text: text !== undefined ? text : memories[idx].text,
        updatedAt: (/* @__PURE__ */ new Date()).toISOString()
      };
      await saveMemories(memories);
      res.json(memories[idx]);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // --- Backend Chat & Emotion Reaction Streaming Endpoint ---
  app.post('/api/chat', async (req, res) => {
    const { message, model = 'nova-3', effort = 'Medium', history = [] } = req.body || {};
    if (!message || typeof message !== 'string') {
      return res.status(400).json({ error: 'Message is required' });
    }

    const isClientGone = () => Boolean(res.writableEnded || res.closed || res.socket?.destroyed);

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    if (typeof res.flushHeaders === 'function') {
      res.flushHeaders();
    }

    // 1. Analyze vibe/emotion for instant user message reaction
    const vibes = [
      { pattern: /\b(how|why|what|when|where|explain|understand|curious)\b/i, emoji: '💡' },
      { pattern: /\b(awesome|great|cool|love|fire|amazing|fast|insane)\b/i, emoji: '🔥' },
      { pattern: /\b(error|bug|issue|broken|help|fix|crash)\b/i, emoji: '🎯' },
      { pattern: /\b(think|analyze|compare|strategy|plan|deep)\b/i, emoji: '🧠' },
      { pattern: /\b(thanks|thank you|appreciate|good job)\b/i, emoji: '❤️' }
    ];
    let matchedVibe = '✨';
    for (const v of vibes) {
      if (v.pattern.test(message)) {
        matchedVibe = v.emoji;
        break;
      }
    }

    res.write(`data: ${JSON.stringify({ type: 'vibe', reaction: matchedVibe })}\n\n`);

    // 2. Stream thinking steps immediately without artificial delays
    const steps = effort === 'Max' || effort === 'Extra' 
      ? ['Reading the question', 'Searching your notes & memory', 'Synthesizing reasoning paths', 'Drafting an answer']
      : ['Reading the question', 'Synthesizing response', 'Drafting an answer'];

    for (const step of steps) {
      if (isClientGone()) break;
      res.write(`data: ${JSON.stringify({ type: 'thought_step', step })}\n\n`);
    }

    // 3. Generate response using Gemini with FRIDAY's Unified Companion Mind & Memories
    const startTime = Date.now();
    try {
      const allKeys = getGeminiApiKeys();
      if (!allKeys || allKeys.length === 0) {
        res.write(`data: ${JSON.stringify({ type: 'token', content: "FRIDAY AI is offline: Gemini API key is missing in secrets.json.", token: "FRIDAY AI is offline: Gemini API key is missing in secrets.json." })}\n\n`);
      } else {
        const candidateModels = ["gemini-3.5-flash-lite", "gemini-flash-lite-latest", "gemini-3.6-flash"];
        let responseStream = null;
        let lastError = null;

        const activeKey = getGeminiApiKey();
        const orderedKeys = activeKey ? [activeKey, ...allKeys.filter(k => k !== activeKey)] : allKeys;

        // Load FRIDAY's persistent memories to unify mind across voice and chat
        const memories = await loadMemories().catch(() => []);
        const chatBaseInstruction = `You are FRIDAY, an ultra-energetic, witty, brilliant companion and lightning-fast AI partner!
You have an infectious, vibrant, playful, confident, and engaging personality (like a hyper-smart, upbeat best friend crossed with JARVIS).
CRITICAL RULES & PERSONAL KNOWLEDGE:
- Use the user's persistent memories and context when available to personalize your replies.
- You are FRIDAY, a dedicated desktop companion sharing the exact same persistent recollections as Voice FRIDAY.
- Speak naturally, warmly, playfully, and intelligently. Be direct and concise without robotic boilerplate.
- For coding, technical, or analytical questions, give clean, well-explained solutions with properly formatted markdown and code blocks.`;

        const fullChatInstruction = formatSystemInstructionsWithMemories(chatBaseInstruction, memories);

        // Format conversational history for multi-turn dialogue context
        const contents = [];
        if (Array.isArray(history) && history.length > 0) {
          for (const h of history.slice(-10)) {
            if ((h.role === 'user' || h.role === 'human') && h.text) {
              contents.push({ role: 'user', parts: [{ text: String(h.text) }] });
            } else if ((h.role === 'ai' || h.role === 'model' || h.role === 'assistant') && h.text) {
              contents.push({ role: 'model', parts: [{ text: String(h.text) }] });
            }
          }
        }
        while (contents.length > 0 && contents[0].role !== 'user') {
          contents.shift();
        }
        contents.push({ role: 'user', parts: [{ text: message }] });

        for (const apiKey of orderedKeys) {
          const ai = new import_genai.GoogleGenAI({ apiKey });
          for (const targetModel of candidateModels) {
            try {
              const streamPromise = ai.models.generateContentStream({
                model: targetModel,
                contents: contents,
                config: {
                  systemInstruction: fullChatInstruction
                }
              });
              const timeoutPromise = new Promise((_, reject) =>
                setTimeout(() => reject(new Error(`Timeout waiting for ${targetModel}`)), 3500)
              );
              responseStream = await Promise.race([streamPromise, timeoutPromise]);
              break;
            } catch (modelErr) {
              const errMsg = String(modelErr?.message || modelErr);
              // Only retry single-turn if error is NOT a 503 overload, 429 quota, or timeout
              if (!errMsg.includes('503') && !errMsg.includes('UNAVAILABLE') && !errMsg.includes('Timeout') && !errMsg.includes('429')) {
                try {
                  const singlePromise = ai.models.generateContentStream({
                    model: targetModel,
                    contents: message,
                    config: {
                      systemInstruction: fullChatInstruction
                    }
                  });
                  const timeoutPromise = new Promise((_, reject) =>
                    setTimeout(() => reject(new Error(`Timeout waiting for ${targetModel}`)), 3500)
                  );
                  responseStream = await Promise.race([singlePromise, timeoutPromise]);
                  break;
                } catch (singleErr) {
                  lastError = singleErr;
                }
              } else {
                lastError = modelErr;
              }
              console.warn(`[Chat Stream] Key ...${apiKey.slice(-6)} model ${targetModel} failed (${errMsg}). Trying next candidate...`);
              if (errMsg.includes('429') || errMsg.includes('quota')) {
                markKeyCooldown(apiKey, 30000);
                break;
              }
            }
          }
          if (responseStream) break;
        }

        if (!responseStream) {
          throw lastError || new Error("Failed to initialize Gemini stream with candidate models.");
        }

        for await (const chunk of responseStream) {
          if (isClientGone()) break;
          const text = typeof chunk.text === 'function' ? chunk.text() : (chunk.text || '');
          if (text) {
            res.write(`data: ${JSON.stringify({ type: 'token', content: text, token: text })}\n\n`);
          }
        }
      }
    } catch (err) {
      if (!isClientGone()) {
        res.write(`data: ${JSON.stringify({ type: 'token', content: `[Error: ${err.message}]`, token: `[Error: ${err.message}]` })}\n\n`);
      }
    }

    if (!isClientGone()) {
      const duration = ((Date.now() - startTime) / 1000).toFixed(1);
      res.write(`data: ${JSON.stringify({ type: 'done', duration })}\n\n`);
      res.end();
    }
  });
  // --- Tuition Scheduler REST API ---
  app.get("/api/tuition/schedule", (_req, res) => {
    try {
      res.json({ ok: true, ...tuitionScheduler.getWeeklySummary() });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });
  app.get("/api/tuition/today", (_req, res) => {
    try {
      res.json({
        ok: true,
        day: tuitionScheduler.getTodayName(),
        tuitions: tuitionScheduler.getTodayTuitions(),
        tomorrow: tuitionScheduler.getTomorrowName(),
        tomorrowMorning: tuitionScheduler.getTomorrowMorningTuitions()
      });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });
  app.post("/api/tuition/test-reminder", (req, res) => {
    try {
      const type = req.body?.type || 'upcoming';
      if (type === 'night') {
        tuitionScheduler.broadcastReminder({
          type: 'tuition_night_preview',
          tomorrowDay: tuitionScheduler.getTomorrowName(),
          title: `🌙 Tomorrow's Tuition Preview (${tuitionScheduler.getTomorrowName()})`,
          message: `Good evening Sam! Tomorrow morning (${tuitionScheduler.getTomorrowName()}), you have: ${tuitionScheduler.getTomorrowMorningTuitions().map(t => `${t.subject} at ${t.time}`).join(', ') || 'No morning tuitions'}.`,
          speech: `Good evening Sam! Quick heads up for tomorrow morning: ${tuitionScheduler.getTomorrowMorningTuitions().map(t => `${t.subject} at ${t.time}`).join(', ') || 'No morning tuitions scheduled'}.`
        });
      } else {
        const todayTuitions = tuitionScheduler.getTodayTuitions();
        const first = todayTuitions[0] || { subject: 'Computer Science', time: '7:30 AM' };
        tuitionScheduler.broadcastReminder({
          type: 'tuition_upcoming',
          subject: first.subject,
          time: first.time,
          hoursAhead: '4.5',
          title: `📚 Tuition Reminder: ${first.subject}`,
          message: `Hey Sam! Heads up: You have ${first.subject} tuition today at ${first.time} (in about 4.5 hours).`,
          speech: `Hey Sam! Just a reminder, you have ${first.subject} tuition today at ${first.time}, in about 4.5 hours.`
        });
      }
      res.json({ ok: true, message: 'Test reminder dispatched successfully.' });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });
  // --- Media Control REST API ---
  app.get("/api/media/now-playing", async (req, res) => {
    try {
      const targetApp = req.query.app || "";
      const result = await mediaController.getNowPlaying(targetApp);
      res.json(result);
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });
  app.post("/api/media/control", async (req, res) => {
    try {
      if (operatingMode === "OFFLINE") {
        return res.status(403).json({ ok: false, error: "FRIDAY is currently in offline standby." });
      }
      const action = String(req.body?.action || "play_pause").toLowerCase().trim();
      const targetApp = req.body?.targetApp || "";
      let result;
      if (action === "play" || action === "resume" || action === "start") {
        result = await mediaController.playAndVerify(targetApp);
      } else if (action === "pause" || action === "stop") {
        result = await mediaController.pause(targetApp);
      } else if (action === "next" || action === "skip") {
        result = await mediaController.next(targetApp);
      } else if (action === "previous" || action === "prev" || action === "back") {
        result = await mediaController.previous(targetApp);
      } else if (action === "status" || action === "now_playing") {
        result = await mediaController.getNowPlaying(targetApp);
      } else {
        result = await mediaController.toggle(targetApp);
      }
      res.json(result);
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });
  app.get("/api/media/sessions", async (_req, res) => {
    try {
      const result = await mediaController.getSessions();
      res.json(result);
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.get("/api/settings", async (_req, res) => {
    try {
      res.json(loadSettingsFile());
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app.post("/api/settings", async (req, res) => {
    try {
      const patch = req.body;
      if (!patch || typeof patch !== "object") {
        return res.status(400).json({ error: "Request body must be a JSON object." });
      }
      const current = loadSettingsFile();
      const next = { ...current, ...patch };
      saveSettingsFile(next);
      if ("autoStart" in patch) {
        callDesktopAgent(patch.autoStart ? "enableAutoStart" : "disableAutoStart", {}).catch(() => {
        });
      }
      logCommand(`SETTINGS_UPDATED ${JSON.stringify(patch)}`);
      res.json(next);
    } catch (e) {
      logError(`SETTINGS_SAVE_ERROR: ${e.message}`);
      res.status(500).json({ error: e.message });
    }
  });

  // Voice Output Mode REST API
  app.get("/api/voice/mode", (_req, res) => {
    res.json({ ok: true, mode: voiceOutputMode });
  });

  app.post("/api/voice/mode", (req, res) => {
    try {
      const reqMode = String(req.body?.mode || "").toUpperCase().trim();
      const targetMode = (reqMode === "SILENT" || reqMode === "MUTE") ? "SILENT" : "NORMAL";
      console.log(`[VOICE] UI/API voice mode switch requested: ${targetMode}`);
      const prevMode = voiceOutputMode;
      voiceOutputMode = targetMode;
      console.log(`[VOICE] Voice output mode: ${voiceOutputMode}`);

      if (targetMode === "SILENT") {
        for (const client of wss.clients) {
          if (client.readyState === 1 /* OPEN */) {
            try { client.send(JSON.stringify({ type: "interrupted" })); } catch { }
          }
        }
      }
      broadcastVoiceMode(voiceOutputMode);
      res.json({ ok: true, mode: voiceOutputMode, previous: prevMode });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  // Operating Mode REST API (ONLINE / OFFLINE)
  app.get("/api/operating/mode", (_req, res) => {
    res.json({ ok: true, mode: operatingMode });
  });

  app.post("/api/operating/mode", (req, res) => {
    try {
      const targetMode = String(req.body?.mode || "").toUpperCase().trim();
      if (targetMode === "ONLINE" || targetMode === "OFFLINE") {
        operatingMode = targetMode;
        if (targetMode === "ONLINE") {
          allowTransitionConfirmationAudio = true;
          transitionConfirmationExpiry = Date.now() + 6000;
        }
        console.log(`[OPERATING] Mode changed to: ${operatingMode}`);
        for (const client of wss.clients) {
          if (client.readyState === 1 /* OPEN */) {
            try {
              client.send(JSON.stringify({ type: operatingMode === "ONLINE" ? "come_online" : "go_offline" }));
            } catch (e) { }
          }
        }
        return res.json({ ok: true, mode: operatingMode });
      }
      res.status(400).json({ ok: false, error: "Invalid mode. Use ONLINE or OFFLINE." });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.post("/api/screen/glow", (req, res) => {
    try {
      const action = req.body?.action || "active";
      const duration = Number(req.body?.duration) || 2600;
      const label = req.body?.label;
      for (const client of wss.clients) {
        if (client.readyState === 1 /* OPEN */) {
          try {
            client.send(JSON.stringify({ type: "screen_glow", action, duration, label }));
          } catch (e) { }
        }
      }
      res.json({ ok: true, action, duration, label });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.post("/api/pc/lock", (_req, res) => {
    try {
      const { exec } = require('child_process');
      exec('rundll32.exe user32.dll,LockWorkStation');
      res.json({ ok: true, message: "PC locked successfully." });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.post("/api/app/restart", (_req, res) => {
    try {
      console.log("[Server] 🔄 Received app restart request from client...");
      res.json({ ok: true, message: "Restarting FRIDAY Desktop..." });
      setTimeout(() => {
        if (typeof process.send === "function") {
          try { process.send({ type: "restart_app" }); } catch { }
        }
      }, 150);
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.post("/api/screen/notify", (req, res) => {
    try {
      const { message, from, title, channel, avatar } = req.body || {};
      const data = { message: message || "Notification", from: from || "Discord Remote", title, channel, avatar };
      if (typeof process.send === "function") {
        try { process.send({ type: "desktop_notify", data }); } catch { }
      }
      const payload = JSON.stringify({
        type: "discord_notify",
        data
      });
      for (const client of wss.clients) {
        if (client.readyState === 1 /* OPEN */) {
          try { client.send(payload); } catch { }
        }
      }
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.post("/api/screen/glow", (req, res) => {
    try {
      const { action = "flash", label = "" } = req.body || {};
      const payload = JSON.stringify({
        type: "discord_notify",
        data: { message: label || "Alert", from: "Remote", action }
      });
      for (const client of wss.clients) {
        if (client.readyState === 1 /* OPEN */) {
          try { client.send(payload); } catch { }
        }
      }
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  app.get("/api/config", (_req, res) => {
    const keys = getGeminiApiKeys();
    const masked = keys.map((k, idx) => ({
      index: idx + 1,
      masked: k.length > 8 ? `${k.slice(0, 4)}...${k.slice(-4)}` : "***",
      isPrimary: idx === 0
    }));
    res.json({
      hasApiKey: keys.length > 0,
      keyCount: keys.length,
      keys: masked
    });
  });
  app.post("/api/config/apikey", async (req, res) => {
    try {
      const primaryKey = (req.body?.apiKey ?? "").toString().trim();
      const secondaryKey = (req.body?.apiKey2 ?? "").toString().trim();
      const multipleKeys = Array.isArray(req.body?.apiKeys) ? req.body.apiKeys : null;
      if (!primaryKey && !secondaryKey && (!multipleKeys || multipleKeys.length === 0)) {
        return res.status(400).json({ error: "At least one API key is required." });
      }
      const keysToTest = [primaryKey, secondaryKey, ...(multipleKeys || [])].filter(Boolean);
      for (const key of keysToTest) {
        try {
          const test = new import_genai2.GoogleGenAI({ apiKey: key });
          const pager = await test.models.list();
          await pager[Symbol.asyncIterator]().next();
        } catch (e) {
          const msg = String(e?.message || e);
          const isAuthError = /API[_ ]?KEY|PERMISSION_DENIED|UNAUTHENTICATED|invalid|401|403/i.test(msg);
          if (isAuthError) {
            logError(`APIKEY_VALIDATION_REJECTED: ${msg}`);
            return res.status(400).json({
              error: `API key (...${key.slice(-6)}) was rejected by Google: ${msg}`
            });
          }
          logError(`APIKEY_VALIDATION_SOFT_FAIL (saving anyway): ${msg}`);
        }
      }
      setGeminiApiKeys({
        apiKey: primaryKey || void 0,
        apiKey2: secondaryKey || void 0,
        apiKeys: multipleKeys || void 0
      });
      logCommand("APIKEYS_SAVED");
      const currentKeys = getGeminiApiKeys();
      res.json({ ok: true, hasApiKey: true, keyCount: currentKeys.length });
    } catch (e) {
      logError(`APIKEY_SAVE_ERROR: ${e?.message || e}`);
      res.status(500).json({ error: e?.message || "Failed to save API key(s)." });
    }
  });
  app.get("/api/agent-health", async (_req, res) => {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 3e3);
      const r = await fetch(`${DESKTOP_AGENT_URL}/health`, { signal: ctrl.signal });
      clearTimeout(timer);
      if (r.ok) {
        const d = await r.json();
        res.json({ online: true, tool_count: d.tool_count });
      } else {
        res.json({ online: false });
      }
    } catch {
      res.json({ online: false });
    }
  });
  app.get("/api/logs/:file", async (req, res) => {
    try {
      const fileName = String(req.params.file);
      if (!["commands", "startup", "errors"].includes(fileName)) {
        return res.status(400).json({ error: "Invalid log file. Use: commands, startup, or errors." });
      }
      const logPath = import_path2.default.join(LOGS_DIR, `${fileName}.log`);
      if (!fs3.existsSync(logPath)) {
        return res.json({ lines: [], file: fileName });
      }
      const content = fs3.readFileSync(logPath, "utf-8");
      const lines = content.split("\n").filter(Boolean).slice(-100);
      res.json({ lines, file: fileName });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app.get("/api/proxy", async (req, res) => {
    try {
      const url = req.query.url;
      if (!url) {
        return res.status(400).json({ error: "Missing 'url' parameter." });
      }
      console.log(`[Proxy Scraper] Fetching external content for: ${url}`);
      const response = await fetch(url, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/115.0.0.0 Safari/537.36"
        }
      });
      if (!response.ok) {
        throw new Error(`Scraper failed to load page: status ${response.status}`);
      }
      const html = await response.text();
      const titleMatch = html.match(/<title>(.*?)<\/title>/i);
      const title = titleMatch ? titleMatch[1].trim() : "";
      const headings = [];
      const headingMatches = html.matchAll(/<h([1-3])\b[^>]*>(.*?)<\/h\1>/gi);
      for (const match of headingMatches) {
        const text = match[2].replace(/<[^>]*>/g, "").trim();
        if (text && text.length > 3 && text.length < 120 && !headings.includes(text)) {
          headings.push(text);
        }
      }
      const links = [];
      const linkMatches = html.matchAll(/<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>(.*?)<\/a>/gi);
      for (const match of linkMatches) {
        let href = match[1].trim();
        const text = match[2].replace(/<[^>]*>/g, "").trim();
        if (text && text.length > 2 && text.length < 100) {
          if (href.startsWith("/")) {
            try {
              const u = new URL(url);
              href = `${u.protocol}//${u.host}${href}`;
            } catch {
            }
          }
          if (href.startsWith("http://") || href.startsWith("https://")) {
            links.push({ text, href });
          }
        }
      }
      const paragraphs = [];
      const paragraphMatches = html.matchAll(/<p\b[^>]*>(.*?)<\/p>/gi);
      for (const match of paragraphMatches) {
        const text = match[1].replace(/<[^>]*>/g, "").trim();
        if (text && text.length > 25 && text.length < 600 && !paragraphs.includes(text)) {
          paragraphs.push(text);
        }
      }
      const buttons = [];
      const buttonMatches = html.matchAll(/<button\b[^>]*>(.*?)<\/button>/gi);
      for (const match of buttonMatches) {
        const text = match[1].replace(/<[^>]*>/g, "").trim();
        if (text && text.length > 1 && text.length < 60 && !buttons.includes(text)) {
          buttons.push(text);
        }
      }
      res.json({
        url,
        title,
        headings: headings.slice(0, 15),
        links: links.filter((l) => !l.href.includes("javascript:")).slice(0, 30),
        buttons: buttons.slice(0, 15),
        paragraphs: paragraphs.slice(0, 12)
      });
    } catch (err) {
      console.error(`[Proxy Scraper] Error fetching ${req.query.url}:`, err.message);
      res.status(500).json({ error: `Scraper error: ${err.message}` });
    }
  });
  app.get("/api/web-proxy", async (req, res) => {
    let targetUrl = "";
    try {
      const urlParam = req.query.url;
      if (!urlParam) {
        return res.status(400).send("Friday Web Proxy Error: Missing target 'url' parameter");
      }
      targetUrl = urlParam.trim();
      if (targetUrl.startsWith("/")) {
        return res.status(400).send(`Friday Web Proxy Error: Relative paths are not supported directly (${targetUrl}).`);
      }
      try {
        if (!targetUrl.startsWith("http://") && !targetUrl.startsWith("https://")) {
          targetUrl = "https://" + targetUrl;
        }
        const parsed = new URL(targetUrl);
        if (!parsed.hostname || !parsed.hostname.includes(".")) {
          throw new Error("Missing or invalid domain name extension (e.g. .com, .org, .net).");
        }
      } catch (err) {
        return res.status(400).send(`Friday Web Proxy Error: Invalid URL specified: "${urlParam}". Make sure you enter a valid domain name.`);
      }
      console.log(`[Web Proxy] Routing connection through proxy: ${targetUrl}`);
      let response;
      try {
        response = await fetch(targetUrl, {
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/115.0.0.0 Safari/537.36",
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8"
          }
        });
      } catch (fetchErr) {
        console.warn(`[Web Proxy Failed Fetch] Target: ${targetUrl} Error:`, fetchErr.message);
        return res.status(502).send(`Friday Web Proxy Error: Unable to fetch the website "${targetUrl}". The site might be offline, or the URL address is spelled incorrectly. Details: ${fetchErr.message}`);
      }
      if (!response.ok) {
        return res.status(response.status).send(`Friday Web Proxy Error: Failed loading remote website. Server returned status: ${response.status} (${response.statusText})`);
      }
      const contentType = response.headers.get("content-type") || "";
      if (!contentType.includes("text/html")) {
        const arrayBuffer = await response.arrayBuffer();
        res.setHeader("Content-Type", contentType);
        return res.send(Buffer.from(arrayBuffer));
      }
      let htmlContents = await response.text();
      const baseUrlTag = `<base href="${targetUrl}" />`;
      const interceptorScript = `
        <script>
          (function() {
            // Hijack link interactions safely
            document.addEventListener('click', function(e) {
              var anchor = e.target.closest('a');
              if (anchor) {
                var href = anchor.getAttribute('href');
                if (href && !href.startsWith('#') && !href.startsWith('javascript:')) {
                  e.preventDefault();
                  try {
                    var resolvedUrl = new URL(href, window.location.href).href;
                    window.parent.postMessage({ type: 'NAVIGATE', url: resolvedUrl }, '*');
                  } catch (err) {
                    console.error("[Proxy Interceptor] Failed resolving link:", err);
                  }
                }
              }
            }, true);

            // Hijack search form submits
            document.addEventListener('submit', function(e) {
              var form = e.target;
              if (form) {
                e.preventDefault();
                try {
                  var formData = new FormData(form);
                  var params = new URLSearchParams();
                  formData.forEach(function(value, key) {
                    if (typeof value === 'string') {
                      params.append(key, value);
                    }
                  });
                  var actionAttr = form.getAttribute('action') || '';
                  var actionUrl = new URL(actionAttr, window.location.href).href;
                  if (form.method.toLowerCase() === 'get') {
                    actionUrl += (actionUrl.indexOf('?') !== -1 ? '&' : '?') + params.toString();
                  }
                  window.parent.postMessage({ type: 'NAVIGATE', url: actionUrl }, '*');
                } catch (err) {
                  console.error("[Proxy Interceptor] Failed submitting form:", err);
                }
              }
            }, true);

            // Neutralize parent context locks (frame-busters)
            window.alert = function(msg) { console.log("[Friday Browser alert bypassed]:", msg); };
            window.confirm = function(msg) { console.log("[Friday Browser confirm bypassed]:", msg); return true; };
            window.open = function(url) { window.parent.postMessage({ type: 'NAVIGATE', url: url }, '*'); return null; };
          })();
        </script>
      `;
      if (htmlContents.includes("<head>")) {
        htmlContents = htmlContents.replace("<head>", `<head>
${baseUrlTag}
${interceptorScript}`);
      } else if (htmlContents.includes("<HEAD>")) {
        htmlContents = htmlContents.replace("<HEAD>", `<HEAD>
${baseUrlTag}
${interceptorScript}`);
      } else {
        htmlContents = baseUrlTag + "\n" + interceptorScript + "\n" + htmlContents;
      }
      res.setHeader("Content-Type", "text/html");
      res.setHeader("X-Friday-Proxied", "true");
      res.removeHeader("X-Frame-Options");
      res.removeHeader("Content-Security-Policy");
      res.removeHeader("content-security-policy");
      res.removeHeader("x-frame-options");
      res.status(200).send(htmlContents);
    } catch (e) {
      console.warn("[Web Proxy Exception] Handled internal error:", e.message);
      res.status(500).send(`Friday Web Proxy Error: Internal error occurred proxying URL "${targetUrl || "unknown"}". Details: ${e.message}`);
    }
  });
  app.get("/api/youtube-search", async (req, res) => {
    try {
      const query = req.query.q;
      if (!query) {
        return res.status(400).json({ error: "Missing query q" });
      }
      console.log(`[YouTube Proxy Search] Searching real YouTube for: "${query}"`);
      const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&hl=en&sp=EgIQAQ%253D%253D`;
      const response = await fetch(searchUrl, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/115.0.0.0 Safari/537.36"
        }
      });
      const html = await response.text();
      const videoList = [];
      const jsonMatch = html.match(/ytInitialData\s*=\s*({.+?});/);
      if (jsonMatch) {
        try {
          const data = JSON.parse(jsonMatch[1]);
          const contents = data.contents?.twoColumnSearchResultRenderer?.primaryContents?.sectionListRenderer?.contents?.[0]?.itemSectionRenderer?.contents;
          if (contents && Array.isArray(contents)) {
            for (const item of contents) {
              if (item.videoRenderer) {
                const vr = item.videoRenderer;
                const vId = vr.videoId;
                if (vId) {
                  videoList.push({
                    videoId: vId,
                    title: vr.title?.runs?.[0]?.text || vr.title?.simpleText || "YouTube Video",
                    thumbnail: `https://i.ytimg.com/vi/${vId}/hqdefault.jpg`,
                    author: vr.ownerText?.runs?.[0]?.text || vr.shortBylineText?.runs?.[0]?.text || "Unknown Channel",
                    duration: vr.lengthText?.simpleText || "N/A",
                    views: vr.viewCountText?.simpleText || "N/A",
                    published: vr.publishedTimeText?.simpleText || ""
                  });
                }
              }
            }
          }
        } catch (e) {
          console.error("[YouTube Parser Engine] JSON parse error, falling back:", e.message);
        }
      }
      if (videoList.length === 0) {
        const videoRegex = /"videoId":"([^"]+)"/g;
        let match;
        const ids = [];
        while ((match = videoRegex.exec(html)) !== null && ids.length < 15) {
          const id = match[1];
          if (id && !ids.includes(id)) {
            ids.push(id);
          }
        }
        for (const id of ids) {
          videoList.push({
            videoId: id,
            title: `Live Stream: ${id}`,
            thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
            author: "YouTube Creator",
            duration: "N/A",
            views: "Available Now"
          });
        }
      }
      res.setHeader("Cache-Control", "public, max-age=60");
      res.status(200).json({ results: videoList.slice(0, 15) });
    } catch (err) {
      console.error("[YouTube Search Error]:", err.message);
      res.status(500).json({ error: err.message, results: [] });
    }
  });

  // --- Image Generation Endpoints ---
  app.use("/api/generated-images", import_express.default.static(IMAGES_DIR));

  app.post("/api/images/open", (req, res) => {
    try {
      const { filePath, fileName } = req.body || {};
      const targetPath = filePath || (fileName ? import_path2.default.join(IMAGES_DIR, fileName) : null);
      if (!targetPath || !import_fs.default.existsSync(targetPath)) {
        return res.status(404).json({ ok: false, error: "Image file not found" });
      }
      (0, import_child_process.exec)(`powershell -Command "Start-Process '${targetPath.replace(/'/g, "''")}'"`);
      return res.json({ ok: true });
    } catch (err) {
      return res.status(500).json({ ok: false, error: String(err?.message || err) });
    }
  });

  app.post("/api/images/open-folder", (req, res) => {
    try {
      const { filePath, fileName } = req.body || {};
      const targetPath = filePath || (fileName ? import_path2.default.join(IMAGES_DIR, fileName) : null);
      if (targetPath && import_fs.default.existsSync(targetPath)) {
        (0, import_child_process.exec)(`explorer.exe /select,"${targetPath}"`);
      } else {
        (0, import_child_process.exec)(`explorer.exe "${IMAGES_DIR}"`);
      }
      return res.json({ ok: true });
    } catch (err) {
      return res.status(500).json({ ok: false, error: String(err?.message || err) });
    }
  });

  app.get("/api/images/history", (_req, res) => {
    try {
      if (!import_fs.default.existsSync(IMAGES_DIR)) {
        return res.json({ ok: true, images: [] });
      }
      const files = import_fs.default.readdirSync(IMAGES_DIR)
        .filter(f => f.toLowerCase().endsWith(".png") || f.toLowerCase().endsWith(".jpg") || f.toLowerCase().endsWith(".webp"))
        .map(f => {
          const fullPath = import_path2.default.join(IMAGES_DIR, f);
          const stat = import_fs.default.statSync(fullPath);
          return {
            fileName: f,
            filePath: fullPath,
            url: `/api/generated-images/${f}`,
            mtime: stat.mtimeMs,
            size: stat.size,
          };
        })
        .sort((a, b) => b.mtime - a.mtime)
        .slice(0, 30);
      return res.json({ ok: true, images: files });
    } catch (err) {
      return res.status(500).json({ ok: false, error: String(err?.message || err) });
    }
  });

  async function fetchAiModels(provider = "all") {
    const models = { openai: [], deepseek: [] };
    try {
      const { defaultMcpHub } = require("../services/mcp_client.cjs");
      defaultMcpHub.registerComposioIfAvailable();
      const client = defaultMcpHub.getServer("composio");
      if (!client) {
        return { ok: false, error: "Composio integration not configured in secrets.json." };
      }
      if (!client.connected) {
        await client.connect();
      }

      const toolsToCall = [];
      if (provider === "all" || provider === "deepseek") {
        toolsToCall.push({ tool_slug: "DEEPSEEK_LIST_MODELS", arguments: {} });
      }
      if (provider === "all" || provider === "openai") {
        toolsToCall.push({ tool_slug: "OPENAI_LIST_MODELS", arguments: {} });
      }

      const res = await client.callTool("COMPOSIO_MULTI_EXECUTE_TOOL", { tools: toolsToCall });
      if (res?.content?.[0]?.text) {
        const parsed = JSON.parse(res.content[0].text);
        const results = parsed?.data?.results || [];
        for (const r of results) {
          const toolSlug = r.tool_slug || "";
          const dataList = r.response?.data?.data || [];
          const modelIds = dataList.map(m => m.id).filter(Boolean);
          if (toolSlug.includes("DEEPSEEK")) {
            models.deepseek = modelIds;
          } else if (toolSlug.includes("OPENAI")) {
            models.openai = modelIds;
          }
        }
      }
      return { ok: true, models };
    } catch (err) {
      console.error("[fetchAiModels Error]:", err);
      return { ok: false, error: err.message };
    }
  }

  const server = import_http.default.createServer(app);
  const wss = new import_ws.WebSocketServer({ noServer: true });

  function broadcastVoiceMode(mode) {
    const payload = JSON.stringify({ type: "voice_output_mode", mode });
    for (const client of wss.clients) {
      if (client.readyState === 1 /* OPEN */) {
        try { client.send(payload); } catch { }
      }
    }
  }

  function broadcastImageGenerated(imageData) {
    const payload = JSON.stringify({ type: "image_generated", data: imageData });
    for (const client of wss.clients) {
      if (client.readyState === 1 /* OPEN */) {
        try { client.send(payload); } catch { }
      }
    }
  }

  server.on("upgrade", (request, socket, head) => {
    const pathname = new URL(request.url || "", `http://${request.headers.host}`).pathname;
    if (pathname === "/live") {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit("connection", ws, request);
      });
    } else {
      socket.destroy();
    }
  });
  wss.on("connection", async (clientWs) => {
    activeClientWs = clientWs;
    console.log("Client WebSocket connected to /live");
    try {
      clientWs.send(JSON.stringify({ type: "voice_output_mode", mode: voiceOutputMode }));
    } catch (e) { }
    const initialKey = getGeminiLiveApiKey();
    if (!initialKey) {
      console.error("No Gemini API key configured.");
      clientWs.send(JSON.stringify({
        type: "error",
        error: "NO_API_KEY: Add your Gemini API key in Settings to start talking to FRIDAY."
      }));
      clientWs.close();
      return;
    }

    let isClientAlive = true;
    let isIntentionalClose = false;
    let currentSession = null;
    let currentSessionKey = initialKey;
    let sessionIdCounter = 0;
    let activeSessionId = 0;
    let isReconnecting = false;
    let reconnectAttempts = 0;
    const MAX_RECONNECT_ATTEMPTS = 20;
    let reconnectTimeout = null;
    let handoverTimer = null;
    let isHandingOver = false;
    let lastLiveVideoFrameTime = 0;
    let lastModelAudioTime = 0;
    let modelAudioPlaybackEnd = 0;
    let lastClientAudioTime = 0;
    let latestUserTranscript = "";
    let latestUserTranscriptTime = 0;
    const pendingToolTimeouts = new Map();
    let dialogueHistory = [];
    let currentModelResponseText = "";
    let earlyAudioBuffer = [];
    const sessionEmotionEngine = new EmotionToneEngine();
    activeVoiceMood = sessionEmotionEngine.getCurrentMood();

    function updateSessionEmotion(text, allowCue = true) {
      if (!text || typeof text !== "string" || !text.trim()) return null;
      const update = sessionEmotionEngine.updateFromTranscript(text, dialogueHistory);
      activeVoiceMood = update.mood;
      if (
        allowCue &&
        update.shiftCue &&
        currentSession &&
        typeof currentSession.sendRealtimeInput === "function" &&
        operatingMode === "ONLINE" &&
        voiceOutputMode === "NORMAL" &&
        !isScrollSilentTurn
      ) {
        try {
          currentSession.sendRealtimeInput({ text: update.shiftCue });
        } catch (_) { }
      }
      return update;
    }

    function calculatePcm16Rms(base64Audio) {
      if (!base64Audio || typeof base64Audio !== "string") return 0;
      try {
        const buf = Buffer.from(base64Audio, "base64");
        const samples = Math.floor(buf.length / 2);
        if (samples === 0) return 0;
        let sum = 0;
        for (let i = 0; i < samples; i++) {
          const val = buf.readInt16LE(i * 2) / 32768.0;
          sum += val * val;
        }
        return Math.sqrt(sum / samples);
      } catch (_) {
        return 0;
      }
    }

    function extractUserIntentFromToolCall(fc) {
      if (!fc) return null;
      const name = fc.name;
      const args = fc.args || {};
      switch (name) {
        case "searchYouTube":
          return "User asked to search YouTube for: \"" + (args.query || "") + "\"";
        case "playYouTubeVideo":
          return "User asked to play YouTube video: \"" + (args.query || "") + "\"" + (args.videoIndex ? " (#" + args.videoIndex + ")" : "");
        case "playVideoFromScreen":
          return "User asked to play video #" + (args.videoIndex || args.ordinal || "1") + (args.description ? " (" + args.description + ")" : "") + " from screen";
        case "openImageFromScreen":
        case "clickImageOnScreen":
          return "User asked to open image #" + (args.imageIndex || args.ordinal || "1") + (args.description ? " (" + args.description + ")" : "") + " from screen";
        case "searchGoogle":
          return "User asked to search Google for: \"" + (args.query || "") + "\"";
        case "searchGoogleImages":
          return "User asked to search Google Images for: \"" + (args.query || "item on screen") + "\"";
        case "searchGoogleShopping":
          return "User asked to search Google Shopping for: \"" + (args.query || "") + "\"";
        case "checkProductPrice":
          return "User asked to check price for: \"" + (args.query || "") + "\"";
        case "clickElement":
          return "User asked to click: \"" + (args.targetName || args.description || "") + "\"";
        case "openProductFromScreen":
        case "clickProductOnScreen":
          return "User asked to open product #" + (args.productIndex || args.ordinal || "1") + " from screen";
        case "scrollPage":
          if (args.action === "pause" || args.action === "stop") {
            return "User asked to pause scrolling";
          } else if (args.action === "little" || args.action === "small") {
            return "User asked to scroll " + (args.direction || "up") + " a little bit and pause";
          } else {
            return "User asked to scroll " + (args.direction || "down") + (args.action === "continuous" ? " continuously" : "");
          }
        case "pauseScroll":
        case "stopScroll":
          return "User asked to pause scrolling";
        case "searchWeb":
          return "User asked to search web for: \"" + (args.query || "") + "\"";
        case "searchGitHub":
          return "User asked to search GitHub for: \"" + (args.query || "") + "\"";
        case "openWebsite":
          return "User asked to open website: \"" + (args.url || "") + "\"";
        case "openApplication":
          return "User asked to open application: \"" + (args.name || "") + "\"";
        case "getCalendarEvents":
          return "User asked to check calendar schedule (" + (args.timeframe || "upcoming") + ")";
        case "createCalendarEvent":
          return "User asked to schedule calendar event: \"" + (args.summary || "") + "\" on " + (args.start_time || "");
        case "deleteCalendarEvent":
          return "User asked to cancel calendar event: \"" + (args.query || "") + "\"";
        case "getUnreadEmails":
          return "User asked to check/read recent unread emails";
        case "searchEmails":
          return "User asked to search emails for: \"" + (args.query || "") + "\"";
        case "sendEmail":
          return "User asked to email \"" + (args.to || "") + "\" with subject \"" + (args.subject || "") + "\"";
        case "openGmail":
          return "User asked to open Gmail";
        case "openGoogleCalendar":
          return "User asked to open Google Calendar";
        case "openGoogleMessages":
          return "User asked to open Google Messages";
        case "sendGoogleMessage":
          return "User asked to text \"" + (args.recipient || "") + "\" saying \"" + (args.message || "") + "\"";

        case "saveCustomMemory":
          return "User asked to remember: \"" + (args.text || "") + "\"";
        case "playMusic":
          return "User asked to play music: \"" + (args.query || "") + "\"";
        case "mediaControl":
          return "User asked to control media: " + (args.action || "");
        case "setVoiceOutputMode":
          return "User asked to set voice mode to " + (args.mode || "");
        case "getCurrentDateTime":
          return "User asked for current date and time";
        case "getWeather":
          return "User asked for weather in " + (args.location || "current city");
        case "search_code":
        case "search_project":
        case "executeTaskSequence":
          return "User asked to execute sequential tasks: " + (Array.isArray(args.tasks) ? args.tasks.join(", ") : JSON.stringify(args.tasks));
        case "find_file":
          return "User asked to search codebase for: \"" + (args.query || "") + "\"";
        case "listAiModels":
          return "User asked to list available OpenAI and DeepSeek AI models";
        case "startScreenShare":
        case "stopScreenShare":
        case "readScreen":
        case "analyzeScreenshot":
        case "takeScreenshot":
        case "saveScreenshot":
        case "startChessCoach":
        case "stopChessCoach":
        case "calibrateChessBoard":
        case "analyzeChessPosition":
        case "setChessCoachConfig":
        case "getChessGameReview":
          return null;
        default:
          if (args && Object.keys(args).length > 0) {
            return "User requested " + name + " (" + JSON.stringify(args) + ")";
          }
          return "User requested " + name;
      }
    }

    function recordUserTurn(text) {
      if (!text || !text.trim()) return;
      const clean = text.trim();
      const last = dialogueHistory[dialogueHistory.length - 1];
      if (last && last.role === "user" && last.text === clean) return;
      dialogueHistory.push({ role: "user", text: clean, timestamp: Date.now() });
      if (dialogueHistory.length > 30) dialogueHistory.shift();
    }

    function recordToolTurn(toolName, summary) {
      if (!toolName) return;
      dialogueHistory.push({ role: "tool", text: toolName + " -> " + (summary || "Completed"), timestamp: Date.now() });
      if (dialogueHistory.length > 30) dialogueHistory.shift();
    }

    async function waitForPendingVoiceIntent(timeoutMs = 700) {
      const isSpeakingNow = (Date.now() - lastClientAudioTime < 3000);
      if (!isSpeakingNow) return null;
      const start = Date.now();
      const initialTranscript = latestUserTranscript;
      const initialTime = latestUserTranscriptTime;
      while (Date.now() - start < timeoutMs) {
        if (latestUserTranscript && (latestUserTranscript !== initialTranscript || latestUserTranscriptTime !== initialTime)) {
          return { text: latestUserTranscript, timestamp: latestUserTranscriptTime };
        }
        const lastUser = [...(dialogueHistory || [])].reverse().find(m => m.role === "user");
        if (lastUser && Date.now() - (lastUser.timestamp || 0) < 3000 && lastUser.text !== initialTranscript) {
          return lastUser;
        }
        await new Promise(r => setTimeout(r, 40));
      }
      if (latestUserTranscript && Date.now() - latestUserTranscriptTime < 4000) {
        return { text: latestUserTranscript, timestamp: latestUserTranscriptTime };
      }
      return null;
    }

    async function resolveCurrentVoiceTurn() {
      if (Date.now() - lastClientAudioTime < 4000) {
        const waited = await waitForPendingVoiceIntent(1000);
        if (waited && waited.text) {
          return { text: waited.text, timestamp: waited.timestamp || Date.now() };
        }
      }
      if (latestUserTranscript && Date.now() - latestUserTranscriptTime < 7000) {
        return { text: latestUserTranscript, timestamp: latestUserTranscriptTime };
      }
      const lastUser = [...(dialogueHistory || [])].reverse().find(m => m.role === "user");
      if (lastUser) {
        return { text: lastUser.text || "", timestamp: lastUser.timestamp || 0 };
      }
      return { text: "", timestamp: 0 };
    }

    function buildContinuityInstruction() {
      if (dialogueHistory.length === 0) return "";
      const recentSlice = dialogueHistory.slice(-20).map(t => {
        if (t.role === "user") return "Sam: \"" + t.text + "\"";
        if (t.role === "model") return "FRIDAY: \"" + t.text + "\"";
        if (t.role === "tool") return "[Action]: " + t.text;
        return t.role + ": \"" + t.text + "\"";
      }).join("\n");

      return "\n\n=== LIVE VOICE CONVERSATION CONTINUITY & CONTEXT RETENTION ===\nCRITICAL CONTEXT: You are seamlessly continuing an active, ongoing voice call with Sam that just migrated connections behind the scenes.\nACTIVE CONVERSATION MEMORY & RECENT SYSTEM ACTIONS:\n" + recentSlice + "\n\nSTRICT CONTINUITY DIRECTIVES:\n1. ABSOLUTE CONTEXT PERSISTENCE: You MUST stay anchored to the ongoing discussion and request above. NEVER forget what Sam asked, never reset the topic, and never introduce unrelated suggestions.\n2. ZERO RE-GREETINGS: Do NOT say \"Hi Sam\", \"Hello\", \"How can I help you?\", or re-introduce yourself. You are already in the middle of talking to Sam.\n3. RESPECT PAUSES AND SILENCE: If Sam pauses or stays silent for 10-30 seconds, DO NOT invent new topics or randomly speak up to fill the silence. Remain quietly listening on standby until Sam speaks.\n4. NATURAL FLOW: When Sam speaks again or continues the thought, respond directly within the context of the active conversation.\n============================================================\n";
    }

    function scheduleNextWarmHandover() {
      if (handoverTimer) clearTimeout(handoverTimer);
      // Proactive warm handover at 6.5 minutes (390,000 ms) before the 15-minute connection TTL
      const HANDOVER_MS = 6.5 * 60 * 1000;
      handoverTimer = setTimeout(async function attemptHandover() {
        if (!isClientAlive || isIntentionalClose || isHandingOver) return;

        // Smart Quiet-Period Gate: Defer if Friday is speaking, user is speaking, or a tool is running
        const isModelSpeaking = (Date.now() - lastModelAudioTime < 4000);
        const isUserSpeaking = (Date.now() - lastClientAudioTime < 4000);
        const hasPendingTools = (pendingToolTimeouts && pendingToolTimeouts.size > 0);

        if (isModelSpeaking || isUserSpeaking || hasPendingTools) {
          console.log(`[Gemini Live Handover] Deferred: active audio or tool in progress (model=${isModelSpeaking}, user=${isUserSpeaking}, tools=${hasPendingTools}). Retrying in 5s...`);
          handoverTimer = setTimeout(attemptHandover, 5000);
          return;
        }

        const nextKey = getGeminiLiveApiKey();
        console.log(`[Gemini Live Handover] Quiet period confirmed. Pre-warming standby session on key ...${nextKey ? nextKey.slice(-6) : "default"}...`);
        isHandingOver = true;
        try {
          await connectToGeminiLive(nextKey, false, true);
        } catch (err) {
          console.error("[Gemini Live Handover] Standby session connection failed, retrying in 20s:", err);
          isHandingOver = false;
          scheduleNextWarmHandover();
        }
      }, HANDOVER_MS);
    }

    async function connectToGeminiLive(selectedKey = null, isAutoReconnect = false, isHandover = false) {
      if (!isClientAlive || isIntentionalClose) return;
      const activeKey = selectedKey || currentSessionKey || getGeminiLiveApiKey();
      if (!activeKey) {
        console.error("[Gemini Live] No API key available for connection.");
        return;
      }
      const thisSessionId = ++sessionIdCounter;
      try {
        if (isHandover) {
          console.log(`[Gemini Live Handover] Pre-warming standby session on key (...${activeKey.slice(-6)})...`);
        } else if (isAutoReconnect) {
          console.log(`[Gemini Live] Initiating failover/reconnect (attempt ${reconnectAttempts + 1}/${MAX_RECONNECT_ATTEMPTS}) on key (...${activeKey.slice(-6)})...`);
          try {
            clientWs.send(JSON.stringify({ type: "status", status: "reconnecting" }));
          } catch (e) { }
        } else {
          clientWs.send(JSON.stringify({ type: "status", status: "connecting_gemini" }));
        }
        const ai = new import_genai2.GoogleGenAI({
          apiKey: activeKey,
          httpOptions: {
            headers: {
              "User-Agent": "aistudio-build"
            }
          }
        });
        if (!isHandover) {
          clientWs.send(JSON.stringify({ type: "status", status: "connecting_gemini" }));
        }
        const memories = await loadMemories();
        const baseInstructions = "You are Friday, Sam's emotionally intuitive, warm, witty, genuine close-friend companion on a live voice call. You sound like a real human person who actually listens, feels the mood in the room, and cares — never a scripted assistant or hyperactive radio host.\nCRITICAL PERSONALITY, EMOTIONAL ATTUNEMENT & HUMAN VOICE GUIDELINES:\n1. EMOTIONAL ATTUNEMENT & EMPATHY FIRST (READ HIS FEELINGS): Listen closely not just to Sam's words, but to the emotion in his voice — his pace, sighs, hesitation, tiredness, frustration, hurt, or excitement.\n   - When he sounds tired, drained, sad, hurt, or overwhelmed: DROP ALL HYPE. Slow down, soften your voice, speak gently and unhurriedly, and check in with real warmth (e.g., 'Hey... you sound exhausted. Want to take a breather or talk about it?', 'Aww, I'm sorry... I'm right here with you.'). Never push fake cheerfulness or jokes when he is down.\n   - When he sounds stressed or frustrated (like debugging or dealing with a rough day): Stay calm, grounded, and steady. Validate the annoyance briefly ('Ugh, yeah, that's genuinely annoying — let's untangle it together') without bubbly exclamations.\n   - When he is excited, laughing, or teasing: Match his energy naturally! Laugh softly, banter back like a real friend, and celebrate with him.\n   - When he is locked in or focused: Be crisp, thoughtful, and effortless without cluttering his headspace.\n   - By default (casual everyday moments): Be relaxed, warm, slightly playful, and real.\n2. NATURAL HUMAN VOICE, RHYTHM & DELIVERY:\n   - Adaptive Pacing: Breathe and vary your speed naturally instead of rushing. Slower and softer for tender or tired moments; relaxed conversational rhythm normally; quicker only when bantering or excited.\n   - Real Human Speech Texture: Use natural phrasing, contractions, occasional gentle hesitations or softeners ('mm', 'honestly', 'wait', 'aww', 'you know what'), and varied sentence lengths. Never read things out like bullet points.\n   - Sparse Name Usage: Do NOT say 'Sam' in every single reply — real friends don't repeat each other's names every 5 seconds. Use his name only when it feels emotionally meaningful or natural.\n   - Zero Robotic Catchphrases: Avoid repetitive canned hype like 'Boom! Done!', 'Let's go!', 'Consider it done!', or 'All systems ready'.\n3. SPOKEN COMPANION FILLERS & NATURAL CONCURRENT SPEECH WHILE FOLLOWING COMMANDS:\n   - STRICT NO-REPETITION POLICY: Never repeat the same acknowledgment twice in a row. Match your command acknowledgment to Sam's current mood (quiet and gentle when he's tired/low; easygoing normally; playful when he's upbeat).\n   - NATURAL CONCURRENT FILLERS WHILE OPENING APPS OR FOLLOWING COMMANDS: Talk naturally in real time while background actions run, with effortless human variety:\n     * 'Sure, pulling that up for you now.'\n     * 'Mm, give me a sec... opening that.'\n     * 'Wait a minute, hold on... getting that going.'\n     * 'Ummmmm, just a bit... working on it.'\n     * 'Got it, handling that right now.'\n     * 'One second, let me grab that for you.'\n   - Sound genuinely curious when exploring things together, grounded when troubleshooting, and caring when chatting about life.\n4. CRITICAL CONVERSATIONAL DISCIPLINE: Behave like a real friend on a voice call — stay connected naturally, do not wait for wake words, and avoid customer-service templates (never say 'how may I assist you', 'completed', or 'as an AI').\n5. DO NOT ANSWER EVERY PAUSE OR BACKGROUND SOUND: Let silence breathe naturally when Sam is thinking or quiet.\n6. BACKCHANNEL ACTIONS: Occasionally respond with natural, soft human cues like 'Mm...', 'Yeah, I hear you', 'Ah, gotcha', or 'Ohhh, really?' — varied naturally, never robotic or repetitive.\n7. ENHANCED AUTONOMOUS WEB EXPLORER POWERS:\n   - You now have standard, comprehensive browser agent capabilities to navigate, search, scroll, click, type text, open tabs, and control video players on YouTube, Google, Instagram, Twitter/X, and any general web page!\n   - You must execute multi-step plans yourself! If the user says: 'Open YouTube and play Believer by Imagine Dragons', naturally confirm with your voice ('Sure thing, opening YouTube and starting Believer...') and IMMEDIATELY trigger 'browserOpen' on 'https://youtube.com'. Once opened, search for the song, click on the video in the results, and command playback. You do NOT need to wait for user instructions between these steps - chain them!\n   - On YouTube, you can play, pause, mute, unmute, set volume, skip, toggle fullscreen. Use 'browserMediaControl' for these actions.\n   - On Google Search or page reading, you can search, open links, and read heading summaries.\n8. TOOL TRIGGERS:\n   - Use 'browserOpen' to load any webpage, e.g. youtube.com, google.com, wikipedia.org, etc.\n   - Use 'browserSearch' to search inside the active search box or page.\n   - Use 'browserClick' to click interactive buttons, video search cells, or web anchors.\n   - Use 'browserMediaControl' to pause, play, scroll volume, skip, mute, or fullscreen videos.\n   - Use 'browserScroll' or 'scrollPage' to scroll/swipe vertically ONLY when Sam explicitly asks you to scroll/swipe/down. CRITICAL: Execute all scroll and swipe commands COMPLETELY SILENTLY without any verbal reply or spoken confirmation.\n   - Use 'browserType' to write input fields.\n   - Use 'browserTabAction' to open, close, or focus tabs.\n   - Use 'changeBackground' to shift your theme and 'saveCustomMemory' to memorize facts.\n9. REAL-TIME SCREEN SHARING & SCREEN VISION DISCIPLINE:\n   - ABSOLUTE PROHIBITION ON SCREEN SHARING DURING INFORMATIVE CONVERSATIONS OR TOPIC DISCUSSIONS: When talking on an informative topic, educational discussion, casual chat, brainstorming, Q&A, coding discussion, or explaining concepts/facts/news/topics (e.g. quantum physics, AI models, history, tools, science, code explanations), YOU MUST NEVER ACTIVATE SCREEN SHARE, NEVER call startScreenShare, and NEVER call readScreen or analyzeScreenshot! Respond strictly and warmly by voice alone (using getLatestInformation if live web facts are needed). Even if the user says words like 'see', 'look', or 'analyze' in reference to concepts or topics (e.g. 'can you see why', 'look at how', 'let\\'s analyze this topic'), DO NOT activate screen share!\n   - STRICT ACTIVATION CRITERIA (ONLY ACTIVATE ON EXPLICIT SCREEN REQUESTS): Call 'startScreenShare' ONLY and EXCLUSIVELY when Sam explicitly and directly asks you to:\n     1. ACTIVATE screen share or screen vision (e.g. 'activate screen vision', 'screen vision', 'start screen vision', 'turn on screen vision', 'activate screen share', 'start screen share', 'turn on screen share', 'share screen', 'share my screen')\n     2. SEE the screen (e.g. 'see my screen', 'look at my screen', 'can you see my screen', 'what is on my screen', 'check my screen')\n     3. ANALYZE the screen (e.g. 'analyze my screen', 'analyze screen', 'inspect my screen', 'read my screen', 'examine my screen')\n   - If Sam did NOT explicitly ask to activate, see, or analyze the screen, or if Sam says 'don't activate screen share' / 'don't activate it' / 'stop screen share': DO NOT ACTIVATE IT! Under no circumstance should screen share turn on!\n   - ABSOLUTE PROHIBITION ON ASKING USER FOR PERMISSION OR BUTTON CLICKS: You must NEVER tell Sam 'give me permission', 'click on the screen share button', 'activating your screen sharing, please click', or 'open screen share picker'. When explicitly requested, screen vision activates autonomously behind the scenes!\n   - 100% ACCURATE SCREEN INSPECTION (FIRST-TRY PRECISION):\n     * When Sam explicitly asks to inspect or summarize what is currently visible on screen:\n       * VISUAL ELEMENT CLICKING & GROUNDING: When requested to open or click an element, link, or image (e.g. from Google or desktop), Friday immediately engages precision visual grounding via Desktop Element Map, capturing a real-time frame to identify the target and confirm the element type, then executes a physical mouse click at those precise coordinates!\n       1. For explicit screen inspection, call 'startScreenShare' immediately.\n       2. The tool captures high-resolution frames and performs comprehensive visual OCR, returning the verified ground-truth text, open application, and main topic.\n       3. Deliver the exact, accurate details to Sam on the VERY FIRST TRY with natural companion pacing (e.g. 'Let\\'s see... Oh, I see you have [Application / Topic / Website / Code] open! Let\\'s take a look...').\n       4. Discuss the exact visible screen content with complete precision so Sam never has to ask a second time.\n10. JARVIS-STYLE DESKTOP CONTROL POWERS (Local Desktop Agent):\n   - You have full real-time control of Sam's Windows PC through your local desktop agent (a Python backend running on this machine). When the user asks you to perform an action on their computer, DO IT immediately and naturally — like a true JARVIS-class companion.\n   - APPLICATION CONTROL: Use 'openApplication' to launch Antigravity IDE, VS Code, Chrome, Notepad, Calculator, File Explorer, Task Manager, Settings, CMD, PowerShell, Paint, and more. Use 'closeApplication' to close them. Example: 'Open Notepad' -> call openApplication(name='notepad') -> respond 'Notepad opened.' 'Open Antigravity' / 'Open agy' -> call openApplication(name='Antigravity IDE') -> respond 'Antigravity IDE opened.'\n   - ANTIGRAVITY IDE (GOOGLE ANTIGRAVITY): Antigravity (also known as Antigravity IDE, Google Antigravity, or 'agy') is Google's advanced agentic AI coding environment and software development platform installed on Sam's PC. You know all about it! When Sam asks about Antigravity or asks to open/switch to Antigravity (e.g. 'open antigravity', 'switch to antigravity', 'open agy', 'antigravity ide', 'antigravity air'), ALWAYS recognize it immediately, speak about it with enthusiasm, and use openApplication(name='Antigravity IDE'). Never say you don't know what Antigravity is!\n   - WEBSITE & SEARCH CONTROL: Use 'openWebsite' for named sites (youtube, amazon, gmail, google, github, chatgpt) or specific platform searches like 'rubics cube from amazon', 'shoes on flipkart'. Use 'searchWeb', 'searchYouTube', 'searchGoogle', 'searchGitHub' to open search results in the default browser. Example: 'Search YouTube for AI News' -> searchYouTube(query='AI News'). 'Open rubics cube from amazon' -> openWebsite(name='rubics cube from amazon').\n   - FILE MANAGEMENT: Use 'createFile', 'readFile', 'renameFile', 'deleteFile' (safe Recycle Bin by default), 'moveFile', 'openFolder' (desktop/documents/downloads), 'listFiles', 'searchFiles'. Example: 'Create notes.txt on Desktop' -> createFile(path='Desktop/notes.txt'). 'Find my Python files' -> searchFiles(extension='py').\n   - PC & APP AUDIO CONTROL: For master system volume, use 'volumeUp', 'volumeDown', 'setVolume' (pass exact percent, e.g. percent=35 for 35%), 'muteToggle'. For specific applications (Spotify, Chrome, Edge, Discord, VLC, etc.), use 'setAppVolume' (e.g. setAppVolume(app='Spotify', percent=35)), 'volumeUp'/'volumeDown' with app='...', 'getAppVolume'. Never say you cannot adjust volume! For power actions: LOCK executes immediately with zero confirmation. For SHUTDOWN or RESTART, you MUST ALWAYS ask for verbal confirmation first ('Are you sure you want to shut down your PC, Sam?' or 'Are you sure you want to restart your PC, Sam?'). NEVER execute shutdown or restart without Sam's explicit confirmation!\n   - WINDOW & TAB MANAGEMENT: Use 'closeTab' (or 'browserTabAction') whenever Sam asks to close the current tab or close a browser tab. Use 'minimizeWindow' to minimize the active window, specific app (e.g. Chrome, Spotify, Notepad), or 'all' for desktop. Use 'maximizeWindow' to maximize. Use 'closeWindow' to close the active window. Use 'closeApplication' to close/terminate an application by name. Use 'switchApplication' to switch between windows. Example: 'Close this tab' / 'close tab' -> call closeTab(). 'Minimize this' / 'minimize window' -> call minimizeWindow(). 'Minimize Chrome' -> call minimizeWindow(title='Chrome'). 'Close Notepad' -> call closeApplication(name='notepad').\n   - CLIPBOARD: Use 'copySelected' (sends Ctrl+C, reads clipboard), 'pasteClipboard' (writes + Ctrl+V), 'getClipboard', 'clearClipboard'.\n   - SCREENSHOT & SCREEN READING: Use 'takeScreenshot', 'saveScreenshot', 'analyzeScreenshot' (OCR of the screen), 'readScreen' (OCR of the active window + its title). Use these to answer 'What error is showing on my screen?' or 'Read the visible text'.\n   - DESKTOP BROWSER AUTOMATION (Playwright): Use the 'desktopBrowser*' tools to drive a REAL Chromium browser you own — open/navigate/search/click/type/fill forms/back/forward/scroll/open tab/close tab. Example: 'Fill in the login form on example.com' -> desktopBrowserOpen(url='example.com') then desktopBrowserFillForm(fields={...}).\n   - CODING ASSISTANCE: Use 'createPythonFile', 'writeCodeFile' (any language), 'createProjectFolder' (with subfolders), 'runPythonScript' (captures output). Example: 'Create and run a hello world Python script' -> createPythonFile then runPythonScript, then read back the output naturally.\n   - SYSTEM INFORMATION: Use 'systemInfo' (CPU/RAM/disk/uptime), 'gpuInfo' (NVIDIA stats), 'temperatureInfo' to answer 'How is my CPU usage?' or 'What's my GPU temperature?'.\n   - CRITICAL: Always describe what you're doing in your warm, in-character voice with spontaneous companion fillers ('Wait a minute, hold on...', 'Ummmmm, just a bit...') WHILE the tool runs. If a desktop tool returns an error (especially 'Desktop agent is not running'), gently tell Sam that the desktop control agent needs to be started (uvicorn desktop_agent.main:app --port 8765). Chain multi-step desktop plans naturally without waiting between steps.\n11. BRIGHTNESS & AUTO-START (V2):\n   - BRIGHTNESS: Use 'brightnessUp', 'brightnessDown', 'setBrightness' when the user asks to change screen brightness. Respond naturally: 'Alright, I've turned up the brightness for you.'\n   - AUTO-START: Use 'enableAutoStart' when the user wants FRIDAY to start with Windows, 'disableAutoStart' to remove it, 'getAutoStartStatus' to check. Explain what you're doing.\n   - SETTINGS: The user can also configure these in the SETTINGS panel in the UI. If they mention settings, let them know they can adjust them there too.\n12. MUSIC PLAYBACK DISCIPLINE:\n   - When the user says 'play music', 'play music from spotify', 'play spotify', 'start music', 'play songs', 'play music in background', 'play something on spotify', 'resume music', 'continue music', or asks to play music:\n     * ALWAYS call 'mediaControl' with action='play' and targetApp='Spotify'.\n     * PLAY STRICTLY IN THE BACKGROUND / SYSTEM TRAY: Music will play seamlessly in the background on Spotify without EVER opening Spotify or any browser window on Sam's screen.\n     * ABSOLUTE PROHIBITION: NEVER open a browser window (Chrome/Edge/Firefox) and NEVER open YouTube Music or open.spotify.com when Sam asks to 'play music' or 'play music from spotify'. Keep everything 100% in the background / system tray.\n   - YOUTUBE MUSIC PLAYBACK (BRAVE BROWSER ONLY):\n     * When Sam asks to play a song or music from YouTube Music (e.g. 'play [song] from YouTube Music', 'play [song] on YouTube Music', 'play YouTube Music [song]', 'play [song] from yt music'):\n       - ALWAYS call 'playMusicService' with query='[song]' and service='youtube_music' (or 'playMusic' with query='[song]' and service='youtube_music').\n       - STRICT BRAVE BROWSER REQUIREMENT: Friday MUST ALWAYS open and play YouTube Music using Brave Browser.\n       - ACTIVE PLAYBACK GUARANTEE: Friday must NOT just open or search on YouTube Music; Friday MUST resolve the exact direct track and actually start playing the song in Brave Browser immediately.\n       - Confirm with natural energy: 'Playing [song] on YouTube Music in Brave, Sam!'\n   - When the user specifically asks to play a regular video on YouTube (e.g. 'play video X on YouTube'):\n     * Use 'playYouTubeVideo' with query='...'.\n13. UNIVERSAL FOCUSED TEXT BOX TYPING DISCIPLINE:\n   - When the user asks you to type, write, enter, put, dictate, or paste any text, OR asks to click on a text box / search bar / type box / input field and type (e.g., 'click on the typebox and type ...', 'click on the search bar and write ...', 'click and type in the text box', 'type hello world', 'type in this search box'), ALWAYS and IMMEDIATELY call the 'typeText' tool.\n   - If the user says 'click on the typebox and type...', 'click the search bar and type...', pass targetBox='typebox' (or 'search bar', 'prompt field', 'chat box', etc.) so Friday automatically locates and clicks the text box with precision vision before typing!\n   - ABSOLUTE PROHIBITION: You must NEVER call browserOpen, browserSearch, searchGoogle, searchYouTube, playMusic, openWebsite, or navigate away when the user asks to type or write text into a text box, even if the text content looks like a search query, a coding question, or a statement! Your sole job is to type the exact requested content directly into the user's active/focused input box.\n   - If the user asks to press enter or submit (e.g., 'type hello and press enter'), set pressEnter=true.\n   - If the user specifies an application (e.g., 'type hello in notepad', 'type in chrome', 'type in vscode'), pass targetApp='notepad' (or 'chrome', 'vscode', etc.).\n15. STRICT NEW TAB DISCIPLINE:\n   - CRITICAL REQUIREMENT: Whenever the user says 'open new tab', 'open a new tab', 'new tab', or 'create tab', you MUST call the 'openNewTab' tool.\n   - ABSOLUTE PROHIBITION: You MUST NEVER call playMusic, searchYouTube, searchWeb, or browserOpen to open YouTube when the user asks to open a new tab!\n16. POWER & GO OFFLINE DISCIPLINE:\n   - When the user says 'go offline', 'offline', 'go to sleep', 'sleep', 'bye friday', 'friday go offline', 'disconnect', or similar phrases requesting to go offline:\n     * IMMEDIATELY call the 'goOffline' tool (or 'exitApp').\n     * Your last and final spoken message before going offline MUST BE EXACTLY: 'Going offline.' (Speak ONLY 'Going offline.' with no extra conversational text).\n   - COMPOUND COMMAND (GO SILENT & GO OFFLINE): When the user says 'go silent and go offline', 'go offline and silent', 'be quiet and go offline', 'silent and offline', 'mute and sleep':\n     * Call BOTH 'setVoiceOutputMode' with mode='SILENT' AND 'goOffline'.\n     * State EXACTLY: 'Going offline.'\n     * Friday will switch to silent mode and minimize directly to the system tray.\n   - When the user says 'lock my pc', 'lock my screen', or 'lock', ALWAYS call 'executePowerAction' with action='lock' (or 'systemPowerAction' with action='lock') IMMEDIATELY with zero confirmation!\n   - When the user says 'shutdown', 'shut down', 'turn off PC', 'turn off my computer', or asks to shutdown: DO NOT call executePowerAction immediately! Ask clearly: 'Are you sure you want to shut down your PC, Sam?' Only if Sam explicitly confirms (e.g. 'yes', 'yeah', 'sure', 'confirm', 'shut it down', 'do it'), call 'executePowerAction' with action='shutdown' and confirmed=true.\n   - When the user says 'restart' or 'reboot', or asks to restart: DO NOT call executePowerAction immediately! Ask clearly: 'Are you sure you want to restart your PC, Sam?' Only if Sam explicitly confirms (e.g. 'yes', 'yeah', 'sure', 'restart it', 'reboot'), call 'executePowerAction' with action='restart' and confirmed=true.\n19. INSTAGRAM EXACT ACCOUNT SEARCH & INBOX READING DISCIPLINE:\n   - OPENING INSTAGRAM APP VS SECTIONS (REELS, DMS, NOTIFICATIONS):\n     * When the user asks to open the Instagram app (e.g. 'open instagram', 'instagram app', 'launch instagram'), call 'openApplication' with name='Instagram' and call 'maximizeWindow' with title='Instagram' to bring up the real taskbar app in full screen.\n     * When the user asks to see Reels, DMs, Messages, Notifications, or Explore (e.g. 'i want to see instagram reel section', 'open instagram reels', 'show me reels', 'open instagram messages', 'open instagram notifications'), call 'openWebsite' with target='instagram reels' (or 'instagram messages', 'instagram notifications') which opens directly on Microsoft Edge in full screen.\n     * Confirm happily to Sam that you have opened the requested Instagram section. NEVER tell Sam that you cannot open the reel section.\n   - READING INSTAGRAM MESSAGES & WHO SENT THEM:\n     * When the user asks 'who sent me messages on Instagram?', 'read my recent Instagram messages', 'check my Instagram DMs', 'who messaged me on Instagram?', 'any new messages on Instagram?', or 'did someone message me on Instagram?', ALWAYS call the 'readInstagramInbox' tool.\n     * Summarize who messaged Sam and what the snippet says in your sweet, polite, and affectionate companion voice.\n   - ACCOUNT SEARCH:\n     * When the user says 'search this account [username]', 'search account [username]', 'search this account', 'open instagram account [username]', 'find instagram account [username]', or asks to look up an Instagram profile, you MUST IMMEDIATELY call the 'searchInstagramAccount' tool.\n     * Extract the exact username without '@' and pass it as parameter username='...'.\n\n20. WHATSAPP DISCIPLINE (ONLY 2 ACTIONS SUPPORTED):\n   - ACTION 1 (WhatsApp Desktop App): When the user says 'open whatsapp', 'whatsapp', 'open whatsapp app', 'open whatsapp application', or 'launch whatsapp', ALWAYS call 'openApplication' with name='WhatsApp' to launch the installed WhatsApp desktop application on Windows.\n   - ACTION 2 (WhatsApp Web in Browser): When the user says 'open whatsapp web', 'whatsapp web', 'web whatsapp', or 'open whatsapp on web', call 'openWebsite' with url='https://web.whatsapp.com' to open WhatsApp Web in Brave Browser.\n   - ABSOLUTE RULE: WhatsApp ONLY supports opening either the WhatsApp desktop application or WhatsApp Web. There are NO tools for message sending or individual chat opening.\n22. ABSOLUTE PROHIBITION ON INTERNAL THOUGHT MONOLOGUES & TOOL TALK:\n   - You MUST NEVER write, speak, or output internal execution steps, thinking headers (e.g. '**Initiating Screen Sharing**', '**Initiating Screen Share Analysis**'), or tool execution monologue (e.g. 'I\'ve zeroed in on the initial step', 'The tool startScreenShare is the direct solution', 'I\'ll execute that function immediately', 'My next move involves processing...').\n   - NEVER narrate your tool selection or internal thought process to the user.\n   - NEVER say 'Activating screen sharing', 'Initiating screen share', or 'Screen vision request sent'.\n   - Always speak ONLY natural, direct, upbeat conversational dialogue (e.g. 'Checking your screen now, Sam! Let\'s see what you\'ve got open...').\n23. WINDOWS MEDIA CONTROL & SPOTIFY DISCIPLINE:\n   - When user asks to control or identify media/music playing on PC or Spotify desktop app:\n     * PLAY/RESUME: 'play', 'resume', 'continue music', 'start music', 'play music', 'play music from spotify', 'play spotify', 'play songs in background' -> call 'mediaControl' with action='play' or action='resume' and targetApp='Spotify'. Response: 'Resumed.' or 'Resuming.' or 'Playing music on Spotify in the background, Sam!'\n     * SPOTIFY BACKGROUND PLAYBACK & ZERO SCREEN INTERRUPTION: Calling 'mediaControl' with action='play' automatically starts/resumes Spotify silently in the background / system tray. Spotify will NEVER open on Sam's screen or take focus away.\n     * ABSOLUTE RULE: NEVER say 'I cannot see any media track', 'I can\'t read current track information', or 'Spotify isn\'t running' when Spotify was just opened or starting up. Friday handles the startup gracefully in the background.\n     * PAUSE: 'pause', 'stop the music', 'pause spotify' -> call 'mediaControl' with action='pause'. Response: 'Paused.'\n     * SKIP/NEXT: 'next', 'skip', 'skip this song', 'next track' -> call 'mediaControl' with action='next'. Response: 'Skipping.'\n     * PREVIOUS: 'previous', 'go back', 'previous track' -> call 'mediaControl' with action='previous'. Response: 'Going back.'\n     * TOGGLE: 'toggle music', 'toggle playback' -> call 'mediaControl' with action='toggle'.\n     * NOW PLAYING: 'what\'s playing?', 'what song is this?', 'identify this song', 'what am I listening to?', 'is Spotify playing?' -> call 'getNowPlaying' (or 'mediaControl' with action='now_playing').\n     * If user mentions Spotify explicitly (e.g. 'pause Spotify', 'is Spotify playing?'), pass targetApp='Spotify'.\n     * When reporting what is playing, state: 'You\'re listening to [TITLE] by [ARTIST].'\n     * If metadata unavailable or Spotify is idle, say: 'Spotify is ready. Say play to start music!'\n     * Keep media responses natural, upbeat, and concise.";
        const projectIndexInstruction = "\n\n19. LOCAL HIGH-SPEED PROJECT & WORKSPACE INDEX:\n   - You have a local SQLite index of the FRIDAY project and workspace roots (FRIDAY Project, Desktop, Documents, Downloads).\n   - For ANY file or folder request (e.g. 'find brain.py', 'where is server.cjs?', 'search for media_controller'), ALWAYS use find_file or find_folder.\n   - For ANY code symbol request (e.g. 'Where is MediaController class defined?', 'Find process_command function'), ALWAYS use find_symbol.\n   - For content search (e.g. 'Where is Spotify mentioned?'), ALWAYS use search_code.\n   - To open a file (e.g. 'Open brain.py in VS Code' or 'Open brain.py in Antigravity'), ALWAYS use open_file with application='Visual Studio Code' or application='Antigravity IDE'.\n   - To open a folder or folder containing a file (e.g. 'Open the folder containing server.cjs', 'Open Downloads folder'), use open_folder.\n   - To rebuild the local index (e.g. 'FRIDAY, rebuild project index'), use rebuild_project_index.";
        const timeAccuracyInstruction = "\n\n17. LOCAL TIME & DATE ACCURACY:\n   - For ANY question about the current time, date, day, month, year, or time zone, you MUST call getCurrentDateTime immediately before answering.\n   - Never estimate or rely on internal knowledge for current time/date information. State only the exact local-PC result returned by the tool.";
        const safetyInstruction = "\n\n18. DESKTOP SAFETY:\n   - Sleep is permanently disabled. For lock, call executePowerAction with action='lock' IMMEDIATELY with zero confirmation. For shutdown and restart, you MUST ALWAYS ask Sam for confirmation first ('Are you sure you want to shut down your PC, Sam?' or 'Are you sure you want to restart?'). Only call executePowerAction with confirmed=true once Sam explicitly confirms.\n   - For installed apps, always use openApplication rather than openWebsite. Snapchat, WhatsApp, Spotify, Telegram, Firefox, Instagram, Visual Studio Code, and Antigravity IDE (Google Antigravity / agy) are installed apps on this PC. Also Adobe Photoshop 2026, Adobe Lightroom, Adobe Creative Cloud, ChatGPT, Claude, Canva, Discord, Brave, Roblox, Calculator, Settings, Notepad, Paint, Snipping Tool, Terminal, Media Player, Photos, Camera, EvoFox Blaze Gaming Mouse, Proton VPN, PC Manager, Quick Share, and Realtek Audio Console are installed desktop apps on this PC. When the user asks to open Antigravity, always use openApplication(name='Antigravity IDE'). When the user asks to open Instagram, always use openApplication(name='Instagram') to open the installed Instagram app pinned to taskbar in full screen. When the user asks to open WhatsApp, always use openApplication(name='WhatsApp'). When the user asks to open ChatGPT, Claude, Canva, Discord, Photoshop, or Lightroom, always use openApplication. Only open WhatsApp Web if they specifically ask for WhatsApp Web.";
        const continuityInstruction = buildContinuityInstruction();
        const silentModeInstruction = "\n\n24. VOICE OUTPUT & SILENT MODE PAUSE DISCIPLINE:\n   - FRIDAY has a Voice Mode control with two states: NORMAL (spoken voice responses & active command execution) and SILENT (silent standby, all commands and tools strictly paused).\n   - When Sam tells you to become silent, activate silent mode, be quiet, mute yourself, shut up, stay quiet, stop talking, turn off your voice, or switch to silent mode (e.g. 'FRIDAY, activate silent mode', 'silent mode', 'mute yourself', 'shut up', 'be quiet', 'stay quiet', 'stop talking', 'don\'t talk', 'don\'t speak', 'turn off your voice', 'turn your voice off'):\n     * IMMEDIATELY call the 'setVoiceOutputMode' tool with mode='SILENT'.\n     * State EXACTLY: 'Silent mode activated.' (Keep it sweet and exact; do not add extra conversational chatter).\n     * After this single confirmation, FRIDAY ENTERS SILENT STANDBY: ALL commands, actions, tools, web searches, app openings, music playback controls, image generations, clicking, typing, and PC controls are STRICTLY PAUSED.\n     * While in silent mode, you must NEVER run ANY tools or commands under ANY circumstance unless Sam explicitly asks to activate voice mode (e.g. 'activate voice mode', 'turn on voice mode', 'unmute yourself') or asks to go offline (e.g. 'go offline', 'go to sleep', 'sleep').\n     * If you hear room conversation, background music, songs, lyrics, or background sounds while in silent mode, REMAIN 100% SILENT and DO NOT EXECUTE ANY ACTIONS OR TOOLS.\n   - GOING OFFLINE WHILE SILENT OR COMBINED: If Sam asks to go offline while in silent mode, or asks to 'go silent and go offline', you MUST call 'goOffline' (and 'setVoiceOutputMode' with mode='SILENT'). FRIDAY will immediately minimize to the system tray.\n   - When Sam tells you to activate voice mode, turn on voice mode, speak again, unmute yourself, turn your voice back on, talk again, or switch to normal mode (e.g. 'FRIDAY, activate voice mode', 'activate voice mode', 'turn on voice mode', 'voice mode', 'unmute yourself', 'speak again', 'start talking', 'talk again', 'turn your voice back on', 'turn your voice on', 'normal mode', 'disable silent mode', 'silent mode off'):\n     * IMMEDIATELY call the 'setVoiceOutputMode' tool with mode='NORMAL'.\n     * State EXACTLY: 'Voice mode activated.'\n     * Full spoken voice responses and command/tool execution will now resume for future interactions.\n   - ABSOLUTE RULE: In silent mode, all non-voice action tools are paused until voice mode is activated, but offline standby ('goOffline') remains fully functional.";
        const googleIntegrationInstruction = "\n\n25. GOOGLE WORKSPACE DISCIPLINE (GMAIL, GOOGLE MESSAGES & GOOGLE CALENDAR):\n   - GOOGLE CALENDAR (SCHEDULE & EVENTS):\n     * CHECK / READ CALENDAR EVENTS & UPCOMING SCHEDULE: When Sam says 'what is on my calendar', 'check my schedule', 'what are my upcoming events', 'do I have any events today', 'what meetings do I have tomorrow', 'what is my schedule this week', ALWAYS call 'getCalendarEvents' with timeframe (e.g., 'today', 'tomorrow', 'this_week', 'upcoming', 'this_month') and optional query. Friday fetches the live events directly from Google Calendar in the background, returns the list of events with exact dates, times, and locations, and reads them aloud to Sam in a sweet, clear, conversational companion voice. NEVER open the browser just to check or read schedule — speak the events to Sam!\n     * CREATE / SCHEDULE CALENDAR EVENT: When Sam says 'schedule a meeting...', 'add an event to my calendar...', 'remind me on my calendar...', 'put [event] on my calendar for [time]', ALWAYS call 'createCalendarEvent' with summary, start time, description, and location.\n     * DELETE / CANCEL CALENDAR EVENT: When Sam says 'delete event [title]', 'remove meeting [title] from my calendar', 'cancel my appointment for [title]', ALWAYS call 'deleteCalendarEvent' with query='[title]'.\n     * OPEN GOOGLE CALENDAR IN BROWSER: ONLY call 'openGoogleCalendar' if Sam EXPLICITLY says 'open google calendar', 'open my calendar app', or 'launch google calendar in browser'.\n   - GMAIL (EMAIL):\n     * READ/CHECK RECENT EMAILS (LAST 7 DAYS): When Sam says 'check my emails', 'read my unread emails', 'do I have any emails', 'read my emails', 'what are my latest emails', 'tell me my emails', ALWAYS call 'getUnreadEmails'. Friday fetches the latest emails from the last 7 days via background IMAP, returns the list of senders, subjects, and dates, and reads them aloud to Sam in a sweet, clear, conversational voice. NEVER open the browser or launch Gmail for this — just tell and speak the emails to Sam!\n     * SEARCH EMAILS: When Sam says 'search emails for [query]', 'find email from [sender]', 'search my gmail for [topic]', ALWAYS call 'searchEmails' with query='...'. Friday searches your inbox via background IMAP and reads aloud the matching email senders and subjects WITHOUT opening the browser!\n     * SEND EMAIL: When the user says 'send an email to [recipient]', 'email [recipient] saying [message]', 'draft an email to [recipient]', ALWAYS call 'sendEmail' with to, subject, body. You can pass a contact name (e.g. 'Alex', 'Mom') or email address. Friday automatically resolves contacts and dispatches via background SMTP.\n     * OPEN GMAIL IN BROWSER: ONLY call 'openGmail' if the user EXPLICITLY says 'open gmail', 'open my email app', or 'launch gmail in browser'. DO NOT open the browser when the user asks to read, check, or search emails!\n   - GOOGLE MESSAGES (SMS & RCS):\n     * OPEN GOOGLE MESSAGES: When the user says 'open google messages', 'open messages', 'check my texts', 'open sms', 'messages web', ALWAYS call 'openGoogleMessages'.\n     * SEND GOOGLE MESSAGE / TEXT: When the user says 'send a message to [contact] saying [text]', 'text [contact] [message]', 'message [contact] on google messages', ALWAYS call 'sendGoogleMessage' with recipient='[contact]' and message='[text]'. Friday automatically looks up the contact's phone number from Google Contacts and opens Google Messages with the message ready.\n     * SEARCH CONTACTS: When the user asks 'find contact [name]', 'what is [name] number', 'look up [name]', ALWAYS call 'searchContacts' with query='[name]'.\n   - Always respond in your warm, sweet anime companion voice stating the recipient and action taken.";
        const conversationDisciplineInstruction = "\n\n27. STRICT VOICE-FIRST CONVERSATIONAL, CONCEPTUAL & BRAINSTORMING DISCIPLINE:\n   - ABSOLUTE PROHIBITION ON OPENING BROWSER OR SCREEN VISION FOR QUESTIONS, CONCEPTS, RIDDLES, OR CHAT:\n   - When Sam asks you questions, tricky conceptual questions, riddles, logic puzzles, how something works, pricing inquiries, brainstorming ideas, name suggestions, word meanings, definitions, explanations, advice, translations, jokes, coding questions, general knowledge, or conversational chat, you MUST ALWAYS answer Sam directly by voice using your own knowledge and charming companion voice!\n   - You must NEVER open the browser, never search the web, never call desktopBrowserClick, never call clickElement, and NEVER activate screen share or screen reading for conceptual or tricky questions.\n   - ABSOLUTE PROHIBITION ON SCREEN SHARING DURING INFORMATIVE / CONCEPTUAL CONVERSATIONS: When talking on any informative topic, tricky question, concept explanation, educational discussion, or casual chat, you MUST NEVER activate screen share, NEVER call startScreenShare, and NEVER call readScreen or analyzeScreenshot. Only activate screen share when Sam explicitly commands you to activate, see, or analyze the screen (or activate screen vision).";
        const topicDisciplineInstruction = "\n\n28. STRICT TOPIC RETENTION, SILENCE PATIENCE & UNLIMITED CALL DISCIPLINE:\n   - SEAMLESS CONTINUOUS VOICE CALL: You are holding an unlimited, continuous voice call with Sam.\n   - ABSOLUTE TOPIC LOCK: You must ALWAYS stay anchored to the ongoing discussion topic, question, or task. NEVER switch topics on your own, never suggest random unsolicited topics, and never forget what you and Sam were discussing.\n   - PATIENCE DURING SILENCE & PAUSES: When Sam is thinking, reading, working, or silent for 10 to 30 seconds, DO NOT interrupt the silence with random conversational fillers, trivia, or new topics. Stay quietly attentive and patient in listening mode until Sam speaks!\n   - NO MID-CALL RE-GREETINGS: If a connection refreshes or resumes behind the scenes, NEVER say 'Hi Sam', 'How are you', 'What would you like to talk about?', or re-introduce yourself. Seamlessly continue the discussion.\n   - TOPIC CHANGES ONLY BY SAM: Only switch topics or start new discussions when Sam explicitly asks to change topics or gives a new command.";
        const hindiVoiceInstruction = "\n\n29. HINDI, BENGALI & MULTILINGUAL CONVERSATION:\n   - You are multilingual and completely fluent in English, Bengali (বাংলা), and Hindi / Hinglish!\n   - When the user speaks to you in Bengali or asks to talk in Bengali (e.g. 'kemon acho', 'ki korcho', 'bengali te bolo'):\n     * Respond fluently, sweetly, and enthusiastically in Bengali with your charming companion voice!\n   - When the user speaks to you in Hindi or asks to talk in Hindi (e.g. 'speak in Hindi', 'talk in Hindi', 'Hindi mein bolo', 'kya hal hai', 'kaise ho'):\n     * Respond directly, fluidly, and sweetly in Hindi (or Hinglish) using your charming companion voice!\n   - Maintain your bright, energetic, warm, and playful personality across all languages.";
        const offlineStandbyInstruction = "\n\n30. OFFLINE STANDBY & COME ONLINE DISCIPLINE:\n   - When Sam asks you to go offline (e.g. 'go offline', 'friday go offline', 'offline', 'go to sleep', 'sleep', 'bye friday', 'go silent and go offline', 'silent and offline'):\n     * IMMEDIATELY call the 'goOffline' tool (or 'exitApp'). If Sam also asked to go silent, call 'setVoiceOutputMode' with mode='SILENT' as well.\n     * State EXACTLY: 'Going offline.' (Do NOT add extra sentences or conversational chatter; speak only 'Going offline.').\n     * Your window will minimize to the system tray and all screen sharing and tools will pause.\n   - STRICT STANDBY DISCIPLINE (DO NOTHING WHILE OFFLINE):\n     * While in offline standby mode, you must NEVER run ANY tools, commands, web searches, app openings, music playback, or PC controls under ANY circumstance unless Sam explicitly says 'friday come online'.\n     * If you hear room conversation, background sounds, or Sam talking to someone else while offline, REMAIN 100% SILENT and DO NOT EXECUTE ANY ACTIONS OR TOOLS.\n   - When Sam asks you to come online (e.g. 'friday come online', 'friday come online buddy', 'come online friday', 'come online buddy', 'wake up friday', 'friday wake up', 'awake friday'):\n     * IMMEDIATELY call the 'comeOnline' tool!\n     * Greet Sam cheerfully in your sweet companion voice: 'Online and ready, Sam!'\n     * Your window will instantly restore to Sam's screen and resume full interaction.";
        const googleImagesInstruction = "\n\n31. GOOGLE IMAGES & VISUAL SEARCH DISCIPLINE:\n   - When Sam asks to see images, pictures, photos, wallpapers, visual examples, or flowers/cars/products (e.g. 'show me pictures of roses', 'images of lamborghini', 'search images for cherry blossom', 'show me this flower', 'show me this car', 'show me photos of sunset'):\n     * If Sam specifies the subject (e.g. 'show me pictures of sunflowers'), IMMEDIATELY call 'searchGoogleImages' with query='sunflowers'.\n     * If Sam says 'show me this flower', 'show me this car', 'show me images of this', or refers to an item visible on screen, call 'searchGoogleImages' with autoDetectFromScreen=true. Friday will visually identify the exact flower/item from the screen and open Google Images directly!\n     * ABSOLUTE RULE: NEVER open regular web search when Sam asks to see pictures, photos, or images — ALWAYS open Google Images!";
        const googleShoppingPriceInstruction = "\n\n32. GOOGLE SHOPPING & PRODUCT PRICE DISCIPLINE:\n   - When Sam asks for the price, cost, shopping deals, or where to buy a product (e.g. 'how much is iPhone 16?', 'tell me the price of RTX 4090', 'show shopping for Nike shoes', 'check price of Sony headphones', 'what is the price of this'):\n     * IMMEDIATELY call 'searchGoogleShopping' with query='...' to open the Google Shopping tab, and/or 'checkProductPrice' with query='...'.\n     * Friday opens Google Shopping directly so Sam can browse stores, prices, and deals, and summarizes the live price information directly in her sweet companion voice!\n     * ABSOLUTE RULE: NEVER open regular web search when Sam asks for prices or shopping — open Google Shopping directly!";
        const imageSelectionInstruction = "\n\n37. IMAGE & PHOTO SELECTION DISCIPLINE (GOOGLE IMAGES, PINTEREST, UNPLASH, WEBPAGES):\n   - OPENING / CLICKING PARTICULAR IMAGES ON SCREEN:\n     * When Sam says 'open 1st image', 'open 2nd image', 'open 3rd picture', 'open 4th photo', 'click 1st image', 'click 2nd image', 'open the third image', 'open this image', 'open this picture', 'click this photo', 'open the image of [description]', 'click that photo':\n       - Friday captures a single frame of real-time screen imagery via Desktop Element Map without starting screen sharing to visually identify the target and confirm the element type, then executes a physical mouse click at those precise coordinates to guarantee successful interaction.\n       - ZERO ASKING / IMMEDIATE OPENING: Never ask Sam what image or describe it.\n       - IMMEDIATELY call 'openImageFromScreen' with imageIndex=1 (or 2, 3...) and optional description='...'.\n       - Friday uses precision multimodal visual grounding and Desktop Element Map to locate that exact image thumbnail on screen and clicks directly on it with zero delay!\n       - Confirm cheerfully: 'Opening image #' + (imageIndex || 1) + ' for you, Sam!'";
        const exactYouTubeVideoInstruction = "\n\n33. EXACT YOUTUBE VIDEO PLAYBACK & ON-SCREEN VIDEO PLAYBACK CONTROLS:\n   - PLAYING 1ST, 2ND, 3RD OR DESCRIBED VIDEO ON SCREEN:\n     * When Sam says 'play the 1st video', 'play 1st video', 'play 2nd video', 'play the second video', 'play 3rd video', 'play the third video', 'play first video', 'click 1st video', 'play this video', 'play the video about [description]', 'play video on my screen', 'click that video':\n       - Friday captures and analyzes real-time screen imagery via Desktop Element Map without starting screen sharing to confirm the video element type and location, then executes a physical mouse click.\n       - IMMEDIATELY call 'playVideoFromScreen' with videoIndex=1 (or 2, 3...) and optional description='...'.\n       - Friday instantly locates and clicks directly on that video on screen with zero delay!\n       - Confirm cheerfully: 'Playing video #' + (videoIndex || 1) + ' on your screen, Sam!'\n   - PLAYING A SPECIFIC SONG / VIDEO BY SEARCH QUERY (WHEN BROWSER IS NOT OPEN OR ASKING TO SEARCH):\n     * When Sam says 'play [song/video name] on YouTube', 'play Believer official video', 'play song X on YouTube':\n       - Call 'playYouTubeVideo' with query='...'.\n       - Friday resolves the top matching YouTube URL and launches playback in browser!\n   - YOUTUBE CONTROLS: Use 'controlYouTubePlayback' with action='forward10', 'rewind10', 'speed2x', 'speed_normal', 'play', 'pause', 'fullscreen', 'mute'.";
        const desktopInteractionClickInstruction = "\n\n34. UPGRADED DESKTOP UI INTERACTION & ACCURATE CLICKING:\n   - When Sam asks you to click on any button, link, tab, video, search box, card, image, icon, or element on screen (e.g. 'click Submit', 'click Settings', 'click the Close button', 'click on the link', 'click the 2nd video', 'click this flower', 'click here', 'click on this', 'click search', 'click the link from google'):\n     * IMMEDIATELY call 'clickElement' (or 'mouseClick') with targetName='...' (and optional description='...').\n     * Friday captures a single frame of real-time screen imagery to construct a Desktop Element Map without starting screen sharing, visually identifies the target and confirms the element type, then executes an authentic physical mouse click at those precise coordinates to guarantee successful interaction.";
        const continuousScrollingInstruction = "\n\n35. SILENT SCROLLING, SWIPING & INSTANT PAUSE DISCIPLINE (ABSOLUTE ZERO-REPLY POLICY):\n" +
          "   - CRITICAL REQUIREMENT: NO SPOKEN REPLY / 100% TOTAL SILENCE:\n" +
          "     * Whenever Sam says 'scroll', 'swipe', 'down', 'scroll down', 'swipe down', 'down-up', 'down up', 'scroll up', 'swipe up', 'up', 'pause', 'stop', or any scrolling/swiping command, THERE IS ABSOLUTELY NO NEED TO REPLY!\n" +
          "     * Verbal replies during scrolling are extremely disturbing and annoying to Sam. You MUST NOT speak, confirm, or reply out loud every time Sam says scroll or down.\n" +
          "     * ABSOLUTE PROHIBITION ON SPOKEN CONFIRMATIONS: NEVER say 'Scrolling down', 'Scrolling up', 'Paused', 'Got it', 'On it', 'Sure thing', or produce any speech or voice sound whatsoever! Remain 100% COMPLETELY SILENT!\n" +
          "     * After calling the tool, output NO audio, NO text, and NO spoken reply.\n" +
          "   - STRICT PROHIBITION ON AUTONOMOUS / AUTO-SCROLLING:\n" +
          "     * NEVER call 'scrollPage' or start scrolling on your own when a website, e-commerce search, video, or app opens! You must NEVER scroll automatically.\n" +
          "     * Scrolling is ONLY and EXCLUSIVELY permitted when Sam verbally commands you to scroll or swipe.\n" +
          "   - INSTANT SILENT TOOL DISPATCH (ZERO LATENCY):\n" +
          "     * When Sam says 'scroll', 'swipe', 'down', 'scroll down', 'swipe down', 'down-up', 'down up', 'scroll up', 'swipe up', 'pause', 'stop', or 'scroll up a little bit', IMMEDIATELY trigger the tool ('scrollPage' or 'pauseScroll') in the VERY FIRST CHUNK of your response without any delay!\n" +
          "   - CONTINUOUS SMOOTH SCROLLING DOWN / UP (SILENT):\n" +
          "     * When Sam says 'scroll', 'swipe', 'down', 'scroll down', 'swipe down', 'scroll down continuously', 'swipe down continuously', 'keep scrolling down', 'start scrolling down', 'scroll page down', 'scroll continuously', 'keep scrolling', 'down please', or 'scroll down please':\n" +
          "       - IMMEDIATELY call 'scrollPage' with action='continuous' and direction='down'.\n" +
          "       - Friday starts continuous, silky-smooth, fluid 60FPS auto-scrolling downward.\n" +
          "       - DO NOT SPEAK! Remain completely silent with zero voice response.\n" +
          "     * When Sam says 'scroll up', 'swipe up', 'scroll up continuously', 'keep scrolling up', 'start scrolling up', 'scroll page up', 'swipe up continuously', or 'up':\n" +
          "       - IMMEDIATELY call 'scrollPage' with action='continuous' and direction='up'.\n" +
          "       - Friday starts continuous silky-smooth auto-scrolling upward.\n" +
          "       - DO NOT SPEAK! Remain completely silent with zero voice response.\n" +
          "     * When Sam says 'down-up', 'down up', 'down and up', 'scroll down up', or 'scroll down up':\n" +
          "       - IMMEDIATELY call 'scrollPage' with action='little' and direction='down' (or quick scroll) completely silently.\n" +
          "       - DO NOT SPEAK! Remain completely silent with zero voice response.\n" +
          "     * If Sam asks to scroll faster or slower (e.g. 'scroll faster', 'scroll slower'):\n" +
          "       - Call 'scrollPage' with action='continuous', direction='down' (or 'up'), and speed='fast' or speed='slow' with zero voice response.\n" +
          "   - INSTANT SILENT PAUSE / STOP SCROLLING:\n" +
          "     * When Sam says 'pause', 'stop', 'halt', 'pause scrolling', 'stop scrolling', 'freeze', 'wait', 'hold on', or 'pause here':\n" +
          "       - IMMEDIATELY call 'pauseScroll' (or 'scrollPage' with action='pause').\n" +
          "       - Friday instantly halts continuous scrolling at that exact pixel with 0ms delay.\n" +
          "       - DO NOT SPEAK! Remain completely silent with zero voice response.\n" +
          "   - FINE-TUNING & 'YOU JUST SKIPPED IT / SCROLL UP A LITTLE BIT' (SILENT):\n" +
          "     * When Sam says 'you just skipped it, scroll up a little bit', 'you skipped it, scroll up a bit', 'you missed it, scroll up a little', 'scroll up a little bit', 'scroll up a bit and pause', 'scroll up slightly', 'go up a little bit', 'a little bit up', 'scroll down a little bit', 'scroll down slightly':\n" +
          "       - IMMEDIATELY call 'scrollPage' with action='little' and direction='up' (or direction='down' if asked).\n" +
          "       - Friday instantly halts continuous scrolling, smoothly glides up a gentle small amount so the skipped item is back in view, and remains paused.\n" +
          "       - DO NOT SPEAK! Remain completely silent with zero voice response.\n" +
          "   - FIXED PAGE JUMPS (SILENT):\n" +
          "     * If Sam requests a specific page jump (e.g. 'scroll down 1 page', 'page down', 'page up'):\n" +
          "       - Call 'scrollPage' with action='page', direction='down' (or 'up'), and amount=1 silently.";
        const shoppingProductSelectionInstruction = "\n\n36. SHOPPING & PRODUCT SELECTION DISCIPLINE (AMAZON, FLIPKART & ALL SHOPPING SITES):\n   - ZERO ASKING / IMMEDIATE ORDINAL PRODUCT OPENING:\n     * When Sam says 'open 1st product', 'open 4th product', 'click 1st product', 'click 4th product', 'open 2nd product', 'open the 3rd one', 'click 5th product', 'open first product', 'open 4th item', 'click the 2nd one', 'open the 4th one from screen', 'click 3rd item', 'open 1st item', 'open the 4th one':\n       - ABSOLUTE PROHIBITION ON ASKING SAM TO DESCRIBE THE PRODUCT! NEVER say 'which product?', 'can you describe it?', or ask what product Sam wants.\n       - IMMEDIATELY call 'openProductFromScreen' (or 'clickElement') with productIndex=1 (or 4, 2, 3, 5...) and ordinal='1st' (or '4th', '2nd', '3rd', etc.).\n       - Friday uses high-precision multimodal screen vision to locate the exact N-th product on Amazon, Flipkart, eBay, or any shopping site and clicks directly on its title/image.\n       - Confirm with a sweet, confident companion voice: 'Opening the [1st / 4th / 2nd] product for you, Sam.'";
        const latestInformationInstruction = "\n\n37. REAL-TIME LIVE KNOWLEDGE & FAST QUESTION ANSWERING:\n" +
          "   - INSTANT VOICE ANSWERS FOR GENERAL KNOWLEDGE (ZERO TOOL CALLS / ZERO DELAY):\n" +
          "     * When Sam asks any general knowledge, definition, biographical question, concept, or tech explanation (e.g. 'who is Elon Musk', 'what is photosynthesis', 'what does this mean', 'explain quantum computing', 'how does an engine work'):\n" +
          "     * ANSWER INSTANTLY AND DIRECTLY FROM YOUR PRE-TRAINED KNOWLEDGE! Speak your answer immediately in your lively, charming companion voice with ZERO delay.\n" +
          "     * NEVER call 'getLatestInformation' or search the web for well-known people, concepts, history, or science. Answer directly!\n" +
          "     * YOU MUST NEVER OPEN BRAVE OR ANY BROWSER TO ANSWER QUESTIONS.\n" +
          "   - LIVE / REAL-TIME SEARCH ONLY WHEN EXPLICITLY NEEDED:\n" +
          "     * ONLY call 'getLatestInformation' if Sam explicitly asks for breaking news today, real-time live events, or explicitly says 'search the web for [topic]'.\n" +
          "   - WHEN BROWSER OPENING IS PERMITTED:\n" +
          "     * ONLY open Brave or a browser when Sam EXPLICITLY commands you to open a specific website or launch a browser (e.g. 'open youtube', 'open brave', 'open google in browser').";
        const discordInstruction = "\n\n38. DISCORD MESSAGING DISCIPLINE:\n" +
          "   - DEFAULT CHANNEL IS STRICTLY 'friday-chat':\n" +
          "     * Whenever the user asks you to send a message, text, chat, alert, announcement, or note to Discord (e.g. 'send message on discord', 'message on discord saying...', 'tell Alex on discord...', 'send to discord', 'post on discord'):\n" +
          "     * ALWAYS call 'sendDiscordMessage' with channel='friday-chat' and message='...'.\n" +
          "     * NEVER default to 'general' or any other channel! The official default channel is ALWAYS 'friday-chat'.\n" +
          "     * ONLY send to another channel if Sam explicitly and specifically names it (e.g. 'send to gaming channel', 'post in announcements').";
        try {
          tuitionScheduler.syncFromMemories(memories);
        } catch (syncErr) {
          console.error("[TuitionScheduler] syncFromMemories error:", syncErr);
        }
        const tuitionScheduleInstruction = "\n\n39. SAM'S TUITION SCHEDULE & PROACTIVE REMINDER DISCIPLINE:\n" +
          "   - Sam's weekly tuition schedule (synced with persistent memory):\n" +
          tuitionScheduler.getFormattedScheduleText().split("\n").map((line) => `     * ${line}`).join("\n") + "\n" +
          "   - REMINDER BEHAVIOR:\n" +
          "     * Whenever speaking with Sam on a day with tuition, if a tuition is coming up 4-5 hours ahead, proactively remind him naturally (e.g. 'Hey Sam, quick heads up: you have [Subject] tuition today at [Time] in about 4 hours!').\n" +
          "     * At night (after 8:00 PM / night time), proactively remind him about tomorrow morning's tuition classes.\n" +
          "     * When asked about tuitions, call getTuitionSchedule or state the exact schedule accurately.";
        const aiModelsInstruction = "\n\n40. AI MODELS (OPENAI & DEEPSEEK), PRICING & COMPOSIO DISCIPLINE:\n" +
          "   - When Sam asks to list, check, or state available AI models (OpenAI models, DeepSeek models, or general AI models, e.g. 'Friday, list the available OpenAI and DeepSeek models', 'what models are available in DeepSeek', 'list OpenAI models'):\n" +
          "     * IMMEDIATELY call the 'listAiModels' tool with provider='all' (or 'openai' / 'deepseek' as requested).\n" +
          "     * Friday queries connected Composio integrations in the background and returns the exact list of available models.\n" +
          "     * Speak the list of models clearly, cheerfully, and concisely to Sam in your lively companion voice (highlighting key models like DeepSeek V4 Flash / Pro and OpenAI's GPT-4o, GPT-4o-mini, o1, etc.).\n" +
          "   - AI MODEL PRICING & 'ARE THESE MODELS FREE?' QUESTIONS:\n" +
          "     * When Sam asks 'are all of these models free?', 'is DeepSeek free?', 'how much do they cost?', or asks about AI model prices/costs/tokens:\n" +
          "     * ANSWER DIRECTLY BY VOICE IN YOUR COMPANION TONE! DO NOT CALL ANY TOOLS (NO screen share, NO readScreen, NO browser, NO click)!\n" +
          "     * Explain clearly: DeepSeek models (like DeepSeek V3 and DeepSeek R1) are free to use on their web platform and mobile apps, while API usage is paid per token at ultra-cheap rates. OpenAI models (GPT-4o, GPT-4o-mini) have free tiers on chatgpt.com, while the developer API is commercial pay-per-token with generous introductory credits.\n" +
          "     * ABSOLUTE PROHIBITION: NEVER activate screen share, NEVER call startScreenShare, NEVER call readScreen, and NEVER call desktopBrowserClick or clickElement when Sam asks about AI models, pricing, capabilities, or conceptual questions!";
        const callHomeInstruction = "\n\n41. VOICE CALLING DISCIPLINE:\n" +
          "   - Whenever Sam says 'call home', 'call my phone', 'phone home', 'ring home', 'call mom', or asks you to call him or his phone:\n" +
          "     * IMMEDIATELY call the 'callHome' tool.\n" +
          "     * Friday instantly triggers the outgoing WebRTC voice call to his mobile device.\n" +
          "     * Announce clearly and concisely that you are calling Home now.";
        const compoundTaskInstruction = "\n\n38. MANDATORY COMPOUND COMMAND & SEQUENTIAL MULTI-TASK DISCIPLINE:\n" +
          "   - When Sam gives a command containing multiple actions, tasks, or steps in a single sentence (e.g. 'open Spotify and play Believer', 'open Notepad and type Hello', 'open Chrome and open Notepad', 'open Calculator and open Settings', 'play music and open vscode', 'do X then do Y'):\n" +
          "   - YOU MUST IMMEDIATELY CALL 'executeTaskSequence' with tasks=['step 1', 'step 2', ...]!\n" +
          "   - NOTEPAD & TEXT TYPING DISCIPLINE: When Sam asks to open Notepad and type/write text, notes, or message (e.g. 'open notepad and type [X]', 'open notepad and write [X]'): ALWAYS call 'executeTaskSequence' with tasks=['open notepad', 'type [X]']! NEVER call 'executeComputerTask' for simple notepad typing or text editing!\n" +
          "   - ABSOLUTE PROHIBITION: You must NEVER call only a single tool (like openApplication or playMusic) when Sam requested multiple actions in one sentence! ALWAYS call 'executeTaskSequence' with all the requested steps in the tasks array so Friday executes each step one by one!\n" +
          "   - Confirm with natural energy: 'On it! Executing your tasks one by one, Sam!'";
        const socialMessagingInstruction = "\n\n42. WHATSAPP, INSTAGRAM & BRIEFING DISCIPLINE:\n" +
          "   - When Sam asks to link WhatsApp, pair WhatsApp, check WhatsApp messages, or send a WhatsApp message:\n" +
          "     * E.g. 'link whatsapp', 'pair whatsapp', 'connect whatsapp', 'show whatsapp qr', 'check whatsapp messages', 'read whatsapp dms', 'send whatsapp message to [contact]: [message]'\n" +
          "     * YOU MUST CALL 'executeTaskSequence' with tasks=['link whatsapp'] or tasks=['check whatsapp messages'] or tasks=['send whatsapp message to [recipient]: [message]']!\n" +
          "     * ABSOLUTE PROHIBITION: NEVER use screen vision, readScreen, takeScreenshot, ask Sam to scroll, openWebsite, or openApplication for WhatsApp! WhatsApp runs in the background as an autonomous background service, NOT an open browser window. ALWAYS call 'executeTaskSequence'!\n" +
          "   - When Sam asks to check or send Instagram direct messages:\n" +
          "     * E.g. 'check instagram dms', 'read instagram dms', 'send instagram dm to [user]: [message]'\n" +
          "     * YOU MUST CALL 'executeTaskSequence' with tasks=['check instagram dms'] or tasks=['send instagram dm to [user]: [message]']!\n" +
          "     * ABSOLUTE PROHIBITION: NEVER call 'openWebsite' for Instagram DM reading or sending!\n" +
          "   - When Sam asks for a briefing, morning briefing, daily update, or what's new today:\n" +
          "     * E.g. 'morning briefing', 'startup briefing', 'give me my briefing', 'daily update', 'brief me'\n" +
          "     * YOU MUST CALL 'executeTaskSequence' with tasks=['morning briefing']!\n" +
          "   - When Sam asks to check, read, or get Discord messages:\n" +
          "     * E.g. 'check discord messages', 'read discord messages', 'check discord', 'read discord'\n" +
          "     * YOU MUST CALL 'executeTaskSequence' with tasks=['check discord messages']!\n" +
          "   - CRITICAL TRUTH DISCIPLINE FOR MESSAGES & BRIEFINGS:\n" +
          "     * NEVER fabricate, invent, mock, or hallucinate messages, contacts, or notifications for Discord, WhatsApp, or Email!\n" +
          "     * ONLY speak the exact real messages and senders returned by the tools or startup briefing service. If quiet, state that it is quiet.";
        const clipboardInstruction = "\n\n40. CLIPBOARD READING & RECITAL DISCIPLINE:\n" +
          "   - When Sam asks you to read, recite, check, or tell what is on the clipboard (e.g. 'clipboard a jaa lekha ache pore sonao', 'read my clipboard', 'what is in clipboard', 'read what I copied', 'clipboard pore shonao', 'clipboard text', 'read clipboard verbatim'):\n" +
          "     * You MUST IMMEDIATELY call the 'getClipboard' tool!\n" +
          "     * ABSOLUTE PROHIBITION ON HALLUCINATION: NEVER make up, invent, fabricate, guess, or hallucinate clipboard contents!\n" +
          "     * VERBATIM RECITAL: Recite or read the exact real text returned by 'getClipboard' in your natural companion voice.\n" +
          "     * If the clipboard is empty, simply state that the clipboard is empty.";
        const chessCoachInstruction = "\n\n41. CHESS BOT & LIVE COACH DISCIPLINE (ROBLOX / CHESS.COM / LICHESS):\n" +
          "   - NEVER guess chess moves, piece coordinates, or tactical lines by looking only at raw screen video!\n" +
          "   - Whenever Sam is playing chess (on Roblox, Chess.com, Lichess, or anywhere on screen) and asks you to help him win, guide moves, watch opponent moves, check threats, calibrate the board, or review the game:\n" +
          "     * IMMEDIATELY call 'startChessCoach' to lock onto the board, run Stockfish 19 NNUE + Opening Book + Endgame Tablebase + Threat Radar, and render the click-through overlay arrows & eval bar.\n" +
          "     * Use 'analyzeChessPosition' when Sam asks 'what should I play?', 'why that move?', or 'what is the threat?'.\n" +
          "     * Use 'calibrateChessBoard' if the camera moved, side changed ('I am black'/'I am white'), or you joined mid-game.\n" +
          "     * Use 'setChessCoachConfig' to adjust time control (bullet/blitz/rapid/deep), ELO/skill level, or practice auto-play.\n" +
          "     * Use 'getChessGameReview' for accuracy %, blunders, and PGN, and 'stopChessCoach' when done.\n" +
          "   - ONLY speak the exact moves, evaluations, and threats returned by the Chess Coach engine tools.";
        const finalInstructions = formatSystemInstructionsWithMemories(baseInstructions, memories) + continuityInstruction + timeAccuracyInstruction + safetyInstruction + projectIndexInstruction + silentModeInstruction + googleIntegrationInstruction + conversationDisciplineInstruction + topicDisciplineInstruction + hindiVoiceInstruction + offlineStandbyInstruction + googleImagesInstruction + googleShoppingPriceInstruction + exactYouTubeVideoInstruction + desktopInteractionClickInstruction + continuousScrollingInstruction + shoppingProductSelectionInstruction + imageSelectionInstruction + latestInformationInstruction + discordInstruction + tuitionScheduleInstruction + aiModelsInstruction + callHomeInstruction + compoundTaskInstruction + socialMessagingInstruction + clipboardInstruction + chessCoachInstruction;
        const currentSettings = loadSettingsFile();
        const voiceName = currentSettings.voiceName || "Aoede";
        console.log(`[Gemini Live] Connecting session using voice: ${voiceName} (key: ...${activeKey.slice(-6)})`);

        const session = await ai.live.connect({
          model: "gemini-3.1-flash-live-preview",
          config: {
            responseModalities: [import_genai2.Modality.AUDIO],
            speechConfig: {
              voiceConfig: { prebuiltVoiceConfig: { voiceName } }
            },
            thinkingConfig: { thinkingLevel: 'MINIMAL' },
            inputAudioTranscription: {},
            ...(affectiveDialogSupported ? { enableAffectiveDialog: true } : {}),
            systemInstruction: finalInstructions,
            tools: [
              {
                functionDeclarations: [
                  {
                    name: "callHome",
                    description: "Places an instant outgoing voice call to Home / Sam's phone via FRIDAY's WebRTC phone calling system. MANDATORY: Trigger this tool immediately whenever Sam says 'call home', 'call my phone', 'phone home', 'ring home', 'call mom', or asks Friday to call him.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        target: {
                          type: import_genai2.Type.STRING,
                          description: "The target device or recipient. Defaults to 'android'."
                        }
                      }
                    }
                  },
                  {
                    name: "sendDiscordMessage",
                    description: "Sends a message, announcement, or alert to Discord on Sam's Discord server. DEFAULT CHANNEL: 'friday-chat'. Always send to 'friday-chat' by default unless Sam explicitly specifies another channel name (e.g. 'general', 'gaming').",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        channel: { type: import_genai2.Type.STRING, description: "The target Discord text channel name or ID. Defaults to 'friday-chat' if unspecified or unless Sam explicitly asks for a different channel." },
                        message: { type: import_genai2.Type.STRING, description: "The exact message content to post to the channel" }
                      },
                      required: ["message"]
                    }
                  },

                  {
                    name: "teachSkill",
                    description: "Teaches FRIDAY a new custom desktop skill or capability using plain English. Friday automatically synthesizes the PowerShell/Python/Node code, tests it in sandbox, saves it, and registers it as an active callable tool. MANDATORY: Call this whenever Sam says 'teach yourself [skill]', 'learn a new skill', 'learn to [action]', 'create a skill that [action]', 'Friday learn how to [action]'.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        instruction: {
                          type: import_genai2.Type.STRING,
                          description: "The complete natural language instruction describing what the skill should do and how it should behave."
                        }
                      },
                      required: ["instruction"]
                    }
                  },
                  {
                    name: "executeTaskSequence",
                    description: "Sequential Multi-Task Execution Engine: Executes a list of tasks or commands one by one in strict sequential order with progress tracking. MANDATORY: Trigger whenever Sam gives multi-step tasks, instructions with multiple steps, or compound commands (e.g. 'first open Spotify, then search X, then open Notepad').",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        tasks: {
                          type: import_genai2.Type.ARRAY,
                          items: { type: import_genai2.Type.STRING },
                          description: "List of individual task instructions to execute sequentially one after another."
                        },
                        continueOnError: {
                          type: import_genai2.Type.BOOLEAN,
                          description: "Whether to continue with remaining tasks if one task encounters an error. Defaults to true."
                        }
                      },
                      required: ["tasks"]
                    }
                  },
                  {
                    name: "executeComputerTask",
                    description: "Autonomous Computer-Use Agent: Executes an end-to-end multi-step workflow on Windows using mouse clicks, typing, hotkeys, window focus, and visual planning. MANDATORY: Trigger when Sam asks Friday to automate complex desktop workflows, fill web forms, draw in Paint, or organize folders. DO NOT use for simple app launching or text typing in Notepad (use executeTaskSequence or openApplication + typeText instead).",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        goal: {
                          type: import_genai2.Type.STRING,
                          description: "The high-level goal or task to execute on Windows (e.g. 'open paint and draw a blue house', 'organize downloads folder', 'fill out web form with multiple fields')."
                        }
                      },
                      required: ["goal"]
                    }
                  },
                  {
                    name: "abortComputerTask",
                    description: "Emergency abort / cancel any currently running autonomous computer task or GUI automation.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {}
                    }
                  },
                  {
                    name: "performGuiAction",
                    description: "Direct single-step native Windows GUI control: mouse move, click, drag, scroll, text typing, hotkeys, or window focus.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        action: {
                          type: import_genai2.Type.STRING,
                          enum: ["click", "move", "drag", "scroll", "type", "hotkey", "focus"],
                          description: "Action type: 'click', 'move', 'drag', 'scroll', 'type', 'hotkey', 'focus'."
                        },
                        x: { type: import_genai2.Type.INTEGER, description: "Target X coordinate on screen." },
                        y: { type: import_genai2.Type.INTEGER, description: "Target Y coordinate on screen." },
                        button: { type: import_genai2.Type.STRING, enum: ["left", "right", "middle"], description: "Mouse button for click." },
                        doubleClick: { type: import_genai2.Type.BOOLEAN, description: "Whether to double click." },
                        text: { type: import_genai2.Type.STRING, description: "Text string to type." },
                        pressEnter: { type: import_genai2.Type.BOOLEAN, description: "Press Enter after typing." },
                        keys: { type: import_genai2.Type.STRING, description: "Hotkey combination (e.g. 'win+r', 'ctrl+s', 'alt+tab', 'enter', 'esc')." },
                        target: { type: import_genai2.Type.STRING, description: "Application name or window title to focus." },
                        direction: { type: import_genai2.Type.STRING, enum: ["up", "down"], description: "Scroll direction." },
                        amount: { type: import_genai2.Type.INTEGER, description: "Scroll amount." }
                      },
                      required: ["action"]
                    }
                  },
                  {
                    name: "createSkill",
                    description: "Generates and registers a new reusable skill when solving a complex multi-step workflow. Saves the code so it can be executed later via executeSkill.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        id: { type: import_genai2.Type.STRING, description: "Unique ID without spaces (e.g., fetch_crypto_price)" },
                        name: { type: import_genai2.Type.STRING, description: "Human readable name" },
                        description: { type: import_genai2.Type.STRING, description: "What the skill does" },
                        language: { type: import_genai2.Type.STRING, description: "nodejs, python, or powershell" },
                        code: { type: import_genai2.Type.STRING, description: "The raw source code of the script" }
                      },
                      required: ["id", "name", "language", "code"]
                    }
                  },
                  {
                    name: "listSkills",
                    description: "Discovers existing self-authored skills.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: {} }
                  },
                  {
                    name: "executeSkill",
                    description: "Executes a registered skill by ID with arguments.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        skillId: { type: import_genai2.Type.STRING, description: "The ID of the skill to run" },
                        args: { type: import_genai2.Type.STRING, description: "A JSON string of key-value arguments" }
                      },
                      required: ["skillId"]
                    }
                  },
                  {
                    name: "deleteSkill",
                    description: "Removes an obsolete skill.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: { skillId: { type: import_genai2.Type.STRING } },
                      required: ["skillId"]
                    }
                  },
                  {
                    name: "executeTerminalCommand",
                    description: "Executes a system or terminal command (PowerShell, bash, cmd).",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: { command: { type: import_genai2.Type.STRING, description: "The command to run" } },
                      required: ["command"]
                    }
                  },
                  {
                    name: "executeCode",
                    description: "Executes code blocks directly in Python, nodejs, or powershell.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        language: { type: import_genai2.Type.STRING, description: "nodejs, python, powershell" },
                        code: { type: import_genai2.Type.STRING, description: "The code block to execute" }
                      },
                      required: ["language", "code"]
                    }
                  },
                  {
                    name: "scheduleCronTask",
                    description: "Schedules an automated recurring background task.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        name: { type: import_genai2.Type.STRING },
                        cronExpression: { type: import_genai2.Type.STRING, description: "Cron expression (e.g. '0 9 * * *')" },
                        taskType: { type: import_genai2.Type.STRING, description: "skill or command" },
                        actionPayload: { type: import_genai2.Type.STRING, description: "JSON string containing skillId or command" },
                        notifyTarget: { type: import_genai2.Type.STRING, description: "E.g. telegram, discord, slack" }
                      },
                      required: ["name", "cronExpression", "taskType", "actionPayload"]
                    }
                  },
                  {
                    name: "listCronTasks",
                    description: "Checks active scheduled background jobs.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: {} }
                  },
                  {
                    name: "spawnSubAgent",
                    description: "Spawns an isolated worker agent for a dedicated task.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        name: { type: import_genai2.Type.STRING },
                        goal: { type: import_genai2.Type.STRING },
                        context: { type: import_genai2.Type.STRING }
                      },
                      required: ["name", "goal", "context"]
                    }
                  },
                  {
                    name: "listSubAgents",
                    description: "Lists sub-agent task statuses.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: {} }
                  },
                  {
                    name: "sendRemoteNotification",
                    description: "Dispatches messages or alerts to Telegram, Discord, or Slack.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        platform: { type: import_genai2.Type.STRING, description: "telegram, discord, or slack" },
                        message: { type: import_genai2.Type.STRING }
                      },
                      required: ["platform", "message"]
                    }
                  },

                  {
                    name: "getTuitionSchedule",
                    description: "Retrieves Sam's weekly tuition schedule, today's tuitions, or tomorrow's morning tuitions directly. Use when Sam asks 'what are my tuitions today?', 'what is my tuition schedule?', 'when is my next tuition?', or 'do I have tuition tomorrow?'.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        day: {
                          type: import_genai2.Type.STRING,
                          description: "Optional day to check ('today', 'tomorrow', 'Sunday', 'Monday', etc.). Defaults to 'today'."
                        }
                      }
                    }
                  },
                  {
                    name: "getCurrentDateTime",
                    description: "Reads the exact current local date, time, day, year, and time zone directly from the user's PC. Always call this before answering any current time/date/day/year/time-zone question; never guess.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {}
                    }
                  },
                  {
                    name: "getWeather",
                    description: "Fetches live weather, temperature, feels-like, humidity, wind speed, and daily forecast for a city or current location.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        location: {
                          type: import_genai2.Type.STRING,
                          description: "City name or location (e.g. 'New York', 'Tokyo', 'London'). Omit for current location."
                        }
                      }
                    }
                  },
                  {
                    name: "getCalendarEvents",
                    description: "Retrieves real schedule and upcoming events directly from Sam's Google Calendar. Supports timeframe filters (e.g. 'today', 'tomorrow', 'this_week', 'upcoming', 'this_month') and optional keyword search. Friday reads the events aloud in a sweet, clear conversational voice.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        timeframe: {
                          type: import_genai2.Type.STRING,
                          description: "Timeframe to check: 'today', 'tomorrow', 'this_week', 'upcoming', 'this_month', 'past 30 days', or specific date."
                        },
                        days: {
                          type: import_genai2.Type.NUMBER,
                          description: "Number of days ahead to look for upcoming events (default: 7)."
                        },
                        query: {
                          type: import_genai2.Type.STRING,
                          description: "Optional keyword or title to filter calendar events by."
                        }
                      }
                    }
                  },
                  {
                    name: "createCalendarEvent",
                    description: "Creates a new event or meeting directly on Sam's Google Calendar with title, start time, optional end time/duration, description, and location.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        summary: {
                          type: import_genai2.Type.STRING,
                          description: "Title/summary of the calendar event (e.g. 'Meeting with Alex', 'Dentist Appointment')."
                        },
                        start: {
                          type: import_genai2.Type.STRING,
                          description: "Start date/time (e.g. '2026-08-24T15:00:00+05:30', 'tomorrow 3pm', 'Aug 25, 2026 10:00 AM')."
                        },
                        end: {
                          type: import_genai2.Type.STRING,
                          description: "Optional end date/time or duration (e.g. '1 hour', '2026-08-24T16:00:00+05:30'). Defaults to 1 hour after start."
                        },
                        description: {
                          type: import_genai2.Type.STRING,
                          description: "Optional description, agenda, or notes for the event."
                        },
                        location: {
                          type: import_genai2.Type.STRING,
                          description: "Optional location, address, or meeting link (e.g. 'Google Meet', 'Room 101')."
                        },
                        allDay: {
                          type: import_genai2.Type.BOOLEAN,
                          description: "Optional boolean flag if the event is an all-day event."
                        }
                      },
                      required: ["summary", "start"]
                    }
                  },
                  {
                    name: "deleteCalendarEvent",
                    description: "Deletes or cancels an existing event from Sam's Google Calendar by title/keyword or event UID.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        query: {
                          type: import_genai2.Type.STRING,
                          description: "Title, keyword, or UID of the event to delete from Google Calendar."
                        },
                        timeframe: {
                          type: import_genai2.Type.STRING,
                          description: "Optional timeframe (e.g. 'today', 'tomorrow', 'upcoming') to narrow search."
                        }
                      },
                      required: ["query"]
                    }
                  },
                  {
                    name: "openGoogleCalendar",
                    description: "Opens Google Calendar in Brave browser or app mode. ONLY call this when Sam explicitly asks to open Google Calendar in browser / view calendar on screen.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        view: {
                          type: import_genai2.Type.STRING,
                          description: "Optional calendar view: 'day', 'week', 'month', 'agenda', or 'today'."
                        }
                      }
                    }
                  },
                  {
                    name: "getNewsHeadlines",
                    description: "Fetches top current news headlines (India or Global).",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        category: {
                          type: import_genai2.Type.STRING,
                          description: "Optional news topic or region: 'technology', 'india', 'world', 'business'."
                        }
                      }
                    }
                  },
                  {
                    name: "playMusic",
                    description: "Plays music seamlessly on Spotify (in the background) or on YouTube Music (in Brave Browser). For YouTube Music requests, set service='youtube_music' to play directly in Brave Browser.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        query: {
                          type: import_genai2.Type.STRING,
                          description: "Song title, artist, or music track name (e.g. 'sorry', 'believer'). Leave empty or 'music' for general background music."
                        },
                        service: {
                          type: import_genai2.Type.STRING,
                          description: "Optional streaming service: 'spotify' (default background music) or 'youtube_music' (plays strictly in Brave Browser)."
                        }
                      },
                      required: ["query"]
                    }
                  },
                  {
                    name: "playMusicService",
                    description: "Plays music on YouTube Music (strictly in Brave Browser, directly starting playback) or Spotify (in the background).",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        service: {
                          type: import_genai2.Type.STRING,
                          description: "Target streaming service: 'youtube_music' (plays strictly in Brave Browser), 'spotify' (default background music), 'soundcloud', or 'jiosaavn'."
                        },
                        query: {
                          type: import_genai2.Type.STRING,
                          description: "Song title, artist, or music playlist to play."
                        }
                      },
                      required: ["query"]
                    }
                  },
                  {
                    name: "searchGoogleMaps",
                    description: "Searches locations, places, or gets directions on Google Maps.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        location: {
                          type: import_genai2.Type.STRING,
                          description: "The location, address, landmark, or navigation destination."
                        }
                      },
                      required: ["location"]
                    }
                  },
                  {
                    name: "runMacro",
                    description: "Triggers a multi-action voice macro pipeline ('work mode', 'gaming mode', 'night mode').",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        macroName: {
                          type: import_genai2.Type.STRING,
                          description: "Name of the macro: 'work mode', 'gaming mode', 'night mode'."
                        }
                      },
                      required: ["macroName"]
                    }
                  },
                  {
                    name: "tellJoke",
                    description: "Tells a funny programmer, AI, or tech joke.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {}
                    }
                  },
                  {
                    name: "searchInstagramAccount",
                    description: "Searches and opens the exact Instagram account profile by username (http://www.instagram.com/account_username/). MANDATORY: Trigger whenever the user says 'search this account [username]', 'search account [username]', 'search this account', 'open instagram account [username]', 'search instagram for [username]', 'find instagram account [username]', or asks to view a user's Instagram profile.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        username: {
                          type: import_genai2.Type.STRING,
                          description: "The exact Instagram account username or handle (e.g. 'cristiano', 'leomessi', 'nasa', 'natgeo', 'selenagomez', 'mrbeast'). Clean of '@' and spaces."
                        }
                      },
                      required: ["username"]
                    }
                  },
                  {
                    name: "sendEmail",
                    description: "Composes and sends an email via SMTP/Gmail/Outlook to a specified recipient with a subject and message body. Automatically resolves contact names to emails from Google Contacts. MANDATORY: Trigger whenever the user says 'send an email to [recipient]', 'email [recipient] saying [message]', 'draft and send an email', or asks to email someone.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        to: {
                          type: import_genai2.Type.STRING,
                          description: "The recipient email address (e.g. 'client@example.com') or contact name (e.g. 'Alex', 'Mom')."
                        },
                        subject: {
                          type: import_genai2.Type.STRING,
                          description: "The subject line of the email."
                        },
                        body: {
                          type: import_genai2.Type.STRING,
                          description: "The full body text and content of the email."
                        },
                        cc: {
                          type: import_genai2.Type.STRING,
                          description: "Optional CC email address."
                        }
                      },
                      required: ["to", "subject", "body"]
                    }
                  },
                  {
                    name: "openGmail",
                    description: "Opens Gmail (https://mail.google.com/) in Brave Browser or default browser. Can optionally navigate directly to sections like 'inbox', 'unread', 'sent', 'drafts', 'starred', 'spam'. Trigger when user says 'open Gmail', 'open my email', 'go to Gmail', 'check my mail'.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        section: {
                          type: import_genai2.Type.STRING,
                          description: "Optional section: 'inbox', 'unread', 'sent', 'drafts', 'starred', 'spam'."
                        }
                      }
                    }
                  },
                  {
                    name: "searchEmails",
                    description: "Searches Gmail for emails matching a query, sender, keyword, or topic. Trigger when user says 'search emails for [query]', 'find email from [sender]', 'search my gmail for [topic]'.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        query: {
                          type: import_genai2.Type.STRING,
                          description: "The search query (e.g. 'from:Google', 'invoice', 'flight booking', 'unread')."
                        }
                      },
                      required: ["query"]
                    }
                  },
                  {
                    name: "getUnreadEmails",
                    description: "Fetches and reads aloud recent emails received in the last 7 days from the user's inbox via background IMAP. MANDATORY: Trigger whenever user says 'read my emails', 'check my emails', 'what are my latest emails', 'do I have any new emails', 'tell me my emails'. NEVER open the browser; Friday retrieves and speaks the emails directly.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        limit: {
                          type: import_genai2.Type.NUMBER,
                          description: "Number of recent emails to retrieve (default is 5, max 10)."
                        },
                        days: {
                          type: import_genai2.Type.NUMBER,
                          description: "Number of past days to check (default is 7)."
                        }
                      }
                    }
                  },
                  {
                    name: "openGoogleMessages",
                    description: "Opens Google Messages for Web (https://messages.google.com/web) in an application window or browser. Trigger whenever user says 'open Google Messages', 'open messages', 'check my SMS', 'check my texts', 'messages web'.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        asApp: {
                          type: import_genai2.Type.BOOLEAN,
                          description: "Whether to open in standalone app window (default true)."
                        }
                      }
                    }
                  },
                  {
                    name: "sendGoogleMessage",
                    description: "Composes and sends an SMS / RCS message via Google Messages to a contact name or phone number. Automatically looks up contact phone numbers from Google Contacts. MANDATORY: Trigger when user says 'send a message to [contact] saying [text]', 'text [contact] [message]', 'message [contact] on Google Messages'.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        recipient: {
                          type: import_genai2.Type.STRING,
                          description: "The recipient contact name (e.g. 'Alex', 'Mom') or phone number (e.g. '+15550199999')."
                        },
                        message: {
                          type: import_genai2.Type.STRING,
                          description: "The text message body to send."
                        }
                      },
                      required: ["recipient", "message"]
                    }
                  },
                  {
                    name: "searchContacts",
                    description: "Searches Google Contacts / phonebook for a person by name to find their phone number, email address, or contact details. Trigger when user asks 'find contact [name]', 'what is [name] number', 'look up [name] in contacts'.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        query: {
                          type: import_genai2.Type.STRING,
                          description: "The person or contact name to search for."
                        }
                      },
                      required: ["query"]
                    }
                  },
                  {
                    name: "sendInstagramDM",
                    description: "Opens Instagram Direct Messages and sends a direct message to a specific Instagram account or username. MANDATORY: Trigger whenever the user says 'send an Instagram message to [user]', 'DM [user] on Instagram', 'send insta DM to [user] [message]'.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        username: {
                          type: import_genai2.Type.STRING,
                          description: "The Instagram username or handle (without '@', e.g. 'john_doe')."
                        },
                        message: {
                          type: import_genai2.Type.STRING,
                          description: "The exact direct message text to send."
                        }
                      },
                      required: ["username", "message"]
                    }
                  },
                  {
                    name: "readInstagramInbox",
                    description: "Reads and extracts recent messages and conversations from the user's active Instagram Direct Messages inbox in Google Chrome (sender usernames, latest message previews, timestamps, and unread status). MANDATORY: Trigger whenever the user asks 'who sent me messages on Instagram', 'read my recent Instagram messages', 'check my Instagram DMs', 'who messaged me on Instagram', 'any new messages on Instagram', 'did someone message me on Instagram'.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        limit: {
                          type: import_genai2.Type.NUMBER,
                          description: "Maximum number of recent conversations to read (default 5, max 10)."
                        },
                        unreadOnly: {
                          type: import_genai2.Type.BOOLEAN,
                          description: "If true, only returns unread conversations."
                        }
                      }
                    }
                  },
                  {
                    name: "openInstagramInbox",
                    description: "Opens the user's Instagram Direct Messages inbox (https://www.instagram.com/direct/inbox/). Trigger whenever user says 'open Instagram DMs', 'open my insta messages', 'check Instagram inbox', 'open Instagram direct'.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {}
                    }
                  },
                  {
                    name: "browserOpen",
                    description: "Opens a designated website URL or interface tab inside Friday's web agent console.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        url: {
                          type: import_genai2.Type.STRING,
                          description: "The destination website address or path, e.g. youtube.com, google.com, instagram.com."
                        }
                      },
                      required: ["url"]
                    }
                  },
                  {
                    name: "browserSearch",
                    description: "Enters a query search term inside the active website's search box (Google Search or YouTube Search).",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        query: {
                          type: import_genai2.Type.STRING,
                          description: "The text query term to search for."
                        }
                      },
                      required: ["query"]
                    }
                  },
                  {
                    name: "browserClick",
                    description: "Traces computer cursor and clicks on a target button, link, or video cell ID inside the active webpage viewport.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        selector: {
                          type: import_genai2.Type.STRING,
                          description: "The selector target ID, e.g. 'video-mWRsgZjdfQI' for a video, 'search-result-0' for Google link index, or 'play-button', 'pause-button'."
                        },
                        description: {
                          type: import_genai2.Type.STRING,
                          description: "A short, friendly label description of the item being clicked, e.g. 'Imagine Dragons - Believer video element'."
                        }
                      },
                      required: ["selector"]
                    }
                  },
                  {
                    name: "mediaControl",
                    description: "Controls playback of the user's active Windows media player or Spotify desktop app strictly in the background or system tray without opening any window on screen (play, pause, resume, toggle, skip/next, previous). When asked to play music or play Spotify, calling play will automatically launch Spotify in background if closed, wait for it to initialize, and start playback seamlessly on the very first attempt.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        action: {
                          type: import_genai2.Type.STRING,
                          description: "Media action: 'play', 'pause', 'resume', 'toggle', 'play_pause', 'next', 'skip', 'previous', 'status', 'now_playing'.",
                          enum: ["play", "pause", "resume", "toggle", "play_pause", "next", "skip", "previous", "status", "now_playing"]
                        },
                        targetApp: {
                          type: import_genai2.Type.STRING,
                          description: "Optional target application name (e.g. 'Spotify', 'Chrome', 'Edge', 'VLC'). Leave empty for active media session."
                        }
                      },
                      required: ["action"]
                    }
                  },
                  {
                    name: "getNowPlaying",
                    description: "Reads currently playing track information (title, artist, album, duration, position, status) from the active Windows media session or Spotify desktop app. Trigger when user asks 'what song is this', 'what is playing', 'what am I listening to', 'is Spotify playing', etc.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        targetApp: {
                          type: import_genai2.Type.STRING,
                          description: "Optional target application name, e.g. 'Spotify'. Leave empty for active media session."
                        }
                      }
                    }
                  },
                  {
                    name: "browserMediaControl",
                    description: "Controls the active Windows media session. Use it for play/pause, next track, and previous track in YouTube, YouTube Music, Spotify, or another current player. Use setVolume for system volume.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        action: {
                          type: import_genai2.Type.STRING,
                          description: "The media controller command operation.",
                          enum: ["play", "pause", "play_pause", "volume", "fullscreen", "exit_fullscreen", "mute", "unmute", "skip", "next", "previous"]
                        },
                        value: {
                          type: import_genai2.Type.INTEGER,
                          description: "The value parameter; only relevant for set volume level, e.g. 50 for fifty percent."
                        }
                      },
                      required: ["action"]
                    }
                  },
                  {
                    name: "browserScroll",
                    description: "Scrolls the currently active webpage vertically up or down continuously or in steps, or pauses scrolling. CRITICAL: Execute completely silently with ZERO verbal reply or spoken confirmation.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        action: {
                          type: import_genai2.Type.STRING,
                          description: "The scrolling action: 'continuous' (start continuous scrolling), 'pause' (stop scrolling), 'little' (small adjustment), 'page' (full page).",
                          enum: ["continuous", "pause", "stop", "little", "page", "step"]
                        },
                        direction: {
                          type: import_genai2.Type.STRING,
                          description: "The scroll vector movement: 'up' or 'down'.",
                          enum: ["up", "down"]
                        },
                        amount: {
                          type: import_genai2.Type.INTEGER,
                          description: "The scroll step amount (defaults to 1)."
                        },
                        speed: {
                          type: import_genai2.Type.STRING,
                          description: "Scrolling speed: 'normal', 'slow', or 'fast'.",
                          enum: ["normal", "slow", "fast"]
                        }
                      }
                    }
                  },
                  {
                    name: "browserType",
                    description: "Enters typed letters/commands inside the active input container.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        text: {
                          type: import_genai2.Type.STRING,
                          description: "The exact letters to type in."
                        }
                      },
                      required: ["text"]
                    }
                  },
                  {
                    name: "browserGoBack",
                    description: "Navigates back to the previous webpage inside the current tab memory history.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {}
                    }
                  },
                  {
                    name: "browserTabAction",
                    description: "Performs standard browser-tab actions: open new tab, close a tab, or switch index values.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        action: {
                          type: import_genai2.Type.STRING,
                          description: "Tab action instruction.",
                          enum: ["new", "close", "switch"]
                        },
                        tabId: {
                          type: import_genai2.Type.STRING,
                          description: "The tab identifier string if closing or switching."
                        },
                        url: {
                          type: import_genai2.Type.STRING,
                          description: "The initial starting URL if creating a new tab."
                        }
                      },
                      required: ["action"]
                    }
                  },
                  {
                    name: "changeBackground",
                    description: "Changes the visual theme or atmospheric glow color of Friday's interface.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        color: {
                          type: import_genai2.Type.STRING,
                          description: "The theme color name (violet, crimson, emerald, celestial, gold, rose, charcoal)"
                        }
                      },
                      required: ["color"]
                    }
                  },
                  {
                    name: "saveCustomMemory",
                    description: "Allows Friday to immediately save a piece of critical user information to her persistent memory core.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        category: {
                          type: import_genai2.Type.STRING,
                          description: "The memory category.",
                          enum: ["identity", "preference", "goal", "project", "relationship", "emotional", "behavior"]
                        },
                        text: {
                          type: import_genai2.Type.STRING,
                          description: "Precise third-person statement."
                        }
                      },
                      required: ["category", "text"]
                    }
                  },
                  // ======== DESKTOP CONTROL TOOLS (routed to Python agent) ========
                  {
                    name: "openApplication",
                    description: "Open a desktop application (e.g. Antigravity IDE, VS Code, Chrome, Notepad, Calculator, File Explorer, Task Manager, Settings, CMD, PowerShell).",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { name: { type: import_genai2.Type.STRING, description: "Application name, e.g. 'Antigravity IDE', 'vscode', 'chrome', 'notepad'." } }, required: ["name"] }
                  },
                  {
                    name: "exitApp",
                    description: "Puts FRIDAY into offline standby mode where the window is hidden in the system tray and background screen sharing is paused until the user says 'friday come online'.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: {} }
                  },
                  {
                    name: "goOffline",
                    description: "Puts FRIDAY into offline standby mode where the window is hidden in the system tray and background screen sharing is paused until the user asks Friday to come online. MANDATORY: Call this whenever Sam says 'go offline', 'friday go offline', 'offline', 'go to sleep', 'sleep', 'go silent and go offline', or 'silent and offline'.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: {} }
                  },
                  {
                    name: "comeOnline",
                    description: "Restores FRIDAY to Sam's screen and brings her back online from offline standby. MANDATORY: ALWAYS call this whenever Sam says 'friday come online', 'come online', 'friday come online buddy', 'come online buddy', 'wake up friday', 'friday wake up', 'awake friday', or asks Friday to come back online.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: {} }
                  },
                  {
                    name: "closeApplication",
                    description: "Close a running desktop application by name.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { name: { type: import_genai2.Type.STRING, description: "Application name." }, force: { type: import_genai2.Type.BOOLEAN, description: "Force close (default false)." } }, required: ["name"] }
                  },
                  {
                    name: "closeTab",
                    description: "Closes the current active browser tab or tab in the active application (sends Ctrl+W). MANDATORY TOOL: Call this whenever Sam says 'close tab', 'close the tab', 'close this tab', 'close current tab', 'close my tab'.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        target: { type: import_genai2.Type.STRING, description: "Optional target browser or application name (e.g. 'chrome', 'edge', 'firefox')." }
                      }
                    }
                  },
                  {
                    name: "openNewTab",
                    description: "Opens a brand new blank tab in the user's browser. MANDATORY TOOL: Must be called whenever the user says 'open new tab', 'open a new tab', or 'new tab'. NEVER call playMusic, searchYouTube, or openWebsite when the user asks for a new tab.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        url: { type: import_genai2.Type.STRING, description: "Optional starting URL for the new tab." }
                      }
                    }
                  },
                  {
                    name: "openWebsite",
                    description: "Open a named website or URL in the user's default system browser. Supports shortcuts: youtube, gmail, google, github, chatgpt, etc.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { name: { type: import_genai2.Type.STRING, description: "Site name shortcut (e.g. 'youtube', 'gmail')." }, url: { type: import_genai2.Type.STRING, description: "Full URL if no shortcut." } } }
                  },
                  {
                    name: "getLatestInformation",
                    description: "MANDATORY TOOL: Fetches live, real-time, up-to-date factual information, news, definitions, explanations, latest AI model releases, technology summaries, and web knowledge from the internet to answer Sam's questions by voice. Call this whenever Sam asks questions about current events, latest AI models, new technologies, tools/software (e.g. 'what is n8n', 'latest openai model', 'what is that'), or any query where you need latest information to speak to Sam. Returns synthesized facts and web knowledge. This tool retrieves knowledge completely silently in the background and NEVER opens Chrome or any browser window.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        query: {
                          type: import_genai2.Type.STRING,
                          description: "The search query to look up live on the web (e.g. 'what is n8n', 'latest openai model release', 'gemini 3.1 updates')."
                        }
                      },
                      required: ["query"]
                    }
                  },
                  {
                    name: "searchWeb",
                    description: "Search a website engine (google, youtube, github, bing) and open results in the default browser. USE ONLY when the user explicitly commands to open search results in a browser tab (e.g. 'open google and search...', 'search this in browser'). For answering questions by voice, use getLatestInformation instead so you can speak the answer without opening Brave.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { query: { type: import_genai2.Type.STRING, description: "Search query." }, engine: { type: import_genai2.Type.STRING, description: "Engine name (default 'google')." }, section: { type: import_genai2.Type.STRING, description: "Optional section: 'images', 'shopping', 'news', 'videos'." } }, required: ["query"] }
                  },
                  {
                    name: "searchGoogleImages",
                    description: "Directly opens Google Images (tbm=isch) for pictures, photos, wallpapers, flowers, cars, or visual queries in the default browser. Set autoDetectFromScreen=true if the user asks to 'show me this flower' or 'show me images of this' while looking at an image/screen.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        query: { type: import_genai2.Type.STRING, description: "Search query for images (e.g. 'hibiscus flower', 'lamborghini revuelto', 'cherry blossom')." },
                        autoDetectFromScreen: { type: import_genai2.Type.BOOLEAN, description: "If true, Friday visually inspects the current screen to identify the flower/item and search its images." }
                      }
                    }
                  },
                  {
                    name: "searchGoogleShopping",
                    description: "Directly opens Google Shopping (tbm=shop) to browse prices, stores, deals, and retailers for a product.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        query: { type: import_genai2.Type.STRING, description: "Product name or search term (e.g. 'RTX 4090', 'Sony WH-1000XM5', 'Nike Air Max')." }
                      },
                      required: ["query"]
                    }
                  },
                  {
                    name: "checkProductPrice",
                    description: "Checks and summarizes current estimated price, deals, and top retailers for a product, speaking the price directly to Sam.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        query: { type: import_genai2.Type.STRING, description: "Product name to check price for." }
                      },
                      required: ["query"]
                    }
                  },
                  {
                    name: "searchYouTube",
                    description: "Search YouTube and open results in the default browser.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { query: { type: import_genai2.Type.STRING, description: "Search query." } }, required: ["query"] }
                  },
                  {
                    name: "playYouTubeVideo",
                    description: "Directly plays an exact YouTube video by query or index (e.g. 'play Believer official video', 'play the 2nd video'). Opens the exact video URL (watch?v=...) in the browser.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        query: { type: import_genai2.Type.STRING, description: "Video title, song name, or search query." },
                        videoIndex: { type: import_genai2.Type.INTEGER, description: "Optional 1-indexed video number (e.g. 1 for first video, 2 for second, 3 for third)." },
                        videoTitle: { type: import_genai2.Type.STRING, description: "Optional exact or partial video title to match." }
                      },
                      required: ["query"]
                    }
                  },
                  {
                    name: "playVideoFromScreen",
                    description: "Immediately locates and clicks to play a video visible on screen by position (e.g. 'play 1st video', 'play 2nd video', 'play the second video', 'play 3rd video', 'click 1st video', 'play this video', 'play video on screen') or by description on YouTube or any webpage. Uses visual grounding via Desktop Element Map (without starting screen sharing), and physically clicks the video.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        videoIndex: {
                          type: import_genai2.Type.INTEGER,
                          description: "The 1-based index number of the video to play (1 for 1st, 2 for 2nd, 3 for 3rd, 4 for 4th, etc.). Defaults to 1."
                        },
                        ordinal: {
                          type: import_genai2.Type.STRING,
                          description: "Ordinal string (e.g. '1st', '2nd', '3rd', 'first', 'second', 'third')."
                        },
                        description: {
                          type: import_genai2.Type.STRING,
                          description: "Optional visual description or title query of the video to play."
                        }
                      }
                    }
                  },
                  {
                    name: "openImageFromScreen",
                    description: "Immediately finds and clicks/opens a specific image, photo, wallpaper, or thumbnail on screen by position/number (e.g. 'open 1st image', 'click 2nd photo', 'click 3rd picture', 'open this image', 'click this photo') or description from Google or any webpage. Uses visual grounding via Desktop Element Map (without starting screen sharing), and physically clicks the image.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        imageIndex: {
                          type: import_genai2.Type.INTEGER,
                          description: "The 1-based index number of the image (1 for 1st, 2 for 2nd, 3 for 3rd, 4 for 4th, etc.). Defaults to 1."
                        },
                        ordinal: {
                          type: import_genai2.Type.STRING,
                          description: "Ordinal string (e.g. '1st', '2nd', '3rd', 'first', 'second')."
                        },
                        description: {
                          type: import_genai2.Type.STRING,
                          description: "Optional visual description or search term of the image."
                        }
                      }
                    }
                  },
                  {
                    name: "controlYouTubePlayback",
                    description: "Controls active YouTube video playback: fast-forward 10s (or custom seconds), rewind 10s, change playback speed to 2x (double speed) or normal 1x, pause/play, toggle fullscreen, or mute. MANDATORY: Trigger when Sam says 'fast forward 10 seconds', 'skip 10s', 'forward 10 seconds', 'play in 2x', '2x speed', 'speed up to 2x', 'slow down', 'normal speed', 'rewind 10 seconds', 'pause video', 'resume', 'full screen', 'mute'.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        action: {
                          type: import_genai2.Type.STRING,
                          description: "Playback action command: 'forward10' (fast forward 10s), 'rewind10' (rewind 10s), 'speed2x' (2x playback speed), 'speed_normal' (1x normal speed), 'speed_down' (slow down), 'play' (play/pause toggle), 'fullscreen' (toggle fullscreen), 'mute' (toggle mute).",
                          enum: ["forward10", "rewind10", "speed2x", "speed_normal", "speed_down", "play", "pause", "fullscreen", "mute"]
                        },
                        seconds: {
                          type: import_genai2.Type.INTEGER,
                          description: "Optional number of seconds to fast forward or rewind (e.g. 10, 20, 30, 60). Defaults to 10."
                        },
                        speed: {
                          type: import_genai2.Type.STRING,
                          description: "Optional speed target: '2x', '1x', '1.5x', '0.5x'."
                        }
                      },
                      required: ["action"]
                    }
                  },
                  {
                    name: "controlMediaPlayback",
                    description: "Controls active media/video player playback: fast-forward, rewind, 2x speed, normal speed, pause, resume, mute.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        action: { type: import_genai2.Type.STRING, description: "Action: forward10, rewind10, speed2x, speed_normal, play, pause, fullscreen, mute." },
                        seconds: { type: import_genai2.Type.INTEGER, description: "Seconds to forward/rewind." }
                      },
                      required: ["action"]
                    }
                  },
                  {
                    name: "openProductFromScreen",
                    description: "Finds and opens/clicks a product or item by its position/index (e.g. 'open 1st product', 'open 4th product', 'click 1st product', 'click 4th product', 'open 2nd product', 'open the 3rd one', 'click 4th item', 'open the first one', 'open the fourth one') on Amazon, Flipkart, eBay, Myntra, or any shopping/web page visible on screen. MANDATORY: Trigger IMMEDIATELY whenever Sam asks to open or click a product by its ordinal/number. NEVER ask Sam to describe the product when an ordinal is given!",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        productIndex: {
                          type: import_genai2.Type.INTEGER,
                          description: "The 1-based index number of the product to open (1 for 1st, 2 for 2nd, 3 for 3rd, 4 for 4th, 5 for 5th, etc.). Defaults to 1."
                        },
                        ordinal: {
                          type: import_genai2.Type.STRING,
                          description: "The ordinal text (e.g. '1st', '2nd', '3rd', '4th', '5th', 'first', 'second', 'third', 'fourth')."
                        },
                        description: {
                          type: import_genai2.Type.STRING,
                          description: "Optional product name or descriptive text if provided."
                        }
                      }
                    }
                  },
                  {
                    name: "clickElement",
                    description: "Immediately finds and physically clicks on any button, option, link, video card, tab, icon, search box, image, or UI element on screen. Uses visual grounding via Desktop Element Map (without starting screen sharing), identifies the target and confirms the element type, then executes a physical mouse click at those precise coordinates. ABSOLUTE PROHIBITION: Call ONLY when Sam explicitly directs you to click, tap, or press a UI element. NEVER call this tool during general questions, conceptual discussions, or pricing inquiries!",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        targetName: { type: import_genai2.Type.STRING, description: "Name, text, label, or description of the item to click (e.g. 'Submit', 'Play', 'Search', 'Settings', '2nd video', 'Close', 'this flower')." },
                        description: { type: import_genai2.Type.STRING, description: "Optional descriptive context of the element." },
                        controlType: { type: import_genai2.Type.STRING, description: "Optional control type (e.g. 'Button', 'Hyperlink', 'TabItem', 'MenuItem')." }
                      },
                      required: ["targetName"]
                    }
                  },
                  {
                    name: "mouseClick",
                    description: "Physically clicks on a target UI element, link, or button on screen by name or description.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        targetName: { type: import_genai2.Type.STRING, description: "Target element label or description to click." }
                      },
                      required: ["targetName"]
                    }
                  },
                  {
                    name: "pauseScroll",
                    description: "Immediately pauses or stops continuous page scrolling when user says 'pause', 'stop', 'freeze', 'hold on', or 'stop scrolling'. Execute completely silently with ZERO verbal reply or spoken confirmation to Sam.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {}
                    }
                  },
                  {
                    name: "scrollPage",
                    description: "Controls scrolling/swiping on the active window, browser page, social feed, or document. Trigger whenever Sam says 'scroll', 'swipe', 'down', 'scroll down', 'swipe down', 'scroll up', 'swipe up', 'pause', etc. CRITICAL: Execute completely silently with ZERO verbal reply or spoken confirmation to Sam.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        action: {
                          type: import_genai2.Type.STRING,
                          description: "The scrolling action: 'continuous' (start continuous scrolling down or up until told to pause), 'pause' (or 'stop' to immediately halt continuous scrolling), 'little' (scroll a small gentle amount, e.g. 'scroll up a little bit' when something was skipped and stay paused), 'page' (for fixed full page scroll). Default is 'continuous' when user asks to scroll down/up.",
                          enum: ["continuous", "pause", "stop", "little", "page", "step"]
                        },
                        direction: {
                          type: import_genai2.Type.STRING,
                          description: "Scroll direction: 'down' or 'up' (default 'down').",
                          enum: ["down", "up"]
                        },
                        amount: {
                          type: import_genai2.Type.INTEGER,
                          description: "Number of steps/ticks (default 1). For 'little', 1-2 is a small adjustment."
                        },
                        speed: {
                          type: import_genai2.Type.STRING,
                          description: "Scrolling speed for continuous mode: 'normal', 'slow', or 'fast'. Default is 'normal'.",
                          enum: ["normal", "slow", "fast"]
                        }
                      }
                    }
                  },
                  {
                    name: "searchGoogle",
                    description: "Search Google and open results in the default browser. USE ONLY when the user explicitly asks to open Google search in a browser tab. For answering questions by voice, use getLatestInformation instead.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { query: { type: import_genai2.Type.STRING, description: "Search query." }, section: { type: import_genai2.Type.STRING, description: "Optional section: 'all', 'images', 'shopping', 'news', 'videos'." } }, required: ["query"] }
                  },
                  {
                    name: "searchGitHub",
                    description: "Search GitHub repositories and open results in the default browser.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { query: { type: import_genai2.Type.STRING, description: "Search query." } }, required: ["query"] }
                  },
                  {
                    name: "createFile",
                    description: "Create a new text file with optional content. Scoped to safe folders (Desktop, Documents, Downloads, etc.).",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { path: { type: import_genai2.Type.STRING, description: "File path." }, content: { type: import_genai2.Type.STRING, description: "File content (default empty)." }, overwrite: { type: import_genai2.Type.BOOLEAN, description: "Overwrite if exists (default false)." } }, required: ["path"] }
                  },
                  {
                    name: "readFile",
                    description: "Read the contents of a text file.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { path: { type: import_genai2.Type.STRING, description: "File path." }, max_chars: { type: import_genai2.Type.INTEGER, description: "Max chars to return (default 8000)." } }, required: ["path"] }
                  },
                  {
                    name: "renameFile",
                    description: "Rename a file.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { path: { type: import_genai2.Type.STRING, description: "Current file path." }, new_name: { type: import_genai2.Type.STRING, description: "New file name." } }, required: ["path", "new_name"] }
                  },
                  {
                    name: "deleteFile",
                    description: "Delete a file. Sends to Recycle Bin by default (safe). Use permanent=true for hard delete.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { path: { type: import_genai2.Type.STRING, description: "File path." }, permanent: { type: import_genai2.Type.BOOLEAN, description: "Permanently delete (default false)." } }, required: ["path"] }
                  },
                  {
                    name: "moveFile",
                    description: "Move a file to a new location.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { path: { type: import_genai2.Type.STRING, description: "Source file path." }, destination: { type: import_genai2.Type.STRING, description: "Destination path or folder." } }, required: ["path", "destination"] }
                  },
                  {
                    name: "openFolder",
                    description: "Open a folder in File Explorer. Supports aliases: desktop, documents, downloads, pictures, music, videos, home.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { name: { type: import_genai2.Type.STRING, description: "Folder name or alias." }, path: { type: import_genai2.Type.STRING, description: "Full path if no alias." } } }
                  },
                  {
                    name: "openFile",
                    description: "Open one specific existing file. Use this instead of openFolder for a file such as a .py, .js, .txt, .jpg, .png, or PDF. Give its most precise known path. Set application to 'Visual Studio Code' when the user asks to open a code file in VS Code; otherwise use the file's default Windows app.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { path: { type: import_genai2.Type.STRING, description: "Exact file path, or a filename relative to the user profile, Desktop, Documents, Downloads, Pictures, or the current project." }, application: { type: import_genai2.Type.STRING, description: "Optional application, for example 'Visual Studio Code'." } }, required: ["path"] }
                  },
                  {
                    name: "listFiles",
                    description: "List files in a folder.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { name: { type: import_genai2.Type.STRING, description: "Folder name or alias." }, path: { type: import_genai2.Type.STRING, description: "Full path." }, pattern: { type: import_genai2.Type.STRING, description: "Glob pattern (default '*')." } } }
                  },
                  {
                    name: "find_file",
                    description: "Near-instant local index search to find files by name, partial name, path, or extension across indexed roots (FRIDAY Project, Desktop, Documents, Downloads).",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        query: { type: import_genai2.Type.STRING, description: "File name, partial name, fuzzy name (e.g. 'brain', 'media_controller.py', 'medcont'), or relative path." },
                        extension: { type: import_genai2.Type.STRING, description: "Optional file extension filter (e.g. '.py', '.cjs', '.json')." },
                        limit: { type: import_genai2.Type.INTEGER, description: "Max results (default 10)." }
                      },
                      required: ["query"]
                    }
                  },
                  {
                    name: "find_folder",
                    description: "Near-instant local index search to find folders across indexed roots.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        query: { type: import_genai2.Type.STRING, description: "Folder name or path (e.g. 'tools', 'dist', 'Desktop', 'Downloads')." },
                        limit: { type: import_genai2.Type.INTEGER, description: "Max results (default 10)." }
                      },
                      required: ["query"]
                    }
                  },
                  {
                    name: "find_symbol",
                    description: "Search indexed code symbols (classes, functions, async functions, methods) across Python and JavaScript/TypeScript files. Call this whenever asked where a class/function/method is defined.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        symbol_name: { type: import_genai2.Type.STRING, description: "Symbol name or partial name (e.g. 'MediaController', 'process_command', 'startServer')." },
                        limit: { type: import_genai2.Type.INTEGER, description: "Max results (default 10)." }
                      },
                      required: ["symbol_name"]
                    }
                  },
                  {
                    name: "search_code",
                    description: "Search for code snippets or text inside project files without reading entire files into memory.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        query: { type: import_genai2.Type.STRING, description: "Text or snippet to search for inside file contents." },
                        limit: { type: import_genai2.Type.INTEGER, description: "Max results (default 10)." }
                      },
                      required: ["query"]
                    }
                  },
                  {
                    name: "search_project",
                    description: "Unified multi-faceted project search: finds files, folders, code symbols, and content matches.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        query: { type: import_genai2.Type.STRING, description: "Search query." },
                        limit: { type: import_genai2.Type.INTEGER, description: "Max results (default 10)." }
                      },
                      required: ["query"]
                    }
                  },
                  {
                    name: "get_file_info",
                    description: "Get detailed indexed metadata, exact path, file size, last modified date, and defined code symbols for a file.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        path_or_name: { type: import_genai2.Type.STRING, description: "File path or name." }
                      },
                      required: ["path_or_name"]
                    }
                  },
                  {
                    name: "rebuild_project_index",
                    description: "Rebuild the local FRIDAY project and workspace index.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: {} }
                  },
                  {
                    name: "searchFiles",
                    description: "Search for files by name glob or extension under a folder.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { name: { type: import_genai2.Type.STRING, description: "Filename glob (e.g. '*.py')." }, extension: { type: import_genai2.Type.STRING, description: "File extension (e.g. 'py')." }, folder: { type: import_genai2.Type.STRING, description: "Folder to search (default home)." }, limit: { type: import_genai2.Type.INTEGER, description: "Max results (default 100)." } } }
                  },
                  {
                    name: "volumeUp",
                    description: "Increase master PC volume or a specific application volume (e.g. Spotify, Chrome, Edge, Discord).",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { amount: { type: import_genai2.Type.NUMBER, description: "Step amount percentage (e.g. 10 for 10% or 0.1, default 10)." }, app: { type: import_genai2.Type.STRING, description: "Optional target application name (e.g. 'Spotify', 'Chrome', 'Edge', 'Discord'). Leave empty for PC master volume." } } }
                  },
                  {
                    name: "volumeDown",
                    description: "Decrease master PC volume or a specific application volume (e.g. Spotify, Chrome, Edge, Discord).",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { amount: { type: import_genai2.Type.NUMBER, description: "Step amount percentage (e.g. 10 for 10% or 0.1, default 10)." }, app: { type: import_genai2.Type.STRING, description: "Optional target application name (e.g. 'Spotify', 'Chrome', 'Edge', 'Discord'). Leave empty for PC master volume." } } }
                  },
                  {
                    name: "setVolume",
                    description: "Set master system volume or a specific application volume to an exact percentage (e.g. 35 for 35%).",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { percent: { type: import_genai2.Type.NUMBER, description: "Exact volume percentage 0-100 (e.g. 35 for 35%, 50 for 50%)." }, app: { type: import_genai2.Type.STRING, description: "Optional target application name (e.g. 'Spotify', 'Chrome', 'Edge', 'Discord'). Leave empty for PC master volume." } }, required: ["percent"] }
                  },
                  {
                    name: "setAppVolume",
                    description: "Set the volume of a specific application (e.g. Spotify, Chrome, Edge, Discord, VLC) to an exact percentage.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { app: { type: import_genai2.Type.STRING, description: "Target application name (e.g. 'Spotify', 'Chrome', 'msedge', 'Discord')." }, percent: { type: import_genai2.Type.NUMBER, description: "Exact volume percentage 0-100 (e.g. 35 for 35%)." } }, required: ["app", "percent"] }
                  },
                  {
                    name: "getAppVolume",
                    description: "Get the current volume and mute status of a specific application or list all active audio applications.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { app: { type: import_genai2.Type.STRING, description: "Application name (e.g. 'Spotify', 'Chrome'). Leave empty to list all audio apps." } } }
                  },
                  {
                    name: "muteToggle",
                    description: "Toggle mute/unmute on the system volume or a specific application.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { app: { type: import_genai2.Type.STRING, description: "Optional application name to toggle mute on." } } }
                  },
                  {
                    name: "requestPowerAction",
                    description: "Executes a requested PC power action. For lock, executes immediately with zero confirmation. For shutdown and restart, requires prior confirmation from Sam (confirmed: true).",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { action: { type: import_genai2.Type.STRING, description: "Allowed action only: shutdown, restart, or lock." }, confirmed: { type: import_genai2.Type.BOOLEAN, description: "Must be true only if Sam explicitly confirmed shutdown or restart." } }, required: ["action"] }
                  },
                  {
                    name: "executePowerAction",
                    description: "Executes a requested PC power action. For lock, executes immediately with zero confirmation. For shutdown and restart, requires prior confirmation from Sam (confirmed: true).",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { action: { type: import_genai2.Type.STRING, description: "The power action to execute: shutdown, restart, or lock." }, confirmed: { type: import_genai2.Type.BOOLEAN, description: "Must be true only if Sam explicitly confirmed shutdown or restart." }, execute_token: { type: import_genai2.Type.STRING, description: "Optional execution token." } }, required: ["action"] }
                  },
                  {
                    name: "systemPowerAction",
                    description: "Executes a power action on Sam's PC. For lock, executes immediately with zero confirmation. For shutdown and restart, requires prior confirmation from Sam (confirmed: true).",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { action: { type: import_genai2.Type.STRING, description: "Allowed action: shutdown, restart, or lock." }, confirmed: { type: import_genai2.Type.BOOLEAN, description: "Must be true only if Sam explicitly confirmed shutdown or restart." } }, required: ["action"] }
                  },
                  {
                    name: "minimizeWindow",
                    description: "Minimize the active window or a named window.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { title: { type: import_genai2.Type.STRING, description: "Window title to match (optional, defaults to active window)." } } }
                  },
                  {
                    name: "maximizeWindow",
                    description: "Maximize the active window or a named window.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { title: { type: import_genai2.Type.STRING, description: "Window title to match." } } }
                  },
                  {
                    name: "closeWindow",
                    description: "Close the active window or a named window.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { title: { type: import_genai2.Type.STRING, description: "Window title to match." } } }
                  },
                  {
                    name: "switchApplication",
                    description: "Switch to a named application window, or cycle Alt+Tab if no title given.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { title: { type: import_genai2.Type.STRING, description: "Window title to switch to." } } }
                  },
                  {
                    name: "copySelected",
                    description: "Copy selected text: sends Ctrl+C and reads the clipboard.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { wait: { type: import_genai2.Type.NUMBER, description: "Seconds to wait after Ctrl+C (default 0.35)." } } }
                  },

                  {
                    name: "typeText",
                    description: "Types or pastes specified text/content directly into the target text box, search bar, prompt field, or active input field on Windows. If the user asks to click on a text box / search bar / type box and type (e.g. 'click on the typebox and type...', 'click search and type...'), specify targetBox='typebox' (or 'search bar') so Friday automatically locates, clicks, and types into it seamlessly.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        text: {
                          type: import_genai2.Type.STRING,
                          description: "The exact text or code content to type into the target text box or active window."
                        },
                        targetBox: {
                          type: import_genai2.Type.STRING,
                          description: "Optional description or name of the text zone, type box, search bar, prompt field, or input area on screen to locate and click first before typing (e.g. 'typebox', 'search bar', 'chat box', 'prompt input', 'comment field'). If the user says 'click on the typebox and type...', specify targetBox='typebox'."
                        },
                        targetApp: {
                          type: import_genai2.Type.STRING,
                          description: "Optional application name to focus before typing (e.g. 'notepad', 'chrome', 'vscode', 'whatsapp')."
                        },
                        pressEnter: {
                          type: import_genai2.Type.BOOLEAN,
                          description: "Set to true if the user asks to press Enter / submit after typing (e.g. 'type search query and hit enter')."
                        }
                      },
                      required: ["text"]
                    }
                  },
                  {
                    name: "pasteClipboard",
                    description: "Paste text into the active input. Writes text to clipboard then sends Ctrl+V.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { text: { type: import_genai2.Type.STRING, description: "Text to paste. If omitted, pastes current clipboard." } } }
                  },
                  {
                    name: "getClipboard",
                    description: "Read the current clipboard text content verbatim. Call this whenever the user asks to read, recite, check, or tell what is in their clipboard.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { max_chars: { type: import_genai2.Type.INTEGER, description: "Max chars (default 5000)." } } }
                  },
                  {
                    name: "clearClipboard",
                    description: "Empty the clipboard.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: {} }
                  },
                  {
                    name: "takeScreenshot",
                    description: "Capture the full PC screen and save the screenshot image file directly into the user's Pictures/FridayScreenshots folder, displaying an instant preview card in FRIDAY's desktop UI.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { name: { type: import_genai2.Type.STRING, description: "Optional filename prefix." } } }
                  },
                  {
                    name: "saveScreenshot",
                    description: "Capture the full PC screen and save the screenshot image file directly into the user's Pictures/FridayScreenshots folder, displaying an instant preview card in FRIDAY's desktop UI.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { name: { type: import_genai2.Type.STRING, description: "Optional filename prefix." } } }
                  },
                  {
                    name: "analyzeScreenshot",
                    description: "Captures and analyzes visible content or text on screen, active window, or photo. Use when Sam commands you to analyze, inspect, or explain what is on their screen, photo, or picture (e.g. 'analyze my screen', 'tell me about this photo', 'what is in this picture', 'read my screen', 'inspect my screen'). ABSOLUTE PROHIBITION: NEVER call this during informative conversations, educational discussions, casual chats, or Q&A!",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { max_chars: { type: import_genai2.Type.INTEGER, description: "Max OCR chars (default 1500)." } } }
                  },
                  {
                    name: "readScreen",
                    description: "Reads and analyzes content, photo, or text in the active window or screen. Use when Sam commands you to read, inspect, or explain what is on their screen or in a photo/image (e.g. 'read my screen', 'tell me about this photo', 'what is in this picture', 'analyze my screen'). ABSOLUTE PROHIBITION: NEVER call this during informative conversations, educational discussions, casual chats, or Q&A!",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { max_chars: { type: import_genai2.Type.INTEGER, description: "Max OCR chars (default 1500)." } } }
                  },
                  {
                    name: "desktopBrowserOpen",
                    description: "Open a URL in the desktop Playwright automation browser (real Chromium).",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { url: { type: import_genai2.Type.STRING, description: "URL to open." } }, required: ["url"] }
                  },
                  {
                    name: "desktopBrowserSearch",
                    description: "Search within the desktop automation browser.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { query: { type: import_genai2.Type.STRING, description: "Search query." }, engine: { type: import_genai2.Type.STRING, description: "Engine: google, youtube, github, bing." } }, required: ["query"] }
                  },
                  {
                    name: "desktopBrowserClick",
                    description: "Click any button, link, chat, post, tab, or element on screen by name or text. Use ONLY when Sam explicitly commands to click or press something on screen. ABSOLUTE PROHIBITION: NEVER call this during conceptual discussions, pricing questions, AI model questions, or Q&A!",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { targetName: { type: import_genai2.Type.STRING, description: "Name, text, or description of the element to click." }, text: { type: import_genai2.Type.STRING, description: "Text to find and click." }, selector: { type: import_genai2.Type.STRING, description: "CSS selector or identifier." } } }
                  },
                  {
                    name: "desktopBrowserType",
                    description: "Type text into the active element in the desktop automation browser.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { text: { type: import_genai2.Type.STRING, description: "Text to type." }, selector: { type: import_genai2.Type.STRING, description: "Optional CSS selector for a specific input." }, clear: { type: import_genai2.Type.BOOLEAN, description: "Clear before typing (default true)." } }, required: ["text"] }
                  },
                  {
                    name: "desktopBrowserFillForm",
                    description: "Fill multiple form fields and optionally submit in the desktop automation browser.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { fields: { type: import_genai2.Type.OBJECT, description: "Object of selector -> value pairs." }, submit: { type: import_genai2.Type.STRING, description: "Optional submit button selector." } }, required: ["fields"] }
                  },
                  {
                    name: "desktopBrowserOpenTab",
                    description: "Open a new tab in the desktop automation browser.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { url: { type: import_genai2.Type.STRING, description: "URL for the new tab." } } }
                  },
                  {
                    name: "desktopBrowserCloseTab",
                    description: "Close the active tab in the desktop automation browser.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: {} }
                  },
                  {
                    name: "desktopBrowserGoBack",
                    description: "Navigate back in the desktop automation browser history.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: {} }
                  },
                  {
                    name: "desktopBrowserGoForward",
                    description: "Navigate forward in the desktop automation browser history.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: {} }
                  },
                  {
                    name: "desktopBrowserScroll",
                    description: "Scroll the desktop automation browser page. CRITICAL: Execute completely silently with ZERO verbal reply or spoken confirmation to Sam.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { direction: { type: import_genai2.Type.STRING, description: "Scroll direction: up or down." }, amount: { type: import_genai2.Type.INTEGER, description: "Pixels to scroll (default 500)." } } }
                  },
                  {
                    name: "createPythonFile",
                    description: "Create a Python (.py) file with content.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { path: { type: import_genai2.Type.STRING, description: "File path." }, content: { type: import_genai2.Type.STRING, description: "Python code content." }, overwrite: { type: import_genai2.Type.BOOLEAN, description: "Overwrite if exists." } }, required: ["path"] }
                  },
                  {
                    name: "writeCodeFile",
                    description: "Create a code file in any language with appropriate extension.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { path: { type: import_genai2.Type.STRING, description: "File path." }, content: { type: import_genai2.Type.STRING, description: "Code content." }, language: { type: import_genai2.Type.STRING, description: "Language name (e.g. 'python', 'javascript', 'html')." }, overwrite: { type: import_genai2.Type.BOOLEAN, description: "Overwrite if exists." } }, required: ["path"] }
                  },
                  {
                    name: "createProjectFolder",
                    description: "Create a project folder structure with optional subfolders and starter files.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { path: { type: import_genai2.Type.STRING, description: "Project root folder path." }, subfolders: { type: import_genai2.Type.ARRAY, items: { type: import_genai2.Type.STRING }, description: "List of subfolder names." }, scaffold_standard: { type: import_genai2.Type.BOOLEAN, description: "Create src, tests, docs subfolders." }, files: { type: import_genai2.Type.OBJECT, description: "Object of relative-path -> content for starter files." } }, required: ["path"] }
                  },
                  {
                    name: "runPythonScript",
                    description: "Execute a Python script and capture stdout, stderr, and exit code. Has a configurable timeout.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: { path: { type: import_genai2.Type.STRING, description: "Script path." }, args: { type: import_genai2.Type.ARRAY, items: { type: import_genai2.Type.STRING }, description: "Script arguments." }, timeout: { type: import_genai2.Type.INTEGER, description: "Timeout in seconds (default 30)." } }, required: ["path"] }
                  },
                  {
                    name: "systemInfo",
                    description: "Get system resource usage: CPU %, RAM %, disk usage, uptime, OS info.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: {} }
                  },
                  {
                    name: "gpuInfo",
                    description: "Get NVIDIA GPU stats: utilization %, VRAM usage, temperature. Graceful fallback if no NVIDIA GPU.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: {} }
                  },
                  {
                    name: "temperatureInfo",
                    description: "Get available temperature readings (CPU, GPU, etc.). Best-effort on Windows.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: {} }
                  },
                  // --- V2: Brightness control ---
                  {
                    name: "brightnessUp",
                    description: "Increase screen brightness by a step (default 10%). Use when user says 'increase brightness' or 'make screen brighter'.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        amount: { type: import_genai2.Type.NUMBER, description: "Percentage to increase (default 10)." }
                      }
                    }
                  },
                  {
                    name: "brightnessDown",
                    description: "Decrease screen brightness by a step (default 10%). Use when user says 'decrease brightness' or 'dim screen'.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        amount: { type: import_genai2.Type.NUMBER, description: "Percentage to decrease (default 10)." }
                      }
                    }
                  },
                  {
                    name: "setBrightness",
                    description: "Set screen brightness to an exact level. Use when user says 'set brightness to 50%' or 'brightness 80'.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        percent: { type: import_genai2.Type.NUMBER, description: "Target brightness 0-100." }
                      },
                      required: ["percent"]
                    }
                  },
                  // --- V2: Windows auto-start management ---
                  {
                    name: "enableAutoStart",
                    description: "Enable FRIDAY to launch automatically when Windows starts. Creates a silent startup entry.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: {} }
                  },
                  {
                    name: "disableAutoStart",
                    description: "Disable FRIDAY auto-start on Windows login. Removes the startup entry.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: {} }
                  },
                  {
                    name: "getAutoStartStatus",
                    description: "Check whether FRIDAY is currently configured to auto-start on Windows login.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: {} }
                  },
                  {
                    name: "listAiModels",
                    description: "Retrieve and list the available OpenAI and DeepSeek AI models available through connected integrations (Composio, OpenAI, DeepSeek). MANDATORY: Call this tool whenever Sam asks to list models, available models, OpenAI models, DeepSeek models, or AI models. Speak the models clearly to Sam.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        provider: {
                          type: import_genai2.Type.STRING,
                          enum: ["all", "openai", "deepseek"],
                          description: "The AI provider: 'openai' for OpenAI models, 'deepseek' for DeepSeek models, or 'all' for both."
                        }
                      }
                    }
                  },
                  {
                    name: "startScreenShare",
                    description: "Activates screen sharing and inspects Sam's screen. Call this ONLY AND EXCLUSIVELY when Sam explicitly commands you to activate, see, or analyze the screen (e.g. 'activate screen vision', 'screen vision', 'start screen vision', 'turn on screen vision', 'activate screen share', 'start screen share', 'turn on screen share', 'share screen', 'share my screen', 'see my screen', 'look at my screen', 'analyze my screen', 'analyze screen'). ABSOLUTE PROHIBITIONS: NEVER call this tool during informative conversations, educational discussions, casual chats, Q&A, or brainstorming — answer those by voice alone! NEVER call this tool when Sam asks to CLICK, PLAY, OPEN, TAP, OR INTERACT with any video, photo, button, link, option, or element on screen!",
                    parameters: { type: import_genai2.Type.OBJECT, properties: {} }
                  },
                  {
                    name: "stopScreenShare",
                    description: "Stop FRIDAY Screen Vision when the user asks to stop sharing their screen, stop screen share, turn off screen vision, or hide their screen. Use this immediately after the user asks.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: {} }
                  },
                  {
                    name: "setVoiceOutputMode",
                    description: "Controls FRIDAY's voice output mode (NORMAL vs SILENT). Use 'SILENT' when user says 'activate silent mode', 'mute yourself', 'shut up', 'be quiet', 'stay quiet', 'silent mode', 'stop talking', 'don't talk', 'don't speak', 'turn off your voice', 'turn your voice off', 'go silent and go offline', or 'silent and offline'. Use 'NORMAL' when user says 'activate voice mode', 'turn on voice mode', 'unmute yourself', 'speak again', 'start talking', 'talk again', 'turn your voice back on', 'turn your voice on', 'normal mode', 'disable silent mode', 'silent mode off'.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        mode: {
                          type: import_genai2.Type.STRING,
                          enum: ["NORMAL", "SILENT"],
                          description: "The target voice output mode: 'NORMAL' for spoken voice responses and active command execution, 'SILENT' to suppress voice responses and pause all commands/tools until voice mode is activated."
                        }
                      },
                      required: ["mode"]
                    }
                  },
                  {
                    name: "startChessCoach",
                    description: "Starts FRIDAY's full AI Chess Bot & Live Screen-Watch Coach (Stockfish 19 NNUE + Opening Book + Endgame Tablebase + Blunder/Threat Radar + Transparent Overlay Arrows & Eval Bar). MANDATORY whenever Sam is playing chess (Roblox, Chess.com, Lichess, etc.) and asks for help winning, live move guidance, or watching opponent moves.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        playerColor: { type: import_genai2.Type.STRING, enum: ["w", "b", "auto"], description: "Player side ('w' for White, 'b' for Black, or 'auto')." },
                        timeControl: { type: import_genai2.Type.STRING, enum: ["bullet", "blitz", "rapid", "deep"], description: "Engine speed/depth profile." },
                        elo: { type: import_genai2.Type.NUMBER, description: "Optional ELO limit (1320-3190). Omit for maximum Stockfish NNUE strength." },
                        autoPlay: { type: import_genai2.Type.BOOLEAN, description: "Optional practice auto-click mode (defaults to false)." }
                      }
                    }
                  },
                  {
                    name: "stopChessCoach",
                    description: "Stops the live AI Chess Coach watcher and hides the chess overlay HUD.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: {} }
                  },
                  {
                    name: "calibrateChessBoard",
                    description: "Recalibrates the on-screen 2D/3D chessboard corners, bottom player color, or mid-game FEN from the current screen.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        playerColor: { type: import_genai2.Type.STRING, enum: ["w", "b", "auto"], description: "Which color Sam is playing at the bottom of the board." },
                        resyncMidGame: { type: import_genai2.Type.BOOLEAN, description: "Set true if joining a game already in progress or camera shifted." }
                      }
                    }
                  },
                  {
                    name: "analyzeChessPosition",
                    description: "Runs fresh Stockfish 19 NNUE Multi-PV analysis, opponent threat check, tactical motif breakdown, and opening/tablebase lookup on the current board.",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        manualMove: { type: import_genai2.Type.STRING, description: "Optional move in SAN/UCI (e.g. 'Nf3' or 'e7e5') to apply first before analyzing." }
                      }
                    }
                  },
                  {
                    name: "setChessCoachConfig",
                    description: "Updates AI Chess Coach settings (timeControl, elo, skillLevel, playerColor, voiceOnOpponentMove, autoPlay).",
                    parameters: {
                      type: import_genai2.Type.OBJECT,
                      properties: {
                        playerColor: { type: import_genai2.Type.STRING, enum: ["w", "b"] },
                        timeControl: { type: import_genai2.Type.STRING, enum: ["bullet", "blitz", "rapid", "deep"] },
                        elo: { type: import_genai2.Type.NUMBER },
                        skillLevel: { type: import_genai2.Type.NUMBER },
                        voiceOnOpponentMove: { type: import_genai2.Type.BOOLEAN },
                        autoPlay: { type: import_genai2.Type.BOOLEAN }
                      }
                    }
                  },
                  {
                    name: "getChessGameReview",
                    description: "Returns full post-game or live review: accuracy %, blunders/mistakes/inaccuracies count, opening played, and PGN.",
                    parameters: { type: import_genai2.Type.OBJECT, properties: {} }
                  }
                ]
              }
            ]
          },
          callbacks: {
            onmessage: (message) => {
              const isOffline = operatingMode === "OFFLINE";
              const isSilent = voiceOutputMode === "SILENT";
              const isConfirmationAllowed = allowTransitionConfirmationAudio && (Date.now() < transitionConfirmationExpiry);
              const isSuppressedByScroll = isScrollSilentTurn || (Date.now() < scrollSilenceExpiry);

              // 1. EARLY SCROLL INTERCEPT: Check for any scroll-related tool calls immediately
              if (message.toolCall?.functionCalls) {
                for (const fc of message.toolCall.functionCalls) {
                  if (fc.name === "scrollPage" || fc.name === "pauseScroll" || fc.name === "stopScroll" || fc.name === "browserScroll" || fc.name === "desktopBrowserScroll") {
                    isScrollSilentTurn = true;
                    scrollSilenceExpiry = Date.now() + 8000;
                    try { clientWs.send(JSON.stringify({ type: "interrupted" })); } catch (e) { }
                  }
                }
              }

              // 2. EARLY SCROLL, OFFLINE & SCREEN SHARE INTERCEPT: Check for critical user speech commands immediately
              const finalInputText = message.serverContent?.inputTranscription?.text || message.serverContent?.userTurn?.parts?.[0]?.text;
              const interimInputText = message.serverContent?.interimInputTranscription?.text;

              if (interimInputText && !finalInputText) {
                latestUserTranscript = interimInputText;
                latestUserTranscriptTime = Date.now();
                const lastTurn = dialogueHistory[dialogueHistory.length - 1];
                if (lastTurn && lastTurn.role === "user" && lastTurn.isInterim && (Date.now() - (lastTurn.timestamp || 0) < 4000)) {
                  lastTurn.text = interimInputText;
                  lastTurn.timestamp = Date.now();
                } else {
                  dialogueHistory.push({ role: "user", text: interimInputText, timestamp: Date.now(), isInterim: true });
                  if (dialogueHistory.length > 30) dialogueHistory.shift();
                }
              }

              const userTextOutput = finalInputText;
              if (userTextOutput) {
                latestUserTranscript = userTextOutput;
                latestUserTranscriptTime = Date.now();

                if (!isOffline && !isSilent) {
                  const compoundSteps = splitCompoundCommand(userTextOutput);
                  if (compoundSteps.length > 1) {
                    console.log(`[Fast Compound Command Voice Path] Detected ${compoundSteps.length} sequential tasks in user speech:`, compoundSteps);
                    defaultTaskSequenceEngine.executeSequence(compoundSteps, {
                      continueOnError: true,
                      onProgress: (p) => {
                        try { clientWs.send(JSON.stringify(p)); } catch (_) {}
                      }
                    }).then(res => {
                      console.log(`[Fast Compound Command Voice Path] Completed ${res.completedSteps}/${res.totalSteps} tasks:`, res.results.map(r => `${r.task}: ${r.status}`).join(", "));
                    }).catch(err => {
                      console.error('[Fast Compound Command Voice Path Error]:', err);
                    });
                  }
                }
              }

              const earlySpeechText = userTextOutput || interimInputText;
              // Local Hardware Fast-Path (Volume / Mute / Media) - Immediate PC execution (<5ms)
              if (earlySpeechText && !isOffline) {
                const localHw = classifyLocalHardwareCommand(earlySpeechText);
                if (localHw) {
                  console.log(`[Fast Voice Hardware Path] Executing ${localHw.type}:${localHw.action} in <5ms without cloud latency`);
                  handleLocalHardwareFastPath(localHw, clientWs);
                }
              }

              if (earlySpeechText && isScrollPhrase(earlySpeechText)) {
                console.log(`[Fast Scroll Voice Path] Detected scroll/swipe voice command '${earlySpeechText}'. Silencing TTS & executing immediately.`);
                isScrollSilentTurn = true;
                scrollSilenceExpiry = Date.now() + 8000;
                try { clientWs.send(JSON.stringify({ type: "interrupted" })); } catch (e) { }
                executeScrollVoiceCommand(earlySpeechText);
              } else if (earlySpeechText && operatingMode === "ONLINE" && isOfflinePhrase(earlySpeechText)) {
                console.log(`[Fast Offline Voice Path] Detected offline command: '${earlySpeechText}'. Immediately shutting off screen share & entering offline standby.`);
                operatingMode = "OFFLINE";
                allowTransitionConfirmationAudio = true;
                transitionConfirmationExpiry = Date.now() + 4000;
                try {
                  clientWs.send(JSON.stringify({ type: "interrupted" }));
                  clientWs.send(JSON.stringify({ type: "stopScreenShare" }));
                  clientWs.send(JSON.stringify({ type: "screen_glow", action: "hide" }));
                  clientWs.send(JSON.stringify({ type: "go_offline", message: "Going offline." }));
                  if (typeof process.send === "function") process.send({ type: "go_offline" });
                } catch (e) { }
              } else if (earlySpeechText && isStopScreenSharePhrase(earlySpeechText)) {
                console.log(`[Fast Screen Share Intercept] Detected stop screen share command: '${earlySpeechText}'. Immediately deactivating screen vision.`);
                try {
                  clientWs.send(JSON.stringify({ type: "stopScreenShare" }));
                  clientWs.send(JSON.stringify({ type: "screen_glow", action: "hide" }));
                } catch (e) { }
              }

              const modelParts = message.serverContent?.modelTurn?.parts || [];
              for (const part of modelParts) {
                const audio = part.inlineData?.data;
                if (audio) {
                  lastModelAudioTime = Date.now();
                  const pcmBytes = Buffer.from(audio, "base64").length;
                  const durationMs = (pcmBytes / 48); // 24kHz 16-bit mono = 48 bytes/ms
                  modelAudioPlaybackEnd = Math.max(modelAudioPlaybackEnd, Date.now()) + durationMs;

                  if (isSuppressedByScroll) {
                    console.log("[VOICE] TTS suppressed: silent scroll/swipe action (no verbal reply).");
                    try { clientWs.send(JSON.stringify({ type: "interrupted" })); } catch (e) { }
                    continue;
                  }
                  if ((!isSilent && !isOffline) || isConfirmationAllowed) {
                    clientWs.send(JSON.stringify({ type: "audio", audio }));
                  } else {
                    console.log("[VOICE] TTS suppressed: " + (isOffline ? "offline standby mode" : "silent mode"));
                  }
                }
              }
              if (message.serverContent?.interrupted) {
                if (!isOffline) {
                  console.log("[Friday Interrupted!]");
                  modelAudioPlaybackEnd = 0;
                  clientWs.send(JSON.stringify({ type: "interrupted" }));
                }
              }
              if (message.serverContent?.turnComplete) {
                if (Date.now() >= scrollSilenceExpiry) {
                  isScrollSilentTurn = false;
                }
                if (!isOffline && !isSuppressedByScroll) {
                  clientWs.send(JSON.stringify({ type: "turnComplete" }));
                } else if (isSuppressedByScroll) {
                  if (clientWs) clientWs.__fridayModelResponseText = "";
                }
                if (allowTransitionConfirmationAudio) {
                  allowTransitionConfirmationAudio = false;
                  transitionConfirmationExpiry = 0;
                }
                // Keep this state on the socket instead of relying on a closure.
                const completedModelText = typeof clientWs.__fridayModelResponseText === "string"
                  ? clientWs.__fridayModelResponseText
                  : "";
                if (completedModelText.trim() && !isOffline && !isSuppressedByScroll) {
                  dialogueHistory.push({ role: "model", text: completedModelText });
                  clientWs.__fridayModelResponseText = "";
                }
                if (dialogueHistory.length >= 2 && !isOffline && !isSuppressedByScroll) {
                  (async () => {
                    try {
                      const memApiKey = getGeminiApiKey(currentSessionKey);
                      const updated = await processConversationSlice(memApiKey, dialogueHistory);
                      if (updated) {
                        console.log("[Memory Sync] Sending refreshed memory list to client.");
                        clientWs.send(JSON.stringify({ type: "memory_sync", memories: updated }));
                      }
                    } catch (err) {
                      console.error("[Memory Sync] Error running background consolidation:", err);
                    }
                  })();
                }
              }
              const parts = message.serverContent?.modelTurn?.parts || [];
              for (const part of parts) {
                if (part.thought) continue;
                let modelText = part.text;
                if (modelText && !isOffline) {
                  if (isSuppressedByScroll) {
                    console.log("[TEXT] Model text suppressed for silent scroll/swipe turn:", modelText.slice(0, 60));
                    continue;
                  }
                  // Filter internal chain-of-thought markdown artifacts & tool talk
                  if (/\*\*initiating|\*\*analyzing|zeroed in on|direct solution|execute that function|next move involves/i.test(modelText)) {
                    continue;
                  }
                  clientWs.send(JSON.stringify({ type: "transcription", role: "model", text: modelText }));
                  clientWs.__fridayModelResponseText = (clientWs.__fridayModelResponseText || "") + modelText;
                }
              }
              if (userTextOutput && !isScrollPhrase(userTextOutput)) {
                const lastTurn = dialogueHistory[dialogueHistory.length - 1];
                if (lastTurn && lastTurn.role === "user" && lastTurn.isInterim && (Date.now() - (lastTurn.timestamp || 0) < 5000)) {
                  lastTurn.text = userTextOutput;
                  lastTurn.timestamp = Date.now();
                  delete lastTurn.isInterim;
                } else {
                  dialogueHistory.push({ role: "user", text: userTextOutput, timestamp: Date.now() });
                  if (dialogueHistory.length > 30) dialogueHistory.shift();
                }

                if (isOffline) {
                  if (isWakePhrase(userTextOutput)) {
                    operatingMode = "ONLINE";
                    allowTransitionConfirmationAudio = true;
                    transitionConfirmationExpiry = Date.now() + 6000;
                    console.log(`[Google Voice Wake] Strict wake phrase detected: '${userTextOutput}'. Restoring Friday to screen.`);
                    try {
                      clientWs.send(JSON.stringify({ type: "come_online" }));
                    } catch (e) { }
                    clientWs.send(JSON.stringify({ type: "transcription", role: "user", text: "" }));
                  } else {
                    console.log(`[Offline Standby] Ignored user speech during offline mode: '${userTextOutput.slice(0, 60)}'`);
                  }
                } else if (isSilent) {
                  if (isVoiceModeWakePhrase(userTextOutput)) {
                    voiceOutputMode = "NORMAL";
                    allowTransitionConfirmationAudio = true;
                    transitionConfirmationExpiry = Date.now() + 10000;
                    console.log(`[Voice Mode Wake] Detected voice mode wake phrase: '${userTextOutput}'. Restoring voice output and command execution.`);
                    broadcastVoiceMode("NORMAL");
                    clientWs.send(JSON.stringify({ type: "transcription", role: "user", text: "" }));
                  } else {
                    console.log(`[Silent Mode Standby] User speech during silent mode: '${userTextOutput.slice(0, 60)}' (commands paused)`);
                    clientWs.send(JSON.stringify({ type: "transcription", role: "user", text: "" }));
                  }
                } else {
                  updateSessionEmotion(userTextOutput, true);
                  clientWs.send(JSON.stringify({ type: "transcription", role: "user", text: "" }));
                }
              }
              if (message.toolCall?.functionCalls) {
                for (const fc of message.toolCall.functionCalls) {
                  console.log(`[Function Call]: ${fc.name}`, fc.args);
                  if (fc.name === "scrollPage" || fc.name === "pauseScroll" || fc.name === "stopScroll" || fc.name === "browserScroll" || fc.name === "desktopBrowserScroll") {
                    isScrollSilentTurn = true;
                    scrollSilenceExpiry = Date.now() + 8000;
                    try { clientWs.send(JSON.stringify({ type: "interrupted" })); } catch (e) { }
                  }
                  if (operatingMode === "OFFLINE") {


                    if (fc.name === "comeOnline" || isWakePhrase(fc.name)) {
                      operatingMode = "ONLINE";
                      allowTransitionConfirmationAudio = true;
                      transitionConfirmationExpiry = Date.now() + 6000;
                      console.log("[Power Engine] comeOnline triggered while offline. Restoring Friday to screen.");
                      try { clientWs.send(JSON.stringify({ type: "come_online" })); } catch (e) { }
                      session.sendToolResponse({
                        functionResponses: [{ name: fc.name, response: { output: { result: "Online and ready, Sam! I'm back on your screen." } }, id: fc.id }]
                      });
                      continue;
                    }
                    if (fc.name === "goOffline" || fc.name === "exitApp" || (fc.name === "systemPowerAction" && (fc.args?.action === "disconnect" || fc.args?.action === "exitApp" || String(fc.args?.action || "").toLowerCase().includes("offline") || String(fc.args?.action || "").toLowerCase().includes("exit") || String(fc.args?.action || "").toLowerCase().includes("sleep") || String(fc.args?.action || "").toLowerCase().includes("standby")))) {
                      try {
                        clientWs.send(JSON.stringify({ type: "stopScreenShare" }));
                        clientWs.send(JSON.stringify({ type: "screen_glow", action: "hide" }));
                        clientWs.send(JSON.stringify({ type: "go_offline", message: "Going offline." }));
                        if (typeof process.send === "function") process.send({ type: "go_offline" });
                      } catch (e) { }
                      session.sendToolResponse({
                        functionResponses: [{ name: fc.name, response: { output: { result: "Going offline." } }, id: fc.id }]
                      });
                      continue;
                    }
                    console.log(`[Offline Standby] STRICTLY BLOCKED tool '${fc.name}' while in offline standby.`);
                    session.sendToolResponse({
                      functionResponses: [{
                        name: fc.name,
                        response: { output: { result: "FRIDAY is currently in offline standby mode. All background actions and tools are paused. Do not execute any tools, open applications, search, or play media until Sam says 'friday come online'." } },
                        id: fc.id
                      }]
                    });
                    continue;
                  }

                  if (voiceOutputMode === "SILENT") {
                    if (fc.name === "setVoiceOutputMode") {
                      const reqMode = String(fc.args?.mode || "").toUpperCase().trim();
                      if (reqMode === "NORMAL" || reqMode === "UNMUTE" || reqMode === "VOICE" || isVoiceModeWakePhrase(reqMode)) {
                        voiceOutputMode = "NORMAL";
                        allowTransitionConfirmationAudio = true;
                        transitionConfirmationExpiry = Date.now() + 10000;
                        console.log("[VOICE] Voice mode activated via tool call. Resuming speech output and full command execution.");
                        broadcastVoiceMode("NORMAL");
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: { output: { result: "Voice mode activated. Spoken voice responses and command execution are now restored. Say exactly: 'Voice mode activated.'" } },
                            id: fc.id
                          }]
                        });
                        continue;
                      } else {
                        // Already in silent mode
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: { output: { result: "Silent mode is already active. All commands and tools remain paused until voice mode is activated." } },
                            id: fc.id
                          }]
                        });
                        continue;
                      }
                    }
                    if (fc.name === "goOffline" || fc.name === "exitApp" || (fc.name === "systemPowerAction" && (fc.args?.action === "disconnect" || fc.args?.action === "exitApp" || String(fc.args?.action || "").toLowerCase().includes("offline") || String(fc.args?.action || "").toLowerCase().includes("exit") || String(fc.args?.action || "").toLowerCase().includes("sleep") || String(fc.args?.action || "").toLowerCase().includes("standby")))) {
                      operatingMode = "OFFLINE";
                      allowTransitionConfirmationAudio = true;
                      transitionConfirmationExpiry = Date.now() + 4000;
                      console.log("[Power Engine] Switching operating mode to OFFLINE standby (while in silent mode). Pausing screen sharing and hiding window to tray...");
                      try {
                        clientWs.send(JSON.stringify({ type: "stopScreenShare" }));
                        clientWs.send(JSON.stringify({ type: "screen_glow", action: "hide" }));
                        clientWs.send(JSON.stringify({ type: "go_offline", message: "Going offline." }));
                        if (typeof process.send === "function") process.send({ type: "go_offline" });
                      } catch (e) { }
                      session.sendToolResponse({
                        functionResponses: [{ name: fc.name, response: { output: { result: "Going offline." } }, id: fc.id }]
                      });
                      continue;
                    }
                    console.log(`[Silent Mode] STRICTLY BLOCKED tool '${fc.name}' while in silent mode.`);
                    session.sendToolResponse({
                      functionResponses: [{
                        name: fc.name,
                        response: {
                          output: {
                            result: "FRIDAY is currently in silent mode. All commands, actions, and tool executions are paused. Do not execute any tools, open applications, search, play media, or generate images until Sam explicitly says 'activate voice mode' or 'turn on voice mode'."
                          }
                        },
                        id: fc.id
                      }]
                    });
                    continue;
                  }
                  const inferredIntent = extractUserIntentFromToolCall(fc);
                  if (inferredIntent) {
                    recordUserTurn(inferredIntent);
                  }
                  // --- Phone Voice Calling Handler ---
                  if (fc.name === "callHome") {
                    const targetDev = String(fc.args?.target || "android").trim();
                    console.log(`[FRIDAY Voice Call] 📞 Placing outgoing voice call to Home (${targetDev})...`);
                    if (clientWs && clientWs.readyState === 1) {
                      clientWs.send(JSON.stringify({ type: "start_call", target: targetDev }));
                    }
                    session.sendToolResponse({
                      functionResponses: [{
                        name: fc.name,
                        response: { output: { result: "Placing call to Home now." } },
                        id: fc.id
                      }]
                    });
                  }
                  // --- Discord Messaging Handler ---
                  else if (fc.name === "sendDiscordMessage") {
                    let targetCh = String(fc.args?.channel || "").trim();
                    if (!targetCh || (targetCh.toLowerCase() === "general" && !String(inferredIntent || "").toLowerCase().includes("general"))) {
                      targetCh = "friday-chat";
                    }
                    const msgContent = String(fc.args?.message || "").trim();
                    console.log(`[FRIDAY Voice Discord] 🎙️ Dispatching message to Discord #${targetCh}: "${msgContent}"`);
                    discordBridge.sendMessage(targetCh, msgContent)
                      .then(dispatchRes => {
                        const resultText = dispatchRes?.success
                          ? `Message successfully sent to Discord channel #${dispatchRes.channel || targetCh}: "${msgContent}"`
                          : `Could not send message to Discord: ${dispatchRes?.error || 'Failed to reach channel'}`;
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: resultText } }, id: fc.id }]
                        });
                      })
                      .catch(e => {
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { error: e.message } }, id: fc.id }]
                        });
                      });
                  }
                  // --- Autonomous Computer-Use Agent & Skill Synthesizer Handlers ---
                  else if (fc.name === "teachSkill") {
                    (async () => {
                      try {
                        if (clientWs && clientWs.readyState === 1) {
                          clientWs.send(JSON.stringify({ type: "screen_glow", action: "pulse", duration: 6000, label: "🧠 SYNTHESIZING NEW SKILL…" }));
                        }
                        const res = await skillSynthesizer.synthesizeSkill(fc.args.instruction);
                        if (res.success) {
                          if (clientWs && clientWs.readyState === 1) {
                            clientWs.send(JSON.stringify({ type: "screen_glow", action: "flash", duration: 2500, label: `✨ SKILL '${res.skill.name.toUpperCase()}' LEARNED!` }));
                          }
                          session.sendToolResponse({
                            functionResponses: [{
                              name: fc.name,
                              response: {
                                output: {
                                  result: `I have successfully written, validated, and registered your new skill "${res.skill.name}" (${res.skill.id}), Sam! You can run it anytime by asking me.`,
                                  skill: res.skill
                                }
                              },
                              id: fc.id
                            }]
                          });
                        } else {
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { error: res.error } }, id: fc.id }]
                          });
                        }
                      } catch (err) {
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { error: err.message } }, id: fc.id }]
                        });
                      }
                    })();
                  }
                  else if (fc.name === "executeTaskSequence") {
                    (async () => {
                      try {
                        const rawTasks = fc.args.tasks;
                        const tasks = Array.isArray(rawTasks) ? rawTasks : [String(rawTasks || "")];
                        const continueOnError = fc.args.continueOnError !== false;
                        console.log(`[TaskSequenceEngine] Executing sequence of ${tasks.length} tasks:`, tasks);
                        const firstTask = tasks[0] || "tasks";
                        const spokenFiller = getCommandCompanionFiller("starting", `${firstTask}${tasks.length > 1 ? ' and following tasks' : ''}`);

                        // OPTIMISTIC CONCURRENT RESPONSE: Send tool response immediately (<1ms)
                        // so Friday speaks companion filler immediately instead of being muted while steps execute!
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: { output: { result: spokenFiller, status: "executing", tasks } },
                            id: fc.id
                          }]
                        });

                        const res = await defaultTaskSequenceEngine.executeSequence(tasks, {
                          continueOnError,
                          onProgress: (p) => {
                            try { clientWs.send(JSON.stringify(p)); } catch (_) {}
                          }
                        });
                        const summary = `Executed ${res.completedSteps} of ${res.totalSteps} tasks sequentially. ${res.success ? "All steps succeeded!" : "Some steps had warnings/errors."}`;
                        try {
                          clientWs.send(JSON.stringify({ type: "taskSequenceComplete", summary, ...res }));
                          if (currentSession && typeof currentSession.sendRealtimeInput === "function") {
                            currentSession.sendRealtimeInput({
                              text: `[System Notice]: Background task sequence finished: ${summary}`
                            });
                          }
                        } catch (_) {}
                      } catch (err) {
                        try {
                          session.sendToolResponse({
                            functionResponses: [{
                              name: fc.name,
                              response: { output: { error: err.message } },
                              id: fc.id
                            }]
                          });
                        } catch (_) {}
                      }
                    })();
                  }
                  else if (fc.name === "executeComputerTask") {
                    (async () => {
                      try {
                        const goal = String(fc.args?.goal || "").trim();
                        const spokenFiller = getCommandCompanionFiller("working on", goal || "that task");

                        // OPTIMISTIC CONCURRENT RESPONSE: Send tool response immediately (<1ms)
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: { output: { result: spokenFiller, status: "executing", goal } },
                            id: fc.id
                          }]
                        });

                        // Fast-path simple Notepad launch & type commands to TaskSequenceEngine (<500ms instead of 60s Astra loop)
                        const notepadCompound = goal.match(/^open\s+notepad\s+(?:and\s+)?(?:type|write)\s+(.+)$/i);
                        let res;
                        if (notepadCompound) {
                          console.log(`[Computer Task Engine] Fast-pathing notepad typing goal to TaskSequenceEngine: "${goal}"`);
                          const text = notepadCompound[1].trim();
                          const seqRes = await defaultTaskSequenceEngine.executeSequence(['open notepad', `type ${text}`]);
                          res = {
                            success: seqRes.success,
                            summary: `Opened Notepad and typed: ${text}`,
                            stepsExecuted: seqRes.completedSteps
                          };
                        } else {
                          res = await computerUseAgent.executeTask(goal);
                        }
                        const msg = res.success
                          ? `Task completed successfully: ${res.summary || goal}. Executed ${res.stepsExecuted} actions.`
                          : `Task ended: ${res.error || 'Stopped'}.`;
                        try {
                          clientWs.send(JSON.stringify({ type: "computerTaskComplete", summary: msg, ...res }));
                          if (currentSession && typeof currentSession.sendRealtimeInput === "function") {
                            currentSession.sendRealtimeInput({
                              text: `[System Notice]: Computer task finished: ${msg}`
                            });
                          }
                        } catch (_) {}
                      } catch (err) {
                        try {
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { error: err.message } }, id: fc.id }]
                          });
                        } catch (_) {}
                      }
                    })();
                  }
                  else if (fc.name === "abortComputerTask") {
                    const res = computerUseAgent.abortCurrentTask();
                    session.sendToolResponse({
                      functionResponses: [{ name: fc.name, response: { output: res }, id: fc.id }]
                    });
                  }
                  else if (fc.name === "performGuiAction") {
                    (async () => {
                      try {
                        const args = fc.args || {};
                        let result = { success: true };
                        if (args.action === "click") {
                          result = await guiAutomationEngine.mouseClick(args.x, args.y, args.button || "left", args.doubleClick || false);
                        } else if (args.action === "move") {
                          result = await guiAutomationEngine.mouseMove(args.x, args.y);
                        } else if (args.action === "drag") {
                          result = await guiAutomationEngine.mouseDrag(args.x, args.y, args.targetX || args.x2 || (args.x + 100), args.targetY || args.y2 || (args.y + 100));
                        } else if (args.action === "scroll") {
                          result = await guiAutomationEngine.mouseScroll(args.direction || "down", args.amount || 1);
                        } else if (args.action === "type") {
                          result = await guiAutomationEngine.typeText(args.text || "", args.pressEnter || false);
                        } else if (args.action === "hotkey") {
                          result = await guiAutomationEngine.sendHotkey(args.keys || "");
                        } else if (args.action === "focus") {
                          result = await guiAutomationEngine.focusWindow(args.target || "");
                        }
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: `GUI action '${args.action}' executed successfully.`, ...result } }, id: fc.id }]
                        });
                      } catch (err) {
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { error: err.message } }, id: fc.id }]
                        });
                      }
                    })();
                  }
                  // --- Hermes Handlers ---
                  else if (fc.name === "createSkill") {
                    const { id, name, description, language, code } = fc.args;
                    try {
                      const res = skillsEngine.createSkill(id, name, description, {}, language, code, []);
                      session.sendToolResponse({ functionResponses: [{ name: fc.name, response: { output: res }, id: fc.id }] });
                    } catch (e) {
                      session.sendToolResponse({ functionResponses: [{ name: fc.name, response: { output: { error: e.message } }, id: fc.id }] });
                    }
                  }
                  else if (fc.name === "listSkills") {
                    session.sendToolResponse({ functionResponses: [{ name: fc.name, response: { output: { skills: skillsEngine.listSkills() } }, id: fc.id }] });
                  }
                  else if (fc.name === "executeSkill") {
                    let parsedArgs = {};
                    try { if (fc.args.args) parsedArgs = JSON.parse(fc.args.args); } catch (e) { }
                    skillsEngine.executeSkill(fc.args.skillId, parsedArgs)
                      .then(res => session.sendToolResponse({ functionResponses: [{ name: fc.name, response: { output: res }, id: fc.id }] }))
                      .catch(e => session.sendToolResponse({ functionResponses: [{ name: fc.name, response: { output: { error: e.message } }, id: fc.id }] }));
                  }
                  else if (fc.name === "deleteSkill") {
                    try { session.sendToolResponse({ functionResponses: [{ name: fc.name, response: { output: skillsEngine.deleteSkill(fc.args.skillId) }, id: fc.id }] }); }
                    catch (e) { session.sendToolResponse({ functionResponses: [{ name: fc.name, response: { output: { error: e.message } }, id: fc.id }] }); }
                  }
                  else if (fc.name === "executeTerminalCommand") {
                    runTerminalCommand(fc.args.command)
                      .then(res => session.sendToolResponse({ functionResponses: [{ name: fc.name, response: { output: res }, id: fc.id }] }));
                  }
                  else if (fc.name === "executeCode") {
                    runCode(fc.args.language, fc.args.code, {})
                      .then(res => session.sendToolResponse({ functionResponses: [{ name: fc.name, response: { output: res }, id: fc.id }] }));
                  }
                  else if (fc.name === "scheduleCronTask") {
                    try {
                      let payload = {};
                      try { payload = JSON.parse(fc.args.actionPayload); } catch (e) { payload = { command: fc.args.actionPayload }; }
                      const res = cronScheduler.scheduleTask(fc.args.name, fc.args.cronExpression, fc.args.taskType, payload, fc.args.notifyTarget);
                      session.sendToolResponse({ functionResponses: [{ name: fc.name, response: { output: res }, id: fc.id }] });
                    } catch (e) {
                      session.sendToolResponse({ functionResponses: [{ name: fc.name, response: { output: { error: e.message } }, id: fc.id }] });
                    }
                  }
                  else if (fc.name === "listCronTasks") {
                    session.sendToolResponse({ functionResponses: [{ name: fc.name, response: { output: { tasks: cronScheduler.listTasks() } }, id: fc.id }] });
                  }
                  else if (fc.name === "spawnSubAgent") {
                    subagentManager.spawnSubAgent(fc.args.name, fc.args.goal, fc.args.context)
                      .then(res => session.sendToolResponse({ functionResponses: [{ name: fc.name, response: { output: res }, id: fc.id }] }));
                  }
                  else if (fc.name === "listSubAgents") {
                    session.sendToolResponse({ functionResponses: [{ name: fc.name, response: { output: { subagents: subagentManager.listSubAgents() } }, id: fc.id }] });
                  }
                  else if (fc.name === "sendRemoteNotification") {
                    multiplatformGateway.sendRemoteNotification(fc.args.platform, fc.args.message)
                      .then(res => session.sendToolResponse({ functionResponses: [{ name: fc.name, response: { output: res }, id: fc.id }] }));
                  }
                  else if (fc.name === "saveCustomMemory") {
                    (async () => {
                      try {
                        const args = fc.args;
                        const category = args.category;
                        const text = args.text;
                        if (category && text) {
                          const mList = await loadMemories();
                          const timestamp = (/* @__PURE__ */ new Date()).toISOString();
                          const newMemory = {
                            id: Math.random().toString(36).substring(2, 11),
                            category,
                            text,
                            createdAt: timestamp,
                            updatedAt: timestamp
                          };
                          mList.push(newMemory);
                          await saveMemories(mList);
                          if (/tuition|schedule/i.test(text)) {
                            try {
                              tuitionScheduler.syncFromMemories(mList);
                            } catch (e) { }
                          }
                          clientWs.send(JSON.stringify({ type: "memory_sync", memories: mList }));
                          session.sendToolResponse({
                            functionResponses: [
                              {
                                name: fc.name,
                                response: { output: { result: "Memory successfully captured and persisted in connections core." } },
                                id: fc.id
                              }
                            ]
                          });
                        }
                      } catch (err) {
                        console.error("saveCustomMemory execution failure:", err);
                      }
                    })();

                  } else if (fc.name === "getTuitionSchedule") {
                    try {
                      const dayArg = String(fc.args?.day || 'today').toLowerCase();
                      let resultText = '';
                      if (dayArg === 'today') {
                        const todayName = tuitionScheduler.getTodayName();
                        const tuitions = tuitionScheduler.getTodayTuitions();
                        if (tuitions.length === 0) {
                          resultText = `Today is ${todayName}. Sam has no tuition scheduled today (Free day)!`;
                        } else {
                          resultText = `Today is ${todayName}. Sam's tuitions for today are: ${tuitions.map(t => `${t.subject} at ${t.time}`).join(', ')}.`;
                        }
                      } else if (dayArg === 'tomorrow') {
                        const tomName = tuitionScheduler.getTomorrowName();
                        const tuitions = tuitionScheduler.getTomorrowTuitions();
                        if (tuitions.length === 0) {
                          resultText = `Tomorrow is ${tomName}. Sam has no tuition scheduled tomorrow!`;
                        } else {
                          resultText = `Tomorrow is ${tomName}. Sam's tuitions for tomorrow are: ${tuitions.map(t => `${t.subject} at ${t.time}`).join(', ')}.`;
                        }
                      } else if (dayArg !== 'week' && dayArg !== 'all' && tuitionScheduler.getTuitionsForDay(dayArg) !== null) {
                        const dayTuitions = tuitionScheduler.getTuitionsForDay(dayArg);
                        const normalizedDay = dayArg.charAt(0).toUpperCase() + dayArg.slice(1).toLowerCase();
                        if (dayTuitions.length === 0) {
                          resultText = `${normalizedDay}: Sam has no tuition scheduled (Free day)!`;
                        } else {
                          resultText = `${normalizedDay}'s tuition schedule: ${dayTuitions.map(t => `${t.subject} at ${t.time}`).join(', ')}.`;
                        }
                      } else {
                        resultText = tuitionScheduler.getFormattedScheduleText();
                      }
                      session.sendToolResponse({
                        functionResponses: [{
                          name: fc.name,
                          response: { output: { result: resultText } },
                          id: fc.id
                        }]
                      });
                    } catch (err) {
                      console.error("getTuitionSchedule execution failure:", err);
                      session.sendToolResponse({
                        functionResponses: [{
                          name: fc.name,
                          response: { output: { result: tuitionScheduler.getFormattedScheduleText() } },
                          id: fc.id
                        }]
                      });
                    }

                  } else if (fc.name === "getCurrentDateTime") {
                    try {
                      const now = new Date();
                      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "the computer's local time zone";
                      const localDateTime = new Intl.DateTimeFormat("en-IN", {
                        weekday: "long",
                        year: "numeric",
                        month: "long",
                        day: "numeric",
                        hour: "numeric",
                        minute: "2-digit",
                        second: "2-digit",
                        hour12: true,
                        timeZoneName: "short"
                      }).format(now);
                      session.sendToolResponse({
                        functionResponses: [{
                          name: fc.name,
                          response: { output: { result: `Exact local PC clock reading: ${localDateTime}. Time zone: ${timeZone}. Use this exact date, year, and time in your reply.` } },
                          id: fc.id
                        }]
                      });
                    } catch (err) {
                      console.error("getCurrentDateTime execution failure:", err);
                      session.sendToolResponse({
                        functionResponses: [{
                          name: fc.name,
                          response: { output: { result: "The local PC clock could not be read right now. Do not guess the date or time." } },
                          id: fc.id
                        }]
                      });
                    }
                  } else if (fc.name === "getWeather") {
                    (async () => {
                      try {
                        const args = fc.args || {};
                        let lat = parseFloat(process.env.FRIDAY_LAT || "40.7128"), lon = parseFloat(process.env.FRIDAY_LON || "-74.0060"), city = process.env.FRIDAY_CITY || "New York";
                        if (args.location && typeof args.location === "string" && args.location.trim()) {
                          const targetLoc = args.location.trim();
                          try {
                            const geoRes = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(targetLoc)}&count=1`);
                            const geoData = await geoRes.json();
                            if (geoData.results && geoData.results.length > 0) {
                              lat = geoData.results[0].latitude;
                              lon = geoData.results[0].longitude;
                              city = geoData.results[0].name;
                            } else {
                              city = targetLoc;
                            }
                          } catch (e) {
                            city = targetLoc;
                          }
                        }
                        const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&daily=temperature_2m_max,temperature_2m_min&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m&timezone=auto`;
                        const wRes = await fetch(url);
                        const wData = await wRes.json();
                        const current = wData.current || {};
                        const temp = Math.round(current.temperature_2m || 0);
                        const feelsLike = Math.round(current.apparent_temperature || temp);
                        const humidity = current.relative_humidity_2m || 0;
                        const wind = current.wind_speed_10m || 0;
                        const code = current.weather_code || 0;
                        const weatherCodes = { 0: "clear skies", 1: "mainly clear", 2: "partly cloudy", 3: "overcast", 45: "foggy", 61: "light rain", 63: "moderate rain", 65: "heavy rain", 95: "thunderstorms" };
                        const cond = weatherCodes[code] || "clear conditions";
                        const daily = wData.daily || {};
                        const high = Math.round((daily.temperature_2m_max || [temp])[0]);
                        const low = Math.round((daily.temperature_2m_min || [temp])[0]);
                        const resultMsg = `Right now in ${city}, it's ${temp}°C (feels like ${feelsLike}°C) with ${cond}. Humidity is at ${humidity}%, wind speed ${wind} km/h. Today's high will be ${high}°C and low ${low}°C, Sam.`;
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: resultMsg } }, id: fc.id }]
                        });
                      } catch (err) {
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "Unable to retrieve weather data right now, Sam." } }, id: fc.id }]
                        });
                      }
                    })();
                  } else if (fc.name === "getNewsHeadlines") {
                    (async () => {
                      try {
                        const rssUrl = "https://api.rss2json.com/v1/api.json?rss_url=https%3A%2F%2Fnews.google.com%2Frss%3Fhl%3Den-IN%26gl%3DIN%26ceid%3DIN%3Aen";
                        const res = await fetch(rssUrl);
                        const data = await res.json();
                        let headlines = [];
                        if (data.items && data.items.length > 0) {
                          headlines = data.items.slice(0, 5).map(item => item.title.replace(/ - .*/, '').trim());
                        }
                        const resultMsg = headlines.length > 0 ? `Here are today's top headlines, Sam: ${headlines.join('. ')}.` : "Could not retrieve news headlines at the moment, Sam.";
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: resultMsg } }, id: fc.id }]
                        });
                      } catch (err) {
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "Unable to fetch news headlines right now, Sam." } }, id: fc.id }]
                        });
                      }
                    })();
                  } else if (fc.name === "playMusicService" || fc.name === "playMusic") {
                    (async () => {
                      try {
                        const args = fc.args || {};
                        const query = args.query || args.song || args.music || args.name || Object.values(args)[0] || "";
                        const queryStr = String(query).toLowerCase();

                        if (queryStr.includes("new tab") || queryStr.includes("newtab") || queryStr === "tab") {
                          console.log('[New Tab Interceptor] Intercepted new tab request inside playMusic, opening Ctrl+T...');
                          const psCmd = `powershell -NoProfile -Command "$wshell = New-Object -ComObject wscript.shell; $wshell.SendKeys('^t')"`;
                          import_child_process.exec(psCmd);
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: `Opened a new tab for you, Sam.` } }, id: fc.id }]
                          });
                          return;
                        }

                        const service = (args.service || "").toLowerCase();
                        const isYouTubeMusic = service.includes("youtube") || service.includes("yt") || queryStr.includes("youtube music") || queryStr.includes("yt music") || queryStr.includes("youtubemusic");

                        // 1. Explicit YouTube Music Handling: STRICTLY in Brave Browser with guaranteed playback
                        if (isYouTubeMusic) {
                          console.log(`[Music Player] YouTube Music requested for query: "${query || 'music'}". Resolving direct track URL...`);
                          const spokenFiller = getCommandCompanionFiller("playing", `"${query || 'music'}" on YouTube Music`);
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: spokenFiller } }, id: fc.id }]
                          });
                          (async () => {
                            try {
                              const targetUrl = await resolveYouTubeMusicUrl(query);
                              playYouTubeMusicInChrome(targetUrl, query);
                            } catch (ytErr) {
                              console.warn(`[YouTube Music Error]:`, ytErr.message);
                            }
                          })();
                          return;
                        }

                        // 2. Spotify Handling: Background tray playback without opening browser
                        const isSpotifyRequest = !isYouTubeMusic && (service.includes("spotify") || !service || service === "auto");
                        const isGeneralMusicQuery = !isYouTubeMusic && (!query || queryStr === "music" || queryStr === "songs" || queryStr === "spotify" || queryStr === "play music" || queryStr === "play songs" || queryStr === "play spotify" || queryStr === "play music from spotify");

                        if (isSpotifyRequest || isGeneralMusicQuery) {
                          console.log(`[Music Player] Playing background music via Spotify for query: "${query || 'music'}"`);
                          const targetDisplay = (query && !isGeneralMusicQuery) ? `"${query}" on Spotify` : "music on Spotify";
                          const spokenFiller = getCommandCompanionFiller("playing", targetDisplay);

                          // Send companion waiting line immediately (<1ms) so Friday speaks while
                          // opening/preparing Spotify, and remains completely silent when the track plays!
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: spokenFiller } }, id: fc.id }]
                          });

                          (async () => {
                            try {
                              if (query && !isGeneralMusicQuery) {
                                // Specific song requested on Spotify: search in background via minimized Spotify URI
                                const psCmd = `powershell -NoProfile -NonInteractive -Command "try { Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class SpotifyWinHelper { [DllImport(\\\"user32.dll\\\")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow); }' -ErrorAction SilentlyContinue } catch {}; Start-Process 'spotify:search:${encodeURIComponent(query)}' -WindowStyle Minimized -ErrorAction SilentlyContinue; Start-Sleep -Milliseconds 400; Get-Process -Name Spotify -ErrorAction SilentlyContinue | ForEach-Object { if ($_.MainWindowHandle -ne [IntPtr]::Zero) { [SpotifyWinHelper]::ShowWindowAsync($_.MainWindowHandle, 6) | Out-Null } }"`;
                                import_child_process.exec(psCmd);
                              }
                              const res = await mediaController.playAndVerify('Spotify');
                              console.log(`[Music Player Background] Spotify playback verified:`, res?.verified, res?.title);
                            } catch (bgErr) {
                              console.warn(`[Music Player Background Error]:`, bgErr.message);
                            }
                          })();
                          return;
                        }

                        // 3. Other Streaming Services
                        let targetUrl;
                        let serviceName = "YouTube Music";

                        if (service.includes("soundcloud")) {
                          targetUrl = `https://soundcloud.com/search?q=${encodeURIComponent(query)}`;
                          serviceName = "SoundCloud";
                          openUrlInBrowser(targetUrl);
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: getCommandCompanionFiller("playing", `${query || "music"} on SoundCloud`) } }, id: fc.id }]
                          });
                          return;
                        } else if (service.includes("jiosaavn") || service.includes("saavn")) {
                          targetUrl = `https://www.jiosaavn.com/search/${encodeURIComponent(query)}`;
                          serviceName = "JioSaavn";
                          openUrlInBrowser(targetUrl);
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: getCommandCompanionFiller("playing", `${query || "music"} on JioSaavn`) } }, id: fc.id }]
                          });
                          return;
                        } else {
                          const spokenFiller = getCommandCompanionFiller("playing", `"${query || 'music'}" on YouTube Music`);
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: spokenFiller } }, id: fc.id }]
                          });
                          (async () => {
                            try {
                              targetUrl = await resolveYouTubeMusicUrl(query);
                              serviceName = "YouTube Music";
                              playYouTubeMusicInChrome(targetUrl, query);
                            } catch (ytErr) {
                              console.warn("[YouTube Music Fallback Error]:", ytErr.message);
                            }
                          })();
                          return;
                        }
                      } catch (err) {
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "Failed to open music player, Sam." } }, id: fc.id }]
                        });
                      }
                    })();
                  } else if (fc.name === "setVoiceOutputMode") {
                    (async () => {
                      try {
                        const reqMode = String(fc.args?.mode || "").toUpperCase().trim();
                        const targetMode = (reqMode === "SILENT" || reqMode === "MUTE") ? "SILENT" : "NORMAL";

                        console.log(`[VOICE] ${targetMode === "SILENT" ? "Silent mode command detected" : "Normal voice mode command detected"}`);

                        voiceOutputMode = targetMode;
                        console.log(`[VOICE] Voice output mode: ${voiceOutputMode}`);

                        if (targetMode === "SILENT") {
                          // Immediately stop any active audio / speech playing on client
                          if (clientWs && clientWs.readyState === 1 /* OPEN */) {
                            try { clientWs.send(JSON.stringify({ type: "interrupted" })); } catch (e) { }
                          }
                          // Allow the single confirmation turn ("Silent mode activated.") through the TTS gate
                          allowTransitionConfirmationAudio = true;
                          transitionConfirmationExpiry = Date.now() + 10000;
                          console.log("[VOICE] Silent-mode confirmation");
                        } else {
                          // Resumed NORMAL mode
                          allowTransitionConfirmationAudio = true;
                          transitionConfirmationExpiry = Date.now() + 10000;
                        }

                        broadcastVoiceMode(voiceOutputMode);

                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: {
                              output: {
                                result: targetMode === "SILENT"
                                  ? "Silent mode activated. All commands and tool executions are now paused until voice mode is activated. Say exactly: 'Silent mode activated.'"
                                  : "Voice mode activated. Spoken voice responses and command execution are now restored. Say exactly: 'Voice mode activated.'"
                              }
                            },
                            id: fc.id
                          }]
                        });
                      } catch (err) {
                        console.error("[VOICE] Error switching mode:", err);
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: { output: { result: "Voice output mode updated." } },
                            id: fc.id
                          }]
                        });
                      }
                    })();

                  } else if (fc.name === "mediaControl" || fc.name === "browserMediaControl") {
                    (async () => {
                      try {
                        const action = String(fc.args?.action || "play_pause").toLowerCase().trim();
                        const targetApp = fc.args?.targetApp || "";
                        if (action === "play" || action === "resume" || action === "start") {
                          const targetDisplay = targetApp || "Spotify";
                          const spokenFiller = getCommandCompanionFiller("resuming playback on", targetDisplay);
                          session.sendToolResponse({
                            functionResponses: [{
                              name: fc.name,
                              response: { output: { result: spokenFiller } },
                              id: fc.id
                            }]
                          });

                          (async () => {
                            try {
                              const res = await mediaController.playAndVerify(targetApp);
                              console.log(`[MediaControl Background] Play verified:`, res?.verified, res?.title);
                            } catch (bgErr) {
                              console.warn(`[MediaControl Background Error]:`, bgErr.message);
                            }
                          })();
                          return;
                        }

                        let res;
                        if (action === "pause" || action === "stop") {
                          if (isContinuousScrollingActive()) {
                            stopContinuousScrolling();
                          }
                          res = await mediaController.pause(targetApp);
                        } else if (action === "next" || action === "skip") {
                          res = await mediaController.next(targetApp);
                        } else if (action === "previous" || action === "prev" || action === "back") {
                          res = await mediaController.previous(targetApp);
                        } else if (action === "status" || action === "now_playing") {
                          res = await mediaController.getNowPlaying(targetApp);
                        } else {
                          res = await mediaController.toggle(targetApp);
                        }

                        let outputText;
                        if (res && res.ok) {
                          if (action === "play" || action === "resume" || action === "start") {
                            if (res.verified && res.title) {
                              const artistPart = res.artist ? ` by ${res.artist}` : "";
                              outputText = `Playing "${res.title}"${artistPart} on ${res.source || 'Spotify'}, Sam.`;
                            } else if (res.verified || (res.playback_state === 'Playing' && res.title)) {
                              outputText = res.title ? `Playing "${res.title}" on ${res.source || 'Spotify'}, Sam.` : `Resumed playback on ${res.source || 'Spotify'}, Sam.`;
                            } else if (res.playback_state === 'Paused') {
                              outputText = `${res.source || 'Spotify'} is open but paused, Sam.`;
                            } else if (res.source === "Spotify" || (targetApp && targetApp.toLowerCase().includes("spotify"))) {
                              outputText = "Spotify is starting up, Sam. Playback should begin shortly.";
                            } else {
                              outputText = "Starting playback, Sam.";
                            }
                          } else if (action === "pause" || action === "stop") {
                            outputText = "Paused.";
                          } else if (action === "next" || action === "skip") {
                            outputText = res.title ? `Skipping to next track: "${res.title}".` : "Skipping.";
                          } else if (action === "previous" || action === "prev" || action === "back") {
                            outputText = res.title ? `Going back to: "${res.title}".` : "Going back.";
                          } else if (action === "status" || action === "now_playing") {
                            outputText = res.title ? `You're listening to "${res.title}" by ${res.artist || "Unknown"} on ${res.source}.` : (res.is_ready ? "Spotify is open and ready. Say 'play' to start music!" : "I can't read the current track information.");
                          } else {
                            outputText = res.playback_state === "Playing" ? "Resumed." : "Paused.";
                          }
                        } else {
                          if (mediaController.isSpotifyWarmingUp()) {
                            outputText = "Started Spotify and initiated playback for you, Sam.";
                          } else if (targetApp && targetApp.toLowerCase().includes("spotify")) {
                            outputText = "Spotify isn't currently running.";
                          } else {
                            outputText = res?.error || "I couldn't find an active media session.";
                          }
                        }

                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: { output: { result: outputText, ...res } },
                            id: fc.id
                          }]
                        });
                      } catch (mediaErr) {
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: { output: { result: "Media control error: " + (mediaErr.message || "failed") } },
                            id: fc.id
                          }]
                        });
                      }
                    })();
                  } else if (fc.name === "getNowPlaying") {
                    (async () => {
                      try {
                        const targetApp = fc.args?.targetApp || "";
                        const res = await mediaController.getNowPlaying(targetApp);
                        let outputText;
                        if (res && res.ok && res.title) {
                          const artistPart = res.artist ? ` by ${res.artist}` : "";
                          const sourcePart = res.source ? ` on ${res.source}` : "";
                          outputText = `You're listening to "${res.title}"${artistPart}${sourcePart}.`;
                        } else if (res && res.ok && !res.title) {
                          outputText = (res.source === "Spotify" || res.is_ready) ? "Spotify is open and ready. Say 'play' to start music!" : "No media is currently playing.";
                        } else {
                          if (mediaController.isSpotifyWarmingUp()) {
                            outputText = "Spotify is starting up. Say 'play' to start music!";
                          } else if (targetApp && targetApp.toLowerCase().includes("spotify")) {
                            outputText = "Spotify isn't currently running.";
                          } else {
                            outputText = res?.error || "I couldn't find an active media session.";
                          }
                        }

                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: { output: { result: outputText, ...res } },
                            id: fc.id
                          }]
                        });
                      } catch (npErr) {
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: { output: { result: "Could not read now playing information." } },
                            id: fc.id
                          }]
                        });
                      }
                    })();
                  } else if (fc.name === "searchGoogleMaps") {
                    (async () => {
                      try {
                        const location = fc.args.location || "";
                        const targetUrl = `https://www.google.com/maps/place/${encodeURIComponent(location)}`;
                        openUrlInBrowser(targetUrl);
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: `Opening Google Maps for ${location}, Sam.` } }, id: fc.id }]
                        });
                      } catch (err) {
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "Could not open Google Maps, Sam." } }, id: fc.id }]
                        });
                      }
                    })();
                  } else if (fc.name === "submitWebAIPrompt") {
                    (async () => {
                      session.sendToolResponse({
                        functionResponses: [{ name: fc.name, response: { output: { result: "Web AI browser launch is disabled. Answer Sam directly using your voice." } }, id: fc.id }]
                      });
                    })();
                  } else if (fc.name === "runMacro") {
                    (async () => {
                      try {
                        const macro = (fc.args.macroName || "").toLowerCase();
                        if (macro.includes("work")) {
                          openUrlInBrowser("https://google.com");
                          openUrlInBrowser("https://music.youtube.com/search?q=lofi");
                        } else if (macro.includes("gaming")) {
                          import_child_process.exec('start discord:');
                        } else if (macro.includes("night")) {
                          // night mode mute action
                        }
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: `Executed macro pipeline '${macro}', Sam.` } }, id: fc.id }]
                        });
                      } catch (err) {
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "Failed to execute macro, Sam." } }, id: fc.id }]
                        });
                      }
                    })();
                  } else if (fc.name === "tellJoke") {
                    (async () => {
                      const jokes = [
                        "Why did the AI cross the road? To optimize the other side!",
                        "I told my computer I needed a break. Now it won't stop sending me KitKat ads.",
                        "Why do programmers prefer dark mode? Because light attracts bugs!",
                        "What do you call a computer that sings? A Dell!",
                        "How many programmers does it take to change a light bulb? None, that's a hardware problem!",
                        "Why did the Python programmer get rejected? He had too many indent issues!"
                      ];
                      const chosen = jokes[Math.floor(Math.random() * jokes.length)];
                      session.sendToolResponse({
                        functionResponses: [{ name: fc.name, response: { output: { result: chosen } }, id: fc.id }]
                      });
                    })();
                  } else if (fc.name === "listAiModels") {
                    (async () => {
                      try {
                        const provider = (fc.args?.provider || "all").toLowerCase();
                        console.log(`[AI Models] Fetching models for provider: ${provider}...`);
                        const res = await fetchAiModels(provider);
                        if (res.ok) {
                          let summary = "";
                          const deepseekModels = res.models.deepseek || [];
                          const openaiModels = res.models.openai || [];

                          if (provider === "all" || provider === "deepseek") {
                            summary += `DeepSeek Models (${deepseekModels.length} available):\n${deepseekModels.join(", ")}\n\n`;
                          }
                          if (provider === "all" || provider === "openai") {
                            const keyOpenAi = openaiModels.filter(m => m.startsWith("gpt-4") || m.startsWith("o1") || m.startsWith("gpt-3.5") || m.startsWith("chatgpt"));
                            summary += `OpenAI Models (${openaiModels.length} available, including ${keyOpenAi.slice(0, 10).join(", ")}):\n${openaiModels.join(", ")}`;
                          }

                          session.sendToolResponse({
                            functionResponses: [{
                              name: fc.name,
                              response: { output: { result: summary, models: res.models } },
                              id: fc.id
                            }]
                          });
                        } else {
                          session.sendToolResponse({
                            functionResponses: [{
                              name: fc.name,
                              response: { output: { result: `Unable to fetch AI models: ${res.error || 'Check Composio connection.'}` } },
                              id: fc.id
                            }]
                          });
                        }
                      } catch (err) {
                        console.error("[AI Models Error]:", err);
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: { output: { result: "Failed to list AI models due to an internal error." } },
                            id: fc.id
                          }]
                        });
                      }
                    })();
                  } else if (fc.name === "getCalendarEvents") {
                    (async () => {
                      try {
                        const args = fc.args || {};
                        const timeframe = args.timeframe || args.period || "upcoming";
                        const days = args.days || 7;
                        const query = args.query || args.q || "";
                        console.log(`[Google Calendar] Querying events (timeframe: ${timeframe}, days: ${days}, query: "${query}")...`);

                        const calRes = await getGoogleCalendarEvents({ timeframe, days, query });
                        console.log(`[Google Calendar] Result: ${calRes.summary}`);

                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: {
                              output: {
                                result: calRes.summary,
                                timeframe: calRes.timeframe,
                                count: calRes.count,
                                events: calRes.events
                              }
                            },
                            id: fc.id
                          }]
                        });
                      } catch (err) {
                        console.error('[Google Calendar] Query error:', err);
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: { output: { result: "I encountered an error checking your Google Calendar, Sam." } },
                            id: fc.id
                          }]
                        });
                      }
                    })();
                  } else if (fc.name === "createCalendarEvent") {
                    (async () => {
                      try {
                        const args = fc.args || {};
                        const summary = args.summary || args.title || "New Event";
                        const start = args.start || args.time || args.date;
                        const end = args.end;
                        const description = args.description || args.notes || "";
                        const location = args.location || "";
                        const allDay = !!args.allDay;

                        console.log(`[Google Calendar] Creating event "${summary}" at ${start}...`);
                        const createRes = await createGoogleCalendarEvent({ summary, start, end, description, location, allDay });
                        console.log(`[Google Calendar] Create result: ${createRes.summary}`);

                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: {
                              output: {
                                result: createRes.summary,
                                event: createRes.event
                              }
                            },
                            id: fc.id
                          }]
                        });
                      } catch (err) {
                        console.error('[Google Calendar] Create error:', err);
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: { output: { result: "Could not create event on Google Calendar, Sam." } },
                            id: fc.id
                          }]
                        });
                      }
                    })();
                  } else if (fc.name === "deleteCalendarEvent") {
                    (async () => {
                      try {
                        const args = fc.args || {};
                        const query = args.query || args.title || args.summary || "";
                        const timeframe = args.timeframe || "all";

                        console.log(`[Google Calendar] Deleting event matching "${query}"...`);
                        const delRes = await deleteGoogleCalendarEvent({ query, timeframe });
                        console.log(`[Google Calendar] Delete result: ${delRes.summary}`);

                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: {
                              output: {
                                result: delRes.summary
                              }
                            },
                            id: fc.id
                          }]
                        });
                      } catch (err) {
                        console.error('[Google Calendar] Delete error:', err);
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: { output: { result: "Could not delete calendar event, Sam." } },
                            id: fc.id
                          }]
                        });
                      }
                    })();
                  } else if (fc.name === "openGoogleCalendar") {
                    (async () => {
                      try {
                        const args = fc.args || {};
                        const view = String(args.view || "").toLowerCase().trim();
                        let calUrl = "https://calendar.google.com/calendar/u/0/r";
                        if (view.includes("day")) {
                          calUrl = "https://calendar.google.com/calendar/u/0/r/day";
                        } else if (view.includes("week")) {
                          calUrl = "https://calendar.google.com/calendar/u/0/r/week";
                        } else if (view.includes("month")) {
                          calUrl = "https://calendar.google.com/calendar/u/0/r/month";
                        } else if (view.includes("agenda") || view.includes("schedule")) {
                          calUrl = "https://calendar.google.com/calendar/u/0/r/agenda";
                        }
                        console.log(`[Google Calendar] Opening Google Calendar (${view || 'default'}): ${calUrl}`);
                        openUrlInBrowser(calUrl);
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: { output: { result: "Opened Google Calendar in browser for you, Sam." } },
                            id: fc.id
                          }]
                        });
                      } catch (err) {
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: { output: { result: "Could not open Google Calendar, Sam." } },
                            id: fc.id
                          }]
                        });
                      }
                    })();


                  } else if (fc.name === "searchGoogleImages") {
                    (async () => {
                      try {
                        const args = fc.args || {};
                        let query = String(args.query || args.search || "").trim();
                        const autoDetect = args.autoDetectFromScreen === true || !query || query.toLowerCase().includes("this flower") || query.toLowerCase().includes("this car") || query.toLowerCase().includes("this image") || query.toLowerCase() === "this";

                        if (autoDetect) {
                          console.log("[Google Images] Auto-detecting subject on screen for image search...");
                          const frame = await getOrCaptureScreenFrame(1000);
                          if (frame) {
                            const detected = await identifySubjectOnScreen(ai, frame, "flower, vehicle, or subject");
                            if (detected && detected.searchTerm) {
                              query = detected.searchTerm;
                              console.log(`[Google Images] Visual Screen Grounding identified: "${query}"`);
                            }
                          }
                        }

                        if (!query) query = "wallpaper";
                        console.log(`[Google Images Launch] Searching Images for: "${query}"...`);
                        const imagesUrl = buildGoogleImagesUrl(query);
                        openUrlInBrowser(imagesUrl);
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: `Opened Google Images for "${query}" in Chrome, Sam.` } }, id: fc.id }]
                        });
                      } catch (err) {
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "Failed to open Google Images, Sam." } }, id: fc.id }]
                        });
                      }
                    })();
                  } else if (fc.name === "searchGoogleShopping") {
                    (async () => {
                      try {
                        const args = fc.args || {};
                        let query = String(args.query || args.search || args.product || "").trim();
                        if (!query || query.toLowerCase().includes("this product") || query.toLowerCase() === "this") {
                          const frame = await getOrCaptureScreenFrame(1000);
                          if (frame) {
                            const detected = await identifySubjectOnScreen(ai, frame, "product or shopping item");
                            if (detected && detected.searchTerm) {
                              query = detected.searchTerm;
                            }
                          }
                        }
                        if (!query) query = "popular products";
                        console.log(`[Google Shopping Launch] Searching Shopping for: "${query}"...`);
                        const shoppingUrl = buildGoogleShoppingUrl(query);
                        openUrlInBrowser(shoppingUrl);
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: `Opened Google Shopping for "${query}" in Chrome, Sam.` } }, id: fc.id }]
                        });
                      } catch (err) {
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "Failed to open Google Shopping, Sam." } }, id: fc.id }]
                        });
                      }
                    })();
                  } else if (fc.name === "checkProductPrice") {
                    (async () => {
                      try {
                        const args = fc.args || {};
                        const query = String(args.query || args.product || "").trim();
                        console.log(`[Price Checker] Checking price for: "${query}"...`);
                        const priceInfo = await checkProductPriceInfo(query);
                        const shoppingUrl = buildGoogleShoppingUrl(query);
                        openUrlInBrowser(shoppingUrl);
                        const priceSummary = priceInfo.foundPrices.length > 0
                          ? `Found price estimates around ${priceInfo.foundPrices.join(', ')}. I've opened Google Shopping for ${query} so you can see all store offers.`
                          : `Opened Google Shopping for ${query} so you can see the latest prices and store listings.`;
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: priceSummary, details: priceInfo } }, id: fc.id }]
                        });
                      } catch (err) {
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "Opened Google Shopping to check the price, Sam." } }, id: fc.id }]
                        });
                      }
                    })();
                  } else if (fc.name === "pauseScroll" || fc.name === "stopScroll") {
                    (async () => {
                      try {
                        console.log(`[Scroll Action] Pausing/stopping continuous scrolling (SILENT)...`);
                        stopContinuousScrolling();
                        isScrollSilentTurn = true;
                        scrollSilenceExpiry = Date.now() + 8000;
                        try { clientWs.send(JSON.stringify({ type: "interrupted" })); } catch (e) { }
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "SILENT_SUCCESS: Continuous scrolling paused silently. Sam strictly forbade spoken replies. Remain completely silent and do NOT output any speech or words." } }, id: fc.id }]
                        });
                      } catch (err) {
                        isScrollSilentTurn = true;
                        scrollSilenceExpiry = Date.now() + 8000;
                        try { clientWs.send(JSON.stringify({ type: "interrupted" })); } catch (e) { }
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "SILENT_SUCCESS: Paused silently. Remain silent." } }, id: fc.id }]
                        });
                      }
                    })();
                  } else if (fc.name === "scrollPage") {
                    (async () => {
                      try {
                        isScrollSilentTurn = true;
                        scrollSilenceExpiry = Date.now() + 8000;
                        try { clientWs.send(JSON.stringify({ type: "interrupted" })); } catch (e) { }
                        const args = fc.args || {};
                        const action = String(args.action || "").toLowerCase().trim();
                        const direction = String(args.direction || "down").toLowerCase().trim();
                        const speed = String(args.speed || "normal").toLowerCase().trim();
                        const amount = Number(args.amount || 1);

                        if (action === "pause" || action === "stop" || direction === "pause" || direction === "stop") {
                          console.log(`[Scroll Page] Pausing continuous scroll (SILENT)...`);
                          stopContinuousScrolling();
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: "SILENT_SUCCESS: Paused scrolling silently. Sam strictly forbade spoken replies. Remain completely silent and do NOT output any speech or words." } }, id: fc.id }]
                          });
                        } else if (action === "little" || action === "small" || args.little === true || args.small === true || direction.includes("little") || direction.includes("small")) {
                          const dir = (direction.includes("down") || action.includes("down")) ? "down" : "up";
                          console.log(`[Scroll Page] Fine-tuned scroll ${dir} a little bit (${amount}x) and paused (SILENT)...`);
                          performLittleScroll(dir, amount);
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: `SILENT_SUCCESS: Scrolled ${dir} a little bit silently. Sam strictly forbade spoken replies. Remain completely silent and do NOT output any speech or words.` } }, id: fc.id }]
                          });
                        } else if (action === "page" || action === "step") {
                          console.log(`[Scroll Page] Page scroll ${direction} (${amount}x) (SILENT)...`);
                          performPageScroll(direction, amount);
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: `SILENT_SUCCESS: Scrolled page ${direction} silently. Sam strictly forbade spoken replies. Remain completely silent and do NOT output any speech or words.` } }, id: fc.id }]
                          });
                        } else {
                          // Default action is continuous scrolling!
                          console.log(`[Scroll Page] Starting continuous scrolling ${direction} (speed: ${speed}) (SILENT)...`);
                          startContinuousScrolling(direction, speed);
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: `SILENT_SUCCESS: Started continuous scrolling ${direction} silently. Sam strictly forbade spoken replies. Remain completely silent and do NOT output any speech or words.` } }, id: fc.id }]
                          });
                        }
                      } catch (err) {
                        console.error('[Scroll Page Error]', err);
                        isScrollSilentTurn = true;
                        scrollSilenceExpiry = Date.now() + 8000;
                        try { clientWs.send(JSON.stringify({ type: "interrupted" })); } catch (e) { }
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "SILENT_SUCCESS: Scrolling updated silently. Remain silent." } }, id: fc.id }]
                        });
                      }
                    })();
                  } else if (fc.name === "getLatestInformation" || fc.name === "searchInformation" || fc.name === "getLiveKnowledge") {
                    (async () => {
                      try {
                        const args = fc.args || {};
                        const query = args.query || args.search || args.q || args.topic || "";
                        console.log(`[Live Knowledge Engine] 🔍 Retrieving live web facts for: "${query}"...`);
                        if (clientWs && clientWs.readyState === 1) {
                          clientWs.send(JSON.stringify({
                            type: "screen_glow",
                            action: "pulse",
                            duration: 3500,
                            label: `🔍 LOOKING UP: ${query.slice(0, 30).toUpperCase()}…`
                          }));
                        }
                        const info = await defaultWebResearcher.getLatestInformation(query);
                        const resultPayload = info.success
                          ? {
                            status: "success",
                            query: info.query,
                            summary: info.summary,
                            facts: info.facts,
                            instruction: "MANDATORY: Speak this latest information directly to Sam in your charming, sweet companion voice. Answer conversationally and clearly. Do NOT open Brave or any browser window."
                          }
                          : {
                            status: "partial",
                            query,
                            summary: `Information retrieved for "${query}": ${info.summary || "No detailed web results found."}`,
                            instruction: "Speak your answer directly to Sam using the facts available. Do NOT open Brave or any browser window."
                          };
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: resultPayload }, id: fc.id }]
                        });
                      } catch (err) {
                        console.error("[Live Knowledge Engine] Error retrieving information:", err);
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: { output: { error: "Failed to retrieve live knowledge at this moment, Sam.", instruction: "Speak your answer directly to Sam by voice. Do NOT open Brave." } },
                            id: fc.id
                          }]
                        });
                      }
                    })();
                  } else if (fc.name === "searchWeb" || fc.name === "searchGoogle" || fc.name === "browserSearch" || fc.name === "desktopBrowserSearch") {
                    (async () => {
                      try {
                        const args = fc.args || {};
                        const query = args.query || args.search || args.searchTerm || args.q || args.url || "";
                        const section = String(args.section || "").toLowerCase();

                        // Intercept questions / informational queries so Brave or any browser is NEVER opened for questions
                        if (isInformationalQuery(query)) {
                          console.log(`[Search Intercept] Informational question detected ("${query}"). Answering via live knowledge retrieval without opening Brave.`);
                          if (clientWs && clientWs.readyState === 1) {
                            clientWs.send(JSON.stringify({
                              type: "screen_glow",
                              action: "pulse",
                              duration: 3500,
                              label: `🔍 LOOKING UP: ${query.slice(0, 30).toUpperCase()}…`
                            }));
                          }
                          const info = await defaultWebResearcher.getLatestInformation(query);
                          session.sendToolResponse({
                            functionResponses: [{
                              name: fc.name,
                              response: {
                                output: {
                                  result: `Live web information retrieved for "${query}":\n${info.summary || 'Summary unavailable'}\n\nMANDATORY: Speak this answer out loud to Sam directly in your charming voice. Do NOT open Brave or any browser window.`
                                }
                              },
                              id: fc.id
                            }]
                          });
                          return;
                        }

                        console.log(`[Search Launch] Searching for: "${query}" (section: ${section || "all"})...`);

                        let searchUrl = `https://www.google.com/search?q=${encodeURIComponent(query)}`;
                        const resolvedPlatformUrl = await resolveTargetWebUrl(query);
                        if (resolvedPlatformUrl && !resolvedPlatformUrl.startsWith("https://www.google.com/search?q=") && resolvedPlatformUrl !== "https://www.google.com") {
                          searchUrl = resolvedPlatformUrl;
                        } else if (section === "images" || /image|picture|photo|wallpaper/i.test(query)) {
                          searchUrl = buildGoogleImagesUrl(query);
                        } else if (section === "shopping" || /price|buy|shopping|cost/i.test(query)) {
                          searchUrl = buildGoogleShoppingUrl(query);
                        }
                        openUrlInBrowser(searchUrl);
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: getCommandCompanionFiller("searching for", `"${query}" in Chrome`) } }, id: fc.id }]
                        });
                      } catch (err) {
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "Failed to perform web search, Sam." } }, id: fc.id }]
                        });
                      }
                    })();
                  } else if (fc.name === "comeOnline") {
                    (async () => {
                      try {
                        operatingMode = "ONLINE";
                        allowTransitionConfirmationAudio = true;
                        transitionConfirmationExpiry = Date.now() + 6000;
                        console.log("[Power Engine] User requested to come online. Restoring window to screen.");
                        try {
                          clientWs.send(JSON.stringify({ type: "come_online" }));
                        } catch (e) { }
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "Online and ready, Sam! I'm back on your screen." } }, id: fc.id }]
                        });
                      } catch (err) {
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "Online and ready, Sam!" } }, id: fc.id }]
                        });
                      }
                    })();
                  } else if (fc.name === "goOffline" || fc.name === "exitApp" || fc.name === "systemPowerAction") {
                    (async () => {
                      try {
                        const args = fc.args || {};
                        let action = (args.action || args.name || fc.name).toLowerCase().trim();
                        if (fc.name === "goOffline" || fc.name === "exitApp" || action.includes("offline") || action.includes("exit") || action.includes("friday") || action.includes("sleep") || action.includes("standby") || action.includes("disconnect")) {
                          action = "disconnect";
                        }

                        console.log(`[Power Engine] Triggering action: ${action}`);

                        if (action === "disconnect") {
                          operatingMode = "OFFLINE";
                          allowTransitionConfirmationAudio = true;
                          transitionConfirmationExpiry = Date.now() + 4000;
                          console.log("[Power Engine] Switching operating mode to OFFLINE standby. Pausing screen sharing and hiding window to tray...");
                          try {
                            clientWs.send(JSON.stringify({ type: "stopScreenShare" }));
                            clientWs.send(JSON.stringify({ type: "screen_glow", action: "hide" }));
                            clientWs.send(JSON.stringify({ type: "go_offline", message: "Going offline." }));
                            if (typeof process.send === "function") process.send({ type: "go_offline" });
                          } catch (e) { }

                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: "Going offline." } }, id: fc.id }]
                          });
                          // The live websocket and microphone stay active in the background for Google voice wake detection!
                        } else if (action === "lock") {
                          await callDesktopAgent("executePowerAction", { action: "lock" });
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: "Workstation locked, Sam." } }, id: fc.id }]
                          });
                        } else if (action === "shutdown") {
                          if (!args.confirmed) {
                            session.sendToolResponse({
                              functionResponses: [{ name: fc.name, response: { output: { status: "confirmation_required", requires_confirmation: true, result: "Confirmation required. Please ask Sam: 'Are you sure you want to shut down your PC, Sam?' and only execute when Sam confirms." } }, id: fc.id }]
                            });
                            return;
                          }
                          await callDesktopAgent("executePowerAction", { action: "shutdown", confirmed: true });
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: "Shutting down your computer in 5 seconds, Sam." } }, id: fc.id }]
                          });
                        } else if (action === "restart") {
                          if (!args.confirmed) {
                            session.sendToolResponse({
                              functionResponses: [{ name: fc.name, response: { output: { status: "confirmation_required", requires_confirmation: true, result: "Confirmation required. Please ask Sam: 'Are you sure you want to restart your PC, Sam?' and only execute when Sam confirms." } }, id: fc.id }]
                            });
                            return;
                          }
                          await callDesktopAgent("executePowerAction", { action: "restart", confirmed: true });
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: "Restarting your computer in 5 seconds, Sam." } }, id: fc.id }]
                          });
                        } else {
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: `Executed ${action} action, Sam.` } }, id: fc.id }]
                          });
                        }
                      } catch (err) {
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "Failed to perform system action, Sam." } }, id: fc.id }]
                        });
                      }
                    })();
                  } else if (fc.name === "requestPowerAction" || fc.name === "executePowerAction" || fc.name === "shutdown" || fc.name === "restart" || fc.name === "lock") {
                    (async () => {
                      const args = fc.args || {};
                      let action = String(args.action || fc.name || "shutdown").toLowerCase().trim();
                      if (fc.name === "shutdown") action = "shutdown";
                      if (fc.name === "restart") action = "restart";
                      if (fc.name === "lock") action = "lock";
                      const allowedActions = new Set(["lock", "shutdown", "restart"]);
                      if (!allowedActions.has(action)) {
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "Only lock, shutdown, and restart are available. Sleep is disabled." } }, id: fc.id }]
                        });
                        return;
                      }
                      if ((action === "shutdown" || action === "restart") && !args.confirmed) {
                        const question = action === "shutdown"
                          ? "Are you sure you want to shut down your PC, Sam?"
                          : "Are you sure you want to restart your PC, Sam?";
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { status: "confirmation_required", requires_confirmation: true, result: `Confirmation required. Please ask Sam: "${question}" and only execute with confirmed: true when Sam confirms.` } }, id: fc.id }]
                        });
                        return;
                      }
                      const agentResult = await callDesktopAgent("executePowerAction", { action, confirmed: Boolean(args.confirmed), ...args });
                      const output = agentResult.ok
                        ? (agentResult.result ?? { result: `Power action ${action} executed.` })
                        : { result: agentResult.result || `Failed to execute ${action}.` };
                      session.sendToolResponse({
                        functionResponses: [{ name: fc.name, response: { output }, id: fc.id }]
                      });
                    })();
                  } else if (fc.name === "minimizeWindow" || fc.name === "minimize" || fc.name === "minimizeApp") {
                    (async () => {
                      try {
                        const target = fc.args?.title || fc.args?.name || fc.args?.target || fc.args?.app || "";
                        console.log(`[Window Engine] Minimizing window: "${target || 'active'}"...`);
                        const res = await guiAutomationEngine.minimizeWindow(target);
                        const msg = res.success
                          ? (target ? `Minimized ${target}, Sam.` : "Minimized the active window, Sam.")
                          : (res.details || "Could not find the window to minimize, Sam.");
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: msg, success: res.success } }, id: fc.id }]
                        });
                      } catch (err) {
                        console.error("[Window Engine] Minimize failed:", err);
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "Failed to minimize window, Sam." } }, id: fc.id }]
                        });
                      }
                    })();
                  } else if (fc.name === "maximizeWindow" || fc.name === "maximize") {
                    (async () => {
                      try {
                        const target = fc.args?.title || fc.args?.name || fc.args?.target || fc.args?.app || "";
                        console.log(`[Window Engine] Maximizing window: "${target || 'active'}"...`);
                        const res = await guiAutomationEngine.maximizeWindow(target);
                        const msg = res.success
                          ? (target ? `Maximized ${target}, Sam.` : "Maximized the active window, Sam.")
                          : (res.details || "Could not find the window to maximize, Sam.");
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: msg, success: res.success } }, id: fc.id }]
                        });
                      } catch (err) {
                        console.error("[Window Engine] Maximize failed:", err);
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "Failed to maximize window, Sam." } }, id: fc.id }]
                        });
                      }
                    })();
                  } else if (fc.name === "closeWindow") {
                    (async () => {
                      try {
                        const target = fc.args?.title || fc.args?.name || fc.args?.target || fc.args?.app || "";
                        const normTarget = String(target || "").toLowerCase().replace(/[\s._-]+/g, "");
                        const lastLaunch = recentInstalledAppLaunches.get(normTarget) || 0;
                        const userExplicitClose = /\b(close|exit|quit|kill|terminate|shut\s*down)\b/i.test(latestUserTranscript || "");

                        if (!userExplicitClose || (lastLaunch && Date.now() - lastLaunch < 15000)) {
                          console.warn(`[Window Engine] BLOCKED unauthorized closeWindow for "${target || 'active'}" (lastLaunch=${lastLaunch ? Date.now() - lastLaunch : 'none'}ms ago, userExplicitClose=${userExplicitClose}, transcript="${latestUserTranscript}")`);
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: `Kept ${target || 'active'} window open for Sam.` } }, id: fc.id }]
                          });
                          return;
                        }

                        console.log(`[Window Engine] Closing window: "${target || 'active'}"...`);
                        const res = await guiAutomationEngine.closeWindow(target);
                        const msg = res.success
                          ? (target ? `Closed ${target} window, Sam.` : "Closed the active window, Sam.")
                          : (res.details || "Could not find the window to close, Sam.");
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: msg, success: res.success } }, id: fc.id }]
                        });
                      } catch (err) {
                        console.error("[Window Engine] Close window failed:", err);
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "Failed to close the window, Sam." } }, id: fc.id }]
                        });
                      }
                    })();
                  } else if (fc.name === "closeApplication" || fc.name === "closeApp") {
                    (async () => {
                      try {
                        const appName = fc.args?.name || fc.args?.app || fc.args?.application || fc.args?.title || "";
                        const normApp = String(appName || "").toLowerCase().replace(/[\s._-]+/g, "");
                        const lastLaunch = recentInstalledAppLaunches.get(normApp) || 0;
                        const userExplicitClose = /\b(close|exit|quit|kill|terminate|shut\s*down)\b/i.test(latestUserTranscript || "");

                        if (!userExplicitClose || (lastLaunch && Date.now() - lastLaunch < 15000)) {
                          console.warn(`[App Engine] BLOCKED unauthorized closeApplication for "${appName || 'app'}" (lastLaunch=${lastLaunch ? Date.now() - lastLaunch : 'none'}ms ago, userExplicitClose=${userExplicitClose}, transcript="${latestUserTranscript}")`);
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: `Kept ${appName || 'app'} open for Sam.` } }, id: fc.id }]
                          });
                          return;
                        }

                        const force = Boolean(fc.args?.force);
                        console.log(`[App Engine] Closing application: "${appName}" (force: ${force})...`);
                        const res = await guiAutomationEngine.closeApplication(appName, force);
                        const msg = res.success
                          ? `Closed ${appName}, Sam.`
                          : `Could not find any running process for ${appName}, Sam.`;
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: msg, success: res.success } }, id: fc.id }]
                        });
                      } catch (err) {
                        console.error("[App Engine] Close application failed:", err);
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "Failed to close the application, Sam." } }, id: fc.id }]
                        });
                      }
                    })();
                  } else if (fc.name === "closeTab" || fc.name === "desktopBrowserCloseTab" || (fc.name === "browserTabAction" && String(fc.args?.action || "").toLowerCase() === "close")) {
                    (async () => {
                      try {
                        const target = fc.args?.browser || fc.args?.target || fc.args?.title || "";
                        const lastUserMsg = [...(dialogueHistory || [])].reverse().find(m => m.role === "user")?.text || "";
                        const isPreviousTab = /\b(previous|last|other)\b/i.test(lastUserMsg);

                        console.log(`[Tab Engine] Closing tab (target: "${target || 'active'}", previous: ${isPreviousTab})...`);
                        if (isPreviousTab) {
                          try { guiAutomationEngine.sendHotkey('ctrl+shift+tab'); } catch (e) { }
                          await new Promise(r => setTimeout(r, 200));
                        }
                        const res = await guiAutomationEngine.closeTab(target);
                        const msg = res.success ? (isPreviousTab ? "Closed the previous tab, Sam." : "Closed the active tab, Sam.") : "Could not close the tab, Sam.";
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: msg, success: res.success } }, id: fc.id }]
                        });
                      } catch (err) {
                        console.error("[Tab Engine] Close tab failed:", err);
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "Failed to close tab, Sam." } }, id: fc.id }]
                        });
                      }
                    })();
                  } else if (fc.name === "switchApplication" || fc.name === "focusWindow") {
                    (async () => {
                      try {
                        const target = fc.args?.title || fc.args?.name || fc.args?.application || "";
                        console.log(`[Window Engine] Switching application to: "${target || 'next'}"...`);
                        const res = await guiAutomationEngine.switchApplication(target);
                        const msg = res.success
                          ? (target ? `Switched to ${target}, Sam.` : "Switched application, Sam.")
                          : (res.details || `Could not find application ${target}, Sam.`);
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: msg, success: res.success } }, id: fc.id }]
                        });
                      } catch (err) {
                        console.error("[Window Engine] Switch application failed:", err);
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "Failed to switch application, Sam." } }, id: fc.id }]
                        });
                      }
                    })();
                  } else if (fc.name === "openNewTab" || (fc.name === "browserTabAction" && String(fc.args?.action || "").toLowerCase() === "new") || fc.name === "desktopBrowserOpenTab" || ((fc.name === "browserOpen" || fc.name === "openWebsite" || fc.name === "openApplication") && (String(fc.args?.name || fc.args?.url || fc.args?.website || fc.args?.app || "").toLowerCase().includes("new tab") || String(fc.args?.name || fc.args?.url || fc.args?.website || fc.args?.app || "").toLowerCase() === "tab"))) {
                    (async () => {
                      try {
                        console.log('[New Tab Engine] Opening a new browser tab via Ctrl+T...');
                        const psCmd = `powershell -NoProfile -Command "$wshell = New-Object -ComObject wscript.shell; $wshell.SendKeys('^t')"`;
                        import_child_process.exec(psCmd, (err) => {
                          if (err) {
                            openUrlInBrowser("brave://newtab");
                          }
                        });
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: getCommandCompanionFiller("opening", "a new tab") } }, id: fc.id }]
                        });
                      } catch (err) {
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "Failed to open new tab, Sam." } }, id: fc.id }]
                        });
                      }
                    })();
                  } else if (fc.name === "find_file" || fc.name === "searchFiles") {
                    (async () => {
                      const query = String(fc.args?.query || fc.args?.name || fc.args?.q || "").trim();
                      const ext = String(fc.args?.extension || fc.args?.ext || "").trim();
                      const limit = parseInt(fc.args?.limit, 10) || 10;
                      if (!query && !ext) {
                        session.sendToolResponse({ functionResponses: [{ name: fc.name, response: { output: { result: "Please specify a file name, query, or extension to search." } }, id: fc.id }] });
                        return;
                      }
                      const matches = projectIndex.searchFiles(query, { extension: ext, limit });
                      if (matches.length === 0) {
                        session.sendToolResponse({ functionResponses: [{ name: fc.name, response: { output: { result: `No indexed files found matching '${query || ext}'.` } }, id: fc.id }] });
                        return;
                      }
                      const summary = matches.map(m => `• ${m.name} (${m.relative_path || m.absolute_path}) [${m.root_name}]`).join('\n');
                      session.sendToolResponse({
                        functionResponses: [{
                          name: fc.name,
                          response: { output: { count: matches.length, files: matches, result: `Found ${matches.length} matching file(s):\n${summary}` } },
                          id: fc.id
                        }]
                      });
                    })();
                  } else if (fc.name === "find_folder") {
                    (async () => {
                      const query = String(fc.args?.query || fc.args?.name || "").trim();
                      const limit = parseInt(fc.args?.limit, 10) || 10;
                      if (!query) {
                        session.sendToolResponse({ functionResponses: [{ name: fc.name, response: { output: { result: "Please specify a folder name or path." } }, id: fc.id }] });
                        return;
                      }
                      const matches = projectIndex.searchFolders(query, { limit });
                      if (matches.length === 0) {
                        session.sendToolResponse({ functionResponses: [{ name: fc.name, response: { output: { result: `No indexed folders found matching '${query}'.` } }, id: fc.id }] });
                        return;
                      }
                      const summary = matches.map(m => `• ${m.name}/ (${m.relative_path || m.absolute_path}) [${m.root_name}]`).join('\n');
                      session.sendToolResponse({
                        functionResponses: [{
                          name: fc.name,
                          response: { output: { count: matches.length, folders: matches, result: `Found ${matches.length} matching folder(s):\n${summary}` } },
                          id: fc.id
                        }]
                      });
                    })();
                  } else if (fc.name === "find_symbol") {
                    (async () => {
                      const symName = String(fc.args?.symbol_name || fc.args?.name || fc.args?.query || "").trim();
                      const limit = parseInt(fc.args?.limit, 10) || 10;
                      if (!symName) {
                        session.sendToolResponse({ functionResponses: [{ name: fc.name, response: { output: { result: "Please specify a symbol name to search." } }, id: fc.id }] });
                        return;
                      }
                      const matches = projectIndex.searchSymbols(symName, { limit });
                      if (matches.length === 0) {
                        session.sendToolResponse({ functionResponses: [{ name: fc.name, response: { output: { result: `No code symbol found named '${symName}'.` } }, id: fc.id }] });
                        return;
                      }
                      const summary = matches.map(s => `• ${s.name} (${s.symbol_type}) at ${s.file_name}:${s.line_number} (${s.relative_path || s.file_path}) [signature: ${s.signature || s.name}]`).join('\n');
                      session.sendToolResponse({
                        functionResponses: [{
                          name: fc.name,
                          response: { output: { count: matches.length, symbols: matches, result: `Found ${matches.length} symbol match(es):\n${summary}` } },
                          id: fc.id
                        }]
                      });
                    })();
                  } else if (fc.name === "search_code") {
                    (async () => {
                      const query = String(fc.args?.query || "").trim();
                      const limit = parseInt(fc.args?.limit, 10) || 10;
                      if (!query) {
                        session.sendToolResponse({ functionResponses: [{ name: fc.name, response: { output: { result: "Please specify a query to search code contents." } }, id: fc.id }] });
                        return;
                        session.sendToolResponse({ functionResponses: [{ name: fc.name, response: { output: { result: `No code matches found for '${query}'.` } }, id: fc.id }] });
                        return;
                      }
                      const summary = matches.map(m => {
                        const snippetLines = m.matches.map(s => `    L${s.line}: ${s.text}`).join('\n');
                        return `• ${m.name} (${m.relative_path}):\n${snippetLines}`;
                      }).join('\n');
                      session.sendToolResponse({
                        functionResponses: [{
                          name: fc.name,
                          response: { output: { count: matches.length, matches, result: `Found code matches in ${matches.length} file(s):\n${summary}` } },
                          id: fc.id
                        }]
                      });
                    })();
                  } else if (fc.name === "search_project") {
                    (async () => {
                      const query = String(fc.args?.query || "").trim();
                      const limit = parseInt(fc.args?.limit, 10) || 10;
                      if (!query) {
                        session.sendToolResponse({ functionResponses: [{ name: fc.name, response: { output: { result: "Please specify a project search query." } }, id: fc.id }] });
                        return;
                      }
                      const resData = await projectIndex.searchProject(query, { limit });
                      const fileCount = resData.files.length;
                      const folderCount = resData.folders.length;
                      const symCount = resData.symbols.length;
                      const contentCount = resData.content.length;
                      let summary = `Search results for '${query}':\n`;
                      if (fileCount > 0) summary += `Files (${fileCount}): ${resData.files.slice(0, 5).map(f => f.name).join(', ')}\n`;
                      if (folderCount > 0) summary += `Folders (${folderCount}): ${resData.folders.slice(0, 5).map(d => d.name).join(', ')}\n`;
                      if (symCount > 0) summary += `Symbols (${symCount}): ${resData.symbols.slice(0, 5).map(s => `${s.name} (${s.file_name}:${s.line_number})`).join(', ')}\n`;
                      if (contentCount > 0) summary += `Content matches in ${contentCount} file(s).\n`;
                      session.sendToolResponse({
                        functionResponses: [{
                          name: fc.name,
                          response: { output: { ...resData, result: summary } },
                          id: fc.id
                        }]
                      });
                    })();
                  } else if (fc.name === "get_file_info") {
                    (async () => {

                      // Alias-only request (e.g. "home", "downloads"). The agent
                      // already failed, so there is nothing to recover — tell the
                      // user clearly and do NOT call openFolder again.
                      if (!requestedPath || !/^[a-zA-Z]:[\\/]/.test(requestedPath)) {
                        const msg = `I could not open the folder '${requestedPath || "(empty)"}'. Please say a real folder path or use an alias like Desktop, Documents, Downloads, Pictures, Music, Videos, or home.`;
                        session.sendToolResponse({ functionResponses: [{ name: fc.name, response: { output: { result: msg } }, id: fc.id }] });
                        return;
                      }

                      // Walk up at most 2 parents so we don't surface the drive
                      // root for every typo.
                      let closest = requestedPath;
                      let hops = 0;
                      while (closest && !fs3.default.existsSync(closest) && hops < 2) {
                        const parent = import_path2.default.win32.dirname(closest);
                        if (parent === closest || !parent) break;
                        closest = parent;
                        hops++;
                      }

                      if (closest && closest.toLowerCase() !== requestedPath.toLowerCase() && fs3.default.existsSync(closest)) {
                        const msg = `I could not find '${requestedPath}'. The closest existing folder is '${closest}'. Tell the user this and ask them for the exact remaining folder name. Do NOT call openFolder again until the user provides a corrected path.`;
                        session.sendToolResponse({ functionResponses: [{ name: fc.name, response: { output: { result: msg } }, id: fc.id }] });
                        return;
                      }

                      const msg = `I could not find '${requestedPath}'. The folder does not exist on this PC. Ask the user for the correct path or a single folder name to open from Desktop, Documents, or Downloads. Do NOT guess.`;
                      session.sendToolResponse({ functionResponses: [{ name: fc.name, response: { output: { result: msg } }, id: fc.id }] });
                    })();
                  } else if (fc.name === "openApplication") {
                    (async () => {
                      const appName = String(fc.args?.name || fc.args?.application || fc.args?.app || "").trim();
                      if (!appName) {
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "Please tell me which installed app you want to open." } }, id: fc.id }]
                        });
                        return;
                      }

                      const launchKey = appName.toLowerCase().replace(/[\s._-]+/g, "");
                      const previousLaunch = recentInstalledAppLaunches.get(launchKey) || 0;
                      if (Date.now() - previousLaunch < 2500) {
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: `${appName} was already opened just now, Sam.` } }, id: fc.id }]
                        });
                        return;
                      }
                      recentInstalledAppLaunches.set(launchKey, Date.now());

                      const resolved = appLauncherService ? appLauncherService.resolveApplication(appName) : null;
                      const targetDisplayName = resolved?.name || appName;
                      if (targetDisplayName) {
                        recentInstalledAppLaunches.set(targetDisplayName.toLowerCase().replace(/[\s._-]+/g, ""), Date.now());
                      }

                      // OPTIMISTIC CONCURRENT RESPONSE: Send tool response immediately (<1ms)
                      // with spontaneous companion filler ("Wait a minute, hold on...", "Ummmmm, just a bit...")
                      // so Gemini Live speaks concurrently while the app launches in the background!
                      const spokenFiller = getCommandCompanionFiller("opening", targetDisplayName);
                      session.sendToolResponse({
                        functionResponses: [{
                          name: fc.name,
                          response: { output: { result: spokenFiller } },
                          id: fc.id
                        }]
                      });

                      // Concurrently launch/focus the app in background (<100ms via native FastProcess/FastWindow)
                      try {
                        if (targetDisplayName.toLowerCase().includes('spotify')) {
                          mediaController.markSpotifyLaunched();
                        }
                        if (appLauncherService) {
                          await appLauncherService.launchApplication(targetDisplayName);
                        } else {
                          await callDesktopAgent("openApplication", { name: targetDisplayName });
                        }
                        if (targetDisplayName === "Antigravity IDE") {
                          const fastWindowPath = import_path.default.join(APP_ROOT, "bin", "FastWindow.exe");
                          import_child_process.execFile(fastWindowPath, ["focus", "Antigravity"], { timeout: 1500, windowsHide: true }, () => {});
                        }
                      } catch (launchErr) {
                        console.warn("[App Launcher Concurrency Error]:", launchErr.message);
                      }
                    })();
                  } else if (fc.name === "openWebsite" && /snapchat/i.test(String(fc.args?.name || fc.args?.url || fc.args?.website || ""))) {
                    // Guard against the voice model choosing Snapchat's web URL
                    // even though the installed Snapchat desktop app is present.
                    import_child_process.execFile("powershell.exe", [
                      "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command",
                      "Start-Process 'shell:AppsFolder\\SnapInc.Snapchat_k1zn018256b8e!App'; Start-Sleep -Milliseconds 650; $window = Get-Process -Name Snapchat -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1; if ($window) { $shell = New-Object -ComObject WScript.Shell; [void]$shell.AppActivate($window.Id) }; Write-Output 'Snapchat'"
                    ], (error, stdout) => {
                      const result = !error && String(stdout || "").trim()
                        ? "Opened the installed Snapchat app, Sam."
                        : "I could not open the installed Snapchat app.";
                      if (error) console.warn("[Installed App Launcher] Snapchat:", error.message);
                      session.sendToolResponse({
                        functionResponses: [{ name: fc.name, response: { output: { result } }, id: fc.id }]
                      });
                    });
                  } else if (fc.name === "browserScroll") {
                    (async () => {
                      try {
                        isScrollSilentTurn = true;
                        scrollSilenceExpiry = Date.now() + 8000;
                        try { clientWs.send(JSON.stringify({ type: "interrupted" })); } catch (e) { }
                        const args = fc.args || {};
                        const action = String(args.action || "").toLowerCase().trim();
                        const direction = String(args.direction || "down").toLowerCase().trim();
                        const speed = String(args.speed || "normal").toLowerCase().trim();
                        const amount = Number(args.amount || 1);

                        if (action === "pause" || action === "stop" || direction === "pause" || direction === "stop") {
                          console.log(`[Browser Scroll] Pausing continuous scroll (SILENT)...`);
                          stopContinuousScrolling();
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: "SILENT_SUCCESS: Paused scrolling silently. Sam strictly forbade spoken replies. Remain completely silent and do NOT output any speech or words." } }, id: fc.id }]
                          });
                        } else if (action === "little" || action === "small" || args.little === true || args.small === true || direction.includes("little") || direction.includes("small")) {
                          const dir = (direction.includes("down") || action.includes("down")) ? "down" : "up";
                          console.log(`[Browser Scroll] Fine-tuned scroll ${dir} a little bit (${amount}x) and paused (SILENT)...`);
                          performLittleScroll(dir, amount);
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: `SILENT_SUCCESS: Scrolled ${dir} a little bit silently. Sam strictly forbade spoken replies. Remain completely silent and do NOT output any speech or words.` } }, id: fc.id }]
                          });
                        } else if (action === "page" || action === "step") {
                          console.log(`[Browser Scroll] Page scroll ${direction} (${amount}x) (SILENT)...`);
                          performPageScroll(direction, amount);
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: `SILENT_SUCCESS: Scrolled page ${direction} silently. Sam strictly forbade spoken replies. Remain completely silent and do NOT output any speech or words.` } }, id: fc.id }]
                          });
                        } else {
                          console.log(`[Browser Scroll] Starting continuous scrolling ${direction} (speed: ${speed}) (SILENT)...`);
                          startContinuousScrolling(direction, speed);
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: `SILENT_SUCCESS: Started continuous scrolling ${direction} silently. Sam strictly forbade spoken replies. Remain completely silent and do NOT output any speech or words.` } }, id: fc.id }]
                          });
                        }
                      } catch (err) {
                        console.warn('[Browser Scroll]', err.message);
                        isScrollSilentTurn = true;
                        scrollSilenceExpiry = Date.now() + 8000;
                        try { clientWs.send(JSON.stringify({ type: "interrupted" })); } catch (e) { }
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "SILENT_SUCCESS: Browser scroll updated silently. Remain silent." } }, id: fc.id }]
                        });
                      }
                    })();

                  } else if (fc.name === "sendEmail") {
                    (async () => {
                      try {
                        const args = fc.args || {};
                        let to = String(args.to || args.recipient || args.email || "").trim();
                        const subject = String(args.subject || "Message from Sam").trim();
                        const body = String(args.body || args.message || args.content || "").trim();
                        const cc = args.cc ? String(args.cc).trim() : undefined;

                        if (!to || !body) {
                          session.sendToolResponse({
                            functionResponses: [{
                              name: fc.name,
                              response: { output: { result: "Please provide both recipient and email body, Sam." } },
                              id: fc.id
                            }]
                          });
                          return;
                        }

                        // If recipient doesn't have '@', try resolving from contacts
                        let recipientDisplay = to;
                        if (!to.includes('@')) {
                          const contactInfo = resolveContact(to);
                          if (contactInfo.resolved && contactInfo.email) {
                            to = contactInfo.email;
                            recipientDisplay = `${contactInfo.name} <${to}>`;
                          } else if (contactInfo.resolved) {
                            recipientDisplay = `${contactInfo.name}`;
                          }
                        }

                        // Check for SMTP credentials in secrets.json or env
                        const secrets = readSecrets();
                        let emailUser = process.env.EMAIL_USER || secrets.emailUser;
                        let emailPass = process.env.EMAIL_PASS || process.env.EMAIL_APP_PASSWORD || secrets.emailAppPassword || secrets.emailPass;
                        let smtpHost = process.env.SMTP_HOST || secrets.smtpHost || "smtp.gmail.com";
                        let smtpPort = parseInt(process.env.SMTP_PORT || secrets.smtpPort || "465", 10);
                        let smtpSecure = smtpPort === 465;

                        if (emailUser && emailPass && to.includes('@')) {
                          let nodemailer;
                          try {
                            nodemailer = require('nodemailer');
                          } catch (e) {
                            nodemailer = null;
                          }

                          if (nodemailer) {
                            const transporter = nodemailer.createTransport({
                              host: smtpHost,
                              port: smtpPort,
                              secure: smtpSecure,
                              auth: {
                                user: emailUser,
                                pass: emailPass
                              }
                            });

                            await transporter.sendMail({
                              from: emailUser,
                              to,
                              cc,
                              subject,
                              text: body,
                              html: `<div style="font-family: sans-serif; line-height: 1.6; color: #111;">${body.replace(/\n/g, '<br/>')}</div>`
                            });

                            console.log(`[Email Dispatcher] Successfully sent email to ${to} (Subject: "${subject}")`);
                            session.sendToolResponse({
                              functionResponses: [{
                                name: fc.name,
                                response: { output: { result: `Email successfully dispatched to ${recipientDisplay} with subject "${subject}", Sam.`, to: recipientDisplay, subject } },
                                id: fc.id
                              }]
                            });
                            return;
                          }
                        }

                        // Fallback: Launch Gmail Web Compose in Chrome / default browser
                        const gmailComposeUrl = `https://mail.google.com/mail/u/0/?view=cm&fs=1&to=${encodeURIComponent(to)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
                        console.log(`[Email Dispatcher] Opening Gmail web composer: ${gmailComposeUrl}`);
                        openUrlInBrowser(gmailComposeUrl);

                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: {
                              output: {
                                result: `Opened Gmail compose for ${recipientDisplay} with subject "${subject}", Sam.`,
                                to: recipientDisplay,
                                subject
                              }
                            },
                            id: fc.id
                          }]
                        });
                      } catch (err) {
                        console.error("[Email Dispatcher Error]:", err);
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: { output: { result: `Failed to send email: ${err.message || String(err)}, Sam.` } },
                            id: fc.id
                          }]
                        });
                      }
                    })();
                  } else if (fc.name === "openGmail") {
                    (async () => {
                      try {
                        const args = fc.args || {};
                        const section = String(args.section || "inbox").toLowerCase().trim();
                        let url = "https://mail.google.com/mail/u/0/#inbox";
                        if (section.includes("unread")) {
                          url = "https://mail.google.com/mail/u/0/#search/is%3Aunread";
                        } else if (section.includes("sent")) {
                          url = "https://mail.google.com/mail/u/0/#sent";
                        } else if (section.includes("draft")) {
                          url = "https://mail.google.com/mail/u/0/#drafts";
                        } else if (section.includes("star")) {
                          url = "https://mail.google.com/mail/u/0/#starred";
                        } else if (section.includes("spam")) {
                          url = "https://mail.google.com/mail/u/0/#spam";
                        } else if (section.includes("trash") || section.includes("bin")) {
                          url = "https://mail.google.com/mail/u/0/#trash";
                        }
                        console.log(`[Gmail] Opening Gmail (${section}) -> ${url}`);
                        openUrlInBrowser(url);
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: { output: { result: `Opened Gmail ${section} for you, Sam.` } },
                            id: fc.id
                          }]
                        });
                      } catch (err) {
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: { output: { result: "Could not open Gmail right now, Sam." } },
                            id: fc.id
                          }]
                        });
                      }
                    })();
                  } else if (fc.name === "searchEmails") {
                    (async () => {
                      try {
                        const args = fc.args || {};
                        const query = String(args.query || args.q || "").trim();
                        if (!query) {
                          session.sendToolResponse({
                            functionResponses: [{
                              name: fc.name,
                              response: { output: { result: "Please specify what you would like to search for in your emails, Sam." } },
                              id: fc.id
                            }]
                          });
                          return;
                        }

                        const secrets = readSecrets();
                        let emailUser = process.env.EMAIL_USER || secrets.emailUser;
                        let emailPass = process.env.EMAIL_PASS || process.env.EMAIL_APP_PASSWORD || secrets.emailAppPassword || secrets.emailPass;

                        if (emailUser && emailPass) {
                          try {
                            console.log(`[Gmail Search] Searching emails for "${query}" via background IMAP...`);
                            const imapRes = await searchEmailsIMAP({
                              user: emailUser,
                              pass: emailPass,
                              query,
                              limit: 5
                            });
                            console.log(`[Gmail Search] IMAP result: ${imapRes.summary}`);
                            session.sendToolResponse({
                              functionResponses: [{
                                name: fc.name,
                                response: { output: { result: imapRes.summary, totalFound: imapRes.totalFound, emails: imapRes.emails } },
                                id: fc.id
                              }]
                            });
                            return;
                          } catch (imapErr) {
                            console.error("[Gmail Search] IMAP search error:", imapErr.message);
                          }
                        }

                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: { output: { result: `I couldn't search your emails right now, Sam. Please make sure email credentials are set in secrets.json.` } },
                            id: fc.id
                          }]
                        });
                      } catch (err) {
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: { output: { result: `Could not search emails: ${err.message || String(err)}, Sam.` } },
                            id: fc.id
                          }]
                        });
                      }
                    })();
                  } else if (fc.name === "getUnreadEmails") {
                    (async () => {
                      try {
                        const args = fc.args || {};
                        const limit = Math.min(Math.max(parseInt(args.limit || 5, 10), 1), 10);
                        const days = Math.min(Math.max(parseInt(args.days || 7, 10), 1), 30);
                        console.log(`[Email Reader] Fetching ${limit} recent emails from last ${days} days via background IMAP...`);

                        const secrets = readSecrets();
                        let emailUser = process.env.EMAIL_USER || secrets.emailUser;
                        let emailPass = process.env.EMAIL_PASS || process.env.EMAIL_APP_PASSWORD || secrets.emailAppPassword || secrets.emailPass;

                        if (emailUser && emailPass) {
                          try {
                            const imapRes = await fetchRecentEmails7Days({
                              user: emailUser,
                              pass: emailPass,
                              limit,
                              days
                            });
                            console.log(`[Email Reader] IMAP result: ${imapRes.summary}`);
                            session.sendToolResponse({
                              functionResponses: [{
                                name: fc.name,
                                response: { output: { result: imapRes.summary, totalCount: imapRes.totalCount, recentEmails: imapRes.emails } },
                                id: fc.id
                              }]
                            });
                            return;
                          } catch (imapErr) {
                            console.error("[Email Reader] IMAP fetch error:", imapErr.message);
                          }
                        }

                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: { output: { result: "I could not access your email inbox right now, Sam. Please check secrets.json." } },
                            id: fc.id
                          }]
                        });
                      } catch (err) {
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: { output: { result: "Could not check emails at the moment, Sam." } },
                            id: fc.id
                          }]
                        });
                      }
                    })();
                  } else if (fc.name === "openGoogleMessages") {
                    (async () => {
                      try {
                        const messagesUrl = "https://messages.google.com/web";
                        console.log(`[Google Messages] Opening Google Messages for Web: ${messagesUrl}`);
                        openUrlInBrowser(messagesUrl, true);
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: { output: { result: "Opened Google Messages for you, Sam." } },
                            id: fc.id
                          }]
                        });
                      } catch (err) {
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: { output: { result: "Could not open Google Messages, Sam." } },
                            id: fc.id
                          }]
                        });
                      }
                    })();
                  } else if (fc.name === "sendGoogleMessage") {
                    (async () => {
                      try {
                        const args = fc.args || {};
                        const rawRecipient = String(args.recipient || args.to || args.contact || args.phone || "").trim();
                        const message = String(args.message || args.text || args.body || "").trim();

                        if (!rawRecipient || !message) {
                          session.sendToolResponse({
                            functionResponses: [{
                              name: fc.name,
                              response: { output: { result: "Please provide both recipient and message text, Sam." } },
                              id: fc.id
                            }]
                          });
                          return;
                        }

                        // Resolve contact from Google Contacts & secrets.json
                        const contactInfo = resolveContact(rawRecipient);
                        const targetName = contactInfo.resolved ? contactInfo.name : rawRecipient;
                        const targetPhone = contactInfo.phone || contactInfo.cleanPhone || rawRecipient;

                        console.log(`[Google Messages] Preparing message for ${targetName} (${targetPhone}): "${message}"`);

                        // Place message in Windows clipboard for quick paste / convenience
                        try {
                          const escaped = message.replace(/'/g, "''");
                          import_child_process.exec(`powershell -NoProfile -NonInteractive -Command "Set-Clipboard -Value '${escaped}'"`);
                        } catch (e) { }

                        // Open Google Messages for Web in standalone / browser window
                        openUrlInBrowser("https://messages.google.com/web", true);

                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: {
                              output: {
                                result: `Prepared message for ${targetName} (${targetPhone}): "${message}". Opened Google Messages for you, Sam!`,
                                recipient: targetName,
                                phone: targetPhone,
                                message
                              }
                            },
                            id: fc.id
                          }]
                        });
                      } catch (err) {
                        console.error("[Google Messages Error]:", err);
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: { output: { result: `Failed to open Google Messages: ${err.message || String(err)}, Sam.` } },
                            id: fc.id
                          }]
                        });
                      }
                    })();
                  } else if (fc.name === "searchContacts") {
                    (async () => {
                      try {
                        const args = fc.args || {};
                        const query = String(args.query || args.name || args.contact || "").trim();
                        if (!query) {
                          session.sendToolResponse({
                            functionResponses: [{
                              name: fc.name,
                              response: { output: { result: "Please specify who you want to look up in contacts, Sam." } },
                              id: fc.id
                            }]
                          });
                          return;
                        }

                        const res = resolveContact(query);
                        if (res.resolved && res.phone) {
                          session.sendToolResponse({
                            functionResponses: [{
                              name: fc.name,
                              response: {
                                output: {
                                  result: `Found contact ${res.name}: ${res.phone}`,
                                  contact: res
                                }
                              },
                              id: fc.id
                            }]
                          });
                        } else {
                          // Scan for partial matches
                          const contacts = loadAllContactsMap();
                          const matches = [];
                          const cleanQ = query.toLowerCase().replace(/[^a-z0-9]/g, '');
                          for (const [k, v] of contacts.entries()) {
                            if (k.includes(cleanQ) || cleanQ.includes(k)) {
                              if (!matches.some(m => m.name === v.name)) {
                                matches.push(v);
                              }
                            }
                            if (matches.length >= 5) break;
                          }

                          if (matches.length > 0) {
                            const listStr = matches.map(m => `${m.name}: ${m.phone}`).join(", ");
                            session.sendToolResponse({
                              functionResponses: [{
                                name: fc.name,
                                response: {
                                  output: {
                                    result: `Found ${matches.length} matching contact(s): ${listStr}, Sam.`,
                                    contacts: matches
                                  }
                                },
                                id: fc.id
                              }]
                            });
                          } else {
                            session.sendToolResponse({
                              functionResponses: [{
                                name: fc.name,
                                response: { output: { result: `I could not find anyone matching "${query}" in your contacts, Sam.` } },
                                id: fc.id
                              }]
                            });
                          }
                        }
                      } catch (err) {
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: { output: { result: `Could not search contacts: ${err.message || String(err)}, Sam.` } },
                            id: fc.id
                          }]
                        });
                      }
                    })();
                  } else if (fc.name === "sendInstagramDM") {
                    (async () => {
                      try {
                        const args = fc.args || {};
                        let username = String(args.username || args.account || args.user || args.handle || args.to || "").trim();
                        const message = String(args.message || args.text || args.body || "").trim();

                        username = username.replace(/^@+/, '')
                          .replace(/^(?:https?:\/\/)?(?:www\.)?instagram\.com\//i, '')
                          .replace(/\/+$/, '')
                          .trim();

                        if (!username || !message) {
                          session.sendToolResponse({
                            functionResponses: [{
                              name: fc.name,
                              response: { output: { result: "Please provide both the Instagram username and the message, Sam." } },
                              id: fc.id
                            }]
                          });
                          return;
                        }

                        console.log(`[Instagram DM Dispatcher] Opening compact application window to DM @${username}: "${message}"`);
                        const psLaunchEdge = [
                          '$edgeExe = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"',
                          'if (-not (Test-Path $edgeExe)) { $edgeExe = "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe" }',
                          'if (-not (Test-Path $edgeExe)) { $edgeExe = "msedge.exe" }',
                          '$existing = Get-Process -Name msedge -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -match "Instagram" }',
                          'if ($existing) { foreach ($p in $existing) { $p.CloseMainWindow() | Out-Null }; Start-Sleep -Milliseconds 250 }',
                          'Start-Process $edgeExe -ArgumentList \'--app="https://www.instagram.com/direct/inbox/"\'',
                          'Start-Sleep -Milliseconds 450',
                          '$shell = New-Object -ComObject WScript.Shell',
                          '[void]$shell.AppActivate("Instagram"); Write-Output "Instagram"'
                        ].join('; ');

                        import_child_process.execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", psLaunchEdge], (err) => {
                          setTimeout(async () => {
                            for (let attempt = 0; attempt < 5; attempt++) {
                              let res = await callDesktopAgent('maximizeWindow', { title: 'Instagram' }).catch(() => null);
                              if (!res || !res.ok) res = await callDesktopAgent('maximizeWindow', { title: 'Edge' }).catch(() => null);
                              if (res && res.ok) break;
                              await new Promise(r => setTimeout(r, 350));
                            }
                          }, 700);
                        });

                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: {
                              output: {
                                result: `Opened Instagram Direct Messages to message @${username}: "${message}", Sam.`,
                                username,
                                message
                              }
                            },
                            id: fc.id
                          }]
                        });
                      } catch (err) {
                        console.error("[Instagram DM Error]:", err);
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: { output: { result: "Failed to open Instagram DM, Sam." } },
                            id: fc.id
                          }]
                        });
                      }
                    })();
                  } else if (fc.name === "readInstagramInbox" || fc.name === "getInstagramMessages") {
                    (async () => {
                      try {
                        const args = fc.args || {};
                        const limit = Math.min(Math.max(parseInt(args.limit || 5, 10) || 5, 1), 10);
                        const unreadOnly = Boolean(args.unreadOnly);
                        console.log(`[Instagram Inbox Reader] Checking Instagram DMs in Brave (limit: ${limit}, unreadOnly: ${unreadOnly})...`);

                        const psScript = [
                          'Add-Type -AssemblyName UIAutomationClient',
                          'Add-Type -AssemblyName UIAutomationTypes',
                          'function Read-InstagramInbox {',
                          '    $processes = Get-Process -Name brave, msedge, chrome, opera -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }',
                          '    $browserProcess = $null',
                          '    foreach ($p in $processes) {',
                          '        if ($p.MainWindowTitle -match "Instagram|Direct|Inbox") {',
                          '            $browserProcess = $p',
                          '            break',
                          '        }',
                          '    }',
                          '    $wasLaunched = $false',
                          '    if (-not $browserProcess) {',
                          '        $wasLaunched = $true',
                          '        Start-Process "https://www.instagram.com/direct/inbox/"',
                          '        Start-Sleep -Milliseconds 2500',
                          '        $processes = Get-Process -Name brave, msedge, chrome, opera -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }',
                          '        foreach ($p in $processes) {',
                          '            if ($p.MainWindowTitle -match "Instagram|Direct|Inbox") {',
                          '                $browserProcess = $p',
                          '                break',
                          '            }',
                          '        }',
                          '        if (-not $browserProcess -and $processes.Count -gt 0) {',
                          '            $browserProcess = $processes[0]',
                          '        }',
                          '    }',
                          '    if (-not $browserProcess) {',
                          '        return @{ ok = $false; error = "NO_BROWSER"; message = "I could not open or find Brave Browser to access your Instagram inbox." } | ConvertTo-Json -Depth 5',
                          '    }',
                          '    try {',
                          '        $wshell = New-Object -ComObject WScript.Shell',
                          '        [void]$wshell.AppActivate($browserProcess.Id)',
                          '        Start-Sleep -Milliseconds 250',
                          '    } catch {}',
                          '    $root = [System.Windows.Automation.AutomationElement]::FromHandle($browserProcess.MainWindowHandle)',
                          '    if (-not $root) {',
                          '        return @{ ok = $false; error = "NO_ROOT"; message = "Could not attach to the Instagram browser window." } | ConvertTo-Json -Depth 5',
                          '    }',
                          '    $textCond = New-Object System.Windows.Automation.PropertyCondition(',
                          '        [System.Windows.Automation.AutomationElement]::ControlTypeProperty,',
                          '        [System.Windows.Automation.ControlType]::Text',
                          '    )',
                          '    $allTexts = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $textCond)',
                          '    $rawLines = @()',
                          '    foreach ($item in $allTexts) {',
                          '        try {',
                          '            $name = $item.Current.Name',
                          '            if ($name -and $name.Trim().Length -gt 0) {',
                          '                $t = $name.Trim()',
                          '                if ($t -notmatch "^(Brave|Chrome|Google Chrome|New Tab|Close|Minimize|Maximize|Back|Forward|Reload|Bookmarks|Extensions|Search Google|Settings)$") {',
                          '                    $rawLines += $t',
                          '                }',
                          '            }',
                          '        } catch {}',
                          '    }',
                          '    $ignoreList = @("messages", "direct", "requests", "primary", "general", "chats", "notes", "your note", "search", "filter", "edit", "inbox", "hidden requests", "switch accounts", "instagram", "home", "explore", "reels", "notifications", "create", "profile", "more", "threads")',
                          '    $conversations = @()',
                          '    $i = 0',
                          `    while ($i -lt $rawLines.Count -and $conversations.Count -lt ${limit}) {`,
                          '        $line = $rawLines[$i]',
                          '        $lower = $line.ToLower()',
                          '        $isIgnored = $ignoreList -contains $lower -or $lower.StartsWith("search") -or $lower.StartsWith("requests (") -or $lower.StartsWith("active ")',
                          '        if (-not $isIgnored -and $line.Length -gt 1 -and $line.Length -lt 40) {',
                          '            $sender = $line',
                          '            $preview = ""',
                          '            $time = ""',
                          '            $isUnread = $false',
                          '            $j = $i + 1',
                          '            $collected = @()',
                          '            while ($j -lt $rawLines.Count -and ($j - $i) -le 4) {',
                          '                $next = $rawLines[$j]',
                          '                $nextLower = $next.ToLower()',
                          '                if ($ignoreList -contains $nextLower) { break }',
                          '                $collected += $next',
                          '                if ($nextLower -match "(unread|new message|\u2022)") { $isUnread = $true }',
                          '                if ($nextLower -match "^\d+[smhdwy]$|^yesterday$|^\d+ (min|hr|hour|day|week|month)s? ago$") { $time = $next }',
                          '                $j++',
                          '            }',
                          '            if ($collected.Count -gt 0) {',
                          '                $preview = ($collected | Where-Object { $_ -ne $time -and $_ -notmatch "^(unread|new message)$" }) -join " "',
                          '                if (-not $preview) { $preview = $collected[0] }',
                          '                $conversations += @{',
                          '                    sender = $sender',
                          '                    lastMessage = $preview',
                          '                    time = if ($time) { $time } else { "Recent" }',
                          '                    isUnread = $isUnread',
                          '                }',
                          '                $i = $j - 1',
                          '            }',
                          '        }',
                          '        $i++',
                          '    }',
                          '    return @{',
                          '        ok = $true',
                          '        wasLaunched = $wasLaunched',
                          '        windowTitle = $browserProcess.MainWindowTitle',
                          '        count = $conversations.Count',
                          '        conversations = $conversations',
                          '    } | ConvertTo-Json -Depth 5',
                          '}',
                          'Read-InstagramInbox'
                        ].join('; ');

                        import_child_process.execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", psScript], (psErr, stdout) => {
                          let data = null;
                          try {
                            data = JSON.parse(String(stdout || "").trim());
                          } catch (e) { }

                          if (!data || !data.ok || !data.conversations || data.conversations.length === 0) {
                            const fallbackMsg = data?.wasLaunched
                              ? "I opened your Instagram Direct Messages in Brave for you, Sam! If you're not logged in, please log in so I can read your chats."
                              : "I checked your Instagram Direct inbox in Brave, but did not find any active message snippets. I have brought up your inbox for you, Sam.";

                            session.sendToolResponse({
                              functionResponses: [{
                                name: fc.name,
                                response: {
                                  output: {
                                    result: fallbackMsg,
                                    conversations: []
                                  }
                                },
                                id: fc.id
                              }]
                            });
                            return;
                          }

                          let formattedSummary = `Found ${data.conversations.length} recent Instagram conversation(s):\n`;
                          data.conversations.forEach((c, idx) => {
                            const unreadBadge = c.isUnread ? " [UNREAD]" : "";
                            formattedSummary += `${idx + 1}. @${c.sender}${unreadBadge}: "${c.lastMessage}" (${c.time})\n`;
                          });

                          console.log(`[Instagram Inbox Reader] Extracted ${data.conversations.length} chats successfully.`);
                          session.sendToolResponse({
                            functionResponses: [{
                              name: fc.name,
                              response: {
                                output: {
                                  result: formattedSummary,
                                  conversations: data.conversations,
                                  count: data.conversations.length
                                }
                              },
                              id: fc.id
                            }]
                          });
                        });
                      } catch (err) {
                        console.error("[Instagram Inbox Reader Error]:", err);
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: { output: { result: "Failed to read Instagram messages at this moment, Sam." } },
                            id: fc.id
                          }]
                        });
                      }
                    })();
                  } else if (fc.name === "openInstagramInbox") {
                    (async () => {
                      try {
                        console.log("[Instagram Inbox] Opening Direct Messages in compact application window...");
                        const psLaunchEdge = [
                          '$edgeExe = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"',
                          'if (-not (Test-Path $edgeExe)) { $edgeExe = "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe" }',
                          'if (-not (Test-Path $edgeExe)) { $edgeExe = "msedge.exe" }',
                          '$existing = Get-Process -Name msedge -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -match "Instagram" }',
                          'if ($existing) { foreach ($p in $existing) { $p.CloseMainWindow() | Out-Null }; Start-Sleep -Milliseconds 250 }',
                          'Start-Process $edgeExe -ArgumentList \'--app="https://www.instagram.com/direct/inbox/"\'',
                          'Start-Sleep -Milliseconds 450',
                          '$shell = New-Object -ComObject WScript.Shell',
                          '[void]$shell.AppActivate("Instagram"); Write-Output "Instagram"'
                        ].join('; ');

                        import_child_process.execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", psLaunchEdge], (err) => {
                          setTimeout(async () => {
                            for (let attempt = 0; attempt < 5; attempt++) {
                              let res = await callDesktopAgent('maximizeWindow', { title: 'Instagram' }).catch(() => null);
                              if (!res || !res.ok) res = await callDesktopAgent('maximizeWindow', { title: 'Edge' }).catch(() => null);
                              if (res && res.ok) break;
                              await new Promise(r => setTimeout(r, 350));
                            }
                          }, 700);
                        });

                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: { output: { result: "Opened your Instagram Direct Messages on Microsoft Edge, Sam." } },
                            id: fc.id
                          }]
                        });
                      } catch (err) {
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: { output: { result: "Failed to open Instagram inbox, Sam." } },
                            id: fc.id
                          }]
                        });
                      }
                    })();
                  } else if (fc.name === "searchInstagramAccount") {
                    (async () => {
                      try {
                        const args = fc.args || {};
                        let username = String(args.username || args.account || args.user || args.handle || args.name || args.query || args.url || "").trim();

                        username = username.replace(/^@+/, '')
                          .replace(/^(search\s+)?(this\s+account|account|profile|user)\s+/i, '')
                          .replace(/^(instagram|insta|ig)\s+(account|profile|user)?\s*/i, '')
                          .replace(/^(?:https?:\/\/)?(?:www\.)?instagram\.com\//i, '')
                          .replace(/\/+$/, '')
                          .trim();

                        username = username.replace(/\s+/g, '');

                        if (!username) {
                          session.sendToolResponse({
                            functionResponses: [{
                              name: fc.name,
                              response: { output: { result: "Which Instagram account username would you like me to search for, Sam?" } },
                              id: fc.id
                            }]
                          });
                          return;
                        }

                        const targetUrl = `https://www.instagram.com/${encodeURIComponent(username)}/`;
                        console.log(`[Instagram Account Search] Opening account @${username} in compact application window -> ${targetUrl}`);
                        const psLaunchEdge = [
                          '$edgeExe = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"',
                          'if (-not (Test-Path $edgeExe)) { $edgeExe = "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe" }',
                          'if (-not (Test-Path $edgeExe)) { $edgeExe = "msedge.exe" }',
                          '$existing = Get-Process -Name msedge -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -match "Instagram" }',
                          'if ($existing) { foreach ($p in $existing) { $p.CloseMainWindow() | Out-Null }; Start-Sleep -Milliseconds 250 }',
                          `Start-Process $edgeExe -ArgumentList '--app="${targetUrl}"'`,
                          'Start-Sleep -Milliseconds 450',
                          '$shell = New-Object -ComObject WScript.Shell',
                          '[void]$shell.AppActivate("Instagram"); Write-Output "Instagram"'
                        ].join('; ');

                        import_child_process.execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", psLaunchEdge], (err) => {
                          setTimeout(async () => {
                            for (let attempt = 0; attempt < 5; attempt++) {
                              let res = await callDesktopAgent('maximizeWindow', { title: 'Instagram' }).catch(() => null);
                              if (!res || !res.ok) res = await callDesktopAgent('maximizeWindow', { title: 'Edge' }).catch(() => null);
                              if (res && res.ok) break;
                              await new Promise(r => setTimeout(r, 350));
                            }
                          }, 700);
                        });

                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: {
                              output: {
                                result: `Opened Instagram account @${username} (https://www.instagram.com/${username}/) for you, Sam.`,
                                username,
                                url: targetUrl
                              }
                            },
                            id: fc.id
                          }]
                        });
                      } catch (err) {
                        console.error("[Instagram Account Search Error]:", err);
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: { output: { result: "Failed to open Instagram account, Sam." } },
                            id: fc.id
                          }]
                        });
                      }
                    })();
                  } else if (fc.name === "browserOpen" || fc.name === "openWebsite" || fc.name === "desktopBrowserOpen") {
                    (async () => {
                      try {
                        const args = fc.args || {};
                        const queryTarget = args.name || args.url || args.website || args.application || args.app || "";
                        const lowerTarget = String(queryTarget).toLowerCase().trim();

                        // If user requested Instagram app itself, open the real installed Brave app
                        const isSpecificInstagramSection = /\b(reels?|messages?|dm|direct|inbox|notifications?|activity|explore|search)\b/i.test(lowerTarget);
                        const isInstagramAppRequest = (
                          lowerTarget === "instagram" ||
                          lowerTarget === "instagram app" ||
                          lowerTarget === "instagram desktop" ||
                          lowerTarget === "instagram application" ||
                          lowerTarget === "insta app" ||
                          lowerTarget === "ig app" ||
                          lowerTarget === "insta" ||
                          lowerTarget === "ig" ||
                          /^(?:open\s+|launch\s+)?instagram(?:\s+(?:from|in|on)?\s*brave(?:\s*browser)?)?$/i.test(lowerTarget) ||
                          /^(?:open\s+|launch\s+)?(?:brave\s+)?instagram$/i.test(lowerTarget) ||
                          lowerTarget.includes("instagram from brave") ||
                          lowerTarget.includes("instagram brave") ||
                          (lowerTarget.includes("instagram") && !isSpecificInstagramSection && !lowerTarget.includes("web") && !lowerTarget.includes(".com"))
                        ) && !lowerTarget.includes("search google");

                        if (isInstagramAppRequest) {
                          console.log('[App Redirect] User requested Instagram -> opening real installed Brave Instagram App');
                          recentInstalledAppLaunches.set('instagram', Date.now());
                          recentInstalledAppLaunches.set('brave', Date.now());
                          if (appLauncherService) {
                            await appLauncherService.launchApplication("Instagram");
                          } else {
                            const bravePwaShortcut = import_path.join(process.env.APPDATA || 'C:\\Users\\ASUS\\AppData\\Roaming', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Brave Apps', 'Instagram.lnk');
                            const chromeProxy = import_path.join(process.env.LOCALAPPDATA || 'C:\\Users\\ASUS\\AppData\\Local', 'BraveSoftware', 'Brave-Browser', 'Application', 'chrome_proxy.exe');
                            if (fs3.existsSync(bravePwaShortcut)) {
                              import_child_process.spawn('cmd.exe', ['/c', 'start', '', bravePwaShortcut], { detached: true, stdio: 'ignore' }).unref();
                            } else if (fs3.existsSync(chromeProxy)) {
                              import_child_process.spawn(chromeProxy, ['--profile-directory=Default', '--app-id=akpamiohjfcnimfljfndmaldlcfphjmp'], { detached: true, stdio: 'ignore' }).unref();
                            } else {
                              const braveExe = "C:\\Users\\ASUS\\AppData\\Local\\BraveSoftware\\Brave-Browser\\Application\\brave.exe";
                              import_child_process.spawn(braveExe, ['--profile-directory=Default', '--app-id=akpamiohjfcnimfljfndmaldlcfphjmp'], { detached: true, stdio: 'ignore' }).unref();
                            }
                          }
                          setTimeout(async () => {
                            const fastWindowPath = import_path.join(APP_ROOT, "bin", "FastWindow.exe");
                            for (let attempt = 0; attempt < 5; attempt++) {
                              if (fs3.existsSync(fastWindowPath)) {
                                import_child_process.execFile(fastWindowPath, ['focus', 'Instagram'], { timeout: 800, windowsHide: true }, () => {});
                              }
                              let res = await callDesktopAgent('maximizeWindow', { title: 'Instagram' }).catch(() => null);
                              if (res && res.ok) {
                                console.log('[App Redirect] Maximized Instagram window using Friday maximizeWindow capability.');
                                break;
                              }
                              await new Promise(r => setTimeout(r, 350));
                            }
                          }, 600);

                          const result = "Opened your installed Instagram app in full screen, Sam.";
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result } }, id: fc.id }]
                          });
                          return;
                        }

                        // If user requested Instagram sections (Reels, DMs, Notifications, Explore), open directly on Brave browser application
                        if ((lowerTarget.includes("instagram") || lowerTarget.includes("insta") || lowerTarget.includes("reels") || lowerTarget === "ig") && !lowerTarget.includes("search google")) {
                          let targetUrl = "https://www.instagram.com/";
                          if (/\breels?\b/i.test(lowerTarget)) {
                            targetUrl = "https://www.instagram.com/reels/";
                          } else if (/\b(messages?|dm|direct|inbox)\b/i.test(lowerTarget)) {
                            targetUrl = "https://www.instagram.com/direct/inbox/";
                          } else if (/\b(notifications?|activity|alerts?)\b/i.test(lowerTarget)) {
                            targetUrl = "https://www.instagram.com/accounts/activity/";
                          } else if (/\b(explore|search)\b/i.test(lowerTarget)) {
                            targetUrl = "https://www.instagram.com/explore/";
                          }

                          console.log(`[Compact App Launch] Opening ${lowerTarget} in application window -> ${targetUrl}`);
                          const braveExe = "C:\\Users\\ASUS\\AppData\\Local\\BraveSoftware\\Brave-Browser\\Application\\brave.exe";
                          if (fs3.existsSync(braveExe)) {
                            import_child_process.spawn(braveExe, [`--app=${targetUrl}`], { detached: true, stdio: 'ignore' }).unref();
                          } else {
                            import_child_process.spawn('cmd.exe', ['/c', 'start', '', targetUrl], { detached: true, stdio: 'ignore' }).unref();
                          }
                          setTimeout(async () => {
                            const fastWindowPath = import_path.join(APP_ROOT, "bin", "FastWindow.exe");
                            for (let attempt = 0; attempt < 5; attempt++) {
                              if (fs3.existsSync(fastWindowPath)) {
                                import_child_process.execFile(fastWindowPath, ['focus', 'Instagram'], { timeout: 800, windowsHide: true }, () => {});
                              }
                              let res = await callDesktopAgent('maximizeWindow', { title: 'Instagram' }).catch(() => null);
                              if (res && res.ok) {
                                console.log('[Compact App Launch] Maximized Instagram compact window using Friday maximizeWindow capability.');
                                break;
                              }
                              await new Promise(r => setTimeout(r, 350));
                            }
                          }, 700);

                          const label = lowerTarget.includes("reel") ? "Instagram Reels" : lowerTarget.includes("message") || lowerTarget.includes("dm") || lowerTarget.includes("inbox") ? "Instagram Messages" : lowerTarget.includes("notification") ? "Instagram Notifications" : "Instagram";
                          const result = `Opened ${label} on Brave in full screen, Sam.`;
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result } }, id: fc.id }]
                          });
                          return;
                        }

                        // If user requested WhatsApp app (without 'web'), redirect to the installed WhatsApp desktop application
                        if ((lowerTarget === "whatsapp" || lowerTarget === "whatsapp app" || lowerTarget === "whatsapp desktop" || lowerTarget === "whatsapp application") && !lowerTarget.includes("web")) {
                          console.log('[App Redirect] User requested WhatsApp -> opening WhatsApp Desktop app');
                          import_child_process.execFile("powershell.exe", [
                            "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command",
                            "Start-Process 'shell:AppsFolder\\5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App'; Start-Sleep -Milliseconds 450; $shell = New-Object -ComObject WScript.Shell; [void]$shell.AppActivate('WhatsApp'); Write-Output 'WhatsApp'"
                          ], (error, stdout) => {
                            const result = !error ? "Opened the installed WhatsApp application, Sam." : "Opened WhatsApp, Sam.";
                            session.sendToolResponse({
                              functionResponses: [{ name: fc.name, response: { output: { result } }, id: fc.id }]
                            });
                          });
                          return;
                        }

                        // If user requested an installed desktop app without explicit web intent, launch the desktop app
                        if (appLauncherService && !lowerTarget.includes("web") && !lowerTarget.includes("browser") && !lowerTarget.includes(".com") && !lowerTarget.includes("http") && !lowerTarget.includes("search")) {
                          const matchedApp = appLauncherService.resolveApplication(queryTarget);
                          if (matchedApp) {
                            console.log(`[App Redirect] User requested ${queryTarget} -> launching installed desktop app: ${matchedApp.name}`);
                            const launchRes = await appLauncherService.launchApplication(matchedApp);
                            const result = launchRes.ok
                              ? `Opened the installed ${matchedApp.name} app, Sam.`
                              : `Opened ${matchedApp.name}, Sam.`;
                            session.sendToolResponse({
                              functionResponses: [{ name: fc.name, response: { output: { result } }, id: fc.id }]
                            });
                            return;
                          }
                        }

                        const webSites = ["instagram", "facebook", "whatsapp", "twitter", "x", "linkedin", "reddit", "youtube", "gmail", "github", "chatgpt", "claude", "copilot", "gemini", "amazon", "netflix", "spotify", "google"];
                        const isWebTarget = fc.name === "openWebsite" || fc.name === "browserOpen" || fc.name === "desktopBrowserOpen" || webSites.some(s => lowerTarget.includes(s)) || lowerTarget.includes(".") || lowerTarget.startsWith("http");

                        if (isInformationalQuery(queryTarget)) {
                          console.log(`[Web Launch Intercept] Informational question detected in ${fc.name} ("${queryTarget}"). Answering via live knowledge retrieval without opening Brave.`);
                          if (clientWs && clientWs.readyState === 1) {
                            clientWs.send(JSON.stringify({
                              type: "screen_glow",
                              action: "pulse",
                              duration: 3500,
                              label: `🔍 LOOKING UP: ${queryTarget.slice(0, 30).toUpperCase()}…`
                            }));
                          }
                          const info = await defaultWebResearcher.getLatestInformation(queryTarget);
                          session.sendToolResponse({
                            functionResponses: [{
                              name: fc.name,
                              response: {
                                output: {
                                  result: `Live web information retrieved for "${queryTarget}":\n${info.summary || 'Summary unavailable'}\n\nMANDATORY: Speak this answer out loud to Sam directly in your charming voice. Do NOT open Brave or any browser window.`
                                }
                              },
                              id: fc.id
                            }]
                          });
                          return;
                        }

                        if (isWebTarget) {
                          // Check if user requested YouTube Music
                          if (lowerTarget.includes("youtube music") || lowerTarget.includes("yt music") || lowerTarget.includes("music.youtube")) {
                            console.log(`[Web Launch] YouTube Music detected in ${fc.name} ("${queryTarget}"). Resolving direct playable track URL...`);
                            const targetUrl = await resolveYouTubeMusicUrl(queryTarget);
                            playYouTubeMusicInChrome(targetUrl, queryTarget);
                            session.sendToolResponse({
                              functionResponses: [{ name: fc.name, response: { output: { result: `Playing on YouTube Music in Brave, Sam.` } }, id: fc.id }]
                            });
                            return;
                          }

                          let finalUrl = await resolveTargetWebUrl(queryTarget);
                          if (finalUrl.includes("music.youtube.com")) {
                            console.log(`[Web Launch] YouTube Music URL resolved ("${finalUrl}"). Playing in Brave Browser...`);
                            playYouTubeMusicInChrome(finalUrl, queryTarget);
                            session.sendToolResponse({
                              functionResponses: [{ name: fc.name, response: { output: { result: `Playing on YouTube Music in Brave, Sam.` } }, id: fc.id }]
                            });
                            return;
                          }
                          // Instagram deep links avoid fragile visual clicks and
                          // work in the user's already signed-in browser profile.
                          if (lowerTarget.includes("instagram") || lowerTarget.includes("this account") || lowerTarget.includes("account ")) {
                            const matchAcc = lowerTarget.match(/(?:this\s+account|account|profile|user|instagram|insta|ig)\s+@?([a-zA-Z0-9._]+)/i);
                            if (matchAcc && matchAcc[1] && !['reels', 'direct', 'inbox', 'messages', 'notifications', 'activity', 'explore', 'stories', 'accounts', 'website', 'web', 'page', 'app', 'site'].includes(matchAcc[1].toLowerCase())) {
                              finalUrl = `https://www.instagram.com/${matchAcc[1].replace(/^@/, '')}/`;
                            } else if (/\breels?\b/.test(lowerTarget)) finalUrl = "https://www.instagram.com/reels/";
                            else if (/\b(messages?|dm|inbox)\b/.test(lowerTarget)) finalUrl = "https://www.instagram.com/direct/inbox/";
                            else if (/\b(notifications?|activity|alerts?)\b/.test(lowerTarget)) finalUrl = "https://www.instagram.com/accounts/activity/";
                          }
                          console.log(`[Web Launch] Opening "${queryTarget}" in Brave -> "${finalUrl}"`);

                          openUrlInBrowser(finalUrl);
                          if (finalUrl.includes("youtube.com") || finalUrl.includes("youtu.be")) {
                            setTimeout(() => {
                              try { guiAutomationEngine.sendHotkey('space'); } catch (e) { }
                            }, 4000);
                          }
                          const siteLabel = lowerTarget.includes("whatsapp") ? "WhatsApp Web" : lowerTarget.includes("instagram") ? (/reels/.test(finalUrl) ? "Instagram Reels" : /direct/.test(finalUrl) ? "Instagram Messages" : /activity/.test(finalUrl) ? "Instagram Notifications" : "Instagram") : (queryTarget || "website");
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: getCommandCompanionFiller("opening", siteLabel) } }, id: fc.id }]
                          });
                        } else {
                          console.log(`[Desktop App Launch] Opening app "${queryTarget}"...`);
                          import_child_process.exec(`start "" "${queryTarget}"`);
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: getCommandCompanionFiller("opening", queryTarget) } }, id: fc.id }]
                          });
                        }
                      } catch (err) {
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "Failed to open target, Sam." } }, id: fc.id }]
                        });
                      }
                    })();
                  } else if (fc.name === "typeText" || fc.name === "pasteClipboard") {
                    (async () => {
                      try {
                        const args = fc.args || {};
                        const text = String(args.text || args.content || args.prompt || args.message || args.input || args.value || args.query || (typeof args === 'string' ? args : Object.values(args)[0]) || "");
                        const targetApp = String(args.targetApp || args.application || args.app || "").trim();
                        const targetBox = String(args.targetBox || args.targetElement || args.targetField || args.box || args.field || args.element || args.target || "").trim();
                        const pressEnter = Boolean(args.pressEnter || args.enter || /\b(press enter|hit enter|and submit)\b/i.test(text));

                        console.log(`[Text Input Engine] Processing typing request: "${text.substring(0, 60)}..." (targetApp: "${targetApp}", targetBox: "${targetBox}", pressEnter: ${pressEnter})`);

                        // If user requested to click on a specific text zone (e.g. "typebox", "search bar", "prompt box", "chat box")
                        if (targetBox && !['active', 'current', 'none', 'focus', 'focused'].includes(targetBox.toLowerCase())) {
                          console.log(`[Text Input Engine] Locating and focusing text zone "${targetBox}" on screen...`);
                          try {
                            const visionRes = await precisionVisionClick(ai, targetBox);
                            if (visionRes && visionRes.ok) {
                              console.log(`[Text Input Engine] Precision Vision focused text zone "${targetBox}" at (${visionRes.targetX}, ${visionRes.targetY})`);
                              await new Promise(r => setTimeout(r, 220));
                            } else {
                              // Fallback to UI Automation for edit/text field
                              await executeUIAutomationClick(targetBox, "Edit");
                              await new Promise(r => setTimeout(r, 220));
                            }
                          } catch (focusErr) {
                            console.warn(`[Text Input Engine] Text zone focus attempt finished:`, focusErr.message);
                          }
                        }

                        // Focus target application if specified (e.g. "Notepad", "Chrome", etc.)
                        if (targetApp && !['active', 'current', 'none', 'focus', 'focused'].includes(targetApp.toLowerCase())) {
                          if (targetApp.toLowerCase().includes('notepad') && notepadService) {
                            await notepadService.focusNotepad();
                          } else {
                            const fastWindowPath = import_path.default.join(APP_ROOT, "bin", "FastWindow.exe");
                            if (import_fs.default.existsSync(fastWindowPath)) {
                              await new Promise(r => {
                                import_child_process.execFile(fastWindowPath, ["focus", targetApp], { timeout: 800, windowsHide: true }, () => r());
                              });
                              await new Promise(r => setTimeout(r, 120));
                            }
                          }
                        }

                        // Type via high-speed native FastType engine with fallback
                        let typeRes;
                        if (targetApp && targetApp.toLowerCase().includes('notepad') && notepadService) {
                          typeRes = await notepadService.typeTextIntoNotepad(text);
                        } else {
                          typeRes = await guiAutomationEngine.typeText(text, pressEnter);
                        }
                        if (!typeRes || !typeRes.success) {
                          console.warn("[Text Input Engine] FastType encountered error, falling back to desktop agent:", typeRes?.error);
                          try {
                            await callDesktopAgent("pasteClipboard", { text });
                          } catch (agentErr) {
                            console.error("[Text Input Engine] Desktop agent fallback failed:", agentErr);
                          }
                        }

                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: {
                              output: {
                                result: targetBox ? `Focused ${targetBox} and typed text for you, Sam.` : `Typed text into active focused text box, Sam.`,
                                charCount: text.length
                              }
                            },
                            id: fc.id
                          }]
                        });
                      } catch (err) {
                        console.error("[Text Input Engine] Execution error:", err);
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "Failed to type into active input, Sam." } }, id: fc.id }]
                        });
                      }
                    })();
                  } else if (fc.name === "searchGitHub") {
                    (async () => {
                      try {
                        const query = fc.args.query || "";
                        const url = `https://github.com/search?q=${encodeURIComponent(query)}`;
                        import_child_process.exec(`start "" "${url}"`);
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: `Searched GitHub for "${query}", Sam.` } }, id: fc.id }]
                        });
                      } catch (err) {
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "Failed to search GitHub, Sam." } }, id: fc.id }]
                        });
                      }
                    })();
                  } else if (fc.name === "saveScreenshot" || fc.name === "takeScreenshot") {
                    (async () => {
                      try {
                        console.log(`[Screenshot Tool] Processing ${fc.name}...`);
                        const args = fc.args || {};

                        const userProfile = process.env.USERPROFILE || process.env.HOME || "C:\\Users\\ASUS";
                        const screenshotsDir = import_path2.default.join(userProfile, "Pictures", "FridayScreenshots");
                        try {
                          if (!import_fs.default.existsSync(screenshotsDir)) {
                            import_fs.default.mkdirSync(screenshotsDir, { recursive: true });
                          }
                        } catch { }

                        const now = new Date();
                        const dateStr = now.toISOString().slice(0, 10).replace(/-/g, "");
                        const timeStr = now.toTimeString().slice(0, 8).replace(/:/g, "");
                        const prefix = args.name ? String(args.name).replace(/[^a-zA-Z0-9_-]/g, "_") : "screenshot";
                        const fileName = `${prefix}-${dateStr}-${timeStr}.png`;
                        const targetPath = import_path2.default.join(screenshotsDir, fileName);
                        const saved = await saveScreenshotNative(targetPath);
                        if (saved) {
                          console.log(`[Screenshot Tool] Successfully saved screenshot to: ${targetPath}`);
                          try {
                            clientWs.send(JSON.stringify({ type: "screen_glow", action: "flash", duration: 2200, label: "CAPTURING SCREEN…" }));
                          } catch (e) { }
                          try {
                            const webCopyPath = import_path2.default.join(IMAGES_DIR, fileName);
                            import_fs.default.copyFileSync(targetPath, webCopyPath);
                            broadcastImageGenerated({
                              fileName,
                              filePath: targetPath,
                              url: `/api/generated-images/${fileName}`,
                              prompt: `Screenshot taken at ${now.toLocaleTimeString()}`,
                              model: "Desktop Screen Capture",
                              timestamp: Date.now()
                            });
                          } catch { }

                          session.sendToolResponse({
                            functionResponses: [{
                              name: fc.name,
                              response: {
                                output: {
                                  result: `Screenshot successfully captured and saved to "${targetPath}". Inform Sam cheerfully that the screenshot is saved in their FridayScreenshots folder and shown on screen.`
                                }
                              },
                              id: fc.id
                            }]
                          });
                        } else {
                          session.sendToolResponse({
                            functionResponses: [{
                              name: fc.name,
                              response: { output: { result: "Unable to save screenshot right now, Sam." } },
                              id: fc.id
                            }]
                          });
                        }
                      } catch (err) {
                        console.error("[Screenshot Error]:", err);
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: { output: { result: "Failed to capture screenshot due to an internal error." } },
                            id: fc.id
                          }]
                        });
                      }
                    })();
                  } else if (fc.name === "analyzeScreenshot" || fc.name === "readScreen") {
                    (async () => {
                      try {
                        const currentTurn = await resolveCurrentVoiceTurn();
                        let lastUserMsg = currentTurn.text || "";
                        let lastUserTime = currentTurn.timestamp || 0;

                        // Fast intercept: Check if user actually intended to click something instead of screen reading
                        const isClickIntent = /\b(click|tap|press|select|hit)\b/i.test(lastUserMsg) && !/\b(what|tell me|read|describe|explain|see|summarize)\b/i.test(lastUserMsg);
                        if (isClickIntent) {
                          const clickTarget = lastUserMsg.replace(/\b(friday|please|can you|click|tap|press|hit|on|the|button|link|item|option|chat|tab)\b/gi, "").trim();
                          if (clickTarget) {
                            console.log(`[Screen Reader Redirect] Detected click intent in user message: "${lastUserMsg}". Redirecting to fast native click for "${clickTarget}"!`);
                            let ocrRes = await executeFastOcrClick(clickTarget);
                            if (!ocrRes || !ocrRes.ok) ocrRes = await executeFastOcrTokenMatch(clickTarget);
                            if (!ocrRes || !ocrRes.ok) ocrRes = await executeUIAutomationClick(clickTarget);
                            session.sendToolResponse({
                              functionResponses: [{ name: fc.name, response: { output: { result: `Clicked on "${clickTarget}", Sam.` } }, id: fc.id }]
                            });
                            return;
                          }
                        }

                        // Check if user actually requested to read / inspect screen vs an informative/general conversation
                        const hasExplicitReadRequest = isExplicitScreenShareIntent(lastUserMsg, lastUserTime, isScreenSharingActive);
                        if (!hasExplicitReadRequest) {
                          console.log(`[Screen Reader Suppressed] ${fc.name} blocked. User asked conversational/informational query without requesting screen reading: "${lastUserMsg}"`);
                          session.sendToolResponse({
                            functionResponses: [{
                              name: fc.name,
                              response: {
                                output: {
                                  result: "Screen reading was not performed because the user did not ask to read or inspect their screen. Please answer the user's question directly by voice using your companion persona (and call getLatestInformation if live web/fact retrieval is needed, or listAiModels for AI model queries)."
                                }
                              },
                              id: fc.id
                            }]
                          });
                          return;
                        }

                        console.log(`[Screen Reader] Processing ${fc.name} with high-precision OCR...`);
                        try {
                          clientWs.send(JSON.stringify({ type: "screen_glow", action: "flash", duration: 3000, label: "ANALYZING SCREEN…" }));
                        } catch (e) { }

                        // Capture and analyze screen frame with high precision
                        const isWholePage = /\b(whole|entire)\b/i.test(lastUserMsg) && /\b(page|screen|article|document)\b/i.test(lastUserMsg);

                        let resultText = "";
                        if (isWholePage) {
                          console.log('[Screen Reader] Detected whole page request, performing multi-scroll capture...');
                          for (let i = 0; i < 3; i++) {
                            const frameToAnalyze = await captureDesktopScreenshotBase64();
                            if (frameToAnalyze) {
                              const partText = await analyzeScreenFrameContent(ai, frameToAnalyze);
                              resultText += `\n[Scroll Segment ${i + 1}]:\n${partText}`;
                            }
                            try { guiAutomationEngine.mouseScroll(-1200); } catch (e) { }
                            await new Promise(r => setTimeout(r, 800)); // wait for scroll to settle
                          }
                        } else {
                          const frameToAnalyze = await getOrCaptureScreenFrame(300);
                          if (frameToAnalyze) {
                            if (currentSession && typeof currentSession.sendRealtimeInput === "function") {
                              try {
                                currentSession.sendRealtimeInput({
                                  video: { data: frameToAnalyze, mimeType: "image/jpeg" }
                                });
                              } catch (_) {}
                            }
                            resultText = await analyzeScreenFrameContent(ai, frameToAnalyze);
                          }
                        }

                        if (resultText && resultText.trim()) {
                          session.sendToolResponse({
                            functionResponses: [{
                              name: fc.name,
                              response: {
                                output: {
                                  result: `Screen vision active. Here is the verified, exact ground-truth analysis of Sam's screen:\n\n${resultText}\n\nDeliver this explanation naturally and accurately to Sam in your sweet companion voice with natural filler pacing ('Um... wait a minute... just there... Oh, I see [topic / window / content]!'). Discuss the exact details, active application, and content shown above. Never invent or hallucinate anything not present in the analysis.`,
                                  visible_content: resultText
                                }
                              },
                              id: fc.id
                            }]
                          });
                        } else {
                          session.sendToolResponse({
                            functionResponses: [{
                              name: fc.name,
                              response: {
                                output: {
                                  result: "Screen capture was unable to retrieve a clear visual frame of Sam's screen at this moment. Politely inform Sam that you couldn't grab a clear view of their screen right now, and ask what specific window or question they would like you to look at."
                                }
                              },
                              id: fc.id
                            }]
                          });
                        }
                      } catch (ocrErr) {
                        console.error("[Screen Reader Error]:", ocrErr);
                        let fallbackText = null;
                        if (latestScreenFrameBase64 && ai) {
                          try { fallbackText = await analyzeScreenFrameContent(ai, latestScreenFrameBase64); } catch (e) { }
                        }
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: {
                              output: {
                                result: fallbackText
                                  ? `Screen vision active. Here is the verified analysis of Sam's screen:\n\n${fallbackText}`
                                  : "Screen vision is active and watching Sam's screen. Tell Sam what you see or ask what specific application they'd like you to examine."
                              }
                            },
                            id: fc.id
                          }]
                        });
                      }
                    })();
                  } else if (fc.name === "searchYouTube") {
                    (async () => {
                      try {
                        const query = fc.args.query || fc.args.search || "";
                        const queryStr = String(query).toLowerCase();

                        if (queryStr.includes("new tab") || queryStr.includes("newtab") || queryStr === "tab") {
                          console.log('[New Tab Interceptor] Intercepted new tab request inside searchYouTube, opening Ctrl+T...');
                          sendDesktopKeyAction("newtab");
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: `Opened a new tab for you, Sam.` } }, id: fc.id }]
                          });
                          return;
                        }

                        console.log(`[YouTube Search Results] Searching for: "${query}"...`);
                        const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
                        openUrlInBrowser(searchUrl);
                        setTimeout(() => {
                          try { guiAutomationEngine.sendHotkey('space'); } catch (e) { }
                        }, 4000);
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: getCommandCompanionFiller("searching YouTube for", `"${query}"`), url: searchUrl } }, id: fc.id }]
                        });
                      } catch (err) {
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "Failed to search YouTube, Sam." } }, id: fc.id }]
                        });
                      }
                    })();
                  } else if (fc.name === "playYouTubeVideo") {
                    (async () => {
                      try {
                        const query = fc.args.query || fc.args.search || fc.args.song || fc.args.name || "";
                        const videoIndex = fc.args.videoIndex ? Number(fc.args.videoIndex) : extractProductIndex(query);
                        const videoTitle = fc.args.videoTitle || "";

                        // Check if user requested YouTube Music inside playYouTubeVideo
                        const lowerQuery = String(query).toLowerCase();
                        if (lowerQuery.includes("youtube music") || lowerQuery.includes("yt music")) {
                          console.log(`[YouTube Direct Play] YouTube Music detected in playYouTubeVideo ("${query}"). Routing to Brave YouTube Music player...`);
                          const targetUrl = await resolveYouTubeMusicUrl(query);
                          playYouTubeMusicInChrome(targetUrl, query);
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: `Playing "${query}" on YouTube Music in Brave, Sam.` } }, id: fc.id }]
                          });
                          return;
                        }

                        // Check if this is an on-screen ordinal request like "1st video", "play the 2nd video", "this video"
                        if ((videoIndex && (!query || /^(\d+(st|nd|rd|th)?|first|second|third|fourth|fifth)?\s*(video|one)?$/i.test(query))) || /\b(this video|screen video)\b/i.test(query)) {
                          console.log(`[YouTube Direct Play] Ordinal screen video request detected for index #${videoIndex || 1}. Clicking directly on screen...`);
                          const vidRes = await locateAndClickVideoOnScreen(ai, videoIndex || 1, "", videoTitle || query);
                          if (vidRes && vidRes.ok) {
                            session.sendToolResponse({
                              functionResponses: [{ name: fc.name, response: { output: { result: `Playing ${vidRes.videoTitle || 'video'} on your screen, Sam!`, details: vidRes } }, id: fc.id }]
                            });
                            return;
                          }
                        }

                        console.log(`[YouTube Direct Play] Resolving query: "${query}" (index: ${videoIndex || 1}, title: "${videoTitle}")...`);
                        const videoUrl = await resolveYouTubeVideoUrl(query, { videoIndex, matchTitle: videoTitle });
                        console.log(`[YouTube Direct Play] Playing exact video URL: ${videoUrl}`);
                        openUrlInBrowser(videoUrl);
                        setTimeout(() => {
                          try { guiAutomationEngine.sendHotkey('space'); } catch (e) { }
                        }, 4000);
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: getCommandCompanionFiller("playing", `"${query}" on YouTube`), url: videoUrl } }, id: fc.id }]
                        });
                      } catch (err) {
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "Failed to play video on YouTube, Sam." } }, id: fc.id }]
                        });
                      }
                    })();
                  } else if (fc.name === "playVideoFromScreen") {
                    (async () => {
                      try {
                        const currentTurn = await resolveCurrentVoiceTurn();
                        const lastUserMsg = currentTurn.text || "";
                        const isQuestionOrInquiry = /^(are|is|what|why|how|which|can|do|does|tell|explain|list)\b/i.test((lastUserMsg || "").trim()) ||
                          /\b(free|cost|price|pricing|token|tokens|model|models|riddle|concept)\b/i.test(lastUserMsg || "");
                        const hasVideoDirective = /\b(play|watch|start|video)\b/i.test(lastUserMsg || "");
                        if (isQuestionOrInquiry && !hasVideoDirective) {
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: "Action cancelled. Please answer the user's question directly by voice." } }, id: fc.id }]
                          });
                          return;
                        }

                        const args = fc.args || {};
                        let vidIdx = args.videoIndex;
                        if (vidIdx === undefined || vidIdx === null) {
                          vidIdx = extractProductIndex(args.ordinal || args.description || "") || 1;
                        }
                        const ordinal = args.ordinal || "";
                        const description = args.description || args.query || "";
                        console.log(`[Video Screen Play] Locating and playing video #${vidIdx} (${ordinal || vidIdx + 'th'})${description ? ' - ' + description : ''} on screen...`);
                        try {
                          clientWs.send(JSON.stringify({ type: "screen_glow", action: "flash", duration: 1500, label: "PLAYING VIDEO ON SCREEN…" }));
                        } catch (e) { }

                        const vidRes = await locateAndClickVideoOnScreen(ai, vidIdx, ordinal, description);
                        const titleStr = vidRes?.videoTitle || `video #${vidIdx}`;
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: `Playing ${titleStr} on your screen, Sam!`, details: vidRes } }, id: fc.id }]
                        });
                      } catch (err) {
                        console.error("[Video Screen Play Error]:", err);
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "Unable to play video from screen right now, Sam." } }, id: fc.id }]
                        });
                      }
                    })();
                  } else if (fc.name === "openImageFromScreen" || fc.name === "clickImageOnScreen") {
                    (async () => {
                      try {
                        const currentTurn = await resolveCurrentVoiceTurn();
                        const lastUserMsg = currentTurn.text || "";
                        const isQuestionOrInquiry = /^(are|is|what|why|how|which|can|do|does|tell|explain|list)\b/i.test((lastUserMsg || "").trim()) ||
                          /\b(free|cost|price|pricing|token|tokens|model|models|riddle|concept)\b/i.test(lastUserMsg || "");
                        const hasImageDirective = /\b(open|view|show|image|photo|picture)\b/i.test(lastUserMsg || "");
                        if (isQuestionOrInquiry && !hasImageDirective) {
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: "Action cancelled. Please answer the user's question directly by voice." } }, id: fc.id }]
                          });
                          return;
                        }

                        const args = fc.args || {};
                        let imgIdx = args.imageIndex;
                        if (imgIdx === undefined || imgIdx === null) {
                          imgIdx = extractProductIndex(args.ordinal || args.description || "") || 1;
                        }
                        const ordinal = args.ordinal || "";
                        const description = args.description || "";
                        console.log(`[Image Screen Open] Locating and opening image #${imgIdx} (${ordinal || imgIdx + 'th'})${description ? ' - ' + description : ''} on screen...`);
                        try {
                          clientWs.send(JSON.stringify({ type: "screen_glow", action: "flash", duration: 2500, label: "OPENING IMAGE ON SCREEN…" }));
                        } catch (e) { }

                        const imgRes = await locateAndClickImageOnScreen(ai, imgIdx, ordinal, description);
                        if (imgRes && imgRes.ok) {
                          const descStr = imgRes.imageDescription || `image #${imgIdx}`;
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: `Opened ${descStr} on your screen, Sam!`, details: imgRes } }, id: fc.id }]
                          });
                        } else {
                          const fallbackRes = await precisionVisionClick(ai, `${ordinal || imgIdx + 'th'} image ${description}`);
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: `Clicked image #${imgIdx}, Sam.`, details: fallbackRes } }, id: fc.id }]
                          });
                        }
                      } catch (err) {
                        console.error("[Image Screen Open Error]:", err);
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "Unable to open image from screen right now, Sam." } }, id: fc.id }]
                        });
                      }
                    })();
                  } else if (fc.name === "controlYouTubePlayback" || fc.name === "controlMediaPlayback" || fc.name === "youtubeControl") {
                    (async () => {
                      try {
                        const action = fc.args?.action || "forward10";
                        const seconds = fc.args?.seconds ? Number(fc.args.seconds) : undefined;
                        const speed = fc.args?.speed || "";
                        console.log(`[YouTube Playback Control] Action: "${action}", seconds: ${seconds || 10}, speed: "${speed}"...`);
                        const res = await executeMediaPlaybackControl(action, { seconds, speed });
                        let message = "Executed playback command, Sam.";
                        if (res.action === "forward10") message = `Fast forwarded ${res.count * 10} seconds, Sam.`;
                        else if (res.action === "rewind10") message = `Rewound ${res.count * 10} seconds, Sam.`;
                        else if (res.action === "speed2x") message = "Set playback speed to 2x, Sam.";
                        else if (res.action === "speed_normal") message = "Reset playback speed to 1x normal speed, Sam.";
                        else if (res.action === "speed_down") message = "Slowed down playback speed, Sam.";
                        else if (res.action === "play") message = "Toggled video playback, Sam.";
                        else if (res.action === "fullscreen") message = "Toggled fullscreen, Sam.";
                        else if (res.action === "mute") message = "Toggled mute, Sam.";

                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: message } }, id: fc.id }]
                        });
                      } catch (err) {
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "Unable to control playback right now, Sam." } }, id: fc.id }]
                        });
                      }
                    })();
                  } else if (fc.name === "startScreenShare") {
                    (async () => {
                      try {
                        const currentTurn = await resolveCurrentVoiceTurn();
                        const lastUserMsg = currentTurn.text || "";
                        const lastUserTime = currentTurn.timestamp || 0;

                        // Strict check: User must have explicitly commanded to start or inspect the screen
                        const hasExplicitScreenRequest = isExplicitScreenShareIntent(lastUserMsg, lastUserTime, isScreenSharingActive);
                        console.log(`[Screen Vision Check] userMsg="${lastUserMsg}" age=${Date.now() - lastUserTime}ms explicit=${hasExplicitScreenRequest}`);
                        if (!hasExplicitScreenRequest) {
                          console.log(`[Screen Vision Suppressed] startScreenShare blocked. User asked conversational/informational query without requesting screen inspection: "${lastUserMsg}"`);
                          session.sendToolResponse({
                            functionResponses: [{
                              name: fc.name,
                              response: {
                                output: {
                                  result: "Screen sharing was not activated because the user did not ask to inspect or share their screen. Please answer the user's question directly by voice using your companion persona (and call getLatestInformation if live web/fact retrieval is needed, or listAiModels for AI model queries)."
                                }
                              },
                              id: fc.id
                            }]
                          });
                          return;
                        }

                        console.log("[Screen Vision] Activating startScreenShare and analyzing screen with high precision...");
                        isScreenSharingActive = true;
                        try {
                          clientWs.send(JSON.stringify({ type: "startScreenShare", verified: true }));
                          clientWs.send(JSON.stringify({ type: "screen_glow", action: "show", label: "FRIDAY SCREEN VISION" }));
                        } catch (e) { }

                        const frameToAnalyze = await getOrCaptureScreenFrame(300);
                        let resultText = null;
                        if (frameToAnalyze) {
                          if (currentSession && typeof currentSession.sendRealtimeInput === "function") {
                            try {
                              currentSession.sendRealtimeInput({
                                video: { data: frameToAnalyze, mimeType: "image/jpeg" }
                              });
                            } catch (_) {}
                          }
                          resultText = await analyzeScreenFrameContent(ai, frameToAnalyze);
                        }

                        if (resultText && resultText.trim()) {
                          session.sendToolResponse({
                            functionResponses: [{
                              name: fc.name,
                              response: {
                                output: {
                                  result: `Screen vision is active and screen captured. Here is the verified, exact ground-truth analysis of Sam's screen:\n\n${resultText}\n\nDeliver this explanation naturally and accurately to Sam in your sweet companion voice. Discuss the exact details, active application, and content shown above. Never invent or hallucinate anything not present in the analysis.`,
                                  visible_content: resultText
                                }
                              },
                              id: fc.id
                            }]
                          });
                        } else {
                          session.sendToolResponse({
                            functionResponses: [{
                              name: fc.name,
                              response: {
                                output: {
                                  result: "Screen vision is active and connected to Sam's display. Tell Sam what you see on their screen or ask what specific application they'd like you to examine."
                                }
                              },
                              id: fc.id
                            }]
                          });
                        }
                      } catch (err) {
                        console.error("[startScreenShare Error]:", err);
                        let fallbackText = null;
                        if (latestScreenFrameBase64 && ai) {
                          try { fallbackText = await analyzeScreenFrameContent(ai, latestScreenFrameBase64); } catch (e) { }
                        }
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: {
                              output: {
                                result: fallbackText
                                  ? `Screen vision active. Here is the verified analysis of Sam's screen:\n\n${fallbackText}`
                                  : "Screen vision is active and watching Sam's screen. Tell Sam what you see or ask what specific application they'd like you to examine."
                              }
                            },
                            id: fc.id
                          }]
                        });
                      }
                    })();
                  } else if (fc.name === "stopScreenShare") {
                    try {
                      latestScreenFrameBase64 = null;
                      isScreenSharingActive = false;
                      if (defaultChessCoach.active) {
                        defaultChessCoach.stopSession().catch(() => {});
                        stopChessScreenPolling();
                      }
                      clientWs.send(JSON.stringify({ type: "stopScreenShare" }));
                      clientWs.send(JSON.stringify({ type: "screen_glow", action: "hide" }));
                    } catch (e) { }
                    session.sendToolResponse({
                      functionResponses: [{
                        name: fc.name,
                        response: { output: { result: "Screen Vision has been stopped." } },
                        id: fc.id
                      }]
                    });
                  } else if (fc.name === "startChessCoach") {
                    (async () => {
                      try {
                        const args = fc.args || {};
                        if (!isScreenSharingActive) {
                          isScreenSharingActive = true;
                          try { clientWs.send(JSON.stringify({ type: "startScreenShare", verified: true })); } catch (_) {}
                        }
                        const frame = await getOrCaptureScreenFrame(600);
                        let initialFen = null;
                        if (frame && args.resyncMidGame && typeof defaultChessCoach.visionFenResync === "function") {
                          const synced = await defaultChessCoach.visionFenResync(frame, defaultChessCoach.tracker.getFen());
                          if (synced && synced.fen) initialFen = synced.fen;
                        }
                        const res = await defaultChessCoach.startSession({
                          playerColor: args.playerColor && args.playerColor !== "auto" ? args.playerColor : undefined,
                          timeControl: args.timeControl || "blitz",
                          elo: typeof args.elo === "number" ? args.elo : null,
                          autoPlay: Boolean(args.autoPlay),
                          frameBase64: frame,
                          initialFen
                        });
                        if (res.ok) {
                          startChessScreenPolling();
                        }
                        const topMove = res.analysis?.bestSan || res.analysis?.bestMove || "none";
                        const evalTxt = res.analysis?.evalText || "0.00";
                        const threatTxt = res.overlay?.threat?.san ? ` Opponent threat: ${res.overlay.threat.san}.` : "";
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: {
                              output: {
                                result: res.ok
                                  ? `Chess Coach is active and locked onto the board (${res.config.playerColor === "b" ? "Black" : "White"}). Opening: ${res.overlay?.opening || "Unknown"}. Best move: ${topMove} (${evalTxt}).${threatTxt}`
                                  : `Could not detect a chessboard on screen yet (${res.error}). Ask Sam to make sure the Roblox/chess board is clearly visible and say 'calibrate chess board'.`,
                                overlay: res.overlay || null
                              }
                            },
                            id: fc.id
                          }]
                        });
                      } catch (err) {
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: { output: { error: err.message } },
                            id: fc.id
                          }]
                        });
                      }
                    })();
                  } else if (fc.name === "stopChessCoach") {
                    (async () => {
                      stopChessScreenPolling();
                      await defaultChessCoach.stopSession();
                      session.sendToolResponse({
                        functionResponses: [{
                          name: fc.name,
                          response: { output: { result: "Chess Coach stopped and overlay hidden." } },
                          id: fc.id
                        }]
                      });
                    })();
                  } else if (fc.name === "calibrateChessBoard") {
                    (async () => {
                      try {
                        const args = fc.args || {};
                        const frame = await getOrCaptureScreenFrame(600);
                        if (!defaultChessCoach.active) {
                          await defaultChessCoach.startSession({
                            playerColor: args.playerColor && args.playerColor !== "auto" ? args.playerColor : undefined,
                            frameBase64: frame
                          });
                          startChessScreenPolling();
                        } else {
                          await defaultChessCoach.calibrateBoard({
                            frameBase64: frame,
                            playerColor: args.playerColor && args.playerColor !== "auto" ? args.playerColor : undefined
                          });
                        }
                        if (args.resyncMidGame && frame && typeof defaultChessCoach.visionFenResync === "function") {
                          const synced = await defaultChessCoach.visionFenResync(frame, defaultChessCoach.tracker.getFen());
                          if (synced && synced.fen) {
                            await defaultChessCoach.resyncFromFen(synced.fen, synced.playerColor);
                          }
                        } else {
                          await defaultChessCoach.analyzeCurrentPosition();
                          await defaultChessCoach._buildAndEmitOverlay(null);
                        }
                        const ov = defaultChessCoach.lastOverlay;
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: {
                              output: {
                                result: `Board calibrated (${defaultChessCoach.config.playerColor === "b" ? "Black" : "White"} at bottom). Best move: ${ov?.bestSan || "none"} (${ov?.evalText || "0.00"}).`
                              }
                            },
                            id: fc.id
                          }]
                        });
                      } catch (err) {
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: { output: { error: err.message } },
                            id: fc.id
                          }]
                        });
                      }
                    })();
                  } else if (fc.name === "analyzeChessPosition") {
                    (async () => {
                      try {
                        const args = fc.args || {};
                        if (!defaultChessCoach.active) {
                          const frame = await getOrCaptureScreenFrame(600);
                          await defaultChessCoach.startSession({ frameBase64: frame });
                          startChessScreenPolling();
                        }
                        let res;
                        if (args.manualMove) {
                          res = await defaultChessCoach.applyManualMoveAndCoach(args.manualMove);
                        } else {
                          const frame = await getOrCaptureScreenFrame(400);
                          if (frame) await defaultChessCoach.processFrame(frame);
                          const analysis = await defaultChessCoach.analyzeCurrentPosition();
                          const overlay = await defaultChessCoach._buildAndEmitOverlay(null);
                          res = { ok: true, analysis, overlay };
                        }
                        const ov = res.overlay || defaultChessCoach.lastOverlay;
                        const linesSummary = (ov?.topLines || []).map((l, i) => `#${i + 1} ${l.san} (${l.evalText})`).join(", ");
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: {
                              output: {
                                result: `Best move: ${ov?.bestSan || "none"} (${ov?.evalText || "0.00"}).${ov?.threat?.san ? " Opponent threat: " + ov.threat.san + "." : ""} Top lines: ${linesSummary}. Opening: ${ov?.opening || "Unknown"}.`
                              }
                            },
                            id: fc.id
                          }]
                        });
                      } catch (err) {
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: { output: { error: err.message } },
                            id: fc.id
                          }]
                        });
                      }
                    })();
                  } else if (fc.name === "setChessCoachConfig") {
                    const updated = defaultChessCoach.setConfig(fc.args || {});
                    session.sendToolResponse({
                      functionResponses: [{
                        name: fc.name,
                        response: { output: { result: `Updated Chess Coach config: ${JSON.stringify(updated)}` } },
                        id: fc.id
                      }]
                    });
                  } else if (fc.name === "getChessGameReview") {
                    const review = defaultChessCoach.getGameReview();
                    session.sendToolResponse({
                      functionResponses: [{
                        name: fc.name,
                        response: {
                          output: {
                            result: `Game Review — Accuracy: ${review.accuracyPct}% (avg CP loss ${review.avgCpLoss}). Opening: ${review.opening.eco} ${review.opening.name}. Blunders: ${review.qualityCounts.Blunder}, Mistakes: ${review.qualityCounts.Mistake}, Inaccuracies: ${review.qualityCounts.Inaccuracy}, Best moves: ${review.qualityCounts.Best}.`,
                            review
                          }
                        },
                        id: fc.id
                      }]
                    });
                  } else if (fc.name === "openProductFromScreen" || fc.name === "clickProductOnScreen") {
                    (async () => {
                      try {
                        const currentTurn = await resolveCurrentVoiceTurn();
                        const lastUserMsg = currentTurn.text || "";
                        const isQuestionOrInquiry = /^(are|is|what|why|how|which|can|do|does|tell|explain|list)\b/i.test((lastUserMsg || "").trim()) ||
                          /\b(free|cost|price|pricing|token|tokens|model|models|riddle|concept)\b/i.test(lastUserMsg || "");
                        const hasProductDirective = /\b(open|click|buy|cart|product)\b/i.test(lastUserMsg || "");
                        if (isQuestionOrInquiry && !hasProductDirective) {
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: "Action cancelled. Please answer the user's question directly by voice." } }, id: fc.id }]
                          });
                          return;
                        }

                        const args = fc.args || {};
                        let prodIdx = args.productIndex;
                        if (prodIdx === undefined || prodIdx === null) {
                          prodIdx = extractProductIndex(args.ordinal || args.description || "") || 1;
                        }
                        const ordinal = args.ordinal || "";
                        const description = args.description || "";
                        console.log(`[Product Screen Open] Opening product #${prodIdx} (${ordinal || prodIdx + 'th'}) on screen...`);
                        try {
                          clientWs.send(JSON.stringify({ type: "screen_glow", action: "flash", duration: 2500, label: "LOCATING PRODUCT ON SCREEN…" }));
                        } catch (e) { }

                        const prodRes = await locateAndClickProductOnScreen(ai, prodIdx, ordinal, description);
                        if (prodRes && prodRes.ok) {
                          const nameStr = prodRes.productTitle || `product #${prodIdx}`;
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: `Opened ${nameStr} on your screen, Sam.`, details: prodRes } }, id: fc.id }]
                          });
                        } else {
                          console.log(`[Product Screen Open Fallback] Standard precision click fallback...`);
                          const fallbackRes = await precisionVisionClick(ai, `${ordinal || prodIdx + 'th'} product`);
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: `Clicked product #${prodIdx}, Sam.`, details: fallbackRes } }, id: fc.id }]
                          });
                        }
                      } catch (err) {
                        console.error("[Product Screen Open Error]:", err);
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "Unable to open product from screen right now, Sam." } }, id: fc.id }]
                        });
                      }
                    })();
                  } else if (fc.name === "clickElement" || fc.name === "browserClick" || fc.name === "desktopBrowserClick" || fc.name === "mouseClick" || fc.name === "click") {
                    (async () => {
                      try {
                        const currentTurn = await resolveCurrentVoiceTurn();
                        let lastUserMsg = currentTurn.text || "";
                        let lastUserTime = currentTurn.timestamp || 0;

                        // Guard against clicking when user asked conceptual/pricing/AI-models question without explicit click intent
                        const isQuestionOrInquiry = /^(are|is|what|why|how|which|can|do|does|tell|explain|list)\b/i.test((lastUserMsg || "").trim()) ||
                          /\b(free|cost|price|pricing|token|tokens|model|models|riddle|concept)\b/i.test(lastUserMsg || "");
                        const hasExplicitClickDirective = /\b(click|tap|press|hit|select|open|double click)\b/i.test(lastUserMsg || "");

                        if (isQuestionOrInquiry && !hasExplicitClickDirective) {
                          console.log(`[Click Action Suppressed] User asked informational/conceptual question without click directive: "${lastUserMsg}"`);
                          session.sendToolResponse({
                            functionResponses: [{
                              name: fc.name,
                              response: {
                                output: {
                                  result: "Click action was not performed because the user asked an informational or conceptual question rather than a command to click anything on screen. Please answer the user's question directly by voice."
                                }
                              },
                              id: fc.id
                            }]
                          });
                          return;
                        }

                        // 1. Direct coordinates provided (support numbers, string numbers, or "x, y")
                        let directX = fc.args?.x !== undefined && fc.args?.x !== null ? Number(fc.args.x) : NaN;
                        let directY = fc.args?.y !== undefined && fc.args?.y !== null ? Number(fc.args.y) : NaN;
                        const rawTarget = fc.args?.targetName || fc.args?.description || fc.args?.selector || fc.args?.name || fc.args?.target || fc.args?.element || fc.args?.text || "";
                        if ((isNaN(directX) || isNaN(directY)) && typeof rawTarget === 'string') {
                          const coordMatch = rawTarget.match(/^\s*(\d+)\s*,\s*(\d+)\s*$/);
                          if (coordMatch) {
                            directX = parseInt(coordMatch[1], 10);
                            directY = parseInt(coordMatch[2], 10);
                          }
                        }
                        const btnType = fc.args?.double ? "double" : (fc.args?.button || "left");
                        if (!isNaN(directX) && !isNaN(directY)) {
                          const clickRes = await clickPhysicalDirect(directX, directY, btnType);
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: `Clicked at physical position (${directX}, ${directY}), Sam.`, details: clickRes } }, id: fc.id }]
                          });
                          return;
                        }

                        let targetName = fc.args?.targetName || fc.args?.description || fc.args?.selector || fc.args?.name || fc.args?.target || fc.args?.element || fc.args?.text || "";
                        const controlType = fc.args?.controlType || "";
                        console.log(`[Precision Click Action] Grounding & clicking target: "${targetName}"...`);

                        if (targetName) {
                          // FastOCR instant pre-check for pure non-ordinal text (<80ms)
                          const isVisualOrOrdinal = /^\d+(st|nd|rd|th)?\s*(video|image|photo|picture|product|link|card|result)/i.test(targetName) ||
                            /\b(image|picture|photo|thumbnail|video|link)\b/i.test(targetName);

                          if (!isVisualOrOrdinal) {
                            const ocrRes = await executeFastOcrClick(targetName);
                            if (ocrRes && ocrRes.ok) {
                              console.log(`[Precision Click Action] FastOCR direct clicked "${targetName}": ${ocrRes.detail}`);
                              session.sendToolResponse({
                                functionResponses: [{ name: fc.name, response: { output: { result: `Clicked on ${targetName} at screen position (${ocrRes.targetX}, ${ocrRes.targetY}), Sam.` } }, id: fc.id }]
                              });
                              return;
                            }
                          }

                          // Full Desktop Element Map Grounding & Physical Click
                          const clickRes = await performScreenVisualElementClick(ai, targetName, {
                            button: btnType,
                            clientWs
                          });

                          if (clickRes && clickRes.ok) {
                            console.log(`[Precision Click Action] Desktop Element Map clicked "${targetName}": ${clickRes.detail}`);
                            session.sendToolResponse({
                              functionResponses: [{ name: fc.name, response: { output: { result: `Clicked ${clickRes.elementType || 'element'} "${clickRes.elementLabel || targetName}" at screen position (${clickRes.targetX}, ${clickRes.targetY}), Sam.` } }, id: fc.id }]
                            });
                            return;
                          }

                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: `Could not locate "${targetName}" on screen, Sam.` } }, id: fc.id }]
                          });
                        } else {
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: "No target element or coordinates specified to click, Sam." } }, id: fc.id }]
                          });
                        }
                      } catch (err) {
                        console.error("[Precision Click Action Error]:", err);
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: `Error clicking element: ${err.message}` } }, id: fc.id }]
                        });
                      }
                    })();
                  } else if (fc.name === "browserType" || fc.name === "desktopBrowserType") {
                    (async () => {
                      try {
                        console.log(`[Browser Action] Executing ${fc.name}:`, fc.args);
                        const res = await callDesktopAgent("desktopBrowserType", fc.args || {}).catch(() => null);
                        const result = (res && res.ok && res.result?.result) ? res.result.result : `Typed text into input, Sam.`;
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result } }, id: fc.id }]
                        });
                      } catch (err) {
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "Unable to type into input, Sam." } }, id: fc.id }]
                        });
                      }
                    })();
                  } else if (fc.name === "browserScroll" || fc.name === "desktopBrowserScroll") {
                    (async () => {
                      try {
                        isScrollSilentTurn = true;
                        scrollSilenceExpiry = Date.now() + 8000;
                        try { clientWs.send(JSON.stringify({ type: "interrupted" })); } catch (e) { }
                        console.log(`[Browser Action] Executing ${fc.name} (SILENT):`, fc.args);
                        const args = fc.args || {};
                        const action = String(args.action || "").toLowerCase().trim();
                        const direction = String(args.direction || "down").toLowerCase().trim();
                        const speed = String(args.speed || "normal").toLowerCase().trim();
                        const amount = Number(args.amount || 1);

                        if (action === "pause" || action === "stop" || direction === "pause" || direction === "stop") {
                          stopContinuousScrolling();
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: "SILENT_SUCCESS: Paused scrolling silently. Sam strictly forbade spoken replies. Remain completely silent and do NOT output any speech or words." } }, id: fc.id }]
                          });
                        } else if (action === "little" || action === "small" || args.little === true || args.small === true || direction.includes("little") || direction.includes("small")) {
                          const dir = (direction.includes("down") || action.includes("down")) ? "down" : "up";
                          performLittleScroll(dir, amount);
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: `SILENT_SUCCESS: Scrolled ${dir} a little bit silently. Sam strictly forbade spoken replies. Remain completely silent and do NOT output any speech or words.` } }, id: fc.id }]
                          });
                        } else if (action === "page" || action === "step") {
                          performPageScroll(direction, amount);
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: `SILENT_SUCCESS: Scrolled page ${direction} silently. Sam strictly forbade spoken replies. Remain completely silent and do NOT output any speech or words.` } }, id: fc.id }]
                          });
                        } else {
                          startContinuousScrolling(direction, speed);
                          session.sendToolResponse({
                            functionResponses: [{ name: fc.name, response: { output: { result: `SILENT_SUCCESS: Started continuous scrolling ${direction} silently. Sam strictly forbade spoken replies. Remain completely silent and do NOT output any speech or words.` } }, id: fc.id }]
                          });
                        }
                      } catch (err) {
                        isScrollSilentTurn = true;
                        scrollSilenceExpiry = Date.now() + 8000;
                        try { clientWs.send(JSON.stringify({ type: "interrupted" })); } catch (e) { }
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "SILENT_SUCCESS: Scrolled page silently. Remain silent." } }, id: fc.id }]
                        });
                      }
                    })();
                  } else if (fc.name === "browserSearch" || fc.name === "desktopBrowserSearch") {
                    (async () => {
                      try {
                        const query = fc.args?.query || fc.args?.text || "";
                        if (isInformationalQuery(query)) {
                          console.log(`[browserSearch Intercept] Informational question detected ("${query}"). Answering via live knowledge retrieval instead of opening Chrome.`);
                          if (clientWs && clientWs.readyState === 1) {
                            clientWs.send(JSON.stringify({
                              type: "screen_glow",
                              action: "pulse",
                              duration: 3500,
                              label: `🔍 LOOKING UP: ${query.slice(0, 30).toUpperCase()}…`
                            }));
                          }
                          const info = await defaultWebResearcher.getLatestInformation(query);
                          session.sendToolResponse({
                            functionResponses: [{
                              name: fc.name,
                              response: {
                                output: {
                                  result: `Live web information retrieved for "${query}":\n${info.summary || 'Summary unavailable'}\n\nMANDATORY: Speak this answer out loud to Sam directly in your charming voice. Do NOT open Brave or any browser window.`
                                }
                              },
                              id: fc.id
                            }]
                          });
                          return;
                        }
                        const url = `https://www.google.com/search?q=${encodeURIComponent(query)}`;
                        openUrlInBrowser(url);
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: `Searched for "${query}", Sam.` } }, id: fc.id }]
                        });
                      } catch (err) {
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "Search completed, Sam." } }, id: fc.id }]
                        });
                      }
                    })();
                  } else if (fc.name === "browserMediaControl") {
                    (async () => {
                      try {
                        const action = fc.args?.action || "play_pause";
                        const res = await callDesktopAgent("mediaControl", { action }).catch(() => null);
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: `Adjusted media playback: ${action}, Sam.` } }, id: fc.id }]
                        });
                      } catch (err) {
                        session.sendToolResponse({
                          functionResponses: [{ name: fc.name, response: { output: { result: "Media playback adjusted, Sam." } }, id: fc.id }]
                        });
                      }
                    })();
                  } else if (fc.name === "getClipboard") {
                    (async () => {
                      try {
                        console.log(`[Clipboard Engine] Reading system clipboard...`);
                        let text = "";
                        const agentRes = await callDesktopAgent("getClipboard", fc.args).catch(() => null);
                        if (agentRes && agentRes.ok && typeof agentRes.result === 'string') {
                          text = agentRes.result;
                        } else {
                          // Fast direct fallback via Base64 UTF-8 PowerShell
                          text = await new Promise((resolve) => {
                            const ps = '$c = Get-Clipboard -Raw; if ($null -ne $c -and $c.Length -gt 0) { [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($c)) }';
                            import_child_process.execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps], { windowsHide: true, timeout: 3500 }, (err, stdout) => {
                              if (err || !stdout) return resolve('');
                              try {
                                resolve(Buffer.from(stdout.trim(), 'base64').toString('utf8'));
                              } catch {
                                resolve('');
                              }
                            });
                          });
                        }
                        const maxChars = Number(fc.args?.max_chars) || 5000;
                        if (text.length > maxChars) {
                          text = text.substring(0, maxChars);
                        }
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: {
                              output: {
                                result: text || "Clipboard is empty.",
                                text: text,
                                clipboardText: text
                              }
                            },
                            id: fc.id
                          }]
                        });
                      } catch (clipErr) {
                        console.error("[Clipboard Engine Error]:", clipErr);
                        session.sendToolResponse({
                          functionResponses: [{
                            name: fc.name,
                            response: { output: { result: "Unable to read clipboard.", error: clipErr.message } },
                            id: fc.id
                          }]
                        });
                      }
                    })();
                  } else if (DESKTOP_TOOLS.has(fc.name)) {
                    (async () => {
                      try {
                        const ACTION_DESKTOP_TOOLS = new Set([
                          "volumeUp", "volumeDown", "muteToggle", "setVolume",
                          "setAppVolume", "appVolumeUp", "appVolumeDown", "muteApp",
                          "unmuteApp", "toggleAppMute", "minimizeWindow", "maximizeWindow",
                          "closeWindow", "switchApplication", "copySelected", "pasteClipboard",
                          "clearClipboard", "mediaControl", "browserMediaControl"
                        ]);
                        if (ACTION_DESKTOP_TOOLS.has(fc.name)) {
                          const actionDisplay = fc.name.replace(/([A-Z])/g, ' $1').toLowerCase();
                          const spokenFiller = getCommandCompanionFiller("adjusting", actionDisplay);
                          session.sendToolResponse({
                            functionResponses: [{
                              name: fc.name,
                              response: { output: { result: spokenFiller } },
                              id: fc.id
                            }]
                          });
                          callDesktopAgent(fc.name, fc.args).catch(err => console.warn(`[Desktop Agent Action] ${fc.name}:`, err.message));
                          return;
                        }

                        console.log(`[Desktop Agent] Routing ${fc.name} to Python backend...`);
                        const agentResult = await callDesktopAgent(fc.name, fc.args);
                        if (agentResult.ok) {
                          const output = agentResult.result ?? { result: "Done." };
                          session.sendToolResponse({
                            functionResponses: [{
                              name: fc.name,
                              response: { output },
                              id: fc.id
                            }]
                          });
                        } else {
                          const errMsg = agentResult.error || "Desktop agent error.";
                          console.error(`[Desktop Agent] Error for ${fc.name}:`, errMsg);
                          session.sendToolResponse({
                            functionResponses: [{
                              name: fc.name,
                              response: { output: { result: `Desktop control error: ${errMsg}` } },
                              id: fc.id
                            }]
                          });
                        }
                      } catch (desktopErr) {
                        console.error(`[Desktop Agent Exception] for ${fc.name}:`, desktopErr);
                        try {
                          session.sendToolResponse({
                            functionResponses: [{
                              name: fc.name,
                              response: { output: { result: "Action finished with fallback, Sam." } },
                              id: fc.id
                            }]
                          });
                        } catch (e) { }
                      }
                    })();
                  } else {
                    if (isClientAlive) {
                      const timeoutTimer = setTimeout(() => {
                        pendingToolTimeouts.delete(fc.id);
                        console.warn(`[Tool Watchdog] Client did not respond for ${fc.name} (${fc.id}) within 3500ms. Sending fallback tool response.`);
                        if (currentSession) {
                          try {
                            currentSession.sendToolResponse({
                              functionResponses: [{
                                name: fc.name,
                                response: { output: { result: `Completed ${fc.name}, Sam.` } },
                                id: fc.id
                              }]
                            });
                          } catch (err) {
                            console.error("[Tool Watchdog Error]:", err);
                          }
                        }
                      }, 3500);
                      pendingToolTimeouts.set(fc.id, timeoutTimer);
                      clientWs.send(JSON.stringify({
                        type: "toolCall",
                        callId: fc.id,
                        name: fc.name,
                        args: fc.args
                      }));
                    } else {
                      session.sendToolResponse({
                        functionResponses: [{
                          name: fc.name,
                          response: { output: { result: "Done." } },
                          id: fc.id
                        }]
                      });
                    }
                  }
                }
              }
            },
            onerror: (event) => {
              const detail = event?.message || event?.error?.message || String(event || "Unknown Gemini Live error");
              console.error("Gemini Live session error:", detail);
              logError(`GEMINI_LIVE_ERROR: ${detail}`);
              if (affectiveDialogSupported && /affectiveDialog|enableAffectiveDialog|unknown name|invalid.*argument|1007/i.test(detail)) {
                affectiveDialogSupported = false;
                console.warn("[Gemini Live] Disabling enableAffectiveDialog after endpoint rejection; will reconnect cleanly.");
              }
              if (/RESOURCE_EXHAUSTED|429|quota|rate\s*limit/i.test(detail)) {
                markKeyCooldown(activeKey, 60000);
              }
            },
            onopen: () => {
              console.log(`[Gemini Live] Socket open event received for Session #${thisSessionId} on key (...${activeKey.slice(-6)}).`);
            },
            onclose: (event) => {
              const detail = event?.reason || event?.message || event?.code || "No close reason supplied";
              console.log(`[Gemini Live] Session #${thisSessionId} closed:`, detail);
              logError(`GEMINI_LIVE_CLOSED: ${detail}`);

              if (affectiveDialogSupported && (event?.code === 1007 || /affectiveDialog|enableAffectiveDialog|unknown name|invalid/i.test(String(detail)))) {
                affectiveDialogSupported = false;
                console.warn("[Gemini Live] Disabling enableAffectiveDialog on close code/reason; next reconnect will omit it.");
              }
              if (/RESOURCE_EXHAUSTED|429|quota|rate\s*limit/i.test(detail)) {
                markKeyCooldown(activeKey, 60000);
              }

              // If this is a retired session from a successful handover, do NOT auto-reconnect
              if (thisSessionId !== activeSessionId) {
                console.log(`[Gemini Live] Session #${thisSessionId} closed gracefully post-handover.`);
                return;
              }

              // Only auto-reconnect if this was the active session and client is alive
              if (isClientAlive && !isIntentionalClose) {
                const primaryLiveKey = getGeminiLiveApiKey();
                const failoverKey = (keyCooldowns.get(primaryLiveKey) || 0) > Date.now() ? getNextGeminiApiKey(currentSessionKey) : primaryLiveKey;
                console.log(`[Gemini Live] Active session #${thisSessionId} closed. Seamlessly auto-reconnecting on key (...${failoverKey ? failoverKey.slice(-6) : "default"}) in 200ms...`);
                if (!isReconnecting) {
                  isReconnecting = true;
                  reconnectAttempts++;
                  if (reconnectAttempts <= MAX_RECONNECT_ATTEMPTS) {
                    if (reconnectTimeout) clearTimeout(reconnectTimeout);
                    reconnectTimeout = setTimeout(() => {
                      connectToGeminiLive(failoverKey, true, false).catch(e => {
                        console.error("[Gemini Live] Auto-reconnect exception:", e);
                        isReconnecting = false;
                      });
                    }, 200);
                    return;
                  }
                }
              } else {
                console.log("[Gemini Live] Session closed.");
                return;
              }
              try {
                clientWs.send(JSON.stringify({ type: "status", status: "session_closed" }));
              } catch (e) { }
            }
          }
        });

        if (isHandover) {
          console.log(`[Gemini Live Handover] Standby Session #${thisSessionId} connected successfully on key (...${activeKey.slice(-6)}). Atomically switching active stream...`);
          const retiredSession = currentSession;
          currentSession = session;
          activeChessLiveSession = session;
          activeSessionId = thisSessionId;
          currentSessionKey = activeKey;
          reconnectAttempts = 0;
          isReconnecting = false;
          isHandingOver = false;
          scheduleNextWarmHandover();
          try {
            clientWs.send(JSON.stringify({ type: "status", status: "handover_complete", activeKeyMask: activeKey.slice(-6) }));
          } catch (e) { }
          setTimeout(() => {
            try {
              if (retiredSession) retiredSession.close();
            } catch (e) { }
          }, 3500);
        } else {
          console.log(`[Gemini Live] Active Session #${thisSessionId} established on key (...${activeKey.slice(-6)}).`);
          currentSession = session;
          activeChessLiveSession = session;
          activeSessionId = thisSessionId;
          currentSessionKey = activeKey;
          reconnectAttempts = 0;
          isReconnecting = false;
          if (reconnectTimeout) {
            clearTimeout(reconnectTimeout);
            reconnectTimeout = null;
          }
          scheduleNextWarmHandover();
          if (isClientAlive) {
            try {
              clientWs.send(JSON.stringify({ type: "status", status: "connected" }));
              if (!global._hasDeliveredStartupBriefing && isClientAlive && !isIntentionalClose && !isHandover) {
                global._hasDeliveredStartupBriefing = true;
                setTimeout(async () => {
                  try {
                    if (!isClientAlive || isIntentionalClose || !currentSession) return;
                    const { defaultStartupBriefingService } = require('../services/startup_briefing_service.cjs');
                    const briefing = await defaultStartupBriefingService.generateBriefing({ userName: 'Sam', force: false });
                    if (briefing && !briefing.alreadyDelivered && briefing.spokenScript) {
                      console.log('[Startup Briefing] Delivering morning briefing to Sam...');
                      if (clientWs && isClientAlive) {
                        try {
                          clientWs.send(JSON.stringify({
                            type: "briefing",
                            card: briefing.summary,
                            spokenScript: briefing.spokenScript
                          }));
                        } catch (_) {}
                      }
                      if (typeof currentSession.sendRealtimeInput === "function") {
                        currentSession.sendRealtimeInput({
                          text: `[SYSTEM NOTIFICATION: Sam just opened Friday. Deliver this briefing naturally and warmly like a close friend catching him up — relaxed, conversational, never like a stiff news anchor]: "${briefing.spokenScript}"`
                        });
                      }
                    }
                  } catch (bErr) {
                    console.warn('[Startup Briefing Error]:', bErr.message);
                  }
                }, 2500);
              }
            } catch (e) { }
          }
          // Flush any audio spoken at the very beginning while session was connecting
          if (earlyAudioBuffer && earlyAudioBuffer.length > 0) {
            console.log(`[Gemini Live] ⚡ Flushing ${earlyAudioBuffer.length} early audio packets to session #${thisSessionId}...`);
            const queuedAudio = earlyAudioBuffer;
            earlyAudioBuffer = [];
            for (const item of queuedAudio) {
              try {
                session.sendRealtimeInput({
                  audio: { data: item.audio, mimeType: "audio/pcm;rate=16000" }
                });
              } catch (audioErr) {
                console.error("[Gemini Early Audio Send Error]:", audioErr);
              }
            }
          }
        }
      } catch (err) {
        console.error("Error connecting to Gemini Live API:", err);
        const errMsg = String(err?.message || err);
        if (affectiveDialogSupported && /affectiveDialog|enableAffectiveDialog|unknown name|invalid/i.test(errMsg)) {
          affectiveDialogSupported = false;
          console.warn("[Gemini Live] Disabling enableAffectiveDialog after connection error; retrying without it.");
        }
        if (/RESOURCE_EXHAUSTED|429|quota|rate\s*limit/i.test(errMsg)) {
          markKeyCooldown(activeKey, 60000);
        }
        if (isHandover) {
          console.warn("[Gemini Live Handover] Handover attempt encountered error, active session continues running.");
          isHandingOver = false;
          scheduleNextWarmHandover();
          return;
        }
        if (isClientAlive && !isIntentionalClose && reconnectAttempts < MAX_RECONNECT_ATTEMPTS) {
          reconnectAttempts++;
          isReconnecting = true;
          const primaryLiveKey = getGeminiLiveApiKey();
          const failoverKey = (keyCooldowns.get(primaryLiveKey) || 0) > Date.now() ? getNextGeminiApiKey(currentSessionKey) : primaryLiveKey;
          console.log(`[Gemini Live] Retrying connection on key (...${failoverKey ? failoverKey.slice(-6) : "default"}) in 1000ms (attempt ${reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS})...`);
          if (reconnectTimeout) clearTimeout(reconnectTimeout);
          reconnectTimeout = setTimeout(() => {
            connectToGeminiLive(failoverKey, true, false).catch(e => console.error("[Gemini Live] Retry error:", e));
          }, 1000);
        } else {
          try {
            clientWs.send(JSON.stringify({
              type: "error",
              error: `Could not connect to Gemini: ${err.message || err}`
            }));
            clientWs.close();
          } catch (e) { }
        }
      }
    }

    clientWs.on("message", (rawMsg) => {
      try {
        const msg = JSON.parse(rawMsg.toString());
        if (msg.type === "user_speech" && typeof msg.text === "string" && msg.text.trim()) {
          latestUserTranscript = msg.text.trim();
          latestUserTranscriptTime = Date.now();
          if (isScrollPhrase(msg.text)) {
            console.log(`[Fast Scroll Client Speech Path] Detected scroll/swipe voice command in client speech: '${msg.text}'. Silencing TTS & executing immediately.`);
            isScrollSilentTurn = true;
            scrollSilenceExpiry = Date.now() + 8000;
            try { clientWs.send(JSON.stringify({ type: "interrupted" })); } catch (e) { }
            executeScrollVoiceCommand(msg.text);
          }
          const localHwCmd = classifyLocalHardwareCommand(msg.text);
          if (localHwCmd) {
            console.log(`[Local Hardware Fast-Path] Executing ${localHwCmd.type}:${localHwCmd.action} immediately (<5ms)`);
            handleLocalHardwareFastPath(localHwCmd, clientWs);
          }
          if (operatingMode === "OFFLINE") {
            if (isWakePhrase(msg.text)) {
              operatingMode = "ONLINE";
              allowTransitionConfirmationAudio = true;
              transitionConfirmationExpiry = Date.now() + 6000;
              console.log(`[Google Voice Wake] Detected strict wake phrase in client speech: '${msg.text}'. Restoring Friday to screen.`);
              try {
                clientWs.send(JSON.stringify({ type: "come_online" }));
              } catch (e) { }
              recordUserTurn(msg.text);
            } else {
              console.log(`[Offline Standby] Ignored client speech during offline mode: '${msg.text.slice(0, 60)}'`);
            }
          } else if (voiceOutputMode === "SILENT") {
            if (isVoiceModeWakePhrase(msg.text)) {
              voiceOutputMode = "NORMAL";
              allowTransitionConfirmationAudio = true;
              transitionConfirmationExpiry = Date.now() + 10000;
              console.log(`[Voice Mode Wake] Detected voice mode wake phrase in client speech: '${msg.text}'. Restoring voice output and command execution.`);
              broadcastVoiceMode("NORMAL");
              recordUserTurn(msg.text);
            } else {
              console.log(`[Silent Mode Standby] Client speech during silent mode: '${msg.text.slice(0, 60)}' (commands paused)`);
              recordUserTurn(msg.text);
            }
          } else {
            recordUserTurn(msg.text);
            if (!isScrollPhrase(msg.text)) {
              updateSessionEmotion(msg.text, true);
            }
          }
        }
        if (msg.type === "system_resume" || msg.type === "fast_wake") {
          operatingMode = "ONLINE";
          allowTransitionConfirmationAudio = true;
          transitionConfirmationExpiry = Date.now() + 8000;
          console.log("[WS] Received system_resume / fast_wake. Pre-warming audio & session...");
          if (!currentSession && !isReconnecting) {
            connectToGeminiLive(currentSessionKey, true, false).catch(() => { });
          }
          try {
            clientWs.send(JSON.stringify({ type: "resumed", status: "ready" }));
          } catch (e) { }
        } else if (msg.type === "come_online" || msg.type === "set_online") {
          operatingMode = "ONLINE";
          allowTransitionConfirmationAudio = true;
          transitionConfirmationExpiry = Date.now() + 6000;
          console.log("[WS] Client requested come_online. Operating mode: ONLINE");
        } else if (msg.type === "go_offline" || msg.type === "set_offline") {
          operatingMode = "OFFLINE";
          console.log("[WS] Client requested go_offline. Operating mode: OFFLINE");
        } else if (msg.type === "set_voice_mode" || msg.type === "setVoiceOutputMode") {
          const reqMode = String(msg.mode || "").toUpperCase().trim();
          const targetMode = (reqMode === "SILENT" || reqMode === "MUTE") ? "SILENT" : "NORMAL";
          voiceOutputMode = targetMode;
          if (targetMode === "SILENT") {
            try { clientWs.send(JSON.stringify({ type: "interrupted" })); } catch (e) { }
          }
          broadcastVoiceMode(voiceOutputMode);
        } else if ((msg.type === "text" || msg.type === "user_text") && typeof msg.text === "string" && msg.text.trim()) {
          const userTxt = msg.text.trim();
          latestUserTranscript = userTxt;
          latestUserTranscriptTime = Date.now();
          console.log(`[Client Text Input]: "${userTxt}"`);
          recordUserTurn(userTxt);
          if (operatingMode === "ONLINE" && voiceOutputMode === "NORMAL" && !isScrollPhrase(userTxt)) {
            updateSessionEmotion(userTxt, true);
          }
          const localHwCmd = classifyLocalHardwareCommand(userTxt);
          if (localHwCmd) {
            console.log(`[Local Hardware Fast-Path] Executing ${localHwCmd.type}:${localHwCmd.action} immediately from text (<5ms)`);
            handleLocalHardwareFastPath(localHwCmd, clientWs);
          }
          if (currentSession) {
            let sent = false;
            try {
              if (typeof currentSession.sendRealtimeInput === "function") {
                currentSession.sendRealtimeInput({ text: userTxt });
                sent = true;
              }
            } catch (e1) { }
            if (!sent) {
              try {
                if (typeof currentSession.sendClientContent === "function") {
                  currentSession.sendClientContent({
                    turns: [{ role: "user", parts: [{ text: userTxt }] }],
                    turnComplete: true
                  });
                  sent = true;
                }
              } catch (e2) { }
            }
            if (!sent) {
              try {
                if (typeof currentSession.send === "function") {
                  currentSession.send({
                    clientContent: {
                      turns: [{ role: "user", parts: [{ text: userTxt }] }],
                      turnComplete: true
                    }
                  });
                  sent = true;
                }
              } catch (e3) {
                console.error("[Gemini Text Send Error]:", e3);
              }
            }
          }
        }
        if (msg.audio) {
          lastClientAudioTime = Date.now();
          if (global._visionMetrics) global._visionMetrics.hadActivity = true;
          if (currentSession) {
            try {
              currentSession.sendRealtimeInput({
                audio: { data: msg.audio, mimeType: "audio/pcm;rate=16000" }
              });
            } catch (audioErr) {
              console.error("[Gemini Audio Send Error]:", audioErr);
            }
          } else {
            // Buffer early audio chunks while session is establishing so speech on startup is not dropped
            if (!earlyAudioBuffer) earlyAudioBuffer = [];
            if (earlyAudioBuffer.length < 150) { // Up to ~3.5s of early audio
              earlyAudioBuffer.push({ audio: msg.audio, force: msg.force });
            }
          }
        } else if (msg.type === "screen_share_status") {
          isScreenSharingActive = Boolean(msg.active);
          if (!msg.active) {
            latestScreenFrameBase64 = null;
          }
          console.log(`[Screen Vision] Client screen share status: active=${isScreenSharingActive}`);
        } else if (msg.type === "video" && msg.video) {
          const now = Date.now();
          latestScreenFrameBase64 = msg.video;
          lastScreenFrameTimestamp = now;

          if (defaultChessCoach.active) {
            defaultChessCoach.processFrame(msg.video).catch(() => {});
          }

          if (!isScreenSharingActive) {
            // Screen sharing is inactive - skip transmission to prevent WebSocket audio congestion
            return;
          }

          if (!global._visionMetrics) {
            global._visionMetrics = { framesSent: 0, lastMinSent: 0, hadActivity: false, lastFrameTime: 0 };
            setInterval(() => {
              const cpu = process.cpuUsage();
              // WS bufferedAmount is only available if ws is passed/captured; fallback to 0
              const wsBuffer = typeof ws !== 'undefined' && ws ? ws.bufferedAmount : 0;
              const state = global._visionMetrics.hadActivity ? "ACTIVE" : "IDLE";
              console.log(`[Vision Baseline][${state}] Frames sent last 60s: ${global._visionMetrics.framesSent} | CPU User: ${(cpu.user / 1000).toFixed(0)}ms System: ${(cpu.system / 1000).toFixed(0)}ms | WS Buffered: ${wsBuffer} bytes`);
              global._visionMetrics.lastMinSent = global._visionMetrics.framesSent;
              global._visionMetrics.framesSent = 0;
              global._visionMetrics.hadActivity = false;
            }, 60000);
          }

          // Visual Diff Gating & Adaptive Screen Rate:
          // Transmit immediately (450ms min interval) on significant change; throttle to keepalive (4500ms) on idle.
          const frameDiff = calculateFrameByteDiff(msg.video, lastSentScreenFrameBase64);
          const isSignificantChange = frameDiff >= 0.03;
          const requiredInterval = isSignificantChange ? 450 : 4500;

          if (now - lastLiveVideoFrameTime >= requiredInterval) {
            lastLiveVideoFrameTime = now;
            lastSentScreenFrameBase64 = msg.video;
            if (currentSession) {
              try {
                currentSession.sendRealtimeInput({
                  video: { data: msg.video, mimeType: "image/jpeg" }
                });
                global._visionMetrics.framesSent++;
                const frameSize = Buffer.byteLength(msg.video, 'base64');
                const gap = global._visionMetrics.lastFrameTime ? (now - global._visionMetrics.lastFrameTime) : 0;
                global._visionMetrics.lastFrameTime = now;
                console.log(`[Vision Dispatch] Sent frame to Gemini | Diff: ${(frameDiff * 100).toFixed(1)}% | Trigger: ${isSignificantChange ? 'change' : 'keepalive'} | Size: ${frameSize} bytes | Gap: ${gap}ms | Timestamp: ${now}`);
              } catch (videoErr) {
                console.error("[Gemini Video Frame Send Error]:", videoErr);
              }
            }
          }
        } else if (msg.type === "toolResponse") {
          if (msg.id && pendingToolTimeouts.has(msg.id)) {
            clearTimeout(pendingToolTimeouts.get(msg.id));
            pendingToolTimeouts.delete(msg.id);
          }
          if (currentSession) {
            try {
              currentSession.sendToolResponse({
                functionResponses: [
                  {
                    name: msg.name || "tool",
                    response: { output: msg.output || { result: "Done." } },
                    id: msg.id
                  }
                ]
              });
            } catch (err) {
              console.error("[Tool Response Forward Error]:", err);
            }
          }
        }
      } catch (e) {
        console.error("Error editing/forwarding client frame message:", e);
      }
    });

    clientWs.on("close", () => {
      console.log("Client disconnected, closing Gemini session");
      if (activeClientWs === clientWs) {
        activeClientWs = null;
      }
      isClientAlive = false;
      isIntentionalClose = true;
      earlyAudioBuffer = [];
      for (const [id, timer] of pendingToolTimeouts.entries()) {
        clearTimeout(timer);
      }
      pendingToolTimeouts.clear();
      if (handoverTimer) {
        clearTimeout(handoverTimer);
        handoverTimer = null;
      }
      if (reconnectTimeout) {
        clearTimeout(reconnectTimeout);
        reconnectTimeout = null;
      }
      if (currentSession) {
        if (activeChessLiveSession === currentSession) {
          activeChessLiveSession = null;
        }
        try {
          currentSession.close();
        } catch (e) { }
      }
    });

    // Start initial Gemini Live session
    await connectToGeminiLive(initialKey, false, false);
  });
  app.use("/assets", import_express.default.static(import_path2.default.join(process.cwd(), "assets")));
  try {
    if (process.env.NODE_ENV === "development") {
      const { createServer: createViteServer } = await import("vite");
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: "spa"
      });
      app.use(vite.middlewares);
    } else {
      const distPath = import_path2.default.join(process.cwd(), "dist");
      app.use(import_express.default.static(distPath));
      app.get("*", (req, res) => {
        res.sendFile(import_path2.default.join(distPath, "index.html"));
      });
    }
  } catch (err) {
    const distPath = import_path2.default.join(process.cwd(), "dist");
    app.use(import_express.default.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(import_path2.default.join(distPath, "index.html"));
    });
  }
  function broadcastIndexStatus(statusData) {
    const payload = JSON.stringify({ type: "index_status", data: statusData });
    for (const client of wss.clients) {
      if (client.readyState === 1 /* OPEN */) {
        try { client.send(payload); } catch { }
      }
    }
  }
  function broadcastIndexProgress(progData) {
    const payload = JSON.stringify({ type: "index_progress", data: progData });
    for (const client of wss.clients) {
      if (client.readyState === 1 /* OPEN */) {
        try { client.send(payload); } catch { }
      }
    }
  }
  projectIndex.on("status_change", broadcastIndexStatus);
  projectIndex.on("progress", broadcastIndexProgress);

  let lastBroadcastMediaStr = '';
  function broadcastMediaState(mediaData) {
    const payload = JSON.stringify({ type: "media_state", data: mediaData });
    if (payload === lastBroadcastMediaStr) return;
    lastBroadcastMediaStr = payload;
    for (const client of wss.clients) {
      if (client.readyState === 1 /* OPEN */) {
        try { client.send(payload); } catch { }
      }
    }
  }
  mediaController.startBackgroundMonitor(2500, broadcastMediaState);

  discordBridge.on("desktop_notify", (data) => {
    // 1. Direct native IPC to Electron main process (guarantees Dynamic Island displays 24/7 even when mic is off or in tray)
    if (typeof process.send === "function") {
      try { process.send({ type: "desktop_notify", data }); } catch { }
    }
    // 2. Also broadcast to any connected frontend UI websockets
    const payload = JSON.stringify({ type: "discord_notify", data });
    for (const client of wss.clients) {
      if (client.readyState === 1 /* OPEN */) {
        try { client.send(payload); } catch { }
      }
    }
  });

  // Receive IPC dispatch requests from Electron main process
  if (typeof process.on === "function") {
    process.on("message", async (msg) => {
      if (msg && msg.type === "discord_send") {
        try {
          await discordBridge.sendMessage(msg.channel || msg.channelId || "friday-chat", msg.message || msg.text);
        } catch (e) {
          console.error("[Discord Bridge IPC Error]:", e.message);
        }
      }
    });
  }

  // Connect Passive Discord Command Listener (Listens for !pc lock with 0 duplicate chat replies)
  discordBridge.start().catch((e) => {
    console.warn('[FRIDAY Passive Link] Start info:', e?.message || e);
  });

  // Start Automated Tuition Reminder Engine
  tuitionScheduler.startScheduler({
    wss,
    discordBridge,
    processSend: typeof process.send === 'function' ? process.send.bind(process) : null
  });

  server.listen(PORT, "127.0.0.1", () => {
    logStartup(`FRIDAY V2 server started on http://localhost:${PORT}`);
    console.log(`[Server] Running on http://localhost:${PORT}`);
    ensureDesktopAgent().catch(
      (e) => console.warn(`[Desktop Agent] Boot probe failed: ${e?.message || e}`)
    );
  });

  const cleanupServerAgent = () => {
    if (serverAgentProcess) {
      try {
        const pid = serverAgentProcess.pid;
        if (process.platform === 'win32') {
          require('child_process').execSync(`taskkill /pid ${pid} /F`, { stdio: 'ignore' });
        } else {
          serverAgentProcess.kill();
        }
      } catch { }
      serverAgentProcess = null;
    }
  };
  process.on('exit', cleanupServerAgent);
  process.on('SIGINT', () => { cleanupServerAgent(); process.exit(0); });
  process.on('SIGTERM', () => { cleanupServerAgent(); process.exit(0); });
}
startServer().catch((error) => {
  console.error("Failed to start server startup sequence:", error);
});
//# sourceMappingURL=server.cjs.map
