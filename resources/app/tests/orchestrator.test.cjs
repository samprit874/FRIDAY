/* ===========================================================================
 * FRIDAY 2.0 — Phase 6 Test Suite: DAG Orchestrator & Task Decomposition (§21)
 * ========================================================================= */

'use strict';

process.env.FRIDAY_RUNTIME = 'v2';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  AgentOrchestrator,
  OrchestratorCycleError,
  OrchestratorExecutionError
} = require('../agent/workers/orchestrator.cjs');
const { AgentBlackboard } = require('../agent/workers/agent_blackboard.cjs');

test('AgentOrchestrator: Decomposes goal into structured subtasks', async () => {
  const orchestrator = new AgentOrchestrator();

  const dag = await orchestrator.decomposeGoal('Fix memory leak in network socket service and add automated tests');

  assert(Array.isArray(dag));
  assert(dag.length >= 2);
  for (const st of dag) {
    assert.equal(typeof st.id, 'string');
    assert.equal(typeof st.title, 'string');
    assert.equal(typeof st.agentType, 'string');
    assert(Array.isArray(st.dependencies));
  }
});

test('AgentOrchestrator: Topological sort layers tasks into executable waves', () => {
  const orchestrator = new AgentOrchestrator();

  const subtasks = [
    { id: 't1', dependencies: [] },
    { id: 't2', dependencies: [] },
    { id: 't3', dependencies: ['t1', 't2'] },
    { id: 't4', dependencies: ['t3'] }
  ];

  const waves = orchestrator.topologicalSort(subtasks);

  assert.equal(waves.length, 3);
  // Wave 1: t1 and t2 in parallel
  assert.equal(waves[0].length, 2);
  const wave0Ids = waves[0].map(t => t.id).sort();
  assert.deepEqual(wave0Ids, ['t1', 't2']);

  // Wave 2: t3
  assert.equal(waves[1].length, 1);
  assert.equal(waves[1][0].id, 't3');

  // Wave 3: t4
  assert.equal(waves[2].length, 1);
  assert.equal(waves[2][0].id, 't4');
});

test('AgentOrchestrator: Throws OrchestratorCycleError on circular dependency graph', () => {
  const orchestrator = new AgentOrchestrator();

  const cyclic = [
    { id: 'step_a', dependencies: ['step_b'] },
    { id: 'step_b', dependencies: ['step_c'] },
    { id: 'step_c', dependencies: ['step_a'] }
  ];

  assert.throws(() => {
    orchestrator.topologicalSort(cyclic);
  }, (err) => {
    assert(err instanceof OrchestratorCycleError);
    assert.equal(err.code, 'ERR_ORCHESTRATOR_CYCLE');
    return true;
  });
});

test('AgentOrchestrator: Executes DAG with dependency output piping and blackboard publishing', async () => {
  const blackboard = new AgentBlackboard();
  const orchestrator = new AgentOrchestrator({ blackboard });

  const plan = [
    {
      id: 'step_1',
      title: 'Analyze dependencies',
      goal: 'Inspect package.json dependencies',
      agentType: 'CODER',
      dependencies: [],
      inputs: { target: 'package.json' }
    },
    {
      id: 'step_2',
      title: 'Review analysis',
      goal: 'Review step 1 findings',
      agentType: 'REVIEWER',
      dependencies: ['step_1'],
      inputs: {}
    }
  ];

  const summary = await orchestrator.executePlan(plan);

  assert.equal(summary.status, 'COMPLETED');
  assert.equal(summary.totalSubtasks, 2);
  assert.equal(summary.wavesExecuted, 2);
  assert(summary.results.step_1 !== undefined);
  assert(summary.results.step_2 !== undefined);

  // Verify stored in blackboard
  const planResult = blackboard.get(`plan:${summary.planId}:result`);
  assert(planResult !== undefined);
  assert.equal(planResult.status, 'COMPLETED');
});
