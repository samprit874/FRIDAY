'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { execSync } = require('node:child_process');
const { defaultTaskSequenceEngine, splitCompoundCommand } = require('../resources/app/services/task_sequence_engine.cjs');
const notepadService = require('../resources/app/services/notepad_service.cjs');

function getRunningNotepadCount() {
  try {
    const out = execSync('powershell.exe -NoProfile -Command "(Get-Process notepad -ErrorAction SilentlyContinue).Count"').toString().trim();
    return parseInt(out || '0', 10);
  } catch {
    return 0;
  }
}

describe('E2E Notepad "open notepad and type hello from suzi" Verification', () => {
  before(() => {
    try {
      execSync('powershell.exe -NoProfile -Command "Get-Process notepad -ErrorAction SilentlyContinue | Stop-Process -Force"');
    } catch (_) {}
  });

  it('correctly parses user command "open notepad and type hello from suzi"', () => {
    const steps = splitCompoundCommand('open notepad and type hello from suzi');
    assert.deepEqual(steps, ['open notepad', 'type hello from suzi']);
  });

  it('TaskSequenceEngine executes open and typing sequence without auto-closing Notepad', async () => {
    const res = await defaultTaskSequenceEngine.executeSequence([
      'open notepad',
      'type hello from suzi'
    ]);

    assert.equal(res.success, true, 'Task sequence must succeed');
    assert.equal(res.completedSteps, 2, 'Both steps must complete');
    assert.equal(res.results[0].status, 'completed');
    assert.equal(res.results[1].status, 'completed');

    // Wait a brief moment to ensure Notepad is not auto-closed by any background hook
    await new Promise(r => setTimeout(r, 1000));

    // Verify Notepad process is running and alive
    const count = getRunningNotepadCount();
    assert.ok(count > 0, `Notepad must remain open and running (found ${count} processes)`);
  });

  it('rejects duplicate concurrent sequence within cooldown', async () => {
    // Fire first sequence, then immediately fire duplicate sequence
    const p1 = defaultTaskSequenceEngine.executeSequence(['open notepad', 'type test duplicate']);
    const p2 = await defaultTaskSequenceEngine.executeSequence(['open notepad', 'type test duplicate']);
    await p1;
    assert.equal(p2.debounced, true, 'Immediate duplicate sequence must be safely debounced');
  });

  it('notepadService directly opens and types "hello from suzi" cleanly', async () => {
    const res = await notepadService.openAndType('hello from suzi fresh code');
    assert.equal(res.success, true);
    assert.ok(res.message.includes('hello from suzi fresh code'));

    const count = getRunningNotepadCount();
    assert.ok(count > 0, 'Notepad must stay open after direct service call');
  });
});
