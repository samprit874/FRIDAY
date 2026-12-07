/* ===========================================================================
 * FRIDAY 2.0 — World Model: UI Automation (UIA) Provider
 * ---------------------------------------------------------------------------
 * Primary Tier 1 grounding provider using native Windows UI Automation tree.
 * ========================================================================= */

'use strict';

const perceptionCap = require('../runtime/capabilities/perception.cjs');

class UiaProvider {
  constructor(cap = perceptionCap) {
    this.cap = cap;
  }

  /**
   * Searches UI Automation tree for target element in container.
   */
  async queryElement(target, container = null) {
    if (!target) return null;

    const res = await this.cap.queryUia(target, container);
    if (!res || !res.found) {
      return null;
    }

    return {
      grounded: true,
      source: 'UIA',
      target,
      container,
      cx: res.cx !== undefined ? res.cx : null,
      cy: res.cy !== undefined ? res.cy : null,
      bounds: res.bounds || null,
      pattern: Boolean(res.pattern)
    };
  }
}

module.exports = { UiaProvider };
