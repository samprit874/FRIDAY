/* ===========================================================================
 * FRIDAY 2.0 — Memory & Skills: Macro Fast-Path Dispatcher
 * ---------------------------------------------------------------------------
 * Dispatches verified procedural macros through the unbypassable ExecutionGate.
 *
 * Invariants (Master Contract §6, §16):
 *   - Fast-path accelerates plan synthesis, but NEVER bypasses ExecutionGate!
 *   - Every action in the macro sequence executes through:
 *     RiskPolicy -> INTENT -> Cancellation -> EXECUTE -> Capability -> ACK.
 *   - ZERO fake/simulated executors. Missing executor strictly fails closed!
 * ========================================================================= */

'use strict';

class MissingMacroExecutorError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'MissingMacroExecutorError';
    this.code = 'ERR_MISSING_MACRO_EXECUTOR';
    this.details = details;
  }
}

class MacroFastPath {
  constructor(executionGate, proceduralMemory) {
    if (!executionGate) {
      throw new TypeError('MacroFastPath requires ExecutionGate.');
    }
    this.gate = executionGate;
    this.memory = proceduralMemory || null;
  }

  /**
   * Executes a procedural macro sequence through the ExecutionGate.
   *
   * @param {object} macro - Matched procedural macro
   * @param {string} taskId - Active task ID
   * @param {object} executorRegistry - Map of action -> executorFn
   * @param {object} token - CancellationToken
   */
  async executeMacro(macro, taskId, executorRegistry = {}, token = null) {
    if (!macro || !Array.isArray(macro.actionSequence) || macro.actionSequence.length === 0) {
      throw new TypeError('Valid macro with non-empty actionSequence is required.');
    }

    const stepResults = [];

    for (let i = 0; i < macro.actionSequence.length; i++) {
      const stepDef = macro.actionSequence[i];
      const stepId = `${taskId}_macro_s${i}`;
      const action = stepDef.action;
      const params = stepDef.params || {};

      if (!action || typeof action !== 'string') {
        throw new TypeError(`Invalid action at macro step index ${i}.`);
      }

      // STRICT CHECK: Resolve actual executor; NO fake or simulated fallback permitted!
      const executorFn = executorRegistry[action] || stepDef.executor;
      if (!executorFn || typeof executorFn !== 'function') {
        throw new MissingMacroExecutorError(
          `Macro execution failed closed: no approved executor registered for action '${action}' in step ${i} of macro '${macro.macroId}'.`,
          { macroId: macro.macroId, stepIndex: i, action }
        );
      }

      // Ensure logical step exists in WAL for cross-entity foreign key integrity
      if (this.gate.wal && typeof this.gate.wal.recordStep === 'function') {
        try {
          this.gate.wal.recordStep(taskId, stepId, i, action);
        } catch {
          // Ignore if step was already recorded
        }
      }

      // Unbypassable Barrier Check through ExecutionGate
      const stepResult = await this.gate.dispatchAction(
        taskId,
        stepId,
        action,
        params,
        executorFn,
        { toolId: `macro:${macro.macroId}`, recoveryClass: 'IDEMPOTENT' },
        token
      );

      stepResults.push({
        stepIndex: i,
        action,
        result: stepResult
      });
    }

    if (this.memory) {
      this.memory.recordOutcome(macro.macroId, true);
    }

    return {
      completed: true,
      macroId: macro.macroId,
      executedSteps: stepResults.length,
      stepResults
    };
  }
}

module.exports = { MacroFastPath, MissingMacroExecutorError };
