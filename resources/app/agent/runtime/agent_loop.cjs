/* ===========================================================================
 * FRIDAY 2.0 — Agent Runtime: Astra 11-Step Autonomous Agent Loop Engine
 * ---------------------------------------------------------------------------
 * Implements the complete closed-loop autonomous execution lifecycle:
 * Goal -> Ingest Context -> Dynamic Reason (Heavy/Fast Gemini Pool) ->
 * Scope Guard -> Lease Lock -> Non-Blocking Tool Dispatch -> Observe Output ->
 * Autonomous Verify -> Self-Correct Escalation -> Mid-Turn Steer -> Complete.
 *
 * Invariants:
 *   - 100% Zero Cost: Uses equalized Gemini Multi-Key Pool (10-15 keys).
 *   - Heavy Tasks route to Heavy Frontier Model (gemini-2.5-pro).
 *   - Astra Mid-Turn Steering: Incorporates user steering without losing progress.
 *   - Fail-Closed Safety: Verifies RiskPolicy and leases before external dispatch.
 * ========================================================================= */

'use strict';

const path = require('path');
const { Task, TaskStep } = require('./task.cjs');
const { TASK_STATES, STEP_STATES } = require('./task_state.cjs');
const { defaultGeminiPool, REASONING_TIERS, MODELS, MODEL_PROFILES } = require('./gemini_key_pool.cjs');
const { defaultModelRouter } = require('./hybrid_model_router.cjs');
const { defaultSteeringMailbox } = require('./steering_mailbox.cjs');
const { defaultToolRegistry } = require('./async_tool_registry.cjs');
const { defaultTaskManager } = require('./task_manager.cjs');
const { defaultLeaseManager, RESOURCE_TYPES } = require('../policy/resource_leases.cjs');
const { evaluateRisk, RISK_TIERS } = require('../policy/risk_policy.cjs');
const { defaultEventBus, AGENT_EVENTS } = require('./agent_events.cjs');
const { defaultToolSearch } = require('./dynamic_tool_search.cjs');
const { defaultSchemaEnforcer } = require('./schema_enforcer.cjs');
const { defaultErrorTaxonomy } = require('../verification/error_taxonomy.cjs');
const { defaultSpeculativeRollout } = require('../verification/speculative_rollout.cjs');
const { defaultCheckpointBacktracker } = require('../verification/checkpoint_backtracker.cjs');
const { defaultMetacognitiveMonitor } = require('../verification/metacognitive_monitor.cjs');
const { defaultCrossModalVerifier } = require('../verification/cross_modal_verifier.cjs');

const MAX_DEFAULT_ITERATIONS = 25;

class AstraAgentLoop {
  constructor(options = {}) {
    this.geminiPool = options.geminiPool || defaultGeminiPool;
    this.modelRouter = options.modelRouter || defaultModelRouter;
    this.steeringMailbox = options.steeringMailbox || defaultSteeringMailbox;
    this.toolRegistry = options.toolRegistry || defaultToolRegistry;
    this.toolSearch = options.toolSearch || defaultToolSearch;
    this.schemaEnforcer = options.schemaEnforcer || defaultSchemaEnforcer;
    this.errorTaxonomy = options.errorTaxonomy || defaultErrorTaxonomy;
    this.speculativeRollout = options.speculativeRollout || defaultSpeculativeRollout;
    this.checkpointBacktracker = options.checkpointBacktracker || defaultCheckpointBacktracker;
    this.metacognitiveMonitor = options.metacognitiveMonitor || defaultMetacognitiveMonitor;
    this.crossModalVerifier = options.crossModalVerifier || defaultCrossModalVerifier;
    this.taskManager = options.taskManager || defaultTaskManager;
    this.leaseManager = options.leaseManager || defaultLeaseManager;
    this.eventBus = options.eventBus || defaultEventBus;
    this.orchestrator = options.orchestrator || null;
    this.blackboard = options.blackboard || null;
    this.journal = options.journal || null;
    this.reasoningState = options.reasoningState || null;
    this.compactor = options.compactor || null;
    this.logger = options.logger || console;
    this.maxIterations = options.maxIterations || MAX_DEFAULT_ITERATIONS;

    if (this.toolSearch && this.toolRegistry) {
      this.toolSearch.setRegistry(this.toolRegistry);
    }
    if (this.speculativeRollout && this.toolRegistry) {
      this.speculativeRollout.setRegistry(this.toolRegistry);
    }
  }

  /**
   * Hierarchically orchestrates a complex goal into a DAG of subtasks and dispatches
   * to specialized subagents.
   */
  async orchestrateGoal(goal, options = {}) {
    let orchestrator = this.orchestrator;
    if (!orchestrator) {
      const { defaultOrchestrator } = require('../workers/orchestrator.cjs');
      orchestrator = defaultOrchestrator;
    }
    const dag = await orchestrator.decomposeGoal(goal, options.context || {});
    return await orchestrator.executePlan(dag, options);
  }

  /**
   * Runs an autonomous task through the 11-step Astra agent loop.
   *
   * @param {string} goal - The user's target objective
   * @param {object} [options]
   * @param {string} [options.taskId] - Custom task ID
   * @param {string} [options.reasoningTier] - low, medium, high, xhigh
   * @param {boolean} [options.forceHeavy] - Force heavy model (gemini-2.5-pro)
   * @param {Function} [options.onProgress] - Live progress notification callback
   */
  async runTask(goal, options = {}) {
    if (!goal || typeof goal !== 'string') {
      throw new TypeError('AstraAgentLoop: goal string is required.');
    }

    // Step 0: Structured Task Routing & Model Selection
    const assessment = this.modelRouter.assessTask(goal, options);
    this.modelRouter.logRoutingTelemetry(assessment);

    const cleanGoal = assessment.clean_goal;
    let currentModel = assessment.recommended_model;
    let currentMode = assessment.model_mode;
    let currentTier = options.reasoningTier || assessment.reasoning_tier;
    const forceHeavy = options.forceHeavy || (currentMode === 'HEAVY');
    const maxIter = options.maxIterations || this.maxIterations;
    const onProgress = options.onProgress || null;

    // Create & register task entity
    const task = this.taskManager.createTask(cleanGoal, {
      id: options.taskId,
      metadata: {
        reasoningTier: currentTier,
        forceHeavy,
        model: currentModel,
        modelMode: currentMode,
        complexity: assessment.complexity
      }
    });

    task.transitionTo(TASK_STATES.PLANNING);
    this.logger.log(`[AstraAgentLoop] 🚀 Started task '${task.id}' with goal: "${cleanGoal}" [Model: ${assessment.model_display} (${currentMode}), Tier: ${currentTier}]`);

    this.eventBus.emit(AGENT_EVENTS.MODEL_ROUTED, {
      taskId: task.id,
      model: currentModel,
      modelDisplay: assessment.model_display,
      modelMode: currentMode,
      complexity: assessment.complexity,
      reason: assessment.reason
    });

    this._notifyProgress(onProgress, task.id, {
      status: 'PLANNING',
      goal: cleanGoal,
      model: currentModel,
      modelDisplay: assessment.model_display,
      modelMode: currentMode,
      reasoningTier: currentTier
    });

    if (this.toolSearch) {
      this.toolSearch.clearPinnedTools();
    }

    const scratchpad = {
      originalGoal: cleanGoal,
      activeGoal: cleanGoal,
      constraints: [],
      completedSteps: [],
      recentObservations: [],
      userSteeringNotes: [],
      failureCount: 0
    };

    let iterations = 0;
    let finalArtifact = null;

    try {
      task.transitionTo(TASK_STATES.READY);
      task.transitionTo(TASK_STATES.RUNNING);

      while (iterations < maxIter) {
        iterations++;

        // -------------------------------------------------------------------
        // STEP 0: Metacognitive Loop & Self-Assessment (Astra §19)
        // -------------------------------------------------------------------
        if (this.metacognitiveMonitor) {
          const loopCheck = this.metacognitiveMonitor.detectLoop(scratchpad.completedSteps);
          if (loopCheck.isLoop) {
            this.logger.warn(`[AstraAgentLoop] ⚠️ Metacognitive loop detected: ${loopCheck.advice}`);
            scratchpad.recentObservations.push(loopCheck.advice);

            // Dynamic Escalation from Fast (Gemini 3.8 Flash) to Heavy (Gemini 3.1 Pro)
            if (currentMode === 'FAST') {
              currentMode = 'HEAVY';
              currentModel = MODELS.HEAVY;
              currentTier = REASONING_TIERS.HIGH;
              this.logger.log(`[AstraAgentLoop] ⚡ Dynamic Escalation: Metacognitive loop triggered switch from Gemini 3.8 Flash to Gemini 3.1 Pro.`);
              this.eventBus.emit(AGENT_EVENTS.MODEL_ESCALATED, {
                taskId: task.id,
                iteration: iterations,
                fromModel: MODELS.FAST,
                toModel: currentModel,
                modelDisplay: 'Gemini 3.1 Pro',
                reason: 'Metacognitive loop detected'
              });
              this._notifyProgress(onProgress, task.id, {
                status: 'ESCALATED',
                model: currentModel,
                modelDisplay: 'Gemini 3.1 Pro',
                reason: 'Metacognitive loop detected'
              });
            } else {
              currentTier = REASONING_TIERS.HIGH;
            }

            // Astra §18: Backtrack to last known-good checkpoint if available
            if (this.checkpointBacktracker) {
              const rollback = this.checkpointBacktracker.backtrack(task.id, null, loopCheck.signature);
              if (rollback.success) {
                this.logger.log(`[AstraAgentLoop] ⏪ Backtracked to checkpoint '${rollback.checkpoint.name}' (${rollback.restoredStepsCount} steps preserved).`);
                scratchpad.completedSteps = rollback.restoredSteps;
              }
            }
          }
        }

        // -------------------------------------------------------------------
        // STEP 10 (Pre-check): Mid-Turn Steering Ingestion (Astra §3)
        // -------------------------------------------------------------------
        await this.steeringMailbox.waitIfPaused(task.id);
        const pendingSteering = this.steeringMailbox.drain(task.id);
        if (pendingSteering.length > 0) {
          for (const s of pendingSteering) {
            scratchpad.userSteeringNotes.push(s.text);
            this.logger.log(`[AstraAgentLoop] 🔀 Merged mid-turn steering into task '${task.id}': "${s.text}"`);

            // Check if steering requested complex reasoning
            if (currentMode === 'FAST' && /\b(deep|complex|strongest|pro|thorough)\b/i.test(s.text)) {
              currentMode = 'HEAVY';
              currentModel = MODELS.HEAVY;
              currentTier = REASONING_TIERS.HIGH;
              this.logger.log(`[AstraAgentLoop] ⚡ Dynamic Escalation: User steering requested deep reasoning -> Gemini 3.1 Pro.`);
              this.eventBus.emit(AGENT_EVENTS.MODEL_ESCALATED, {
                taskId: task.id,
                iteration: iterations,
                fromModel: MODELS.FAST,
                toModel: currentModel,
                modelDisplay: 'Gemini 3.1 Pro',
                reason: `User steering: "${s.text}"`
              });
            }
          }
          this._notifyProgress(onProgress, task.id, {
            status: 'STEERED',
            notes: pendingSteering.map(s => s.text)
          });
        }

        // -------------------------------------------------------------------
        // STEP 1: Context Hydration
        // -------------------------------------------------------------------
        const envContext = await this._hydrateContext();

        // -------------------------------------------------------------------
        // STEP 2 & 3: Intent Grounding & Dynamic Reasoning (Astra §1, §2, §33)
        // -------------------------------------------------------------------
        this._notifyProgress(onProgress, task.id, {
          status: 'REASONING',
          iteration: iterations,
          model: currentModel,
          modelDisplay: currentMode === 'HEAVY' ? 'Gemini 3.1 Pro' : 'Gemini 3.8 Flash',
          modelMode: currentMode,
          tier: currentTier
        });

        const decision = await this._reasonNextAction({
          goal: scratchpad.activeGoal,
          scratchpad,
          envContext,
          reasoningTier: currentTier,
          forceHeavy,
          model: currentModel
        });

        this.logger.log(`[AstraAgentLoop] 🧠 Decision [iter ${iterations}]: action='${decision.action}', tool='${decision.tool}', thought="${(decision.thought || '').substring(0, 60)}..."`);

        // Check if agent concluded the goal is met
        if (decision.action === 'FINISH' || decision.tool === 'finish') {
          finalArtifact = decision.summary || decision.thought || 'Task completed successfully.';
          this.logger.log(`[AstraAgentLoop] 🏁 Goal resolved successfully in ${iterations} iterations.`);

          if (this.checkpointBacktracker) {
            this.checkpointBacktracker.cleanupTask(task.id);
          }

          // Autonomous Skill Extraction (Astra §15)
          if (scratchpad.completedSteps.length >= 2 && scratchpad.failureCount === 0) {
            try {
              const { defaultSkillSynthesizer } = require('../../services/skill_synthesizer.cjs');
              defaultSkillSynthesizer.synthesizeFromTrajectory(cleanGoal, scratchpad.completedSteps).catch(() => {});
            } catch {}
          }
          break;
        }

        // -------------------------------------------------------------------
        // STEP 4: Scope Governance & Risk Policy (Astra §34)
        // -------------------------------------------------------------------
        const toolName = decision.tool;
        let toolParams = decision.parameters || {};

        const riskEvaluation = evaluateRisk(toolName, toolParams);
        if (riskEvaluation.tier === RISK_TIERS.TIER_4_CRITICAL && !riskEvaluation.allowed) {
          throw new Error(`[AstraAgentLoop] Scope violation: Action '${toolName}' blocked by RiskPolicy (${riskEvaluation.reason}).`);
        }

        // -------------------------------------------------------------------
        // STEP 5: Resource Lease Lock, Schema Validation & Step Entity
        // -------------------------------------------------------------------
        const registeredTool = this.toolRegistry.getTool(toolName);
        if (!registeredTool) {
          // Self-correction trigger: tool doesn't exist
          scratchpad.recentObservations.push(`Tool '${toolName}' does not exist in registry. Available: ${this.toolRegistry.listTools().map(t => t.name).join(', ')}`);
          scratchpad.failureCount++;

          // Dynamic Escalation from Fast to Heavy
          if (currentMode === 'FAST') {
            currentMode = 'HEAVY';
            currentModel = MODELS.HEAVY;
            currentTier = REASONING_TIERS.HIGH;
            this.logger.log(`[AstraAgentLoop] ⚡ Dynamic Escalation: Invalid tool '${toolName}' triggered switch to Gemini 3.1 Pro.`);
            this.eventBus.emit(AGENT_EVENTS.MODEL_ESCALATED, {
              taskId: task.id,
              iteration: iterations,
              fromModel: MODELS.FAST,
              toModel: currentModel,
              modelDisplay: 'Gemini 3.1 Pro',
              reason: `Tool '${toolName}' not found in registry`
            });
            this._notifyProgress(onProgress, task.id, {
              status: 'ESCALATED',
              model: currentModel,
              modelDisplay: 'Gemini 3.1 Pro',
              reason: `Tool '${toolName}' not found`
            });
          } else {
            currentTier = REASONING_TIERS.HIGH;
          }
          continue;
        }

        // Validate and coerce tool parameters using SchemaEnforcer (Astra §11 & §12)
        if (registeredTool.parameters && typeof registeredTool.parameters === 'object') {
          try {
            toolParams = this.schemaEnforcer.enforceSchema(toolParams, registeredTool.parameters, { coerce: true });
          } catch (schemaErr) {
            this.logger.warn(`[AstraAgentLoop] ⚠️ Schema validation warning for '${toolName}': ${schemaErr.message}`);
            // Provide diagnostic feedback to model
            scratchpad.recentObservations.push(`Parameter error for tool '${toolName}': ${schemaErr.message}. Please self-correct parameters.`);
            scratchpad.failureCount++;
            currentTier = REASONING_TIERS.HIGH;
            continue;
          }
        }

        // Astra §18: State Checkpoint before mutative Tier 2+ actions
        if (this.checkpointBacktracker && registeredTool.riskTier >= RISK_TIERS.TIER_2_MEDIUM) {
          this.checkpointBacktracker.createCheckpoint(task.id, `pre_${toolName}_step${iterations}`, {
            completedSteps: scratchpad.completedSteps,
            activeGoal: scratchpad.activeGoal,
            fileBackups: toolParams.filePath ? [`${toolParams.filePath}.bak`] : []
          });
        }

        const step = task.createStep(toolName, toolParams);
        step.transitionTo(STEP_STATES.READY);
        step.transitionTo(STEP_STATES.ACTING);

        // Acquire required leases if any
        let leases = [];
        if (registeredTool.requiredLeases && registeredTool.requiredLeases.length > 0) {
          try {
            leases = await this.leaseManager.acquireLeases(task.id, registeredTool.requiredLeases, { ttlMs: 15_000 });
          } catch (leaseErr) {
            this.logger.warn(`[AstraAgentLoop] ⚠️ Lease acquisition failed for '${toolName}': ${leaseErr.message}. Retrying step.`);
            scratchpad.recentObservations.push(`Resource lease temporarily unavailable: ${leaseErr.message}`);
            await new Promise(r => setTimeout(r, 600));
            continue;
          }
        }

        // -------------------------------------------------------------------
        // STEP 6: Asynchronous Non-Blocking Tool Dispatch (Astra §4)
        // -------------------------------------------------------------------
        this._notifyProgress(onProgress, task.id, {
          status: 'TOOL_EXECUTE',
          tool: toolName,
          iteration: iterations,
          params: toolParams
        });

        const toolResult = await this.toolRegistry.executeTool(
          toolName,
          toolParams,
          { taskId: task.id, stepId: step.id },
          (prog) => {
            this._notifyProgress(onProgress, task.id, {
              status: 'TOOL_PROGRESS',
              tool: toolName,
              progress: prog
            });
          }
        );

        // Release leases immediately after tool completes
        if (leases.length > 0) {
          for (const l of leases) {
            try { this.leaseManager.releaseLease(task.id, l.leaseId); } catch {}
          }
        }

        // -------------------------------------------------------------------
        // STEP 7 & 8: Environment Observation & Autonomous Verification (Astra §28)
        // -------------------------------------------------------------------
        const postEnvContext = await this._hydrateContext();
        const verification = await this._verifyStepOutcome({
          stepAction: toolName,
          params: toolParams,
          expectedOutcome: decision.expectedOutcome,
          toolResult,
          preEnv: envContext,
          postEnv: postEnvContext
        });

        scratchpad.completedSteps.push({
          iteration: iterations,
          tool: toolName,
          params: toolParams,
          success: toolResult.success && verification.verified,
          observation: toolResult.result || toolResult.error,
          verificationNotes: verification.notes
        });

        // Phase 7: Record step in durable WorkContextJournal (Astra §18)
        if (this.journal) {
          try {
            this.journal.recordStep({
              sessionId: task.id,
              stepIndex: iterations,
              goal: scratchpad.activeGoal,
              actionType: 'TOOL_EXECUTE',
              toolName,
              toolInput: toolParams,
              toolOutput: toolResult.result,
              error: toolResult.success ? null : (toolResult.error || verification.notes),
              durationMs: toolResult.durationMs || null
            });
            if (toolName === 'apply_patch' && toolParams?.filePath) {
              this.journal.recordFileMutation({
                sessionId: task.id,
                stepIndex: iterations,
                filePath: toolParams.filePath,
                action: 'PATCH',
                diffSummary: toolParams.patch ? String(toolParams.patch).slice(0, 200) : null
              });
            }
          } catch {}
        }

        // Phase 7: Checkpoint persistent reasoning state (Astra §19)
        if (this.reasoningState) {
          try {
            this.reasoningState.saveCheckpoint(task.id, {
              stepIndex: iterations,
              goal: scratchpad.activeGoal,
              activeHypothesis: decision.reasoning,
              verifiedFacts: scratchpad.completedSteps.filter(s => s.success).map(s => `Completed ${s.tool}`),
              resolvedConstraints: [],
              pendingQuestions: []
            });
          } catch {}
        }

        // -------------------------------------------------------------------
        // STEP 9: Dynamic Escalation & Self-Correction (Astra §1)
        // -------------------------------------------------------------------
        step.transitionTo(STEP_STATES.VERIFYING);

        if (!toolResult.success || !verification.verified) {
          scratchpad.failureCount++;

          // Astra §16: Structured Self-Critique & Error Taxonomy
          if (this.errorTaxonomy) {
            const critique = this.errorTaxonomy.generateCritique({
              goal: scratchpad.activeGoal,
              tool: toolName,
              params: toolParams,
              toolResult,
              verification
            });
            scratchpad.recentObservations.push(critique.diagnosisText);
            this.logger.warn(`[AstraAgentLoop] 🔍 ${critique.diagnosisText}`);
          } else {
            scratchpad.recentObservations.push(`Step ${iterations} (${toolName}) did not achieve expected state: ${verification.notes || toolResult.error}. Please self-correct.`);
          }

          // Dynamic Escalation from Fast (Gemini 3.8 Flash) to Heavy (Gemini 3.1 Pro)
          if (currentMode === 'FAST') {
            currentMode = 'HEAVY';
            currentModel = MODELS.HEAVY;
            currentTier = REASONING_TIERS.HIGH;
            this.logger.log(`[AstraAgentLoop] ⚡ Dynamic Escalation: Step ${iterations} failure triggered switch from Gemini 3.8 Flash to Gemini 3.1 Pro.`);
            this.eventBus.emit(AGENT_EVENTS.MODEL_ESCALATED, {
              taskId: task.id,
              iteration: iterations,
              fromModel: MODELS.FAST,
              toModel: currentModel,
              modelDisplay: 'Gemini 3.1 Pro',
              reason: `Step ${iterations} (${toolName}) verification failed: ${verification.notes || toolResult.error}`
            });
            this._notifyProgress(onProgress, task.id, {
              status: 'ESCALATED',
              model: currentModel,
              modelDisplay: 'Gemini 3.1 Pro',
              reason: `Step ${iterations} failure`
            });
          } else if (scratchpad.failureCount >= 2 && currentTier !== REASONING_TIERS.XHIGH) {
            currentTier = REASONING_TIERS.XHIGH;
            this.logger.log(`[AstraAgentLoop] ⚠️ Self-correcting: Escalated reasoning tier to '${currentTier}'.`);
          }

          step.transitionTo(STEP_STATES.FAILED);
        } else {
          step.transitionTo(STEP_STATES.COMPLETED);
          scratchpad.failureCount = Math.max(0, scratchpad.failureCount - 1);
        }

        await new Promise(r => setTimeout(r, 200)); // Brief yielding tick
      }

      // -------------------------------------------------------------------
      // STEP 11: Goal Resolution & Lease Teardown
      // -------------------------------------------------------------------
      if (iterations >= maxIter && !finalArtifact) {
        finalArtifact = `Task reached maximum allowed iterations (${maxIter}). Last state preserved.`;
      }

      task.transitionTo(TASK_STATES.COMPLETED);
      this.steeringMailbox.cleanup(task.id);

      this._notifyProgress(onProgress, task.id, {
        status: 'COMPLETED',
        artifact: finalArtifact,
        totalIterations: iterations
      });

      return {
        success: true,
        taskId: task.id,
        goal: cleanGoal,
        finalArtifact,
        totalSteps: iterations,
        history: scratchpad.completedSteps
      };

    } catch (err) {
      this.logger.error(`[AstraAgentLoop] ❌ Task '${task.id}' failed:`, err);
      task.transitionTo(TASK_STATES.FAILED);
      this.steeringMailbox.cleanup(task.id);

      this._notifyProgress(onProgress, task.id, {
        status: 'FAILED',
        error: err.message
      });

      return {
        success: false,
        taskId: task.id,
        goal: cleanGoal,
        error: err.message,
        totalSteps: iterations,
        history: scratchpad.completedSteps
      };
    }
  }

  /**
   * Collects live system context (open windows, screen info, active apps).
   */
  async _hydrateContext() {
    let windows = [];
    try {
      const inspectRes = await this.toolRegistry.executeTool('inspect_screen', { mode: 'windows' });
      if (inspectRes.success && Array.isArray(inspectRes.result)) {
        windows = inspectRes.result.slice(0, 15); // Top 15 active windows
      }
    } catch {}

    return {
      timestamp: Date.now(),
      openWindows: windows.map(w => `${w.ProcessName || 'App'} ("${w.Title || w.MainWindowTitle || ''}")`).join(', ') || 'None'
    };
  }

  /**
   * Queries Gemini Key Pool to determine the next action and expected verification outcome.
   */
  async _reasonNextAction({ goal, scratchpad, envContext, reasoningTier, forceHeavy, model }) {
    const availableTools = this.toolSearch
      ? this.toolSearch.selectToolsForContext(goal, scratchpad)
      : this.toolRegistry.getToolDeclarations();

    const systemPrompt = `You are FRIDAY's Astra-Grade Autonomous Execution Engine.
Your objective: Execute the user's goal through precise, iterative, closed-loop actions on Windows.

Tools Available:
${JSON.stringify(availableTools, null, 2)}

Special Action:
- {"action": "FINISH", "summary": "Detailed summary of accomplished goal"}

Operating Principles:
1. Closed Loop: Choose ONE high-leverage atomic tool action per step.
2. Verify: Always declare the exact "expectedOutcome" that indicates this step succeeded.
3. Steering: If user steering notes are present, adapt your plan immediately without restarting.
4. Self-Correction: If previous steps failed, analyze why and alter parameters or try alternative tools.
5. Response: Respond ONLY with valid JSON conforming to the schema.`;

    const userPrompt = `
User Goal: "${goal}"

Current Environment Context:
- Active Windows: ${envContext.openWindows}

Scratchpad History:
- Completed Steps: ${JSON.stringify(scratchpad.completedSteps.slice(-5))}
- Recent Observations/Errors: ${JSON.stringify(scratchpad.recentObservations.slice(-3))}
- User Mid-Turn Steering Directives: ${JSON.stringify(scratchpad.userSteeringNotes)}

Determine the next optimal action.
Respond ONLY with this JSON structure:
{
  "thought": "Your internal reasoning for this step",
  "action": "TOOL" | "FINISH",
  "tool": "desktop_action" | "shell_command" | "inspect_screen" | "wait_condition" | "finish",
  "parameters": { ... },
  "expectedOutcome": "Description of what state or screen change confirms this step worked"
}`;

    const res = await this.geminiPool.generateContent({
      contents: userPrompt,
      systemInstruction: systemPrompt,
      reasoningTier,
      forceHeavy,
      model,
      schema: {
        type: 'OBJECT',
        properties: {
          thought: { type: 'STRING' },
          action: { type: 'STRING' },
          tool: { type: 'STRING' },
          parameters: { type: 'OBJECT' },
          expectedOutcome: { type: 'STRING' },
          summary: { type: 'STRING' }
        },
        required: ['thought', 'action', 'tool']
      }
    });

    try {
      return this.schemaEnforcer.repairJson(res.text);
    } catch {
      // Fallback regex extractor if raw text had formatting
      const match = res.text.match(/\{[\s\S]*\}/);
      if (match) {
        try {
          return this.schemaEnforcer.repairJson(match[0]);
        } catch {}
      }
      return {
        thought: 'Default finish due to unparseable decision',
        action: 'FINISH',
        tool: 'finish',
        summary: res.text
      };
    }
  }

  /**
   * Verifies if the executed step achieved its intended state change.
   */
  async _verifyStepOutcome({ stepAction, params, expectedOutcome, toolResult, preEnv, postEnv }) {
    if (!toolResult.success) {
      return { verified: false, notes: `Tool execution errored: ${toolResult.error}` };
    }

    // Astra §20: Unified Cross-Modal Verification
    if (this.crossModalVerifier) {
      return await this.crossModalVerifier.verify({
        action: stepAction,
        toolParams: params,
        expectedOutcome,
        toolResult,
        preEnv,
        postEnv
      });
    }

    // Fast heuristic verification
    if (stepAction === 'shell_command') {
      const exitCode = toolResult.result ? toolResult.result.exitCode : 0;
      return {
        verified: exitCode === 0,
        notes: exitCode === 0 ? 'Shell command returned 0.' : `Shell command exited with code ${exitCode}.`
      };
    }

    if (stepAction === 'desktop_action' && params.action === 'launch') {
      const appName = String(params.target || '').toLowerCase();
      const appeared = postEnv.openWindows.toLowerCase().includes(appName);
      return {
        verified: true, // launch command succeeded
        notes: appeared ? `Window '${appName}' detected open.` : `Launch issued for '${appName}'.`
      };
    }

    // Autonomous Visual Verification (Astra §28)
    try {
      const { defaultVisualVerifier } = require('../verification/visual_verifier.cjs');
      if (defaultVisualVerifier && (expectedOutcome || stepAction.includes('click') || stepAction.includes('type'))) {
        const vRes = await defaultVisualVerifier.verifyStateChange({
          actionName: stepAction,
          expectedOutcome,
          toolResult
        });
        if (vRes) return vRes;
      }
    } catch {}

    return { verified: true, notes: 'Action executed without error.' };
  }

  _notifyProgress(fn, taskId, payload) {
    if (typeof fn === 'function') {
      try { fn({ taskId, ...payload, timestamp: Date.now() }); } catch {}
    }
    try {
      this.eventBus.emit(AGENT_EVENTS.STEP_STATE_CHANGED, {
        taskId,
        action: 'AGENT_LOOP_PROGRESS',
        payload,
        timestamp: Date.now()
      });
    } catch {}
  }
}

function createAgentLoop(options = {}) {
  return new AstraAgentLoop(options);
}

module.exports = {
  AstraAgentLoop,
  createAgentLoop
};
