/* ===========================================================================
 * FRIDAY 2.0 — Agent Runtime: Task Manager & Desktop Concurrency Coordinator
 * ---------------------------------------------------------------------------
 * Coordinates the in-memory registry of active and completed tasks, enforces
 * single-task desktop interaction exclusivity, and manages task lifecycle.
 *
 * Invariants:
 *   - Desktop Exclusivity: Only one task may execute desktop interaction
 *     (mouse, keyboard, focus) at any given moment.
 *   - Duplicate ID Rejection: Duplicate task IDs throw an error.
 *   - Clean Teardown: Cancelling or completing a task automatically releases
 *     all held resource leases.
 * ========================================================================= */

'use strict';

const { Task } = require('./task.cjs');
const { TASK_STATES, isTerminalTaskState } = require('./task_state.cjs');
const { ExecutionContext } = require('./execution_context.cjs');
const { defaultLeaseManager, RESOURCE_TYPES } = require('../policy/resource_leases.cjs');
const { defaultEventBus, AGENT_EVENTS } = require('./agent_events.cjs');

/**
 * Manages the task lifecycle, task registry, and concurrency controls.
 */
class TaskManager {
  constructor(options = {}) {
    this.maxRetainedTasks = options.maxRetainedTasks || 1000;
    this.leaseManager = options.leaseManager || defaultLeaseManager;
    this._tasks = new Map(); // taskId -> Task
    this._activeDesktopTaskId = null;

    // Listen to task terminal states to automatically release leases & desktop lock
    defaultEventBus.on(AGENT_EVENTS.TASK_STATE_CHANGED, (evt) => {
      if (evt && evt.toState && isTerminalTaskState(evt.toState)) {
        this.cleanupTask(evt.taskId);
      }
    });
  }

  /**
   * Creates and registers a new Task.
   */
  createTask(goal, options = {}) {
    if (options.id && this._tasks.has(options.id)) {
      throw new Error(`Task with id '${options.id}' already exists.`);
    }

    const context = new ExecutionContext({
      taskId: options.id,
      sessionId: options.sessionId,
      origin: options.origin,
      tags: options.tags
    });

    const task = new Task({
      id: options.id,
      goal,
      metadata: options.metadata,
      context
    });

    // Enforce max capacity by evicting oldest terminal tasks
    if (this._tasks.size >= this.maxRetainedTasks) {
      this._evictOldestTerminalTask();
    }

    this._tasks.set(task.id, task);
    return task;
  }

  /**
   * Retrieves a task by ID.
   */
  getTask(taskId) {
    return this._tasks.get(taskId) || null;
  }

  /**
   * Lists tasks matching an optional filter.
   */
  listTasks(filter = {}) {
    let result = Array.from(this._tasks.values());

    if (filter.state) {
      result = result.filter(t => t.state === filter.state);
    }
    if (filter.isTerminal !== undefined) {
      result = result.filter(t => t.isTerminal === filter.isTerminal);
    }
    if (filter.origin) {
      result = result.filter(t => t.context && t.context.metadata && t.context.metadata.origin === filter.origin);
    }

    return result;
  }

  /**
   * Cancels a task and releases all associated leases.
   */
  cancelTask(taskId, reason = 'Cancelled via TaskManager.') {
    const task = this.getTask(taskId);
    if (!task) {
      return false;
    }

    task.cancel(reason);
    this.cleanupTask(taskId);
    return true;
  }

  /**
   * Checks if taskId can acquire desktop interaction lock.
   */
  canAcquireDesktop(taskId) {
    if (!this._activeDesktopTaskId) return true;
    return this._activeDesktopTaskId === taskId;
  }

  /**
   * Acquires the exclusive desktop interaction lock for a task.
   * Atomically leases desktop.focus, desktop.keyboard, and desktop.mouse.
   */
  acquireDesktopLock(taskId, ttlMs = 30000) {
    if (this._activeDesktopTaskId && this._activeDesktopTaskId !== taskId) {
      const activeTask = this.getTask(this._activeDesktopTaskId);
      if (activeTask && !activeTask.isTerminal) {
        throw new Error(`Desktop interaction is currently locked by task '${this._activeDesktopTaskId}'.`);
      }
      // Stale lock from finished task
      this._activeDesktopTaskId = null;
    }

    // Atomically acquire canonical desktop leases
    const leases = this.leaseManager.acquireLeases([
      RESOURCE_TYPES.DESKTOP_FOCUS,
      RESOURCE_TYPES.DESKTOP_KEYBOARD,
      RESOURCE_TYPES.DESKTOP_MOUSE
    ], taskId, ttlMs);

    const task = this.getTask(taskId);
    if (task && task.context) {
      for (const lease of leases) {
        task.context.addLease(lease);
      }
    }

    this._activeDesktopTaskId = taskId;
    return leases;
  }

  /**
   * Releases desktop interaction lock held by taskId.
   */
  releaseDesktopLock(taskId) {
    if (this._activeDesktopTaskId === taskId) {
      this._activeDesktopTaskId = null;
    }

    this.leaseManager.releaseLease(RESOURCE_TYPES.DESKTOP_MOUSE, taskId);
    this.leaseManager.releaseLease(RESOURCE_TYPES.DESKTOP_KEYBOARD, taskId);
    this.leaseManager.releaseLease(RESOURCE_TYPES.DESKTOP_FOCUS, taskId);

    const task = this.getTask(taskId);
    if (task && task.context) {
      for (const lease of task.context.getLeases()) {
        if (lease.resource.startsWith('desktop.')) {
          task.context.removeLease(lease.leaseId);
        }
      }
    }
  }

  /**
   * Cleans up all resources, desktop lock, and leases for a task.
   */
  cleanupTask(taskId) {
    if (this._activeDesktopTaskId === taskId) {
      this._activeDesktopTaskId = null;
    }
    this.leaseManager.releaseAllForTask(taskId);

    const task = this.getTask(taskId);
    if (task && task.context) {
      task.context.dispose('Task completed or cleaned up.');
    }
  }

  /**
   * Evicts the oldest terminal task from memory to prevent unbounded memory growth.
   * @internal
   */
  _evictOldestTerminalTask() {
    for (const [id, task] of this._tasks.entries()) {
      if (task.isTerminal) {
        this._tasks.delete(id);
        return;
      }
    }
  }
}

// Global default TaskManager
const defaultTaskManager = new TaskManager();

module.exports = {
  TaskManager,
  defaultTaskManager
};
