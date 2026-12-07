/* ===========================================================================
 * FRIDAY 2.0 — Specialized Agents: Base Agent Class
 * ---------------------------------------------------------------------------
 * Abstract base class providing common capabilities for all specialized workers:
 *   - Private short-term working memory and context pruning
 *   - Scoped tool registry (agents only access their specialized platform tools)
 *   - Deterministic local tool execution (avoiding unnecessary Gemini calls)
 *   - Model requests routed to Gemini 3.8 Flash via the key pool
 *   - Structured JSON action schema parsing
 *   - Lifecycle state machine and synchronization with Global Shared State
 * ========================================================================= */

'use strict';

const { defaultGeminiPool, MODELS, TASK_CLASSES } = require('../runtime/gemini_key_pool.cjs');
const { defaultSharedState, AGENT_LIFECYCLE_STATES } = require('../runtime/shared_state.cjs');
const { TASK_PRIORITIES } = require('../runtime/concurrency_controller.cjs');
const { defaultLeaseManager, RESOURCE_TYPES } = require('../policy/resource_leases.cjs');

class BaseSpecializedAgent {
  constructor(options = {}) {
    if (!options.id || !options.name) {
      throw new TypeError('Specialized agent requires an id and name.');
    }

    this.id = options.id;
    this.name = options.name;
    this.platform = options.platform || 'desktop';
    this.systemInstruction = options.systemInstruction || `You are the specialized ${this.name} for FRIDAY.`;

    this.geminiPool = options.geminiPool || defaultGeminiPool;
    this.sharedState = options.sharedState || defaultSharedState;
    this.leaseManager = options.leaseManager || defaultLeaseManager;
    this.logger = options.logger || console;

    // Private Short-Term Working Memory
    this.history = [];
    this.maxHistory = options.maxHistory || 10;
    this.scratchpad = new Map();

    // Scoped Tools
    this.tools = new Map(); // toolName -> async function(args)

    this.status = AGENT_LIFECYCLE_STATES.IDLE;
    this.currentTask = null;
  }

  /**
   * Registers a deterministic tool handler for this agent.
   */
  registerTool(name, handler, description = '') {
    this.tools.set(name, {
      name,
      handler,
      description
    });
  }

  /**
   * Sets current lifecycle status and notifies global state.
   */
  setStatus(status, details = {}) {
    this.status = status;
    this.sharedState.updateAgentStatus(this.id, status, {
      name: this.name,
      role: this.systemInstruction,
      currentTask: this.currentTask,
      ...details
    });
  }

  /**
   * Executes a specialized subtask goal.
   *
   * @param {string} taskGoal - The subtask description
   * @param {object} [context={}] - Execution context, parent cancellation token, dependencies
   * @returns {Promise<object>} Outcome and generated artifacts/results
   */
  async executeTask(taskGoal, context = {}) {
    const token = context.token || null;
    if (token && token.isCancellationRequested) {
      this.setStatus(AGENT_LIFECYCLE_STATES.CANCELLED);
      throw new Error(`Task '${taskGoal}' was cancelled before start.`);
    }

    this.currentTask = taskGoal;
    this.setStatus(AGENT_LIFECYCLE_STATES.PLANNING, { progress: 0.1 });

    const startTime = Date.now();
    let unregisterCancel = null;

    if (token) {
      unregisterCancel = token.onCancelled((reason) => {
        this.setStatus(AGENT_LIFECYCLE_STATES.CANCELLED);
        this.logger.warn(`[Agent ${this.name}] Cancelled: ${reason}`);
      });
    }

    try {
      // 1. Prepare structured planning prompt with scoped tools
      const toolDescriptions = Array.from(this.tools.values()).map(t => `- ${t.name}: ${t.description}`).join('\n');
      const globalSnapshot = this.sharedState.getSnapshot();

      const planningPrompt = `You are ${this.name}, a specialized hand of FRIDAY.
Current subtask goal: "${taskGoal}"

Available specialized deterministic tools:
${toolDescriptions}

Global System Context:
- Active Apps: ${JSON.stringify(globalSnapshot.apps)}
- Active Windows Count: ${globalSnapshot.windowsCount}
- Recent Actions Count: ${globalSnapshot.recentActionsCount}

Private Working Memory:
${this.history.slice(-3).map(h => `[${h.role}]: ${h.text}`).join('\n') || 'None.'}

Plan and decide the next action. Respond ONLY with a valid JSON object matching this schema:
{
  "intent": "execute" | "finish",
  "reasoning": "Brief explanation of what to do",
  "actions": [
    { "tool": "toolName", "args": { ... } }
  ],
  "final_answer": "Summary if intent is finish"
}`;

      // 2. Request Gemini 3.8 Flash model execution slot
      const planResponse = await this.geminiPool.generateContent({
        contents: planningPrompt,
        systemInstruction: this.systemInstruction,
        model: MODELS.HEAVY, // gemini-3.8-flash
        priority: context.priority !== undefined ? context.priority : TASK_PRIORITIES.P1,
        taskClass: TASK_CLASSES.AGENT_EXECUTION,
        timeoutMs: 15000,
        token,
        schema: {
          type: 'object',
          properties: {
            intent: { type: 'string', enum: ['execute', 'finish'] },
            reasoning: { type: 'string' },
            actions: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  tool: { type: 'string' },
                  args: { type: 'object' }
                },
                required: ['tool']
              }
            },
            final_answer: { type: 'string' }
          },
          required: ['intent', 'reasoning']
        }
      });

      if (token && token.isCancellationRequested) {
        throw new Error('Task cancelled during planning.');
      }

      // 3. Parse plan
      let plan;
      try {
        plan = JSON.parse(planResponse.text);
      } catch {
        plan = { intent: 'finish', final_answer: planResponse.text || 'Completed.' };
      }

      this.setStatus(AGENT_LIFECYCLE_STATES.EXECUTING, { progress: 0.5 });

      // 4. Execute deterministic actions locally without holding Gemini model slots
      const actionResults = [];
      if (Array.isArray(plan.actions)) {
        for (const action of plan.actions) {
          if (token && token.isCancellationRequested) break;

          const toolRecord = this.tools.get(action.tool);
          if (!toolRecord) {
            actionResults.push({ tool: action.tool, success: false, error: `Tool '${action.tool}' not found in ${this.name}` });
            continue;
          }

          const actStart = Date.now();
          try {
            const out = await toolRecord.handler(action.args || {});
            const latencyMs = Date.now() - actStart;
            actionResults.push({ tool: action.tool, success: true, result: out, latencyMs });
            this.sharedState.recordAction({
              agent: this.id,
              action: action.tool,
              target: action.args ? JSON.stringify(action.args).slice(0, 100) : '',
              success: true,
              latencyMs
            });
          } catch (err) {
            const latencyMs = Date.now() - actStart;
            actionResults.push({ tool: action.tool, success: false, error: err.message, latencyMs });
            this.sharedState.recordError(this.id, err, true);
          }
        }
      }

      // 5. Update working memory
      const summaryText = plan.final_answer || plan.reasoning || `Executed ${actionResults.length} actions for ${taskGoal}`;
      this._appendHistory('assistant', summaryText);

      this.setStatus(AGENT_LIFECYCLE_STATES.COMPLETED, {
        progress: 1.0,
        memorySummary: summaryText
      });

      return {
        success: true,
        agent: this.id,
        goal: taskGoal,
        plan,
        actionResults,
        summary: summaryText,
        durationMs: Date.now() - startTime
      };

    } catch (err) {
      this.setStatus(AGENT_LIFECYCLE_STATES.FAILED, {
        memorySummary: `Error: ${err.message}`
      });
      this.sharedState.recordError(this.id, err, false);
      throw err;
    } finally {
      if (unregisterCancel) unregisterCancel();
    }
  }

  _appendHistory(role, text) {
    this.history.push({ role, text, timestamp: Date.now() });
    if (this.history.length > this.maxHistory) {
      this.history.shift();
    }
  }
}

module.exports = {
  BaseSpecializedAgent
};
