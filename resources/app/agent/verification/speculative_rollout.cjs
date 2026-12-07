/* ===========================================================================
 * FRIDAY 2.0 — Verification & Metacognition: Multi-Candidate Speculative Rollout
 * ---------------------------------------------------------------------------
 * Implements Astra §17:
 *   - Speculative Branching: Generates N alternative action candidates when facing
 *     recovery, ambiguity, or high-risk decisions.
 *   - Speculative Scoring & Value Heuristic: Scores candidates on feasibility,
 *     risk posture, reversibility, and goal progress.
 *   - Best-of-N Candidate Selection: Returns ranked candidates with the highest
 *     confidence branch selected for execution.
 * ========================================================================= */

'use strict';

const { defaultGeminiPool, REASONING_TIERS } = require('../runtime/gemini_key_pool.cjs');
const { defaultSchemaEnforcer } = require('../runtime/schema_enforcer.cjs');
const { RISK_TIERS } = require('../policy/risk_policy.cjs');

class SpeculativeRolloutEngine {
  constructor(options = {}) {
    this.geminiPool = options.geminiPool || defaultGeminiPool;
    this.schemaEnforcer = options.schemaEnforcer || defaultSchemaEnforcer;
    this.toolRegistry = options.toolRegistry || null;
  }

  setRegistry(toolRegistry) {
    this.toolRegistry = toolRegistry;
  }

  /**
   * Generates N candidate action proposals using Gemini 2.5 Pro.
   *
   * @param {object} params
   * @param {string} params.goal - Active goal
   * @param {object} params.scratchpad - Current progress, history, errors
   * @param {object} params.envContext - Environment context
   * @param {Array<object>} params.availableTools - Filtered tool subset
   * @param {number} [params.candidateCount=3] - Number of diverse candidates to generate
   * @returns {Promise<Array<object>>} List of candidate actions
   */
  async generateCandidates({ goal, scratchpad, envContext, availableTools, candidateCount = 3 }) {
    const prompt = `You are FRIDAY's Astra Speculative Rollout Engine.
Goal: "${goal}"
Active Windows: ${envContext?.openWindows || 'None'}
Completed Steps: ${JSON.stringify((scratchpad?.completedSteps || []).slice(-3))}
Recent Errors/Critiques: ${JSON.stringify((scratchpad?.recentObservations || []).slice(-2))}

Available Tools:
${JSON.stringify((availableTools || []).map(t => ({ name: t.name, desc: t.description })), null, 2)}

Generate ${candidateCount} DISTINCT, alternative next action candidates to solve this step.
Each candidate must use a different strategy or tool (e.g. Candidate 1: UI click, Candidate 2: Keyboard shortcut or shell command, Candidate 3: Inspection/search).

Respond ONLY with this JSON schema:
{
  "candidates": [
    {
      "strategyName": "Short descriptive name",
      "tool": "tool_name",
      "parameters": { ... },
      "expectedOutcome": "Description of expected state change",
      "rationale": "Why this candidate could work",
      "estimatedRisk": "LOW" | "MEDIUM" | "HIGH"
    }
  ]
}`;

    try {
      const res = await this.geminiPool.generateContent({
        contents: prompt,
        systemInstruction: 'You are an autonomous speculative planning engine. Produce diverse, feasible candidates.',
        reasoningTier: REASONING_TIERS.HIGH,
        forceHeavy: true
      });

      const parsed = this.schemaEnforcer.repairJson(res.text);
      if (parsed && Array.isArray(parsed.candidates)) {
        return parsed.candidates;
      }
    } catch (err) {
      console.warn('[SpeculativeRollout] Candidate generation warning:', err.message);
    }

    // Fallback deterministic candidate generation
    return this._generateDeterministicFallbackCandidates(goal, scratchpad);
  }

  /**
   * Speculatively evaluates and scores candidate branches.
   *
   * @param {Array<object>} candidates - List of candidate actions
   * @param {object} envContext - Current OS environment
   * @returns {Array<object>} Scored and ranked candidates
   */
  scoreCandidates(candidates, envContext = {}) {
    if (!Array.isArray(candidates) || candidates.length === 0) {
      return [];
    }

    const scored = candidates.map(c => {
      let score = 0.5; // Baseline prior
      const reasons = [];

      // 1. Tool existence check
      if (this.toolRegistry) {
        const registered = this.toolRegistry.getTool(c.tool);
        if (!registered) {
          score -= 0.4;
          reasons.push(`Tool '${c.tool}' does not exist in registry`);
        } else {
          score += 0.2;
          // Risk penalty for Tier 3 / Tier 4
          if (registered.riskTier === RISK_TIERS.TIER_0_SAFE) score += 0.15;
          if (registered.riskTier === RISK_TIERS.TIER_3_HIGH) score -= 0.1;
        }
      }

      // 2. Window context relevance
      const openWins = String(envContext?.openWindows || '').toLowerCase();
      const targetHint = String(c.parameters?.target || c.parameters?.targetWindow || '').toLowerCase();
      if (targetHint && openWins.includes(targetHint)) {
        score += 0.2;
        reasons.push(`Target '${targetHint}' matches active window`);
      }

      // 3. Completeness of parameters
      if (c.parameters && Object.keys(c.parameters).length > 0) {
        score += 0.1;
      } else if (c.tool !== 'inspect_screen') {
        score -= 0.1;
        reasons.push('Empty parameters for non-inspection tool');
      }

      // Clamp between 0.05 and 0.99
      const finalScore = Math.max(0.05, Math.min(0.99, Number(score.toFixed(3))));

      return {
        ...c,
        speculativeScore: finalScore,
        evaluationNotes: reasons.join('; ') || 'Standard candidate'
      };
    });

    // Sort descending by score
    scored.sort((a, b) => b.speculativeScore - a.speculativeScore);
    return scored;
  }

  /**
   * Generates and picks the best speculative action in one call.
   */
  async selectBestCandidate(params) {
    const candidates = await this.generateCandidates(params);
    const ranked = this.scoreCandidates(candidates, params.envContext);
    return {
      bestCandidate: ranked[0] || null,
      allCandidates: ranked
    };
  }

  _generateDeterministicFallbackCandidates(goal, scratchpad) {
    return [
      {
        strategyName: 'Perception Inspection',
        tool: 'inspect_screen',
        parameters: { mode: 'windows' },
        expectedOutcome: 'Identify active windows',
        rationale: 'Inspect environment state before retrying action'
      },
      {
        strategyName: 'Native Keyboard/Focus Interaction',
        tool: 'desktop_action',
        parameters: { action: 'focus', target: goal.split(' ')[0] || '' },
        expectedOutcome: 'Bring target app to foreground',
        rationale: 'Ensure application has focus'
      },
      {
        strategyName: 'Wait and Settle',
        tool: 'wait_condition',
        parameters: { ms: 1000 },
        expectedOutcome: 'Allow OS to settle',
        rationale: 'Give background processes time to update'
      }
    ];
  }
}

const defaultSpeculativeRollout = new SpeculativeRolloutEngine();

module.exports = {
  SpeculativeRolloutEngine,
  defaultSpeculativeRollout
};
