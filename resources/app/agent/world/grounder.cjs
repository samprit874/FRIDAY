/* ===========================================================================
 * FRIDAY 2.0 — World Model: Grounding Engine
 * ---------------------------------------------------------------------------
 * The authoritative perception resolver: UIA-first grounding with deterministic
 * OCR fallback and fail-closed element lookup.
 *
 * Invariants (Master Contract §5, §16, §17):
 *   - NEVER guess coordinates.
 *   - Tier 1: UI Automation (UIA) tree lookup.
 *   - Tier 2: Top-level Window geometry.
 *   - Tier 3: OCR fallback text lookup.
 *   - If ungrounded in physical reality: throw ElementNotFoundError.
 * ========================================================================= */

'use strict';

const { UiaProvider } = require('./uia_provider.cjs');
const { OcrProvider } = require('./ocr_provider.cjs');
const { EnvironmentState } = require('./environment_state.cjs');
const { VisualGrounder } = require('./visual_grounder.cjs');
const { defaultTargetCache } = require('./target_cache.cjs');
const { defaultInteractionMemory } = require('./interaction_memory.cjs');

class ElementNotFoundError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'ElementNotFoundError';
    this.code = 'ERR_ELEMENT_NOT_FOUND';
    this.details = details;
  }
}

class Grounder {
  constructor(options = {}) {
    this.uia = options.uiaProvider || new UiaProvider();
    this.ocr = options.ocrProvider || new OcrProvider();
    this.env = options.envState || new EnvironmentState();
    this.visual = options.visualGrounder || null;
    this.targetCache = options.targetCache || defaultTargetCache;
    this.interactionMemory = options.interactionMemory || defaultInteractionMemory;
  }

  /**
   * Grounds a target selector into physical desktop coordinates.
   *
   * Fallback Sequence:
   *   1. UIA tree query (Tier 1)
   *   2. Window title / bounds query (Tier 2)
   *   3. OCR text token scan (Tier 3)
   *   4. Fail-closed: throw ElementNotFoundError
   */
  async groundElement(target, options = {}) {
    if (!target || typeof target !== 'string') {
      throw new TypeError('Target selector string is required.');
    }

    const container = options.container || null;

    // --- Tier 0.5: Learned Interaction Memory ---
    if (this.interactionMemory) {
      const learned = this.interactionMemory.resolve(target);
      if (learned) {
        // Attempt to validate against current environment state
        // To validate properly, we need the active window, which env can get:
        const currentEnvState = { activeWindow: await this.env.getActiveWindow() };
        const validation = this.interactionMemory.validate(learned, currentEnvState);
        
        if (validation && validation.valid) {
          // If validated successfully, track success and return
          this.interactionMemory.recordSuccess(learned.id);
          return {
            grounded: true,
            source: 'LEARNED_MEMORY',
            target,
            cx: validation.projectedX,
            cy: validation.projectedY,
            bounds: null, // we don't necessarily have a bounding box for point clicks
            confidence: validation.confidence,
            tier: 0.5
          };
        } else if (learned) {
          // If validation failed, log failure and continue to UIA
          this.interactionMemory.recordFailure(learned.id);
        }
      }
    }

    // --- Tier 1: UI Automation (UIA) ---
    try {
      const uiaResult = await this.uia.queryElement(target, container);
      if (uiaResult && (uiaResult.cx !== null || uiaResult.bounds)) {
        return {
          grounded: true,
          source: 'UIA',
          target,
          cx: uiaResult.cx,
          cy: uiaResult.cy,
          bounds: uiaResult.bounds,
          confidence: 1.0,
          tier: 1
        };
      }
    } catch {
      // Transient UIA error; continue to next tier
    }

    // --- Tier 2: Window Boundary Matching ---
    try {
      const win = await this.env.findWindow(target);
      if (win && win.bounds) {
        return {
          grounded: true,
          source: 'WINDOW',
          target,
          cx: Math.round(win.bounds.x + win.bounds.w / 2),
          cy: Math.round(win.bounds.y + win.bounds.h / 2),
          bounds: win.bounds,
          confidence: 0.95,
          tier: 2,
          window: win
        };
      }
    } catch {
      // Continue to OCR fallback
    }

    // --- Tier 3: OCR Text Fallback ---
    try {
      const ocrResult = await this.ocr.findToken(target);
      if (ocrResult && ocrResult.match) {
        const m = ocrResult.match;
        return {
          grounded: true,
          source: 'OCR',
          target,
          cx: m.cx,
          cy: m.cy,
          bounds: { x: m.x, y: m.y, w: m.w, h: m.h },
          confidence: ocrResult.score,
          tier: 3,
          ocrConfidence: ocrResult.confidence
        };
      }
    } catch {
      // Handled below
    }

    const attemptedTiers = ['UIA', 'WINDOW', 'OCR'];

    // --- Tier 4: Gemini Multimodal Visual Grounding ---
    if (this.visual) {
      attemptedTiers.push('VISUAL_GROUNDER');
      try {
        const visualResult = await this.visual.groundVisual(target, options);
        if (visualResult && visualResult.grounded) {
          return visualResult;
        }
      } catch {
        // Continue to fail-closed
      }
    }

    // --- Fail Closed ---
    throw new ElementNotFoundError("Could not ground element '" + target + "' in physical desktop environment (UIA, Window, OCR, and Visual Grounding all exhausted).", {
      target,
      container,
      attemptedTiers
    });
  }

  /**
   * Cache-aware grounding: Checks target cache first, then falls through to
   * the existing 4-tier grounding sequence. Caches results on success.
   *
   * This method is an optimization layer — the underlying grounding logic
   * is identical to groundElement().
   *
   * @param {string} target - Target selector string
   * @param {object} [options] - Same options as groundElement
   * @returns {object} Grounding result with cx, cy, bounds, confidence, source, tier
   */
  async groundElementFast(target, options = {}) {
    if (!target || typeof target !== 'string') {
      throw new TypeError('Target selector string is required.');
    }

    // Check cache first
    if (!options.skipCache) {
      const cached = await this.targetCache.get(target);
      if (cached) {
        return {
          grounded: true,
          source: `CACHE(${cached.source})`,
          target,
          cx: cached.cx,
          cy: cached.cy,
          bounds: cached.bounds,
          confidence: cached.confidence,
          tier: cached.tier,
          cacheHit: true
        };
      }
    }

    // Fall through to full 4-tier grounding
    const result = await this.groundElement(target, options);

    // Cache the result for future fast-path
    if (result && result.grounded) {
      this.targetCache.set(target, result).catch(() => {});
    }

    return result;
  }
}

module.exports = { Grounder, ElementNotFoundError };

