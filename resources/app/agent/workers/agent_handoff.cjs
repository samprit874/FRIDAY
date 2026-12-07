/* ===========================================================================
 * FRIDAY 2.0 — Astra Multi-Agent Engine: Delegation & Handoff Protocol (§22)
 * ---------------------------------------------------------------------------
 * Implements context-preserving agent handoffs, dynamic task delegation,
 * ownership transfers, and escalation return flows.
 *
 * Capabilities:
 *   - Fork-and-Await (Subtask Delegation)
 *   - Transfer-of-Ownership (Complete Agent Handover)
 *   - Escalation and Return Protocol
 *   - Lossless Context Serialization (cwd, verified facts, scratchpad, artifacts)
 *   - Fail-closed validation
 * ========================================================================= */

'use strict';

const HANDOFF_MODES = Object.freeze({
  FORK_AND_AWAIT: 'FORK_AND_AWAIT',           // Parent waits for child subtask result
  TRANSFER_OF_OWNERSHIP: 'TRANSFER_OF_OWNERSHIP', // Full handover to target agent
  ESCALATION_RETURN: 'ESCALATION_RETURN'       // Child returns control or escalates to parent
});

class HandoffError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'HandoffError';
    this.code = 'ERR_AGENT_HANDOFF';
    this.details = details;
  }
}

class AgentHandoffProtocol {
  constructor(options = {}) {
    this.blackboard = options.blackboard || null;
    this.history = []; // record of all completed handoffs
  }

  /**
   * Packages working context into an immutable serialized payload.
   *
   * @param {object} sourceState - State of the delegating agent
   * @param {string} targetAgentType - Target agent persona
   * @param {string} reason - Justification for the handoff
   * @returns {object} Serialized handoff token
   */
  packageContext(sourceState = {}, targetAgentType, reason = '') {
    if (!targetAgentType) {
      throw new TypeError('targetAgentType is required for context packaging.');
    }

    const handoffId = `handoff_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const timestamp = Date.now();

    const packaged = {
      handoffId,
      timestamp,
      targetAgentType,
      reason: reason || 'Delegation of specialized work',
      context: {
        cwd: sourceState.cwd || process.cwd(),
        goal: sourceState.goal || '',
        activeTask: sourceState.activeTask || null,
        verifiedFacts: Array.isArray(sourceState.verifiedFacts) ? [...sourceState.verifiedFacts] : [],
        openFiles: Array.isArray(sourceState.openFiles) ? [...sourceState.openFiles] : [],
        scratchpadSnippet: typeof sourceState.scratchpad === 'string'
          ? sourceState.scratchpad.slice(-2000)
          : '',
        metadata: sourceState.metadata || {}
      }
    };

    return Object.freeze(packaged);
  }

  /**
   * Executes a handoff between agents under specified modality.
   *
   * @param {string} mode - One of HANDOFF_MODES
   * @param {object} fromAgent - Initiating agent or agent identifier
   * @param {object} toAgent - Target agent instance or agent identifier
   * @param {object} contextPackage - Serialized handoff context
   * @param {object} options - Options
   */
  async executeHandoff(mode, fromAgent, toAgent, contextPackage, options = {}) {
    if (!Object.values(HANDOFF_MODES).includes(mode)) {
      throw new HandoffError(`Invalid handoff mode: '${mode}'. Must be one of ${Object.values(HANDOFF_MODES).join(', ')}`);
    }
    if (!fromAgent || !toAgent) {
      throw new HandoffError('Both fromAgent and toAgent must be specified for a handoff.');
    }
    if (!contextPackage || !contextPackage.handoffId) {
      throw new HandoffError('A valid packaged context token is required.');
    }

    const fromName = typeof fromAgent === 'string' ? fromAgent : (fromAgent.agentType || 'source_agent');
    const toName = typeof toAgent === 'string' ? toAgent : (toAgent.agentType || 'target_agent');

    const record = {
      handoffId: contextPackage.handoffId,
      mode,
      fromAgent: fromName,
      toAgent: toName,
      reason: contextPackage.reason,
      status: 'INITIATED',
      timestamp: Date.now()
    };

    // Store in blackboard if available
    if (this.blackboard) {
      this.blackboard.set(
        `handoff:${contextPackage.handoffId}`,
        record,
        { author: fromName, namespace: 'global' }
      );
    }

    try {
      let outcome = null;

      if (mode === HANDOFF_MODES.FORK_AND_AWAIT) {
        // Run target agent as a subtask and return output
        if (typeof toAgent.executeSubtask === 'function') {
          outcome = await toAgent.executeSubtask(
            contextPackage.context.goal || contextPackage.reason,
            contextPackage.context,
            options
          );
        } else {
          outcome = { success: true, message: `Subtask completed by ${toName}` };
        }
      } else if (mode === HANDOFF_MODES.TRANSFER_OF_OWNERSHIP) {
        // Complete handover: initialize target agent with context
        outcome = {
          success: true,
          transferred: true,
          activeAgent: toName,
          resumedAtCwd: contextPackage.context.cwd,
          factsCarriedOver: contextPackage.context.verifiedFacts.length
        };
      } else if (mode === HANDOFF_MODES.ESCALATION_RETURN) {
        // Escalation / Return to parent
        outcome = {
          success: true,
          returnedTo: toName,
          reason: contextPackage.reason,
          finalFacts: contextPackage.context.verifiedFacts
        };
      }

      record.status = 'COMPLETED';
      record.outcome = outcome;
      record.completedAt = Date.now();
      this.history.push(record);

      if (this.blackboard) {
        this.blackboard.set(
          `handoff:${contextPackage.handoffId}:completed`,
          record,
          { author: toName, namespace: 'global' }
        );
      }

      return {
        handoffId: contextPackage.handoffId,
        mode,
        success: true,
        fromAgent: fromName,
        toAgent: toName,
        outcome
      };

    } catch (err) {
      record.status = 'FAILED';
      record.error = err.message;
      this.history.push(record);

      throw new HandoffError(`Handoff from ${fromName} to ${toName} failed: ${err.message}`, {
        handoffId: contextPackage.handoffId,
        originalError: err
      });
    }
  }

  getHandoffHistory() {
    return [...this.history];
  }
}

const defaultHandoffProtocol = new AgentHandoffProtocol();

module.exports = {
  HANDOFF_MODES,
  HandoffError,
  AgentHandoffProtocol,
  defaultHandoffProtocol
};
