/* ===========================================================================
 * FRIDAY 2.0 — Agent Runtime: Astra Mid-Turn Steering Mailbox
 * ---------------------------------------------------------------------------
 * Provides real-time mid-turn steering, non-destructive intervention, and
 * pause/resume controls for running autonomous agent workflows (Astra §3).
 *
 * Invariants:
 *   - Lock-free, non-blocking in-memory queue per TaskId.
 *   - Non-destructive steering: Completed steps and environment state are
 *     preserved while dynamic course corrections are merged into the plan.
 *   - Integrates with AgentEventBus to notify supervisors and WebSocket clients.
 * ========================================================================= */

'use strict';

const { defaultEventBus, AGENT_EVENTS } = require('./agent_events.cjs');

const STEERING_TYPES = {
  STEER: 'STEER',
  PAUSE: 'PAUSE',
  RESUME: 'RESUME',
  ABORT: 'ABORT'
};

class SteeringMailbox {
  constructor(options = {}) {
    this.eventBus = options.eventBus || defaultEventBus;
    this.logger = options.logger || console;

    /** @type {Map<string, { status: string, instructions: Array<object>, pausePromise: Promise|null, resumeResolve: Function|null }>} */
    this._boxes = new Map();
  }

  _getOrCreate(taskId) {
    if (!taskId) throw new TypeError('taskId is required.');
    let box = this._boxes.get(taskId);
    if (!box) {
      box = {
        status: 'ACTIVE',
        instructions: [],
        pausePromise: null,
        resumeResolve: null
      };
      this._boxes.set(taskId, box);
    }
    return box;
  }

  /**
   * Injects a steering instruction mid-flight (e.g. "Use SQLite instead of Postgres").
   */
  steer(taskId, instruction, metadata = {}) {
    if (!instruction || typeof instruction !== 'string') {
      throw new TypeError('instruction text string is required.');
    }
    const box = this._getOrCreate(taskId);
    const item = {
      id: `steer_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      type: STEERING_TYPES.STEER,
      text: instruction.trim(),
      metadata,
      timestamp: Date.now()
    };

    box.instructions.push(item);
    this.logger.log(`[SteeringMailbox] 🎯 Injected steering into task '${taskId}': "${item.text}"`);

    try {
      this.eventBus.emit(AGENT_EVENTS.STEP_STATE_CHANGED, {
        taskId,
        action: 'MID_TURN_STEERING',
        instruction: item.text,
        timestamp: item.timestamp
      });
    } catch {}

    return item;
  }

  /**
   * Requests the agent loop to pause execution cleanly after the current step.
   */
  pause(taskId, reason = 'User requested pause') {
    const box = this._getOrCreate(taskId);
    if (box.status === 'PAUSED') return;

    box.status = 'PAUSED';
    box.pausePromise = new Promise((resolve) => {
      box.resumeResolve = resolve;
    });

    this.logger.log(`[SteeringMailbox] ⏸️ Paused task '${taskId}'. Reason: ${reason}`);

    try {
      this.eventBus.emit(AGENT_EVENTS.STEP_STATE_CHANGED, {
        taskId,
        action: 'TASK_PAUSED',
        reason,
        timestamp: Date.now()
      });
    } catch {}
  }

  /**
   * Resumes a paused agent loop.
   */
  resume(taskId) {
    const box = this._getOrCreate(taskId);
    if (box.status !== 'PAUSED') return;

    box.status = 'ACTIVE';
    if (typeof box.resumeResolve === 'function') {
      box.resumeResolve();
      box.resumeResolve = null;
      box.pausePromise = null;
    }

    this.logger.log(`[SteeringMailbox] ▶️ Resumed task '${taskId}'.`);

    try {
      this.eventBus.emit(AGENT_EVENTS.STEP_STATE_CHANGED, {
        taskId,
        action: 'TASK_RESUMED',
        timestamp: Date.now()
      });
    } catch {}
  }

  /**
   * Signals the agent loop to abort cleanly.
   */
  abort(taskId, reason = 'User requested abort') {
    const box = this._getOrCreate(taskId);
    box.status = 'ABORTED';

    // If it was paused, release the promise so it exits cleanly
    if (typeof box.resumeResolve === 'function') {
      box.resumeResolve();
      box.resumeResolve = null;
      box.pausePromise = null;
    }

    this.logger.log(`[SteeringMailbox] 🛑 Aborted task '${taskId}'. Reason: ${reason}`);

    try {
      this.eventBus.emit(AGENT_EVENTS.STEP_STATE_CHANGED, {
        taskId,
        action: 'TASK_ABORTED',
        reason,
        timestamp: Date.now()
      });
    } catch {}
  }

  /**
   * Called by the agent loop between steps: waits if paused, throws if aborted.
   */
  async waitIfPaused(taskId) {
    const box = this._boxes.get(taskId);
    if (!box) return;

    if (box.status === 'ABORTED') {
      throw new Error(`[SteeringMailbox] Task '${taskId}' was aborted by user.`);
    }

    if (box.status === 'PAUSED' && box.pausePromise) {
      await box.pausePromise;
      if (box.status === 'ABORTED') {
        throw new Error(`[SteeringMailbox] Task '${taskId}' was aborted while paused.`);
      }
    }
  }

  /**
   * Drains all unconsumed steering instructions for this task.
   */
  drain(taskId) {
    const box = this._boxes.get(taskId);
    if (!box || box.instructions.length === 0) return [];
    const pending = [...box.instructions];
    box.instructions = [];
    return pending;
  }

  /**
   * Peeks at pending steering instructions without removing them.
   */
  peek(taskId) {
    const box = this._boxes.get(taskId);
    return box ? [...box.instructions] : [];
  }

  isPaused(taskId) {
    const box = this._boxes.get(taskId);
    return box ? box.status === 'PAUSED' : false;
  }

  isAborted(taskId) {
    const box = this._boxes.get(taskId);
    return box ? box.status === 'ABORTED' : false;
  }

  getStatus(taskId) {
    const box = this._boxes.get(taskId);
    return box ? box.status : 'ACTIVE';
  }

  cleanup(taskId) {
    const box = this._boxes.get(taskId);
    if (box && typeof box.resumeResolve === 'function') {
      box.resumeResolve();
    }
    this._boxes.delete(taskId);
  }
}

const defaultSteeringMailbox = new SteeringMailbox();

module.exports = {
  SteeringMailbox,
  defaultSteeringMailbox,
  STEERING_TYPES
};
