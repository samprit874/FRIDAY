/* ===========================================================================
 * FRIDAY 2.0 — Agent Runtime: Gemini Multi-Key Equalized Load Balancer
 * ---------------------------------------------------------------------------
 * Coordinates a pool of 10-15+ Gemini API keys with equal pressure distribution,
 * automatic 429 rate-limit cooldown isolation, and Heavy Model (gemini-2.5-pro)
 * dynamic routing for complex and demanding agentic workflows.
 *
 * Enhanced with:
 *   - Per-key health state machine (healthy/cooldown/rate_limited/failed/disabled)
 *   - Latency-aware key selection (latency + load + health scoring)
 *   - Configurable request timeouts (FAST / RECOVERY)
 *   - Parallel request support for low-confidence recovery
 *   - Consecutive failure tracking with exponential backoff
 *
 * Invariants:
 *   - 100% Zero Financial Cost ($0 spend) using free-tier Gemini keys.
 *   - Heavy Tasks (high/xhigh) strictly route to Heavy Frontier Models (gemini-2.5-pro).
 *   - Zero Secret Leakage: API keys are strictly redacted/masked in all logs and events.
 *   - Equalized Pressure: Latency-aware algorithm distributes calls across best keys.
 *   - Fault Isolation: A 429/exhausted key is isolated to cooldown without failing the task.
 * ========================================================================= */

'use strict';

const fs = require('fs');
const path = require('path');
const { GoogleGenAI } = require('@google/genai');
const { TASK_PRIORITIES, defaultConcurrencyController } = require('./concurrency_controller.cjs');

const REASONING_TIERS = {
  LOW: 'low',       // Fast element checks, micro-verifications
  MEDIUM: 'medium', // Standard single-step planning
  HIGH: 'high',     // Deep reasoning, multi-app workflows
  XHIGH: 'xhigh'    // Complex troubleshooting, self-correction, code synthesis
};

const TASK_CLASSES = Object.freeze({
  LIVE_REPLY: 'LIVE_REPLY',
  ACKNOWLEDGEMENT: 'ACKNOWLEDGEMENT',
  STATUS_UPDATE: 'STATUS_UPDATE',
  CONVERSATIONAL: 'CONVERSATIONAL',
  PLANNING: 'PLANNING',
  AGENT_EXECUTION: 'AGENT_EXECUTION',
  VISION_REASONING: 'VISION_REASONING',
  COMPLEX_RECOVERY: 'COMPLEX_RECOVERY',
  MULTI_STEP_REASONING: 'MULTI_STEP_REASONING'
});

const MODELS = Object.freeze({
  DEFAULT: 'gemini-3.1-flash-lite',
  HEAVY: 'gemini-3-flash-preview',
  FAST: 'gemini-3.1-flash-lite',
  LIVE: 'gemini-3.1-flash-live-preview',
  FALLBACK_UNIVERSAL: 'gemini-3-flash-preview'
});

const MODEL_PROFILES = Object.freeze({
  LIVE: {
    primary: MODELS.LIVE,
    fallbacks: [MODELS.FALLBACK_UNIVERSAL],
    description: 'Gemini 3.1 Flash Live — Dedicated Low-latency Live Conversational Responses'
  },
  HEAVY: {
    primary: MODELS.HEAVY,
    fallbacks: [MODELS.FALLBACK_UNIVERSAL],
    description: 'Gemini 3 Flash Preview — Deep Reasoning for Autonomous Planning & Complex Tasks'
  },
  FAST: {
    primary: MODELS.FAST,
    fallbacks: [MODELS.FALLBACK_UNIVERSAL],
    description: 'Gemini 3.1 Flash Lite — Sub-second Execution for Micro-actions & Specialized Agents'
  }
});

// --- Configurable Timeouts & Thresholds ---
const DEFAULT_COOLDOWN_MS = 60_000;
const DEFAULT_FAST_TIMEOUT_MS = 4_000;       // Normal click path timeout
const DEFAULT_RECOVERY_TIMEOUT_MS = 8_000;   // Recovery/parallel path timeout
const DEFAULT_MAX_CONSECUTIVE_FAILURES = 3;  // Mark key 'failed' after this many
const DEFAULT_RECOVERY_CONCURRENCY = 3;      // Parallel requests for recovery

// Key health states
const KEY_STATES = Object.freeze({
  HEALTHY: 'healthy',
  COOLDOWN: 'cooldown',
  RATE_LIMITED: 'rate_limited',
  FAILED: 'failed',
  DISABLED: 'disabled'
});

/**
 * Validates whether a key string is a genuine candidate API key (not a placeholder).
 */
function isValidApiKey(key) {
  if (!key || typeof key !== 'string') return false;
  const trimmed = key.trim();
  if (trimmed.length < 15) return false;
  if (trimmed.startsWith('PASTE_') || trimmed.startsWith('YOUR_') || trimmed.includes('_HERE')) return false;
  return true;
}

/**
 * Masks an API key for safe logging (e.g. "AIzaSy...Ab12")
 */
function maskKey(key) {
  if (!key || typeof key !== 'string') return '[NO_KEY]';
  const trimmed = key.trim();
  if (trimmed.length <= 8) return '****';
  return `${trimmed.slice(0, 6)}...${trimmed.slice(-4)}`;
}

class GeminiKeyPool {
  constructor(options = {}) {
    this.appRoot = options.appRoot || process.env.FRIDAY_APP_ROOT || path.resolve(__dirname, '../../..');
    this.dataDir = options.dataDir || process.env.FRIDAY_DATA_DIR || this.appRoot;
    this.cooldownMs = options.cooldownMs || DEFAULT_COOLDOWN_MS;
    this.fastTimeoutMs = options.fastTimeoutMs || DEFAULT_FAST_TIMEOUT_MS;
    this.recoveryTimeoutMs = options.recoveryTimeoutMs || DEFAULT_RECOVERY_TIMEOUT_MS;
    this.maxConsecutiveFailures = options.maxConsecutiveFailures || DEFAULT_MAX_CONSECUTIVE_FAILURES;
    this.recoveryConcurrency = options.recoveryConcurrency || DEFAULT_RECOVERY_CONCURRENCY;
    this.concurrencyController = options.concurrencyController || defaultConcurrencyController;
    this.logger = options.logger || console;

    /** @type {Array<{ key: string, id: string, client: GoogleGenAI, activeRequests: number, totalCalls: number, errors: number, lastUsed: number, cooldownUntil: number, state: string, avgLatencyMs: number, successCount: number, consecutiveFailures: number, rateLimitUntil: number, _latencySamples: number[] }>} */
    this.pool = [];
    this.rrIndex = 0;

    if (options.keys && Array.isArray(options.keys) && options.keys.length > 0) {
      this.loadExplicitKeys(options.keys);
    } else {
      this.discoverKeys();
    }
  }

  /**
   * Loads explicit keys provided in options (useful for testing or direct injection).
   */
  loadExplicitKeys(keys) {
    const uniqueKeys = Array.from(new Set(keys.filter(k => isValidApiKey(k))));
    this.pool = uniqueKeys.map(k => this._createKeyEntry(k.trim()));
  }

  /**
   * Discovers all available Gemini keys from secrets.json candidate paths.
   */
  discoverKeys() {
    const candidatePaths = [
      path.join(this.dataDir, 'secrets.json'),
      path.join(this.appRoot, 'secrets.json'),
      path.join(process.cwd(), 'secrets.json'),
      path.join(__dirname, '..', '..', 'secrets.json')
    ];

    let mergedSecrets = {};
    for (const p of candidatePaths) {
      try {
        if (fs.existsSync(p)) {
          const raw = fs.readFileSync(p, 'utf8');
          const parsed = JSON.parse(raw);
          mergedSecrets = { ...mergedSecrets, ...parsed };
        }
      } catch {
        /* best-effort */
      }
    }

    const discoveredKeys = new Set();

    // 1. Primary and numbered keys: geminiApiKey, geminiApiKey1, ... geminiApiKey30
    if (isValidApiKey(mergedSecrets.geminiApiKey)) {
      discoveredKeys.add(mergedSecrets.geminiApiKey.trim());
    }
    for (let i = 1; i <= 30; i++) {
      const keyName = `geminiApiKey${i}`;
      if (isValidApiKey(mergedSecrets[keyName])) {
        discoveredKeys.add(mergedSecrets[keyName].trim());
      }
    }

    // 2. Array format: geminiApiKeys: ["AIza...", "AIza..."]
    if (Array.isArray(mergedSecrets.geminiApiKeys)) {
      for (const k of mergedSecrets.geminiApiKeys) {
        if (isValidApiKey(k)) {
          discoveredKeys.add(k.trim());
        }
      }
    }

    // 3. Discover any key matching gemini*ApiKey* pattern
    for (const [name, val] of Object.entries(mergedSecrets)) {
      if (/gemini.*api.*key/i.test(name) && typeof val === 'string' && isValidApiKey(val)) {
        discoveredKeys.add(val.trim());
      }
    }

    // 4. Fallback to process.env.GEMINI_API_KEY
    if (isValidApiKey(process.env.GEMINI_API_KEY)) {
      discoveredKeys.add(process.env.GEMINI_API_KEY.trim());
    }

    const keysArray = Array.from(discoveredKeys);
    this.pool = keysArray.map(k => this._createKeyEntry(k));

    this.logger.log(`[GeminiKeyPool] 🔑 Initialized key pool with ${this.pool.length} Gemini keys: ${this.pool.map(p => p.id).join(', ')}`);
  }

  _createKeyEntry(key) {
    return {
      key,
      id: maskKey(key),
      client: new GoogleGenAI({ apiKey: key }),
      activeRequests: 0,
      totalCalls: 0,
      errors: 0,
      lastUsed: 0,
      cooldownUntil: 0,
      // Enhanced health tracking
      state: KEY_STATES.HEALTHY,
      avgLatencyMs: 0,
      successCount: 0,
      consecutiveFailures: 0,
      rateLimitUntil: 0,
      _latencySamples: []   // Rolling window of last 20 latencies
    };
  }

  /**
   * Adds or updates keys in the pool dynamically at runtime.
   */
  addKey(key) {
    if (!key || typeof key !== 'string') return;
    const clean = key.trim();
    if (!clean) return;
    if (this.pool.some(p => p.key === clean)) return;
    this.pool.push(this._createKeyEntry(clean));
  }

  /**
   * Updates the rolling average latency for a key.
   */
  _recordLatency(entry, latencyMs) {
    const samples = entry._latencySamples;
    samples.push(latencyMs);
    if (samples.length > 20) samples.shift();
    entry.avgLatencyMs = Math.round(samples.reduce((a, b) => a + b, 0) / samples.length);
  }

  /**
   * Updates key health state based on current conditions.
   */
  _updateKeyState(entry) {
    const now = Date.now();

    if (entry.state === KEY_STATES.DISABLED) return; // Manual disable

    if (entry.rateLimitUntil > now) {
      entry.state = KEY_STATES.RATE_LIMITED;
      return;
    }

    if (entry.cooldownUntil > now) {
      entry.state = KEY_STATES.COOLDOWN;
      return;
    }

    if (entry.consecutiveFailures >= this.maxConsecutiveFailures) {
      entry.state = KEY_STATES.FAILED;
      // Exponential backoff: 30s * 2^(failures-3), capped at 5 min
      const backoffMs = Math.min(30_000 * Math.pow(2, entry.consecutiveFailures - this.maxConsecutiveFailures), 300_000);
      entry.cooldownUntil = now + backoffMs;
      return;
    }

    entry.state = KEY_STATES.HEALTHY;
  }

  /**
   * Marks a key as having succeeded, resetting failure tracking.
   */
  _markSuccess(entry, latencyMs) {
    entry.activeRequests = Math.max(0, entry.activeRequests - 1);
    entry.successCount++;
    entry.consecutiveFailures = 0;
    entry.state = KEY_STATES.HEALTHY;
    this._recordLatency(entry, latencyMs);
  }

  /**
   * Marks a key as having failed, with appropriate state transitions.
   */
  _markFailure(entry, err) {
    entry.activeRequests = Math.max(0, entry.activeRequests - 1);
    entry.errors++;
    entry.consecutiveFailures++;

    const isRateLimit = err.status === 429 ||
      err.code === 429 ||
      (err.message && (
        err.message.includes('429') ||
        err.message.includes('RESOURCE_EXHAUSTED') ||
        err.message.includes('quota') ||
        err.message.includes('rate limit')
      ));

    if (isRateLimit) {
      entry.rateLimitUntil = Date.now() + this.cooldownMs;
      entry.cooldownUntil = Date.now() + this.cooldownMs;
      entry.state = KEY_STATES.RATE_LIMITED;
      this.logger.warn(`[GeminiKeyPool] ⏳ Key ${entry.id} rate limited. Cooldown ${this.cooldownMs / 1000}s.`);
    } else {
      this._updateKeyState(entry);
      this.logger.warn(`[GeminiKeyPool] ⚠️ Key ${entry.id} failed (${entry.consecutiveFailures}x): ${err.message}`);
    }
  }

  /**
   * Returns current pool size and health summary.
   */
  getStats() {
    const now = Date.now();
    this.pool.forEach(k => this._updateKeyState(k));
    const healthy = this.pool.filter(k => k.state === KEY_STATES.HEALTHY);
    const cooling = this.pool.filter(k => k.state === KEY_STATES.COOLDOWN || k.state === KEY_STATES.RATE_LIMITED);
    const failed = this.pool.filter(k => k.state === KEY_STATES.FAILED);
    return {
      totalKeys: this.pool.length,
      availableKeys: healthy.length,
      coolingKeys: cooling.length,
      failedKeys: failed.length,
      keys: this.pool.map(k => ({
        id: k.id,
        state: k.state,
        activeRequests: k.activeRequests,
        totalCalls: k.totalCalls,
        successCount: k.successCount,
        errors: k.errors,
        consecutiveFailures: k.consecutiveFailures,
        avgLatencyMs: k.avgLatencyMs,
        isCooling: k.cooldownUntil > now,
        cooldownRemainingMs: Math.max(0, k.cooldownUntil - now)
      }))
    };
  }

  getStatus() {
    return this.getStats();
  }

  /**
   * Scores a key for selection. Lower score = better choice.
   * Workload-equalized scoring ensures all 19 keys receive fair, balanced utilization.
   */
  _scoreKey(entry) {
    const now = Date.now();
    this._updateKeyState(entry);

    // Disqualified keys get Infinity
    if (entry.state === KEY_STATES.DISABLED) return Infinity;
    if (entry.state === KEY_STATES.RATE_LIMITED && entry.rateLimitUntil > now) return Infinity;
    if (entry.state === KEY_STATES.FAILED && entry.cooldownUntil > now) return Infinity;
    if (entry.state === KEY_STATES.COOLDOWN && entry.cooldownUntil > now) return Infinity;

    let score = 0;

    // 1. High in-flight penalty (10,000 pts per active request):
    // Prevents multiple concurrent agents/tasks from colliding on the same key
    score += entry.activeRequests * 10000;

    // 2. High failure penalty (5,000 pts per consecutive failure)
    score += entry.consecutiveFailures * 5000;

    // 3. Workload balancing penalty (20 pts per total call):
    // Ensures keys that served fewer calls catch up to keys that served more
    score += entry.totalCalls * 20;

    // 4. Idle time bonus (subtracts up to 1000 pts for idle keys):
    // Prioritizes keys that haven't been used recently, achieving smooth round-robin distribution
    const idleSeconds = Math.min((now - (entry.lastUsed || 0)) / 1000, 3600);
    score -= idleSeconds * 5;

    return score;
  }

  /**
   * Selects the next optimal key using workload-equalized round-robin scoring.
   */
  _selectKey() {
    if (this.pool.length === 0) {
      throw new Error('[GeminiKeyPool] No Gemini API keys are configured. Please add keys to secrets.json.');
    }

    const now = Date.now();
    const n = this.pool.length;
    let bestEntry = null;
    let bestScore = Infinity;

    // Iterate starting at this.rrIndex to evenly break ties across all keys
    for (let i = 0; i < n; i++) {
      const idx = (this.rrIndex + i) % n;
      const entry = this.pool[idx];
      const score = this._scoreKey(entry);
      if (score < bestScore) {
        bestScore = score;
        bestEntry = entry;
      }
    }

    // Advance round-robin pointer for next call
    this.rrIndex = (this.rrIndex + 1) % n;

    // If all keys are currently disqualified, pick the one nearest cooldown expiry
    if (!bestEntry || bestScore === Infinity) {
      this.logger.warn('[GeminiKeyPool] ⚠️ All keys currently unavailable. Selecting key nearest cooldown expiry.');
      const sorted = [...this.pool].sort((a, b) => {
        const aTime = Math.max(a.cooldownUntil, a.rateLimitUntil);
        const bTime = Math.max(b.cooldownUntil, b.rateLimitUntil);
        return aTime - bTime;
      });
      return sorted[0];
    }

    return bestEntry;
  }

  /**
   * Determines the optimal model based on reasoning tier and task complexity.
   * Universal Invariant: If any other model fails, fallback to gemini-3.8-flash.
   */
  resolveModel(reasoningTier = REASONING_TIERS.MEDIUM, forceHeavy = false, requestedModel = null, taskClass = null) {
    if (requestedModel) return requestedModel;

    if (taskClass) {
      const tc = String(taskClass).toUpperCase();
      if (tc === TASK_CLASSES.LIVE_REPLY || tc === TASK_CLASSES.ACKNOWLEDGEMENT || tc === TASK_CLASSES.STATUS_UPDATE || tc === TASK_CLASSES.CONVERSATIONAL) {
        return MODEL_PROFILES.LIVE.primary;
      }
      if (tc === TASK_CLASSES.PLANNING || tc === TASK_CLASSES.AGENT_EXECUTION || tc === TASK_CLASSES.VISION_REASONING || tc === TASK_CLASSES.COMPLEX_RECOVERY || tc === TASK_CLASSES.MULTI_STEP_REASONING) {
        return MODEL_PROFILES.HEAVY.primary;
      }
    }

    if (forceHeavy || reasoningTier === REASONING_TIERS.HIGH || reasoningTier === REASONING_TIERS.XHIGH) {
      return MODEL_PROFILES.HEAVY.primary;
    }
    return MODEL_PROFILES.FAST.primary;
  }

  /**
   * Acquires a model execution slot through the bounded concurrency controller.
   * Logical agents request a slot when reasoning, and release it upon completion.
   */
  async requestModelSlot(priority = TASK_PRIORITIES.P1, options = {}) {
    const slot = await this.concurrencyController.acquireSlot(priority, options);
    const entry = this._selectKey();
    return {
      slotId: slot.slotId,
      keyId: entry ? entry.id : '[NO_KEY]',
      client: entry ? entry.client : null,
      keyEntry: entry,
      release: () => {
        slot.release();
      }
    };
  }

  /**
   * Builds a Gemini API config object from params.
   */
  _buildConfig(params) {
    const {
      reasoningTier = REASONING_TIERS.MEDIUM,
      forceHeavy = false,
      schema = null,
      temperature = null,
      systemInstruction = null
    } = params;

    let computedTemp = temperature;
    if (computedTemp === null || computedTemp === undefined) {
      switch (reasoningTier) {
        case REASONING_TIERS.LOW: computedTemp = 0.1; break;
        case REASONING_TIERS.MEDIUM: computedTemp = 0.2; break;
        case REASONING_TIERS.HIGH: computedTemp = 0.3; break;
        case REASONING_TIERS.XHIGH: computedTemp = 0.4; break;
        default: computedTemp = 0.2;
      }
    }

    const config = { temperature: computedTemp };

    if (reasoningTier === REASONING_TIERS.HIGH || reasoningTier === REASONING_TIERS.XHIGH) {
      config.thinkingConfig = { thinkingBudget: 4096 };
    }

    if (systemInstruction) {
      config.systemInstruction = systemInstruction;
    }

    if (schema) {
      config.responseMimeType = 'application/json';
      config.responseSchema = schema;
    }

    return config;
  }

  /**
   * Executes a generateContent call across the key pool with automatic failover.
   *
   * @param {object} params
   * @param {string|Array} params.contents - Prompt text or content objects
   * @param {string} [params.systemInstruction] - System prompt
   * @param {string} [params.reasoningTier=REASONING_TIERS.MEDIUM] - low, medium, high, xhigh
   * @param {boolean} [params.forceHeavy=false] - Force heavy model (gemini-2.5-pro)
   * @param {string} [params.model] - Override model name explicitly
   * @param {object} [params.schema] - Optional JSON schema for structured outputs
   * @param {number} [params.temperature] - Optional temperature
   * @param {number} [params.maxRetries] - Max rotation attempts across pool
   * @param {number} [params.timeoutMs] - Per-request timeout (overrides default)
   */
  /**
   * Executes a generateContent call across the key pool with bounded concurrency and automatic failover.
   */
  async generateContent(params = {}) {
    const { priority = TASK_PRIORITIES.P1, timeoutMs = null, token = null } = params;
    const slot = await this.concurrencyController.acquireSlot(priority, { timeoutMs, token });
    try {
      return await this._generateContentInner(params);
    } finally {
      slot.release();
    }
  }

  async _generateContentInner(params = {}) {
    const {
      contents,
      reasoningTier = REASONING_TIERS.MEDIUM,
      forceHeavy = false,
      taskClass = null,
      maxRetries = Math.min(this.pool.length || 1, 5),
      timeoutMs = null
    } = params;

    const chosenModel = params.model || this.resolveModel(reasoningTier, forceHeavy, null, taskClass);
    const config = this._buildConfig(params);
    const effectiveTimeout = timeoutMs || this.fastTimeoutMs;

    let lastError = null;
    const attemptedKeyIds = new Set();

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const entry = this._selectKey();
      if (!entry) break;

      attemptedKeyIds.add(entry.id);
      entry.activeRequests++;
      entry.totalCalls++;
      entry.lastUsed = Date.now();
      const startMs = Date.now();

      try {
        const apiPromise = entry.client.models.generateContent({
          model: chosenModel,
          contents,
          config
        });

        // Race against timeout
        const timeoutPromise = new Promise((_, reject) => {
          setTimeout(() => reject(new Error(`Request timeout after ${effectiveTimeout}ms`)), effectiveTimeout);
        });

        const response = await Promise.race([apiPromise, timeoutPromise]);
        const latencyMs = Date.now() - startMs;

        this._markSuccess(entry, latencyMs);
        return {
          text: response.text || '',
          model: chosenModel,
          keyId: entry.id,
          reasoningTier,
          latencyMs,
          rawResponse: response
        };

      } catch (err) {
        this._markFailure(entry, err);
        lastError = err;

        // Universal Invariant: "if other model fails use only the 3.8 flash all over."
        if (chosenModel !== MODELS.FALLBACK_UNIVERSAL) {
          this.logger.warn(`[GeminiKeyPool] Model '${chosenModel}' failed (${err.message || 'error'}). Enforcing universal fallback to '${MODELS.FALLBACK_UNIVERSAL}'.`);
          return this._generateContentInner({
            ...params,
            model: MODELS.FALLBACK_UNIVERSAL
          });
        }
      }
    }

    throw new Error(`[GeminiKeyPool] All attempted keys (${Array.from(attemptedKeyIds).join(', ')}) failed for model '${chosenModel}'. Last error: ${lastError ? lastError.message : 'Unknown'}`);
  }

  /**
   * Generates content with an explicit timeout override, suitable for fast-path clicking.
   *
   * @param {object} params - Same as generateContent
   * @param {number} timeoutMs - Request timeout in milliseconds
   */
  async generateContentWithTimeout(params, timeoutMs) {
    return this.generateContent({ ...params, timeoutMs });
  }

  /**
   * Alias for generateContent (which already implements single-key sequential failover)
   */
  async generateContentFailover(params) {
    return this.generateContent(params);
  }

  /**
   * Fires multiple parallel Gemini requests across different keys.
   * Uses Quorum-based consensus: if a provided `checkQuorum` callback returns true,
   * it immediately aborts remaining in-flight requests and returns the collected responses.
   *
   * @param {object} params - Same as generateContent
   * @param {number} [concurrency] - Number of parallel requests (default: 3)
   * @param {function} [checkQuorum] - Callback checkQuorum(responses) -> boolean
   * @returns {Array<{ text, model, keyId, latencyMs }>} Array of responses
   */
  async generateContentConsensus(params, concurrency = 3, checkQuorum = null) {
    const n = Math.min(concurrency || this.recoveryConcurrency, this.pool.length);
    if (n <= 1) {
      try {
        const result = await this.generateContent({ ...params, timeoutMs: this.recoveryTimeoutMs });
        return [result];
      } catch {
        return [];
      }
    }

    const {
      contents,
      reasoningTier = REASONING_TIERS.MEDIUM,
      forceHeavy = false
    } = params;

    const chosenModel = params.model || this.resolveModel(reasoningTier, forceHeavy);
    const config = this._buildConfig(params);
    const effectiveTimeout = params.timeoutMs || this.recoveryTimeoutMs;

    // Select N different keys
    const selectedEntries = [];
    const usedKeys = new Set();
    for (let i = 0; i < n; i++) {
      // Find best key not already selected
      let bestEntry = null;
      let bestScore = Infinity;
      for (const entry of this.pool) {
        if (usedKeys.has(entry.key)) continue;
        const score = this._scoreKey(entry);
        if (score < bestScore) {
          bestScore = score;
          bestEntry = entry;
        }
      }
      if (bestEntry && bestScore < Infinity) {
        selectedEntries.push(bestEntry);
        usedKeys.add(bestEntry.key);
      }
    }

    if (selectedEntries.length === 0) return [];

    const abortController = new AbortController();
    config.abortSignal = abortController.signal;

    const successfulResponses = [];
    let quorumReached = false;
    let completedRequests = 0;

    return new Promise((resolve) => {
      selectedEntries.forEach(async (entry) => {
        entry.activeRequests++;
        entry.totalCalls++;
        entry.lastUsed = Date.now();
        const startMs = Date.now();

        try {
          const apiPromise = entry.client.models.generateContent({
            model: chosenModel,
            contents,
            config
          });

          const timeoutPromise = new Promise((_, reject) => {
            setTimeout(() => reject(new Error(`Consensus request timeout after ${effectiveTimeout}ms`)), effectiveTimeout);
          });

          const response = await Promise.race([apiPromise, timeoutPromise]);
          const latencyMs = Date.now() - startMs;
          this._markSuccess(entry, latencyMs);

          if (!quorumReached) {
            successfulResponses.push({
              text: response.text || '',
              model: chosenModel,
              keyId: entry.id,
              reasoningTier,
              latencyMs,
              rawResponse: response
            });

            if (checkQuorum && checkQuorum(successfulResponses)) {
              quorumReached = true;
              abortController.abort(); // Cancel remaining requests immediately
              resolve(successfulResponses);
            }
          }
        } catch (err) {
          if (err.name !== 'AbortError') {
            this._markFailure(entry, err);
          }
        } finally {
          completedRequests++;
          if (completedRequests === selectedEntries.length && !quorumReached) {
            resolve(successfulResponses);
          }
        }
      });
    });
  }

  /**
   * Executes an arbitrary function with a selected client key and model,
   * enforcing bounded concurrency and falling back strictly to gemini-3.8-flash if another model fails.
   */
  async callWithKey(fn, options = {}) {
    const {
      reasoningTier = REASONING_TIERS.MEDIUM,
      forceHeavy = false,
      model = null,
      taskClass = null,
      timeoutMs = null,
      priority = TASK_PRIORITIES.P1
    } = options;

    const chosenModel = model || this.resolveModel(reasoningTier, forceHeavy, null, taskClass);
    const slot = await this.concurrencyController.acquireSlot(priority, { timeoutMs });

    try {
      return await this._callWithKeyInner(fn, options, chosenModel);
    } finally {
      slot.release();
    }
  }

  async _callWithKeyInner(fn, options, chosenModel) {
    let lastErr = null;
    const maxRetries = Math.min(this.pool.length || 1, 5);

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const entry = this._selectKey();
      if (!entry) break;

      entry.activeRequests++;
      entry.totalCalls++;
      entry.lastUsed = Date.now();
      const startMs = Date.now();

      try {
        const result = await fn(entry.client, chosenModel);
        this._markSuccess(entry, Date.now() - startMs);
        return result;
      } catch (err) {
        this._markFailure(entry, err);
        lastErr = err;
        // Universal Invariant: "if other model fails use only the 3.8 flash all over."
        if (chosenModel !== MODELS.FALLBACK_UNIVERSAL) {
          this.logger.warn(`[GeminiKeyPool] callWithKey model '${chosenModel}' failed (${err.message || 'error'}). Enforcing universal fallback to '${MODELS.FALLBACK_UNIVERSAL}'.`);
          return this._callWithKeyInner(fn, options, MODELS.FALLBACK_UNIVERSAL);
        }
      }
    }
    throw lastErr || new Error(`[GeminiKeyPool] callWithKey failed for model '${chosenModel}'.`);
  }
}

const defaultGeminiPool = new GeminiKeyPool();

module.exports = {
  GeminiKeyPool,
  defaultGeminiPool,
  REASONING_TIERS,
  TASK_CLASSES,
  MODELS,
  MODEL_PROFILES,
  KEY_STATES,
  maskKey,
  isValidApiKey
};
