/* ===========================================================================
 * FRIDAY 2.0 — Executive Orchestrator (FRIDAY CORE)
 * ---------------------------------------------------------------------------
 * The central executive intelligence of FRIDAY:
 *   - Fires immediate low-latency conversational acknowledgements via LiveReplyRouter
 *   - Decomposes complex user requests into a prioritized TaskGraph DAG
 *   - Assigns subtasks to specialized agents (Browser, Coding, Discord, Windows, Media, Vision)
 *   - Runs independent tasks concurrently through the ConcurrencyController
 *   - Enforces fault isolation and resource locking
 *   - Merges results and synthesizes natural final responses
 *
 * Invariants:
 *   - One FRIDAY Intelligence: All agents coordinate through SharedState.
 *   - Decoupled Live Reply: User gets instant (<800ms) confirmation while
 *     workers execute in the background.
 *   - Universal Fallback: If any model fails, routes to Gemini 3.8 Flash.
 * ========================================================================= */

'use strict';

const { TaskGraph, TASK_NODE_STATES } = require('./task_graph.cjs');
const { defaultSharedState, AGENT_LIFECYCLE_STATES } = require('../runtime/shared_state.cjs');
const { defaultGeminiPool, MODELS, TASK_CLASSES } = require('../runtime/gemini_key_pool.cjs');
const { LiveReplyRouter, defaultLiveReplyRouter } = require('../runtime/live_reply_router.cjs');
const { defaultLeaseManager, RESOURCE_TYPES } = require('../policy/resource_leases.cjs');
const { TASK_PRIORITIES } = require('../runtime/concurrency_controller.cjs');
const { randomUUID } = require('crypto');

// Specialized Agent Suite
const { BrowserAgent } = require('../agents/browser_agent.cjs');
const { CodingAgent } = require('../agents/coding_agent.cjs');
const { DiscordAgent } = require('../agents/discord_agent.cjs');
const { WindowsAgent } = require('../agents/windows_agent.cjs');
const { MediaAgent } = require('../agents/media_agent.cjs');
const { VisionAgent } = require('../agents/vision_agent.cjs');

class ExecutiveOrchestrator {
  constructor(options = {}) {
    this.geminiPool = options.geminiPool || defaultGeminiPool;
    this.sharedState = options.sharedState || defaultSharedState;
    this.liveReplyRouter = options.liveReplyRouter || (options.geminiPool ? new LiveReplyRouter({ geminiPool: this.geminiPool }) : defaultLiveReplyRouter);
    this.leaseManager = options.leaseManager || defaultLeaseManager;
    this.logger = options.logger || console;

    this.activeTasks = new Map();

    // Registry of Specialized Agents
    this.agents = new Map();
    this._registerAgent(new BrowserAgent({ geminiPool: this.geminiPool, sharedState: this.sharedState, leaseManager: this.leaseManager }));
    this._registerAgent(new CodingAgent({ geminiPool: this.geminiPool, sharedState: this.sharedState, leaseManager: this.leaseManager }));
    this._registerAgent(new DiscordAgent({ geminiPool: this.geminiPool, sharedState: this.sharedState, leaseManager: this.leaseManager }));
    this._registerAgent(new WindowsAgent({ geminiPool: this.geminiPool, sharedState: this.sharedState, leaseManager: this.leaseManager }));
    this._registerAgent(new MediaAgent({ geminiPool: this.geminiPool, sharedState: this.sharedState, leaseManager: this.leaseManager }));
    this._registerAgent(new VisionAgent({ geminiPool: this.geminiPool, sharedState: this.sharedState, leaseManager: this.leaseManager }));
  }

  _registerAgent(agent) {
    this.agents.set(agent.id, agent);
  }

  getAgent(agentId) {
    return this.agents.get(agentId.toLowerCase()) || null;
  }

  getTaskStatus(taskId) {
    return this.activeTasks.get(taskId) || null;
  }

  listRunningTasks() {
    return Array.from(this.activeTasks.values());
  }

  /**
   * Primary entry point to execute an end-to-end multi-agent workflow.
   *
   * @param {string} userGoal - User's command or request
   * @param {object} [options={}] - Options, parent cancellation token
   * @returns {Promise<{ success: boolean, goal: string, liveAcknowledgement: string, finalResponse: string, taskResults: object }>}
   */
  async executeGoal(userGoal, options = {}) {
    if (!userGoal || typeof userGoal !== 'string') {
      throw new TypeError('userGoal must be a non-empty string.');
    }

    const cleanGoal = userGoal.trim();
    const taskId = randomUUID();
    
    // Register the task in the Task Manager
    const taskRecord = {
      id: taskId,
      goal: cleanGoal,
      status: 'starting',
      startTime: Date.now(),
      taskGraph: null,
      results: null,
      error: null
    };
    this.activeTasks.set(taskId, taskRecord);
    this.sharedState.setRootTask(cleanGoal);

    // 1. FAST PATH: Immediately trigger low-latency conversational acknowledgement
    // Decoupled from background decomposition and agent execution!
    const liveAcknowledgement = await this.liveReplyRouter.generateAcknowledgement(cleanGoal, {
      activeApp: 'Desktop'
    }).catch(err => {
      this.logger.warn(`[ExecutiveOrchestrator] Live ack failed: ${err.message}`);
      return "On it, working on that now! Feel free to talk to me while it runs.";
    });

    taskRecord.status = 'running';

    // 2. WORKER PATH: Run decomposition and execution in the background asynchronously! (Fire and forget)
    (async () => {
      try {
        const taskGraph = await this._decomposeGoal(cleanGoal, options);
        taskRecord.taskGraph = taskGraph;
        this.sharedState.activeTaskGraph = taskGraph;

        const executionResults = await this._executeTaskGraph(taskGraph, options);
        taskRecord.results = executionResults;
        
        const finalResponse = await this.liveReplyRouter.generateFinalResponse(cleanGoal, executionResults);
        
        taskRecord.status = 'completed';
        
        // 3. Proactively push the final result to Discord
        this.logger.info(`[ExecutiveOrchestrator] Task ${taskId} completed. Pushing response.`);
        
        // Push notification back via Discord bot gateway 
        try {
          const secretsPath = require('path').join(__dirname, '..', '..', 'secrets.json');
          const sec = require('fs').existsSync(secretsPath) ? JSON.parse(require('fs').readFileSync(secretsPath, 'utf8')) : {};
          const dashboardPassword = process.env.DASHBOARD_PASSWORD || sec.dashboardPassword || '';

          await fetch('http://localhost:3002/send', {
            method: 'POST',
            headers: { 
              'Content-Type': 'application/json',
              'x-friday-secret': dashboardPassword
            },
            body: JSON.stringify({ channelId: 'friday-chat', message: finalResponse })
          });
        } catch (e) {
          this.logger.warn(`[ExecutiveOrchestrator] Failed to push completion notification: ${e.message}`);
        }

      } catch (err) {
        taskRecord.status = 'failed';
        taskRecord.error = err.message;
        this.logger.error(`[ExecutiveOrchestrator] Background task ${taskId} failed: ${err.message}`);
        
        try {
          const secretsPath = require('path').join(__dirname, '..', '..', 'secrets.json');
          const sec = require('fs').existsSync(secretsPath) ? JSON.parse(require('fs').readFileSync(secretsPath, 'utf8')) : {};
          const dashboardPassword = process.env.DASHBOARD_PASSWORD || sec.dashboardPassword || '';

          await fetch('http://localhost:3002/send', {
            method: 'POST',
            headers: { 
              'Content-Type': 'application/json',
              'x-friday-secret': dashboardPassword
            },
            body: JSON.stringify({ channelId: 'friday-chat', message: `⚠️ I ran into an error while working on that task: ${err.message}` })
          });
        } catch (e) {}
      }
    })(); // Execute immediately but do not await!

    // Return the acknowledgement immediately to the chat lane
    return {
      success: true,
      taskId: taskId,
      goal: cleanGoal,
      liveAcknowledgement,
      status: 'queued'
    };
  }

  /**
   * Decomposes user goal into a prioritized TaskGraph DAG.
   */
  async _decomposeGoal(goal, options = {}) {
    const taskGraph = new TaskGraph({ rootGoal: goal });

    const availableAgents = Array.from(this.agents.keys()).join(', ');
    const decompositionPrompt = `You are FRIDAY CORE, the executive orchestrator.
User request: "${goal}"

Available specialized agents:
- browser: Chrome/Edge navigation, web search, forms, web media
- coding: VS Code, file editing, script execution, repository inspection
- discord: Discord channels, messages, alerts, status
- windows: Windows OS UI, File Explorer, launch/close applications, system settings
- media: Spotify and desktop media playback controls (silent background control)
- vision: FastOCR, screen inspection, target coordinate localization

Decompose the user request into specialized subtasks.
If the goal is simple and only needs one agent, create 1 task.
If multiple platforms are involved (e.g. Chrome + VS Code + Spotify), decompose into concurrent subtasks with dependencies where appropriate.

Respond ONLY with a JSON object matching this schema:
{
  "tasks": [
    {
      "id": "t1",
      "agent": "browser" | "coding" | "discord" | "windows" | "media" | "vision",
      "goal": "Detailed instruction for this agent",
      "priority": "P0" | "P1" | "P2" | "P3",
      "dependencies": []
    }
  ]
}`;

    try {
      const response = await this.geminiPool.generateContent({
        contents: decompositionPrompt,
        model: MODELS.HEAVY, // gemini-3.8-flash
        priority: TASK_PRIORITIES.P1,
        taskClass: TASK_CLASSES.PLANNING,
        timeoutMs: 15000,
        token: options.token || null,
        schema: {
          type: 'object',
          properties: {
            tasks: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  agent: { type: 'string' },
                  goal: { type: 'string' },
                  priority: { type: 'string', enum: ['P0', 'P1', 'P2', 'P3'] },
                  dependencies: { type: 'array', items: { type: 'string' } }
                },
                required: ['id', 'agent', 'goal']
              }
            }
          },
          required: ['tasks']
        }
      });

      const parsed = JSON.parse(response.text || '{}');
      if (Array.isArray(parsed.tasks) && parsed.tasks.length > 0) {
        for (const t of parsed.tasks) {
          const agentId = (t.agent || 'windows').toLowerCase();
          taskGraph.addTask({
            id: t.id,
            agentType: this.agents.has(agentId) ? agentId : 'windows',
            goal: t.goal,
            priority: this._parsePriority(t.priority),
            dependencies: t.dependencies || []
          });
        }
        return taskGraph;
      }
    } catch (err) {
      this.logger.warn(`[ExecutiveOrchestrator] Decomposition model call failed (${err.message}). Using single-agent fallback.`);
    }

    // Heuristic single-agent fallback
    const fallbackAgent = this._heuristicAssignAgent(goal);
    taskGraph.addTask({
      id: 'task_root',
      agentType: fallbackAgent,
      goal,
      priority: TASK_PRIORITIES.P1,
      dependencies: []
    });

    return taskGraph;
  }

  /**
   * Executes the TaskGraph concurrently until completion or cancellation.
   */
  async _executeTaskGraph(taskGraph, options = {}) {
    const inFlightPromises = new Map(); // taskId -> Promise

    while (!taskGraph.isComplete()) {
      if (options.token && options.token.isCancellationRequested) {
        taskGraph.cancelAll(options.token.reason || 'Orchestrator cancelled');
        break;
      }

      const readyTasks = taskGraph.getReadyTasks();

      // Launch newly ready tasks concurrently
      for (const node of readyTasks) {
        if (inFlightPromises.has(node.id)) continue;

        taskGraph.markStarted(node.id);
        const agent = this.getAgent(node.agentType);

        if (!agent) {
          taskGraph.markFailed(node.id, `Agent type '${node.agentType}' not registered.`);
          continue;
        }

        const taskPromise = (async () => {
          try {
            const result = await agent.executeTask(node.goal, {
              token: taskGraph.token,
              priority: node.priority
            });
            taskGraph.markCompleted(node.id, result);
          } catch (err) {
            this.logger.warn(`[ExecutiveOrchestrator] Task '${node.id}' failed on ${node.agentType}: ${err.message}`);
            taskGraph.markFailed(node.id, err);
          } finally {
            inFlightPromises.delete(node.id);
          }
        })();

        inFlightPromises.set(node.id, taskPromise);
      }

      if (inFlightPromises.size === 0) {
        // No tasks in flight and no tasks ready -> all done or deadlock
        break;
      }

      // Wait for the fastest in-flight task to settle, then loop to dispatch newly unblocked tasks
      await Promise.race(Array.from(inFlightPromises.values()));
    }

    // Wait for any remaining tasks
    if (inFlightPromises.size > 0) {
      await Promise.all(Array.from(inFlightPromises.values()));
    }

    return taskGraph.getAllResults();
  }

  _heuristicAssignAgent(prompt) {
    const lower = prompt.toLowerCase();
    if (/\b(chrome|edge|web|search|browse|website|url|google|youtube|tab)\b/.test(lower)) return 'browser';
    if (/\b(code|coding|file|script|python|repo|git|vscode|directory)\b/.test(lower)) return 'coding';
    if (/\b(discord|channel|server|message|chat)\b/.test(lower)) return 'discord';
    if (/\b(spotify|music|song|play|pause|volume|audio)\b/.test(lower)) return 'media';
    if (/\b(screen|ocr|look|visual|screenshot|see)\b/.test(lower)) return 'vision';
    return 'windows';
  }

  _parsePriority(p) {
    if (p === 'P0') return TASK_PRIORITIES.P0;
    if (p === 'P1') return TASK_PRIORITIES.P1;
    if (p === 'P2') return TASK_PRIORITIES.P2;
    if (p === 'P3') return TASK_PRIORITIES.P3;
    return TASK_PRIORITIES.P1;
  }
}

const defaultExecutiveOrchestrator = new ExecutiveOrchestrator();

module.exports = {
  ExecutiveOrchestrator,
  defaultExecutiveOrchestrator
};
