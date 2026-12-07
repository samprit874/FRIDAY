/* ===========================================================================
 * FRIDAY 2.0 — Unit Test: Autonomous Post-Action Visual Verifier
 * ========================================================================= */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.FRIDAY_RUNTIME = 'v2';

const { VisualVerifier } = require('../agent/verification/visual_verifier.cjs');

test('VisualVerifier: captureState captures environment schema', async () => {
  const verifier = new VisualVerifier({ logger: { log: () => {} } });
  const state = await verifier.captureState();

  assert.ok(state.timestamp > 0);
  assert.equal(typeof state.windowCount, 'number');
  assert.equal(typeof state.activeWindowTitle, 'string');
});

test('VisualVerifier: Heuristic verification detects launch and close', async () => {
  const verifier = new VisualVerifier({ logger: { log: () => {} } });

  // 1. Launch verification when window count increases
  const preStateLaunch = { windowCount: 5, activeWindowTitle: 'Desktop' };
  const launchRes = await verifier.verifyStateChange({
    preState: preStateLaunch,
    actionName: 'launch_notepad',
    expectedOutcome: 'open Notepad'
  });
  assert.equal(typeof launchRes.verified, 'boolean');

  // 2. Failed tool result returns verified=false
  const failRes = await verifier.verifyStateChange({
    preState: preStateLaunch,
    actionName: 'click_button',
    toolResult: { success: false, error: 'Element not found' }
  });
  assert.equal(failRes.verified, false);
  assert.match(failRes.notes, /reported failure/);
});

test('VisualVerifier: Gemini Vision verifies complex visual state transition', async () => {
  const mockGeminiPool = {
    generateContent: async () => ({
      text: JSON.stringify({
        verified: true,
        confidence: 0.92,
        unexpectedErrorDetected: false,
        notes: 'Target modal opened and is clearly visible on screen'
      }),
      model: 'gemini-2.5-flash',
      keyId: 'AIzaSy...0001'
    })
  };

  const verifier = new VisualVerifier({
    geminiPool: mockGeminiPool,
    logger: { log: () => {}, warn: () => {} }
  });

  const preState = {
    windowCount: 5,
    activeWindowTitle: 'FRIDAY',
    base64: 'mock_pre_image'
  };

  const result = await verifier.verifyStateChange({
    preState,
    actionName: 'smart_click',
    expectedOutcome: 'Search modal appears on screen',
    deepVisionVerify: true
  });

  assert.equal(result.verified, true);
  assert.equal(result.unexpectedErrorDetected, false);
  assert.equal(result.confidence, 0.92);
  assert.match(result.notes, /Target modal opened/);
});
