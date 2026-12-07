/* ===========================================================================
 * FRIDAY 2.0 — Multi-Agent & Workers: Real Worker Thread Pool
 * ---------------------------------------------------------------------------
 * Implements bounded concurrent task execution using real Node.js Worker
 * Threads (node:worker_threads) with an explicit message protocol, queue
 * bounds, task tracking, and preemptive/cooperative in-flight cancellation.
 *
 * Invariants (Master Contract §16, §17):
 *   - Computation is executed in real Worker Threads (≠ main-thread).
 *   - Concurrency is strictly bounded and ownership-aware.
 *   - In-flight tasks can be cancelled cooperatively and preemptively.
 * ========================================================================= */

'use strict';

const { Worker } = require('node:worker_threads');
const path = require('path');
const { OperationCancelledError } = require('../runtime/cancellation.cjs');

class PoolExhaustedError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'PoolExhaustedError';
    this.code = 'ERR_POOL_EXHAUSTED';
    this.details = details;
  }
}

class WorkerPool {
  constructor(options = {}) {
    this.maxConcurrent = options.maxConcurrent || 2;
    this.maxQueueSize = options.maxQueueSize || 50;
    this.workerScript = options.workerScript || path.join(__dirname, 'worker_thread_runner.cjs');

    this.workers = [];
    this.queue = [];
    this.isTerminated = false;
    this._taskIdCounter = 0;

    this._initWorkers();
  }

  _initWorkers() {
    for (let i = 0; i < this.maxConcurrent; i++) {
      this._spawnWorker(i);
    }
  }

  _spawnWorker(id) {
    const worker = new Worker(this.workerScript);
    const workerEntry = {
      id,
      worker,
      isBusy: false,
      currentTaskId: null,
      currentTask: null,
      resolve: null,
      reject: null
    };

    worker.on('message', (msg) => {
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'TASK_STARTED') {
        if (workerEntry.currentTask && typeof workerEntry.currentTask.onStarted === 'function') {
          try {
            workerEntry.currentTask.onStarted(msg.taskId);
          } catch {}
        }
        return;
      }

      if (msg.type === 'TASK_COMPLETED') {
        const resolve = workerEntry.resolve;
        this._releaseWorker(workerEntry);
        if (resolve) resolve(msg.result);
        this._drainQueue();
        return;
      }

      if (msg.type === 'TASK_CANCELLED') {
        const reject = workerEntry.reject;
        this._releaseWorker(workerEntry);
        if (reject) reject(new OperationCancelledError(msg.reason || 'Worker task cancelled'));
        this._drainQueue();
        return;
      }

      if (msg.type === 'TASK_FAILED') {
        const reject = workerEntry.reject;
        const err = new Error(msg.error.message || 'Worker task failed');
        err.name = msg.error.name || 'Error';
        err.code = msg.error.code || 'ERR_WORKER_TASK';
        err.stack = msg.error.stack;
        this._releaseWorker(workerEntry);
        if (reject) reject(err);
        this._drainQueue();
        return;
      }
    });

    worker.on('error', (err) => {
      if (workerEntry.isBusy && workerEntry.reject) {
        const reject = workerEntry.reject;
        this._replaceDeadWorker(workerEntry);
        reject(err);
        this._drainQueue();
      }
    });

    worker.on('exit', (exitCode) => {
      if (!this.isTerminated && workerEntry.isBusy && workerEntry.reject) {
        const reject = workerEntry.reject;
        this._replaceDeadWorker(workerEntry);
        reject(new Error(`Worker thread exited unexpectedly with code ${exitCode}`));
        this._drainQueue();
      }
    });

    this.workers.push(workerEntry);
  }

  _replaceDeadWorker(deadEntry) {
    const idx = this.workers.indexOf(deadEntry);
    if (idx !== -1) {
      this.workers.splice(idx, 1);
    }
    try {
      deadEntry.worker.terminate();
    } catch {}
    if (!this.isTerminated) {
      this._spawnWorker(deadEntry.id);
    }
  }

  _releaseWorker(workerEntry) {
    workerEntry.isBusy = false;
    workerEntry.currentTaskId = null;
    workerEntry.currentTask = null;
    workerEntry.resolve = null;
    workerEntry.reject = null;
  }

  /**
   * Dispatches task to execute in a real Worker Thread.
   */
  async runTask(taskDef, context = {}) {
    if (this.isTerminated) {
      throw new Error('Worker pool is terminated.');
    }

    const taskId = (taskDef && taskDef.taskId) || context.childTaskId || (`wt_${++this._taskIdCounter}_${Date.now()}`);

    let taskType = 'FUNCTION';
    let payload = context;
    let code = null;
    let onStarted = (taskDef && taskDef.onStarted) || context.onStarted || null;

    if (typeof taskDef === 'function') {
      const fnStr = taskDef.toString();
      code = `return (${fnStr})(context, signal, isCancelled);`;
    } else if (typeof taskDef === 'object' && taskDef !== null) {
      taskType = taskDef.taskType || (taskDef.code ? 'EVAL' : 'FUNCTION');
      payload = taskDef.payload || context;
      code = taskDef.code || null;
      if (taskDef.onStarted) onStarted = taskDef.onStarted;
    }

    const taskItem = {
      taskId,
      taskType,
      payload,
      code,
      onStarted
    };

    // Find idle worker
    const idleWorker = this.workers.find(w => !w.isBusy);

    if (!idleWorker) {
      if (this.queue.length >= this.maxQueueSize) {
        throw new PoolExhaustedError(
          `Worker pool queue limit (${this.maxQueueSize}) exceeded.`,
          { maxQueueSize: this.maxQueueSize, activeWorkers: this.activeWorkers }
        );
      }

      return new Promise((resolve, reject) => {
        this.queue.push({ taskItem, resolve, reject });
      });
    }

    return this._dispatchToWorker(idleWorker, taskItem);
  }

  _dispatchToWorker(workerEntry, taskItem) {
    return new Promise((resolve, reject) => {
      workerEntry.isBusy = true;
      workerEntry.currentTaskId = taskItem.taskId;
      workerEntry.currentTask = taskItem;
      workerEntry.resolve = resolve;
      workerEntry.reject = reject;

      workerEntry.worker.postMessage({
        type: 'EXECUTE_TASK',
        taskId: taskItem.taskId,
        taskType: taskItem.taskType,
        payload: taskItem.payload,
        code: taskItem.code
      });
    });
  }

  _drainQueue() {
    if (this.queue.length === 0 || this.isTerminated) return;
    const idleWorker = this.workers.find(w => !w.isBusy);
    if (!idleWorker) return;

    const next = this.queue.shift();
    this._dispatchToWorker(idleWorker, next.taskItem)
      .then(next.resolve, next.reject);
  }

  /**
   * In-flight task cancellation.
   */
  cancelTask(taskId, reason = 'Task cancelled by coordinator') {
    // 1. Check if waiting in queue
    const queueIdx = this.queue.findIndex(item => item.taskItem.taskId === taskId);
    if (queueIdx !== -1) {
      const [removed] = this.queue.splice(queueIdx, 1);
      removed.reject(new OperationCancelledError(reason));
      return true;
    }

    // 2. Check if currently active on a worker thread
    const busyWorker = this.workers.find(w => w.isBusy && w.currentTaskId === taskId);
    if (!busyWorker) return false;

    // Send in-flight cancellation message to worker thread
    busyWorker.worker.postMessage({
      type: 'CANCEL_TASK',
      taskId,
      reason
    });

    // Hard termination fallback: if thread doesn't exit within 150ms, forcefully terminate and respawn
    setTimeout(() => {
      if (busyWorker.isBusy && busyWorker.currentTaskId === taskId) {
        const reject = busyWorker.reject;
        this._replaceDeadWorker(busyWorker);
        if (reject) reject(new OperationCancelledError(reason));
        this._drainQueue();
      }
    }, 150).unref();

    return true;
  }

  terminate() {
    this.isTerminated = true;
    while (this.queue.length > 0) {
      const item = this.queue.shift();
      item.reject(new Error('Worker pool terminated while waiting.'));
    }
    for (const w of this.workers) {
      try {
        w.worker.terminate();
      } catch {}
    }
    this.workers = [];
  }

  get activeWorkers() {
    return this.workers.filter(w => w.isBusy).length;
  }

  get stats() {
    return {
      activeWorkers: this.activeWorkers,
      queuedTasks: this.queue.length,
      maxConcurrent: this.maxConcurrent
    };
  }
}

module.exports = { WorkerPool, PoolExhaustedError };
