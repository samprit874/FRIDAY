/**
 * screen_radar.cjs
 * Multi-Monitor Geometry & Active Cursor Radar for FRIDAY.
 * 
 * Tracks mouse cursor position across multi-monitor displays, calculates
 * coordinate boundaries, and applies hysteresis debouncing to smoothly switch
 * screen capture streams without jitter or flickering.
 */

class ScreenRadar {
  constructor(options = {}) {
    this.switchThreshold = options.switchThreshold || 3;
    this.pendingTargetId = null;
    this.pendingCount = 0;
  }

  /**
   * Find the display containing the cursor coordinate, or the nearest display if outside.
   */
  getDisplayForCursor(displays, cursorPoint) {
    if (!displays || displays.length === 0) return null;
    if (!cursorPoint) return displays[0];

    const { x, y } = cursorPoint;

    // 1. Direct bounding box hit
    for (const d of displays) {
      const b = d.bounds;
      if (x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height) {
        return d;
      }
    }

    // 2. Nearest display by distance to bounding rectangle
    let closestDisplay = displays[0];
    let minDistance = Infinity;

    for (const d of displays) {
      const b = d.bounds;
      const dx = Math.max(b.x - x, 0, x - (b.x + b.width));
      const dy = Math.max(b.y - y, 0, y - (b.y + b.height));
      const dist = Math.sqrt(dx * dx + dy * dy);

      if (dist < minDistance) {
        minDistance = dist;
        closestDisplay = d;
      }
    }

    return closestDisplay;
  }

  /**
   * Determine whether to switch active capture display using hysteresis debouncing.
   */
  shouldSwitchDisplay(currentDisplayId, newDisplayId) {
    if (newDisplayId === currentDisplayId) {
      this.pendingTargetId = null;
      this.pendingCount = 0;
      return false;
    }

    if (newDisplayId === this.pendingTargetId) {
      this.pendingCount += 1;
      if (this.pendingCount >= this.switchThreshold) {
        this.pendingTargetId = null;
        this.pendingCount = 0;
        return true;
      }
      return false;
    }

    // New candidate display
    this.pendingTargetId = newDisplayId;
    this.pendingCount = 1;
    return false;
  }

  /**
   * Calculate 0.0 - 1.0 relative coordinates within target display bounds.
   */
  calculateNormalizedCoordinates(point, displayBounds) {
    if (!point || !displayBounds) return { x: 0, y: 0 };
    const relX = (point.x - displayBounds.x) / displayBounds.width;
    const relY = (point.y - displayBounds.y) / displayBounds.height;

    const clampedX = Math.max(0, Math.min(1, relX));
    const clampedY = Math.max(0, Math.min(1, relY));

    return {
      x: Math.round(clampedX * 1000) / 1000,
      y: Math.round(clampedY * 1000) / 1000
    };
  }
}

const defaultScreenRadar = new ScreenRadar();

module.exports = {
  ScreenRadar,
  defaultScreenRadar
};
