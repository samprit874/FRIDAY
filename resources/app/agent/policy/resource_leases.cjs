/* ===========================================================================
 * FRIDAY 2.0 — Agent Policy: Resource Leases & Deadlock Prevention
 * ---------------------------------------------------------------------------
 * Implements strict mutual-exclusion locking on desktop peripherals and
 * filesystem operations with canonical resource ordering to prevent deadlocks.
 *
 * Invariants:
 *   - Canonical Ordering: To prevent ABBA deadlocks, multi-resource acquisitions
 *     must follow strictly ascending canonical rank order.
 *   - Atomic Multi-Lease: If any lease in a batch cannot be acquired, all
 *     temporarily held leases in the transaction are rolled back immediately.
 *   - Exclusivity: Only one task can hold desktop interaction locks (mouse, keyboard, focus)
 *     or destructive filesystem operations (filesystem.delete) at any time.
 *   - Lease Expiration & Reaping: Stalled tasks cannot permanently deadlock resources;
 *     expired leases are automatically reaped and emitted as LEASE_EXPIRED.
 *   - Non-owner release attempts throw UnauthorizedLeaseReleaseError.
 * ========================================================================= */

'use strict';

const crypto = require('crypto');
const { defaultEventBus, AGENT_EVENTS } = require('../runtime/agent_events.cjs');

/**
 * Canonical Resource Names.
 */
const RESOURCE_TYPES = Object.freeze({
  GLOBAL_INPUT: 'global.input',
  BROWSER_SESSION: 'browser.session',
  DESKTOP_FOCUS: 'desktop.focus',
  DESKTOP_KEYBOARD: 'desktop.keyboard',
  DESKTOP_MOUSE: 'desktop.mouse',
  FILESYSTEM_WRITE: 'filesystem.write',
  FILESYSTEM_DELETE: 'filesystem.delete'
});

/**
 * Strict Canonical Ordering Rank.
 * Prevents deadlocks (e.g. Task 1 holds keyboard and requests mouse;
 * Task 2 holds mouse and requests keyboard).
 */
const CANONICAL_RESOURCE_ORDER = Object.freeze({
  [RESOURCE_TYPES.GLOBAL_INPUT]: 1,
  [RESOURCE_TYPES.BROWSER_SESSION]: 2,
  [RESOURCE_TYPES.DESKTOP_FOCUS]: 3,
  [RESOURCE_TYPES.DESKTOP_KEYBOARD]: 4,
  [RESOURCE_TYPES.DESKTOP_MOUSE]: 5,
  [RESOURCE_TYPES.FILESYSTEM_WRITE]: 6,
  [RESOURCE_TYPES.FILESYSTEM_DELETE]: 7
});

function getResourceRank(resource) {
  if (CANONICAL_RESOURCE_ORDER[resource] !== undefined) {
    return CANONICAL_RESOURCE_ORDER[resource];
  }
  if (typeof resource === 'string') {
    if (resource.startsWith('app.')) return 2.1;
    if (resource.startsWith('window.')) return 2.2;
  }
  return 999;
}

function isValidResource(resource) {
  if (typeof resource !== 'string') return false;
  if (Object.values(RESOURCE_TYPES).includes(resource)) return true;
  if (resource.startsWith('app.') || resource.startsWith('window.')) return true;
  return false;
}

/**
 * Error thrown when a task attempts to acquire resources out of canonical order.
 */
class DeadlockPreventionError extends Error {
  constructor(message, resourceHeld, resourceRequested) {
    super(message);
    this.name = 'DeadlockPreventionError';
    this.code = 'DEADLOCK_PREVENTION_VIOLATION';
    this.resourceHeld = resourceHeld;
    this.resourceRequested = resourceRequested;
  }
}

/**
 * Error thrown when an entity attempts to release or renew a lease it does not own.
 */
class UnauthorizedLeaseReleaseError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UnauthorizedLeaseReleaseError';
    this.code = 'UNAUTHORIZED_LEASE_RELEASE';
  }
}

/**
 * Error thrown when a requested resource lease is currently held by another task.
 */
class ResourceUnavailableError extends Error {
  constructor(resource, ownerTaskId, expiresAt) {
    super(`Resource '${resource}' is currently leased by task '${ownerTaskId}' until ${new Date(expiresAt).toISOString()}.`);
    this.name = 'ResourceUnavailableError';
    this.code = 'RESOURCE_UNAVAILABLE';
    this.resource = resource;
    this.currentOwner = ownerTaskId;
    this.expiresAt = expiresAt;
  }
}

/**
 * Resource Lease Manager coordinating all exclusive and shared system locks.
 */
class ResourceLeaseManager {
  constructor(options = {}) {
    this.defaultTtlMs = options.defaultTtlMs || 30000; // 30 seconds default TTL
    this._leases = new Map(); // resource -> Lease object
    this._taskLeases = new Map(); // taskId -> Set(resource)
  }

  /**
   * Checks if a resource is currently leased and unexpired.
   */
  isResourceLeased(resource) {
    this.reapExpiredLeases();
    const lease = this._leases.get(resource);
    return Boolean(lease && lease.expiresAt > Date.now());
  }

  isLeased(resource) {
    return this.isResourceLeased(resource);
  }

  /**
   * Returns active lease for a resource or null.
   */
  getLease(resource) {
    this.reapExpiredLeases();
    return this._leases.get(resource) || null;
  }

  /**
   * Returns all active resources owned by a task.
   */
  getTaskResources(taskId) {
    this.reapExpiredLeases();
    const set = this._taskLeases.get(taskId);
    return set ? Array.from(set) : [];
  }

  /**
   * Acquires a single resource lease for taskId.
   * Enforces canonical order against already held resources to prevent deadlocks.
   */
  acquireLease(resource, taskId, ttlMs = null) {
    if (!isValidResource(resource)) {
      throw new TypeError(`Unknown resource type '${resource}'.`);
    }
    if (!taskId || typeof taskId !== 'string') {
      throw new TypeError('taskId must be a non-empty string.');
    }

    this.reapExpiredLeases();

    // 1. Enforce Canonical Ordering against already held resources by this task
    const currentlyHeld = this.getTaskResources(taskId);
    const requestedRank = getResourceRank(resource);

    for (const held of currentlyHeld) {
      if (held === resource) {
        // Re-entrant renewal
        return this.renewLease(resource, taskId, ttlMs);
      }
      const heldRank = getResourceRank(held);
      if (requestedRank <= heldRank) {
        throw new DeadlockPreventionError(
          `Deadlock prevention violation: Task '${taskId}' holds '${held}' (rank ${heldRank}) and cannot acquire '${resource}' (rank ${requestedRank}). Resources must be acquired in strictly ascending canonical order.`,
          held,
          resource
        );
      }
    }

    // 2. Check if resource is currently owned by another task
    const existing = this._leases.get(resource);
    if (existing && existing.expiresAt > Date.now()) {
      if (existing.ownerTaskId !== taskId) {
        throw new ResourceUnavailableError(resource, existing.ownerTaskId, existing.expiresAt);
      }
    }

    // 3. Grant Lease
    const now = Date.now();
    const duration = typeof ttlMs === 'number' && ttlMs > 0 ? ttlMs : this.defaultTtlMs;
    const lease = {
      leaseId: `lease_${resource}_${crypto.randomBytes(4).toString('hex')}`,
      resource,
      ownerTaskId: taskId,
      acquiredAt: now,
      expiresAt: now + duration,
      durationMs: duration,
      renewalCount: 0
    };

    this._leases.set(resource, lease);

    if (!this._taskLeases.has(taskId)) {
      this._taskLeases.set(taskId, new Set());
    }
    this._taskLeases.get(taskId).add(resource);

    defaultEventBus.emit(AGENT_EVENTS.LEASE_ACQUIRED, {
      taskId,
      resource,
      leaseId: lease.leaseId,
      expiresAt: lease.expiresAt
    });

    return lease;
  }

  /**
   * Atomically acquires multiple resource leases in canonical order.
   * If any resource is unavailable or violates order, rolls back all acquisitions.
   */
  acquireLeases(resources, taskId, ttlMs = null) {
    if (!Array.isArray(resources) || resources.length === 0) {
      throw new TypeError('resources must be a non-empty array.');
    }

    // Sort requested resources in canonical ascending order
    const sorted = [...new Set(resources)].sort((a, b) => {
      const rankA = getResourceRank(a);
      const rankB = getResourceRank(b);
      return rankA - rankB;
    });

    const acquired = [];
    try {
      for (const res of sorted) {
        const lease = this.acquireLease(res, taskId, ttlMs);
        acquired.push(lease);
      }
      return acquired;
    } catch (err) {
      // Transaction rollback: release all newly acquired leases
      for (const lease of acquired) {
        try {
          this.releaseLease(lease.resource, taskId);
        } catch {
          // Ignore rollback release errors
        }
      }
      throw err;
    }
  }

  /**
   * Renews an existing lease owned by taskId.
   */
  renewLease(resource, taskId, extensionMs = null) {
    const lease = this._leases.get(resource);
    if (!lease || lease.expiresAt <= Date.now()) {
      throw new Error(`Cannot renew lease for '${resource}': lease does not exist or has expired.`);
    }

    if (lease.ownerTaskId !== taskId) {
      throw new UnauthorizedLeaseReleaseError(
        `Unauthorized lease renewal: Task '${taskId}' does not own lease for '${resource}'. Current owner is '${lease.ownerTaskId}'.`
      );
    }

    const duration = typeof extensionMs === 'number' && extensionMs > 0 ? extensionMs : this.defaultTtlMs;
    lease.expiresAt = Date.now() + duration;
    lease.renewalCount += 1;

    return lease;
  }

  /**
   * Releases a lease. Throws UnauthorizedLeaseReleaseError if called by non-owner.
   */
  releaseLease(resource, taskId) {
    const lease = this._leases.get(resource);
    if (!lease) {
      return false; // Already released or expired
    }

    if (lease.ownerTaskId !== taskId) {
      throw new UnauthorizedLeaseReleaseError(
        `Unauthorized lease release: Task '${taskId}' cannot release resource '${resource}' owned by '${lease.ownerTaskId}'.`
      );
    }

    this._leases.delete(resource);

    const taskSet = this._taskLeases.get(taskId);
    if (taskSet) {
      taskSet.delete(resource);
      if (taskSet.size === 0) {
        this._taskLeases.delete(taskId);
      }
    }

    defaultEventBus.emit(AGENT_EVENTS.LEASE_RELEASED, {
      taskId,
      resource,
      leaseId: lease.leaseId
    });

    return true;
  }

  /**
   * Releases all leases owned by a specific task.
   * Invoked upon task completion, failure, or cancellation.
   */
  releaseAllForTask(taskId) {
    const resources = this.getTaskResources(taskId);
    const released = [];

    for (const res of resources) {
      try {
        if (this.releaseLease(res, taskId)) {
          released.push(res);
        }
      } catch {
        // Continue releasing others
      }
    }

    return released;
  }

  /**
   * Periodically reaps expired leases so deadlocked/crashed tasks do not block resources.
   */
  reapExpiredLeases() {
    const now = Date.now();
    const expired = [];

    for (const [resource, lease] of this._leases.entries()) {
      if (lease.expiresAt <= now) {
        expired.push(lease);
        this._leases.delete(resource);

        const taskSet = this._taskLeases.get(lease.ownerTaskId);
        if (taskSet) {
          taskSet.delete(resource);
          if (taskSet.size === 0) {
            this._taskLeases.delete(lease.ownerTaskId);
          }
        }
      }
    }

    for (const lease of expired) {
      defaultEventBus.emit(AGENT_EVENTS.LEASE_EXPIRED, {
        taskId: lease.ownerTaskId,
        resource: lease.resource,
        leaseId: lease.leaseId,
        expiredAt: lease.expiresAt
      });
    }

    return expired.length;
  }
}

// Global default lease manager
const defaultLeaseManager = new ResourceLeaseManager();

module.exports = {
  RESOURCE_TYPES,
  CANONICAL_RESOURCE_ORDER,
  DeadlockPreventionError,
  UnauthorizedLeaseReleaseError,
  ResourceUnavailableError,
  ResourceLeaseManager,
  defaultLeaseManager
};
