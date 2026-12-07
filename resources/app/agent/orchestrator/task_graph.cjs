/* ===========================================================================
 * FRIDAY 2.0 — Orchestrator: Task Graph & Dependency DAG
 * ---------------------------------------------------------------------------
 * Implements a Directed Acyclic Graph (DAG) for decomposing user goals into
 * parallel, prioritized, and dependency-aware subtasks across specialized agents.
 *
 * Invariants:
 *   - Cycle-Free: Rejects cyclic dependencies upon insertion.
 *   - Fault Isolation: Failure of one node cancels only its direct dependents,
 *     allowing independent branches to continue execution.
 *   - Priority Ordering: Ready tasks are dispatched in priority order (P0-P3).
 *   - Hierarchical Cancellation: Parent cancellation cascades down all nodes.
 * ========================================================================= */

'use strict';

const { TASK_PRIORITIES } = require('../runtime/concurrency_controller.cjs');
const { CancellationTokenSource } = require('../runtime/cancellation.cjs');

const TASK_NODE_STATES = Object.freeze({
  PENDING: 'PENDING',
  READY: 'READY',
  RUNNING: 'RUNNING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
  CANCELLED: 'CANCELLED'
});

class TaskGraph {
  constructor(options = {}) {
    this.id = options.id || `graph_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    this.rootGoal = options.rootGoal || '';
    this.nodes = new Map(); // taskId -> Node
    this.cts = new CancellationTokenSource();
    this.logger = options.logger || console;
  }

  get token() {
    return this.cts.token;
  }

  /**
   * Adds a task node to the graph.
   *
   * @param {object} taskDef
   * @param {string} taskDef.id - Unique task identifier
   * @param {string} taskDef.agentType - 'browser' | 'coding' | 'discord' | 'windows' | 'media' | 'vision'
   * @param {string} taskDef.goal - Subtask goal
   * @param {number} [taskDef.priority=TASK_PRIORITIES.P1]
   * @param {string[]} [taskDef.dependencies=[]] - Array of task IDs this task depends on
   * @param {object} [taskDef.metadata={}]
   */
  addTask(taskDef) {
    if (!taskDef || !taskDef.id || !taskDef.agentType || !taskDef.goal) {
      throw new TypeError('Task node requires id, agentType, and goal.');
    }
    if (this.nodes.has(taskDef.id)) {
      throw new Error(`Task with id '${taskDef.id}' already exists in graph.`);
    }

    const dependencies = Array.isArray(taskDef.dependencies) ? [...taskDef.dependencies] : [];
    const priority = taskDef.priority !== undefined ? taskDef.priority : TASK_PRIORITIES.P1;

    const node = {
      id: taskDef.id,
      agentType: taskDef.agentType.toLowerCase(),
      goal: taskDef.goal,
      priority,
      dependencies,
      dependents: [],
      metadata: taskDef.metadata || {},
      state: dependencies.length === 0 ? TASK_NODE_STATES.READY : TASK_NODE_STATES.PENDING,
      result: null,
      error: null,
      startedAt: null,
      completedAt: null
    };

    if (dependencies.includes(taskDef.id)) {
      throw new Error(`Adding task '${taskDef.id}' creates a cyclic dependency in TaskGraph (self-dependency).`);
    }

    this.nodes.set(node.id, node);

    // Register dependency links
    for (const depId of dependencies) {
      if (this.nodes.has(depId)) {
        this.nodes.get(depId).dependents.push(node.id);
      }
    }

    // Verify no cycles
    if (this._detectCycle()) {
      // Rollback
      this.nodes.delete(node.id);
      for (const depId of dependencies) {
        if (this.nodes.has(depId)) {
          const arr = this.nodes.get(depId).dependents;
          const idx = arr.indexOf(node.id);
          if (idx !== -1) arr.splice(idx, 1);
        }
      }
      throw new Error(`Adding task '${node.id}' creates a cyclic dependency in TaskGraph.`);
    }

    return node;
  }

  /**
   * Returns all tasks that have all dependencies satisfied and are ready to run.
   * Sorted by priority ascending (P0 before P1 before P2).
   */
  getReadyTasks() {
    const ready = [];
    for (const node of this.nodes.values()) {
      if (node.state === TASK_NODE_STATES.PENDING || node.state === TASK_NODE_STATES.READY) {
        // Verify all dependencies completed successfully
        const allDepsSatisfied = node.dependencies.every(depId => {
          const dep = this.nodes.get(depId);
          return dep && dep.state === TASK_NODE_STATES.COMPLETED;
        });

        if (allDepsSatisfied) {
          node.state = TASK_NODE_STATES.READY;
          ready.push(node);
        }
      }
    }

    // Sort by priority (0=P0 is highest)
    ready.sort((a, b) => a.priority - b.priority);
    return ready;
  }

  markStarted(taskId) {
    const node = this.nodes.get(taskId);
    if (!node) return;
    node.state = TASK_NODE_STATES.RUNNING;
    node.startedAt = Date.now();
  }

  markCompleted(taskId, result) {
    const node = this.nodes.get(taskId);
    if (!node) return;
    node.state = TASK_NODE_STATES.COMPLETED;
    node.result = result;
    node.completedAt = Date.now();
  }

  markFailed(taskId, error) {
    const node = this.nodes.get(taskId);
    if (!node) return;
    node.state = TASK_NODE_STATES.FAILED;
    node.error = error instanceof Error ? error.message : String(error);
    node.completedAt = Date.now();

    // Cascading cancel to direct and indirect dependents
    this._cancelDependents(taskId, `Upstream dependency '${taskId}' failed: ${node.error}`);
  }

  _cancelDependents(failedTaskId, reason) {
    const failedNode = this.nodes.get(failedTaskId);
    if (!failedNode) return;

    for (const depId of failedNode.dependents) {
      const dep = this.nodes.get(depId);
      if (dep && (dep.state === TASK_NODE_STATES.PENDING || dep.state === TASK_NODE_STATES.READY)) {
        dep.state = TASK_NODE_STATES.CANCELLED;
        dep.error = reason;
        dep.completedAt = Date.now();
        this._cancelDependents(depId, reason);
      }
    }
  }

  cancelAll(reason = 'Task graph cancelled') {
    this.cts.cancel(reason);
    for (const node of this.nodes.values()) {
      if (node.state === TASK_NODE_STATES.PENDING || node.state === TASK_NODE_STATES.READY || node.state === TASK_NODE_STATES.RUNNING) {
        node.state = TASK_NODE_STATES.CANCELLED;
        node.error = reason;
        node.completedAt = Date.now();
      }
    }
  }

  isComplete() {
    for (const node of this.nodes.values()) {
      if (node.state === TASK_NODE_STATES.PENDING || node.state === TASK_NODE_STATES.READY || node.state === TASK_NODE_STATES.RUNNING) {
        return false;
      }
    }
    return true;
  }

  hasFailures() {
    for (const node of this.nodes.values()) {
      if (node.state === TASK_NODE_STATES.FAILED) return true;
    }
    return false;
  }

  getAllResults() {
    const results = {};
    for (const [id, node] of this.nodes.entries()) {
      results[id] = {
        agentType: node.agentType,
        goal: node.goal,
        state: node.state,
        result: node.result,
        error: node.error,
        latencyMs: (node.completedAt && node.startedAt) ? (node.completedAt - node.startedAt) : 0
      };
    }
    return results;
  }

  _detectCycle() {
    const visited = new Set();
    const recStack = new Set();

    const dfs = (nodeId) => {
      visited.add(nodeId);
      recStack.add(nodeId);

      const node = this.nodes.get(nodeId);
      if (node && node.dependents) {
        for (const depId of node.dependents) {
          if (!visited.has(depId)) {
            if (dfs(depId)) return true;
          } else if (recStack.has(depId)) {
            return true;
          }
        }
      }

      recStack.delete(nodeId);
      return false;
    };

    for (const nodeId of this.nodes.keys()) {
      if (!visited.has(nodeId)) {
        if (dfs(nodeId)) return true;
      }
    }
    return false;
  }
}

module.exports = {
  TASK_NODE_STATES,
  TaskGraph
};
