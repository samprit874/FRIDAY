/* ===========================================================================
 * FRIDAY 2.0 — Agent Runtime: Dynamic Tool Search & Relevance Index
 * ---------------------------------------------------------------------------
 * Implements Astra §14:
 *   - Token-Aware Context Optimization: Partitions tool library into Core Tools
 *     (always injected) and Dynamic Tools (retrieved based on goal intent).
 *   - Semantic & Keyword Relevance Scoring: Matches goal, active step context,
 *     and errors against tool names, descriptions, parameters, and intent domains.
 *   - Explicit Tool Discovery Meta-Tool: Provides `search_tools` allowing the agent
 *     to dynamically query and pin specialized tools on-demand.
 * ========================================================================= */

'use strict';

// Core tools that are always injected into every reasoning turn
const CORE_TOOL_NAMES = new Set([
  'inspect_screen',
  'desktop_action',
  'wait_condition',
  'search_tools'
]);

// Domain-specific keyword heuristics for zero-latency retrieval
const DOMAIN_KEYWORD_MAP = {
  web: ['http', 'https', 'web', 'search', 'url', 'site', 'browser', 'duckduckgo', 'article', 'news', 'lookup', 'research', 'internet', 'online'],
  file: ['file', 'folder', 'directory', 'path', 'read', 'grep', 'search_files', 'document', 'lines', 'read_document', 'txt', 'log'],
  code: ['code', 'python', 'javascript', 'node', 'script', 'execute_code', 'run', 'calc', 'calculate', 'data', 'plot', 'chart', 'patch', 'diff', 'apply_patch', 'replace'],
  shell: ['shell', 'cmd', 'powershell', 'terminal', 'bash', 'command', 'cwd', 'dir', 'hosted_shell'],
  ui: ['click', 'smart_click', 'type', 'smart_type', 'window', 'minimize', 'maximize', 'snap', 'close', 'focus', 'visual_ground', 'icon', 'button', 'modal', 'troubleshoot_screen', 'popup'],
  apps: ['email', 'gmail', 'github', 'calendar', 'tasks', 'google', 'drive', 'docs', 'youtube', 'maps', 'cloudflare', 'gitlab', 'pinterest', 'render', 'composio', 'mcp', 'message', 'slack', 'instagram', 'send_email', 'openai', 'deepseek', 'gpt', 'chatgpt']
};

class DynamicToolSearch {
  /**
   * @param {object} options
   * @param {object} options.toolRegistry - Instance of AsyncToolRegistry
   * @param {number} [options.maxDynamicTools] - Maximum dynamic tools to select (default: 7)
   */
  constructor(options = {}) {
    this.toolRegistry = options.toolRegistry || null;
    this.maxDynamicTools = options.maxDynamicTools || 7;
    /** @type {Set<string>} Tools pinned by explicit agent searches */
    this.pinnedTools = new Set();
  }

  setRegistry(toolRegistry) {
    this.toolRegistry = toolRegistry;
  }

  /**
   * Pins a tool to be included in subsequent turns for the current task.
   */
  pinTool(toolName) {
    if (toolName) this.pinnedTools.add(String(toolName).toLowerCase());
  }

  /**
   * Clears pinned tools when a new task starts.
   */
  clearPinnedTools() {
    this.pinnedTools.clear();
  }

  /**
   * Selects the optimal subset of tools for the given reasoning context.
   *
   * @param {string} goal - User's active goal
   * @param {object} [context] - Additional context (scratchpad history, errors, steering notes)
   * @returns {Array<object>} Declarations of selected tools
   */
  selectToolsForContext(goal, context = {}) {
    if (!this.toolRegistry) return [];

    const allTools = this.toolRegistry.listTools();
    const coreTools = [];
    const dynamicTools = [];

    // Separate Core and Candidate Dynamic Tools
    for (const tool of allTools) {
      if (CORE_TOOL_NAMES.has(tool.name)) {
        coreTools.push(tool);
      } else {
        dynamicTools.push(tool);
      }
    }

    // Build context query text from goal, recent observations, and steering notes
    const recentObservations = Array.isArray(context.recentObservations)
      ? context.recentObservations.join(' ')
      : '';
    const steeringNotes = Array.isArray(context.userSteeringNotes)
      ? context.userSteeringNotes.join(' ')
      : '';
    const fullQueryText = `${goal || ''} ${recentObservations} ${steeringNotes}`.toLowerCase();

    // Score all dynamic tools
    const scoredTools = dynamicTools.map(tool => ({
      tool,
      score: this._scoreTool(tool, fullQueryText)
    }));

    // Sort descending by score
    scoredTools.sort((a, b) => b.score - a.score);

    // Select top candidates
    const selectedDynamic = [];
    for (const item of scoredTools) {
      // Pinned tools always get selected
      if (this.pinnedTools.has(item.tool.name.toLowerCase())) {
        selectedDynamic.push(item.tool);
        continue;
      }

      if (selectedDynamic.length < this.maxDynamicTools) {
        selectedDynamic.push(item.tool);
      }
    }

    // Deduplicate and combine core + selected dynamic tools
    const finalSet = new Map();
    for (const t of [...coreTools, ...selectedDynamic]) {
      finalSet.set(t.name, {
        name: t.name,
        description: t.description,
        parameters: t.parameters,
        riskTier: t.riskTier
      });
    }

    return Array.from(finalSet.values());
  }

  /**
   * Evaluates relevance score for a tool against context query tokens.
   */
  _scoreTool(tool, queryText) {
    let score = 0;
    const toolName = tool.name.toLowerCase();
    const desc = (tool.description || '').toLowerCase();

    // 1. Direct name match in query
    if (queryText.includes(toolName)) {
      score += 50;
    }

    // 2. Token overlap with tool name and description
    const queryTokens = queryText
      .replace(/[^a-z0-9_]/g, ' ')
      .split(/\s+/)
      .filter(t => t.length > 2);

    for (const token of queryTokens) {
      if (toolName.includes(token)) score += 15;
      if (desc.includes(token)) score += 5;
    }

    // 3. Domain Heuristic Boosts
    for (const [domain, keywords] of Object.entries(DOMAIN_KEYWORD_MAP)) {
      const queryMatchesDomain = keywords.some(kw => queryText.includes(kw));
      if (queryMatchesDomain) {
        const toolMatchesDomain = keywords.some(kw => toolName.includes(kw) || desc.includes(kw));
        if (toolMatchesDomain) {
          score += 25;
        }
      }
    }

    // 4. Boost custom synthesized skills or MCP tools if query mentions skills/mcp
    if (toolName.startsWith('mcp__') && queryText.includes('mcp')) score += 30;
    if (toolName.startsWith('custom_skill_') && (queryText.includes('skill') || queryText.includes('custom'))) score += 30;

    return score;
  }

  /**
   * Explicit search method for the `search_tools` meta-tool.
   *
   * @param {string} query - Search query
   * @returns {Array<object>} Matching tool summaries
   */
  searchTools(query) {
    if (!this.toolRegistry) return [];
    const q = String(query || '').toLowerCase().trim();
    const allTools = this.toolRegistry.listTools();

    const matches = allTools
      .map(tool => ({
        tool,
        score: this._scoreTool(tool, q)
      }))
      .filter(item => item.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 5);

    // Auto-pin matched tools so they are available in next turns
    for (const m of matches) {
      this.pinTool(m.tool.name);
    }

    return matches.map(m => ({
      name: m.tool.name,
      description: m.tool.description,
      parameters: m.tool.parameters
    }));
  }
}

const defaultToolSearch = new DynamicToolSearch();

module.exports = {
  DynamicToolSearch,
  defaultToolSearch,
  CORE_TOOL_NAMES
};
