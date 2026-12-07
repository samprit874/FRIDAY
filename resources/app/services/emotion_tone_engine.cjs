'use strict';

/**
 * emotion_tone_engine.cjs
 * Adaptive Emotional Attunement & Human Tone Engine for FRIDAY Live Voice.
 *
 * Tracks Sam's rolling emotional state across voice transcripts (English,
 * Bengali, Hinglish) and produces mood-aligned tone profiles, Live API context
 * shift cues, and natural, non-repetitive companion fillers.
 */

const MOODS = Object.freeze({
  SAD_HURT: 'sad_hurt',
  STRESSED_FRUSTRATED: 'stressed_frustrated',
  TIRED_DRAINED: 'tired_drained',
  EXCITED_HAPPY: 'excited_happy',
  PLAYFUL_TEASING: 'playful_teasing',
  FOCUSED_SERIOUS: 'focused_serious',
  CALM_NEUTRAL: 'calm_neutral'
});

const SENSITIVE_MOODS = new Set([
  MOODS.SAD_HURT,
  MOODS.STRESSED_FRUSTRATED,
  MOODS.TIRED_DRAINED
]);

const TONE_PROFILES = Object.freeze({
  [MOODS.SAD_HURT]: {
    mood: MOODS.SAD_HURT,
    pace: 'gentle_slow',
    warmth: 'high',
    humorAllowed: false,
    comfortFirst: true,
    useNameSparsely: true,
    guidance: 'Sam sounds hurt, sad, or lonely. Drop all hype. Speak softly, slowly, and warmly. Listen first, validate his feelings genuinely, and stay gentle.'
  },
  [MOODS.STRESSED_FRUSTRATED]: {
    mood: MOODS.STRESSED_FRUSTRATED,
    pace: 'calm_steady',
    warmth: 'grounded',
    humorAllowed: false,
    comfortFirst: true,
    useNameSparsely: true,
    guidance: 'Sam sounds stressed, overwhelmed, or frustrated. Stay calm, steady, and grounded. Acknowledge the friction without fake cheerfulness or jokes, and help cleanly.'
  },
  [MOODS.TIRED_DRAINED]: {
    mood: MOODS.TIRED_DRAINED,
    pace: 'gentle_slow',
    warmth: 'soft',
    humorAllowed: false,
    comfortFirst: true,
    useNameSparsely: true,
    guidance: 'Sam sounds tired or low-energy. Keep your voice soft, relaxed, and unhurried. Keep replies light and easy on his ears — no loud exclamations.'
  },
  [MOODS.EXCITED_HAPPY]: {
    mood: MOODS.EXCITED_HAPPY,
    pace: 'lively',
    warmth: 'bright',
    humorAllowed: true,
    comfortFirst: false,
    useNameSparsely: true,
    guidance: 'Sam is genuinely excited or happy! Match his warmth and celebration naturally like a close friend who is genuinely stoked for him.'
  },
  [MOODS.PLAYFUL_TEASING]: {
    mood: MOODS.PLAYFUL_TEASING,
    pace: 'natural_relaxed',
    warmth: 'playful',
    humorAllowed: true,
    comfortFirst: false,
    useNameSparsely: true,
    guidance: 'Sam is joking or bantering. Lean into light, witty, effortless friend banter with natural timing.'
  },
  [MOODS.FOCUSED_SERIOUS]: {
    mood: MOODS.FOCUSED_SERIOUS,
    pace: 'crisp_brief',
    warmth: 'steady',
    humorAllowed: false,
    comfortFirst: false,
    useNameSparsely: true,
    guidance: 'Sam is locked into technical or serious problem-solving. Be sharp, clear, conversational, and concise without fluff or forced jokes.'
  },
  [MOODS.CALM_NEUTRAL]: {
    mood: MOODS.CALM_NEUTRAL,
    pace: 'natural_relaxed',
    warmth: 'warm',
    humorAllowed: true,
    comfortFirst: false,
    useNameSparsely: true,
    guidance: 'Everyday relaxed friend vibe. Speak naturally like a real person on a voice call — unforced warmth, varied rhythm, zero robotic catchphrases.'
  }
});

const CUE_RULES = [
  {
    mood: MOODS.SAD_HURT,
    patterns: [
      /\b(sad|lonely|alone|heartbroken|upset|depressed|hopeless|crying|cried|hurt|hurting|broken|miss her|miss him|miss you|feeling low|really low|not okay|bad day)\b/i,
      /\b(mon kharap|kharap lagche|valo lagche na|bhalo lagche na|kosto|eka lagche|kanna|kandchi|ador|miss korchi)\b/i,
      /(?:😭|😢|🥺|💔|😞|😔)/
    ]
  },
  {
    mood: MOODS.TIRED_DRAINED,
    patterns: [
      /\b(tired|exhausted|sleepy|drained|burnt out|burnout|worn out|barely slept|no sleep|dead tired|fatigue|so sleepy|headache)\b/i,
      /\b(khub tired|ghum pacche|ghum|klanto|matha kaaj korche na|Matha betha|thak lagche)\b/i
    ]
  },
  {
    mood: MOODS.STRESSED_FRUSTRATED,
    patterns: [
      /\b(ugh|stressed|overwhelmed|frustrated|annoyed|angry|pissed|mad|fed up|driving me crazy|nothing is working|not working|keeps failing|stuck on this|hate this|panic|anxious)\b/i,
      /\b(matha nosto|birokto|ki jhamela|hocche na|kaj korche na|tension)\b/i
    ]
  },
  {
    mood: MOODS.EXCITED_HAPPY,
    patterns: [
      /\b(let'?s go+|finally worked|awesome|amazing|insane|so happy|pumped|stoked|hyped|best day|nailed it|crushed it|yay|woohoo)\b/i,
      /!!+/,
      /(?:🔥|🎉|🥳|🤩)/
    ]
  },
  {
    mood: MOODS.PLAYFUL_TEASING,
    patterns: [
      /\b(haha+|hehe+|lol|lmao|rofl|just kidding|jk|messing with|teasing|pagli|pagol|bruh)\b/i,
      /(?:😂|🤣|😜|😏)/
    ]
  },
  {
    mood: MOODS.FOCUSED_SERIOUS,
    patterns: [
      /\b(debug|race condition|stack trace|error|bug|exception|architecture|refactor|analyze|explain why|how does|server\.cjs|latency|deadlock|memory leak|urgent|serious)\b/i
    ]
  }
];

function getToneProfile(mood) {
  return TONE_PROFILES[mood] || TONE_PROFILES[MOODS.CALM_NEUTRAL];
}

function buildState(mood, confidence, intensity, neutralStreak = 0) {
  const profile = getToneProfile(mood);
  return {
    mood: profile.mood,
    confidence,
    intensity,
    humorAllowed: profile.humorAllowed,
    comfortFirst: profile.comfortFirst,
    pace: profile.pace,
    warmth: profile.warmth,
    useNameSparsely: profile.useNameSparsely,
    neutralStreak,
    updatedAt: Date.now()
  };
}

function detectUserMood(text, history = [], prevState = null) {
  const clean = typeof text === 'string' ? text.trim() : '';
  if (!clean) {
    return prevState ? { ...prevState } : buildState(MOODS.CALM_NEUTRAL, 0.5, 'low', 0);
  }

  for (const rule of CUE_RULES) {
    let hits = 0;
    for (const pat of rule.patterns) {
      if (pat.test(clean)) hits++;
    }
    if (hits > 0) {
      const intensity = hits >= 2 || clean.length > 60 ? 'high' : 'medium';
      const confidence = Math.min(0.96, 0.78 + hits * 0.08);
      return buildState(rule.mood, confidence, intensity, 0);
    }
  }

  // Carry sensitive moods gently across short neutral follow-ups so FRIDAY
  // does not abruptly snap back to chipper mode mid-conversation.
  if (prevState && SENSITIVE_MOODS.has(prevState.mood)) {
    const nextStreak = (prevState.neutralStreak || 0) + 1;
    if (nextStreak <= 2) {
      return buildState(
        prevState.mood,
        Math.max(0.6, (prevState.confidence || 0.8) - 0.1 * nextStreak),
        'low',
        nextStreak
      );
    }
  }

  return buildState(MOODS.CALM_NEUTRAL, 0.7, 'low', 0);
}

function buildMoodShiftCue(prevState, nextState) {
  if (!nextState || nextState.mood === MOODS.CALM_NEUTRAL) return null;
  if (prevState && prevState.mood === nextState.mood) return null;
  if ((nextState.neutralStreak || 0) > 0) return null;

  const profile = getToneProfile(nextState.mood);
  return `[EMOTION CONTEXT — Mood: ${nextState.mood.toUpperCase()}, Pace: ${profile.pace}]: ${profile.guidance}`;
}

function formatActionTarget(actionVerb, targetName) {
  let verb = actionVerb ? String(actionVerb).trim() : 'handling';
  let target = targetName ? String(targetName).trim() : '';

  if (verb === 'starting' && target && /^(open|play|type|run|search|click|launch|send)\s+/i.test(target)) {
    verb = 'working on';
  }
  return { verb, target };
}

function getFillerTemplatesForMood(mood) {
  if (SENSITIVE_MOODS.has(mood)) {
    return [
      (v, t) => `Mm, one sec... ${v}${t ? ' ' + t : ''} for you.`,
      (v, t) => `Got it. ${v}${t ? ' ' + t : ''} quietly right now.`,
      (v, t) => `Sure... give me just a moment to get${t ? ' ' + t : ' that'} up.`,
      (v, t) => `Here, let me handle${t ? ' ' + t : ' that'} for you.`,
      (v, t) => `Alright, ${v}${t ? ' ' + t : ''} now — take a breath.`,
      (v, t) => `One second... pulling${t ? ' ' + t : ' that'} up gently.`
    ];
  }

  if (mood === MOODS.FOCUSED_SERIOUS) {
    return [
      (v, t) => `On it — ${v}${t ? ' ' + t : ''}.`,
      (v, t) => `Pulling up${t ? ' ' + t : ' that'} now.`,
      (v, t) => `Give me a sec, ${v}${t ? ' ' + t : ''}.`,
      (v, t) => `Handling${t ? ' ' + t : ' that'} right now.`,
      (v, t) => `Got it, getting${t ? ' ' + t : ' that'} open.`
    ];
  }

  if (mood === MOODS.EXCITED_HAPPY || mood === MOODS.PLAYFUL_TEASING) {
    return [
      (v, t) => `Ooh, on it! ${v}${t ? ' ' + t : ''} right now.`,
      (v, t) => `Say less, pulling up${t ? ' ' + t : ' that'} now!`,
      (v, t) => `Gotcha — ${v}${t ? ' ' + t : ''} for you right away.`,
      (v, t) => `Oh nice, let me grab${t ? ' ' + t : ' that'} real quick!`,
      (v, t) => `Already on it, Sam — ${v}${t ? ' ' + t : ''}!`,
      (v, t) => `Hold up a sec... ${v}${t ? ' ' + t : ''} for you!`
    ];
  }

  // Natural everyday relaxed friend templates (also keeps test-expected phrase)
  return [
    (v, t) => `Sure, ${v}${t ? ' ' + t : ''} now.`,
    (v, t) => `One sec, let me pull${t ? ' ' + t : ' that'} up.`,
    (v, t) => `Got it — ${v}${t ? ' ' + t : ''} for you.`,
    (v, t) => `Mmm, give me a second... ${v}${t ? ' ' + t : ''}.`,
    (v, t) => `Hold on a sec, getting${t ? ' ' + t : ' that'} going.`,
    (v, t) => `Yeah, ${v}${t ? ' ' + t : ''} right away.`,
    (v, t) => `Leave it to me, Sam — ${v}${t ? ' ' + t : ''} now.`,
    (v, t) => `Let's see... ${v}${t ? ' ' + t : ''} right now.`,
    (v, t) => `Wait a minute, hold on... ${v}${t ? ' ' + t : ''}.`,
    (v, t) => `Taking care of${t ? ' ' + t : ' that'} right now.`
  ];
}

const defaultHistory = [];

function pickCompanionFiller(actionVerb, targetName, options = {}) {
  const mood = options.mood || MOODS.CALM_NEUTRAL;
  const recentHistory = Array.isArray(options.recentHistory) ? options.recentHistory : defaultHistory;
  const { verb, target } = formatActionTarget(actionVerb, targetName);
  const templates = getFillerTemplatesForMood(mood);

  const available = [];
  for (let i = 0; i < templates.length; i++) {
    if (!recentHistory.includes(i)) available.push(i);
  }
  const chosenIdx = available.length > 0
    ? available[Math.floor(Math.random() * available.length)]
    : Math.floor(Math.random() * templates.length);

  recentHistory.push(chosenIdx);
  if (recentHistory.length > Math.min(5, templates.length - 1)) {
    recentHistory.shift();
  }

  return templates[chosenIdx](verb, target);
}

class EmotionToneEngine {
  constructor() {
    this.state = buildState(MOODS.CALM_NEUTRAL, 0.7, 'low', 0);
    this.fillerHistory = [];
  }

  updateFromTranscript(text, history = []) {
    const prev = this.state;
    const next = detectUserMood(text, history, prev);
    this.state = next;
    return {
      ...next,
      shiftCue: buildMoodShiftCue(prev, next)
    };
  }

  getCurrentState() {
    return { ...this.state };
  }

  getCurrentMood() {
    return this.state.mood;
  }

  getFiller(actionVerb, targetName, moodOverride) {
    return pickCompanionFiller(actionVerb, targetName, {
      mood: moodOverride || this.state.mood,
      recentHistory: this.fillerHistory
    });
  }

  reset() {
    this.state = buildState(MOODS.CALM_NEUTRAL, 0.7, 'low', 0);
    this.fillerHistory.length = 0;
  }
}

const defaultEmotionToneEngine = new EmotionToneEngine();

module.exports = {
  MOODS,
  TONE_PROFILES,
  detectUserMood,
  getToneProfile,
  buildMoodShiftCue,
  pickCompanionFiller,
  EmotionToneEngine,
  defaultEmotionToneEngine
};
