/* ===========================================================================
 * FRIDAY 2.0 — Phase 7 Test Suite: Multi-Agent & Worker Threads Subsystem
 * ---------------------------------------------------------------------------
 * Empirically validates:
 *   1. Real Worker Threads (node:worker_threads) with bounded concurrency
 *   2. Queue saturation & PoolExhaustedError
 *   3. Proof that heavy worker computation != main-thread execution
 *      (parent event loop remains responsive with active timer ticks)
 *   4. Real in-flight cancellation propagation (cancelled AFTER child starts)
 *   5. Pre-dispatch cancellation guard
 *   6. Desktop peripheral mutual exclusivity via ResourceLeaseManager
 *   7. Worker fault isolation & crash recovery
 * ========================================================================= */

'use strict';

process.env.FRIDAY_RUNTIME = 'v2';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');

const {
  WorkerPool,
  PoolExhaustedError,
  SubagentCoordinator,
  SubagentDelegationError
} = require('../agent/workers/index.cjs');

const { CancellationTokenSource } = require('../agent/runtime/cancellation.cjs');
const { ResourceLeaseManager } = require('../agent/policy/resource_leases.cjs');

// =============================================================================
// 1. Real Worker Threads & Bounded Concurrency
// =============================================================================
test('WorkerPool - Strictly bounds concurrency across real Worker Threads and drains queue', async () => {
  const pool = new WorkerPool({ maxConcurrent: 2, maxQueueSize: 5 });
  try {
    const start = Date.now();
    const p1 = pool.runTask({ taskType: 'LOOP', payload: { durationMs: 80 } });
    const p2 = pool.runTask({ taskType: 'LOOP', payload: { durationMs: 80 } });
    const p3 = pool.runTask({ taskType: 'LOOP', payload: { durationMs: 80 } });

    assert.equal(pool.stats.activeWorkers, 2, 'Active workers must equal maxConcurrent');
    assert.equal(pool.stats.queuedTasks, 1, 'Third task must be queued');

    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    const duration = Date.now() - start;

    assert.ok(duration >= 140, 'Sequential queue drain must take >= 140ms');
    assert.equal(pool.stats.activeWorkers, 0);
    assert.equal(pool.stats.queuedTasks, 0);
  } finally {
    pool.terminate();
  }
});

test('WorkerPool - Throws PoolExhaustedError when queue overflows', async () => {
  const pool = new WorkerPool({ maxConcurrent: 1, maxQueueSize: 1 });
  try {
    // 1 active
    const blocker = pool.runTask({ taskType: 'LOOP', payload: { durationMs: 120 } });
    // 1 queued
    const queued = pool.runTask({ taskType: 'LOOP', payload: { durationMs: 10 } });

    // Next one overflows maxQueueSize (1)
    await assert.rejects(async () => {
      await pool.runTask({ taskType: 'LOOP', payload: { durationMs: 10 } });
    }, (err) => {
      assert.equal(err instanceof PoolExhaustedError, true);
      assert.equal(err.code, 'ERR_POOL_EXHAUSTED');
      return true;
    });

    await Promise.all([blocker, queued]);
  } finally {
    pool.terminate();
  }
});

// =============================================================================
// 2. Proof: Heavy Worker Computation != Main-Thread Execution
// =============================================================================
test('WorkerPool - Heavy computation executes in Worker Thread without blocking main thread', async () => {
  const pool = new WorkerPool({ maxConcurrent: 2 });
  try {
    // Track parent thread event loop ticks
    let parentThreadTicks = 0;
    const tickInterval = setInterval(() => {
      parentThreadTicks++;
    }, 10);

    // Run intensive CPU prime calculation in worker thread
    const cpuTask = pool.runTask({
      taskType: 'CPU_INTENSIVE',
      payload: { iterations: 6000000 }
    });

    const cpuResult = await cpuTask;
    clearInterval(tickInterval);

    assert.ok(cpuResult.primesFound > 0, 'Worker must compute real primes');
    assert.ok(
      parentThreadTicks >= 3,
      `Parent event loop must remain responsive while worker computes in thread (ticks observed: ${parentThreadTicks})`
    );
  } finally {
    pool.terminate();
  }
});

// =============================================================================
// 3. In-Flight Cancellation Propagation (AFTER Child Has Already Started)
// =============================================================================
test('SubagentCoordinator - In-flight cancellation cascades to running child in worker thread', async () => {
  const pool = new WorkerPool({ maxConcurrent: 2 });
  const coordinator = new SubagentCoordinator({ workerPool: pool });
  const cts = new CancellationTokenSource();

  try {
    let childStarted = false;

    const childTaskPromise = coordinator.delegateSubtask(
      'parent_inflight_cancel',
      'Long running subagent task',
      {
        taskType: 'LOOP',
        payload: { durationMs: 2000 }
      },
      {
        token: cts.token,
        onStarted: () => {
          childStarted = true;
        }
      }
    );

    // Spin-wait until child has physically started inside worker thread
    while (!childStarted) {
      await new Promise(r => setTimeout(r, 10));
    }

    assert.equal(childStarted, true, 'Child task must physically start before cancellation');

    // Trigger parent cancellation while child is actively running in worker thread
    cts.cancel('Parent operation cancelled by user while child is executing');

    const outcome = await childTaskPromise;

    assert.equal(outcome.completed, false, 'Child task must not complete successfully');
    assert.equal(outcome.cancelled, true, 'Coordinator must record cancelled=true');
    assert.ok(outcome.reason.includes('cancelled by user'), 'Cancellation reason must be preserved');
    assert.equal(coordinator.getActiveSubagentCount('parent_inflight_cancel'), 0, 'Child task cleaned up');
  } finally {
    pool.terminate();
  }
});

// =============================================================================
// 4. Pre-Dispatch Cancellation Guard
// =============================================================================
test('SubagentCoordinator - Parent pre-cancellation prevents child dispatch', async () => {
  const coordinator = new SubagentCoordinator();
  const cts = new CancellationTokenSource();

  try {
    cts.cancel('User aborted before task started');

    await assert.rejects(async () => {
      await coordinator.delegateSubtask('parent_pre_cancel', 'Subtask', async () => 'should not run', {
        token: cts.token
      });
    }, /is already cancelled/);

    assert.equal(coordinator.getActiveSubagentCount('parent_pre_cancel'), 0);
  } finally {
    coordinator.pool.terminate();
  }
});

// =============================================================================
// 5. Desktop Peripheral Mutual Exclusivity
// =============================================================================
test('SubagentCoordinator - Enforces desktop peripheral mutual exclusivity', async () => {
  const leaseManager = new ResourceLeaseManager();
  const pool = new WorkerPool({ maxConcurrent: 4 });
  const coordinator = new SubagentCoordinator({ workerPool: pool, leaseManager });

  try {
    const desktopTask = {
      taskType: 'LOOP',
      payload: { durationMs: 40 }
    };

    // Run two subagents concurrently demanding desktop interaction
    const p1 = coordinator.delegateSubtask('parent_lease_1', 'Click Button A', desktopTask, { requiresDesktop: true });
    const p2 = coordinator.delegateSubtask('parent_lease_1', 'Click Button B', desktopTask, { requiresDesktop: true });

    const [res1, res2] = await Promise.all([p1, p2]);

    // Exactly one succeeded with desktop lease, other failed gracefully with RESOURCE_UNAVAILABLE
    const succeeded = [res1, res2].filter(r => r.completed);
    const failed = [res1, res2].filter(r => !r.completed);

    assert.equal(succeeded.length, 1, 'Only one subagent can hold desktop peripheral lease');
    assert.equal(failed.length, 1, 'Competing subagent fails cleanly');
    assert.equal(failed[0].error.code, 'RESOURCE_UNAVAILABLE');
  } finally {
    pool.terminate();
  }
});

// =============================================================================
// 6. Worker Fault Isolation & Crash Recovery
// =============================================================================
test('SubagentCoordinator - Worker thread error is safely isolated and does not crash supervisor', async () => {
  const pool = new WorkerPool({ maxConcurrent: 2 });
  const coordinator = new SubagentCoordinator({ workerPool: pool });

  try {
    const res = await coordinator.delegateSubtask('parent_fault', 'Crashing Task', {
      code: 'throw new Error("Worker thread explosive failure");'
    });

    assert.equal(res.completed, false);
    assert.ok(res.error.message.includes('Worker thread explosive failure'));
    assert.equal(coordinator.getActiveSubagentCount('parent_fault'), 0);

    // Prove worker pool continues functioning after worker error
    const successRes = await coordinator.delegateSubtask('parent_recovery', 'Normal Task', {
      payload: { value: 42 }
    });

    assert.equal(successRes.completed, true);
    assert.equal(successRes.result, 42);
  } finally {
    pool.terminate();
  }
});
