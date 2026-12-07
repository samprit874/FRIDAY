/**
 * work_pace_engine.cjs
 * Contextual Mood & Adaptive Work Pace Engine for FRIDAY.
 * 
 * Analyzes active foreground application and window context to adapt Friday's
 * vocal brevity, tone, theme styling, and filler suppression (e.g. Deep Work Mode
 * vs Relaxed Browsing).
 */

const WORK_MODES = Object.freeze({
  DEEP_WORK: 'deep_work',
  FOCUS_DND: 'focus_dnd',
  RELAXED: 'relaxed',
  CASUAL: 'casual'
});

const DEEP_WORK_PROCESSES = new Set([
  'code.exe', 'cursor.exe', 'antigravity.exe', 'windowsterminal.exe',
  'powershell.exe', 'cmd.exe', 'pycharm.exe', 'pycharm64.exe',
  'webstorm.exe', 'webstorm64.exe', 'idea.exe', 'idea64.exe',
  'obsidian.exe', 'sublime_text.exe', 'devenv.exe', 'neovim.exe', 'nvim.exe'
]);

const RELAXED_PROCESSES = new Set([
  'chrome.exe', 'brave.exe', 'msedge.exe', 'firefox.exe',
  'spotify.exe', 'discord.exe', 'slack.exe'
]);

const DND_PROCESSES = new Set([
  'vlc.exe', 'steam.exe', 'epicgameslauncher.exe'
]);

class WorkPaceEngine {
  constructor() {
    this.currentMode = WORK_MODES.CASUAL;
  }

  /**
   * Classify active work mode based on process name and window title.
   */
  classifyWorkMode(processName, windowTitle = '') {
    const proc = (processName || '').toLowerCase().trim();
    const title = (windowTitle || '').toLowerCase().trim();

    if (DEEP_WORK_PROCESSES.has(proc) || /antigravity|visual studio code|terminal|powershell|neovim/i.test(title)) {
      return WORK_MODES.DEEP_WORK;
    }

    if (DND_PROCESSES.has(proc) || /fullscreen|cinema|movie|gameplay/i.test(title)) {
      return WORK_MODES.FOCUS_DND;
    }

    if (RELAXED_PROCESSES.has(proc) || /youtube|netflix|reddit|twitch/i.test(title)) {
      return WORK_MODES.RELAXED;
    }

    return WORK_MODES.CASUAL;
  }

  /**
   * Return speech rate, sentence limits, and theme tone for given mode.
   */
  getSpeechConstraints(mode = this.currentMode) {
    switch (mode) {
      case WORK_MODES.DEEP_WORK:
        return {
          maxSentences: 1,
          speechRate: 1.15,
          allowFillers: false,
          themeTone: 'focus_cyan',
          whisper: false
        };
      case WORK_MODES.FOCUS_DND:
        return {
          maxSentences: 1,
          speechRate: 1.0,
          allowFillers: false,
          themeTone: 'stealth_dark',
          whisper: true
        };
      case WORK_MODES.RELAXED:
        return {
          maxSentences: 3,
          speechRate: 1.0,
          allowFillers: true,
          themeTone: 'aurora_purple',
          whisper: false
        };
      case WORK_MODES.CASUAL:
      default:
        return {
          maxSentences: 2,
          speechRate: 1.0,
          allowFillers: true,
          themeTone: 'default_neon',
          whisper: false
        };
    }
  }

  /**
   * Filter and format Friday's spoken response according to active work mode.
   */
  formatResponse(rawText, mode = this.currentMode) {
    if (!rawText || typeof rawText !== 'string') return '';

    let text = rawText.trim();

    // 1. Strip conversational preambles
    const fillerPatterns = [
      /^(?:Sure\s+thing|Alright|You\s+got\s+it|On\s+it|Right\s+on\s+it|Gotcha|Consider\s+it\s+done),?\s*(?:Sam!?)?[!.]?/i,
      /^I'll\s+(?:take\s+care\s+of\s+that|get\s+that\s+going|handle\s+that)\s+(?:right\s+away|for\s+you|now)\.?[!.]?/i,
      /^Let\s+me\s+(?:help\s+with\s+that|get\s+started)\.?[!.]?/i
    ];

    let changed = true;
    while (changed) {
      changed = false;
      for (const pat of fillerPatterns) {
        if (pat.test(text)) {
          text = text.replace(pat, '').trim();
          changed = true;
        }
      }
    }

    // 2. Strip conversational closers
    text = text.replace(/\s*(?:Let\s+me\s+know(?:\s+if\s+you\s+want\s+me\s+to\s+fix\s+it)?!*|Feel\s+free\s+to\s+ask.*|Hope\s+that\s+helps.*)$/i, '');

    const constraints = this.getSpeechConstraints(mode);
    if (constraints.maxSentences === 1) {
      // Split into sentences (period/punctuation followed by whitespace)
      const sentences = text.split(/(?<=[.!?])\s+/);
      const valid = sentences.map(s => s.trim()).filter(s => s.length > 0);
      if (valid.length > 0) {
        return valid[0];
      }
    }

    return text.trim();
  }
}

const defaultWorkPaceEngine = new WorkPaceEngine();

module.exports = {
  WorkPaceEngine,
  WORK_MODES,
  defaultWorkPaceEngine
};
