/* ===========================================================================
 * FRIDAY 2.0 — Agent Runtime: Astra Asynchronous Non-Blocking Tool Registry
 * ---------------------------------------------------------------------------
 * Coordinates tool definitions, input validation, non-blocking execution,
 * risk tier binding, and streaming progress lifecycle events (Astra §4).
 *
 * Invariants:
 *   - Non-blocking: Tool execution never freezes the main JavaScript event loop.
 *   - Observability: Emits detailed lifecycle events (START, PROGRESS, SUCCESS, FAIL).
 *   - Risk & Leases: Every tool explicitly declares its Risk Tier and required Leases.
 * ========================================================================= */

'use strict';

const path = require('path');
const { defaultEventBus, AGENT_EVENTS } = require('./agent_events.cjs');
const { RISK_TIERS } = require('../policy/risk_policy.cjs');
const { RESOURCE_TYPES } = require('../policy/resource_leases.cjs');
const perceptionCap = require('./capabilities/perception.cjs');
const shellCap = require('./capabilities/shell.cjs');
const desktopCap = require('./capabilities/desktop.cjs');

class AsyncToolRegistry {
  constructor(options = {}) {
    this.eventBus = options.eventBus || defaultEventBus;
    this.logger = options.logger || console;
    /** @type {Map<string, object>} */
    this._tools = new Map();

    this._registerBuiltins();
  }

  /**
   * Registers a new tool into the registry.
   */
  registerTool(toolDef) {
    if (!toolDef || typeof toolDef.name !== 'string') {
      throw new TypeError('Tool definition must have a string name.');
    }
    if (typeof toolDef.execute !== 'function') {
      throw new TypeError(`Tool '${toolDef.name}' must provide an execute function.`);
    }

    const normalized = {
      name: toolDef.name,
      description: toolDef.description || '',
      parameters: toolDef.parameters || {},
      riskTier: toolDef.riskTier || RISK_TIERS.TIER_2_MEDIUM,
      requiredLeases: Array.isArray(toolDef.requiredLeases) ? toolDef.requiredLeases : [],
      timeoutMs: toolDef.timeoutMs || 15_000,
      execute: toolDef.execute
    };

    this._tools.set(normalized.name, normalized);
    return normalized;
  }

  getTool(name) {
    return this._tools.get(name) || null;
  }

  hasTool(name) {
    return this._tools.has(name);
  }

  listTools() {
    return Array.from(this._tools.values());
  }

  /**
   * Formats tool definitions for LLM prompt context or structured tool use.
   */
  getToolDeclarations() {
    return Array.from(this._tools.values()).map(t => ({
      name: t.name,
      description: t.description,
      parameters: t.parameters,
      riskTier: t.riskTier
    }));
  }

  /**
   * Executes a registered tool asynchronously with progress reporting and timeout.
   */
  async executeTool(name, params = {}, context = {}, onProgress = null) {
    const tool = this.getTool(name);
    if (!tool) {
      throw new Error(`Tool '${name}' not found in tool registry.`);
    }

    const taskId = context.taskId || 'system';
    const stepId = context.stepId || 'step_0';
    const startTime = Date.now();

    const progressEmitter = (progressData) => {
      try {
        if (typeof onProgress === 'function') {
          onProgress(progressData);
        }
        this.eventBus.emit(AGENT_EVENTS.STEP_STATE_CHANGED, {
          taskId,
          stepId,
          action: 'TOOL_PROGRESS',
          tool: name,
          progress: progressData,
          elapsedMs: Date.now() - startTime
        });
      } catch {}
    };

    try {
      this.eventBus.emit(AGENT_EVENTS.STEP_STATE_CHANGED, {
        taskId,
        stepId,
        action: 'TOOL_START',
        tool: name,
        params,
        timestamp: startTime
      });
    } catch {}

    // Enforce timeout
    let timer = null;
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`Tool '${name}' timed out after ${tool.timeoutMs}ms.`));
      }, tool.timeoutMs);
    });

    try {
      const executionPromise = tool.execute(params, context, progressEmitter);
      const result = await Promise.race([executionPromise, timeoutPromise]);
      clearTimeout(timer);

      const durationMs = Date.now() - startTime;

      try {
        this.eventBus.emit(AGENT_EVENTS.STEP_STATE_CHANGED, {
          taskId,
          stepId,
          action: 'TOOL_SUCCESS',
          tool: name,
          durationMs,
          timestamp: Date.now()
        });
      } catch {}

      return {
        success: true,
        tool: name,
        durationMs,
        result
      };

    } catch (err) {
      clearTimeout(timer);
      const durationMs = Date.now() - startTime;

      try {
        this.eventBus.emit(AGENT_EVENTS.STEP_STATE_CHANGED, {
          taskId,
          stepId,
          action: 'TOOL_FAIL',
          tool: name,
          error: err.message,
          durationMs,
          timestamp: Date.now()
        });
      } catch {}

      return {
        success: false,
        tool: name,
        durationMs,
        error: err.message
      };
    }
  }

  /**
   * Registers foundational Phase 1 built-in tools.
   */
  _registerBuiltins() {
    // 1. inspect_screen: Inspect windows, OCR, UIA, or screen
    this.registerTool({
      name: 'inspect_screen',
      description: 'Captures screen information, window hierarchy, optical text, or UIA element bounds.',
      parameters: {
        type: 'object',
        properties: {
          mode: { type: 'string', enum: ['windows', 'ocr', 'screen', 'uia'], description: 'Perception mode to invoke' },
          target: { type: 'string', description: 'Window title or OCR text token to find' }
        },
        required: ['mode']
      },
      riskTier: RISK_TIERS.TIER_0_SAFE,
      requiredLeases: [],
      timeoutMs: 8_000,
      execute: async (params) => {
        switch (params.mode) {
          case 'windows':
            return await perceptionCap.queryWindows('list');
          case 'ocr':
            return await perceptionCap.queryOcr(params.target ? 'find' : 'all', params.target || null);
          case 'uia':
            return await perceptionCap.queryUia(params.target || '');
          case 'screen':
            return await perceptionCap.captureScreen();
          default:
            throw new Error(`Unknown perception mode '${params.mode}'.`);
        }
      }
    });

    // 2. desktop_action: Win32 native mouse and keyboard controls
    this.registerTool({
      name: 'desktop_action',
      description: 'Performs physical Win32 mouse clicks, typing, hotkeys, scrolling, or window focus.',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['click', 'type', 'hotkey', 'scroll', 'focus', 'launch'] },
          target: { type: 'string', description: 'Target window title, executable name, or text to type/keys to press' },
          x: { type: 'number', description: 'X pixel coordinate for click' },
          y: { type: 'number', description: 'Y pixel coordinate for click' },
          double: { type: 'boolean', description: 'Double click flag' },
          button: { type: 'string', enum: ['left', 'right', 'middle'] }
        },
        required: ['action']
      },
      riskTier: RISK_TIERS.TIER_2_MEDIUM,
      requiredLeases: [RESOURCE_TYPES.DESKTOP_FOCUS, RESOURCE_TYPES.DESKTOP_MOUSE, RESOURCE_TYPES.DESKTOP_KEYBOARD],
      timeoutMs: 12_000,
      execute: async (params, context, onProgress) => {
        const action = params.action;
        if (action === 'click') {
          const x = parseInt(params.x, 10);
          const y = parseInt(params.y, 10);
          if (isNaN(x) || isNaN(y)) throw new Error('Click requires valid x and y coordinates.');
          const args = [String(x), String(y)];
          if (params.button === 'right') args.push('right');
          if (params.double) args.push('double');
          return await desktopCap.invokeDesktopBinary('FastClick', args);
        }

        if (action === 'type') {
          const text = String(params.target || '');
          return await desktopCap.invokeDesktopBinary('FastType', [text]);
        }

        if (action === 'hotkey') {
          const keys = String(params.target || '');
          return await desktopCap.invokeDesktopBinary('FastKeys', [keys]);
        }

        if (action === 'scroll') {
          const dir = params.target === 'up' ? 'up' : 'down';
          const amount = params.amount || 2;
          return await desktopCap.invokeDesktopBinary('FastScroll', [dir, String(amount)]);
        }

        if (action === 'focus') {
          const title = String(params.target || '');
          return await desktopCap.invokeDesktopBinary('FastWindow', ['focus', title]);
        }

        if (action === 'launch') {
          const cmd = String(params.target || '');
          await shellCap.executeShell(`start "" "${cmd}"`);
          return { launched: true, target: cmd };
        }

        throw new Error(`Unsupported desktop action '${action}'.`);
      }
    });

    // 3. shell_command: Sandboxed command-line execution
    this.registerTool({
      name: 'shell_command',
      description: 'Executes a command-line script in PowerShell or cmd, returning stdout and stderr.',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'Shell command string to execute' },
          timeoutMs: { type: 'number', description: 'Execution timeout in milliseconds' }
        },
        required: ['command']
      },
      riskTier: RISK_TIERS.TIER_3_HIGH,
      requiredLeases: [],
      timeoutMs: 30_000,
      execute: async (params, context, onProgress) => {
        const timeoutMs = params.timeoutMs || 25_000;
        return await shellCap.executeShell(params.command, { timeoutMs });
      }
    });

    // 4. wait_condition: Non-blocking delay or condition wait
    this.registerTool({
      name: 'wait_condition',
      description: 'Pauses execution non-blockingly or polls until a specific window/process condition is met.',
      parameters: {
        type: 'object',
        properties: {
          ms: { type: 'number', description: 'Duration in milliseconds to wait' },
          targetWindow: { type: 'string', description: 'Optional window title to wait for' },
          timeoutMs: { type: 'number', description: 'Maximum time to poll' }
        }
      },
      riskTier: RISK_TIERS.TIER_0_SAFE,
      requiredLeases: [],
      timeoutMs: 30_000,
      execute: async (params, context, onProgress) => {
        const ms = params.ms || 500;
        const targetWindow = params.targetWindow;
        if (!targetWindow) {
          await new Promise(r => setTimeout(r, Math.min(ms, 10_000)));
          return { waitedMs: ms };
        }

        const maxWait = params.timeoutMs || 10_000;
        const start = Date.now();
        while (Date.now() - start < maxWait) {
          const windows = await perceptionCap.queryWindows('list');
          const clean = targetWindow.toLowerCase();
          const match = windows.find(w =>
            (w.Title && w.Title.toLowerCase().includes(clean)) ||
            (w.ProcessName && w.ProcessName.toLowerCase().includes(clean))
          );
          if (match) {
            return { found: true, window: match, elapsedMs: Date.now() - start };
          }
          await new Promise(r => setTimeout(r, 400));
        }

        return { found: false, timeout: true, targetWindow };
      }
    });

    // Lazy accessors for Phase 2 suites
    const getSuite = () => {
      const { defaultComputerUseSuite } = require('../../services/computer_use_suite.cjs');
      return defaultComputerUseSuite;
    };
    const getVisual = () => {
      const { defaultVisualGrounder } = require('../world/visual_grounder.cjs');
      return defaultVisualGrounder;
    };

    // 5. smart_click: 4-tier grounded click (UIA, Window, OCR, Vision)
    this.registerTool({
      name: 'smart_click',
      description: 'Grounded physical click on any UI element, button, or icon via 4-tier perception (UIA, Window, OCR, Gemini Vision).',
      parameters: {
        type: 'object',
        properties: {
          target: { type: 'string', description: 'Semantic name, text, or icon description of the target' },
          button: { type: 'string', enum: ['left', 'right', 'middle'] },
          double: { type: 'boolean' }
        },
        required: ['target']
      },
      riskTier: RISK_TIERS.TIER_2_MEDIUM,
      requiredLeases: [RESOURCE_TYPES.DESKTOP_FOCUS, RESOURCE_TYPES.DESKTOP_MOUSE],
      timeoutMs: 15_000,
      execute: async (params, context, onProgress) => {
        return await getSuite().smartClick(params.target, params);
      }
    });

    // 6. smart_type: Grounded input focus and native typing
    this.registerTool({
      name: 'smart_type',
      description: 'Focuses an input element via 4-tier grounding, optionally clears it, and types text.',
      parameters: {
        type: 'object',
        properties: {
          target: { type: 'string', description: 'Input field target or window to focus before typing' },
          text: { type: 'string', description: 'Keystrokes/text to send' },
          clearFirst: { type: 'boolean', description: 'Select all and backspace before typing' },
          pressEnter: { type: 'boolean', description: 'Press Enter after typing' }
        },
        required: ['text']
      },
      riskTier: RISK_TIERS.TIER_2_MEDIUM,
      requiredLeases: [RESOURCE_TYPES.DESKTOP_FOCUS, RESOURCE_TYPES.DESKTOP_KEYBOARD],
      timeoutMs: 15_000,
      execute: async (params, context, onProgress) => {
        return await getSuite().smartType(params.target, params.text, params);
      }
    });

    // 7. window_manager: Win32 window layout & focus control
    this.registerTool({
      name: 'window_manager',
      description: 'Controls application window state (focus, maximize, minimize, restore, snap_left, snap_right, close).',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['focus', 'maximize', 'minimize', 'restore', 'snap_left', 'snap_right', 'close'] },
          target: { type: 'string', description: 'Window title or process name' }
        },
        required: ['action', 'target']
      },
      riskTier: RISK_TIERS.TIER_1_LOW,
      requiredLeases: [RESOURCE_TYPES.DESKTOP_FOCUS],
      timeoutMs: 8_000,
      execute: async (params) => {
        return await getSuite().manageWindow(params.action, params.target, params);
      }
    });

    // 8. visual_ground: Direct Gemini Vision coordinate lookup
    this.registerTool({
      name: 'visual_ground',
      description: 'Locates any UI icon or visual element on screen using Gemini Vision, returning exact physical coordinates.',
      parameters: {
        type: 'object',
        properties: {
          target: { type: 'string', description: 'Visual element description (e.g. "search bar", "play icon")' },
          contextHint: { type: 'string', description: 'Optional context hint' }
        },
        required: ['target']
      },
      riskTier: RISK_TIERS.TIER_0_SAFE,
      requiredLeases: [],
      timeoutMs: 12_000,
      execute: async (params) => {
        return await getVisual().groundVisual(params.target, params);
      }
    });

    // 9. troubleshoot_screen: Modal and error popup inspection
    this.registerTool({
      name: 'troubleshoot_screen',
      description: 'Analyzes desktop screenshot for blocking modals, error dialogs, or warning banners and can auto-dismiss them.',
      parameters: {
        type: 'object',
        properties: {
          autoDismiss: { type: 'boolean', description: 'If true, automatically clicks the dismiss/OK/Close button' }
        }
      },
      riskTier: RISK_TIERS.TIER_2_MEDIUM,
      requiredLeases: [RESOURCE_TYPES.DESKTOP_MOUSE],
      timeoutMs: 12_000,
      execute: async (params) => {
        return await getSuite().troubleshootVisualErrors(params);
      }
    });

    // Phase 3 Lazy Accessors
    const getWeb = () => {
      const { defaultWebResearcher } = require('../../services/web_researcher.cjs');
      return defaultWebResearcher;
    };
    const getFiles = () => {
      const { defaultFileIntelligence } = require('../../services/file_intelligence.cjs');
      return defaultFileIntelligence;
    };
    const getInterpreter = () => {
      const { defaultCodeInterpreter } = require('../../services/code_interpreter.cjs');
      return defaultCodeInterpreter;
    };
    const getShell = () => {
      const { defaultHostedShell } = require('../../services/hosted_shell.cjs');
      return defaultHostedShell;
    };
    const getPatch = () => {
      const { defaultApplyPatch } = require('../../services/apply_patch.cjs');
      return defaultApplyPatch;
    };

    // 10. web_search
    this.registerTool({
      name: 'web_search',
      description: 'Performs web search queries returning top source URLs, titles, and snippets.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search query string' },
          maxResults: { type: 'number', description: 'Max results to return (1-10)' }
        },
        required: ['query']
      },
      riskTier: RISK_TIERS.TIER_0_SAFE,
      requiredLeases: [],
      timeoutMs: 10_000,
      execute: async (params) => {
        return await getWeb().searchWeb(params.query, params.maxResults || 5);
      }
    });

    // 11. read_web_page
    this.registerTool({
      name: 'read_web_page',
      description: 'Fetches URL content and extracts clean readable markdown text.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'Web URL to fetch' }
        },
        required: ['url']
      },
      riskTier: RISK_TIERS.TIER_0_SAFE,
      requiredLeases: [],
      timeoutMs: 12_000,
      execute: async (params) => {
        return await getWeb().readWebPage(params.url);
      }
    });

    // 12. research_topic
    this.registerTool({
      name: 'research_topic',
      description: 'Autonomous research loop: searches web, reads multiple sources, compares evidence, and writes report with citations.',
      parameters: {
        type: 'object',
        properties: {
          topic: { type: 'string', description: 'Subject or research question' }
        },
        required: ['topic']
      },
      riskTier: RISK_TIERS.TIER_0_SAFE,
      requiredLeases: [],
      timeoutMs: 30_000,
      execute: async (params) => {
        return await getWeb().conductResearch(params.topic);
      }
    });

    // 13. search_files
    this.registerTool({
      name: 'search_files',
      description: 'Searches local directory files recursively for exact text or regex patterns with line numbers.',
      parameters: {
        type: 'object',
        properties: {
          searchPath: { type: 'string', description: 'Directory or file to search' },
          query: { type: 'string', description: 'Text or regex search pattern' },
          isRegex: { type: 'boolean' }
        },
        required: ['searchPath', 'query']
      },
      riskTier: RISK_TIERS.TIER_0_SAFE,
      requiredLeases: [],
      timeoutMs: 15_000,
      execute: async (params) => {
        return await getFiles().searchFiles(params.searchPath, params.query, params);
      }
    });

    // 14. read_document
    this.registerTool({
      name: 'read_document',
      description: 'Reads line-numbered slices of a file or summarizes directory structure.',
      parameters: {
        type: 'object',
        properties: {
          filePath: { type: 'string', description: 'Target file or directory path' },
          startLine: { type: 'number' },
          endLine: { type: 'number' }
        },
        required: ['filePath']
      },
      riskTier: RISK_TIERS.TIER_0_SAFE,
      requiredLeases: [],
      timeoutMs: 10_000,
      execute: async (params) => {
        return await getFiles().readDocument(params.filePath, params);
      }
    });

    // 15. execute_code
    this.registerTool({
      name: 'execute_code',
      description: 'Executes Python or Node.js code inside a sandbox for calculations, data analysis, and chart generation.',
      parameters: {
        type: 'object',
        properties: {
          language: { type: 'string', enum: ['python', 'javascript'] },
          code: { type: 'string', description: 'Executable script' }
        },
        required: ['language', 'code']
      },
      riskTier: RISK_TIERS.TIER_2_MEDIUM,
      requiredLeases: [],
      timeoutMs: 35_000,
      execute: async (params) => {
        return await getInterpreter().executeCode(params.language, params.code, params);
      }
    });

    // 16. hosted_shell
    this.registerTool({
      name: 'hosted_shell',
      description: 'Executes command in a managed shell session with working directory persistence and risk governance.',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'Command to execute' }
        },
        required: ['command']
      },
      riskTier: RISK_TIERS.TIER_3_HIGH,
      requiredLeases: [],
      timeoutMs: 35_000,
      execute: async (params) => {
        return await getShell().executeCommand(params.command, params);
      }
    });

    // 17. apply_patch
    this.registerTool({
      name: 'apply_patch',
      description: 'Programmatically modifies code files using targeted block replacement or unified diff with automatic rollback.',
      parameters: {
        type: 'object',
        properties: {
          filePath: { type: 'string', description: 'File to modify' },
          targetContent: { type: 'string', description: 'Exact string to be replaced' },
          replacementContent: { type: 'string', description: 'New string replacement' },
          diffText: { type: 'string', description: 'Unified diff text' }
        },
        required: ['filePath']
      },
      riskTier: RISK_TIERS.TIER_2_MEDIUM,
      requiredLeases: [RESOURCE_TYPES.FILESYSTEM_WRITE],
      timeoutMs: 15_000,
      execute: async (params) => {
        if (params.diffText) {
          return await getPatch().applyUnifiedDiff(params.filePath, params.diffText, params);
        }
        return await getPatch().applySearchReplace(params.filePath, params.targetContent, params.replacementContent, params);
      }
    });

    // Phase 4 Lazy Accessors
    const getSearch = () => {
      const { defaultToolSearch } = require('./dynamic_tool_search.cjs');
      defaultToolSearch.setRegistry(this);
      return defaultToolSearch;
    };
    const getSynthesizer = () => {
      const { defaultSkillSynthesizer } = require('../../services/skill_synthesizer.cjs');
      return defaultSkillSynthesizer;
    };

    // 18. search_tools (Astra §14)
    this.registerTool({
      name: 'search_tools',
      description: 'Dynamically searches FRIDAY tool and skill catalog by keyword or intent and pins matching tools to the active context.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Intent or keywords describing what capability you need' }
        },
        required: ['query']
      },
      riskTier: RISK_TIERS.TIER_0_SAFE,
      requiredLeases: [],
      timeoutMs: 5_000,
      execute: async (params) => {
        return getSearch().searchTools(params.query);
      }
    });

    // 19. synthesize_skill (Astra §15)
    this.registerTool({
      name: 'synthesize_skill',
      description: 'Synthesizes a new reusable code skill or multi-step workflow recipe using Gemini 2.5 Pro.',
      parameters: {
        type: 'object',
        properties: {
          prompt: { type: 'string', description: 'Description of the skill or workflow to create' },
          type: { type: 'string', enum: ['script', 'recipe'], description: 'Type of skill (script or recipe)' }
        },
        required: ['prompt']
      },
      riskTier: RISK_TIERS.TIER_2_MEDIUM,
      requiredLeases: [],
      timeoutMs: 40_000,
      execute: async (params) => {
        if (params.type === 'recipe') {
          return await getSynthesizer().synthesizeRecipe(params.prompt);
        }
        return await getSynthesizer().synthesizeSkill(params.prompt);
      }
    });

    // 20. delegate_subtask (Astra §21 & §23)
    let _specAgentFactory = null;
    const getSpecAgent = () => {
      if (!_specAgentFactory) {
        _specAgentFactory = require('../workers/specialized_agents.cjs').createSpecializedAgent;
      }
      return _specAgentFactory;
    };

    this.registerTool({
      name: 'delegate_subtask',
      description: 'Delegates an isolated sub-goal to a specialized domain subagent (RESEARCHER, CODER, REVIEWER, DESKTOP).',
      parameters: {
        type: 'object',
        properties: {
          goal: { type: 'string', description: 'Clear description of the subtask goal' },
          agentType: {
            type: 'string',
            enum: ['RESEARCHER', 'CODER', 'REVIEWER', 'DESKTOP', 'GENERALIST'],
            description: 'Target specialized agent persona'
          },
          context: { type: 'object', description: 'Optional context or parameters to pass to subagent' }
        },
        required: ['goal']
      },
      riskTier: RISK_TIERS.TIER_1_LOW,
      requiredLeases: [],
      timeoutMs: 35_000,
      execute: async (params) => {
        const agentType = params.agentType || 'GENERALIST';
        const subagent = getSpecAgent()(agentType, { toolRegistry: this });
        return await subagent.executeSubtask(params.goal, params.context || {});
      }
    });

    // 21. blackboard_write (Astra §25)
    let _blackboard = null;
    const getBb = () => {
      if (!_blackboard) {
        _blackboard = require('../workers/agent_blackboard.cjs').defaultBlackboard;
      }
      return _blackboard;
    };

    this.registerTool({
      name: 'blackboard_write',
      description: 'Writes a key-value fact, discovery, or state variable to the shared inter-agent collaborative blackboard.',
      parameters: {
        type: 'object',
        properties: {
          key: { type: 'string', description: 'Key name' },
          value: { description: 'Value to store (primitive, array, or object)' },
          namespace: { type: 'string', description: 'Namespace (e.g. global, task, session)' }
        },
        required: ['key', 'value']
      },
      riskTier: RISK_TIERS.TIER_0_SAFE,
      requiredLeases: [],
      timeoutMs: 3_000,
      execute: async (params) => {
        return getBb().set(params.key, params.value, { namespace: params.namespace || 'global' });
      }
    });

    // 22. blackboard_read (Astra §25)
    this.registerTool({
      name: 'blackboard_read',
      description: 'Reads a value or record from the shared inter-agent collaborative blackboard.',
      parameters: {
        type: 'object',
        properties: {
          key: { type: 'string', description: 'Key name' },
          namespace: { type: 'string', description: 'Namespace (defaults to global)' }
        },
        required: ['key']
      },
      riskTier: RISK_TIERS.TIER_0_SAFE,
      requiredLeases: [],
      timeoutMs: 3_000,
      execute: async (params) => {
        return {
          key: params.key,
          namespace: params.namespace || 'global',
          value: getBb().get(params.key, params.namespace || 'global')
        };
      }
    });

    // 23. seek_consensus (Astra §24)
    let _consensusEngine = null;
    const getConsensus = () => {
      if (!_consensusEngine) {
        _consensusEngine = require('../workers/agent_consensus.cjs').defaultConsensusEngine;
      }
      return _consensusEngine;
    };

    this.registerTool({
      name: 'seek_consensus',
      description: 'Evaluates multiple agent proposals through voting, weighted arbitration, or Gemini 2.5 Pro synthesis.',
      parameters: {
        type: 'object',
        properties: {
          topic: { type: 'string', description: 'The decision topic or challenge' },
          proposals: {
            type: 'array',
            description: 'Array of candidate proposals { agent: string, proposal: any, confidence?: number }'
          },
          strategy: {
            type: 'string',
            enum: ['MAJORITY_VOTE', 'WEIGHTED_ARBITRATION', 'GENERATIVE_SYNTHESIS'],
            description: 'Consensus strategy'
          }
        },
        required: ['topic', 'proposals']
      },
      riskTier: RISK_TIERS.TIER_0_SAFE,
      requiredLeases: [],
      timeoutMs: 35_000,
      execute: async (params) => {
        return await getConsensus().seekConsensus(params.topic, params.proposals, {
          strategy: params.strategy
        });
      }
    });

    // =========================================================================
    // Phase 7: Persistent Work Context, Long-Running Memory & Stateful Recovery
    // =========================================================================

    // Lazy accessors for Phase 7 memory components
    let _journal = null;
    const getJournal = () => {
      if (!_journal) _journal = require('../memory/work_context_journal.cjs').defaultJournal;
      return _journal;
    };

    let _reasoningState = null;
    const getReasoning = () => {
      if (!_reasoningState) _reasoningState = require('../memory/persistent_reasoning.cjs').defaultReasoningState;
      return _reasoningState;
    };

    let _compactor = null;
    const getCompactor = () => {
      if (!_compactor) _compactor = require('../memory/context_compactor.cjs').defaultContextCompactor;
      return _compactor;
    };

    let _recoveryMgr = null;
    const getRecovery = () => {
      if (!_recoveryMgr) _recoveryMgr = require('../memory/stateful_recovery.cjs').defaultRecoveryManager;
      return _recoveryMgr;
    };

    // 24. journal_query (Astra §18)
    this.registerTool({
      name: 'journal_query',
      description: 'Queries durable execution journal to search past actions, tool parameters, error traces, or answer "What happened 50 steps ago?".',
      parameters: {
        type: 'object',
        properties: {
          sessionId: { type: 'string', description: 'Session identifier' },
          query: { type: 'string', description: 'Keyword or semantic query to search' },
          limit: { type: 'number', description: 'Max results (default 10)' },
          minStep: { type: 'number' },
          maxStep: { type: 'number' },
          toolName: { type: 'string' }
        },
        required: ['sessionId']
      },
      riskTier: RISK_TIERS.TIER_0_SAFE,
      requiredLeases: [],
      timeoutMs: 5_000,
      execute: async (params) => {
        if (params.query) {
          return {
            results: getJournal().searchJournal(params.sessionId, params.query, { limit: params.limit || 10 })
          };
        }
        return {
          steps: getJournal().querySteps(params.sessionId, params)
        };
      }
    });

    // 25. journal_add_note (Astra §18)
    this.registerTool({
      name: 'journal_add_note',
      description: 'Records a persistent note, working hypothesis, or verified fact to the durable scratchpad across context boundaries.',
      parameters: {
        type: 'object',
        properties: {
          sessionId: { type: 'string', description: 'Session identifier' },
          key: { type: 'string', description: 'Unique note key or descriptor' },
          content: { type: 'string', description: 'Note text or structured content' },
          category: { type: 'string', enum: ['FACT', 'HYPOTHESIS', 'CONSTRAINT', 'REQUIREMENT'], description: 'Note category' }
        },
        required: ['sessionId', 'key', 'content']
      },
      riskTier: RISK_TIERS.TIER_0_SAFE,
      requiredLeases: [],
      timeoutMs: 3_000,
      execute: async (params) => {
        return getJournal().addNote(params.sessionId, params.key, params.content, params.category || 'FACT');
      }
    });

    // 26. reasoning_checkpoint (Astra §19)
    this.registerTool({
      name: 'reasoning_checkpoint',
      description: 'Saves or restores durable reasoning state, working hypotheses, verified facts, and speculative branches.',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['save', 'load', 'add_fact', 'fork_branch', 'merge_branch'] },
          taskId: { type: 'string', description: 'Task identifier' },
          state: { type: 'object', description: 'State data for save' },
          fact: { type: 'string', description: 'Fact string for add_fact' },
          branchName: { type: 'string', description: 'Branch name' },
          conclusions: { type: 'array', description: 'Conclusions for merge_branch' }
        },
        required: ['action', 'taskId']
      },
      riskTier: RISK_TIERS.TIER_0_SAFE,
      requiredLeases: [],
      timeoutMs: 5_000,
      execute: async (params) => {
        const r = getReasoning();
        if (params.action === 'save') {
          return r.saveCheckpoint(params.taskId, params.state || {});
        }
        if (params.action === 'load') {
          return r.loadLatestCheckpoint(params.taskId, params.branchName || 'main') || { checkpoint: null };
        }
        if (params.action === 'add_fact') {
          return r.addVerifiedFact(params.taskId, params.fact, params.branchName || 'main');
        }
        if (params.action === 'fork_branch') {
          return r.forkBranch(params.taskId, params.branchName, params.initialHypothesis);
        }
        if (params.action === 'merge_branch') {
          return r.mergeBranch(params.taskId, params.branchName, params.conclusions || []);
        }
        throw new Error(`Unknown reasoning action: ${params.action}`);
      }
    });

    // 27. compact_context (Astra §20)
    this.registerTool({
      name: 'compact_context',
      description: 'Compacts conversational history and intermediate tool outputs into a dense summary while preserving critical anchors.',
      parameters: {
        type: 'object',
        properties: {
          history: { type: 'array', description: 'List of messages or turns to compact' },
          goal: { type: 'string', description: 'Original user goal' },
          cwd: { type: 'string', description: 'Current working directory' }
        },
        required: ['history']
      },
      riskTier: RISK_TIERS.TIER_0_SAFE,
      requiredLeases: [],
      timeoutMs: 25_000,
      execute: async (params) => {
        return await getCompactor().compactContext(params, { maxTokens: 8000 });
      }
    });

    // 28. session_resume (Astra §26, §30)
    this.registerTool({
      name: 'session_resume',
      description: 'Inspects and prepares resumption package for an interrupted long-running agent session after a restart or crash.',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['detect', 'reconcile', 'prepare'], description: 'Resume action' },
          sessionId: { type: 'string', description: 'Session identifier' }
        },
        required: ['action']
      },
      riskTier: RISK_TIERS.TIER_0_SAFE,
      requiredLeases: [],
      timeoutMs: 10_000,
      execute: async (params) => {
        const rec = getRecovery();
        if (params.action === 'detect') {
          return { interruptedSessions: rec.detectInterruptedSessions() };
        }
        if (params.action === 'reconcile') {
          return rec.reconcileDiskState(params.sessionId);
        }
        if (params.action === 'prepare') {
          return rec.prepareResumptionPackage(params.sessionId);
        }
        throw new Error(`Unknown session resume action: ${params.action}`);
      }
    });
  }

  /**
   * Discovers and registers custom skills from SkillsEngine.
   */
  syncSkills(skillsEngine) {
    if (!skillsEngine) {
      skillsEngine = require('../../services/skills_engine.cjs');
    }
    return skillsEngine.bridgeToToolRegistry(this);
  }

  /**
   * Discovers and registers external tools from McpHub.
   */
  async syncMcp(mcpHub) {
    if (!mcpHub) {
      const { defaultMcpHub } = require('./mcp_client.cjs');
      mcpHub = defaultMcpHub;
    }
    return await mcpHub.bridgeToToolRegistry(this);
  }
}

const defaultToolRegistry = new AsyncToolRegistry();

module.exports = {
  AsyncToolRegistry,
  defaultToolRegistry
};

