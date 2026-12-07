/* ===========================================================================
 * FRIDAY 2.0 — Agent Runtime Foundation & Supervisor Test Suite
 * ---------------------------------------------------------------------------
 * Comprehensive automated verification for Phase 2:
 *   1. Task & Step Finite State Machines (12 task states, 10 step states, immutability)
 *   2. Cancellation Architecture (tokens, sources, timeouts, cascading)
 *   3. Resource Leases & Canonical Ordering Deadlock Prevention
 *   4. Fail-Closed Risk Policy & Perimeter Protection
 *   5. Retry Policy & Tri-State Ambiguity Model
 *   6. Isolated ExecutionContext & Memory Separation
 *   7. Redacted Fail-Safe Event Bus
 *   8. Task Serialization & Schema Validation
 *   9. Task Manager & Desktop Interaction Exclusivity
 *   10. Strict Module Loading Isolation Boundary
 * ========================================================================= */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { fork } = require('child_process');
const path = require('path');

// Set FRIDAY_RUNTIME=v2 so tests can evaluate agent runtime in process
process.env.FRIDAY_RUNTIME = 'v2';

const {
  RuntimeIsolationError,
  TASK_STATES,
  TERMINAL_TASK_STATES,
  STEP_STATES,
  TERMINAL_STEP_STATES,
  IllegalStateTransitionError,
  isTerminalTaskState,
  isTerminalStepState,
  validateTaskTransition,
  validateStepTransition,
  Task,
  TaskStep,
  MalformedTaskPayloadError,
  AGENT_EVENTS,
  AgentEventBus,
  defaultEventBus,
  ExecutionContext,
  OperationCancelledError,
  CancellationToken,
  CancellationTokenSource,
  TaskManager,
  defaultTaskManager,
  RISK_TIERS,
  checkPathSafety,
  evaluateRisk,
  RESOURCE_TYPES,
  CANONICAL_RESOURCE_ORDER,
  DeadlockPreventionError,
  UnauthorizedLeaseReleaseError,
  ResourceUnavailableError,
  ResourceLeaseManager,
  EXECUTION_OUTCOMES,
  AmbiguousExecutionError,
  isActionIdempotent,
  calculateBackoffMs,
  evaluateRetry,
  cancellableSleep
} = require('../agent/index.cjs');

/* ============================================================================
 * 1. Task & Step Finite State Machines
 * ========================================================================= */

test('State Machine - Task States: Valid transitions succeed', () => {
  const task = new Task({ goal: 'Verify legal task lifecycle' });
  assert.equal(task.state, TASK_STATES.CREATED);

  // CREATED -> PLANNING -> READY -> RUNNING -> WAITING -> RUNNING -> VERIFYING -> COMPLETED
  task.transitionTo(TASK_STATES.PLANNING, 'Starting plan');
  assert.equal(task.state, TASK_STATES.PLANNING);

  task.transitionTo(TASK_STATES.READY, 'Plan generated');
  assert.equal(task.state, TASK_STATES.READY);

  task.transitionTo(TASK_STATES.RUNNING, 'Executing step 1');
  assert.equal(task.state, TASK_STATES.RUNNING);

  task.transitionTo(TASK_STATES.WAITING, 'Waiting for async response');
  assert.equal(task.state, TASK_STATES.WAITING);

  task.transitionTo(TASK_STATES.RUNNING, 'Resuming execution');
  assert.equal(task.state, TASK_STATES.RUNNING);

  task.transitionTo(TASK_STATES.VERIFYING, 'Checking postconditions');
  assert.equal(task.state, TASK_STATES.VERIFYING);

  task.transitionTo(TASK_STATES.COMPLETED, 'All goals verified');
  assert.equal(task.state, TASK_STATES.COMPLETED);
  assert.equal(task.isTerminal, true);
  assert.ok(task.completedAt);
});

test('State Machine - Task States: Illegal transitions strictly throw', () => {
  const task = new Task({ goal: 'Test illegal transitions' });

  // CREATED cannot jump directly to COMPLETED or VERIFYING
  assert.throws(() => {
    task.transitionTo(TASK_STATES.COMPLETED);
  }, (err) => err instanceof IllegalStateTransitionError && err.code === 'ILLEGAL_STATE_TRANSITION');

  assert.throws(() => {
    task.transitionTo(TASK_STATES.VERIFYING);
  }, (err) => err instanceof IllegalStateTransitionError);

  // Ready cannot jump directly to Completed without running
  task.transitionTo(TASK_STATES.READY);
  assert.throws(() => {
    task.transitionTo(TASK_STATES.COMPLETED);
  }, (err) => err instanceof IllegalStateTransitionError);
});

test('State Machine - Task Terminal States are strictly immutable', () => {
  const completedTask = new Task({ goal: 'Terminal immutability check' });
  completedTask.transitionTo(TASK_STATES.READY);
  completedTask.transitionTo(TASK_STATES.RUNNING);
  completedTask.transitionTo(TASK_STATES.COMPLETED);

  // Any transition out of COMPLETED (even duplicate to COMPLETED) must throw
  assert.throws(() => {
    completedTask.transitionTo(TASK_STATES.RUNNING);
  }, /Terminal states are immutable/);

  assert.throws(() => {
    completedTask.transitionTo(TASK_STATES.COMPLETED);
  }, /Terminal states are immutable/);

  assert.throws(() => {
    completedTask.transitionTo(TASK_STATES.FAILED);
  }, /Terminal states are immutable/);

  // Same check for CANCELLED
  const cancelledTask = new Task({ goal: 'Cancel check' });
  cancelledTask.cancel('User cancelled');
  assert.equal(cancelledTask.state, TASK_STATES.CANCELLED);

  assert.throws(() => {
    cancelledTask.transitionTo(TASK_STATES.RUNNING);
  }, /Terminal states are immutable/);
});

test('State Machine - Task Ambiguous State transitions', () => {
  const task = new Task({ goal: 'Ambiguity lifecycle' });
  task.transitionTo(TASK_STATES.READY);
  task.transitionTo(TASK_STATES.RUNNING);

  // Move into AMBIGUOUS_STATE due to unobserved tool execution
  task.transitionTo(TASK_STATES.AMBIGUOUS_STATE, 'Timeout during network mutation');
  assert.equal(task.state, TASK_STATES.AMBIGUOUS_STATE);

  // AMBIGUOUS_STATE can transition to RECOVERING, BLOCKED, FAILED, or CANCELLED
  task.transitionTo(TASK_STATES.RECOVERING, 'Operator approved manual reconciliation');
  assert.equal(task.state, TASK_STATES.RECOVERING);

  task.transitionTo(TASK_STATES.RUNNING, 'Resuming after recovery');
  assert.equal(task.state, TASK_STATES.RUNNING);
});

test('State Machine - Step States: Valid transitions and terminal immutability', () => {
  const step = new TaskStep({ taskId: 't_123', index: 0, action: 'click' });
  assert.equal(step.state, STEP_STATES.PENDING);

  // PENDING -> OBSERVING -> READY -> ACTING -> VERIFYING -> COMPLETED
  step.transitionTo(STEP_STATES.OBSERVING);
  assert.equal(step.state, STEP_STATES.OBSERVING);

  step.transitionTo(STEP_STATES.READY);
  step.transitionTo(STEP_STATES.ACTING);
  step.transitionTo(STEP_STATES.VERIFYING);
  step.transitionTo(STEP_STATES.COMPLETED);
  assert.equal(step.isTerminal, true);

  // Terminal step immutability
  assert.throws(() => {
    step.transitionTo(STEP_STATES.ACTING);
  }, /Terminal states are immutable/);

  // Illegal step transition
  const step2 = new TaskStep({ taskId: 't_123', index: 1, action: 'read_file' });
  assert.throws(() => {
    step2.transitionTo(STEP_STATES.COMPLETED);
  }, (err) => err instanceof IllegalStateTransitionError && err.entityType === 'step');
});

/* ============================================================================
 * 2. Cancellation Architecture
 * ========================================================================= */

test('Cancellation - Tokens and Sources: Idempotent and listener execution', () => {
  const cts = new CancellationTokenSource();
  const token = cts.token;
  assert.equal(token.isCancellationRequested, false);

  let listenerFired1 = false;
  let listenerFired2 = false;

  token.onCancelled((reason) => {
    listenerFired1 = true;
    assert.equal(reason, 'First cancel call');
  });

  token.onCancelled(() => {
    listenerFired2 = true;
  });

  // Cancel
  cts.cancel('First cancel call');
  assert.equal(token.isCancellationRequested, true);
  assert.equal(token.reason, 'First cancel call');
  assert.equal(listenerFired1, true);
  assert.equal(listenerFired2, true);

  // Idempotent: subsequent cancel calls do not overwrite reason
  cts.cancel('Second cancel call');
  assert.equal(token.reason, 'First cancel call');

  // Registering a listener on an already-cancelled token executes immediately
  let lateFired = false;
  token.onCancelled((reason) => {
    lateFired = true;
    assert.equal(reason, 'First cancel call');
  });
  assert.equal(lateFired, true);

  // throwIfCancellationRequested throws structured OperationCancelledError
  assert.throws(() => {
    token.throwIfCancellationRequested();
  }, (err) => err instanceof OperationCancelledError && err.code === 'OPERATION_CANCELLED');
});

test('Cancellation - Timeout Cancellation and Timer Disarming', async () => {
  const cts = CancellationTokenSource.withTimeout(50, 'Timeout triggered');
  assert.equal(cts.token.isCancellationRequested, false);

  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(cts.token.isCancellationRequested, true);
  assert.equal(cts.token.reason, 'Timeout triggered');

  // Explicit cancellation disarms timer cleanly
  const ctsManual = CancellationTokenSource.withTimeout(500, 'Long timeout');
  ctsManual.cancel('Explicit manual abort');
  assert.equal(ctsManual.token.reason, 'Explicit manual abort');
  ctsManual.dispose();
});

test('Cancellation - Cascades to Task steps and ExecutionContext', () => {
  const task = new Task({ goal: 'Cancel cascade' });
  const step1 = task.createStep('step_a');
  const step2 = task.createStep('step_b');

  step1.transitionTo(STEP_STATES.READY);
  step2.transitionTo(STEP_STATES.OBSERVING);

  task.cancel('User requested abort');
  assert.equal(task.state, TASK_STATES.CANCELLED);
  assert.equal(step1.state, STEP_STATES.CANCELLED);
  assert.equal(step2.state, STEP_STATES.CANCELLED);
  assert.equal(task.context.token.isCancellationRequested, true);
});

/* ============================================================================
 * 3. Resource Leases & Canonical Ordering Deadlock Prevention
 * ========================================================================= */

test('Resource Leases - Mutual Exclusivity and Unauthorized Release', () => {
  const manager = new ResourceLeaseManager();

  const leaseA = manager.acquireLease(RESOURCE_TYPES.DESKTOP_MOUSE, 'task_alpha', 10000);
  assert.equal(leaseA.resource, RESOURCE_TYPES.DESKTOP_MOUSE);
  assert.equal(leaseA.ownerTaskId, 'task_alpha');
  assert.equal(manager.isResourceLeased(RESOURCE_TYPES.DESKTOP_MOUSE), true);

  // Second task cannot acquire already leased resource
  assert.throws(() => {
    manager.acquireLease(RESOURCE_TYPES.DESKTOP_MOUSE, 'task_beta', 10000);
  }, (err) => err instanceof ResourceUnavailableError && err.code === 'RESOURCE_UNAVAILABLE');

  // Task Beta cannot release Task Alpha's lease
  assert.throws(() => {
    manager.releaseLease(RESOURCE_TYPES.DESKTOP_MOUSE, 'task_beta');
  }, (err) => err instanceof UnauthorizedLeaseReleaseError && err.code === 'UNAUTHORIZED_LEASE_RELEASE');

  // Task Alpha successfully releases
  const released = manager.releaseLease(RESOURCE_TYPES.DESKTOP_MOUSE, 'task_alpha');
  assert.equal(released, true);
  assert.equal(manager.isResourceLeased(RESOURCE_TYPES.DESKTOP_MOUSE), false);
});

test('Resource Leases - Deadlock Prevention: Strict Canonical Ordering', () => {
  const manager = new ResourceLeaseManager();
  // Canonical ranks:
  // 1: browser.session
  // 2: desktop.focus
  // 3: desktop.keyboard
  // 4: desktop.mouse
  // 5: filesystem.write
  // 6: filesystem.delete

  // Task acquires Rank 3 (keyboard)
  manager.acquireLease(RESOURCE_TYPES.DESKTOP_KEYBOARD, 'task_1', 10000);

  // Attempting to acquire Rank 2 (focus) while holding Rank 3 must be REJECTED to prevent ABBA deadlock
  assert.throws(() => {
    manager.acquireLease(RESOURCE_TYPES.DESKTOP_FOCUS, 'task_1', 10000);
  }, (err) => err instanceof DeadlockPreventionError && err.code === 'DEADLOCK_PREVENTION_VIOLATION');

  // Acquiring higher Rank 4 (mouse) while holding Rank 3 is legal
  const leaseMouse = manager.acquireLease(RESOURCE_TYPES.DESKTOP_MOUSE, 'task_1', 10000);
  assert.equal(leaseMouse.resource, RESOURCE_TYPES.DESKTOP_MOUSE);

  // Cleanup
  manager.releaseAllForTask('task_1');
});

test('Resource Leases - Atomic Multi-Lease Acquisition and Rollback', () => {
  const manager = new ResourceLeaseManager();

  // Pre-acquire desktop.mouse by Task External
  manager.acquireLease(RESOURCE_TYPES.DESKTOP_MOUSE, 'task_external', 10000);

  // Task Batch attempts to acquire [desktop.focus, desktop.keyboard, desktop.mouse]
  // Because mouse is taken, focus and keyboard must NOT remain held (atomic rollback)
  assert.throws(() => {
    manager.acquireLeases([
      RESOURCE_TYPES.DESKTOP_FOCUS,
      RESOURCE_TYPES.DESKTOP_KEYBOARD,
      RESOURCE_TYPES.DESKTOP_MOUSE
    ], 'task_batch', 10000);
  }, (err) => err instanceof ResourceUnavailableError);

  // Verify focus and keyboard were rolled back and remain unleased
  assert.equal(manager.isResourceLeased(RESOURCE_TYPES.DESKTOP_FOCUS), false);
  assert.equal(manager.isResourceLeased(RESOURCE_TYPES.DESKTOP_KEYBOARD), false);

  manager.releaseAllForTask('task_external');
});

test('Resource Leases - Automatic Expiration Reaping', async () => {
  const manager = new ResourceLeaseManager();

  // Acquire short 40ms lease
  manager.acquireLease(RESOURCE_TYPES.BROWSER_SESSION, 'task_crashed', 40);
  assert.equal(manager.isResourceLeased(RESOURCE_TYPES.BROWSER_SESSION), true);

  // Wait 60ms for expiration
  await new Promise((r) => setTimeout(r, 60));

  assert.equal(manager.isResourceLeased(RESOURCE_TYPES.BROWSER_SESSION), false);
  const reapedCount = manager.reapExpiredLeases();
  assert.equal(reapedCount, 0); // Already reaped inside isResourceLeased check
});

/* ============================================================================
 * 4. Risk Governance Policy
 * ========================================================================= */

test('Risk Policy - Tier Classification and Approvals', () => {
  // Tier 0: Safe
  const safeRes = evaluateRisk('inspect_window');
  assert.equal(safeRes.allowed, true);
  assert.equal(safeRes.tier, RISK_TIERS.TIER_0_SAFE);
  assert.equal(safeRes.requiresApproval, false);

  // Tier 1: Low
  const lowRes = evaluateRisk('read_file', { path: 'data/test.txt' });
  assert.equal(lowRes.allowed, true);
  assert.equal(lowRes.tier, RISK_TIERS.TIER_1_LOW);
  assert.equal(lowRes.requiresApproval, false);

  // Tier 2: Medium
  const medRes = evaluateRisk('click');
  assert.equal(medRes.allowed, true);
  assert.equal(medRes.tier, RISK_TIERS.TIER_2_MEDIUM);

  // Tier 3: High (Requires confirmation)
  const highRes = evaluateRisk('exec_shell', { command: 'dir' });
  assert.equal(highRes.allowed, true);
  assert.equal(highRes.tier, RISK_TIERS.TIER_3_HIGH);
  assert.equal(highRes.requiresApproval, true);

  // Tier 4: Critical (Requires explicit operator approval)
  const critRes = evaluateRisk('delete_file', { path: 'data/old.log' });
  assert.equal(critRes.allowed, false);
  assert.equal(critRes.tier, RISK_TIERS.TIER_4_CRITICAL);
  assert.equal(critRes.requiresApproval, true);
});

test('Risk Policy - Fail-Closed Semantics for Unknown Actions', () => {
  const unknownRes = evaluateRisk('totally_invented_action');
  assert.equal(unknownRes.allowed, false);
  assert.equal(unknownRes.tier, RISK_TIERS.TIER_UNKNOWN);
  assert.equal(unknownRes.requiresApproval, true);
  assert.equal(unknownRes.reason.includes('fail-closed'), true);

  const emptyRes = evaluateRisk('');
  assert.equal(emptyRes.allowed, false);
  assert.equal(emptyRes.tier, RISK_TIERS.TIER_UNKNOWN);
});

test('Risk Policy - Traversal and Protected Perimeter Defense', () => {
  // Path traversal attempt
  const travRes = evaluateRisk('read_file', { path: '../../sensitive.txt' });
  assert.equal(travRes.allowed, false);
  assert.equal(travRes.tier, RISK_TIERS.TIER_4_CRITICAL);
  assert.equal(travRes.reason.includes('Security violation in path'), true);

  // Alternate Data Stream syntax
  const adsRes = evaluateRisk('write_file', { path: 'test.txt:hidden' });
  assert.equal(adsRes.allowed, false);
  assert.equal(adsRes.tier, RISK_TIERS.TIER_4_CRITICAL);
  assert.equal(adsRes.reason.includes('Alternate Data Stream'), true);

  // Protected perimeter mutation attempt
  const mutatePerimeter = evaluateRisk('write_file', { path: 'electron/main.cjs' });
  assert.equal(mutatePerimeter.allowed, false);
  assert.equal(mutatePerimeter.tier, RISK_TIERS.TIER_4_CRITICAL);
  assert.equal(mutatePerimeter.reason.includes('immutable V1 protected perimeter'), true);
});

/* ============================================================================
 * 5. Retry Policy & Ambiguity Model
 * ========================================================================= */

test('Retry Policy - Tri-State Ambiguity: EXECUTION_UNKNOWN cannot be retried', () => {
  const retryDecision = evaluateRetry({
    action: 'click',
    executionOutcome: EXECUTION_OUTCOMES.EXECUTION_UNKNOWN,
    attempt: 0
  });

  // Critical Invariant: EXECUTION_UNKNOWN MUST route to AMBIGUOUS_STATE, NEVER retry
  assert.equal(retryDecision.shouldRetry, false);
  assert.equal(retryDecision.nextState, 'AMBIGUOUS_STATE');
  assert.equal(retryDecision.reason.includes('EXECUTION_UNKNOWN'), true);
});

test('Retry Policy - Idempotent vs Non-Idempotent Decisions', () => {
  // Non-idempotent action (press_keys / delete_file) confirmed executed -> NO retry
  const nonIdempDecision = evaluateRetry({
    action: 'press_keys',
    executionOutcome: EXECUTION_OUTCOMES.EXECUTION_CONFIRMED,
    attempt: 0
  });
  assert.equal(nonIdempDecision.shouldRetry, false);
  assert.equal(nonIdempDecision.nextState, 'FAILED');

  // Idempotent action (read_file / ocr_read) confirmed executed -> Permitted with backoff
  const idempDecision = evaluateRetry({
    action: 'ocr_read',
    executionOutcome: EXECUTION_OUTCOMES.EXECUTION_CONFIRMED,
    attempt: 1
  });
  assert.equal(idempDecision.shouldRetry, true);
  assert.equal(idempDecision.nextState, 'RECOVERING');
  assert.ok(idempDecision.delayMs > 0);

  // Pre-dispatch failure (EXECUTION_NOT_RUN) -> Safe to retry even for non-idempotent action
  const notRunDecision = evaluateRetry({
    action: 'click',
    executionOutcome: EXECUTION_OUTCOMES.EXECUTION_NOT_RUN,
    attempt: 0
  });
  assert.equal(notRunDecision.shouldRetry, true);
  assert.equal(notRunDecision.nextState, 'RECOVERING');
});

test('Retry Policy - Cancellable Backoff Sleep', async () => {
  const cts = new CancellationTokenSource();

  // Cancel after 30ms during a 500ms sleep
  setTimeout(() => cts.cancel('Backoff aborted'), 30);

  await assert.rejects(async () => {
    await cancellableSleep(500, cts.token);
  }, (err) => err instanceof OperationCancelledError && err.reason === 'Backoff aborted');
});

/* ============================================================================
 * 6. Isolated ExecutionContext
 * ========================================================================= */

test('ExecutionContext - Isolation: Concurrent tasks have zero cross-talk', () => {
  const ctx1 = new ExecutionContext({ taskId: 't_alpha' });
  const ctx2 = new ExecutionContext({ taskId: 't_beta' });

  ctx1.set('sharedKey', 'alpha_private_data');
  ctx2.set('sharedKey', 'beta_private_data');

  assert.equal(ctx1.get('sharedKey'), 'alpha_private_data');
  assert.equal(ctx2.get('sharedKey'), 'beta_private_data');

  ctx1.delete('sharedKey');
  assert.equal(ctx1.has('sharedKey'), false);
  assert.equal(ctx2.has('sharedKey'), true);
});

test('ExecutionContext - Defensive Secret Redaction in Snapshots', () => {
  const ctx = new ExecutionContext({ taskId: 't_secure' });
  ctx.set('password', 'secret_pass_123');
  ctx.set('apiKey', 'AIzaSyD-GoogleKey-8888');
  ctx.set('normalData', 'public_value');

  const snapshot = ctx.getSanitizedSnapshot();
  assert.equal(snapshot.blackboard.password, '[REDACTED]');
  assert.equal(snapshot.blackboard.apiKey, '[REDACTED]');
  assert.equal(snapshot.blackboard.normalData, 'public_value');
});

/* ============================================================================
 * 7. Fail-Safe Redacted Event Bus
 * ========================================================================= */

test('Event Bus - Listener Isolation: Error in listener does not crash runtime', () => {
  const bus = new AgentEventBus();

  // Bad listener that throws
  bus.on(AGENT_EVENTS.TASK_STATE_CHANGED, () => {
    throw new Error('Exploding listener!');
  });

  let secondListenerFired = false;
  bus.on(AGENT_EVENTS.TASK_STATE_CHANGED, () => {
    secondListenerFired = true;
  });

  // Emitting event must NOT throw and must reach second listener
  assert.doesNotThrow(() => {
    bus.emit(AGENT_EVENTS.TASK_STATE_CHANGED, { taskId: 't_event' });
  });
  assert.equal(secondListenerFired, true);
});

test('Event Bus - Secret Scrubbing on Emitted Payloads', () => {
  const bus = new AgentEventBus();
  let receivedPayload = null;

  bus.on(AGENT_EVENTS.TASK_STATE_CHANGED, (payload) => {
    receivedPayload = payload;
  });

  bus.emit(AGENT_EVENTS.TASK_STATE_CHANGED, {
    taskId: 't_payload',
    secretToken: 'sensitive_token_value',
    userMessage: 'Connected using Bearer secret_auth_token_xyz',
    credentialData: { secret: 'cleartext_password' }
  });

  assert.equal(receivedPayload.secretToken, '[REDACTED]');
  assert.equal(receivedPayload.userMessage, 'Connected using Bearer [REDACTED]');
  assert.equal(receivedPayload.credentialData, '[REDACTED]');
});

/* ============================================================================
 * 8. Task Serialization & Schema Validation
 * ========================================================================= */

test('Task - Serialization: Scrubbing and Schema Validation', () => {
  const task = new Task({
    goal: 'Test serialization',
    metadata: { api_key: 'AIzaSySecret', user: 'admin' }
  });
  const step = task.createStep('write_file', { token: 'secret_token_val', content: 'hello' });
  step.transitionTo(STEP_STATES.READY);
  step.transitionTo(STEP_STATES.ACTING);
  step.setResult({ status: 'ok', authToken: 'secret_auth', outputText: 'Connected using Bearer topsecret' }, true);

  const serialized = task.serialize();

  // Verify credentials in metadata and step are scrubbed
  assert.equal(serialized.metadata.api_key, '[REDACTED]');
  assert.equal(serialized.steps[0].params.token, '[REDACTED]');
  assert.equal(serialized.steps[0].result.authToken, '[REDACTED]');
  assert.equal(serialized.steps[0].result.outputText, 'Connected using Bearer [REDACTED]');

  // Deserialization round-trip
  const deserialized = Task.deserialize(serialized);
  assert.equal(deserialized.id, task.id);
  assert.equal(deserialized.goal, task.goal);
  assert.equal(deserialized.steps.length, 1);
  assert.equal(deserialized.steps[0].action, 'write_file');

  // Deserialization rejects malformed payloads
  assert.throws(() => {
    Task.deserialize({ id: 'no_goal', state: 'CREATED' });
  }, (err) => err instanceof MalformedTaskPayloadError && err.code === 'MALFORMED_TASK_PAYLOAD');
});

/* ============================================================================
 * 9. Task Manager & Desktop Concurrency Control
 * ========================================================================= */

test('TaskManager - Creation, Registry, and Duplicate Rejection', () => {
  const manager = new TaskManager();

  const task1 = manager.createTask('Goal 1', { id: 'task_unique_1' });
  assert.equal(task1.id, 'task_unique_1');
  assert.equal(manager.getTask('task_unique_1'), task1);

  // Duplicate ID throws
  assert.throws(() => {
    manager.createTask('Goal duplicate', { id: 'task_unique_1' });
  }, /already exists/);

  // List tasks
  const allTasks = manager.listTasks();
  assert.equal(allTasks.length, 1);
});

test('TaskManager - Desktop Interaction Lock Exclusivity', () => {
  const manager = new TaskManager();
  manager.createTask('Desktop Task 1', { id: 't_desk_1' });
  manager.createTask('Desktop Task 2', { id: 't_desk_2' });

  // Task 1 acquires desktop lock
  manager.acquireDesktopLock('t_desk_1');
  assert.equal(manager.canAcquireDesktop('t_desk_1'), true);
  assert.equal(manager.canAcquireDesktop('t_desk_2'), false);

  // Task 2 cannot acquire while Task 1 holds lock
  assert.throws(() => {
    manager.acquireDesktopLock('t_desk_2');
  }, /Desktop interaction is currently locked/);

  // Releasing lock allows Task 2 to acquire
  manager.releaseDesktopLock('t_desk_1');
  assert.doesNotThrow(() => {
    manager.acquireDesktopLock('t_desk_2');
  });

  manager.releaseDesktopLock('t_desk_2');
});

/* ============================================================================
 * 10. Module Loading Isolation Boundary
 * ========================================================================= */

test('Module Isolation Boundary - Throws RuntimeIsolationError when FRIDAY_RUNTIME !== v2', async () => {
  // Spawn child node process with FRIDAY_RUNTIME=v1 attempting to require agent/index.cjs
  const childScript = `
    try {
      require('./resources/app/agent/index.cjs');
      process.send({ ok: true });
    } catch (err) {
      process.send({ ok: false, errorName: err.name, errorCode: err.code });
    }
  `;

  const child = fork('-e', [childScript], {
    cwd: path.resolve(__dirname, '../../..'),
    env: { ...process.env, FRIDAY_RUNTIME: 'v1' },
    stdio: ['ignore', 'ignore', 'ignore', 'ipc']
  });

  const message = await new Promise((resolve) => {
    child.on('message', resolve);
  });

  assert.equal(message.ok, false);
  assert.equal(message.errorName, 'RuntimeIsolationError');
  assert.equal(message.errorCode, 'ERR_RUNTIME_ISOLATION');
});

test('Module Isolation Boundary - Evaluates cleanly when FRIDAY_RUNTIME=v2', async () => {
  // Spawn child node process with FRIDAY_RUNTIME=v2 requiring agent/index.cjs
  const childScript = `
    try {
      const agent = require('./resources/app/agent/index.cjs');
      process.send({ ok: true, hasTask: typeof agent.Task === 'function' });
    } catch (err) {
      process.send({ ok: false, error: err.message });
    }
  `;

  const child = fork('-e', [childScript], {
    cwd: path.resolve(__dirname, '../../..'),
    env: { ...process.env, FRIDAY_RUNTIME: 'v2' },
    stdio: ['ignore', 'ignore', 'ignore', 'ipc']
  });

  const message = await new Promise((resolve) => {
    child.on('message', resolve);
  });

  assert.equal(message.ok, true);
  assert.equal(message.hasTask, true);
});
