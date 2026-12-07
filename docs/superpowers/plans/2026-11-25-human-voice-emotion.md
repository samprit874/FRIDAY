# Human Voice Tone & Emotional Attunement Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Desktop Live Voice FRIDAY sound genuinely human, emotionally aware, and attentive to Sam's feelings across live calls, tool fillers, agent replies, and morning briefings.

**Architecture:** Introduce a focused `EmotionToneEngine` service (`resources/app/services/emotion_tone_engine.cjs`) that tracks Sam's rolling emotional state across voice transcripts and supplies mood-aligned tone cues and natural companion fillers. Wire it into the Live Voice session and `baseInstructions` in `resources/app/dist/server.cjs`, plus humanize `LiveReplyRouter` and `StartupBriefingService`.

**Tech Stack:** Node.js (CommonJS), `@google/genai` (`gemini-3.1-flash-live-preview`), `node:test`, `node:assert/strict`.

**Spec:** `docs/superpowers/specs/2026-11-25-human-voice-emotion-design.md`

## Global Constraints
- Scope is Desktop Live Voice only (`discord-bot` and `/api/chat` unchanged).
- Preserve all existing test invariants in `resources/app/tests/command_companion_fillers.test.cjs`, `resources/app/tests/music_companion_fillers.test.cjs`, `resources/app/tests/voice_persona.test.cjs`, `tests/startup_briefing.test.cjs`, and `tests/work_pace_engine.test.cjs`.
- Never emit speech or emotion cues during `OFFLINE`, `SILENT`, or `isScrollSilentTurn`.
- Strict TDD: write failing tests first, verify failure, implement minimal code, verify pass.

---

### Task 1: `EmotionToneEngine` Service (`detectUserMood`, `getToneProfile`, `buildMoodShiftCue`, `pickCompanionFiller`)

**Files:**
- Create: `resources/app/services/emotion_tone_engine.cjs`
- Test: `tests/emotion_tone_engine.test.cjs`

**Interfaces:**
- Produces:
  - `MOODS` (`SAD_HURT`, `STRESSED_FRUSTRATED`, `TIRED_DRAINED`, `EXCITED_HAPPY`, `PLAYFUL_TEASING`, `FOCUSED_SERIOUS`, `CALM_NEUTRAL`)
  - `detectUserMood(text, history = [], prevState = null)` -> `{ mood, confidence, intensity, humorAllowed, comfortFirst, pace, warmth, useNameSparsely, neutralStreak, updatedAt }`
  - `getToneProfile(mood)` -> `{ mood, pace, warmth, humorAllowed, comfortFirst, guidance }`
  - `buildMoodShiftCue(prevState, nextState)` -> `string | null`
  - `pickCompanionFiller(actionVerb, targetName, options = {})` -> `string`
  - `EmotionToneEngine` class + `defaultEmotionToneEngine`

- [ ] **Step 1: Write failing tests for `EmotionToneEngine` in `tests/emotion_tone_engine.test.cjs`**
  Test mood detection (tired, sad/hurt, stressed/frustrated, excited, playful, focused), Bengali/Hinglish cues (`mon kharap`, `khub tired`, `kosto`, `Matha nosto`), multi-turn persistence/decay, `buildMoodShiftCue`, and `pickCompanionFiller` (calm/gentle when sad/tired, low `"Sam"` frequency, includes `"Ummmmm, hold a sec..."` in neutral/playful pool, no back-to-back repeats).

- [ ] **Step 2: Run test to verify it fails**
  Run: `node --test tests/emotion_tone_engine.test.cjs`
  Expected: FAIL (`Cannot find module '../resources/app/services/emotion_tone_engine.cjs'`).

- [ ] **Step 3: Implement `resources/app/services/emotion_tone_engine.cjs`**
  Implement `MOODS`, `getToneProfile`, `detectUserMood`, `buildMoodShiftCue`, `pickCompanionFiller`, and `EmotionToneEngine`.

- [ ] **Step 4: Run test to verify it passes**
  Run: `node --test tests/emotion_tone_engine.test.cjs`
  Expected: PASS.

---

### Task 2: Humanize `LiveReplyRouter` & `StartupBriefingService`

**Files:**
- Modify: `resources/app/agent/runtime/live_reply_router.cjs:22-125`
- Modify: `resources/app/services/startup_briefing_service.cjs:255-263`
- Test: `tests/emotion_tone_engine.test.cjs` (add Task 2 tests)

**Interfaces:**
- Consumes: `getToneProfile`, `MOODS` from `../../services/emotion_tone_engine.cjs`
- Updates: `LiveReplyRouter.generateAcknowledgement(userMessage, context)` and `generateFinalResponse(userMessage, taskResults, options)` accept optional `mood` / `emotionState` and adapt prompt + human fallback text; `StartupBriefingService.generateBriefing` replaces `"All systems are locked and loaded. What shall we tackle first?"` with warm human phrasing.

- [ ] **Step 1: Add failing tests for `LiveReplyRouter` mood adaptation & humanized fallbacks + `StartupBriefingService` natural closing in `tests/emotion_tone_engine.test.cjs`**

- [ ] **Step 2: Run tests to verify failure**
  Run: `node --test tests/emotion_tone_engine.test.cjs`
  Expected: FAIL on robotic fallback / missing mood adaptation / `"locked and loaded"`.

- [ ] **Step 3: Update `resources/app/agent/runtime/live_reply_router.cjs` and `resources/app/services/startup_briefing_service.cjs`**

- [ ] **Step 4: Run tests to verify pass**
  Run: `node --test tests/emotion_tone_engine.test.cjs tests/startup_briefing.test.cjs`
  Expected: PASS.

---

### Task 3: Wire `EmotionToneEngine`, Humanized `baseInstructions`, Session Tracking & Affective Dialog Guard in `resources/app/dist/server.cjs`

**Files:**
- Modify: `resources/app/dist/server.cjs` (imports/filler helper lines ~104-160, `baseInstructions` line ~5454, `ai.live.connect` lines ~5583-5600, `inputTranscription` & `user_speech` emotion tracking lines ~7153 & ~11388, startup briefing prompt line ~11324)
- Test: `tests/emotion_tone_engine.test.cjs` (add `server.cjs` integration assertions)

**Interfaces:**
- Consumes: `EmotionToneEngine`, `pickCompanionFiller`, `buildMoodShiftCue` from `../services/emotion_tone_engine.cjs`.
- Updates `getCommandCompanionFiller(actionVerb, targetName, moodOverride)` to delegate to `pickCompanionFiller` using active session mood while preserving existing filler test contracts.

- [ ] **Step 1: Add failing tests for `server.cjs` human voice persona & emotion wiring in `tests/emotion_tone_engine.test.cjs`**
  Verify `server.cjs`:
  - Uses `emotion_tone_engine.cjs`
  - Does not contain forced `"ULTRA-HIGH ENERGY"` / `"1.05x to 1.1x speed feel"` / `"NEVER sound slow, tired, hesitant"` directives in `baseInstructions`
  - Contains adaptive emotional attunement instructions + preserves `"Wait a minute, hold on"` and `"Ummmmm, just a bit"`
  - Tracks session mood and supports safe `enableAffectiveDialog` fallback.

- [ ] **Step 2: Run test to verify it fails**
  Run: `node --test tests/emotion_tone_engine.test.cjs`
  Expected: FAIL on `server.cjs` assertions.

- [ ] **Step 3: Implement changes in `resources/app/dist/server.cjs`**

- [ ] **Step 4: Run full verification suite across new and existing tests**
  Run:
  `node --test tests/emotion_tone_engine.test.cjs tests/startup_briefing.test.cjs tests/work_pace_engine.test.cjs resources/app/tests/voice_persona.test.cjs && node resources/app/tests/command_companion_fillers.test.cjs && node resources/app/tests/music_companion_fillers.test.cjs`
  Expected: All tests PASS with 0 failures and clean syntax check (`node -c resources/app/dist/server.cjs`).
