const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const { WorkPaceEngine, WORK_MODES } = require('../resources/app/services/work_pace_engine.cjs');

describe('Task 5: Contextual Mood & Adaptive Work Pace Engine', () => {
  const engine = new WorkPaceEngine();

  test('WORK_MODES enum defines deep_work, focus_dnd, relaxed, casual', () => {
    assert.equal(WORK_MODES.DEEP_WORK, 'deep_work');
    assert.equal(WORK_MODES.FOCUS_DND, 'focus_dnd');
    assert.equal(WORK_MODES.RELAXED, 'relaxed');
    assert.equal(WORK_MODES.CASUAL, 'casual');
  });

  test('classifyWorkMode categorizes IDEs and Terminals as deep_work', () => {
    assert.equal(engine.classifyWorkMode('code.exe', 'server.cjs - FRIDAY - Visual Studio Code'), WORK_MODES.DEEP_WORK);
    assert.equal(engine.classifyWorkMode('Antigravity.exe', 'FRIDAY - Antigravity IDE'), WORK_MODES.DEEP_WORK);
    assert.equal(engine.classifyWorkMode('WindowsTerminal.exe', 'PowerShell'), WORK_MODES.DEEP_WORK);
    assert.equal(engine.classifyWorkMode('cursor.exe', 'main.py - Cursor'), WORK_MODES.DEEP_WORK);
  });

  test('classifyWorkMode categorizes browsers and media as relaxed or casual', () => {
    assert.equal(engine.classifyWorkMode('chrome.exe', 'YouTube - Relaxing Music'), WORK_MODES.RELAXED);
    assert.equal(engine.classifyWorkMode('spotify.exe', 'Spotify Free'), WORK_MODES.RELAXED);
    assert.equal(engine.classifyWorkMode('explorer.exe', 'Downloads'), WORK_MODES.CASUAL);
  });

  test('getSpeechConstraints enforces 1-sentence brevity in deep_work mode', () => {
    const deepConstraints = engine.getSpeechConstraints(WORK_MODES.DEEP_WORK);
    assert.equal(deepConstraints.maxSentences, 1);
    assert.equal(deepConstraints.allowFillers, false);
    assert.equal(deepConstraints.themeTone, 'focus_cyan');

    const relaxedConstraints = engine.getSpeechConstraints(WORK_MODES.RELAXED);
    assert.equal(relaxedConstraints.maxSentences, 3);
    assert.equal(relaxedConstraints.allowFillers, true);
  });

  test('formatResponse truncates conversational filler in deep_work mode', () => {
    const wordyText = "Sure thing, Sam! I'll take care of that right away. Tests failed in line 35 of dev_bridge.test.cjs due to an assertion error. Let me know if you want me to fix it!";
    const formatted = engine.formatResponse(wordyText, WORK_MODES.DEEP_WORK);
    
    // In deep work, must be exactly 1 crisp technical sentence without "Sure thing" or "Let me know"
    assert.equal(formatted.includes('Sure thing'), false);
    assert.equal(formatted.includes('Let me know'), false);
    assert.match(formatted, /Tests failed in line 35/i);
    // Must be bounded to 1 sentence
    assert.equal(formatted.split(/(?<=[.!?])\s+/).length, 1);
  });
});
