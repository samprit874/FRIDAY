/* ===========================================================================
 * FRIDAY 2.0 — Phase 6 Test Suite: Specialized Domain Subagents (Astra §23)
 * ========================================================================= */

'use strict';

process.env.FRIDAY_RUNTIME = 'v2';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  AGENT_TYPES,
  SPECIALIZED_PROFILES,
  SpecializedAgent,
  createSpecializedAgent
} = require('../agent/workers/specialized_agents.cjs');
const { AsyncToolRegistry } = require('../agent/runtime/async_tool_registry.cjs');
const { AgentBlackboard } = require('../agent/workers/agent_blackboard.cjs');

test('SpecializedAgent: Least-privilege tool boundary enforcement', () => {
  const registry = new AsyncToolRegistry();

  const researcher = createSpecializedAgent(AGENT_TYPES.RESEARCHER, { toolRegistry: registry });
  const coder = createSpecializedAgent(AGENT_TYPES.CODER, { toolRegistry: registry });
  const reviewer = createSpecializedAgent(AGENT_TYPES.REVIEWER, { toolRegistry: registry });
  const desktop = createSpecializedAgent(AGENT_TYPES.DESKTOP, { toolRegistry: registry });
  const generalist = createSpecializedAgent(AGENT_TYPES.GENERALIST, { toolRegistry: registry });

  // Researcher: search, web, grep only
  assert.equal(researcher.isToolAuthorized('search_web'), true);
  assert.equal(researcher.isToolAuthorized('read_url_content'), true);
  assert.equal(researcher.isToolAuthorized('file_grep'), true);
  assert.equal(researcher.isToolAuthorized('apply_patch'), false);
  assert.equal(researcher.isToolAuthorized('desktop_action'), false);

  // Coder: code, files, shell, patches
  assert.equal(coder.isToolAuthorized('apply_patch'), true);
  assert.equal(coder.isToolAuthorized('run_shell'), true);
  assert.equal(coder.isToolAuthorized('file_read_slice'), true);
  assert.equal(coder.isToolAuthorized('desktop_action'), false);

  // Reviewer: verification, inspection, failure classification
  assert.equal(reviewer.isToolAuthorized('verify_cross_modal'), true);
  assert.equal(reviewer.isToolAuthorized('classify_failure'), true);
  assert.equal(reviewer.isToolAuthorized('apply_patch'), false);

  // Desktop: GUI actions
  assert.equal(desktop.isToolAuthorized('smart_click'), true);
  assert.equal(desktop.isToolAuthorized('desktop_action'), true);
  assert.equal(desktop.isToolAuthorized('apply_patch'), false);

  // Generalist: all authorized
  assert.equal(generalist.isToolAuthorized('apply_patch'), true);
  assert.equal(generalist.isToolAuthorized('smart_click'), true);
});

test('SpecializedAgent: Subtask execution and blackboard result storage', async () => {
  const blackboard = new AgentBlackboard();
  const researcher = createSpecializedAgent(AGENT_TYPES.RESEARCHER, { blackboard });

  const result = await researcher.executeSubtask(
    'Find the Node.js 22 LTS release schedule',
    { previousTopic: 'runtime_compatibility' }
  );

  assert.equal(result.agentType, AGENT_TYPES.RESEARCHER);
  assert.equal(typeof result.subtaskId, 'string');
  assert.equal(result.success, true);
  assert.equal(typeof result.summary, 'string');

  // Verify stored in blackboard
  const stored = blackboard.get(`subtask:${result.subtaskId}:result`, 'task');
  assert(stored !== undefined);
  assert.equal(stored.success, true);
});

test('SpecializedAgent: Rejects invalid agent types', () => {
  assert.throws(() => {
    new SpecializedAgent('HACKER_AGENT');
  }, /Unknown agent type/);
});
