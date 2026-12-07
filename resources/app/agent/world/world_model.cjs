/* ===========================================================================
 * FRIDAY 2.0 — World Model: Desktop State Snapshot & Aggregator
 * ---------------------------------------------------------------------------
 * Aggregates physical desktop observations into structured, immutable,
 * sanitized snapshots for planning and post-action verification.
 * ========================================================================= */

'use strict';

const { EnvironmentState } = require('./environment_state.cjs');
const { OcrProvider } = require('./ocr_provider.cjs');
const { Grounder } = require('./grounder.cjs');
const { redactSecrets } = require('../../services/recovery_manager.cjs');

class WorldModel {
  constructor(options = {}) {
    this.env = options.envState || new EnvironmentState();
    this.ocr = options.ocrProvider || new OcrProvider();
    this.grounder = options.grounder || new Grounder({ envState: this.env, ocrProvider: this.ocr });
    this.lastSnapshot = null;
  }

  /**
   * Captures an immutable physical snapshot of the current desktop.
   */
  async captureSnapshot() {
    const timestamp = new Date().toISOString();
    const rawActive = await this.env.getActiveWindow();
    const activeWindow = rawActive ? {
      ...rawActive,
      title: typeof rawActive.title === 'string' ? redactSecrets(rawActive.title) : rawActive.title
    } : null;
    const visibleWindows = await this.env.listVisibleWindows();
    const ocrTokens = await this.ocr.scanTokens();

    const snapshot = {
      timestamp,
      activeWindow,
      visibleWindowsCount: visibleWindows.length,
      visibleWindows: visibleWindows.slice(0, 10), // Top 10 windows
      tokenCount: ocrTokens.length,
      ocrSample: ocrTokens.slice(0, 20).map(t => ({
        text: typeof t.text === 'string' ? redactSecrets(t.text) : t.text,
        cx: t.cx,
        cy: t.cy
      }))
    };

    this.lastSnapshot = Object.freeze(snapshot);
    return this.lastSnapshot;
  }

  /**
   * Grounds an element target using the internal Grounder.
   */
  async ground(target, options = {}) {
    return this.grounder.groundElement(target, options);
  }
}

module.exports = { WorldModel };
