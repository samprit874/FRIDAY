const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const { ScreenRadar } = require('../resources/app/services/screen_radar.cjs');

describe('Task 4: Multi-Monitor Geometry & Active Cursor Radar', () => {
  const displays = [
    {
      id: 1,
      bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      scaleFactor: 1.0,
      isPrimary: true
    },
    {
      id: 2,
      bounds: { x: 1920, y: 0, width: 2560, height: 1440 },
      scaleFactor: 1.25,
      isPrimary: false
    }
  ];

  test('getDisplayForCursor detects primary monitor when cursor is in primary bounds', () => {
    const radar = new ScreenRadar();
    const target = radar.getDisplayForCursor(displays, { x: 500, y: 400 });
    assert.equal(target.id, 1);
    assert.equal(target.isPrimary, true);
  });

  test('getDisplayForCursor detects secondary monitor when cursor moves across boundary', () => {
    const radar = new ScreenRadar();
    const target = radar.getDisplayForCursor(displays, { x: 2200, y: 800 });
    assert.equal(target.id, 2);
    assert.equal(target.isPrimary, false);
  });

  test('getDisplayForCursor clamps to nearest monitor if cursor is outside all bounds', () => {
    const radar = new ScreenRadar();
    const target = radar.getDisplayForCursor(displays, { x: -100, y: 500 });
    assert.equal(target.id, 1);
  });

  test('shouldSwitchDisplay applies hysteresis debounce to prevent capture flickering', () => {
    const radar = new ScreenRadar({ switchThreshold: 3 });
    // First observation of display 2: should NOT switch immediately
    assert.equal(radar.shouldSwitchDisplay(1, 2), false);
    // Second observation of display 2: still debouncing
    assert.equal(radar.shouldSwitchDisplay(1, 2), false);
    // Third observation: threshold reached, should switch!
    assert.equal(radar.shouldSwitchDisplay(1, 2), true);

    // Once switched, staying on display 2 does not switch
    assert.equal(radar.shouldSwitchDisplay(2, 2), false);
  });

  test('calculateNormalizedCoordinates calculates normalized 0-1 values within monitor', () => {
    const radar = new ScreenRadar();
    const norm = radar.calculateNormalizedCoordinates(
      { x: 960, y: 540 },
      { x: 0, y: 0, width: 1920, height: 1080 }
    );
    assert.equal(norm.x, 0.5);
    assert.equal(norm.y, 0.5);

    const norm2 = radar.calculateNormalizedCoordinates(
      { x: 3200, y: 720 },
      { x: 1920, y: 0, width: 2560, height: 1440 }
    );
    assert.equal(norm2.x, 0.5);
    assert.equal(norm2.y, 0.5);
  });
});
