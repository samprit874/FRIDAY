/* ===========================================================================
 * FRIDAY 2.0 — Agent Runtime: Task & TaskStep Models
 * ---------------------------------------------------------------------------
 * Implements authoritative Task and TaskStep entities with formal state
 * transition enforcement, cooperative cancellation cascade, transition auditing,
 * and sanitized serialization.
 *
 * Invariants:
 *   - State changes MUST route through transitionTo() and validate against task_state.cjs.
 *   - Transitioning an already terminal task throws IllegalStateTransitionError.
 *   - Task cancellation cascades to the execution context and all active steps.
 *   - serialize() defensively strips sensitive credentials and caps history depth.
 *   - deserialize() validates schemas and rejects malformed payloads.
 * ========================================================================= */

'use strict';

const crypto = require('crypto');
const {
  TASK_STATES,
  STEP_STATES,
  isTerminalTaskState,
  isTerminalStepState,
  validateTaskTransition,
  validateStepTransition
} = require('./task_state.cjs');
const { ExecutionContext } = require('./execution_context.cjs');
const { defaultEventBus, AGENT_EVENTS } = require('./agent_events.cjs');
const { redactSecrets } = require('../../services/recovery_manager.cjs');

const MAX_HISTORY_ENTRIES = 100;
const MAX_SERIALIZED_SIZE_BYTES = 1024 * 1024; // 1 MB payload limit

/**
 * Error thrown when deserializing an invalid or malformed task payload.
 */
class MalformedTaskPayloadError extends Error {
  constructor(message) {
    super(message);
    this.name = 'MalformedTaskPayloadError';
    this.code = 'MALFORMED_TASK_PAYLOAD';
  }
}

/**
 * Step entity within a Task.
 */
class TaskStep {
  constructor(options = {}) {
    if (!options.taskId) {
      throw new TypeError('TaskStep requires a taskId.');
    }
    if (typeof options.action !== 'string' || options.action.length === 0) {
      throw new TypeError('TaskStep action must be a non-empty string.');
    }

    this.id = options.id || `step_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    this.taskId = options.taskId;
    this.index = typeof options.index === 'number' ? options.index : 0;
    this.action = options.action;
    this.params = options.params ? { ...options.params } : {};
    this.state = options.state || STEP_STATES.PENDING;
    this.result = options.result !== undefined ? options.result : null;
    this.error = options.error !== undefined ? options.error : null;

    this.createdAt = options.createdAt || new Date().toISOString();
    this.updatedAt = options.updatedAt || this.createdAt;
    this.completedAt = options.completedAt || null;

    this.transitionHistory = Array.isArray(options.transitionHistory)
      ? [...options.transitionHistory]
      : [{ state: this.state, timestamp: this.createdAt, reason: 'Initial creation' }];
  }

  get isTerminal() {
    return isTerminalStepState(this.state);
  }

  /**
   * Transitions step to nextState, enforcing step state machine invariants.
   */
  transitionTo(nextState, reason = '') {
    validateStepTransition(this.state, nextState);

    const fromState = this.state;
    const now = new Date().toISOString();
    this.state = nextState;
    this.updatedAt = now;

    if (isTerminalStepState(nextState)) {
      this.completedAt = now;
    }

    this.transitionHistory.push({
      fromState,
      toState: nextState,
      timestamp: now,
      reason: reason || undefined
    });

    if (this.transitionHistory.length > MAX_HISTORY_ENTRIES) {
      this.transitionHistory.shift();
    }

    defaultEventBus.emit(AGENT_EVENTS.STEP_STATE_CHANGED, {
      taskId: this.taskId,
      stepId: this.id,
      index: this.index,
      fromState,
      toState: nextState,
      reason
    });

    return this;
  }

  /**
   * Records execution result and transitions to VERIFYING or COMPLETED.
   */
  setResult(result, autoComplete = false) {
    this.result = result;
    if (autoComplete && this.state !== STEP_STATES.COMPLETED) {
      this.transitionTo(STEP_STATES.COMPLETED, 'Result recorded');
    }
  }

  /**
   * Records execution error and transitions to FAILED.
   */
  setError(error) {
    this.error = error instanceof Error
      ? { name: error.name, message: error.message, code: error.code }
      : error;
    if (!isTerminalStepState(this.state)) {
      this.transitionTo(STEP_STATES.FAILED, error?.message || 'Error occurred');
    }
  }

  /**
   * Serializes step with secret scrubbing.
   */
  serialize() {
    return {
      id: this.id,
      taskId: this.taskId,
      index: this.index,
      action: this.action,
      params: redactSecrets(this.params),
      state: this.state,
      result: redactSecrets(this.result),
      error: redactSecrets(this.error),
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
      completedAt: this.completedAt,
      transitionHistory: [...this.transitionHistory]
    };
  }
}

/**
 * Root Task entity representing autonomous goal-directed execution.
 */
class Task {
  constructor(options = {}) {
    if (typeof options.goal !== 'string' || options.goal.trim().length === 0) {
      throw new TypeError('Task goal must be a non-empty string.');
    }

    this.id = options.id || `task_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
    this.goal = options.goal.trim();
    this.state = options.state || TASK_STATES.CREATED;

    this.context = options.context instanceof ExecutionContext
      ? options.context
      : new ExecutionContext({ taskId: this.id, ...(options.contextOptions || {}) });

    this.steps = Array.isArray(options.steps)
      ? options.steps.map(s => (s instanceof TaskStep ? s : new TaskStep(s)))
      : [];

    this.metadata = options.metadata ? { ...options.metadata } : {};

    this.createdAt = options.createdAt || new Date().toISOString();
    this.updatedAt = options.updatedAt || this.createdAt;
    this.completedAt = options.completedAt || null;

    this.transitionHistory = Array.isArray(options.transitionHistory)
      ? [...options.transitionHistory]
      : [{ state: this.state, timestamp: this.createdAt, reason: 'Task created' }];

    // Register cancellation listener to automatically cancel task if token triggers
    if (this.context && this.context.token) {
      this._tokenUnsub = this.context.token.onCancelled((reason) => {
        if (!this.isTerminal) {
          try {
            this.transitionTo(TASK_STATES.CANCELLED, reason || 'Cancellation requested');
          } catch {
            // Already handled
          }
        }
      });
    }

    defaultEventBus.emit(AGENT_EVENTS.TASK_CREATED, {
      taskId: this.id,
      goal: this.goal,
      state: this.state,
      createdAt: this.createdAt
    });
  }

  get isTerminal() {
    return isTerminalTaskState(this.state);
  }

  /**
   * Transitions task to nextState, enforcing task state machine invariants.
   */
  transitionTo(nextState, reason = '') {
    validateTaskTransition(this.state, nextState);

    const fromState = this.state;
    const now = new Date().toISOString();
    this.state = nextState;
    this.updatedAt = now;

    if (isTerminalTaskState(nextState)) {
      this.completedAt = now;
      if (this._tokenUnsub) {
        this._tokenUnsub();
        this._tokenUnsub = null;
      }
    }

    this.transitionHistory.push({
      fromState,
      toState: nextState,
      timestamp: now,
      reason: reason || undefined
    });

    if (this.transitionHistory.length > MAX_HISTORY_ENTRIES) {
      this.transitionHistory.shift();
    }

    defaultEventBus.emit(AGENT_EVENTS.TASK_STATE_CHANGED, {
      taskId: this.id,
      fromState,
      toState: nextState,
      reason
    });

    if (nextState === TASK_STATES.COMPLETED) {
      defaultEventBus.emit(AGENT_EVENTS.TASK_COMPLETED, { taskId: this.id, completedAt: now });
    } else if (nextState === TASK_STATES.FAILED) {
      defaultEventBus.emit(AGENT_EVENTS.TASK_FAILED, { taskId: this.id, reason, completedAt: now });
    } else if (nextState === TASK_STATES.CANCELLED) {
      defaultEventBus.emit(AGENT_EVENTS.TASK_CANCELLED, { taskId: this.id, reason, completedAt: now });
    }

    return this;
  }

  /**
   * Creates and registers a new child step in this task.
   */
  createStep(action, params = {}) {
    if (this.isTerminal) {
      throw new Error(`Cannot add steps to terminal task in state '${this.state}'.`);
    }

    const step = new TaskStep({
      taskId: this.id,
      index: this.steps.length,
      action,
      params
    });

    this.steps.push(step);
    return step;
  }

  /**
   * Returns the currently active (most recently created non-terminal) step.
   */
  currentStep() {
    for (let i = this.steps.length - 1; i >= 0; i--) {
      if (!this.steps[i].isTerminal) {
        return this.steps[i];
      }
    }
    return this.steps[this.steps.length - 1] || null;
  }

  /**
   * Cancels the task and all non-terminal child steps.
   */
  cancel(reason = 'User requested task cancellation.') {
    if (this.isTerminal) {
      return;
    }

    // Cancel cancellation token source first to halt any in-flight workers
    if (this.context && this.context.cancellationTokenSource) {
      this.context.cancellationTokenSource.cancel(reason);
    }

    // Cancel all active steps
    for (const step of this.steps) {
      if (!step.isTerminal) {
        try {
          step.transitionTo(STEP_STATES.CANCELLED, reason);
        } catch {
          // Ignore
        }
      }
    }

    if (!this.isTerminal) {
      this.transitionTo(TASK_STATES.CANCELLED, reason);
    }
  }

  /**
   * Produces a sanitized JSON-safe representation of the task with scrubbed credentials.
   */
  serialize() {
    const raw = {
      id: this.id,
      goal: this.goal,
      state: this.state,
      metadata: redactSecrets(this.metadata),
      context: this.context ? this.context.getSanitizedSnapshot() : null,
      steps: this.steps.map(s => s.serialize()),
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
      completedAt: this.completedAt,
      transitionHistory: [...this.transitionHistory]
    };

    const json = JSON.stringify(raw);
    if (Buffer.byteLength(json, 'utf8') > MAX_SERIALIZED_SIZE_BYTES) {
      throw new Error('Serialized task payload exceeds maximum size limit (1MB).');
    }

    return raw;
  }

  /**
   * Validates and reconstructs a Task from a serialized representation.
   */
  static deserialize(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new MalformedTaskPayloadError('Serialized task must be an object.');
    }

    if (!data.id || typeof data.id !== 'string') {
      throw new MalformedTaskPayloadError('Task id is missing or invalid.');
    }

    if (!data.goal || typeof data.goal !== 'string') {
      throw new MalformedTaskPayloadError('Task goal is missing or invalid.');
    }

    if (!data.state || !TASK_STATES[data.state]) {
      throw new MalformedTaskPayloadError(`Task state '${data.state}' is invalid.`);
    }

    const steps = Array.isArray(data.steps)
      ? data.steps.map(s => new TaskStep(s))
      : [];

    return new Task({
      id: data.id,
      goal: data.goal,
      state: data.state,
      metadata: data.metadata || {},
      steps,
      createdAt: data.createdAt,
      updatedAt: data.updatedAt,
      completedAt: data.completedAt,
      transitionHistory: data.transitionHistory || []
    });
  }
}

module.exports = {
  Task,
  TaskStep,
  MalformedTaskPayloadError
};
