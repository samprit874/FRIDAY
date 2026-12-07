/* ===========================================================================
 * FRIDAY 2.0 — Verification & Guardrails: Circuit Breaker
 * ---------------------------------------------------------------------------
 * Prevents runaway failure cascades, infinite error loops, and repetitive
 * futile action dispatches.
 *
 * States:
 *   - CLOSED: Normal operation; failures are counted.
 *   - OPEN: Tripped; dispatches fail fast with CircuitBreakerTrippedError.
 *   - HALF_OPEN: Cooldown expired; canary actions test recovery.
 * ========================================================================= */

'use strict';

class CircuitBreakerTrippedError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'CircuitBreakerTrippedError';
    this.code = 'ERR_CIRCUIT_BREAKER_TRIPPED';
    this.details = details;
  }
}

class CircuitBreaker {
  constructor(options = {}) {
    this.failureThreshold = options.failureThreshold || 5;
    this.cooldownPeriodMs = options.cooldownPeriodMs || 30000;
    this.halfOpenSuccessThreshold = options.halfOpenSuccessThreshold || 2;

    this.state = 'CLOSED'; // CLOSED | OPEN | HALF_OPEN
    this.consecutiveFailures = 0;
    this.consecutiveSuccesses = 0;
    this.lastFailureTime = null;
    this.tripTime = null;
  }

  /**
   * Asserts whether an action is permitted to execute.
   * Throws CircuitBreakerTrippedError if the circuit is OPEN.
   */
  assertCanExecute(context = '') {
    const now = Date.now();

    if (this.state === 'OPEN') {
      // Check if cooldown has elapsed
      if (now - this.tripTime >= this.cooldownPeriodMs) {
        this.state = 'HALF_OPEN';
        this.consecutiveSuccesses = 0;
      } else {
        const remainingMs = this.cooldownPeriodMs - (now - this.tripTime);
        throw new CircuitBreakerTrippedError(
          `Circuit breaker is OPEN for ${context || 'actions'}. Tripped due to ${this.consecutiveFailures} consecutive failures. Cooldown remaining: ${remainingMs}ms.`,
          { state: this.state, consecutiveFailures: this.consecutiveFailures, remainingMs }
        );
      }
    }

    return true;
  }

  /**
   * Records a successful action.
   */
  recordSuccess() {
    if (this.state === 'HALF_OPEN') {
      this.consecutiveSuccesses += 1;
      if (this.consecutiveSuccesses >= this.halfOpenSuccessThreshold) {
        // Recovery confirmed; reset to CLOSED
        this.state = 'CLOSED';
        this.consecutiveFailures = 0;
        this.consecutiveSuccesses = 0;
        this.tripTime = null;
      }
    } else if (this.state === 'CLOSED') {
      this.consecutiveFailures = 0;
    }
  }

  /**
   * Records an action failure.
   */
  recordFailure(error = null) {
    const now = Date.now();
    this.lastFailureTime = now;

    if (this.state === 'HALF_OPEN') {
      // Immediately trip back to OPEN
      this.state = 'OPEN';
      this.tripTime = now;
      this.consecutiveSuccesses = 0;
    } else if (this.state === 'CLOSED') {
      this.consecutiveFailures += 1;
      if (this.consecutiveFailures >= this.failureThreshold) {
        this.state = 'OPEN';
        this.tripTime = now;
      }
    }
  }

  /**
   * Resets the circuit breaker to clean closed state.
   */
  reset() {
    this.state = 'CLOSED';
    this.consecutiveFailures = 0;
    this.consecutiveSuccesses = 0;
    this.tripTime = null;
    this.lastFailureTime = null;
  }
}

module.exports = { CircuitBreaker, CircuitBreakerTrippedError };
