/* ===========================================================================
 * FRIDAY 2.0 — Agent Runtime: Global Shared State (Blackboard)
 * ---------------------------------------------------------------------------
 * Provides the unified central blackboard and shared world model across
 * all specialized FRIDAY agents:
 *   - Active applications and open desktop windows
 *   - Task graph and execution status
 *   - Agent ownership and working memory summaries
 *   - Resource locks and peripheral ownership
 *   - Recent action log and isolated error records
 *
 * Invariants:
 *   - One FRIDAY Intelligence: All agents coordinate through this single state.
 *   - Isolation: Agent working memories are private; only structured summaries
 *     and public outcomes are published to the blackboard.
 *   - Secret Redaction: API keys and credentials are never stored or emitted.
 *   - Immutability on Read: getSnapshot() returns a frozen, safe object.
 * ========================================================================= */

'use strict';

const { defaultEventBus, AGENT_EVENTS } = require('./agent_events.cjs');

const AGENT_LIFECYCLE_STATES = Object.freeze({
  IDLE: 'IDLE',
  QUEUED: 'QUEUED',
  PLANNING: 'PLANNING',
  EXECUTING: 'EXECUTING',
  WAITING: 'WAITING',
  VERIFYING: 'VERIFYING',
  BLOCKED: 'BLOCKED',
  FAILED: 'FAILED',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED'
});

class SharedState {
  constructor(options = {}) {
    this.rootTask = null;
    this.activeTaskGraph = null;

    // Platform & Desktop State
    this.activeApplications = new Map(); // appName -> { active: boolean, pid, windowTitle, lastSeen }
    this.openWindows = []; // Array<{ title, handle, pid, isFocused }>

    // Agent Registrations
    this.agents = new Map(); // agentId -> { name, role, status, currentTask, progress, memorySummary, lastActive }

    // System Locks (Mirrored from ResourceLeaseManager)
    this.locks = new Map(); // resource -> { ownerTaskId, agentId, acquiredAt, expiresAt }

    // Telemetry & Logs (Circular buffers)
    this.maxActionLog = options.maxActionLog || 100;
    this.recentActions = []; // Array<{ timestamp, agent, action, target, success, latencyMs }>
    this.errors = []; // Array<{ timestamp, agent, error, recoverable }>

    this.logger = options.logger || console;

    this._initDefaultAgents();
  }

  _initDefaultAgents() {
    const defaultSpecializations = [
      { id: 'browser', name: 'Browser Agent', role: 'Chrome/Edge web navigation, search, and form automation' },
      { id: 'coding', name: 'Coding Agent', role: 'VS Code, terminal, file editing, and repository workflows' },
      { id: 'discord', name: 'Discord Agent', role: 'Discord server channels, messages, and notifications' },
      { id: 'windows', name: 'Windows Agent', role: 'Windows OS UI, File Explorer, native dialogs, and app control' },
      { id: 'media', name: 'Media Agent', role: 'Spotify and media playback controls (silent background control)' },
      { id: 'vision', name: 'Vision Agent', role: 'FastOCR, screen analysis, target detection, and visual grounding' }
    ];

    for (const spec of defaultSpecializations) {
      this.agents.set(spec.id, {
        id: spec.id,
        name: spec.name,
        role: spec.role,
        status: AGENT_LIFECYCLE_STATES.IDLE,
        currentTask: null,
        progress: 0.0,
        memorySummary: '',
        lastActive: Date.now()
      });
    }
  }

  /**
   * Sets the current root user goal and task graph.
   */
  setRootTask(goal, taskGraphId = null) {
    this.rootTask = {
      goal,
      taskGraphId,
      startedAt: Date.now(),
      updatedAt: Date.now()
    };
    defaultEventBus.emit(AGENT_EVENTS.TASK_STARTED, { goal, taskGraphId });
  }

  /**
   * Updates an agent's lifecycle state and working progress.
   */
  updateAgentStatus(agentId, status, details = {}) {
    if (!this.agents.has(agentId)) {
      this.agents.set(agentId, {
        id: agentId,
        name: details.name || agentId,
        role: details.role || 'Specialized Worker',
        status: AGENT_LIFECYCLE_STATES.IDLE,
        currentTask: null,
        progress: 0.0,
        memorySummary: '',
        lastActive: Date.now()
      });
    }

    const agent = this.agents.get(agentId);
    const prevStatus = agent.status;
    agent.status = status;
    if (details.currentTask !== undefined) agent.currentTask = details.currentTask;
    if (details.progress !== undefined) agent.progress = details.progress;
    if (details.memorySummary !== undefined) agent.memorySummary = details.memorySummary;
    agent.lastActive = Date.now();

    defaultEventBus.emit('AGENT_STATUS_CHANGED', {
      agentId,
      prevStatus,
      newStatus: status,
      currentTask: agent.currentTask,
      progress: agent.progress
    });
  }

  /**
   * Records a deterministic action executed by an agent.
   */
  recordAction(entry) {
    const record = {
      timestamp: Date.now(),
      agent: entry.agent || 'unknown',
      action: entry.action || 'execute',
      target: entry.target || '',
      success: Boolean(entry.success),
      latencyMs: entry.latencyMs || 0
    };

    this.recentActions.push(record);
    if (this.recentActions.length > this.maxActionLog) {
      this.recentActions.shift();
    }
  }

  /**
   * Records an isolated agent error.
   */
  recordError(agentId, error, recoverable = true) {
    const record = {
      timestamp: Date.now(),
      agent: agentId,
      message: error instanceof Error ? error.message : String(error),
      recoverable: Boolean(recoverable)
    };

    this.errors.push(record);
    if (this.errors.length > 50) {
      this.errors.shift();
    }
  }

  /**
   * Updates lock records mirrored from ResourceLeaseManager.
   */
  updateLock(resource, lease) {
    if (!lease) {
      this.locks.delete(resource);
    } else {
      this.locks.set(resource, {
        ownerTaskId: lease.ownerTaskId,
        agentId: lease.agentId || lease.ownerTaskId,
        acquiredAt: lease.acquiredAt,
        expiresAt: lease.expiresAt
      });
    }
  }

  /**
   * Updates desktop window / application state.
   */
  setDesktopState(apps = [], windows = []) {
    if (Array.isArray(apps)) {
      this.activeApplications.clear();
      for (const app of apps) {
        if (app && app.name) {
          this.activeApplications.set(app.name.toLowerCase(), {
            name: app.name,
            pid: app.pid || null,
            active: Boolean(app.active),
            lastSeen: Date.now()
          });
        }
      }
    }

    if (Array.isArray(windows)) {
      this.openWindows = [...windows];
    }
  }

  /**
   * Produces a clean, immutable snapshot of the global state for context injection.
   * Scoped and sanitized: does not include secret keys or bulky histories.
   */
  getSnapshot() {
    const agentsSummary = {};
    for (const [id, a] of this.agents.entries()) {
      agentsSummary[id] = {
        status: a.status,
        currentTask: a.currentTask,
        progress: a.progress,
        summary: a.memorySummary
      };
    }

    const appsSummary = {};
    for (const [name, a] of this.activeApplications.entries()) {
      appsSummary[name] = { active: a.active, pid: a.pid };
    }

    const locksSummary = {};
    for (const [res, l] of this.locks.entries()) {
      locksSummary[res] = { owner: l.ownerTaskId, expiresAt: l.expiresAt };
    }

    return Object.freeze({
      timestamp: Date.now(),
      rootTask: this.rootTask ? { ...this.rootTask } : null,
      agents: agentsSummary,
      apps: appsSummary,
      windowsCount: this.openWindows.length,
      locks: locksSummary,
      recentActionsCount: this.recentActions.length,
      recentErrorsCount: this.errors.length
    });
  }
}

const defaultSharedState = new SharedState();

module.exports = {
  AGENT_LIFECYCLE_STATES,
  SharedState,
  defaultSharedState
};
