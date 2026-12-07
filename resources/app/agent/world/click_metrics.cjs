/* ===========================================================================
 * FRIDAY 2.0 — World Model: Click Metrics Collector
 * ---------------------------------------------------------------------------
 * Instruments the entire click pipeline with latency breakdowns, accuracy
 * tracking, cache hit rates, and P50/P95 percentile calculations.
 *
 * Invariants:
 *   - Zero overhead on the click path (async recording, no blocking).
 *   - Rolling window of last 1000 clicks for bounded memory usage.
 *   - P50/P95 percentiles computed on demand (not per-click).
 * ========================================================================= */

'use strict';

const ROLLING_WINDOW = 1000;

/**
 * @typedef {object} ClickEvent
 * @property {number} timestamp
 * @property {string} target
 * @property {number} cx
 * @property {number} cy
 * @property {string} source - Resolution source (UIA, OCR, VISUAL_GROUNDER, CACHE, etc.)
 * @property {number} confidence
 * @property {boolean} cacheHit
 * @property {boolean} cacheFalseHit - True if cache hit led to a misclick
 * @property {boolean} success - True if interaction was successful
 * @property {boolean} firstAttempt - True if resolved and clicked on first try
 * @property {string} outcome - 'SUCCESS', 'MISCLICK', 'UNKNOWN_OUTCOME'
 * @property {number} retryCount
 * @property {number} positionDriftPx - Drift from previously cached position
 * @property {string|null} keyUsed - Gemini API key ID used (if any)
 * @property {number} resolverAgreement - Spatial agreement score 0-1
 * @property {object} latency - Latency breakdown
 * @property {number} latency.totalMs
 * @property {number} latency.fastClickMs
 * @property {number} latency.timeToTargetMs - Time to resolve target coordinates
 * @property {string|null} failureCategory - GROUNDING_ERROR, STALE_CACHE_ERROR, COORDINATE_DRIFT, GEMINI_ERROR, CONSENSUS_ERROR, EXECUTION_ERROR, UNKNOWN_ERROR
 * @property {object|null} uiaBounds - The bounding box reported by grounder
 * @property {object|null} safePoint - The computed safe (cx, cy) to click
 * @property {number|null} targetPositionX - Actual physical position X
 * @property {number|null} targetPositionY - Actual physical position Y
 * @property {string} targetPositionSource - "benchmark_ground_truth" or "unknown"
 * @property {number|null} xDrift - Precise delta in X
 * @property {number|null} yDrift - Precise delta in Y
 * @property {number} dpi - Display scaling factor
 * @property {object|null} windowBounds - Real-time foreground window bounds
 * @property {number} groundingToClickElapsedMs - Elapsed time from grounding to click
 * @property {string} driftCause - INACCURATE_BOUNDS, DPI_TRANSFORM, TARGET_MOVEMENT, SAFE_POINT_SELECTION, UNKNOWN
 */

class ClickMetrics {
  constructor(options = {}) {
    this.maxEvents = options.maxEvents || ROLLING_WINDOW;
    /** @type {ClickEvent[]} */
    this._events = [];
    this._totalClicks = 0;
  }

  /**
   * Records a click event with full latency and outcome breakdown.
   */
  recordClick(event) {
    const record = {
      timestamp: Date.now(),
      target: event.target || '',
      cx: event.cx || 0,
      cy: event.cy || 0,
      source: event.source || 'UNKNOWN',
      confidence: event.confidence || 0,
      cacheHit: Boolean(event.cacheHit),
      cacheFalseHit: Boolean(event.cacheFalseHit),
      success: event.outcome === 'SUCCESS',
      firstAttempt: event.retryCount === 0,
      outcome: event.outcome || 'UNKNOWN_OUTCOME',
      retryCount: event.retryCount || 0,
      positionDriftPx: event.positionDriftPx || 0,
      keyUsed: event.keyUsed || null,
      resolverAgreement: event.resolverAgreement || 0,
      latency: {
        totalMs: event.latency?.totalMs || 0,
        aiMs: event.latency?.aiMs || 0,
        fastClickMs: event.latency?.fastClickMs || 0,
        timeToTargetMs: event.latency?.timeToTargetMs || 0
      },
      failureCategory: event.failureCategory || null,
      uiaBounds: event.uiaBounds || null,
      safePoint: event.safePoint || null,
      targetPositionX: event.targetPositionX ?? null,
      targetPositionY: event.targetPositionY ?? null,
      targetPositionSource: event.targetPositionSource || 'unknown',
      xDrift: event.xDrift ?? null,
      yDrift: event.yDrift ?? null,
      dpi: event.dpi || 1.0,
      windowBounds: event.windowBounds || null,
      groundingToClickElapsedMs: event.groundingToClickElapsedMs || 0,
      driftCause: event.driftCause || 'UNKNOWN'
    };

    this._totalClicks++;
    this._events.push(record);
    if (this._events.length > this.maxEvents) {
      this._events.shift();
    }
  }

  /**
   * Computes percentile from sorted array of numbers.
   */
  _percentile(sorted, p) {
    if (sorted.length === 0) return 0;
    const idx = Math.ceil((p / 100) * sorted.length) - 1;
    return sorted[Math.max(0, idx)];
  }

  /**
   * Returns comprehensive click metrics report.
   */
  getReport() {
    const events = this._events;
    const n = events.length;

    if (n === 0) {
      return {
        totalClicks: 0,
        accuracy: { firstAttemptSuccessRate: 0, confirmedMisclickRate: 0, unknownOutcomeRate: 0, positionDriftP50: 0, positionDriftP95: 0 },
        latency: { totalP50: 0, totalP95: 0, timeToTargetP50: 0, timeToTargetP95: 0, aiP50: 0, fastClickP50: 0 },
        cache: { cacheHitRate: 0, cacheFalseHitRate: 0, cacheInvalidationRate: 0 },
        recentClicks: []
      };
    }

    // Compute latency percentiles
    const totalLatencies = events.map(e => e.latency.totalMs).sort((a, b) => a - b);
    const timeToTargetLatencies = events.map(e => e.latency.timeToTargetMs).sort((a, b) => a - b);
    const aiLatencies = events.filter(e => e.latency.aiMs > 0).map(e => e.latency.aiMs).sort((a, b) => a - b);
    const fastClickLatencies = events.map(e => e.latency.fastClickMs).sort((a, b) => a - b);
    const drifts = events.filter(e => e.positionDriftPx > 0).map(e => e.positionDriftPx).sort((a, b) => a - b);

    const firstAttemptSuccesses = events.filter(e => e.success && e.firstAttempt).length;
    const misclicks = events.filter(e => e.outcome === 'MISCLICK').length;
    const unknowns = events.filter(e => e.outcome === 'UNKNOWN_OUTCOME').length;

    const cacheHits = events.filter(e => e.cacheHit).length;
    const cacheFalseHits = events.filter(e => e.cacheFalseHit).length;
    const cacheInvalidations = events.filter(e => !e.cacheHit && e.retryCount > 0).length;

    // Failure categories breakdown
    const failureCategories = {
      GROUNDING_ERROR: events.filter(e => !e.success && e.failureCategory === 'GROUNDING_ERROR').length,
      STALE_CACHE_ERROR: events.filter(e => !e.success && e.failureCategory === 'STALE_CACHE_ERROR').length,
      COORDINATE_DRIFT: events.filter(e => !e.success && e.failureCategory === 'COORDINATE_DRIFT').length,
      GEMINI_ERROR: events.filter(e => !e.success && e.failureCategory === 'GEMINI_ERROR').length,
      CONSENSUS_ERROR: events.filter(e => !e.success && e.failureCategory === 'CONSENSUS_ERROR').length,
      EXECUTION_ERROR: events.filter(e => !e.success && e.failureCategory === 'EXECUTION_ERROR').length,
      UNKNOWN_ERROR: events.filter(e => !e.success && (!e.failureCategory || e.failureCategory === 'UNKNOWN_ERROR')).length
    };

    return {
      totalClicks: this._totalClicks,
      accuracy: {
        firstAttemptSuccessRate: Math.round((firstAttemptSuccesses / n) * 1000) / 10,
        confirmedMisclickRate: Math.round((misclicks / n) * 1000) / 10,
        unknownOutcomeRate: Math.round((unknowns / n) * 1000) / 10,
        positionDriftP50: this._percentile(drifts, 50),
        positionDriftP95: this._percentile(drifts, 95)
      },
      latency: {
        totalP50: this._percentile(totalLatencies, 50),
        totalP95: this._percentile(totalLatencies, 95),
        timeToTargetP50: this._percentile(timeToTargetLatencies, 50),
        timeToTargetP95: this._percentile(timeToTargetLatencies, 95),
        aiP50: this._percentile(aiLatencies, 50),
        fastClickP50: this._percentile(fastClickLatencies, 50)
      },
      cache: {
        cacheHitRate: Math.round((cacheHits / n) * 1000) / 10,
        cacheFalseHitRate: cacheHits > 0 ? Math.round((cacheFalseHits / cacheHits) * 1000) / 10 : 0,
        cacheInvalidationRate: Math.round((cacheInvalidations / n) * 1000) / 10
      },
      failures: failureCategories,
      recentClicks: events.slice(-10).map(e => ({
        target: e.target,
        outcome: e.outcome,
        latency: e.latency.totalMs,
        source: e.source
      }))
    };
  }

  /**
   * Exports all recorded events to a CSV string.
   */
  exportCsv() {
    if (this._events.length === 0) return '';
    const headers = [
      'timestamp', 'target', 'cx', 'cy', 'source', 'confidence',
      'cacheHit', 'cacheFalseHit', 'success', 'firstAttempt', 'outcome',
      'retryCount', 'positionDriftPx', 'keyUsed', 'resolverAgreement',
      'totalMs', 'aiMs', 'fastClickMs', 'timeToTargetMs', 'failureCategory',
      'uiaBounds_x', 'uiaBounds_y', 'uiaBounds_w', 'uiaBounds_h',
      'safePoint_x', 'safePoint_y', 'targetPositionX', 'targetPositionY', 'targetPositionSource',
      'xDrift', 'yDrift', 'dpi', 'windowBounds_x', 'windowBounds_y', 'windowBounds_w', 'windowBounds_h',
      'groundingToClickElapsedMs', 'driftCause'
    ];
    let csv = headers.join(',') + '\n';
    for (const e of this._events) {
      csv += [
        e.timestamp,
        `"${e.target.replace(/"/g, '""')}"`,
        e.cx, e.cy, e.source, e.confidence,
        e.cacheHit, e.cacheFalseHit, e.success, e.firstAttempt, e.outcome,
        e.retryCount, e.positionDriftPx, e.keyUsed || '', e.resolverAgreement,
        e.latency.totalMs, e.latency.aiMs, e.latency.fastClickMs, e.latency.timeToTargetMs,
        e.failureCategory || '',
        e.uiaBounds ? e.uiaBounds.x : '', e.uiaBounds ? e.uiaBounds.y : '', e.uiaBounds ? e.uiaBounds.w : '', e.uiaBounds ? e.uiaBounds.h : '',
        e.safePoint ? e.safePoint.cx : '', e.safePoint ? e.safePoint.cy : '',
        e.targetPositionX !== null ? e.targetPositionX : '',
        e.targetPositionY !== null ? e.targetPositionY : '',
        e.targetPositionSource,
        e.xDrift !== null ? e.xDrift : '',
        e.yDrift !== null ? e.yDrift : '',
        e.dpi,
        e.windowBounds ? e.windowBounds.x : '', e.windowBounds ? e.windowBounds.y : '', e.windowBounds ? e.windowBounds.w : '', e.windowBounds ? e.windowBounds.h : '',
        e.groundingToClickElapsedMs, e.driftCause
      ].join(',') + '\n';
    }
    return csv;
  }

  /**
   * Returns the last N click events for debugging.
   */
  getRecentClicks(n = 10) {
    return this._events.slice(-n);
  }

  /**
   * Returns a formatted diagnostic string for the last click.
   * Critical for debugging wrong-position clicks.
   */
  getLastClickDiagnostic() {
    const last = this._events[this._events.length - 1];
    if (!last) return 'No clicks recorded.';

    return [
      `[ClickDiagnostic]`,
      `  Target: "${last.target}"`,
      `  Coordinate: (${last.cx}, ${last.cy})`,
      `  Source: ${last.source}`,
      `  Confidence: ${last.confidence}`,
      `  CacheHit: ${last.cacheHit}`,
      `  Success: ${last.success}`,
      `  RetryCount: ${last.retryCount}`,
      `  KeyUsed: ${last.keyUsed || 'none'}`,
      `  Latency:`,
      `    Total:      ${last.latency.totalMs}ms`,
      `    Grounding:  ${last.latency.groundingMs}ms`,
      `    Gemini:     ${last.latency.geminiMs}ms`,
      `    Validation: ${last.latency.validationMs}ms`,
      `    Mouse:      ${last.latency.mouseMs}ms`,
      `    Click:      ${last.latency.clickMs}ms`,
      `  Age: ${Date.now() - last.timestamp}ms ago`
    ].join('\n');
  }

  /**
   * Resets all metrics.
   */
  reset() {
    this._events = [];
    this._totalClicks = 0;
    this._totalSuccesses = 0;
    this._totalRetries = 0;
    this._totalCacheHits = 0;
    this._totalGeminiCalls = 0;
  }
}

const defaultClickMetrics = new ClickMetrics();

module.exports = {
  ClickMetrics,
  defaultClickMetrics
};
