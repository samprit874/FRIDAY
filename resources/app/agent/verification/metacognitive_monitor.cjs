/* ===========================================================================
 * FRIDAY 2.0 — Verification & Metacognition: Metacognitive Monitor
 * ---------------------------------------------------------------------------
 * Implements Astra §19:
 *   - Repetitive Loop & Deadlock Detection: Identifies repeated identical failures,
 *     ping-pong alternating loops, and no-op stagnation.
 *   - Metacognitive Confidence Tracking: Real-time dynamic self-assessment (0.0-1.0)
 *     reflecting verified step progress, failure fatigue, and budget exhaustion.
 *   - Honest Termination Guarantees: Distinguishes between verified success,
 *     unachievable external barriers, and budget exhaustion to prevent flailing.
 * ========================================================================= */

'use strict';

class MetacognitiveMonitor {
  constructor(options = {}) {
    this.consecutiveLoopThreshold = options.consecutiveLoopThreshold || 3;
  }

  /**
   * Evaluates recent step history to detect circular loops or deadlock.
   *
   * @param {Array<object>} completedSteps - Sequence of executed steps
   * @returns {object} { isLoop: boolean, loopType: string, signature: string, advice: string }
   */
  detectLoop(completedSteps = []) {
    if (!Array.isArray(completedSteps) || completedSteps.length < 2) {
      return { isLoop: false };
    }

    const n = completedSteps.length;
    const recent = completedSteps.slice(-5);

    // 1. Identical Failure Loop: Same tool and params repeated 3 times with failure
    if (recent.length >= 3) {
      const last3 = recent.slice(-3);
      const allFailed = last3.every(s => !s.success);
      const sameTool = last3.every(s => s.tool === last3[0].tool);
      const sameParams = last3.every(s => JSON.stringify(s.params || {}) === JSON.stringify(last3[0].params || {}));

      if (allFailed && sameTool && sameParams) {
        return {
          isLoop: true,
          loopType: 'IDENTICAL_REPEATED_FAILURE',
          signature: `${last3[0].tool}:${JSON.stringify(last3[0].params)}`,
          advice: `Tool '${last3[0].tool}' failed 3 consecutive times with identical parameters. Strategy shift required: pick an alternative tool.`
        };
      }
    }

    // 2. Ping-Pong Alternating Loop (A -> B -> A -> B)
    if (recent.length >= 4) {
      const last4 = recent.slice(-4);
      const isPingPong = (
        last4[0].tool === last4[2].tool &&
        last4[1].tool === last4[3].tool &&
        last4[0].tool !== last4[1].tool &&
        !last4[3].success
      );

      if (isPingPong) {
        return {
          isLoop: true,
          loopType: 'PING_PONG_ALTERNATING_LOOP',
          signature: `${last4[0].tool}<->${last4[1].tool}`,
          advice: `Agent is ping-ponging between '${last4[0].tool}' and '${last4[1].tool}'. Break the loop by inspecting state with inspect_screen or wait_condition.`
        };
      }
    }

    // 3. Stagnation: Consecutive failures without any success
    if (recent.length >= 4 && recent.every(s => !s.success)) {
      return {
        isLoop: true,
        loopType: 'CONSECUTIVE_STAGNATION',
        signature: 'stagnation_4_failures',
        advice: '4 consecutive steps failed. Escalating to heavy reasoning and backtracking to last checkpoint.'
      };
    }

    return { isLoop: false };
  }

  /**
   * Evaluates dynamic confidence score (0.0 to 1.0) based on execution health.
   *
   * @param {object} scratchpad - Agent scratchpad
   * @param {number} iterations - Current iteration count
   * @param {number} maxIterations - Maximum allowed iterations
   * @returns {number} Confidence score (0.0 - 1.0)
   */
  assessConfidence(scratchpad = {}, iterations = 1, maxIterations = 25) {
    let score = 0.85; // Prior

    const completed = scratchpad.completedSteps || [];
    const failures = scratchpad.failureCount || 0;

    // Penalty for failures
    score -= (failures * 0.12);

    // Boost for consecutive recent successes
    const recentSuccesses = completed.slice(-3).filter(s => s.success).length;
    score += (recentSuccesses * 0.05);

    // Budget fatigue penalty as iterations near max
    const budgetUsageRatio = iterations / maxIterations;
    if (budgetUsageRatio > 0.7) {
      score -= (budgetUsageRatio - 0.7) * 0.5;
    }

    // Clamp between 0.05 and 0.99
    return Math.max(0.05, Math.min(0.99, Number(score.toFixed(2))));
  }

  /**
   * Evaluates termination conditions and safety bounds.
   *
   * @param {object} params
   * @param {string} params.goal
   * @param {object} params.scratchpad
   * @param {number} params.iterations
   * @param {number} params.maxIterations
   * @returns {object} { shouldTerminate: boolean, verdict: string, reason: string }
   */
  assessTermination({ goal, scratchpad, iterations, maxIterations }) {
    // 1. Budget exhaustion
    if (iterations >= maxIterations) {
      return {
        shouldTerminate: true,
        verdict: 'BUDGET_EXHAUSTED',
        reason: `Task reached maximum iteration limit (${maxIterations}) without resolution.`
      };
    }

    // 2. Fatal loop / Unachievable detection
    const loopCheck = this.detectLoop(scratchpad.completedSteps || []);
    if (loopCheck.isLoop && (scratchpad.failureCount || 0) >= 5) {
      return {
        shouldTerminate: true,
        verdict: 'GOAL_UNACHIEVABLE',
        reason: `Autonomous loop detected insurmountable barrier: ${loopCheck.advice}`
      };
    }

    return {
      shouldTerminate: false,
      verdict: 'CONTINUE',
      reason: 'Execution within valid confidence and budget boundaries.'
    };
  }
}

const defaultMetacognitiveMonitor = new MetacognitiveMonitor();

module.exports = {
  MetacognitiveMonitor,
  defaultMetacognitiveMonitor
};
