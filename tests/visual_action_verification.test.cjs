const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { TaskSequenceEngine } = require('../resources/app/services/task_sequence_engine.cjs');
const guiEngine = require('../resources/app/services/gui_automation_engine.cjs');

describe('Visual Action Verification Engine', () => {
  it('gui_automation_engine defines verifyWindowFocus method', () => {
    assert.equal(typeof guiEngine.verifyWindowFocus, 'function', 'guiEngine must export verifyWindowFocus');
  });

  it('verifyWindowFocus resolves true for open windows or falls back gracefully', async () => {
    const res = await guiEngine.verifyWindowFocus('Antigravity', 1000);
    assert.equal(typeof res, 'object');
    assert.ok('verified' in res);
  });

  it('TaskSequenceEngine tracks target application across sequence steps', async () => {
    const actions = [];
    const engine = new TaskSequenceEngine({
      executor: async (step) => {
        actions.push(step);
        return { success: true };
      }
    });

    await engine.executeSequence(['open notepad', 'type hello world']);
    assert.equal(engine.lastTargetApp, 'notepad', 'Engine must track lastTargetApp as notepad');
  });

  it('TaskSequenceEngine verifies focus before executing type step', async () => {
    let focusVerified = false;
    let typed = false;

    const engine = new TaskSequenceEngine();
    // Mock guiEngine hooks for isolated testing
    const originalVerify = guiEngine.verifyWindowFocus;
    const originalType = guiEngine.typeText;

    guiEngine.verifyWindowFocus = async (app) => {
      focusVerified = true;
      return { verified: true, app };
    };
    guiEngine.typeText = async (text) => {
      typed = true;
      return { success: true };
    };

    try {
      engine.lastTargetApp = 'notepad';
      const res = await engine.dispatchNativeStep('type test verification');
      assert.equal(res.success, true);
      assert.equal(focusVerified, true, 'Must verify focus before typing');
      assert.equal(typed, true, 'Must type text');
    } finally {
      guiEngine.verifyWindowFocus = originalVerify;
      guiEngine.typeText = originalType;
    }
  });
});
