/* ===========================================================================
 * FRIDAY 2.0 — Agent Runtime: Fail-Safe Redacted Event Bus
 * ---------------------------------------------------------------------------
 * Implements an asynchronous lifecycle event bus with listener error containment
 * and automatic secret redaction on all emitted event payloads.
 *
 * Invariants:
 *   - Listener Isolation: Listener exceptions are safely caught and isolated.
 *     A throwing listener will never crash the event loop or block state transitions.
 *   - Deep Redaction: All event payloads pass through redactSecrets() before
 *     dispatch, guaranteeing zero credential leaks through telemetry or UI listeners.
 * ========================================================================= */

'use strict';

const { redactSecrets } = require('../../services/recovery_manager.cjs');

/**
 * Standard Agent Runtime Event Constants.
 */
const AGENT_EVENTS = Object.freeze({
  TASK_CREATED: 'TASK_CREATED',
  TASK_STATE_CHANGED: 'TASK_STATE_CHANGED',
  TASK_COMPLETED: 'TASK_COMPLETED',
  TASK_FAILED: 'TASK_FAILED',
  TASK_CANCELLED: 'TASK_CANCELLED',
  STEP_STATE_CHANGED: 'STEP_STATE_CHANGED',
  LEASE_ACQUIRED: 'LEASE_ACQUIRED',
  LEASE_RELEASED: 'LEASE_RELEASED',
  LEASE_EXPIRED: 'LEASE_EXPIRED',
  MODEL_ROUTED: 'MODEL_ROUTED',
  MODEL_ESCALATED: 'MODEL_ESCALATED'
});

/**
 * Event bus for agent lifecycle events.
 */
class AgentEventBus {
  constructor() {
    this._listeners = new Map();
  }

  /**
   * Registers a listener for an event.
   * Returns an unsubscribe function.
   */
  on(eventType, listener) {
    if (typeof listener !== 'function') {
      throw new TypeError('Event listener must be a function.');
    }

    if (!this._listeners.has(eventType)) {
      this._listeners.set(eventType, new Set());
    }

    const listeners = this._listeners.get(eventType);
    listeners.add(listener);

    return () => {
      this.off(eventType, listener);
    };
  }

  /**
   * Registers a one-time listener for an event.
   */
  once(eventType, listener) {
    if (typeof listener !== 'function') {
      throw new TypeError('Event listener must be a function.');
    }

    const wrapper = (payload) => {
      this.off(eventType, wrapper);
      listener(payload);
    };

    return this.on(eventType, wrapper);
  }

  /**
   * Removes a listener for an event.
   */
  off(eventType, listener) {
    const listeners = this._listeners.get(eventType);
    if (listeners) {
      listeners.delete(listener);
      if (listeners.size === 0) {
        this._listeners.delete(eventType);
      }
    }
  }

  /**
   * Emits an event with automatic deep secret redaction and listener error isolation.
   */
  emit(eventType, payload = {}) {
    const listeners = this._listeners.get(eventType);
    if (!listeners || listeners.size === 0) {
      return false;
    }

    // Defensive deep redaction prevents credentials in payload from leaking to listeners
    const sanitizedPayload = redactSecrets(payload);

    // Snapshot listeners set to prevent mutation during iteration
    const listenersSnapshot = Array.from(listeners);

    for (const listener of listenersSnapshot) {
      try {
        listener(sanitizedPayload);
      } catch (err) {
        // Listener exception isolated: does not crash the agent or disrupt execution
      }
    }

    return true;
  }

  /**
   * Removes all listeners.
   */
  removeAllListeners(eventType) {
    if (eventType) {
      this._listeners.delete(eventType);
    } else {
      this._listeners.clear();
    }
  }

  /**
   * Returns active listener count for an event.
   */
  listenerCount(eventType) {
    const listeners = this._listeners.get(eventType);
    return listeners ? listeners.size : 0;
  }
}

// Global default singleton event bus for standard agent events
const defaultEventBus = new AgentEventBus();

module.exports = {
  AGENT_EVENTS,
  AgentEventBus,
  defaultEventBus
};
