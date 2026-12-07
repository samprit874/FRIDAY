/* ===========================================================================
 * FRIDAY — Tuition Scheduler & Proactive Reminder Engine
 * ---------------------------------------------------------------------------
 * Automatically tracks the user's weekly tuition/class schedule (loaded from memories) and delivers:
 * 1. Proactive reminder 4-5 hours prior to each tuition on that specific day
 * 2. Bedtime preview at night (9:00 PM - 10:30 PM) for next morning's tuitions
 * 3. Morning / PC-wake catch-up reminder if PC was asleep during pre-class window
 *
 * Multi-channel delivery:
 * • Dynamic Island desktop overlay & screen notification
 * • Native Windows Desktop Notification
 * • Native Spoken Voice Announcement (PowerShell SAPI Speech)
 * • Frontend WebSockets & optional Discord Bridge sync
 * ========================================================================= */

'use strict';

const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');

const TUITION_SCHEDULE = {
  Sunday: [],
  Monday: [],
  Tuesday: [],
  Wednesday: [],
  Thursday: [],
  Friday: [],
  Saturday: []
};

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

class TuitionScheduler {
  constructor() {
    this.schedule = { ...TUITION_SCHEDULE };
    this.intervalTimer = null;
    this.wss = null;
    this.discordBridge = null;
    this.processSend = null;
    this.historyFile = this._getHistoryFilePath();
    this.remindedKeys = this._loadHistory();
    this.voiceEnabled = true;
    this.lastVoiceSpeakTime = 0;
    this.loadScheduleFromMemoryFiles();
  }

  _getHistoryFilePath() {
    const candidates = [
      path.join(process.env.FRIDAY_DATA_DIR || '', 'tuition_reminders_history.json'),
      path.join(process.env.APPDATA || '', 'FRIDAY', 'tuition_reminders_history.json'),
      path.join(__dirname, '..', 'data', 'tuition_reminders_history.json')
    ];
    for (const c of candidates) {
      if (c && fs.existsSync(path.dirname(c))) return c;
    }
    return path.join(__dirname, '..', 'data', 'tuition_reminders_history.json');
  }

  _loadHistory() {
    try {
      if (fs.existsSync(this.historyFile)) {
        const raw = fs.readFileSync(this.historyFile, 'utf8');
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return new Set(parsed);
      }
    } catch {}
    return new Set();
  }

  _saveHistory() {
    try {
      const arr = Array.from(this.remindedKeys);
      // Keep only recent 100 entries to prevent growth
      const trimmed = arr.slice(-100);
      fs.writeFileSync(this.historyFile, JSON.stringify(trimmed, null, 2), 'utf8');
    } catch {}
  }

  startScheduler(options = {}) {
    if (options.wss) this.wss = options.wss;
    if (options.discordBridge) this.discordBridge = options.discordBridge;
    if (options.processSend) this.processSend = options.processSend;
    else if (typeof process.send === 'function') this.processSend = process.send.bind(process);

    console.log('[Tuition Scheduler] ⏰ Tuition Reminder Engine initialized.');
    
    // Immediate evaluation on startup
    this.evaluateReminders();

    // Periodic evaluation every 30 seconds
    if (this.intervalTimer) clearInterval(this.intervalTimer);
    this.intervalTimer = setInterval(() => {
      try {
        this.evaluateReminders();
      } catch (err) {
        console.error('[Tuition Scheduler] Error during evaluation cycle:', err);
      }
    }, 30000);
    this.intervalTimer.unref?.();
  }

  stopScheduler() {
    if (this.intervalTimer) {
      clearInterval(this.intervalTimer);
      this.intervalTimer = null;
    }
  }

  getTodayName(date = new Date()) {
    return DAY_NAMES[date.getDay()];
  }

  getTomorrowName(date = new Date()) {
    return DAY_NAMES[(date.getDay() + 1) % 7];
  }

  getTuitionsForDay(dayInput) {
    if (!dayInput || typeof dayInput !== 'string') return [];
    const clean = dayInput.trim().toLowerCase();
    if (clean === 'today') return this.getTodayTuitions();
    if (clean === 'tomorrow') return this.getTomorrowTuitions();
    const matched = DAY_NAMES.find(d => d.toLowerCase() === clean || d.toLowerCase().startsWith(clean));
    if (matched) {
      return this.schedule[matched] || [];
    }
    return [];
  }

  getTodayTuitions(date = new Date()) {
    const day = this.getTodayName(date);
    return this.schedule[day] || [];
  }

  getTomorrowTuitions(date = new Date()) {
    const day = this.getTomorrowName(date);
    return this.schedule[day] || [];
  }

  parseScheduleFromMemoryText(text) {
    if (!text || typeof text !== 'string') return null;
    const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const dayIndices = [];
    for (const day of days) {
      const re = new RegExp(`\\b${day}\\b`, 'gi');
      let m;
      while ((m = re.exec(text)) !== null) {
        if (day.toLowerCase() === 'friday') {
          const before = text.slice(Math.max(0, m.index - 15), m.index).toLowerCase();
          const after = text.slice(m.index + m[0].length, Math.min(text.length, m.index + m[0].length + 15)).toLowerCase();
          if (/desktop\s*|hey\s*|dear\s*|ok\s*|okay\s*/.test(before) || /^\s*(?:must|will|should|is|remind|can|server|bot|app)/.test(after)) {
            continue;
          }
        }
        dayIndices.push({ day, index: m.index });
      }
    }
    if (dayIndices.length === 0) return null;
    dayIndices.sort((a, b) => a.index - b.index);

    const uniqueDays = [];
    const seen = new Set();
    for (const item of dayIndices) {
      const lower = item.day.toLowerCase();
      if (!seen.has(lower)) {
        seen.add(lower);
        uniqueDays.push(item);
      }
    }
    uniqueDays.sort((a, b) => a.index - b.index);

    const parsedSchedule = {};
    days.forEach(d => { parsedSchedule[d] = []; });

    for (let i = 0; i < uniqueDays.length; i++) {
      const current = uniqueDays[i];
      const nextIndex = (i + 1 < uniqueDays.length) ? uniqueDays[i + 1].index : text.length;
      let segment = text.slice(current.index + current.day.length, nextIndex).trim();
      segment = segment.replace(/^[:\s(-]+/, '').replace(/[,.\s)-]+$/, '').trim();

      if (/^(?:free|no\s*tuition|none|holiday|off|rest)/i.test(segment)) {
        parsedSchedule[current.day] = [];
        continue;
      }

      const timeRegex = /(?:([A-Za-z\s]+?)\s*(?:at|-|:)?\s*)?(\d{1,2}(?::\d{2})?\s*(?:AM|PM|am|pm))(?:\s*(?:at|-|:)?\s*([A-Za-z\s]+))?/g;
      let match;
      const classes = [];
      while ((match = timeRegex.exec(segment)) !== null) {
        let subj = (match[1] || match[3] || '').trim();
        subj = subj.replace(/tuition|class/gi, '').replace(/^[-:,(]+/, '').replace(/[-:),]+$/, '').trim();
        subj = subj.replace(/\band\b/gi, '').trim();
        const rawTime = (match[2] || '').trim().toUpperCase();
        if (!rawTime) continue;
        const tMatch = rawTime.match(/(\d{1,2})(?::(\d{2}))?\s*(AM|PM)/i);
        if (!tMatch) continue;
        let hour = parseInt(tMatch[1], 10);
        const minute = tMatch[2] ? parseInt(tMatch[2], 10) : 0;
        const ampm = tMatch[3].toUpperCase();
        if (ampm === 'PM' && hour < 12) hour += 12;
        if (ampm === 'AM' && hour === 12) hour = 0;
        if (!subj) subj = 'Tuition';
        classes.push({
          subject: subj,
          time: `${parseInt(tMatch[1], 10)}:${String(minute).padStart(2, '0')} ${ampm}`,
          hour,
          minute
        });
      }
      parsedSchedule[current.day] = classes;
    }

    const totalClasses = Object.values(parsedSchedule).reduce((acc, list) => acc + list.length, 0);
    const explicitlyConfiguredDays = uniqueDays.length;
    if (totalClasses === 0 && explicitlyConfiguredDays < 4) {
      return null;
    }
    if (explicitlyConfiguredDays < 2 && totalClasses < 2) {
      return null;
    }

    return parsedSchedule;
  }

  syncFromMemories(memories) {
    if (!Array.isArray(memories) || memories.length === 0) return false;
    const candidates = memories.filter(m => {
      const t = (m.text || '').toLowerCase();
      return (
        (t.includes('tuition schedule') ||
        t.includes('weekly tuition') ||
        t.includes('tuition routine') ||
        t.includes('tuitions') ||
        m.category === 'schedule') &&
        !t.includes('proactively remind') &&
        !t.includes('verbally remind')
      );
    });

    for (let i = candidates.length - 1; i >= 0; i--) {
      const parsed = this.parseScheduleFromMemoryText(candidates[i].text);
      if (parsed) {
        this.schedule = parsed;
        console.log('[Tuition Scheduler] 🔄 Updated schedule dynamically from persistent memories.');
        return true;
      }
    }
    return false;
  }

  loadScheduleFromMemoryFiles() {
    const candidatePaths = [
      path.join(process.env.APPDATA || '', 'FRIDAY', 'memories.json'),
      path.join(process.env.FRIDAY_DATA_DIR || '', 'memories.json'),
      path.join(__dirname, '..', '..', 'data', 'memories', 'memories.json'),
      path.join(__dirname, '..', '..', 'data', 'memories', 'latest.json'),
      path.join(__dirname, '..', '..', 'memories.json'),
      path.join(__dirname, '..', '..', 'friday-discord-bot', 'memories.json')
    ];

    for (const p of candidatePaths) {
      try {
        if (p && fs.existsSync(p)) {
          const raw = fs.readFileSync(p, 'utf8');
          const parsed = JSON.parse(raw);
          const list = Array.isArray(parsed) ? parsed : (parsed.memories || []);
          if (list.length > 0 && this.syncFromMemories(list)) {
            return true;
          }
        }
      } catch {}
    }
    return false;
  }

  getTomorrowMorningTuitions(date = new Date()) {
    const list = this.getTomorrowTuitions(date);
    // Morning tuitions are classes scheduled before 12:00 PM
    return list.filter(t => t.hour < 12);
  }

  getDateKey(date = new Date()) {
    const pad = n => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  evaluateReminders(now = new Date()) {
    const dateKey = this.getDateKey(now);
    const dayName = this.getTodayName(now);
    const currentMinutes = now.getHours() * 60 + now.getMinutes();

    // ─── 1. Check Today's Tuitions (4-5 Hours Before Trigger & Morning Catch-up) ───
    const todayClasses = this.getTodayTuitions(now);
    for (const item of todayClasses) {
      const classMinutes = item.hour * 60 + item.minute;
      const diffMinutes = classMinutes - currentMinutes;
      const itemKey = `${dateKey}_pre_${item.subject}_${item.time}`;

      // Window: 4 to 5 hours ahead (230 to 305 minutes)
      const is4to5HoursAhead = diffMinutes >= 230 && diffMinutes <= 305;
      
      // Catch-up Window: If class is starting within 1 to 4 hours (60 to 240 minutes) 
      // and has NOT been reminded yet (e.g. computer was turned off at 3 AM)
      const isCatchUpTime = diffMinutes > 30 && diffMinutes < 230 && !this.remindedKeys.has(itemKey);

      if ((is4to5HoursAhead || isCatchUpTime) && !this.remindedKeys.has(itemKey)) {
        this.remindedKeys.add(itemKey);
        this._saveHistory();

        const hoursAhead = (diffMinutes / 60).toFixed(1);
        const title = `📚 Tuition Reminder: ${item.subject}`;
        const message = is4to5HoursAhead
          ? `Hey! Heads up: You have ${item.subject} tuition today at ${item.time} (in about ${hoursAhead} hours).`
          : `Hey! Quick reminder: You have ${item.subject} tuition today at ${item.time} (in ${Math.round(diffMinutes)} minutes).`;
        const speech = is4to5HoursAhead
          ? `Hey! Just a reminder, you have ${item.subject} tuition today at ${item.time}, in about ${Math.round(diffMinutes / 60)} hours.`
          : `Hey! Quick heads up, your ${item.subject} tuition is today at ${item.time}!`;

        console.log(`[Tuition Scheduler] 🔔 Triggering pre-class reminder for ${item.subject} (${item.time})`);
        this.broadcastReminder({
          type: 'tuition_upcoming',
          subject: item.subject,
          time: item.time,
          hoursAhead,
          title,
          message,
          speech
        });
      }
    }

    // ─── 2. Night-Time Reminder for Next Day Morning Tuitions (9:00 PM - 10:30 PM) ───
    // 21:00 = 1260 mins, 22:30 = 1350 mins
    const isNightTime = currentMinutes >= 1260 && currentMinutes <= 1350;
    const nightKey = `${dateKey}_night_morning_preview`;

    if (isNightTime && !this.remindedKeys.has(nightKey)) {
      this.remindedKeys.add(nightKey);
      this._saveHistory();

      const tomorrowDay = this.getTomorrowName(now);
      const morningClasses = this.getTomorrowMorningTuitions(now);

      let title = `🌙 Tomorrow's Tuition Preview (${tomorrowDay})`;
      let message = '';
      let speech = '';

      if (morningClasses.length > 0) {
        const classDetails = morningClasses.map(c => `${c.subject} at ${c.time}`).join(', ');
        message = `Good evening! Tomorrow morning (${tomorrowDay}), you have: ${classDetails}. Rest up and sleep well! ✨`;
        speech = `Good evening! Quick heads up for tomorrow morning: you have ${classDetails}. Sleep well!`;
      } else {
        const allTomorrow = this.getTomorrowTuitions(now);
        if (allTomorrow.length > 0) {
          const laterClasses = allTomorrow.map(c => `${c.subject} at ${c.time}`).join(', ');
          message = `Good evening! No early morning tuitions tomorrow (${tomorrowDay}), but later you have ${laterClasses}.`;
          speech = `Good evening! No morning tuition tomorrow, but later in the day you have ${laterClasses}.`;
        } else {
          message = `Good evening! No tuitions scheduled for tomorrow (${tomorrowDay}). Sleep well!`;
          speech = `Good evening! No tuitions scheduled for tomorrow. Have a good night!`;
        }
      }

      console.log(`[Tuition Scheduler] 🌙 Triggering night-time morning preview for ${tomorrowDay}`);
      this.broadcastReminder({
        type: 'tuition_night_preview',
        tomorrowDay,
        title,
        message,
        speech
      });
    }
  }

  broadcastReminder(data) {
    const { title, message, speech, type } = data;

    // 1. Electron Desktop Dynamic Island & Native Notification via IPC
    if (this.processSend) {
      try {
        this.processSend({
          type: 'desktop_notify',
          data: {
            type: 'tuition_reminder',
            subType: type,
            title: title || '📚 FRIDAY Tuition Reminder',
            message: message,
            author: 'FRIDAY',
            icon: '📚',
            timestamp: Date.now()
          }
        });
      } catch (err) {
        console.warn('[Tuition Scheduler] IPC desktop_notify error:', err.message);
      }
    }

    // 2. Broadcast to connected Desktop WebUI clients via WebSocket
    if (this.wss && this.wss.clients) {
      const payload = JSON.stringify({
        type: 'tuition_reminder',
        data: {
          title,
          message,
          timestamp: Date.now(),
          subType: type
        }
      });
      for (const client of this.wss.clients) {
        if (client.readyState === 1 /* OPEN */) {
          try { client.send(payload); } catch {}
        }
      }
    }

    // 3. Spoken companion announcement (Windows SAPI TTS)
    if (speech && this.voiceEnabled) {
      this.speakAnnouncement(speech);
    }

    // 4. Send to Discord channel if configured
    if (this.discordBridge && typeof this.discordBridge.sendMessage === 'function') {
      try {
        this.discordBridge.sendMessage('friday-chat', `⏰ **FRIDAY Tuition Alert**\n${message}`).catch(() => {});
      } catch {}
    }
  }

  speakAnnouncement(text) {
    const now = Date.now();
    // Debounce speech to avoid overlapping announcements
    if (now - this.lastVoiceSpeakTime < 10000) return;
    this.lastVoiceSpeakTime = now;

    const safeText = text.replace(/"/g, '`').replace(/'/g, '').replace(/[\r\n]+/g, ' ');
    const psCmd = `Add-Type -AssemblyName System.Speech; $synth = New-Object System.Speech.Synthesis.SpeechSynthesizer; try { $synth.SelectVoiceByHints([System.Speech.Synthesis.VoiceGender]::Female) } catch {}; $synth.Rate = 1; $synth.Speak("${safeText}")`;

    exec(`powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "${psCmd}"`, { windowsHide: true, timeout: 12000 }, (err) => {
      if (err) {
        console.warn('[Tuition Scheduler] Spoken announcement notice:', err.message);
      }
    });
  }

  getWeeklySummary() {
    return {
      schedule: this.schedule,
      today: {
        day: this.getTodayName(),
        tuitions: this.getTodayTuitions()
      },
      tomorrow: {
        day: this.getTomorrowName(),
        tuitions: this.getTomorrowTuitions(),
        morningTuitions: this.getTomorrowMorningTuitions()
      }
    };
  }

  getFormattedScheduleText() {
    const lines = ["Weekly Schedule:"];
    for (const day of DAY_NAMES) {
      const classes = this.schedule[day] || [];
      if (classes.length === 0) {
        lines.push(`• ${day}: Free (no tuition)`);
      } else {
        const classStr = classes.map(c => `${c.subject} at ${c.time}`).join(', ');
        lines.push(`• ${day}: ${classStr}`);
      }
    }
    return lines.join('\n');
  }
}

module.exports = new TuitionScheduler();
