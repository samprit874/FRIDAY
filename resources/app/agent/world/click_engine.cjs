/* ===========================================================================
 * FRIDAY 2.0 — World Model: Precision Click Engine
 * ---------------------------------------------------------------------------
 * Ultra-fast orchestration layer around the existing 4-tier Grounder.
 * Adds target caching, confidence-based routing, parallel recovery,
 * coordinate validation, safe-point calculation, and full instrumentation.
 *
 * Priority chain (fastest first):
 *   A. Direct coordinates provided → validate → click
 *   B. Cached target lock → cheap validation → click
 *   C. Existing Grounder (UIA → Window → OCR → VisualGrounder) → validate → click
 *   D. Gemini Flash recovery → validate → click
 *   E. Parallel Gemini consensus (only when genuinely needed)
 *
 * Invariants:
 *   - Existing callers (smartClick, desktop_action) continue working unchanged.
 *   - Gemini is the visual FALLBACK, not the default controller.
 *   - Local deterministic resolution (UIA/Window/OCR/DOM) always beats Gemini.
 *   - No unnecessary AI calls, screenshots, or delays on the fast path.
 *   - Every click is fully instrumented for debugging wrong-position clicks.
 * ========================================================================= */

'use strict';

const { Grounder, ElementNotFoundError } = require('./grounder.cjs');
const { defaultTargetCache, normalizeTarget } = require('./target_cache.cjs');
const { defaultClickMetrics } = require('./click_metrics.cjs');
const { defaultVisualGrounder } = require('./visual_grounder.cjs');
const { defaultGeminiPool, REASONING_TIERS } = require('../runtime/gemini_key_pool.cjs');
const desktopCap = require('../runtime/capabilities/desktop.cjs');
const perceptionCap = require('../runtime/capabilities/perception.cjs');

// --- Configurable Thresholds ---
const CONFIDENCE_HIGH = 0.90;           // Fast click immediately
const CONFIDENCE_MEDIUM = 0.75;         // Single Gemini refinement
const CONSENSUS_RADIUS_PX = 30;         // Max pixel distance for coordinate agreement
const RECOVERY_CONCURRENCY = 3;         // Parallel Gemini requests for recovery
const FAST_GEMINI_TIMEOUT_MS = 4_000;   // Normal Gemini timeout
const RECOVERY_GEMINI_TIMEOUT_MS = 8_000; // Recovery timeout

// Optimized Gemini prompt — minimal tokens, structured output only
const COORDINATE_PROMPT = `You are FRIDAY's screen-coordinate detector.
Find the exact clickable UI element matching:
TARGET: "{{TARGET}}"
{{CONTEXT}}
Return ONLY JSON: {"x":number,"y":number,"confidence":number}
Coordinates must be absolute screen coordinates for a {{WIDTH}}x{{HEIGHT}} display.
Choose the safest point INSIDE the clickable element, near its visual center.
Do not explain. Do not return markdown.`;

const COORDINATE_WITH_BOUNDS_SCHEMA = {
  type: 'OBJECT',
  properties: {
    x: { type: 'INTEGER', description: 'Absolute screen X coordinate' },
    y: { type: 'INTEGER', description: 'Absolute screen Y coordinate' },
    w: { type: 'INTEGER', description: 'Element width in pixels' },
    h: { type: 'INTEGER', description: 'Element height in pixels' },
    confidence: { type: 'NUMBER', description: 'Detection confidence 0-1' }
  },
  required: ['x', 'y', 'confidence']
};

class ClickEngine {
  constructor(options = {}) {
    this.grounder = options.grounder || new Grounder({ visualGrounder: defaultVisualGrounder });
    this.targetCache = options.targetCache || defaultTargetCache;
    this.clickMetrics = options.clickMetrics || defaultClickMetrics;
    this.geminiPool = options.geminiPool || defaultGeminiPool;
    this.logger = options.logger || console;

    // Configurable thresholds
    this.confidenceHigh = options.confidenceHigh || CONFIDENCE_HIGH;
    this.confidenceMedium = options.confidenceMedium || CONFIDENCE_MEDIUM;
    this.consensusRadiusPx = options.consensusRadiusPx || CONSENSUS_RADIUS_PX;
    this.recoveryConcurrency = options.recoveryConcurrency || RECOVERY_CONCURRENCY;
    this.fastTimeoutMs = options.fastTimeoutMs || FAST_GEMINI_TIMEOUT_MS;
    this.recoveryTimeoutMs = options.recoveryTimeoutMs || RECOVERY_GEMINI_TIMEOUT_MS;

    // Screen state
    this._screenRes = null;
  }

  /**
   * Returns current screen resolution (cached, refreshed lazily).
   */
  _getScreenRes() {
    if (!this._screenRes) {
      this._screenRes = desktopCap.getScreenResolution();
    }
    return this._screenRes;
  }

  // =========================================================================
  // MAIN ENTRY POINT
  // =========================================================================

  /**
   * Resolves a target to coordinates and clicks it.
   *
   * @param {string} target - Target description, element name, or "x,y" coordinates
   * @param {object} [options]
   * @param {number} [options.x] - Direct X coordinate
   * @param {number} [options.y] - Direct Y coordinate
   * @param {string} [options.button='left'] - Mouse button
   * @param {boolean} [options.double=false] - Double click
   * @param {string} [options.contextHint] - Extra context for Gemini
   * @param {boolean} [options.skipCache=false] - Force bypass cache
   * @param {string} [options.riskLevel='low'] - low/medium/high
   * @returns {object} { success, target, cx, cy, source, tier, confidence, bounds, metrics }
   */
  async click(target, options = {}) {
    const t0 = Date.now();
    const metrics = {
      totalMs: 0,
      groundingMs: 0,
      geminiMs: 0,
      validationMs: 0,
      mouseMs: 0,
      clickMs: 0
    };

    let cx = null;
    let cy = null;
    let source = 'COORDINATES';
    let tier = 0;
    let bounds = null;
    let confidence = 1.0;
    let cacheHit = false;
    let retryCount = 0;
    let keyUsed = null;

    try {
      // ---------------------------------------------------------------
      // PATH A: Direct coordinates provided
      // ---------------------------------------------------------------
      const optX = options.x !== undefined && options.x !== null ? Number(options.x) : NaN;
      const optY = options.y !== undefined && options.y !== null ? Number(options.y) : NaN;

      if (!isNaN(optX) && !isNaN(optY)) {
        cx = Math.round(optX);
        cy = Math.round(optY);
        source = 'COORDINATES';
        tier = 0;
        confidence = 1.0;
      } else if (typeof target === 'string' && /^\s*(\d+)\s*,\s*(\d+)\s*$/.test(target)) {
        const match = target.match(/^\s*(\d+)\s*,\s*(\d+)\s*$/);
        cx = parseInt(match[1], 10);
        cy = parseInt(match[2], 10);
        source = 'COORDINATES';
        tier = 0;
        confidence = 1.0;
      }

      if (cx === null) {
        if (!target || typeof target !== 'string') {
          throw new TypeError('target string or numeric coordinates (x, y) are required for click.');
        }

        // -------------------------------------------------------------
        // PATH B: Target Cache lookup
        // -------------------------------------------------------------
        let driftPx = 0;
        let oldCx = null;
        let oldCy = null;

        if (!options.skipCache) {
          const tCache0 = Date.now();
          const cached = await this.targetCache.get(target);
          if (cached) {
            cx = cached.cx;
            cy = cached.cy;
            bounds = cached.bounds;
            confidence = cached.confidence;
            source = `CACHE(${cached.source})`;
            tier = cached.tier;
            cacheHit = true;
            metrics.groundingMs = Date.now() - tCache0;
            this.logger.log(`[ClickEngine] ⚡ Cache hit for "${target}" at (${cx}, ${cy}) [${cached.source}, conf=${confidence}]`);
          } else {
             // To calculate drift if we miss the cache but it was in cache previously
             const previousLock = this.targetCache._cache.get(normalizeTarget(target));
             if (previousLock) {
                oldCx = previousLock.cx;
                oldCy = previousLock.cy;
             }
          }
        }

        // -------------------------------------------------------------
        // PATH C: Existing Grounder (UIA → Window → OCR → Visual)
        // -------------------------------------------------------------
        if (cx === null) {
          const tGround0 = Date.now();
          try {
            const grounded = await this.grounder.groundElement(target, options);
            cx = grounded.cx;
            cy = grounded.cy;
            source = grounded.source;
            tier = grounded.tier;
            bounds = grounded.bounds;
            confidence = grounded.confidence || 0.9;
            keyUsed = grounded.keyId || null;

            if (oldCx !== null && oldCy !== null) {
               driftPx = Math.round(Math.sqrt(Math.pow(cx - oldCx, 2) + Math.pow(cy - oldCy, 2)));
            }

            metrics.groundingMs = Date.now() - tGround0;

            // Track Gemini latency separately if visual grounder was used
            if (source === 'VISUAL_GROUNDER') {
              metrics.aiMs = metrics.groundingMs;
            }

            // Cache the result (fire and forget)
            this.targetCache.set(target, grounded).catch(() => {});

          } catch (err) {
            metrics.groundingMs = Date.now() - tGround0;

            if (err instanceof ElementNotFoundError) {
              this.logger.warn(`[ClickEngine] ⚠️ All grounding tiers exhausted for "${target}".`);
              throw err;
            }
            throw err;
          }
        }
      }

      // -----------------------------------------------------------------
      // CONFIDENCE-BASED ROUTING
      // -----------------------------------------------------------------
      let driftPx = 0;
      if (confidence < this.confidenceMedium) {
        // PATH E: Low confidence → parallel Gemini recovery
        this.logger.log(`[ClickEngine] 🔄 Low confidence (${confidence}) for "${target}". Initiating parallel recovery.`);
        const tRecovery0 = Date.now();
        const recoveryResult = await this._parallelGeminiRecovery(target, options);
        metrics.aiMs = (metrics.aiMs || 0) + (Date.now() - tRecovery0);
        retryCount++;

        if (recoveryResult) {
          cx = recoveryResult.cx;
          cy = recoveryResult.cy;
          bounds = recoveryResult.bounds;
          confidence = recoveryResult.confidence;
          source = 'GEMINI_CONSENSUS';
          keyUsed = recoveryResult.keyUsed;

          if (oldCx !== null && oldCy !== null && driftPx === 0) {
             driftPx = Math.round(Math.sqrt(Math.pow(cx - oldCx, 2) + Math.pow(cy - oldCy, 2)));
          }

          // Cache the consensus result
          this.targetCache.set(target, { cx, cy, bounds, confidence, source, tier: 4 }).catch(() => {});
        } else {
          // Consensus failed — DO NOT CLICK
          this.logger.warn(`[ClickEngine] ❌ Parallel recovery failed for "${target}". No consensus. Refusing to click.`);
          const result = {
            success: false,
            target,
            cx,
            cy,
            source,
            tier,
            confidence,
            bounds,
            outcome: 'UNKNOWN_OUTCOME',
            error: 'No reliable coordinate consensus. Target could not be confidently located.',
            metrics
          };
          metrics.timeToTargetMs = Date.now() - t0;
          metrics.totalMs = Date.now() - t0;
          this._recordMetrics(result, cacheHit, retryCount, keyUsed, metrics, 0);
          return result;
        }
      } else if (confidence < this.confidenceHigh && confidence >= this.confidenceMedium) {
        // PATH D: Medium confidence → single Gemini refinement (if not already from Gemini)
        if (source !== 'VISUAL_GROUNDER' && source !== 'GEMINI_CONSENSUS' && !source.startsWith('CACHE(VISUAL_GROUNDER)')) {
          this.logger.log(`[ClickEngine] 🔍 Medium confidence (${confidence}) for "${target}". Attempting Gemini refinement.`);
          const tRefine0 = Date.now();
          const refined = await this._singleGeminiRefinement(target, cx, cy, options);
          metrics.aiMs = (metrics.aiMs || 0) + (Date.now() - tRefine0);

          if (refined && refined.confidence > confidence) {
            cx = refined.cx;
            cy = refined.cy;
            bounds = refined.bounds;
            confidence = refined.confidence;
            source = 'GEMINI_REFINED';
            keyUsed = refined.keyUsed;
            retryCount++;

            this.targetCache.set(target, { cx, cy, bounds, confidence, source, tier: 4 }).catch(() => {});
          }
        }
      }
      // confidence >= CONFIDENCE_HIGH → PATH A/B/C: fast click immediately (no extra processing)

      // -----------------------------------------------------------------
      // MICRO VALIDATION & SAFE POINT
      // -----------------------------------------------------------------
      metrics.timeToTargetMs = Date.now() - t0;
      
      const screenRes = this._getScreenRes();
      
      // Clamp first — slightly-out-of-range coordinates from grounding are normal
      cx = Math.max(0, Math.min(screenRes.width - 1, Math.round(cx)));
      cy = Math.max(0, Math.min(screenRes.height - 1, Math.round(cy)));

      const validation = this._validateCoordinate(cx, cy, screenRes.width, screenRes.height);

      if (!validation.valid) {
        this.logger.warn(`[ClickEngine] ❌ Coordinate validation failed for "${target}": ${validation.reason}`);
        const result = {
          success: false,
          target,
          cx,
          cy,
          source,
          tier,
          confidence,
          bounds,
          outcome: 'UNKNOWN_OUTCOME',
          error: `Coordinate validation failed: ${validation.reason}`,
          metrics
        };
        metrics.totalMs = Date.now() - t0;
        this._recordMetrics(result, cacheHit, retryCount, keyUsed, metrics, 0);
        return result;
      }

      // Apply safe point calculation if bounds are available
      if (bounds && bounds.w > 2 && bounds.h > 2) {
        const safe = this._calculateSafePoint(bounds);
        cx = Math.max(0, Math.min(screenRes.width - 1, safe.cx));
        cy = Math.max(0, Math.min(screenRes.height - 1, safe.cy));
      }


      // -----------------------------------------------------------------
      // EXECUTE CLICK
      // -----------------------------------------------------------------
      const button = (options.button || 'left').toLowerCase();
      const isDouble = Boolean(options.double);
      const tMouse0 = Date.now();
      let clickRes;
      try {
        clickRes = await desktopCap.executeClickIPC(cx, cy, button, isDouble);
      } catch (err) {
        clickRes = { success: false, error: err.message };
      }
      const tClick = Date.now();
      metrics.fastClickMs = tClick - tMouse0;

      if (!clickRes.success) {
        this.logger.error(`[ClickEngine] ❌ FastClick failed at (${cx}, ${cy}): ${clickRes.error || clickRes.stderr}`);
      }

      metrics.totalMs = Date.now() - t0;
      
      // Determine outcome
      // If execute failed -> UNKNOWN_OUTCOME. If succeeded, we assume SUCCESS.
      const outcome = clickRes.success ? 'SUCCESS' : 'UNKNOWN_OUTCOME';

      const result = {
        success: clickRes.success !== false,
        outcome,
        target,
        cx,
        cy,
        source,
        tier,
        confidence,
        bounds,
        metrics
      };

      // Detailed diagnostic log
      this.logger.log(
        `[ClickEngine] 🖱️ Click "${target}" at (${cx}, ${cy}) via ${source} ` +
        `[conf=${confidence}, cache=${cacheHit}, total=${metrics.totalMs}ms, ` +
        `grounding=${metrics.groundingMs}ms, ai=${metrics.aiMs || 0}ms, ` +
        `click=${metrics.fastClickMs}ms]`
      );

      this._recordMetrics(result, cacheHit, retryCount, keyUsed, metrics, driftPx);
      return result;

    } catch (err) {
      metrics.totalMs = Date.now() - t0;
      this.logger.error(`[ClickEngine] ❌ Click failed for "${target}": ${err.message}`);
      this._recordMetrics(
        { success: false, outcome: 'UNKNOWN_OUTCOME', target, cx, cy, source, tier, confidence, bounds, error: err.message, metrics },
        cacheHit, retryCount, keyUsed, metrics, 0
      );
      throw err;
    }
  }

  // =========================================================================
  // DIRECT COORDINATE CLICK (bypass resolution)
  // =========================================================================

  /**
   * Clicks at specific coordinates with validation. No target resolution.
   */
  async clickCoordinates(x, y, options = {}) {
    return this.click(`${x},${y}`, { ...options, x, y });
  }

  // =========================================================================
  // GEMINI REFINEMENT (single call for medium confidence)
  // =========================================================================

  /**
   * Sends a single Gemini request to refine an approximate coordinate.
   * Used only for medium-confidence targets (0.75-0.89).
   */
  async _singleGeminiRefinement(target, approxX, approxY, options = {}) {
    try {
      const screenRes = this._getScreenRes();
      const base64 = await this._captureScreenshot();
      if (!base64) return null;

      const contextParts = [];
      if (options.contextHint) contextParts.push(`Context: "${options.contextHint}"`);
      if (approxX && approxY) contextParts.push(`Approximate location: near (${approxX}, ${approxY})`);

      const prompt = COORDINATE_PROMPT
        .replace('{{TARGET}}', target)
        .replace('{{CONTEXT}}', contextParts.length > 0 ? contextParts.join('\n') : '')
        .replace('{{WIDTH}}', String(screenRes.width))
        .replace('{{HEIGHT}}', String(screenRes.height));

      const response = await this.geminiPool.generateContentFailover({
        contents: [
          {
            role: 'user',
            parts: [
              { text: prompt },
              { inlineData: { mimeType: 'image/jpeg', data: base64 } }
            ]
          }
        ],
        reasoningTier: REASONING_TIERS.LOW,
        temperature: 0.05,
        schema: COORDINATE_WITH_BOUNDS_SCHEMA,
        timeoutMs: this.fastTimeoutMs
      });

      const parsed = this._parseCoordinateResponse(response.text);
      if (!parsed) return null;

      return {
        cx: parsed.x,
        cy: parsed.y,
        bounds: parsed.w && parsed.h ? { x: parsed.x - Math.round(parsed.w / 2), y: parsed.y - Math.round(parsed.h / 2), w: parsed.w, h: parsed.h } : null,
        confidence: parsed.confidence || 0.85,
        keyUsed: response.keyId
      };

    } catch (err) {
      this.logger.warn(`[ClickEngine] Gemini refinement failed: ${err.message}`);
      return null;
    }
  }

  // =========================================================================
  // PARALLEL GEMINI RECOVERY (for low confidence)
  // =========================================================================

  /**
   * Fires multiple parallel Gemini requests and applies Quorum consensus voting.
   * Used only for low-confidence targets (<0.75).
   */
  async _parallelGeminiRecovery(target, options = {}) {
    try {
      const screenRes = this._getScreenRes();
      const base64 = await this._captureScreenshot();
      if (!base64) return null;

      const contextParts = [];
      if (options.contextHint) contextParts.push(`Context: "${options.contextHint}"`);

      const prompt = COORDINATE_PROMPT
        .replace('{{TARGET}}', target)
        .replace('{{CONTEXT}}', contextParts.length > 0 ? contextParts.join('\n') : '')
        .replace('{{WIDTH}}', String(screenRes.width))
        .replace('{{HEIGHT}}', String(screenRes.height));

      // Quorum callback checking as responses stream in
      let bestConsensus = null;
      let resolverAgreement = 0;

      const checkQuorum = (responses) => {
        const coordinates = responses
          .map(r => this._parseCoordinateResponse(r.text))
          .filter(p => p && p.x !== undefined && p.y !== undefined);

        if (coordinates.length >= 2) {
          const consensus = this._findConsensus(coordinates, true);
          if (consensus) {
             bestConsensus = consensus;
             resolverAgreement = consensus.agreementRatio;
             return true; // Quorum reached, abort remaining!
          }
        }
        return false;
      };

      const responses = await this.geminiPool.generateContentConsensus({
        contents: [
          {
            role: 'user',
            parts: [
              { text: prompt },
              { inlineData: { mimeType: 'image/jpeg', data: base64 } }
            ]
          }
        ],
        reasoningTier: REASONING_TIERS.LOW,
        temperature: 0.05,
        schema: COORDINATE_WITH_BOUNDS_SCHEMA,
        timeoutMs: this.recoveryTimeoutMs
      }, this.recoveryConcurrency, checkQuorum);

      if (bestConsensus) {
         return { ...bestConsensus, resolverAgreement };
      }

      if (responses.length === 0) {
        this.logger.warn(`[ClickEngine] Parallel recovery: no responses received.`);
        return null;
      }

      // Parse all responses if quorum wasn't reached early (e.g. 1 returned, or none agreed initially)
      const coordinates = [];
      for (const r of responses) {
        const parsed = this._parseCoordinateResponse(r.text);
        if (parsed && parsed.x !== undefined && parsed.y !== undefined) {
          coordinates.push({
            x: parsed.x,
            y: parsed.y,
            confidence: parsed.confidence || 0.5,
            w: parsed.w,
            h: parsed.h,
            keyId: r.keyId
          });
        }
      }

      if (coordinates.length === 0) {
        this.logger.warn(`[ClickEngine] Parallel recovery: no parseable coordinates.`);
        return null;
      }

      if (coordinates.length === 1) {
        const c = coordinates[0];
        return {
          cx: c.x,
          cy: c.y,
          bounds: c.w && c.h ? { x: c.x - Math.round(c.w / 2), y: c.y - Math.round(c.h / 2), w: c.w, h: c.h } : null,
          confidence: c.confidence,
          keyUsed: c.keyId,
          resolverAgreement: 1.0
        };
      }

      // Final attempt at consensus
      const consensus = this._findConsensus(coordinates, false);
      if (!consensus) {
        this.logger.warn(`[ClickEngine] Parallel recovery: no coordinate consensus (radius=${this.consensusRadiusPx}px).`);
        return null;
      }

      return {
        cx: consensus.cx,
        cy: consensus.cy,
        bounds: consensus.bounds,
        confidence: consensus.confidence,
        keyUsed: consensus.keyUsed,
        resolverAgreement: consensus.agreementRatio
      };

    } catch (err) {
      this.logger.warn(`[ClickEngine] Parallel recovery failed: ${err.message}`);
      return null;
    }
  }

  // =========================================================================
  // CONSENSUS ALGORITHM
  // =========================================================================

  /**
   * Finds geometric consensus among coordinate candidates.
   */
  _findConsensus(coordinates, requireQuorum = false) {
    if (coordinates.length === 0) return null;
    if (coordinates.length === 1 && !requireQuorum) {
      const c = coordinates[0];
      return { cx: c.x, cy: c.y, confidence: c.confidence, keyUsed: c.keyId, bounds: null, agreementRatio: 1.0 };
    }

    const radius = this.consensusRadiusPx;
    let bestCluster = [];
    let bestCenter = null;

    for (let i = 0; i < coordinates.length; i++) {
      const cluster = [coordinates[i]];
      for (let j = 0; j < coordinates.length; j++) {
        if (i === j) continue;
        const dist = Math.sqrt(
          Math.pow(coordinates[i].x - coordinates[j].x, 2) +
          Math.pow(coordinates[i].y - coordinates[j].y, 2)
        );
        if (dist <= radius) {
          cluster.push(coordinates[j]);
        }
      }

      if (cluster.length > bestCluster.length) {
        bestCluster = cluster;
        bestCenter = coordinates[i];
      }
    }

    // Require at least 2 agreeing points for consensus
    if (bestCluster.length < 2) {
      return null;
    }

    let totalWeight = 0;
    let weightedX = 0;
    let weightedY = 0;
    let maxConfidence = 0;
    let bestKey = null;

    for (const c of bestCluster) {
      const w = c.confidence || 0.5;
      weightedX += c.x * w;
      weightedY += c.y * w;
      totalWeight += w;
      if (c.confidence > maxConfidence) {
        maxConfidence = c.confidence;
        bestKey = c.keyId || bestKey; // Retain best key if undefined
      }
    }

    const cx = Math.round(weightedX / totalWeight);
    const cy = Math.round(weightedY / totalWeight);

    const avgConf = totalWeight / bestCluster.length;
    const agreementRatio = bestCluster.length / Math.max(coordinates.length, this.recoveryConcurrency); // Against total possible
    const consensusConfidence = Math.min(avgConf * agreementRatio + 0.1, 0.98);

    return {
      cx,
      cy,
      confidence: Math.round(consensusConfidence * 100) / 100,
      keyUsed: bestKey,
      bounds: null, // Bounds consensus is hard, assume null for safe point
      agreementRatio
    };
  }

  // =========================================================================
  // COORDINATE VALIDATION
  // =========================================================================

  /**
   * Performs cheap local validation of a click coordinate.
   * No AI calls — pure arithmetic checks.
   */
  _validateCoordinate(x, y, screenWidth, screenHeight) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      return { valid: false, reason: `Non-finite coordinate: (${x}, ${y})` };
    }
    if (x < 0 || y < 0) {
      return { valid: false, reason: `Negative coordinate: (${x}, ${y})` };
    }
    if (x >= screenWidth || y >= screenHeight) {
      return { valid: false, reason: `Coordinate (${x}, ${y}) outside screen bounds (${screenWidth}x${screenHeight})` };
    }
    return { valid: true };
  }

  // =========================================================================
  // SAFE POINT CALCULATION
  // =========================================================================

  _calculateSafePoint(bounds) {
    const { x, y, w, h } = bounds;
    const marginX = Math.max(3, Math.round(w * 0.1));
    const marginY = Math.max(3, Math.round(h * 0.1));
    const cx = Math.round(x + w / 2);
    const cy = Math.round(y + h / 2);
    const safeCx = Math.max(x + marginX, Math.min(x + w - marginX, cx));
    const safeCy = Math.max(y + marginY, Math.min(y + h - marginY, cy));
    return { cx: safeCx, cy: safeCy };
  }

  // =========================================================================
  // SCREENSHOT CAPTURE
  // =========================================================================

  async _captureScreenshot() {
    const now = Date.now();
    if (this._lastScreenshot && (now - this._lastScreenshotTime) < 300) {
      return this._lastScreenshot;
    }
    try {
      const cap = await perceptionCap.captureScreen();
      if (cap.ok && cap.base64) {
        this._lastScreenshot = cap.base64.trim();
        this._lastScreenshotTime = now;
        return this._lastScreenshot;
      }
    } catch {}
    return null;
  }

  // =========================================================================
  // RESPONSE PARSING
  // =========================================================================

  _parseCoordinateResponse(text) {
    if (!text) return null;
    try {
      const parsed = JSON.parse(text);
      if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
        return {
          x: Math.round(parsed.x),
          y: Math.round(parsed.y),
          confidence: typeof parsed.confidence === 'number' ? parsed.confidence : 0.5,
          w: typeof parsed.w === 'number' ? Math.round(parsed.w) : null,
          h: typeof parsed.h === 'number' ? Math.round(parsed.h) : null
        };
      }
    } catch {
      const match = text.match(/\{[\s\S]*\}/);
      if (match) {
        try {
          const parsed = JSON.parse(match[0]);
          if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
            return {
              x: Math.round(parsed.x),
              y: Math.round(parsed.y),
              confidence: typeof parsed.confidence === 'number' ? parsed.confidence : 0.5,
              w: typeof parsed.w === 'number' ? Math.round(parsed.w) : null,
              h: typeof parsed.h === 'number' ? Math.round(parsed.h) : null
            };
          }
        } catch {}
      }
    }
    return null;
  }

  // =========================================================================
  // METRICS RECORDING
  // =========================================================================

  _recordMetrics(result, cacheHit, retryCount, keyUsed, metrics, driftPx) {
    try {
      // If the cache hit resulted in a misclick (or unknown outcome), track it as a false hit risk
      const cacheFalseHit = cacheHit && result.outcome !== 'SUCCESS';
      
      // Update the adaptive stability in TargetCache
      if (result.target && !result.target.match(/^\s*\d+\s*,\s*\d+\s*$/)) {
         this.targetCache.updateOutcome(result.target, result.outcome, driftPx);
      }

      this.clickMetrics.recordClick({
        target: result.target,
        cx: result.cx,
        cy: result.cy,
        source: result.source,
        confidence: result.confidence,
        cacheHit,
        cacheFalseHit,
        outcome: result.outcome || 'UNKNOWN_OUTCOME',
        retryCount,
        positionDriftPx: driftPx,
        keyUsed,
        resolverAgreement: result.resolverAgreement || 1.0, // Default to 1.0 for non-quorum resolutions
        latency: metrics
      });
    } catch (err) {
      this.logger.error(`[ClickEngine] Failed to record metrics: ${err.message}`);
    }
  }

  // =========================================================================
  // PUBLIC ACCESSORS
  // =========================================================================

  /**
   * Returns click metrics report.
   */
  getMetrics() {
    return this.clickMetrics.getReport();
  }

  /**
   * Returns diagnostic info for the last click.
   */
  getLastClickDiagnostic() {
    return this.clickMetrics.getLastClickDiagnostic();
  }

  /**
   * Returns target cache statistics.
   */
  getCacheStats() {
    return this.targetCache.getStats();
  }

  /**
   * Returns API key pool statistics.
   */
  getKeyPoolStats() {
    return this.geminiPool.getStats();
  }

  /**
   * Invalidates a cached target.
   */
  invalidateTarget(target) {
    this.targetCache.invalidate(target);
  }

  /**
   * Clears all cached targets.
   */
  invalidateAllTargets() {
    this.targetCache.invalidateAll();
  }
}

// Module singleton
const defaultClickEngine = new ClickEngine();

module.exports = {
  ClickEngine,
  defaultClickEngine,
  CONFIDENCE_HIGH,
  CONFIDENCE_MEDIUM,
  CONSENSUS_RADIUS_PX
};
