const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { TaskSequenceEngine, splitCompoundCommand } = require('../resources/app/services/task_sequence_engine.cjs');

describe('TaskSequenceEngine', () => {
  it('executes a list of steps in strict sequential order', async () => {
    const executed = [];
    const engine = new TaskSequenceEngine({
      executor: async (step) => {
        executed.push(step);
        return { ok: true, step };
      }
    });

    const res = await engine.executeSequence([
      'open notepad',
      'type hello world',
      'save file'
    ]);

    assert.equal(res.success, true);
    assert.equal(res.completedSteps, 3);
    assert.deepEqual(executed, ['open notepad', 'type hello world', 'save file']);
    assert.equal(res.results.length, 3);
    assert.equal(res.results[0].status, 'completed');
  });

  it('handles step failure and continues when continueOnError is true', async () => {
    const executed = [];
    const engine = new TaskSequenceEngine({
      executor: async (step) => {
        executed.push(step);
        if (step === 'fail step') throw new Error('simulated failure');
        return { ok: true };
      }
    });

    const res = await engine.executeSequence(
      ['step 1', 'fail step', 'step 3'],
      { continueOnError: true }
    );

    assert.equal(res.completedSteps, 2);
    assert.equal(res.results[1].status, 'failed');
    assert.equal(res.results[2].status, 'completed');
  });

  it('stops immediately on step failure when continueOnError is false', async () => {
    const executed = [];
    const engine = new TaskSequenceEngine({
      executor: async (step) => {
        executed.push(step);
        if (step === 'fail step') throw new Error('simulated failure');
        return { ok: true };
      }
    });

    const res = await engine.executeSequence(
      ['step 1', 'fail step', 'step 3'],
      { continueOnError: false }
    );

    assert.equal(res.success, false);
    assert.equal(res.completedSteps, 1);
    assert.equal(res.results.length, 2);
    assert.deepEqual(executed, ['step 1', 'fail step']);
  });

  it('correctly splits compound commands into separate task steps', () => {
    assert.deepEqual(
      splitCompoundCommand('open spotify and play believer'),
      ['open spotify', 'play believer']
    );
    assert.deepEqual(
      splitCompoundCommand('open brave and open notepad'),
      ['open brave', 'open notepad']
    );
    assert.deepEqual(
      splitCompoundCommand('open notepad, type hello world and open chrome'),
      ['open notepad', 'type hello world', 'open chrome']
    );
    assert.deepEqual(
      splitCompoundCommand('play music and then open vscode'),
      ['play music', 'open vscode']
    );
  });

  it('dispatches native desktop steps quickly without timing out', async () => {
    const engine = new TaskSequenceEngine();
    // Native step resolution for notepad
    const res = await engine.dispatchNativeStep('open notepad');
    assert.equal(res.success, true);
    assert.ok(res.action === 'launch' || res.message.includes('Notepad'));
  });

  it('dispatches startup briefing step via dispatchNativeStep', async () => {
    const mockBriefingService = {
      generateBriefing: async ({ userName, force }) => ({
        success: true,
        spokenScript: `Good morning, ${userName}! Weather is nice.`,
        summary: 'Briefing summary card'
      })
    };
    const engine = new TaskSequenceEngine({
      startupBriefingService: mockBriefingService
    });

    const res = await engine.dispatchNativeStep('morning briefing');
    assert.equal(res.success, true);
    assert.equal(res.action, 'startup_briefing');
    assert.ok(res.message.includes('Good morning,'));
  });

  it('dispatches check discord messages command via dispatchNativeStep', async () => {
    const mockDiscordBridge = {
      getRecentMessages: async () => ({
        success: true,
        count: 1,
        messages: [{ author: 'Alex', channelName: 'general', content: 'Hello' }],
        summary: 'Found 1 recent Discord message from Alex in #general: "Hello"'
      })
    };
    const engine = new TaskSequenceEngine({
      discordBridge: mockDiscordBridge
    });

    const res = await engine.dispatchNativeStep('check discord messages');
    assert.equal(res.success, true);
    assert.equal(res.action, 'check_discord_messages');
    assert.ok(res.message.includes('Alex'));
  });
});
