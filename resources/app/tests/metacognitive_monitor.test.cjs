'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  MetacognitiveMonitor,
  defaultMetacognitiveMonitor
} = require('../agent/verification/metacognitive_monitor.cjs');

test('MetacognitiveMonitor: Detects identical repeated failure loop', () => {
  const monitor = new MetacognitiveMonitor();

  const steps = [
    { tool: 'smart_click', params: { target: 'Submit' }, success: false },
    { tool: 'smart_click', params: { target: 'Submit' }, success: false },
    { tool: 'smart_click', params: { target: 'Submit' }, success: false }
  ];

  const loop = monitor.detectLoop(steps);
  assert.equal(loop.isLoop, true);
  assert.equal(loop.loopType, 'IDENTICAL_REPEATED_FAILURE');
  assert.match(loop.advice, /failed 3 consecutive times/);
});

test('MetacognitiveMonitor: Detects ping-pong alternating loop', () => {
  const monitor = new MetacognitiveMonitor();

  const steps = [
    { tool: 'window_manager', params: { action: 'focus' }, success: true },
    { tool: 'smart_click', params: { target: 'Next' }, success: false },
    { tool: 'window_manager', params: { action: 'focus' }, success: true },
    { tool: 'smart_click', params: { target: 'Next' }, success: false }
  ];

  const loop = monitor.detectLoop(steps);
  assert.equal(loop.isLoop, true);
  assert.equal(loop.loopType, 'PING_PONG_ALTERNATING_LOOP');
  assert.match(loop.advice, /ping-ponging/);
});

test('MetacognitiveMonitor: Computes dynamic confidence score', () => {
  const monitor = new MetacognitiveMonitor();

  // High confidence start
  const initial = monitor.assessConfidence({}, 1, 25);
  assert.ok(initial >= 0.8);

  // Lower confidence after failures
  const degraded = monitor.assessConfidence({ failureCount: 3, completedSteps: [{ success: false }, { success: false }] }, 10, 25);
  assert.ok(degraded < initial);

  // Confidence boosts with verified steps
  const recovered = monitor.assessConfidence({ failureCount: 0, completedSteps: [{ success: true }, { success: true }, { success: true }] }, 5, 25);
  assert.ok(recovered > degraded);
});

test('MetacognitiveMonitor: Enforces termination bounds', () => {
  const monitor = new MetacognitiveMonitor();

  // Normal progression
  const cont = monitor.assessTermination({ goal: 'test', scratchpad: {}, iterations: 5, maxIterations: 20 });
  assert.equal(cont.shouldTerminate, false);
  assert.equal(cont.verdict, 'CONTINUE');

  // Budget exhausted
  const budget = monitor.assessTermination({ goal: 'test', scratchpad: {}, iterations: 20, maxIterations: 20 });
  assert.equal(budget.shouldTerminate, true);
  assert.equal(budget.verdict, 'BUDGET_EXHAUSTED');

  // Fatal unachievable loop
  const fatalSteps = [
    { tool: 'smart_click', params: { target: 'LockedBtn' }, success: false },
    { tool: 'smart_click', params: { target: 'LockedBtn' }, success: false },
    { tool: 'smart_click', params: { target: 'LockedBtn' }, success: false }
  ];
  const unachievable = monitor.assessTermination({
    goal: 'Click locked button',
    scratchpad: { failureCount: 5, completedSteps: fatalSteps },
    iterations: 8,
    maxIterations: 25
  });
  assert.equal(unachievable.shouldTerminate, true);
  assert.equal(unachievable.verdict, 'GOAL_UNACHIEVABLE');
});
