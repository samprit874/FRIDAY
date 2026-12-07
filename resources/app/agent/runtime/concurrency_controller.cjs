/* ===========================================================================
 * FRIDAY 2.0 — Agent Runtime: Gemini Bounded Concurrency Controller
 * ---------------------------------------------------------------------------
 * Coordinates simultaneous Gemini API requests across all virtual agents,
 * preventing project quota exhaustion while decoupling logical agents from
 * physical model call slots.
 *
 * Invariants:
 *   - Bounded Concurrency: At most MAX_CONCURRENCY model requests in flight.
 *   - Priority Queue: P0 (Live Reply) preempts P1 (Foreground), P2 (Background),
 *     and P3 (Maintenance/Telemetry).
 *   - Starvation Prevention: FIFO within the same priority level.
 *   - Non-Blocking: Virtual agents do not hold model slots during tool execution.
 *   - Clean Cancellation: Waiters can be cancelled in-queue via CancellationToken.
 * ========================================================================= */

'use strict';

const { defaultEventBus, AGENT_EVENTS } = require('./agent_events.cjs');

const TASK_PRIORITIES = Object.freeze({
  P0: 0, // Immediate live user interaction / reply
  P1: 1, // Active foreground agent task
  P2: 2, // Background automation / subagent
  P3: 3  // Telemetry, maintenance, memory synthesis
});

class ConcurrencyController {
  constructor(options = {}) {
    this.maxConcurrency = options.maxConcurrency || parseInt(process.env.FRIDAY_MAX_GEMINI_CONCURRENCY || '6', 10);
    if (isNaN(this.maxConcurrency) || this.maxConcurrency < 1) {
      this.maxConcurrency = 6;
    }

    this.activeSlots = 0;
    // Separate queues per priority level for O(1) dequeue of highest priority
    this._queues = {
      [TASK_PRIORITIES.P0]: [],
      [TASK_PRIORITIES.P1]: [],
      [TASK_PRIORITIES.P2]: [],
      [TASK_PRIORITIES.P3]: []
    };

    this.logger = options.logger || console;
    this.metrics = {
      totalRequested: 0,
      totalAcquired: 0,
      totalReleased: 0,
      totalTimeouts: 0,
      totalCancelled: 0,
      peakActiveSlots: 0,
      peakQueueDepth: 0
    };
  }

  get totalQueueDepth() {
    return (
      this._queues[TASK_PRIORITIES.P0].length +
      this._queues[TASK_PRIORITIES.P1].length +
      this._queues[TASK_PRIORITIES.P2].length +
      this._queues[TASK_PRIORITIES.P3].length
    );
  }

  /**
   * Acquires an active Gemini model slot.
   * Resolves immediately if activeSlots < maxConcurrency.
   * Otherwise waits in the priority queue.
   *
   * @param {number} [priority=TASK_PRIORITIES.P1]
   * @param {object} [options={}]
   * @returns {Promise<{ slotId: string, release: Function }>}
   */
  acquireSlot(priority = TASK_PRIORITIES.P1, options = {}) {
    this.metrics.totalRequested++;
    const slotId = `slot_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const timeoutMs = options.timeoutMs || parseInt(process.env.FRIDAY_AGENT_TIMEOUT || '30000', 10);
    const token = options.token || null;
    const requestTime = Date.now();

    // If a slot is immediately available
    if (this.activeSlots < this.maxConcurrency) {
      this.activeSlots++;
      if (this.activeSlots > this.metrics.peakActiveSlots) {
        this.metrics.peakActiveSlots = this.activeSlots;
      }
      this.metrics.totalAcquired++;
      return Promise.resolve(this._createSlotHandle(slotId, requestTime, priority));
    }

    // Otherwise enqueue
    return new Promise((resolve, reject) => {
      const queuePriority = this._normalizePriority(priority);
      const queueEntry = {
        slotId,
        priority: queuePriority,
        requestTime,
        resolve,
        reject,
        timer: null,
        unregisterToken: null
      };

      // Set timeout
      if (timeoutMs > 0 && timeoutMs !== Infinity) {
        queueEntry.timer = setTimeout(() => {
          this._removeQueueEntry(queueEntry);
          this.metrics.totalTimeouts++;
          reject(new Error(`Timed out waiting for Gemini model slot (${timeoutMs}ms)`));
        }, timeoutMs);
      }

      // Cancellation listener
      if (token && typeof token.onCancelled === 'function') {
        queueEntry.unregisterToken = token.onCancelled((reason) => {
          this._removeQueueEntry(queueEntry);
          this.metrics.totalCancelled++;
          reject(new Error(`Model slot acquisition cancelled: ${reason || 'Operation cancelled'}`));
        });
      }

      this._queues[queuePriority].push(queueEntry);
      const curDepth = this.totalQueueDepth;
      if (curDepth > this.metrics.peakQueueDepth) {
        this.metrics.peakQueueDepth = curDepth;
      }
    });
  }

  _createSlotHandle(slotId, requestTime, priority) {
    let released = false;
    const waitTimeMs = Date.now() - requestTime;

    return {
      slotId,
      priority,
      waitTimeMs,
      release: () => {
        if (released) return;
        released = true;
        this.activeSlots = Math.max(0, this.activeSlots - 1);
        this.metrics.totalReleased++;
        this._drainNextWaiter();
      }
    };
  }

  _drainNextWaiter() {
    if (this.activeSlots >= this.maxConcurrency) return;

    // Check queues from P0 down to P3
    for (const p of [TASK_PRIORITIES.P0, TASK_PRIORITIES.P1, TASK_PRIORITIES.P2, TASK_PRIORITIES.P3]) {
      const queue = this._queues[p];
      if (queue.length > 0) {
        const next = queue.shift();
        if (next.timer) clearTimeout(next.timer);
        if (next.unregisterToken) next.unregisterToken();

        this.activeSlots++;
        if (this.activeSlots > this.metrics.peakActiveSlots) {
          this.metrics.peakActiveSlots = this.activeSlots;
        }
        this.metrics.totalAcquired++;

        const handle = this._createSlotHandle(next.slotId, next.requestTime, next.priority);
        next.resolve(handle);
        return;
      }
    }
  }

  _removeQueueEntry(entry) {
    if (entry.timer) clearTimeout(entry.timer);
    if (entry.unregisterToken) entry.unregisterToken();

    const queue = this._queues[entry.priority];
    const idx = queue.indexOf(entry);
    if (idx !== -1) {
      queue.splice(idx, 1);
    }
  }

  _normalizePriority(p) {
    if (typeof p === 'number' && p >= 0 && p <= 3) return p;
    if (typeof p === 'string') {
      const upper = p.toUpperCase();
      if (upper === 'P0' || upper === 'HIGH' || upper === 'LIVE') return TASK_PRIORITIES.P0;
      if (upper === 'P1' || upper === 'FOREGROUND') return TASK_PRIORITIES.P1;
      if (upper === 'P2' || upper === 'BACKGROUND') return TASK_PRIORITIES.P2;
      if (upper === 'P3' || upper === 'MAINTENANCE') return TASK_PRIORITIES.P3;
    }
    return TASK_PRIORITIES.P1;
  }
}

const defaultConcurrencyController = new ConcurrencyController();

module.exports = {
  TASK_PRIORITIES,
  ConcurrencyController,
  defaultConcurrencyController
};
