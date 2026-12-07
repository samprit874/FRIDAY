/* ===========================================================================
 * FRIDAY 2.0 — Hybrid Gemini Agent Routing Test Suite
 * Tests for Gemini 3.1 Pro (Heavy) vs Gemini 3.8 Flash (Fast),
 * Structured 0-10 Complexity Scoring, Overrides, Escalation & Delegation.
 * ========================================================================= */

'use strict';

process.env.FRIDAY_RUNTIME = 'v2';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  HybridModelRouter,
  defaultModelRouter,
  MODELS,
  AstraAgentLoop,
  defaultEventBus,
  AGENT_EVENTS
} = require('../agent/index.cjs');

test('HybridModelRouter: Light tasks reliably route to Gemini 3.8 Flash (Score 0-3)', () => {
  const router = new HybridModelRouter();

  const flashCases = [
    { prompt: 'Hello', maxScore: 2 },
    { prompt: 'What is 2 + 2?', maxScore: 2 },
    { prompt: 'Explain DNS.', maxScore: 3 },
    { prompt: 'Rename this variable from foo to bar.', maxScore: 3 },
    { prompt: 'Summarize this file.', maxScore: 4 },
    { prompt: 'What is the current CPU usage?', maxScore: 3 },
    { prompt: 'Format this JSON object.', maxScore: 3 }
  ];

  for (const { prompt, maxScore } of flashCases) {
    const assessment = router.assessTask(prompt);
    assert.equal(
      assessment.recommended_model,
      MODELS.FAST,
      `Prompt "${prompt}" should route to Fast model (${MODELS.FAST}) but got ${assessment.recommended_model}`
    );
    assert.equal(assessment.model_mode, 'FAST');
    assert(
      assessment.complexity <= maxScore,
      `Prompt "${prompt}" expected score <= ${maxScore}, got ${assessment.complexity}`
    );
  }
});

test('HybridModelRouter: Heavy tasks reliably route to Gemini 3.1 Pro (Score 7-10)', () => {
  const router = new HybridModelRouter();

  const proCases = [
    'Refactor this entire backend, find architectural problems, update affected files, test everything and fix any errors.',
    'Find and fix the race condition in the async ledger.',
    'Analyze the architecture and redesign it across all files in the project.',
    'Implement this feature across the entire repository with multi-file modifications.',
    'Debug these interacting services and investigate the memory leak root cause.',
    'Plan, code, run tests and fix any failures in the database migration pipeline.'
  ];

  for (const prompt of proCases) {
    const assessment = router.assessTask(prompt);
    assert.equal(
      assessment.recommended_model,
      MODELS.HEAVY,
      `Prompt "${prompt}" should route to Heavy model (${MODELS.HEAVY}) but got ${assessment.recommended_model}`
    );
    assert.equal(assessment.model_mode, 'HEAVY');
    assert(
      assessment.complexity >= 7,
      `Prompt "${prompt}" expected complexity >= 7, got ${assessment.complexity}`
    );
    assert.equal(assessment.reasoning_required, true);
  }
});

test('HybridModelRouter: Explicit command overrides take strict precedence', () => {
  const router = new HybridModelRouter();

  // /fast override on a complex task
  const fastOverride = router.assessTask('/fast Refactor the entire architecture and fix all race conditions');
  assert.equal(fastOverride.recommended_model, MODELS.FAST);
  assert.equal(fastOverride.model_mode, 'FAST');
  assert.equal(fastOverride.override_applied, 'fast');
  assert(!fastOverride.clean_goal.startsWith('/fast'));

  // /heavy override on a trivial greeting
  const heavyOverride = router.assessTask('/heavy hello world');
  assert.equal(heavyOverride.recommended_model, MODELS.HEAVY);
  assert.equal(heavyOverride.model_mode, 'HEAVY');
  assert.equal(heavyOverride.override_applied, 'heavy');
  assert(!heavyOverride.clean_goal.startsWith('/heavy'));

  // /auto override strips prefix and assesses normally
  const autoOverride = router.assessTask('/auto Format this document');
  assert.equal(autoOverride.recommended_model, MODELS.FAST);
  assert(!autoOverride.clean_goal.startsWith('/auto'));
});

test('HybridModelRouter: Natural-language overrides take precedence', () => {
  const router = new HybridModelRouter();

  // Natural language asking for strongest model on a simple task
  const res1 = router.assessTask('Explain DNS. Use the strongest model for this.');
  assert.equal(res1.recommended_model, MODELS.HEAVY);
  assert.equal(res1.model_mode, 'HEAVY');

  // Natural language asking for quick mode on a coding task
  const res2 = router.assessTask('Write a quick script to list files. Do this quickly.');
  assert.equal(res2.recommended_model, MODELS.FAST);
  assert.equal(res2.model_mode, 'FAST');
});

test('HybridModelRouter: Dynamic escalation evaluation', () => {
  const router = new HybridModelRouter();

  // Normal success: should not escalate
  const normal = router.shouldEscalate({ failureCount: 0, isLoop: false });
  assert.equal(normal.shouldEscalate, false);

  // Repeated failures: should escalate
  const failureEscalation = router.shouldEscalate({ failureCount: 2 });
  assert.equal(failureEscalation.shouldEscalate, true);
  assert(failureEscalation.reason.includes('Repeated step failures'));

  // Metacognitive loop: should escalate
  const loopEscalation = router.shouldEscalate({ isLoop: true });
  assert.equal(loopEscalation.shouldEscalate, true);
  assert(loopEscalation.reason.includes('loop'));

  // Runtime error: should escalate
  const errorEscalation = router.shouldEscalate({ recentError: 'TypeError: Cannot read properties of undefined' });
  assert.equal(errorEscalation.shouldEscalate, true);
  assert(errorEscalation.reason.includes('Code or runtime fault'));
});

test('HybridModelRouter: Subtask delegation to Fast mode', () => {
  const router = new HybridModelRouter();

  // Leaf formatting and printing: can delegate
  assert.equal(router.canDelegateToFast('Format output as markdown table'), true);
  assert.equal(router.canDelegateToFast('Summarize the above 10 lines'), true);
  assert.equal(router.canDelegateToFast('Print status report'), true);

  // Architectural, debugging, or high-risk: cannot delegate
  assert.equal(router.canDelegateToFast('Refactor backend authentication module'), false);
  assert.equal(router.canDelegateToFast('Debug race condition'), false);
  assert.equal(router.canDelegateToFast('Format disk drive', { riskLevel: 'critical' }), false);
});

test('AstraAgentLoop: Hybrid routing and dynamic escalation preserves context', async () => {
  let modelRoutedEvent = null;
  let modelEscalatedEvent = null;

  const unsubscribeRouted = defaultEventBus.on(AGENT_EVENTS.MODEL_ROUTED, (evt) => {
    modelRoutedEvent = evt;
  });
  const unsubscribeEscalated = defaultEventBus.on(AGENT_EVENTS.MODEL_ESCALATED, (evt) => {
    modelEscalatedEvent = evt;
  });

  // Mock gemini pool that simulates:
  // Step 1: fails with a syntax error (triggering escalation)
  // Step 2: finishes successfully after escalation
  let callCount = 0;
  const modelsUsed = [];

  const mockPool = {
    generateContent: async (params) => {
      callCount++;
      modelsUsed.push(params.model);

      if (callCount === 1) {
        // First step under Fast model executes a tool that fails
        return {
          text: JSON.stringify({
            thought: 'Testing lightweight action',
            action: 'TOOL',
            tool: 'file_slice',
            parameters: { filePath: 'nonexistent_test_file_404.txt' },
            expectedOutcome: 'File contents should be read'
          })
        };
      } else {
        // Second step after escalation to Pro succeeds
        return {
          text: JSON.stringify({
            thought: 'Recovered under Pro reasoning',
            action: 'FINISH',
            tool: 'finish',
            summary: 'Task completed successfully after Pro escalation.'
          })
        };
      }
    }
  };

  const loop = new AstraAgentLoop({
    geminiPool: mockPool,
    maxIterations: 5
  });

  const res = await loop.runTask('Simple calculation task');

  assert.equal(res.success, true);
  assert(modelsUsed.length >= 2);
  // Initial call used FAST model
  assert.equal(modelsUsed[0], MODELS.FAST);
  // Escalated call used HEAVY model
  assert.equal(modelsUsed[1], MODELS.HEAVY);

  // Verify events emitted
  assert(modelRoutedEvent !== null);
  assert.equal(modelRoutedEvent.modelMode, 'FAST');
  assert(modelEscalatedEvent !== null);
  assert.equal(modelEscalatedEvent.toModel, MODELS.HEAVY);

  // Verify iterations and total steps preserved across escalation
  assert(res.totalSteps >= 2);

  unsubscribeRouted();
  unsubscribeEscalated();
});
