/* ===========================================================================
 * FRIDAY 2.0 — Test Suite: TaskGraph DAG Concurrency & Failure Isolation
 * ========================================================================= */

'use strict';

process.env.FRIDAY_RUNTIME = 'v2';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  TaskGraph,
  TASK_NODE_STATES,
  TASK_PRIORITIES
} = require('../agent/index.cjs');

test('TaskGraph: Resolves ready tasks and unblocks dependents upon completion', () => {
  const graph = new TaskGraph();

  // Task A: independent P1
  graph.addTask({ id: 'taskA', agentType: 'browser', goal: 'Open site', priority: TASK_PRIORITIES.P1, dependencies: [] });

  // Task B: depends on Task A
  graph.addTask({ id: 'taskB', agentType: 'coding', goal: 'Edit code', priority: TASK_PRIORITIES.P1, dependencies: ['taskA'] });

  // Task C: independent P0
  graph.addTask({ id: 'taskC', agentType: 'media', goal: 'Play music', priority: TASK_PRIORITIES.P0, dependencies: [] });

  // Initially ready: Task C (P0) and Task A (P1). Task B is PENDING.
  const initialReady = graph.getReadyTasks();
  assert.equal(initialReady.length, 2);
  assert.equal(initialReady[0].id, 'taskC'); // P0 before P1
  assert.equal(initialReady[1].id, 'taskA');

  // Complete Task C
  graph.markStarted('taskC');
  graph.markCompleted('taskC', { played: true });

  // Complete Task A
  graph.markStarted('taskA');
  graph.markCompleted('taskA', { urlOpened: true });

  // Now Task B must become READY!
  const nextReady = graph.getReadyTasks();
  assert.equal(nextReady.length, 1);
  assert.equal(nextReady[0].id, 'taskB');

  graph.markStarted('taskB');
  graph.markCompleted('taskB', { codeSaved: true });

  assert.equal(graph.isComplete(), true);
  assert.equal(graph.hasFailures(), false);
});

test('TaskGraph: Cycle rejection strictly prevents deadlocks', () => {
  const graph = new TaskGraph();

  graph.addTask({ id: 'task1', agentType: 'browser', goal: 'step 1', dependencies: [] });
  graph.addTask({ id: 'task2', agentType: 'coding', goal: 'step 2', dependencies: ['task1'] });

  // Adding task3 that depends on task2, and then updating task1 to depend on task3 would be a cycle
  assert.throws(() => {
    graph.addTask({ id: 'task1_cycle', agentType: 'windows', goal: 'cycle', dependencies: ['task2', 'task1_cycle'] });
  }, /cyclic dependency/);
});

test('TaskGraph: Failure isolation allows independent branches to continue', () => {
  const graph = new TaskGraph();

  // Branch 1: Browser -> Coding
  graph.addTask({ id: 'b_step', agentType: 'browser', goal: 'scrape web', dependencies: [] });
  graph.addTask({ id: 'c_step', agentType: 'coding', goal: 'save scraped', dependencies: ['b_step'] });

  // Branch 2: Discord (Independent)
  graph.addTask({ id: 'd_step', agentType: 'discord', goal: 'send ping', dependencies: [] });

  // Fail Branch 1's first task
  graph.markStarted('b_step');
  graph.markFailed('b_step', new Error('Scraping blocked by Cloudflare'));

  // c_step (dependent on b_step) must be automatically marked CANCELLED
  const cNode = graph.nodes.get('c_step');
  assert.equal(cNode.state, TASK_NODE_STATES.CANCELLED);

  // But d_step (independent branch) is READY and can succeed!
  const ready = graph.getReadyTasks();
  assert.equal(ready.length, 1);
  assert.equal(ready[0].id, 'd_step');

  graph.markStarted('d_step');
  graph.markCompleted('d_step', { pingSent: true });

  assert.equal(graph.isComplete(), true);
  assert.equal(graph.hasFailures(), true);
  assert.equal(graph.nodes.get('d_step').state, TASK_NODE_STATES.COMPLETED);
});
