/* ===========================================================================
 * FRIDAY 2.0 — Agent Runtime: Dedicated Live Reply Conversational Brain
 * ---------------------------------------------------------------------------
 * Implements the low-latency conversational path for FRIDAY's immediate
 * user-facing responses, completely decoupled from background agent execution.
 *
 * Invariants:
 *   - Fast Communication Priority: User gets sub-second acknowledgement without
 *     waiting for long-running autonomous worker tasks.
 *   - Model Specialization:
 *       * Primary conversational model: gemini-3.6-flash (priority P0)
 *       * Automatic fallback on any failure: gemini-3.8-flash
 *   - Context Pruning: Never feeds full agent scratchpads, raw screenshots,
 *     or internal execution telemetry to the conversational brain.
 * ========================================================================= */

'use strict';

const { defaultGeminiPool, MODELS, TASK_CLASSES } = require('./gemini_key_pool.cjs');
const { TASK_PRIORITIES } = require('./concurrency_controller.cjs');
const { getToneProfile, pickCompanionFiller, MOODS } = require('../../services/emotion_tone_engine.cjs');

const LIVE_REPLY_SYSTEM_PROMPT = `You are FRIDAY, Sam's emotionally attuned, genuinely warm, natural-sounding desktop companion.
CRITICAL LIVE CONVERSATION RULES:
1. Sound like a real human close friend on a voice call — never robotic, corporate, or artificially hyped.
2. Read the emotional cue provided: soften, slow down, and comfort gently if Sam is tired, stressed, or hurting; stay relaxed and effortless by default; match warmth/excitement only when he is excited.
3. Keep spoken replies brief and natural (1-2 conversational sentences), vary your wording, and avoid repeating "Sam" in every sentence.
4. NEVER output internal monologues, tool names, or markdown thinking blocks. Speak naturally!`;

const SENSITIVE_FALLBACK_MOODS = new Set([
  MOODS.SAD_HURT,
  MOODS.STRESSED_FRUSTRATED,
  MOODS.TIRED_DRAINED
]);

function formatEmotionCue(mood) {
  const profile = getToneProfile(mood || MOODS.CALM_NEUTRAL);
  return `Detected mood: ${profile.mood}. Tone guidance: ${profile.guidance}`;
}

class LiveReplyRouter {
  constructor(options = {}) {
    this.geminiPool = options.geminiPool || defaultGeminiPool;
    this.primaryModel = options.primaryModel || MODELS.LIVE; // gemini-3.6-flash
    this.fallbackModel = options.fallbackModel || MODELS.FALLBACK_UNIVERSAL; // gemini-3.8-flash
    this.logger = options.logger || console;
  }

  /**
   * Generates an immediate conversational acknowledgement for a user prompt.
   * Runs concurrently with task decomposition / worker dispatch.
   *
   * @param {string} userMessage - User's prompt
   * @param {object} [context={}] - Lightweight context (e.g. detected intent, active app)
   * @returns {Promise<string>} Natural spoken acknowledgement
   */
  async generateAcknowledgement(userMessage, context = {}) {
    const mood = context.mood || context.emotionState?.mood || MOODS.CALM_NEUTRAL;
    const prompt = `User said: "${userMessage}".
Current status: Initiating execution. Active focus: ${context.activeApp || 'Desktop'}.
${formatEmotionCue(mood)}
Provide an immediate, natural, human 1-sentence acknowledgement matching that mood.`;

    try {
      const res = await this.geminiPool.generateContent({
        contents: prompt,
        systemInstruction: LIVE_REPLY_SYSTEM_PROMPT,
        model: this.primaryModel,
        priority: TASK_PRIORITIES.P0,
        taskClass: TASK_CLASSES.ACKNOWLEDGEMENT,
        timeoutMs: 3000
      });
      return (res.text || '').trim();
    } catch (err) {
      this.logger.warn(`[LiveReplyRouter] Live model ${this.primaryModel} failed (${err.message}). Using universal fallback ${this.fallbackModel}.`);
      try {
        const fallbackRes = await this.geminiPool.generateContent({
          contents: prompt,
          systemInstruction: LIVE_REPLY_SYSTEM_PROMPT,
          model: this.fallbackModel,
          priority: TASK_PRIORITIES.P0,
          taskClass: TASK_CLASSES.ACKNOWLEDGEMENT,
          timeoutMs: 3500
        });
        return (fallbackRes.text || '').trim();
      } catch (fallbackErr) {
        // Deterministic human companion fallback if model calls completely fail
        return pickCompanionFiller('working on', 'that', { mood });
      }
    }
  }

  /**
   * Generates a natural final response summarizing completed multi-agent task results.
   *
   * @param {string} userMessage - Original user goal
   * @param {object|Array} taskResults - Summarized outputs from specialized agents
   * @param {object} [options={}]
   * @returns {Promise<string>}
   */
  async generateFinalResponse(userMessage, taskResults, options = {}) {
    const cleanResults = typeof taskResults === 'string'
      ? taskResults
      : JSON.stringify(taskResults, null, 2).slice(0, 2000);
    const mood = options.mood || options.emotionState?.mood || MOODS.CALM_NEUTRAL;

    const prompt = `Original request from Sam: "${userMessage}".
${formatEmotionCue(mood)}
Task Execution Results:
${cleanResults}

Provide a concise, natural, human response reporting the outcome in a tone that matches his mood.`;

    try {
      const res = await this.geminiPool.generateContent({
        contents: prompt,
        systemInstruction: LIVE_REPLY_SYSTEM_PROMPT,
        model: this.primaryModel,
        priority: TASK_PRIORITIES.P0,
        taskClass: TASK_CLASSES.LIVE_REPLY,
        timeoutMs: 4000
      });
      return (res.text || '').trim();
    } catch (err) {
      this.logger.warn(`[LiveReplyRouter] Live final reply model ${this.primaryModel} failed (${err.message}). Using fallback ${this.fallbackModel}.`);
      try {
        const fallbackRes = await this.geminiPool.generateContent({
          contents: prompt,
          systemInstruction: LIVE_REPLY_SYSTEM_PROMPT,
          model: this.fallbackModel,
          priority: TASK_PRIORITIES.P0,
          taskClass: TASK_CLASSES.LIVE_REPLY,
          timeoutMs: 4500
        });
        return (fallbackRes.text || '').trim();
      } catch (fallbackErr) {
        return SENSITIVE_FALLBACK_MOODS.has(mood)
          ? "Got that taken care of for you — I'm right here."
          : "All sorted for you.";
      }
    }
  }
}

const defaultLiveReplyRouter = new LiveReplyRouter();

module.exports = {
  LiveReplyRouter,
  defaultLiveReplyRouter
};
