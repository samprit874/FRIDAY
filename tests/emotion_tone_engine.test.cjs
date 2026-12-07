'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const {
  MOODS,
  detectUserMood,
  getToneProfile,
  buildMoodShiftCue,
  pickCompanionFiller,
  EmotionToneEngine
} = require('../resources/app/services/emotion_tone_engine.cjs');

test('detectUserMood identifies tired, sad, stressed, excited, playful, and focused cues (English + Bengali/Hinglish)', () => {
  assert.equal(detectUserMood("I'm honestly so exhausted today, barely slept").mood, MOODS.TIRED_DRAINED);
  assert.equal(detectUserMood("Khub tired lagche aaj, matha kaaj korche na").mood, MOODS.TIRED_DRAINED);

  const sadRes = detectUserMood("Mon kharap lagche, feeling really low right now");
  assert.equal(sadRes.mood, MOODS.SAD_HURT);
  assert.equal(sadRes.comfortFirst, true);
  assert.equal(sadRes.humorAllowed, false);

  const stressedRes = detectUserMood("Ugh nothing is working, this bug is driving me crazy!");
  assert.equal(stressedRes.mood, MOODS.STRESSED_FRUSTRATED);
  assert.equal(stressedRes.humorAllowed, false);

  assert.equal(detectUserMood("Bro it finally worked! Let's gooo!!").mood, MOODS.EXCITED_HAPPY);
  assert.equal(detectUserMood("haha lol you're messing with me").mood, MOODS.PLAYFUL_TEASING);
  assert.equal(detectUserMood("Help me trace this race condition in server.cjs").mood, MOODS.FOCUSED_SERIOUS);
  assert.equal(detectUserMood("Open Chrome").mood, MOODS.CALM_NEUTRAL);
});

test('detectUserMood preserves empathetic mood over short neutral follow-ups and decays gradually', () => {
  const s1 = detectUserMood("I feel really down and lonely today");
  assert.equal(s1.mood, MOODS.SAD_HURT);

  const s2 = detectUserMood("open spotify", [], s1);
  assert.equal(s2.mood, MOODS.SAD_HURT);
  assert.equal(s2.comfortFirst, true);

  const s3 = detectUserMood("thanks", [], s2);
  assert.equal(s3.mood, MOODS.SAD_HURT);

  const s4 = detectUserMood("okay what's the weather", [], s3);
  assert.equal(s4.mood, MOODS.CALM_NEUTRAL);
});

test('getToneProfile returns human pacing and warmth tailored to mood', () => {
  const sadProfile = getToneProfile(MOODS.SAD_HURT);
  assert.equal(sadProfile.humorAllowed, false);
  assert.equal(sadProfile.comfortFirst, true);
  assert.equal(sadProfile.pace, 'gentle_slow');

  const neutralProfile = getToneProfile(MOODS.CALM_NEUTRAL);
  assert.equal(neutralProfile.pace, 'natural_relaxed');
});

test('buildMoodShiftCue emits cue only on meaningful shifts into emotional states', () => {
  const neutral = detectUserMood("hey");
  const tired = detectUserMood("I am so drained and sleepy", [], neutral);
  const cue = buildMoodShiftCue(neutral, tired);
  assert.ok(cue && cue.includes('TIRED_DRAINED'));
  assert.equal(buildMoodShiftCue(tired, tired), null);

  const stillNeutral = detectUserMood("open notepad", [], neutral);
  assert.equal(buildMoodShiftCue(neutral, stillNeutral), null);
});

test('pickCompanionFiller adapts to mood, keeps backward-compatible phrase, avoids Sam spam and repeats', () => {
  const sadFillers = Array.from({ length: 8 }, () =>
    pickCompanionFiller('playing', 'music on Spotify', { mood: MOODS.SAD_HURT, recentHistory: [] })
  );
  for (const line of sadFillers) {
    assert.doesNotMatch(line, /Boom!|Hell yeah!|Let's go!/i);
  }

  const seen = new Set();
  const history = [];
  for (let i = 0; i < 6; i++) {
    const f = pickCompanionFiller('opening', 'Chrome', { mood: MOODS.CALM_NEUTRAL, recentHistory: history });
    assert.equal(seen.has(f), false, `Repeated filler too soon: ${f}`);
    seen.add(f);
  }

  // Ensure Sam isn't injected into every single neutral filler
  const samCount = Array.from(seen).filter(s => /\bSam\b/.test(s)).length;
  assert.ok(samCount <= 3, `Expected sparse use of 'Sam', got ${samCount} of ${seen.size}`);

  // Engine tracks rolling state cleanly
  const engine = new EmotionToneEngine();
  const st = engine.updateFromTranscript("ugh I'm so overwhelmed right now");
  assert.equal(st.mood, MOODS.STRESSED_FRUSTRATED);
  assert.equal(engine.getCurrentMood(), MOODS.STRESSED_FRUSTRATED);
});

test('LiveReplyRouter adapts to emotional state and uses natural human fallbacks instead of robotic boilerplate', async () => {
  const { LiveReplyRouter } = require('../resources/app/agent/runtime/live_reply_router.cjs');
  const captured = [];
  const fakePool = {
    async generateContent(req) {
      captured.push(req);
      throw new Error('offline test');
    }
  };

  const router = new LiveReplyRouter({ geminiPool: fakePool, logger: { warn() {} } });
  const ack = await router.generateAcknowledgement("I'm exhausted, open spotify", { mood: MOODS.TIRED_DRAINED });
  assert.doesNotMatch(ack, /On it, Sam! Working on that right now\./);
  assert.match(captured[0].systemInstruction, /emotionally attuned|warm/i);
  assert.doesNotMatch(captured[0].systemInstruction, /ultra-energetic/i);
  assert.match(captured[0].contents, /tired_drained|soft|unhurried/i);

  const fin = await router.generateFinalResponse("check my tasks", { ok: true }, { mood: MOODS.SAD_HURT });
  assert.doesNotMatch(fin, /Everything requested has been executed/i);
  assert.match(captured[2].contents, /sad_hurt|gentle|warm/i);
});

test('StartupBriefingService closes naturally without robotic locked-and-loaded boilerplate', async () => {
  const { StartupBriefingService } = require('../resources/app/services/startup_briefing_service.cjs');
  const service = new StartupBriefingService({
    whatsappService: { getRecentMessages: async () => ({ unreadCount: 0, count: 0, summary: '' }) },
    weatherFetcher: async () => ({ temperature: 25, condition: 'clear', city: 'Tokyo' }),
    newsFetcher: async () => [],
    emailFetcher: async () => ({ unreadCount: 0, subjects: [] }),
    discordFetcher: async () => ({ unreadCount: 0, messages: [] })
  });
  const briefing = await service.generateBriefing({ userName: 'Sam', force: true });
  assert.doesNotMatch(briefing.spokenScript, /locked and loaded/i);
});

test('server.cjs uses EmotionToneEngine, humanized adaptive baseInstructions, and affective dialog fallback', () => {
  const serverPath = path.join(__dirname, '..', 'resources', 'app', 'dist', 'server.cjs');
  const serverContent = fs.readFileSync(serverPath, 'utf8');

  assert.match(serverContent, /emotion_tone_engine\.cjs/, 'server.cjs must require emotion_tone_engine.cjs');
  assert.match(serverContent, /sessionEmotionEngine/, 'server.cjs must track per-session emotion');
  assert.match(serverContent, /buildMoodShiftCue/, 'server.cjs must inject mood shift cues on emotional turns');
  assert.match(serverContent, /enableAffectiveDialog/, 'server.cjs must configure affective dialog with safe fallback');

  // Ensure robotic forced-hype directives are gone from baseInstructions
  assert.doesNotMatch(serverContent, /ULTRA-HIGH ENERGY & WITTY COMPANION PERSONA/);
  assert.doesNotMatch(serverContent, /1\.05x to 1\.1x speed feel/);
  assert.doesNotMatch(serverContent, /NEVER sound slow, tired, hesitant, monotone, shy, depressed/);

  // Ensure human emotional attunement and backward-compatible filler phrases are present
  assert.match(serverContent, /EMOTIONAL ATTUNEMENT/i);
  assert.match(serverContent, /Wait a minute, hold on/);
  assert.match(serverContent, /Ummmmm, just a bit/);
  assert.match(serverContent, /Ummmmm, hold a sec\.\.\./);
});


