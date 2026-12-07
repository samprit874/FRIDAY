/* ===========================================================================
 * FRIDAY 2.0 — Unit Test: Astra 11-Step Closed-Loop Autonomous Engine
 * ========================================================================= */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.FRIDAY_RUNTIME = 'v2';

const { AstraAgentLoop } = require('../agent/runtime/agent_loop.cjs');
const { SteeringMailbox } = require('../agent/runtime/steering_mailbox.cjs');
const { AsyncToolRegistry } = require('../agent/runtime/async_tool_registry.cjs');
const { TaskManager } = require('../agent/runtime/task_manager.cjs');
const { ResourceLeaseManager } = require('../agent/policy/resource_leases.cjs');
const { AgentEventBus } = require('../agent/runtime/agent_events.cjs');
const { REASONING_TIERS, MODEL_PROFILES } = require('../agent/runtime/gemini_key_pool.cjs');
const { TASK_STATES, STEP_STATES } = require('../agent/runtime/task_state.cjs');

test('AstraAgentLoop: Executes multi-step goal to FINISH with verification', async () => {
  const mailbox = new SteeringMailbox({ logger: { log: () => {} } });
  const toolRegistry = new AsyncToolRegistry({ logger: { log: () => {} } });
  const taskManager = new TaskManager();
  const leaseManager = new ResourceLeaseManager();
  const eventBus = new AgentEventBus();

  // Mock Gemini Pool that plans 1 step then finishes
  let callCount = 0;
  const mockGeminiPool = {
    generateContent: async (params) => {
      callCount++;
      if (callCount === 1) {
        return {
          text: JSON.stringify({
            thought: 'Testing wait condition step',
            action: 'TOOL',
            tool: 'wait_condition',
            parameters: { ms: 20 },
            expectedOutcome: 'Waited successfully'
          }),
          model: 'gemini-2.5-flash',
          keyId: 'AIzaSy...0001'
        };
      }
      return {
        text: JSON.stringify({
          thought: 'Goal has been verified and achieved',
          action: 'FINISH',
          tool: 'finish',
          summary: 'Astra loop finished all steps smoothly'
        }),
        model: 'gemini-2.5-flash',
        keyId: 'AIzaSy...0001'
      };
    }
  };

  const loop = new AstraAgentLoop({
    geminiPool: mockGeminiPool,
    steeringMailbox: mailbox,
    toolRegistry,
    taskManager,
    leaseManager,
    eventBus,
    logger: { log: () => {}, warn: () => {}, error: () => {} },
    maxIterations: 5
  });

  const progressEvents = [];
  const result = await loop.runTask('Run wait verification test', {
    taskId: 'task_astra_test_1',
    reasoningTier: REASONING_TIERS.MEDIUM,
    onProgress: (p) => progressEvents.push(p)
  });

  assert.equal(result.success, true);
  assert.equal(result.taskId, 'task_astra_test_1');
  assert.match(result.finalArtifact, /Astra loop finished all steps smoothly/);
  assert.equal(result.totalSteps, 2);

  const registeredTask = taskManager.getTask('task_astra_test_1');
  assert.ok(registeredTask);
  assert.equal(registeredTask.state, TASK_STATES.COMPLETED);
  assert.equal(registeredTask.steps.length, 1);
  assert.equal(registeredTask.steps[0].state, STEP_STATES.COMPLETED);
});

test('AstraAgentLoop: Self-Correction escalates to Heavy Model on step failure', async () => {
  const mailbox = new SteeringMailbox({ logger: { log: () => {} } });
  const toolRegistry = new AsyncToolRegistry({ logger: { log: () => {} } });
  const taskManager = new TaskManager();
  const leaseManager = new ResourceLeaseManager();

  // Register a tool that fails on first attempt
  let attempt = 0;
  toolRegistry.registerTool({
    name: 'flaky_tool',
    description: 'Fails first, succeeds second',
    execute: async () => {
      attempt++;
      if (attempt === 1) {
        throw new Error('Transient peripheral timeout');
      }
      return { ok: true };
    }
  });

  const tiersObserved = [];
  let loopCalls = 0;
  const mockGeminiPool = {
    generateContent: async (params) => {
      loopCalls++;
      tiersObserved.push(params.reasoningTier);

      if (loopCalls <= 2) {
        return {
          text: JSON.stringify({
            thought: `Attempt ${loopCalls} with flaky tool`,
            action: 'TOOL',
            tool: 'flaky_tool',
            parameters: {},
            expectedOutcome: 'flaky_tool resolves'
          }),
          model: params.reasoningTier === REASONING_TIERS.HIGH ? 'gemini-2.5-pro' : 'gemini-2.5-flash',
          keyId: 'AIzaSy...0002'
        };
      }

      return {
        text: JSON.stringify({
          thought: 'Task succeeded after self correction',
          action: 'FINISH',
          tool: 'finish',
          summary: 'Resolved after escalation'
        }),
        model: 'gemini-2.5-pro',
        keyId: 'AIzaSy...0002'
      };
    }
  };

  const loop = new AstraAgentLoop({
    geminiPool: mockGeminiPool,
    steeringMailbox: mailbox,
    toolRegistry,
    taskManager,
    leaseManager,
    logger: { log: () => {}, warn: () => {}, error: () => {} },
    maxIterations: 5
  });

  const result = await loop.runTask('Self healing test', {
    taskId: 'task_self_heal_1',
    reasoningTier: REASONING_TIERS.MEDIUM
  });

  assert.equal(result.success, true);
  // First attempt at MEDIUM, second attempt escalated to HIGH (gemini-2.5-pro)
  assert.equal(tiersObserved[0], REASONING_TIERS.MEDIUM);
  assert.equal(tiersObserved[1], REASONING_TIERS.HIGH, 'Should escalate to HIGH reasoning tier on failure');
});

test('AstraAgentLoop: Mid-Turn Steering updates trajectory non-destructively', async () => {
  const mailbox = new SteeringMailbox({ logger: { log: () => {} } });
  const toolRegistry = new AsyncToolRegistry({ logger: { log: () => {} } });
  const taskManager = new TaskManager();
  const leaseManager = new ResourceLeaseManager();

  const steeringCaptured = [];
  let stepCount = 0;

  const mockGeminiPool = {
    generateContent: async (params) => {
      stepCount++;
      // Inject mid-turn steering while task is running after step 1
      if (stepCount === 1) {
        mailbox.steer('task_mid_steer_1', 'Change target database to SQLite.');
        return {
          text: JSON.stringify({
            thought: 'First step doing wait',
            action: 'TOOL',
            tool: 'wait_condition',
            parameters: { ms: 10 },
            expectedOutcome: 'Waited'
          }),
          model: 'gemini-2.5-flash',
          keyId: 'AIzaSy...0003'
        };
      }

      // Check contents to verify steering was merged into prompt
      steeringCaptured.push(params.contents);
      return {
        text: JSON.stringify({
          thought: 'Incorporated steering into final plan',
          action: 'FINISH',
          tool: 'finish',
          summary: 'Database changed to SQLite as requested'
        }),
        model: 'gemini-2.5-flash',
        keyId: 'AIzaSy...0003'
      };
    }
  };

  const loop = new AstraAgentLoop({
    geminiPool: mockGeminiPool,
    steeringMailbox: mailbox,
    toolRegistry,
    taskManager,
    leaseManager,
    logger: { log: () => {}, warn: () => {}, error: () => {} },
    maxIterations: 5
  });

  const result = await loop.runTask('Initial migration task', {
    taskId: 'task_mid_steer_1'
  });

  assert.equal(result.success, true);
  assert.match(result.finalArtifact, /SQLite/);
  assert.ok(steeringCaptured.length > 0);
  assert.match(steeringCaptured[0], /Change target database to SQLite/);
});
