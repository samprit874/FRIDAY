/* ===========================================================================
 * FRIDAY 2.0 — World Model: Target Coordinate Cache & Stability Tracking
 * ---------------------------------------------------------------------------
 * Provides temporal caching of grounded target coordinates to eliminate
 * redundant Gemini calls for stable UI elements. Includes hierarchical
 * cache trust (bypassing hashes for stable targets) and Target+Context
 * regional perceptual hashing for uncertain targets.
 * ========================================================================= */

'use strict';

const desktopCap = require('../runtime/capabilities/desktop.cjs');
const perceptionCap = require('../runtime/capabilities/perception.cjs');

// Configurable threshold for true perceptual hashing
const DHASH_THRESHOLD = 5;

function hammingDistance(hex1, hex2) {
  if (!hex1 || !hex2 || hex1.length !== 16 || hex2.length !== 16) return 64;
  let dist = 0;
  for (let i = 0; i < 16; i++) {
    const val = parseInt(hex1[i], 16) ^ parseInt(hex2[i], 16);
    let n = val;
    while (n > 0) {
      dist += n & 1;
      n >>= 1;
    }
  }
  return dist;
}

const DEFAULT_TTL_MS = 10_000;
const DEFAULT_MAX_ENTRIES = 200;

function normalizeTarget(target) {
  if (!target || typeof target !== 'string') return '';
  let s = target.trim().toLowerCase();
  s = s.replace(/^(click|tap|press|select|open|find|locate|go to|navigate to|hit)\s+/i, '');
  s = s.replace(/^(the|a|an)\s+/i, '');
  s = s.replace(/[.!?]+$/, '');
  s = s.replace(/\s+/g, ' ').trim();
  return s;
}

class TargetCache {
  constructor(options = {}) {
    this.ttlMs = options.ttlMs || DEFAULT_TTL_MS;
    this.maxEntries = options.maxEntries || DEFAULT_MAX_ENTRIES;

    /** @type {Map<string, object>} */
    this._cache = new Map();
    /** @type {Map<string, object>} */
    this._stability = new Map();

    this._hits = 0;
    this._misses = 0;
    this._screenState = { width: 1920, height: 1080, timestamp: Date.now() };
    this._refreshScreenState();
  }

  _refreshScreenState() {
    try {
      const res = desktopCap.getScreenResolution();
      this._screenState = { width: res.width, height: res.height, timestamp: Date.now() };
    } catch {
      this._screenState = { width: 1920, height: 1080, timestamp: Date.now() };
    }
  }

  _getStability(key) {
    if (!this._stability.has(key)) {
      this._stability.set(key, { hits: 0, falseHits: 0, totalDriftPx: 0 });
    }
    return this._stability.get(key);
  }

  /**
   * Updates the stability profile of a target based on click outcome.
   * @param {string} target
   * @param {string} outcome - 'SUCCESS' or 'MISCLICK'
   * @param {number} driftPx
   */
  updateOutcome(target, outcome, driftPx) {
    const key = normalizeTarget(target);
    if (!key) return;
    const stab = this._getStability(key);
    if (outcome === 'SUCCESS') stab.hits++;
    if (outcome === 'MISCLICK') stab.falseHits++;
    if (driftPx > 0) stab.totalDriftPx += driftPx;
  }

  /**
   * Retrieves a cached target lock if valid.
   * Uses Validation Tiers based on Cache Trust.
   * @param {string} target
   */
  async get(target) {
    const key = normalizeTarget(target);
    if (!key) return null;

    const lock = this._cache.get(key);
    if (!lock) {
      this._misses++;
      return null;
    }

    const currentRes = this._screenState;
    if (lock.screenState && (lock.screenState.width !== currentRes.width || lock.screenState.height !== currentRes.height)) {
      this._cache.delete(key);
      this._misses++;
      return null;
    }

    // Hard cache invalidation: Window-bounds changes
    if (lock.windowMetadata && lock.windowMetadata.hwnd) {
      const currentBounds = await perceptionCap.queryWindows('bounds', [lock.windowMetadata.hwnd]);
      if (currentBounds && lock.windowMetadata.bounds) {
        const lb = lock.windowMetadata.bounds;
        if (currentBounds.x !== lb.x || currentBounds.y !== lb.y || currentBounds.w !== lb.w || currentBounds.h !== lb.h) {
          this._cache.delete(key);
          this._misses++;
          return null; // Hard invalidation
        }
      }
    }

    const now = Date.now();
    const age = now - lock.createdAt;

    const stab = this._getStability(key);
    const totalAttempts = stab.hits + stab.falseHits;
    const falseHitRate = totalAttempts > 0 ? stab.falseHits / totalAttempts : 0;
    const avgDrift = stab.hits > 0 ? stab.totalDriftPx / stab.hits : 0;

    // TRUSTED PATH: Fresh cache or highly stable target
    const isHighlyStable = (stab.hits >= 3 && falseHitRate === 0 && avgDrift < 10);
    const isFresh = age < Math.min(2000, this.ttlMs); // Under 2 seconds is assumed fresh, but respect TTL

    if (isFresh || isHighlyStable) {
      this._hits++;
      return { ...lock, falseHitRisk: falseHitRate > 0 }; // Pass risk hint
    }

    // UNCERTAIN PATH: True Perceptual Region Hashing
    if (lock.contextBounds && lock.regionHash) {
      try {
        const currentHash = await desktopCap.capturePerceptualHash(
          lock.contextBounds.x, lock.contextBounds.y, lock.contextBounds.w, lock.contextBounds.h
        );
        if (currentHash && currentHash.startsWith('OK ')) {
          const hashHex = currentHash.substring(3).trim();
          const dist = hammingDistance(hashHex, lock.regionHash);
          if (dist <= DHASH_THRESHOLD) {
            lock.createdAt = Date.now(); // Refresh lock
            this._hits++;
            return { ...lock, falseHitRisk: falseHitRate > 0 };
          }
        }
      } catch (err) {
        // Hash failed, fall through to miss
      }
    }

    // Invalidate if hash mismatched or TTL expired
    if (age > this.ttlMs) {
      this._cache.delete(key);
    }
    this._misses++;
    return null;
  }

  /**
   * Stores a grounding result in the cache asynchronously (computes hash).
   */
  async set(target, result) {
    if (!target || !result || result.cx === undefined || result.cy === undefined) return;

    const key = normalizeTarget(target);
    if (!key) return;

    if (result.cx < 0 || result.cy < 0 || result.cx >= this._screenState.width || result.cy >= this._screenState.height) {
      return; // out of bounds
    }

    if (this._cache.size >= this.maxEntries) {
      const oldest = this._cache.keys().next().value;
      this._cache.delete(oldest);
    }

    const now = Date.now();
    if (now - this._screenState.timestamp > 1000) {
      this._refreshScreenState();
    }

    let regionHash = null;
    let contextBounds = null;

    if (result.bounds) {
      const pad = 50; // Target + Context padding
      contextBounds = {
        x: Math.max(0, result.bounds.x - pad),
        y: Math.max(0, Math.floor(result.bounds.y) - pad),
        w: Math.min(this._screenState.width - result.bounds.x, Math.floor(result.bounds.w) + pad * 2),
        h: Math.min(this._screenState.height - result.bounds.y, Math.floor(result.bounds.h) + pad * 2)
      };
      
      try {
        const hashResult = await desktopCap.capturePerceptualHash(
          contextBounds.x, contextBounds.y, contextBounds.w, contextBounds.h
        );
        if (hashResult && hashResult.startsWith('OK ')) {
          regionHash = hashResult.substring(3).trim();
        }
      } catch (err) {
        // Ignore hash failures
      }
    }
    
    let windowMetadata = null;
    if (result.window && result.window.hwnd) {
      windowMetadata = { hwnd: result.window.hwnd, bounds: result.window.bounds };
    }

    const lock = {
      target,
      normalizedTarget: key,
      cx: result.cx,
      cy: result.cy,
      bounds: result.bounds || null,
      contextBounds,
      regionHash,
      confidence: result.confidence || 0.8,
      createdAt: now,
      source: result.source || 'UNKNOWN',
      tier: result.tier || 0,
      windowMetadata,
      screenState: { ...this._screenState }
    };

    this._cache.set(key, lock);
  }

  invalidate(target) {
    const key = normalizeTarget(target);
    if (key) this._cache.delete(key);
  }

  invalidateAll() {
    this._cache.clear();
    this._refreshScreenState();
  }

  getStats() {
    const total = this._hits + this._misses;
    return {
      entries: this._cache.size,
      hits: this._hits,
      misses: this._misses,
      hitRate: total > 0 ? Math.round((this._hits / total) * 1000) / 10 : 0
    };
  }

  get size() {
    return this._cache.size;
  }
}

const defaultTargetCache = new TargetCache();

module.exports = {
  TargetCache,
  defaultTargetCache,
  normalizeTarget
};
