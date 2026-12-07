/* ===========================================================================
 * FRIDAY 2.0 — Agent Runtime: Execution Gate & Capability Sandbox
 * ---------------------------------------------------------------------------
 * Enforces the authoritative execution barrier between high-level task logic
 * and real-world side effects.
 *
 * Invariants:
 *   - The Unbypassable Barrier: INTENT -> Cancellation Check -> EXECUTE ->
 *     External Dispatch -> ACK.
 *   - Capability Sandbox: Tools access side-effect primitives strictly
 *     via context.effects, which binds through the ExecutionGate.
 *   - Fail-Closed Governance: Dispatches fail if RiskPolicy denies or
 *     required ResourceLeases are missing.
 *   - Cancellation Linearization (Defect 1 fix): The cancel-vs-EXECUTE
 *     decision is made within a single SQLite BEGIN IMMEDIATE transaction.
 *     No separate JavaScript check followed by a separate commit.
 * ========================================================================= */

'use strict';

const { evaluateRisk } = require('../policy/risk_policy.cjs');
const { OperationCancelledError } = require('./cancellation.cjs');

// Approved capability executors
const shellCap = require('./capabilities/shell.cjs');
const desktopCap = require('./capabilities/desktop.cjs');
const fsCap = require('./capabilities/filesystem.cjs');
const netCap = require('./capabilities/network.cjs');

class ExecutionGateSecurityError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ExecutionGateSecurityError';
    this.code = 'ERR_EXECUTION_GATE_SECURITY';
  }
}

/**
 * The central ExecutionGate governing all external side effects in V2.
 */
class ExecutionGate {
  constructor(walManager, options = {}) {
    if (!walManager) {
      throw new TypeError('ExecutionGate requires an active WALManager instance.');
    }
    this.wal = walManager;
    this.leaseManager = options.leaseManager || null;
  }

  /**
   * Dispatches an external action through the write-ahead execution gate.
   *
   * Sequence:
   *   1. Risk policy check
   *   2. Resource lease verification
   *   3. Commit INTENT
   *   4. Atomic linearization: cancel-vs-EXECUTE in single SQLite transaction
   *   5. External capability dispatch (only if EXECUTE committed)
   *   6. Commit ACK
   */
  async dispatchAction(taskId, stepId, action, params = {}, executorFn, capabilityMeta = {}, token = null) {
    if (!taskId || !stepId || !action) {
      throw new TypeError('taskId, stepId, and action are required.');
    }
    if (typeof executorFn !== 'function') {
      throw new TypeError('executorFn must be a function.');
    }

    // 1. Risk Policy Check (Fail-closed)
    const riskEval = evaluateRisk(action, params);
    if (!riskEval.allowed && !capabilityMeta.approved) {
      throw new ExecutionGateSecurityError(
        `Execution rejected by RiskPolicy for action '${action}' (${riskEval.tier}): ${riskEval.reason}`
      );
    }

    // 2. Resource Lease Verification
    if (this.leaseManager && capabilityMeta.requiredResource) {
      const isLeased = this.leaseManager.isResourceLeased(capabilityMeta.requiredResource);
      const held = this.leaseManager.getTaskResources(taskId);
      if (!held.includes(capabilityMeta.requiredResource)) {
        throw new ExecutionGateSecurityError(
          `Task '${taskId}' does not own required resource lease for '${capabilityMeta.requiredResource}'.`
        );
      }
    }

    // 3. Commit INTENT (Barrier point 1)
    const attempt = this.wal.createAttempt(taskId, stepId, action, params, {
      toolId: capabilityMeta.toolId || action,
      toolVersion: capabilityMeta.toolVersion || '1.0.0',
      policyVersion: capabilityMeta.policyVersion || 'v2',
      recoveryClass: capabilityMeta.recoveryClass || (riskEval.tier === 'TIER_0_SAFE' ? 'READ_ONLY' : 'NON_IDEMPOTENT'),
      recoveryStrategy: capabilityMeta.recoveryStrategy || (riskEval.tier === 'TIER_0_SAFE' ? 'RETRY' : 'AMBIGUOUS')
    });

    // 4. Atomic Linearization Point: cancel-vs-EXECUTE in single SQLite transaction
    //    DEFECT 1 FIX: No separate JavaScript cancellation check followed by separate commit.
    //    The SQLite BEGIN IMMEDIATE lock is the sole serialization point.
    if (token) {
      const linearResult = this.wal.commitExecuteWithCancellationCheck(attempt.attempt_id, token);
      if (linearResult.cancelled) {
        const reason = token.reason || 'Operation cancelled before dispatch.';
        throw new OperationCancelledError(
          reason.includes('Operation cancelled before dispatch')
            ? reason
            : 'Operation cancelled before dispatch: ' + reason
        );
      }
      // EXECUTE committed — dispatch authorized
    } else {
      // No cancellation token — commit EXECUTE directly
      this.wal.commitExecute(attempt.attempt_id);
    }

    // 5. External Capability Dispatch
    let executionResult = null;
    let executionError = null;
    let ackStatus = 'SUCCEEDED';

    try {
      executionResult = await executorFn();
    } catch (err) {
      executionError = {
        name: err.name || 'Error',
        message: err.message,
        code: err.code || 'ERR_EXECUTION_FAILED',
        stack: err.stack
      };
      ackStatus = 'FAILED';
    }

    // Check if cancellation arrived during execution
    if (token && token.isCancellationRequested && ackStatus !== 'FAILED') {
      ackStatus = 'CANCELLED';
    }

    // 6. Commit ACK (Authoritative outcome recorded)
    this.wal.commitAck(attempt.attempt_id, {
      status: ackStatus,
      result: executionResult,
      error: executionError
    });

    if (executionError) {
      const errorToThrow = new Error(executionError.message);
      errorToThrow.name = executionError.name;
      errorToThrow.code = executionError.code;
      throw errorToThrow;
    }

    return executionResult;
  }

  /**
   * Binds capability proxies to an ExecutionContext.
   */
  bindContextEffects(context, taskId, stepId, token = null) {
    return {
      shell: (command, options = {}) => {
        return this.dispatchAction(
          taskId,
          stepId,
          'exec_shell',
          { command },
          () => shellCap.executeShell(command, options),
          { toolId: 'shell', recoveryClass: 'NON_IDEMPOTENT', recoveryStrategy: 'AMBIGUOUS' },
          token
        );
      },

      desktop: (binaryName, args = [], options = {}) => {
        return this.dispatchAction(
          taskId,
          stepId,
          'desktop_action',
          { binaryName, args },
          () => desktopCap.invokeDesktopBinary(binaryName, args, options),
          { toolId: 'desktop', recoveryClass: 'NON_IDEMPOTENT', recoveryStrategy: 'AMBIGUOUS' },
          token
        );
      },

      filesystem: (operation, filePath, content = null, options = {}) => {
        const isRead = operation === 'read';
        const actionName = isRead ? 'read_file' : 'write_file';
        return this.dispatchAction(
          taskId,
          stepId,
          actionName,
          { path: filePath },
          () => {
            if (isRead) return fsCap.readFile(filePath, options.encoding);
            if (operation === 'delete') return fsCap.deleteFile(filePath);
            return fsCap.writeFile(filePath, content, options);
          },
          {
            toolId: 'filesystem',
            recoveryClass: isRead ? 'READ_ONLY' : 'NON_IDEMPOTENT',
            recoveryStrategy: isRead ? 'RETRY' : 'AMBIGUOUS'
          },
          token
        );
      },

      network: (urlStr, options = {}) => {
        return this.dispatchAction(
          taskId,
          stepId,
          'network_request',
          { url: urlStr },
          () => netCap.request(urlStr, options),
          { toolId: 'network', recoveryClass: 'NON_IDEMPOTENT', recoveryStrategy: 'AMBIGUOUS' },
          token
        );
      }
    };
  }
}

module.exports = {
  ExecutionGate,
  ExecutionGateSecurityError
};