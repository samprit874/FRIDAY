/* ===========================================================================
 * FRIDAY 2.0 — Hybrid Gemini Agent Router (Gemini 3.1 Pro & 3.8 Flash)
 * ---------------------------------------------------------------------------
 * Automatically routes agent requests based on task complexity, horizon,
 * tool dependency, code scope, and risk profile:
 *   - Gemini 3.1 Pro  (HEAVY MODE): Deep reasoning, architecture, refactoring,
 *                                  debugging, multi-file agentic workflows.
 *   - Gemini 3.8 Flash (FAST MODE) : Low-latency, micro-actions, quick lookups,
 *                                  formatting, small edits, explanations.
 *
 * Invariants:
 *   - Zero Financial Cost: Zero tokens or network calls used for router decisions.
 *   - Sub-millisecond Execution: Lightweight structural AST/pattern heuristic (<2ms).
 *   - Non-Destructive State Preservation: Escalation from Flash -> Pro preserves
 *     100% of execution context, scratchpad history, and file mutations.
 *   - Safety Invariant: Model selection NEVER bypasses RiskPolicy or confirmation.
 * ========================================================================= */

'use strict';

const { MODELS, MODEL_PROFILES, REASONING_TIERS } = require('./gemini_key_pool.cjs');

const ROUTER_MODES = Object.freeze({
  AUTO: 'auto',
  HEAVY: 'heavy',
  FAST: 'fast'
});

const RISK_LEVELS = Object.freeze({
  LOW: 'low',
  MEDIUM: 'medium',
  HIGH: 'high',
  CRITICAL: 'critical'
});

class HybridModelRouter {
  constructor(options = {}) {
    this.models = options.models || MODELS;
    this.logger = options.logger || console;
  }

  /**
   * Evaluates task goal and context to produce a structured routing decision.
   *
   * @param {string} goal - User's prompt or task objective
   * @param {object} [context={}] - Execution context, environment state, or options
   * @returns {object} Structured task assessment and model recommendation
   */
  assessTask(goal = '', context = {}) {
    if (typeof goal !== 'string') {
      goal = String(goal || '');
    }

    const raw = goal.trim();

    // 1. Check for explicit command overrides (/heavy, /fast, /auto)
    let cleanGoal = raw;
    let explicitOverride = null;
    let overrideReason = null;

    if (/^\/heavy\b/i.test(cleanGoal)) {
      explicitOverride = ROUTER_MODES.HEAVY;
      cleanGoal = cleanGoal.replace(/^\/heavy\s*/i, '').trim();
      overrideReason = 'User explicit command override: /heavy';
    } else if (/^\/fast\b/i.test(cleanGoal)) {
      explicitOverride = ROUTER_MODES.FAST;
      cleanGoal = cleanGoal.replace(/^\/fast\s*/i, '').trim();
      overrideReason = 'User explicit command override: /fast';
    } else if (/^\/auto\b/i.test(cleanGoal)) {
      explicitOverride = ROUTER_MODES.AUTO;
      cleanGoal = cleanGoal.replace(/^\/auto\s*/i, '').trim();
      overrideReason = 'User explicit command override: /auto';
    }

    // 2. Check for natural-language overrides if no command prefix was given
    if (!explicitOverride || explicitOverride === ROUTER_MODES.AUTO) {
      if (/\b(use\s+(the\s+)?(strongest|best|heavy|pro|most\s+capable)\s+model|maximum\s+reasoning|deep\s+reasoning|think\s+deeply|heavy\s+mode)\b/i.test(cleanGoal)) {
        explicitOverride = ROUTER_MODES.HEAVY;
        overrideReason = 'User natural language override for maximum reasoning';
      } else if (/\b(do\s+this\s+quickly|fast\s+mode|quick\s+(mode|answer|response|lookup)|speed\s+over\s+quality|use\s+(the\s+)?fast(est)?\s+model|use\s+flash)\b/i.test(cleanGoal)) {
        explicitOverride = ROUTER_MODES.FAST;
        overrideReason = 'User natural language override for high-speed execution';
      }
    }

    // If options contain forceHeavy or reasoningTier
    if (context.forceHeavy === true) {
      explicitOverride = ROUTER_MODES.HEAVY;
      overrideReason = 'Programmatic option: forceHeavy=true';
    } else if (context.reasoningTier === REASONING_TIERS.HIGH || context.reasoningTier === REASONING_TIERS.XHIGH) {
      explicitOverride = ROUTER_MODES.HEAVY;
      overrideReason = `Programmatic option: reasoningTier=${context.reasoningTier}`;
    }

    // 3. Structural Complexity Scoring (0–10)
    let score = 3; // Base neutral score
    let reasoningRequired = false;
    let longHorizon = false;
    let requiresPlanning = false;
    let estimatedTools = 1;
    let filesInvolved = 0;
    let riskLevel = RISK_LEVELS.LOW;
    const reasons = [];

    const lower = cleanGoal.toLowerCase();

    // Check for trivial / conversational queries (0–2 score)
    const isGreetingOrTiny = /^(hi|hello|hey|greetings|good\s+(morning|afternoon|evening)|who\s+are\s+you|what\s+is\s+your\s+name|ping)\b/i.test(lower) ||
      /^what\s+is\s+\d+\s*[\+\-\*\/]\s*\d+\??$/i.test(lower) ||
      (cleanGoal.length < 25 && /^(what|how|where|is|are|can)\b/i.test(lower) && !/debug|fix|code|error/i.test(lower));

    if (isGreetingOrTiny) {
      score = 1;
      estimatedTools = 0;
      filesInvolved = 0;
      reasons.push('Simple conversational greeting or quick factual query');
    } else {
      // Analyze file mentions & paths
      const fileMatches = cleanGoal.match(/\b[\w\-./\\]+\.(js|cjs|mjs|ts|tsx|py|json|html|css|md|cpp|c|h|cs|rs|go|sql|sh|bat|ps1)\b/gi) || [];
      const wildcardMatches = cleanGoal.match(/\b(all\s+files|across\s+(the\s+)?(entire\s+)?(repo|repository|codebase|project)|entire\s+repository|multi-file|multiple\s+files|\*\.\w+)\b/gi);
      filesInvolved = fileMatches.length;

      if (wildcardMatches) {
        filesInvolved = Math.max(filesInvolved, 8);
        score += 4;
        longHorizon = true;
        reasoningRequired = true;
        reasons.push('Repository-wide or multi-file scope');
      } else if (filesInvolved >= 3) {
        score += 3;
        reasoningRequired = true;
        reasons.push(`Multiple specific files involved (${filesInvolved})`);
      } else if (filesInvolved === 1) {
        score += 1;
      }

      // Check for High-Complexity Domains (Refactoring, Architecture, Debugging, Race conditions)
      if (/\b(refactor|architect(ure)?|redesign|rewrite|re-architect|overhaul)\b/i.test(lower)) {
        score += 4;
        reasoningRequired = true;
        requiresPlanning = true;
        reasons.push('Architectural refactoring or systemic redesign');
      }

      if (/\b(race\s+condition|deadlock|concurrency|memory\s+leak|segfault|heisenbug|stack\s*trace|unhandled\s*rejection)\b/i.test(lower)) {
        score += 4;
        reasoningRequired = true;
        reasons.push('Complex concurrency, memory, or deep debugging');
      }

      if (/\b(debug|investigate\s+bug|root\s+cause|fix\s+issue|why\s+is\s+it\s+failing|test\s+failure)\b/i.test(lower)) {
        score += 3;
        reasoningRequired = true;
        reasons.push('Diagnostic debugging and root-cause analysis');
      }

      // Check for Complex Infrastructure, Data Pipelines & Migrations
      if (/\b(pipeline|migration|database|full\s*stack|distributed|microservice|cluster)\b/i.test(lower)) {
        score += 2;
        longHorizon = true;
        reasons.push('Data pipeline, database migration or infrastructure scope');
      }

      // Check for Agentic Closed-Loop patterns (plan -> execute -> test -> verify)
      if (/\b(and\s+then|then\s+run|after\s+that|verify\s+that|test\s+everything|fix\s+any\s+errors|closed\s*loop|multi-step)\b/i.test(lower) ||
          (/\b(code|build|implement|plan)\b/i.test(lower) && /\b(test|verify)\b/i.test(lower) && /\b(fix|debug|failures?)\b/i.test(lower)) ||
          (/\b(code|build|implement)\b/i.test(lower) && /\b(test|verify|fix)\b/i.test(lower))) {
        score += 3;
        requiresPlanning = true;
        longHorizon = true;
        estimatedTools = Math.max(estimatedTools, 4);
        reasons.push('Multi-step dependent agentic execution loop');
      }

      // Check for High-Risk / System operations
      if (/\b(format\s+[c-z]:|rm\s+-rf|del\s+\/s|drop\s+database|truncate\s+table|delete\s+all|kill\s+process|shutdown|registry)\b/i.test(lower)) {
        score += 3;
        riskLevel = RISK_LEVELS.CRITICAL;
        reasoningRequired = true;
        reasons.push('High-risk system or data modification command');
      } else if (/\b(install|npm\s+i|git\s+push|patch|write|delete|create)\b/i.test(lower)) {
        riskLevel = RISK_LEVELS.MEDIUM;
        estimatedTools = Math.max(estimatedTools, 2);
      }

      // Check for Simple Explanations, Formatting, or Fast operations (reducing score)
      if (/^(explain|what\s+is|what\s+does|how\s+does|summarize|format|beautify|lint|convert|translate)\b/i.test(lower) &&
          !/refactor|debug|fix|race|memory|across/i.test(lower) && filesInvolved <= 1) {
        score = Math.min(score, 3);
        reasons.push('Informational lookup or single-step formatting');
      }

      if (/^rename\s+(this\s+)?variable\b/i.test(lower) || /^what'?s\s+(the\s+)?current\s+cpu\b/i.test(lower)) {
        score = Math.min(score, 2);
        reasons.push('Routine single-action lookup or rename');
      }

      // Length and multi-sentence heuristic
      const sentences = cleanGoal.split(/[.!?;\n]+/).filter(s => s.trim().length > 0);
      if (sentences.length >= 3) {
        score += 1;
        longHorizon = true;
      }
    }

    // Clamp score to [0, 10]
    score = Math.max(0, Math.min(10, score));

    if (score >= 7) {
      reasoningRequired = true;
    }
    if (estimatedTools === 1 && score >= 5) {
      estimatedTools = 3;
    }

    // Determine Model Choice
    let recommendedModel = this.models.FAST;
    let modelMode = 'FAST';
    let finalReason = '';

    if (explicitOverride) {
      if (explicitOverride === ROUTER_MODES.HEAVY) {
        recommendedModel = this.models.HEAVY;
        modelMode = 'HEAVY';
        finalReason = overrideReason || 'Explicit heavy mode override';
      } else if (explicitOverride === ROUTER_MODES.FAST) {
        recommendedModel = this.models.FAST;
        modelMode = 'FAST';
        finalReason = overrideReason || 'Explicit fast mode override';
      } else {
        // AUTO with stripped command
        if (score >= 7 || (score >= 4 && (requiresPlanning || longHorizon))) {
          recommendedModel = this.models.HEAVY;
          modelMode = 'HEAVY';
          finalReason = reasons.join('; ') || 'High complexity reasoning required';
        } else {
          recommendedModel = this.models.FAST;
          modelMode = 'FAST';
          finalReason = reasons.join('; ') || 'Lightweight task suited for Fast mode';
        }
      }
    } else {
      if (score >= 7) {
        recommendedModel = this.models.HEAVY;
        modelMode = 'HEAVY';
        finalReason = reasons.join('; ') || 'Complex high-reasoning task';
      } else if (score >= 4 && (requiresPlanning || longHorizon || filesInvolved >= 3)) {
        recommendedModel = this.models.HEAVY;
        modelMode = 'HEAVY';
        finalReason = `Moderate complexity (${score}/10) with dependent steps or planning: ${reasons.join('; ')}`;
      } else {
        recommendedModel = this.models.FAST;
        modelMode = 'FAST';
        finalReason = reasons.join('; ') || 'Simple low-complexity request';
      }
    }

    const assessment = {
      complexity: score,
      reasoning_required: reasoningRequired,
      long_horizon: longHorizon,
      tool_count_estimate: estimatedTools,
      files_involved: filesInvolved,
      requires_planning: requiresPlanning,
      risk_level: riskLevel,
      recommended_model: recommendedModel,
      model_mode: modelMode,
      model_display: modelMode === 'HEAVY' ? 'Gemini 3.8 Flash (Thinking)' : 'Gemini 3.8 Flash',
      reasoning_tier: modelMode === 'HEAVY' ? REASONING_TIERS.HIGH : REASONING_TIERS.LOW,
      reason: finalReason,
      clean_goal: cleanGoal,
      override_applied: explicitOverride
    };

    return assessment;
  }

  /**
   * Evaluates if a running FAST-mode task should dynamically escalate to HEAVY.
   *
   * @param {object} stepContext - Step observations, failures, and scratchpad state
   * @returns {{ shouldEscalate: boolean, reason: string }}
   */
  shouldEscalate(stepContext = {}) {
    const { failureCount = 0, isLoop = false, recentError = null, filesDiscovered = 0, stepIndex = 0 } = stepContext;

    if (failureCount >= 2) {
      return {
        shouldEscalate: true,
        reason: `Repeated step failures (${failureCount}) require Gemini 3.1 Pro deep diagnosis.`
      };
    }

    if (isLoop) {
      return {
        shouldEscalate: true,
        reason: 'Metacognitive execution loop detected; escalating to Gemini 3.1 Pro for plan restructuring.'
      };
    }

    if (filesDiscovered >= 4 && stepIndex >= 2) {
      return {
        shouldEscalate: true,
        reason: `Scope expanded to ${filesDiscovered} files during execution; escalating to Gemini 3.1 Pro.`
      };
    }

    if (recentError && /syntaxerror|referenceerror|typeerror|assertionerror|deadlock/i.test(String(recentError))) {
      return {
        shouldEscalate: true,
        reason: `Code or runtime fault encountered: "${String(recentError).slice(0, 60)}"; escalating to Pro for debugging.`
      };
    }

    return { shouldEscalate: false, reason: '' };
  }

  /**
   * Checks if an isolated leaf subtask can be safely delegated to FAST mode while in HEAVY mode.
   *
   * @param {string} subtaskGoal
   * @param {object} [context={}]
   * @returns {boolean}
   */
  canDelegateToFast(subtaskGoal = '', context = {}) {
    if (!subtaskGoal || typeof subtaskGoal !== 'string') return false;

    // Never downgrade if current operation is a high-risk or architectural decision
    if (context.isArchitectural || context.isDebugging || context.riskLevel === RISK_LEVELS.CRITICAL) {
      return false;
    }

    const lower = subtaskGoal.toLowerCase();
    const isLeaf = /^(format|beautify|summarize|print|log|notify|check\s+status|read\s+file|ping)\b/i.test(lower) &&
      !/refactor|debug|fix|race|architect/i.test(lower);

    return isLeaf;
  }

  /**
   * Logs structured router telemetry cleanly according to specification without leaking sensitive data.
   */
  logRoutingTelemetry(assessment) {
    this.logger.log(`\n[MODEL ROUTER]
Task complexity: ${assessment.complexity}/10
Reasoning required: ${assessment.reasoning_required}
Long horizon: ${assessment.long_horizon}
Estimated tools: ${assessment.tool_count_estimate}
Files involved: ${assessment.files_involved}
Selected model: ${assessment.model_display} (${assessment.model_mode} MODE)
Reason: ${assessment.reason}\n`);
  }
}

const defaultModelRouter = new HybridModelRouter();

module.exports = {
  HybridModelRouter,
  defaultModelRouter,
  ROUTER_MODES,
  RISK_LEVELS
};
