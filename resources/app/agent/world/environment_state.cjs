/* ===========================================================================
 * FRIDAY 2.0 — World Model: Environment State Provider
 * ---------------------------------------------------------------------------
 * Grounding provider for desktop geometry, top-level application windows,
 * and active foreground window state.
 * ========================================================================= */

'use strict';

const perceptionCap = require('../runtime/capabilities/perception.cjs');
const { redactSecrets } = require('../../services/recovery_manager.cjs');

class EnvironmentState {
  constructor(cap = perceptionCap) {
    this.cap = cap;
  }

  /**
   * Retrieves list of visible application windows.
   */
  async listVisibleWindows() {
    const rawWindows = await this.cap.queryWindows('list');
    const filtered = [];

    for (const w of rawWindows) {
      // Filter out minimized or empty-titled background windows
      if (w.minimized) continue;
      if (!w.title || w.title.trim().length === 0) continue;
      // Filter out off-screen coordinates (e.g. -32000)
      if (w.x <= -10000 || w.y <= -10000) continue;

      filtered.push({
        hwnd: w.hwnd,
        title: redactSecrets(w.title),
        process: w.process,
        pid: w.pid,
        bounds: {
          x: w.x,
          y: w.y,
          w: w.w,
          h: w.h
        },
        maximized: Boolean(w.maximized)
      });
    }

    return filtered;
  }

  /**
   * Identifies the current active foreground window.
   */
  async getActiveWindow() {
    const visible = await this.listVisibleWindows();
    if (visible.length === 0) return null;
    // FastWindow orders foreground / top Z-order first
    return visible[0];
  }

  /**
   * Finds a window matching title regex or process name.
   */
  async findWindow(query) {
    const windows = await this.listVisibleWindows();
    if (!query) return null;

    const regex = query instanceof RegExp ? query : new RegExp(String(query).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');

    for (const w of windows) {
      if (regex.test(w.title) || regex.test(w.process)) {
        return w;
      }
    }
    return null;
  }
}

module.exports = { EnvironmentState };
