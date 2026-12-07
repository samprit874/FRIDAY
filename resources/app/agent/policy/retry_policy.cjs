/* ===========================================================================
 * FRIDAY 2.0 — Agent Policy: Retry Governance & Ambiguity Model
 * ---------------------------------------------------------------------------
 * Implements a strict Tri-State Execution Ambiguity model and exponential
 * backoff with jitter to govern safe step retries.
 *
 * Invariants:
 *   - Tri-State Model:
 *       1. EXECUTION_NOT_RUN: Safe to reconsider according to retry policy.
 *       2. EXECUTION_CONFIRMED: Eligible for retry ONLY if action is idempotent.
 *       3. EXECUTION_UNKNOWN: CANNOT be retried automatically under any circumstances.
 *          Routes immediately to AMBIGUOUS_STATE.
 *   - Cancellation Integration: Backoff sleep aborts immediately if the
 *     cancellationToken signals cancellation.
 * ========================================================================= */

'use strict';

const { OperationCancelledError } = require('../runtime/cancellation.cjs');

/**
 * Tri-State Execution Ambiguity Constants.
 */
const EXECUTION_OUTCOMES = Object.freeze({
  EXECUTION_NOT_RUN: 'EXECUTION_NOT_RUN',       // Pre-dispatch error; action definitely didn't start
  EXECUTION_CONFIRMED: 'EXECUTION_CONFIRMED',   // Action ran and confirmed failed
  EXECUTION_UNKNOWN: 'EXECUTION_UNKNOWN'       // Ambiguous (timeout, lost pipe, unobserved UI)
});

/**
 * Standard Idempotent Actions.
 */
const IDEMPOTENT_ACTIONS = Object.freeze(new Set([
  'inspect_window',
  'get_cursor_pos',
  'list_windows',
  'capture_screen',
  'ocr_read',
  'read_file',
  'list_dir',
  'get_system_metrics',
  'health_check'
]));

/**
 * Error thrown when an operation with unknown execution state is attempted to be blindly retried.
 */
class AmbiguousExecutionError extends Error {
  constructor(action, message) {
    super(message || `Action '${action}' has unknown execution status and cannot be automatically retried. Operator resolution required.`);
    this.name = 'AmbiguousExecutionError';
    this.code = 'EXECUTION_AMBIGUOUS';
    this.action = action;
  }
}

/**
 * Checks if an action is recognized as idempotent.
 */
function isActionIdempotent(action) {
  if (!action || typeof action !== 'string') return false;
  return IDEMPOTENT_ACTIONS.has(action.trim().toLowerCase());
}

/**
 * Computes exponential backoff with jitter.
 */
function calculateBackoffMs(attempt, options = {}) {
  const baseDelayMs = options.baseDelayMs || 500;
  const maxDelayMs = options.maxDelayMs || 10000;
  const jitterFactor = options.jitterFactor !== undefined ? options.jitterFactor : 0.25;

  const exponential = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attempt));
  const jitter = (Math.random() * 2 - 1) * (exponential * jitterFactor);
  return Math.max(0, Math.round(exponential + jitter));
}

/**
 * Evaluates whether an action failure should be retried.
 *
 * @param {object} params
 * @param {string} params.action - Action name
 * @param {string} params.executionOutcome - One of EXECUTION_OUTCOMES
 * @param {number} params.attempt - 0-indexed attempt count
 * @param {number} [params.maxRetries=3] - Maximum retry attempts
 * @param {boolean} [params.isIdempotent] - Override idempotency check
 * @param {object} [params.error] - Failure details
 * @returns {object} { shouldRetry, delayMs, reason, nextState }
 */
function evaluateRetry(params = {}) {
  const {
    action,
    executionOutcome,
    attempt = 0,
    maxRetries = 3,
    error = null
  } = params;

  // 1. Mandatory Ambiguity Check: EXECUTION_UNKNOWN MUST NEVER be automatically retried
  if (executionOutcome === EXECUTION_OUTCOMES.EXECUTION_UNKNOWN) {
    return {
      shouldRetry: false,
      delayMs: 0,
      reason: `Action '${action}' failed with unknown execution status (EXECUTION_UNKNOWN). Blind retry forbidden to prevent duplicate non-idempotent side effects.`,
      nextState: 'AMBIGUOUS_STATE'
    };
  }

  // 2. Retry Budget Exceeded
  if (attempt >= maxRetries) {
    return {
      shouldRetry: false,
      delayMs: 0,
      reason: `Maximum retry attempts (${maxRetries}) exceeded.`,
      nextState: 'FAILED'
    };
  }

  // 3. Definitely NOT RUN (pre-dispatch failure) -> Safe to retry
  if (executionOutcome === EXECUTION_OUTCOMES.EXECUTION_NOT_RUN) {
    const delayMs = calculateBackoffMs(attempt);
    return {
      shouldRetry: true,
      delayMs,
      reason: 'Action was not executed prior to failure; safe to retry.',
      nextState: 'RECOVERING'
    };
  }

  // 4. Confirmed Executed -> Check Idempotency
  const idempotent = params.isIdempotent !== undefined
    ? Boolean(params.isIdempotent)
    : isActionIdempotent(action);

  if (!idempotent) {
    return {
      shouldRetry: false,
      delayMs: 0,
      reason: `Action '${action}' is non-idempotent and execution was confirmed. Retrying could cause duplicate side-effects.`,
      nextState: 'FAILED'
    };
  }

  // Confirmed executed AND idempotent -> Safe to retry with backoff
  const delayMs = calculateBackoffMs(attempt);
  return {
    shouldRetry: true,
    delayMs,
    reason: `Action '${action}' is idempotent and eligible for retry.`,
    nextState: 'RECOVERING'
  };
}

/**
 * Asynchronous sleep that aborts immediately if cancellationToken is triggered.
 */
function cancellableSleep(delayMs, token = null) {
  if (token && token.isCancellationRequested) {
    return Promise.reject(new OperationCancelledError(token.reason));
  }

  return new Promise((resolve, reject) => {
    let timer = null;
    let unsub = null;

    if (token) {
      unsub = token.onCancelled((reason) => {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        reject(new OperationCancelledError(reason));
      });
    }

    timer = setTimeout(() => {
      if (unsub) unsub();
      resolve();
    }, delayMs);

    if (timer && typeof timer.unref === 'function') {
      timer.unref();
    }
  });
}

module.exports = {
  EXECUTION_OUTCOMES,
  IDEMPOTENT_ACTIONS,
  AmbiguousExecutionError,
  isActionIdempotent,
  calculateBackoffMs,
  evaluateRetry,
  cancellableSleep
};
