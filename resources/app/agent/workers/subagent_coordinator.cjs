/* ===========================================================================
 * FRIDAY 2.0 — Multi-Agent & Workers: Subagent Coordinator
 * ---------------------------------------------------------------------------
 * Coordinates parent-child subagent delegation with real Worker Thread
 * execution, in-flight cancellation cascades, fault isolation, and
 * desktop peripheral lease exclusivity.
 *
 * Invariants (Master Contract §16, §17):
 *   - Desktop interaction exclusivity: only ONE agent may hold desktop.mouse
 *     or desktop.keyboard at any time.
 *   - Parent cancellation cascades immediately to all active subagents,
 *     including those currently running in worker threads.
 *   - Subagent failure is isolated and does not crash supervisor.
 * ========================================================================= */

'use strict';

const { WorkerPool } = require('./worker_pool.cjs');
const { OperationCancelledError } = require('../runtime/cancellation.cjs');

class SubagentDelegationError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'SubagentDelegationError';
    this.code = 'ERR_SUBAGENT_DELEGATION';
    this.details = details;
  }
}

class SubagentCoordinator {
  constructor(options = {}) {
    this.pool = options.workerPool || new WorkerPool();
    this.leaseManager = options.leaseManager || null;
    this.activeSubagents = new Map(); // parentTaskId -> Set of childTasks
  }

  /**
   * Spawns and delegates a sub-goal to a worker thread task.
   *
   * @param {string} parentTaskId - Parent task ID
   * @param {string} subGoal - Subagent goal description
   * @param {object|Function} taskDef - Worker execution descriptor or function
   * @param {object} options - Options including parent CancellationToken, requiresDesktop, onStarted
   */
  async delegateSubtask(parentTaskId, subGoal, taskDef, options = {}) {
    if (!parentTaskId || !subGoal || !taskDef) {
      throw new TypeError('parentTaskId, subGoal, and taskDef are required.');
    }

    const childTaskId = `${parentTaskId}_sub_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const parentToken = options.token || null;

    if (parentToken && parentToken.isCancellationRequested) {
      throw new Error(`Cannot delegate subtask: parent task '${parentTaskId}' is already cancelled.`);
    }

    // Register active child
    if (!this.activeSubagents.has(parentTaskId)) {
      this.activeSubagents.set(parentTaskId, new Set());
    }
    const children = this.activeSubagents.get(parentTaskId);
    children.add(childTaskId);

    let desktopLeaseHeld = false;
    let unregisterCancel = null;

    try {
      if (options.requiresDesktop && this.leaseManager) {
        // Desktop peripheral mutual exclusivity
        this.leaseManager.acquireLease('desktop.mouse', childTaskId);
        desktopLeaseHeld = true;
      }

      // Check parent cancellation before dispatching
      if (parentToken && parentToken.isCancellationRequested) {
        throw new OperationCancelledError(parentToken.reason || 'Parent task cancelled before subagent execution.');
      }

      // In-flight cancellation cascade listener:
      // When parent cancellation fires while child is actively executing in a worker thread,
      // propagate cancellation immediately to the child!
      if (parentToken) {
        unregisterCancel = parentToken.onCancelled((reason) => {
          this.cancelSubtask(childTaskId, reason);
        });
      }

      // Construct thread execution descriptor
      const runnerDef = typeof taskDef === 'object' && taskDef !== null
        ? { ...taskDef, taskId: childTaskId }
        : {
            taskId: childTaskId,
            taskType: 'FUNCTION',
            code: typeof taskDef === 'function' ? `return (${taskDef.toString()})(context, signal, isCancelled);` : null,
            payload: { childTaskId, parentTaskId, subGoal }
          };

      const result = await this.pool.runTask(runnerDef, {
        childTaskId,
        parentTaskId,
        subGoal,
        onStarted: options.onStarted
      });

      return {
        completed: true,
        childTaskId,
        parentTaskId,
        result
      };

    } catch (err) {
      // Cancellation outcome detection
      const isCancelled = err instanceof OperationCancelledError ||
                          err.code === 'OPERATION_CANCELLED' ||
                          (parentToken && parentToken.isCancellationRequested);

      if (isCancelled) {
        return {
          completed: false,
          cancelled: true,
          reason: (parentToken && parentToken.reason) || err.reason || err.message,
          childTaskId,
          parentTaskId
        };
      }

      // Fault isolation: Wrap failure in structured error response
      return {
        completed: false,
        childTaskId,
        parentTaskId,
        error: {
          name: err.name || 'Error',
          message: err.message,
          code: err.code || 'ERR_SUBAGENT_FAILED'
        }
      };

    } finally {
      if (unregisterCancel) {
        unregisterCancel();
      }

      if (desktopLeaseHeld && this.leaseManager) {
        try {
          this.leaseManager.releaseLease('desktop.mouse', childTaskId);
        } catch {}
      }

      children.delete(childTaskId);
      if (children.size === 0) {
        this.activeSubagents.delete(parentTaskId);
      }
    }
  }

  cancelSubtask(childTaskId, reason = 'Subagent cancelled by parent') {
    return this.pool.cancelTask(childTaskId, reason);
  }

  getActiveSubagentCount(parentTaskId) {
    const set = this.activeSubagents.get(parentTaskId);
    return set ? set.size : 0;
  }
}

module.exports = { SubagentCoordinator, SubagentDelegationError };
