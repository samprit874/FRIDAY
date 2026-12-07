/* ===========================================================================
 * FRIDAY 2.0 — Unit Test: Multimodal Visual Grounder (Tier 4)
 * ========================================================================= */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.FRIDAY_RUNTIME = 'v2';

const {
  VisualGrounder,
  getScreenResolution
} = require('../agent/world/visual_grounder.cjs');

test('VisualGrounder: getScreenResolution returns valid dimensions', () => {
  const res = getScreenResolution();
  assert.ok(res.width > 0);
  assert.ok(res.height > 0);
});

test('VisualGrounder: Translates normalized coordinates into physical screen pixels', async () => {
  const mockGeminiPool = {
    generateContent: async (params) => {
      // Mock response finding an element at 20%-40% X and 30%-50% Y
      return {
        text: JSON.stringify({
          found: true,
          box_2d: [300, 200, 500, 400], // ymin, xmin, ymax, xmax
          label: 'Spotify Play Button',
          confidence: 0.95
        }),
        model: 'gemini-2.5-flash',
        keyId: 'AIzaSy...0001'
      };
    }
  };

  const grounder = new VisualGrounder({
    geminiPool: mockGeminiPool,
    screenResolution: { width: 1000, height: 1000 },
    logger: { log: () => {}, warn: () => {} }
  });

  const result = await grounder.groundVisual('play button', {
    screenshotBase64: 'mock_base64_payload'
  });

  assert.equal(result.grounded, true);
  assert.equal(result.tier, 4);
  assert.equal(result.source, 'VISUAL_GROUNDER');
  assert.equal(result.cx, 300); // (200 + 400) / 2 = 300
  assert.equal(result.cy, 400); // (300 + 500) / 2 = 400
  assert.equal(result.bounds.w, 200);
  assert.equal(result.bounds.h, 200);
  assert.equal(result.confidence, 0.95);
});

test('VisualGrounder: Returns grounded=false when element is not visible', async () => {
  const mockGeminiPool = {
    generateContent: async () => ({
      text: JSON.stringify({
        found: false
      }),
      model: 'gemini-2.5-flash',
      keyId: 'AIzaSy...0001'
    })
  };

  const grounder = new VisualGrounder({
    geminiPool: mockGeminiPool,
    logger: { log: () => {}, warn: () => {} }
  });

  const result = await grounder.groundVisual('nonexistent widget', {
    screenshotBase64: 'mock_base64'
  });

  assert.equal(result.grounded, false);
  assert.match(result.reason, /not visually identified/);
});
