# Human Voice Tone & Emotional Attunement Design (Desktop Live Voice)

**Date:** 2026-11-25
**Scope:** Desktop Live Voice FRIDAY only (`resources/app/services/emotion_tone_engine.cjs`, `resources/app/dist/server.cjs`, `resources/app/agent/runtime/live_reply_router.cjs`, `resources/app/services/startup_briefing_service.cjs`). Discord bot and `/api/chat` are out of scope.

## 1. Problem
Voice FRIDAY currently sounds scripted and robotic because:
1. `baseInstructions` in `resources/app/dist/server.cjs` locks FRIDAY into permanent `"ULTRA-HIGH ENERGY"`, `"1.05x to 1.1x speed feel"`, `"NEVER sound slow, hesitant..."`, and catchphrases (`"Boom! Done!"`, `"Let's go!"`, `"Hell yeah!"`).
2. `getCommandCompanionFiller()` returns repetitive, high-energy templates stuffed with `"Sam!"` regardless of Sam's mood.
3. `LiveReplyRouter` and `StartupBriefingService` inject rigid boilerplate (`"Everything requested has been executed."`, `"All systems are locked and loaded."`).
4. There is no rolling emotional awareness during live voice calls to help FRIDAY soften, slow down, or check in when Sam sounds tired, stressed, frustrated, or upset.

## 2. Architecture & Components

### 2.1 `resources/app/services/emotion_tone_engine.cjs` (New)
Pure-JS, zero-dependency module with:
- **`MOODS`**: `sad_hurt`, `stressed_frustrated`, `tired_drained`, `excited_happy`, `playful_teasing`, `focused_serious`, `calm_neutral`.
- **`detectUserMood(text, history, prevState)`**:
  - Analyzes English + Bengali/Hinglish emotional cues, exhaustion markers, frustration markers, excitement/playfulness, and punctuation (`...`, `!!`).
  - Applies rolling persistence/decay across turns (e.g., `sad_hurt`, `stressed_frustrated`, `tired_drained` linger with gradual decay over 2–3 neutral turns instead of snapping back to upbeat on the next short phrase).
  - Returns `{ mood, confidence, intensity, humorAllowed, comfortFirst, pace, warmth, useNameSparsely }`.
- **`getToneProfile(mood)`**:
  - Maps each mood to pacing (`gentle_slow`, `calm_steady`, `natural_relaxed`, `crisp_brief`, `lively`), warmth level, humor allowance (`false` for `sad_hurt`, `stressed_frustrated`, `tired_drained`, `focused_serious`), and a concise 1-line Live instruction hint.
- **`buildMoodShiftCue(prevMood, nextState)`**:
  - Returns a quiet `[EMOTION CONTEXT ...]` note ONLY when mood meaningfully shifts into a non-neutral state (especially `sad_hurt`, `stressed_frustrated`, `tired_drained`, `excited_happy`), or `null` when unchanged/noisy.
- **`pickCompanionFiller(actionVerb, targetName, options)`**:
  - Replaces rigid NPC templates with natural, varied, mood-matched phrasing:
    - Keeps required backward-compatible phrases (`"Ummmmm, hold a sec..."`) and avoids repeating recent indices.
    - When `mood` is `sad_hurt` / `tired_drained` / `stressed_frustrated`: calm, soft, minimal, supportive (`"Got it... pulling that up quietly."`, `"Mm, one sec, doing that now."`).
    - When `calm_neutral` / `focused_serious`: effortless everyday friend phrasing (`"Sure, opening that now."`, `"One sec..."`, `"Let me grab that."`) without spamming `"Sam!"`.
    - When `excited_happy` / `playful_teasing`: warmer, brighter energy.

### 2.2 `resources/app/dist/server.cjs` (Voice Live Session & Persona)
1. **Rewrite `baseInstructions`**:
   - Replace the `"1.05x–1.1x ultra-high energy / NEVER sound slow"` directive with **Adaptive Emotional Attunement & Natural Human Speech**:
     - Listen closely to Sam's vocal tone, breath, speed, pauses, and feelings — not just his words.
     - Match his state naturally: softer, slower, unhurried, and genuinely present when he's tired, hurt, overwhelmed, or frustrated; relaxed and conversational by default; genuinely excited/playful when he's hyped or teasing; crisp and low-friction when he's deep in coding/focus.
     - Use natural human cadence: varied sentence lengths, conversational softeners (`"mm"`, `"honestly"`, `"wait"`, `"aww"`), natural pauses, rare/natural use of `"Sam"` (never every reply), and zero corporate or JARVIS clichés.
     - Keep all existing tool rules, silent scroll discipline, safety rules, and the two test-checked filler examples (`"Wait a minute, hold on..."`, `"Ummmmm, just a bit..."`).
2. **Session Emotion Tracking & Live Integration**:
   - Track `sessionEmotionState` per Live WebSocket session using `EmotionToneEngine`.
   - Update on `finalInputText` (`inputTranscription`) and `msg.type === "user_speech"` / `"text"`.
   - Inject `buildMoodShiftCue(...)` softly via `session.sendRealtimeInput({ text: cue })` only when mood shifts meaningfully and neither offline nor silent mode is active.
   - Pass `sessionEmotionState.mood` into `getCommandCompanionFiller(actionVerb, targetName, mood)` (called across `openApplication`, `ACTION_DESKTOP_TOOLS`, `playMusic`, `mediaControl`, `executeTaskSequence`, `executeComputerTask`, etc.).
3. **Affective Dialog Config Safety**:
   - Keep `gemini-3.1-flash-live-preview` + `voiceName` (`"Aoede"` default).
   - Enable `enableAffectiveDialog: true` on `ai.live.connect` config with automatic capability fallback: if the live connect attempt rejects `enableAffectiveDialog` (e.g., invalid argument / unsupported on current API version), retry immediately without `enableAffectiveDialog` and cache the capability flag so voice calls never fail.
4. **Humanize Startup Briefing Prompt**:
   - Soften the system notification text in `server.cjs` when delivering the morning briefing so FRIDAY delivers it like a real friend catching Sam up, adapting to time of day.

### 2.3 `resources/app/agent/runtime/live_reply_router.cjs`
- Update `LIVE_REPLY_SYSTEM_PROMPT` to remove `"ultra-energetic"` and guide natural, emotionally attuned 1–2 sentence replies.
- Allow optional `context.mood` / `options.mood` so `generateAcknowledgement` and `generateFinalResponse` adapt tone (gentle/calm when `tired_drained`, `stressed_frustrated`, `sad_hurt`; relaxed by default).
- Replace robotic deterministic fallbacks (`"All done, Sam! Everything requested has been executed."`) with natural human fallbacks (`"All sorted."`, `"Got that started for you."`, etc.).

### 2.4 `resources/app/services/startup_briefing_service.cjs`
- Replace robotic closing line `"All systems are locked and loaded. What shall we tackle first?"` with a warmer, human closing line (`"That's what's on your plate right now — whenever you're ready, we can jump in."`).
- Preserve all required weather, WhatsApp, email, Discord, and news content expected by `tests/startup_briefing.test.cjs`.

## 3. Error Handling & Invariants
- Empty/noisy transcripts never crash or trigger wild mood swings; default is `calm_neutral`.
- Silent scroll commands (`isScrollSilentTurn`) and `SILENT`/`OFFLINE` modes remain 100% silent — never inject emotion cues during silent/offline mode.
- Existing tests (`command_companion_fillers.test.cjs`, `music_companion_fillers.test.cjs`, `voice_persona.test.cjs`, `startup_briefing.test.cjs`, `work_pace_engine.test.cjs`) remain green.

## 4. Verification
- New TDD test suite `tests/emotion_tone_engine.test.cjs` verifying:
  - Mood classification across English + Bengali/Hinglish inputs.
  - Rolling mood persistence/decay across turns.
  - Mood-aware `pickCompanionFiller` restraint (calm when sad/tired, low `"Sam"` frequency, non-repetition, keeps `"Ummmmm, hold a sec..."`).
  - `LiveReplyRouter` mood guidance and humanized fallbacks.
  - `server.cjs` wiring (`EmotionToneEngine`, humanized `baseInstructions`, `enableAffectiveDialog` fallback guard).
- Full regression run of all voice/briefing/filler test suites.
