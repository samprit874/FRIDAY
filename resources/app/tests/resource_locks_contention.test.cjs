/* ===========================================================================
 * FRIDAY 2.0 — Test Suite: Resource Locks & Multi-Agent Contention
 * ========================================================================= */

'use strict';

process.env.FRIDAY_RUNTIME = 'v2';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  ResourceLeaseManager,
  RESOURCE_TYPES,
  DeadlockPreventionError
} = require('../agent/index.cjs');

test('ResourceLeaseManager: Global input lock enforces single-hand physical input', () => {
  const manager = new ResourceLeaseManager();

  // Agent 1 acquires global input lock
  const lease1 = manager.acquireLease(RESOURCE_TYPES.GLOBAL_INPUT, 'agent_browser');
  assert.equal(lease1.ownerTaskId, 'agent_browser');

  // Agent 2 attempts to acquire global input lock simultaneously -> throws ResourceUnavailableError
  assert.throws(() => {
    manager.acquireLease(RESOURCE_TYPES.GLOBAL_INPUT, 'agent_coding');
  }, /is currently leased/);

  // Agent 1 completes and releases lock
  manager.releaseLease(RESOURCE_TYPES.GLOBAL_INPUT, 'agent_browser');

  // Now Agent 2 can acquire it
  const lease2 = manager.acquireLease(RESOURCE_TYPES.GLOBAL_INPUT, 'agent_coding');
  assert.equal(lease2.ownerTaskId, 'agent_coding');
  manager.releaseLease(RESOURCE_TYPES.GLOBAL_INPUT, 'agent_coding');
});

test('ResourceLeaseManager: Supports dynamic per-application locks', () => {
  const manager = new ResourceLeaseManager();

  // Browser Agent locks Chrome
  const chromeLease = manager.acquireLease('app.chrome', 'agent_browser');
  assert.equal(chromeLease.resource, 'app.chrome');

  // Coding Agent can concurrently lock VS Code without conflict
  const vscodeLease = manager.acquireLease('app.vscode', 'agent_coding');
  assert.equal(vscodeLease.resource, 'app.vscode');

  // Another task cannot acquire Chrome while Browser Agent holds it
  assert.throws(() => {
    manager.acquireLease('app.chrome', 'agent_other');
  }, /is currently leased/);

  manager.releaseLease('app.chrome', 'agent_browser');
  manager.releaseLease('app.vscode', 'agent_coding');
});

test('ResourceLeaseManager: Automatic release of all locks on task completion', () => {
  const manager = new ResourceLeaseManager();

  manager.acquireLease(RESOURCE_TYPES.GLOBAL_INPUT, 'agent_task_1');
  manager.acquireLease('app.spotify', 'agent_task_1');

  assert.equal(manager.isLeased(RESOURCE_TYPES.GLOBAL_INPUT), true);
  assert.equal(manager.isLeased('app.spotify'), true);

  // Clean teardown releases all held leases
  const released = manager.releaseAllForTask('agent_task_1');
  assert.equal(released.length, 2);
  assert.equal(manager.isLeased(RESOURCE_TYPES.GLOBAL_INPUT), false);
  assert.equal(manager.isLeased('app.spotify'), false);
});
