/* ===========================================================================
 * FRIDAY 2.0 — Agent Runtime: Cooperative Cancellation System
 * ---------------------------------------------------------------------------
 * Implements cooperative and preemptive cancellation via CancellationToken
 * and CancellationTokenSource with timeout capabilities and listener safety.
 *
 * Invariants:
 *   - Cancellation is idempotent. Repeated calls to cancel() preserve the first reason.
 *   - Listener exceptions are safely caught and isolated. A misbehaving callback
 *     cannot prevent other callbacks from executing or crash the caller.
 *   - Tokens support timeout timers that are cleanly cleared upon explicit cancellation.
 * ========================================================================= */

'use strict';

/**
 * Structured error thrown when an operation is cancelled.
 */
class OperationCancelledError extends Error {
  constructor(reason = 'Operation was cancelled.') {
    super(reason);
    this.name = 'OperationCancelledError';
    this.code = 'OPERATION_CANCELLED';
    this.reason = reason;
  }
}

/**
 * Read-only token passed into tasks and steps to monitor cancellation.
 */
class CancellationToken {
  constructor() {
    this._isCancelled = false;
    this._reason = null;
    this._listeners = new Set();
  }

  get isCancellationRequested() {
    return this._isCancelled;
  }

  get reason() {
    return this._reason;
  }

  /**
   * Throws OperationCancelledError if cancellation has been requested.
   */
  throwIfCancellationRequested() {
    if (this._isCancelled) {
      throw new OperationCancelledError(this._reason || 'Operation was cancelled.');
    }
  }

  /**
   * Registers a callback to be invoked when cancellation is requested.
   * If already cancelled, executes immediately.
   * Returns an unsubscribe function.
   */
  onCancelled(callback) {
    if (typeof callback !== 'function') {
      throw new TypeError('Cancellation listener must be a function.');
    }

    if (this._isCancelled) {
      try {
        callback(this._reason);
      } catch {
        // Listener exception isolated
      }
      return () => {};
    }

    this._listeners.add(callback);
    return () => {
      this._listeners.delete(callback);
    };
  }

  /**
   * Internal method invoked by CancellationTokenSource to trigger cancellation.
   * @internal
   */
  _triggerCancel(reason) {
    if (this._isCancelled) return;
    this._isCancelled = true;
    this._reason = reason || 'Operation was cancelled.';

    const callbacks = Array.from(this._listeners);
    this._listeners.clear();

    for (const cb of callbacks) {
      try {
        cb(this._reason);
      } catch {
        // Isolate listener error
      }
    }
  }
}

/**
 * Controller that creates and manages a CancellationToken.
 */
class CancellationTokenSource {
  constructor() {
    this._token = new CancellationToken();
    this._timeoutTimer = null;
    this._isDisposed = false;
  }

  get token() {
    return this._token;
  }

  get isCancellationRequested() {
    return this._token.isCancellationRequested;
  }

  /**
   * Signals cancellation on the token.
   * Idempotent: Subsequent calls with different reasons are ignored.
   */
  cancel(reason = 'Operation was cancelled.') {
    if (this._isDisposed) return;
    if (this._timeoutTimer !== null) {
      clearTimeout(this._timeoutTimer);
      this._timeoutTimer = null;
    }
    this._token._triggerCancel(reason);
  }

  /**
   * Cleans up any active timer resources.
   */
  dispose() {
    if (this._isDisposed) return;
    this._isDisposed = true;
    if (this._timeoutTimer !== null) {
      clearTimeout(this._timeoutTimer);
      this._timeoutTimer = null;
    }
  }

  /**
   * Factory: Creates a CancellationTokenSource that automatically cancels after timeoutMs.
   */
  static withTimeout(timeoutMs, reason = null) {
    if (typeof timeoutMs !== 'number' || timeoutMs < 0) {
      throw new TypeError('Timeout must be a non-negative number of milliseconds.');
    }

    const source = new CancellationTokenSource();
    const effectiveReason = reason || `Operation timed out after ${timeoutMs}ms.`;

    source._timeoutTimer = setTimeout(() => {
      source.cancel(effectiveReason);
    }, timeoutMs);

    // If node supports unref, prevent the timer from holding the event loop open in background
    if (source._timeoutTimer && typeof source._timeoutTimer.unref === 'function') {
      source._timeoutTimer.unref();
    }

    return source;
  }

  /**
   * Factory: Creates a source linked to one or more existing tokens.
   * If any linked token cancels, this source automatically cancels.
   */
  static createLinked(...tokens) {
    const source = new CancellationTokenSource();
    const unsubs = [];

    const onChildCancel = (reason) => {
      source.cancel(reason);
      for (const unsub of unsubs) unsub();
    };

    for (const token of tokens) {
      if (!token) continue;
      if (token.isCancellationRequested) {
        source.cancel(token.reason);
        return source;
      }
      unsubs.push(token.onCancelled(onChildCancel));
    }

    return source;
  }
}

module.exports = {
  OperationCancelledError,
  CancellationToken,
  CancellationTokenSource
};
