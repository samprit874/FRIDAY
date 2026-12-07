/* ===========================================================================
 * FRIDAY 2.0 — Worker Thread Runner Script
 * ---------------------------------------------------------------------------
 * Executed inside real Node.js Worker Threads (node:worker_threads).
 * Implements a strict message protocol for task execution, progress,
 * error isolation, and in-flight cooperative cancellation.
 * ========================================================================= */

'use strict';

const { parentPort, isMainThread } = require('node:worker_threads');

if (isMainThread) {
  throw new Error('worker_thread_runner.cjs must not be executed on the main thread.');
}

let activeTaskId = null;
let isCancelled = false;
let abortController = null;

parentPort.on('message', async (msg) => {
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'CANCEL_TASK') {
    if (activeTaskId === msg.taskId || !msg.taskId) {
      isCancelled = true;
      if (abortController) {
        abortController.abort(msg.reason || 'Cancelled by parent thread');
      }
    }
    return;
  }

  if (msg.type === 'EXECUTE_TASK') {
    const { taskId, taskType, payload, code } = msg;
    activeTaskId = taskId;
    isCancelled = false;
    abortController = new AbortController();

    // Signal main thread that worker has physically started execution
    parentPort.postMessage({ type: 'TASK_STARTED', taskId });

    try {
      let result;

      if (taskType === 'CPU_INTENSIVE') {
        // Real heavy CPU computation in thread
        const iterations = (payload && payload.iterations) || 20000000;
        let count = 0;
        for (let i = 2; i < iterations; i++) {
          if (isCancelled || abortController.signal.aborted) {
            parentPort.postMessage({
              type: 'TASK_CANCELLED',
              taskId,
              reason: msg.reason || 'Cancelled during CPU computation'
            });
            return;
          }
          // Prime check or math operations
          let isPrime = true;
          const limit = Math.floor(Math.sqrt(i));
          for (let j = 2; j <= limit; j++) {
            if (i % j === 0) {
              isPrime = false;
              break;
            }
          }
          if (isPrime) count++;
        }
        result = { primesFound: count, iterations };

      } else if (taskType === 'LOOP' || taskType === 'SLEEP_OR_LOOP') {
        const totalMs = (payload && payload.durationMs) || 1000;
        const interval = 10;
        let elapsed = 0;

        while (elapsed < totalMs) {
          if (isCancelled || abortController.signal.aborted) {
            parentPort.postMessage({
              type: 'TASK_CANCELLED',
              taskId,
              reason: 'Cancelled during active loop execution'
            });
            return;
          }
          await new Promise(r => setTimeout(r, interval));
          elapsed += interval;
        }
        result = { completedDurationMs: elapsed };

      } else if (code) {
        // Execute dynamic code in thread
        const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
        const fn = new AsyncFunction('context', 'signal', 'isCancelled', code);
        result = await fn(
          payload || {},
          abortController.signal,
          () => isCancelled || abortController.signal.aborted
        );

      } else if (payload && typeof payload.value !== 'undefined') {
        result = payload.value;
      } else {
        result = { executed: true, taskId };
      }

      if (isCancelled || abortController.signal.aborted) {
        parentPort.postMessage({
          type: 'TASK_CANCELLED',
          taskId,
          reason: 'Cancelled during execution'
        });
      } else {
        parentPort.postMessage({ type: 'TASK_COMPLETED', taskId, result });
      }

    } catch (err) {
      if (isCancelled || abortController.signal.aborted) {
        parentPort.postMessage({
          type: 'TASK_CANCELLED',
          taskId,
          reason: err.message || 'Cancelled'
        });
      } else {
        parentPort.postMessage({
          type: 'TASK_FAILED',
          taskId,
          error: {
            name: err.name || 'Error',
            message: err.message,
            stack: err.stack,
            code: err.code || 'ERR_WORKER_EXECUTION'
          }
        });
      }
    } finally {
      activeTaskId = null;
      isCancelled = false;
      abortController = null;
    }
  }
});
