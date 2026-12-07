/* ===========================================================================
 * FRIDAY 2.0 — Verification & Guardrails: Self-Healing Engine
 * ---------------------------------------------------------------------------
 * Bounded autonomic recovery routines when physical verification detects
 * environment discrepancies or transient desktop faults.
 *
 * Core Operating Doctrine:
 *   requested recovery
 *   -> actual capability/action execution
 *   -> observe resulting state
 *   -> only then report healed=true
 *
 *   If the required healing action cannot be executed or its result cannot
 *   be physically verified:
 *   -> FAIL CLOSED (healed=false or UnrecoverableFaultError).
 *   -> NO simulated healing.
 *   -> NO optimistic success.
 *   -> NO placeholder behavior.
 * ========================================================================= */

'use strict';

const perceptionCap = require('../runtime/capabilities/perception.cjs');
const { EnvironmentState } = require('../world/environment_state.cjs');

class UnrecoverableFaultError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'UnrecoverableFaultError';
    this.code = 'ERR_UNRECOVERABLE_FAULT';
    this.details = details;
  }
}

class SelfHealingEngine {
  constructor(options = {}) {
    this.maxHealingAttempts = options.maxHealingAttempts || 2;
    this.grounder = options.grounder || null;
    this.cap = options.perceptionCap || perceptionCap;
    this.env = options.envState || new EnvironmentState(this.cap);
    this.healingAttempts = new Map(); // stepId -> count
  }

  /**
   * Attempts an autonomic healing action to recover from a verification fault.
   *
   * @param {string} stepId - Unique step identifier
   * @param {string} faultType - Type of fault ('FOCUS_LOST' | 'COORDS_DRIFTED' | 'DISMISS_INTERRUPTION')
   * @param {object} context - Contextual metadata (windowTarget, elementTarget, modalTarget, etc.)
   */
  async attemptHealing(stepId, faultType, context = {}) {
    const attempts = this.healingAttempts.get(stepId) || 0;
    if (attempts >= this.maxHealingAttempts) {
      throw new UnrecoverableFaultError(
        `Self-healing budget exhausted: maximum ${this.maxHealingAttempts} recovery attempts reached for step '${stepId}'.`,
        { stepId, faultType, attempts }
      );
    }

    this.healingAttempts.set(stepId, attempts + 1);

    switch (faultType) {
      case 'FOCUS_LOST': {
        if (!context.windowTarget) {
          return {
            healed: false,
            strategy: 'RESTORE_FOCUS',
            reason: 'Missing windowTarget parameter for focus restoration'
          };
        }

        // 1. Physical Action: Request focus via capability
        try {
          await this.cap.queryWindows('focus', [String(context.windowTarget)]);
        } catch (err) {
          return {
            healed: false,
            strategy: 'RESTORE_FOCUS',
            reason: `Focus capability execution failed: ${err.message}`
          };
        }

        // 2. Physical Observation: Verify active window actually changed
        let activeWin = null;
        try {
          activeWin = await this.env.getActiveWindow();
        } catch {
          activeWin = null;
        }

        const targetStr = String(context.windowTarget).toLowerCase();
        const activeTitle = (activeWin?.title || '').toLowerCase();
        const activeProc = (activeWin?.process || '').toLowerCase();
        const activeHwnd = String(activeWin?.hwnd || '');

        const focusVerified = activeTitle.includes(targetStr) ||
                              activeProc.includes(targetStr) ||
                              activeHwnd === targetStr;

        if (focusVerified) {
          return {
            healed: true,
            strategy: 'RESTORE_FOCUS',
            target: context.windowTarget,
            verifiedWindow: activeWin
          };
        }

        // Fail-closed: action was called, but observation proved state did not change
        return {
          healed: false,
          strategy: 'RESTORE_FOCUS',
          target: context.windowTarget,
          reason: `Focus command issued but active window remains '${activeWin?.title || 'none'}' (pid=${activeWin?.pid || 'none'}).`
        };
      }

      case 'COORDS_DRIFTED': {
        if (!this.grounder || !context.elementTarget) {
          return {
            healed: false,
            strategy: 'RE_GROUND',
            reason: 'Missing grounder or elementTarget for re-grounding'
          };
        }

        // 1. Physical Action & Observation: Ground element through physical providers (UIA/OCR)
        try {
          const fresh = await this.grounder.groundElement(context.elementTarget, {
            container: context.container
          });

          if (fresh && typeof fresh.cx === 'number' && typeof fresh.cy === 'number') {
            return {
              healed: true,
              strategy: 'RE_GROUND',
              freshCoords: { cx: fresh.cx, cy: fresh.cy },
              bounds: fresh.bounds || null,
              source: fresh.source
            };
          }

          return {
            healed: false,
            strategy: 'RE_GROUND',
            reason: 'Grounder returned invalid coordinates'
          };
        } catch (err) {
          // Fail-closed: grounder could not locate element
          return {
            healed: false,
            strategy: 'RE_GROUND',
            reason: `Re-grounding failed: ${err.message}`
          };
        }
      }

      case 'DISMISS_INTERRUPTION': {
        if (!context.modalTarget) {
          return {
            healed: false,
            strategy: 'DISMISS_INTERRUPTION',
            reason: 'Missing modalTarget to dismiss'
          };
        }

        // 1. Physical Action: Attempt to close modal window
        try {
          await this.cap.queryWindows('close', [String(context.modalTarget)]);
        } catch (err) {
          return {
            healed: false,
            strategy: 'DISMISS_INTERRUPTION',
            reason: `Close modal capability failed: ${err.message}`
          };
        }

        // 2. Physical Observation: Verify modal is no longer in visible windows
        try {
          const visible = await this.env.listVisibleWindows();
          const targetStr = String(context.modalTarget).toLowerCase();
          const stillPresent = visible.some(w =>
            (w.title || '').toLowerCase().includes(targetStr) ||
            String(w.hwnd) === targetStr
          );

          if (!stillPresent) {
            return {
              healed: true,
              strategy: 'DISMISS_INTERRUPTION',
              dismissedTarget: context.modalTarget
            };
          }

          return {
            healed: false,
            strategy: 'DISMISS_INTERRUPTION',
            reason: `Modal window '${context.modalTarget}' is still visible after close attempt.`
          };
        } catch (err) {
          return {
            healed: false,
            strategy: 'DISMISS_INTERRUPTION',
            reason: `Failed to verify modal dismissal: ${err.message}`
          };
        }
      }

      default:
        break;
    }

    throw new UnrecoverableFaultError(
      `Unknown or unhandled fault type '${faultType}' for step '${stepId}'.`,
      { stepId, faultType }
    );
  }

  /**
   * Resets healing attempt count for a step.
   */
  resetStep(stepId) {
    this.healingAttempts.delete(stepId);
  }
}

module.exports = { SelfHealingEngine, UnrecoverableFaultError };
