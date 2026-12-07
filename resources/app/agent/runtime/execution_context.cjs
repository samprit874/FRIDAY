/* ===========================================================================
 * FRIDAY 2.0 — Agent Runtime: Isolated ExecutionContext
 * ---------------------------------------------------------------------------
 * Provides an isolated, per-task runtime environment holding working blackboard
 * memory, cooperative cancellation token, resource leases, and environment metadata.
 *
 * Invariants:
 *   - Strict Task Isolation: Blackboard memory is backed by a private Map instance.
 *     Zero cross-task memory leaks; no shared global prototypes.
 *   - Defensive Redaction: getSanitizedSnapshot() strips/redacts credentials
 *     before telemetry or serialization.
 * ========================================================================= */

'use strict';

const { CancellationTokenSource } = require('./cancellation.cjs');
const { redactSecrets } = require('../../services/recovery_manager.cjs');

/**
 * Isolated execution context for a task.
 */
class ExecutionContext {
  constructor(options = {}) {
    this.taskId = options.taskId || `task_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    this.sessionId = options.sessionId || null;
    this.cancellationTokenSource = options.cancellationTokenSource || new CancellationTokenSource();
    this.token = this.cancellationTokenSource.token;

    // Private isolated blackboard storage
    this._blackboard = new Map();

    // Tracked resource leases held by this task
    this._leases = new Map(); // leaseId -> leaseObj

    // Environment metadata
    this.metadata = Object.seal({
      createdAt: new Date().toISOString(),
      origin: options.origin || 'unknown',
      cwd: options.cwd || process.cwd(),
      platform: process.platform,
      tags: Array.isArray(options.tags) ? [...options.tags] : []
    });
  }

  /**
   * Sets a value in the task's private blackboard.
   */
  set(key, value) {
    if (typeof key !== 'string' || key.length === 0) {
      throw new TypeError('Blackboard key must be a non-empty string.');
    }
    this._blackboard.set(key, value);
    return this;
  }

  /**
   * Retrieves a value from the task's blackboard.
   */
  get(key, defaultValue = undefined) {
    if (!this._blackboard.has(key)) {
      return defaultValue;
    }
    return this._blackboard.get(key);
  }

  /**
   * Checks if a key exists in the blackboard.
   */
  has(key) {
    return this._blackboard.has(key);
  }

  /**
   * Deletes a key from the blackboard.
   */
  delete(key) {
    return this._blackboard.delete(key);
  }

  /**
   * Clears all blackboard memory for this context.
   */
  clear() {
    this._blackboard.clear();
  }

  /**
   * Returns an array of all blackboard keys.
   */
  keys() {
    return Array.from(this._blackboard.keys());
  }

  /**
   * Adds an acquired resource lease to this context.
   */
  addLease(lease) {
    if (!lease || !lease.leaseId) {
      throw new TypeError('Invalid lease object: leaseId required.');
    }
    this._leases.set(lease.leaseId, lease);
  }

  /**
   * Removes a released resource lease from this context.
   */
  removeLease(leaseId) {
    return this._leases.delete(leaseId);
  }

  /**
   * Returns all active leases tracked by this context.
   */
  getLeases() {
    return Array.from(this._leases.values());
  }

  /**
   * Checks if this context holds an active lease for a specific resource type.
   */
  hasLease(resource) {
    for (const lease of this._leases.values()) {
      if (lease.resource === resource && lease.expiresAt > Date.now()) {
        return true;
      }
    }
    return false;
  }

  /**
   * Exports a sanitized snapshot of the blackboard and context state.
   * Defensively redacts any sensitive keys or values.
   */
  getSanitizedSnapshot() {
    const rawData = {};
    for (const [k, v] of this._blackboard.entries()) {
      rawData[k] = v;
    }

    return {
      taskId: this.taskId,
      sessionId: this.sessionId,
      isCancelled: this.token.isCancellationRequested,
      cancellationReason: this.token.reason,
      blackboard: redactSecrets(rawData),
      leases: Array.from(this._leases.values()).map(l => ({
        leaseId: l.leaseId,
        resource: l.resource,
        expiresAt: l.expiresAt
      })),
      metadata: { ...this.metadata }
    };
  }

  /**
   * Creates a child execution context for a sub-step or sub-agent.
   * Inherits cancellation from parent; receives independent blackboard copy.
   */
  createChildContext(options = {}) {
    const childCts = CancellationTokenSource.createLinked(this.token);

    const child = new ExecutionContext({
      taskId: options.taskId || `${this.taskId}_child_${Date.now()}`,
      sessionId: this.sessionId,
      cancellationTokenSource: childCts,
      origin: this.metadata.origin,
      tags: [...this.metadata.tags]
    });

    // Copy current blackboard values to child (shallow clone for isolation)
    for (const [k, v] of this._blackboard.entries()) {
      child.set(k, v);
    }

    return child;
  }

  /**
   * Disposes the context and cancels its token source.
   */
  dispose(reason = 'Context disposed.') {
    this.cancellationTokenSource.cancel(reason);
    this.cancellationTokenSource.dispose();
    this.clear();
    this._leases.clear();
  }
}

module.exports = {
  ExecutionContext
};
