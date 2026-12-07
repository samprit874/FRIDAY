/* ===========================================================================
 * FRIDAY 2.0 — Agent Runtime: Task & Step State Machine
 * ---------------------------------------------------------------------------
 * Defines authoritative Task States (12) and Step States (10) along with
 * explicit transition matrices and immutable terminal state enforcement.
 *
 * Invariants:
 *   - Illegal transitions throw IllegalStateTransitionError (code: 'ILLEGAL_STATE_TRANSITION').
 *   - Terminal states (COMPLETED, FAILED, CANCELLED) are immutable and cannot
 *     transition to any other state (including duplicate transitions to themselves).
 *   - AMBIGUOUS_STATE is a first-class task state representing indeterminate
 *     execution that requires operator or recovery intervention.
 * ========================================================================= */

'use strict';

/**
 * Authoritative 12 Task States.
 */
const TASK_STATES = Object.freeze({
  CREATED: 'CREATED',
  PLANNING: 'PLANNING',
  READY: 'READY',
  RUNNING: 'RUNNING',
  WAITING: 'WAITING',
  VERIFYING: 'VERIFYING',
  RECOVERING: 'RECOVERING',
  BLOCKED: 'BLOCKED',
  AMBIGUOUS_STATE: 'AMBIGUOUS_STATE',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
  CANCELLED: 'CANCELLED'
});

/**
 * Terminal Task States (immutable, zero transitions allowed).
 */
const TERMINAL_TASK_STATES = Object.freeze(new Set([
  TASK_STATES.COMPLETED,
  TASK_STATES.FAILED,
  TASK_STATES.CANCELLED
]));

/**
 * Authoritative 10 Step States.
 */
const STEP_STATES = Object.freeze({
  PENDING: 'PENDING',
  OBSERVING: 'OBSERVING',
  READY: 'READY',
  ACTING: 'ACTING',
  VERIFYING: 'VERIFYING',
  RECOVERING: 'RECOVERING',
  BLOCKED: 'BLOCKED',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
  CANCELLED: 'CANCELLED'
});

/**
 * Terminal Step States (immutable, zero transitions allowed).
 */
const TERMINAL_STEP_STATES = Object.freeze(new Set([
  STEP_STATES.COMPLETED,
  STEP_STATES.FAILED,
  STEP_STATES.CANCELLED
]));

/**
 * Explicit Task Transition Matrix.
 */
const TASK_TRANSITIONS = Object.freeze({
  [TASK_STATES.CREATED]: Object.freeze(new Set([
    TASK_STATES.PLANNING,
    TASK_STATES.READY,
    TASK_STATES.CANCELLED,
    TASK_STATES.FAILED
  ])),
  [TASK_STATES.PLANNING]: Object.freeze(new Set([
    TASK_STATES.READY,
    TASK_STATES.BLOCKED,
    TASK_STATES.WAITING,
    TASK_STATES.CANCELLED,
    TASK_STATES.FAILED
  ])),
  [TASK_STATES.READY]: Object.freeze(new Set([
    TASK_STATES.RUNNING,
    TASK_STATES.BLOCKED,
    TASK_STATES.WAITING,
    TASK_STATES.CANCELLED,
    TASK_STATES.FAILED
  ])),
  [TASK_STATES.RUNNING]: Object.freeze(new Set([
    TASK_STATES.WAITING,
    TASK_STATES.VERIFYING,
    TASK_STATES.RECOVERING,
    TASK_STATES.BLOCKED,
    TASK_STATES.AMBIGUOUS_STATE,
    TASK_STATES.COMPLETED,
    TASK_STATES.FAILED,
    TASK_STATES.CANCELLED
  ])),
  [TASK_STATES.WAITING]: Object.freeze(new Set([
    TASK_STATES.READY,
    TASK_STATES.RUNNING,
    TASK_STATES.BLOCKED,
    TASK_STATES.AMBIGUOUS_STATE,
    TASK_STATES.FAILED,
    TASK_STATES.CANCELLED
  ])),
  [TASK_STATES.VERIFYING]: Object.freeze(new Set([
    TASK_STATES.RUNNING,
    TASK_STATES.RECOVERING,
    TASK_STATES.COMPLETED,
    TASK_STATES.FAILED,
    TASK_STATES.AMBIGUOUS_STATE,
    TASK_STATES.CANCELLED
  ])),
  [TASK_STATES.RECOVERING]: Object.freeze(new Set([
    TASK_STATES.READY,
    TASK_STATES.RUNNING,
    TASK_STATES.BLOCKED,
    TASK_STATES.AMBIGUOUS_STATE,
    TASK_STATES.FAILED,
    TASK_STATES.CANCELLED
  ])),
  [TASK_STATES.BLOCKED]: Object.freeze(new Set([
    TASK_STATES.READY,
    TASK_STATES.PLANNING,
    TASK_STATES.CANCELLED,
    TASK_STATES.FAILED
  ])),
  [TASK_STATES.AMBIGUOUS_STATE]: Object.freeze(new Set([
    TASK_STATES.RECOVERING,
    TASK_STATES.BLOCKED,
    TASK_STATES.FAILED,
    TASK_STATES.CANCELLED
  ])),
  // Terminal states have zero allowed transitions
  [TASK_STATES.COMPLETED]: Object.freeze(new Set()),
  [TASK_STATES.FAILED]: Object.freeze(new Set()),
  [TASK_STATES.CANCELLED]: Object.freeze(new Set())
});

/**
 * Explicit Step Transition Matrix.
 */
const STEP_TRANSITIONS = Object.freeze({
  [STEP_STATES.PENDING]: Object.freeze(new Set([
    STEP_STATES.OBSERVING,
    STEP_STATES.READY,
    STEP_STATES.CANCELLED,
    STEP_STATES.FAILED
  ])),
  [STEP_STATES.OBSERVING]: Object.freeze(new Set([
    STEP_STATES.READY,
    STEP_STATES.ACTING,
    STEP_STATES.BLOCKED,
    STEP_STATES.CANCELLED,
    STEP_STATES.FAILED
  ])),
  [STEP_STATES.READY]: Object.freeze(new Set([
    STEP_STATES.ACTING,
    STEP_STATES.BLOCKED,
    STEP_STATES.CANCELLED,
    STEP_STATES.FAILED
  ])),
  [STEP_STATES.ACTING]: Object.freeze(new Set([
    STEP_STATES.VERIFYING,
    STEP_STATES.RECOVERING,
    STEP_STATES.BLOCKED,
    STEP_STATES.COMPLETED,
    STEP_STATES.FAILED,
    STEP_STATES.CANCELLED
  ])),
  [STEP_STATES.VERIFYING]: Object.freeze(new Set([
    STEP_STATES.COMPLETED,
    STEP_STATES.RECOVERING,
    STEP_STATES.FAILED,
    STEP_STATES.CANCELLED
  ])),
  [STEP_STATES.RECOVERING]: Object.freeze(new Set([
    STEP_STATES.READY,
    STEP_STATES.ACTING,
    STEP_STATES.BLOCKED,
    STEP_STATES.FAILED,
    STEP_STATES.CANCELLED
  ])),
  [STEP_STATES.BLOCKED]: Object.freeze(new Set([
    STEP_STATES.READY,
    STEP_STATES.CANCELLED,
    STEP_STATES.FAILED
  ])),
  // Terminal states have zero allowed transitions
  [STEP_STATES.COMPLETED]: Object.freeze(new Set()),
  [STEP_STATES.FAILED]: Object.freeze(new Set()),
  [STEP_STATES.CANCELLED]: Object.freeze(new Set())
});

/**
 * Error thrown when an unmapped or illegal state transition is attempted.
 */
class IllegalStateTransitionError extends Error {
  constructor(entityType, fromState, toState, message) {
    const defaultMsg = `Illegal ${entityType} state transition from '${fromState}' to '${toState}'.`;
    super(message || defaultMsg);
    this.name = 'IllegalStateTransitionError';
    this.code = 'ILLEGAL_STATE_TRANSITION';
    this.entityType = entityType;
    this.fromState = fromState;
    this.toState = toState;
  }
}

/**
 * Checks if a task state is terminal.
 */
function isTerminalTaskState(state) {
  return TERMINAL_TASK_STATES.has(state);
}

/**
 * Checks if a step state is terminal.
 */
function isTerminalStepState(state) {
  return TERMINAL_STEP_STATES.has(state);
}

/**
 * Returns true if a task transition from fromState to toState is legally permitted.
 */
function isValidTaskTransition(fromState, toState) {
  if (!TASK_STATES[fromState] || !TASK_STATES[toState]) {
    return false;
  }
  const allowed = TASK_TRANSITIONS[fromState];
  return allowed ? allowed.has(toState) : false;
}

/**
 * Returns true if a step transition from fromState to toState is legally permitted.
 */
function isValidStepTransition(fromState, toState) {
  if (!STEP_STATES[fromState] || !STEP_STATES[toState]) {
    return false;
  }
  const allowed = STEP_TRANSITIONS[fromState];
  return allowed ? allowed.has(toState) : false;
}

/**
 * Validates a task state transition.
 * Throws IllegalStateTransitionError if illegal.
 */
function validateTaskTransition(fromState, toState) {
  if (!isValidTaskTransition(fromState, toState)) {
    if (isTerminalTaskState(fromState)) {
      throw new IllegalStateTransitionError(
        'task',
        fromState,
        toState,
        `Task is in terminal state '${fromState}' and cannot transition to '${toState}'. Terminal states are immutable.`
      );
    }
    throw new IllegalStateTransitionError('task', fromState, toState);
  }
  return true;
}

/**
 * Validates a step state transition.
 * Throws IllegalStateTransitionError if illegal.
 */
function validateStepTransition(fromState, toState) {
  if (!isValidStepTransition(fromState, toState)) {
    if (isTerminalStepState(fromState)) {
      throw new IllegalStateTransitionError(
        'step',
        fromState,
        toState,
        `Step is in terminal state '${fromState}' and cannot transition to '${toState}'. Terminal states are immutable.`
      );
    }
    throw new IllegalStateTransitionError('step', fromState, toState);
  }
  return true;
}

module.exports = {
  TASK_STATES,
  TERMINAL_TASK_STATES,
  STEP_STATES,
  TERMINAL_STEP_STATES,
  TASK_TRANSITIONS,
  STEP_TRANSITIONS,
  IllegalStateTransitionError,
  isTerminalTaskState,
  isTerminalStepState,
  isValidTaskTransition,
  isValidStepTransition,
  validateTaskTransition,
  validateStepTransition
};
