'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  SpeculativeRolloutEngine,
  defaultSpeculativeRollout
} = require('../agent/verification/speculative_rollout.cjs');
const { AsyncToolRegistry } = require('../agent/runtime/async_tool_registry.cjs');

test('SpeculativeRollout: Generates candidates using heavy Gemini 2.5 Pro reasoning', async () => {
  let capturedTier = null;
  let capturedForceHeavy = null;

  const mockPool = {
    generateContent: async (opts) => {
      capturedTier = opts.reasoningTier;
      capturedForceHeavy = opts.forceHeavy;
      return {
        text: JSON.stringify({
          candidates: [
            {
              strategyName: 'OCR Text Click',
              tool: 'smart_click',
              parameters: { target: 'Submit' },
              expectedOutcome: 'Form submitted'
            },
            {
              strategyName: 'Keyboard Enter',
              tool: 'desktop_action',
              parameters: { action: 'hotkey', target: 'enter' },
              expectedOutcome: 'Form submitted via keyboard'
            }
          ]
        })
      };
    }
  };

  const engine = new SpeculativeRolloutEngine({ geminiPool: mockPool });
  const candidates = await engine.generateCandidates({
    goal: 'Submit the registration form',
    scratchpad: {},
    envContext: { openWindows: 'RegistrationApp' },
    availableTools: [{ name: 'smart_click' }, { name: 'desktop_action' }]
  });

  assert.equal(candidates.length, 2);
  assert.equal(candidates[0].strategyName, 'OCR Text Click');
  assert.equal(capturedForceHeavy, true, 'Rollout generation must enforce heavy reasoning');
});

test('SpeculativeRollout: Scores and ranks candidates by feasibility and context match', () => {
  const customRegistry = new AsyncToolRegistry(); // Contains inspect_screen, desktop_action, wait_condition
  const engine = new SpeculativeRolloutEngine({ toolRegistry: customRegistry });

  const candidates = [
    {
      strategyName: 'Nonexistent Tool Action',
      tool: 'completely_fake_tool_xyz',
      parameters: { x: 10 }
    },
    {
      strategyName: 'Safe Inspection',
      tool: 'inspect_screen',
      parameters: { mode: 'windows' }
    },
    {
      strategyName: 'Context Window Focus',
      tool: 'desktop_action',
      parameters: { action: 'focus', target: 'Calculator' }
    }
  ];

  const envContext = { openWindows: 'Calculator ("Calculator"), Notepad' };
  const scored = engine.scoreCandidates(candidates, envContext);

  assert.equal(scored.length, 3);
  // Context match + safe inspection should score higher than nonexistent tool
  assert.ok(scored[0].speculativeScore > scored[2].speculativeScore);
  assert.equal(scored[2].tool, 'completely_fake_tool_xyz');
  assert.ok(scored[2].speculativeScore < 0.4);
});

test('SpeculativeRollout: Fallback generates deterministic candidate branches when LLM unavailable', async () => {
  const failingPool = {
    generateContent: async () => {
      throw new Error('Network timeout');
    }
  };

  const engine = new SpeculativeRolloutEngine({ geminiPool: failingPool });
  const candidates = await engine.generateCandidates({
    goal: 'Test fallback goal',
    scratchpad: {},
    envContext: {}
  });

  assert.ok(candidates.length >= 2);
  assert.ok(candidates.some(c => c.tool === 'inspect_screen'));
});
