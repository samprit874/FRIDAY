/* ===========================================================================
 * FRIDAY 2.0 — Services: Model Context Protocol (MCP) Client & Hub
 * ---------------------------------------------------------------------------
 * Implements Astra §13:
 *   - Native Model Context Protocol (MCP) JSON-RPC 2.0 client.
 *   - Transports: stdio child process spawning & memory streams.
 *   - MCP Lifecycle: initialize, tools/list, tools/call, resources/list/read, ping.
 *   - McpHub: Multi-server management with automatic tool registration and
 *     bridging directly into AsyncToolRegistry with risk tier boundaries.
 * ========================================================================= */

'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const readline = require('readline');
const { RISK_TIERS } = require('../agent/policy/risk_policy.cjs');

const MCP_PROTOCOL_VERSION = '2024-11-05';

class McpError extends Error {
  constructor(message, code = null, data = null) {
    super(message);
    this.name = 'McpError';
    this.code = code;
    this.data = data;
  }
}

class McpClient extends EventEmitter {
  /**
   * @param {object} options
   * @param {string} [options.serverName] - Friendly identifier for the MCP server
   * @param {string} [options.serverUrl] - Remote HTTP/SSE server URL (e.g. 'https://connect.composio.dev/mcp')
   * @param {object} [options.headers] - HTTP headers to send with remote requests
   * @param {string} [options.command] - Executable command (e.g. 'node', 'python', 'npx')
   * @param {Array<string>} [options.args] - Command arguments
   * @param {string} [options.cwd] - Working directory
   * @param {object} [options.env] - Environment variables
   * @param {object} [options.transport] - Custom transport { stdin, stdout } (e.g. for testing)
   * @param {number} [options.timeoutMs] - Request timeout (default 20,000ms)
   */
  constructor(options = {}) {
    super();
    this.serverName = options.serverName || 'mcp_server';
    this.serverUrl = options.serverUrl || null;
    this.headers = options.headers || {};
    this.command = options.command || null;
    this.args = options.args || [];
    this.cwd = options.cwd || process.cwd();
    this.env = options.env || process.env;
    this.customTransport = options.transport || null;
    this.timeoutMs = options.timeoutMs || 20_000;

    this.childProcess = null;
    this.stdin = null;
    this.stdout = null;
    this.connected = false;
    this.serverCapabilities = null;
    this.serverInfo = null;

    this._requestId = 1;
    this._pendingRequests = new Map(); // id -> { resolve, reject, timer }
  }

  /**
   * Connects to the MCP server and executes the initialization handshake.
   */
  async connect() {
    if (this.connected) return;

    if (this.serverUrl) {
      // Remote HTTP / SSE MCP Transport
      const initResult = await this._sendHttpRequest('initialize', {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {
          tools: { listChanged: true },
          resources: { subscribe: false, listChanged: true }
        },
        clientInfo: {
          name: 'FRIDAY-Astra-MCP-Client',
          version: '2.0.0'
        }
      });

      this.serverCapabilities = initResult.capabilities || {};
      this.serverInfo = initResult.serverInfo || {};
      this.connected = true;

      try {
        await this._sendHttpRequest('notifications/initialized', {});
      } catch {}

      this.emit('connected', { serverInfo: this.serverInfo });
      return;
    }

    if (this.customTransport) {
      this.stdin = this.customTransport.stdin;
      this.stdout = this.customTransport.stdout;
    } else {
      if (!this.command) {
        throw new McpError(`Cannot connect MCP client '${this.serverName}': no command or serverUrl specified.`);
      }

      this.childProcess = spawn(this.command, this.args, {
        cwd: this.cwd,
        env: { ...process.env, ...this.env },
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true
      });

      this.stdin = this.childProcess.stdin;
      this.stdout = this.childProcess.stdout;

      this.childProcess.on('error', (err) => {
        this.emit('error', err);
        this._failAllPending(new McpError(`Process error in '${this.serverName}': ${err.message}`));
      });

      this.childProcess.on('exit', (code, signal) => {
        this.connected = false;
        this.emit('exit', { code, signal });
        this._failAllPending(new McpError(`Server '${this.serverName}' exited with code ${code}, signal ${signal}`));
      });
    }

    // Set up line reader for JSON-RPC messages
    const rl = readline.createInterface({
      input: this.stdout,
      terminal: false
    });

    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      this._handleIncomingLine(trimmed);
    });

    // Execute MCP Handshake
    const initResult = await this._sendRequest('initialize', {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {
        tools: { listChanged: true },
        resources: { subscribe: false, listChanged: true }
      },
      clientInfo: {
        name: 'FRIDAY-Astra-MCP-Client',
        version: '2.0.0'
      }
    });

    this.serverCapabilities = initResult.capabilities || {};
    this.serverInfo = initResult.serverInfo || {};
    this.connected = true;

    // Send initialized notification (no response expected)
    this._sendNotification('notifications/initialized', {});
    this.emit('connected', { serverInfo: this.serverInfo });
  }

  /**
   * Discovers tools provided by the MCP server.
   * @returns {Promise<Array<object>>} List of tool specifications
   */
  async listTools() {
    this._ensureConnected();
    const result = await this._sendRequest('tools/list', {});
    return result.tools || [];
  }

  /**
   * Executes a tool provided by the MCP server.
   * @param {string} toolName
   * @param {object} toolArgs
   * @returns {Promise<object>} Execution result
   */
  async callTool(toolName, toolArgs = {}) {
    this._ensureConnected();
    const result = await this._sendRequest('tools/call', {
      name: toolName,
      arguments: toolArgs
    });
    return result;
  }

  /**
   * Discovers resources provided by the MCP server.
   * @returns {Promise<Array<object>>} List of resources
   */
  async listResources() {
    this._ensureConnected();
    const result = await this._sendRequest('resources/list', {});
    return result.resources || [];
  }

  /**
   * Reads a resource from the MCP server.
   * @param {string} uri
   * @returns {Promise<object>} Resource contents
   */
  async readResource(uri) {
    this._ensureConnected();
    const result = await this._sendRequest('resources/read', { uri });
    return result;
  }

  /**
   * Sends a ping to verify server liveness.
   */
  async ping() {
    this._ensureConnected();
    return await this._sendRequest('ping', {});
  }

  /**
   * Disconnects from the MCP server and kills the child process.
   */
  async disconnect() {
    this.connected = false;
    this._failAllPending(new McpError('Client disconnected.'));

    if (this.childProcess) {
      try {
        this.childProcess.stdin.end();
        this.childProcess.kill('SIGTERM');
      } catch {}
      this.childProcess = null;
    }
  }

  // --- Internal JSON-RPC Machinery ---

  _ensureConnected() {
    if (!this.connected) {
      throw new McpError(`MCP Client '${this.serverName}' is not connected.`);
    }
  }

  async _sendHttpRequest(method, params = {}) {
    const id = this._requestId++;
    const payload = {
      jsonrpc: '2.0',
      id,
      method,
      params
    };

    const headers = {
      'Content-Type': 'application/json',
      'Accept': 'application/json, text/event-stream',
      ...(this.headers || {})
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await fetch(this.serverUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: controller.signal
      });

      if (!response.ok) {
        const errorText = await response.text().catch(() => '');
        throw new McpError(`HTTP ${response.status} from '${this.serverName}': ${errorText || response.statusText}`);
      }

      const text = await response.text();
      clearTimeout(timer);

      // Try SSE parsing first (lines starting with 'data:')
      let jsonRpcMsg = null;
      const lines = text.split('\n');
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith('data:')) {
          const rawData = trimmed.slice(5).trim();
          try {
            const parsed = JSON.parse(rawData);
            if (parsed && (parsed.result !== undefined || parsed.error !== undefined || parsed.id !== undefined)) {
              jsonRpcMsg = parsed;
              break;
            }
          } catch {}
        }
      }

      // If not SSE, try direct JSON
      if (!jsonRpcMsg) {
        try {
          jsonRpcMsg = JSON.parse(text);
        } catch {
          if (method.startsWith('notifications/')) return {};
          throw new McpError(`Invalid JSON response from '${this.serverName}': ${text.slice(0, 100)}`);
        }
      }

      if (jsonRpcMsg.error) {
        throw new McpError(jsonRpcMsg.error.message || 'MCP Remote Error', jsonRpcMsg.error.code, jsonRpcMsg.error.data);
      }

      return jsonRpcMsg.result || {};
    } catch (err) {
      clearTimeout(timer);
      if (err.name === 'AbortError') {
        throw new McpError(`Request '${method}' (id: ${id}) to '${this.serverName}' timed out after ${this.timeoutMs}ms.`);
      }
      if (err instanceof McpError) throw err;
      throw new McpError(`HTTP request '${method}' to '${this.serverName}' failed: ${err.message}`);
    }
  }

  _sendRequest(method, params = {}) {
    if (this.serverUrl) {
      return this._sendHttpRequest(method, params);
    }

    const id = this._requestId++;
    const payload = JSON.stringify({
      jsonrpc: '2.0',
      id,
      method,
      params
    });

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this._pendingRequests.delete(id);
        reject(new McpError(`Request '${method}' (id: ${id}) to '${this.serverName}' timed out after ${this.timeoutMs}ms.`));
      }, this.timeoutMs);

      this._pendingRequests.set(id, { resolve, reject, timer });

      try {
        this.stdin.write(payload + '\n');
      } catch (err) {
        clearTimeout(timer);
        this._pendingRequests.delete(id);
        reject(new McpError(`Failed to write to stdin of '${this.serverName}': ${err.message}`));
      }
    });
  }

  _sendNotification(method, params = {}) {
    if (this.serverUrl) {
      this._sendHttpRequest(method, params).catch(() => {});
      return;
    }

    const payload = JSON.stringify({
      jsonrpc: '2.0',
      method,
      params
    });
    try {
      this.stdin.write(payload + '\n');
    } catch {}
  }

  _handleIncomingLine(line) {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return; // Ignore non-JSON output (e.g. server debugging logs)
    }

    // Response to a request
    if (msg.id !== undefined && this._pendingRequests.has(msg.id)) {
      const { resolve, reject, timer } = this._pendingRequests.get(msg.id);
      clearTimeout(timer);
      this._pendingRequests.delete(msg.id);

      if (msg.error) {
        reject(new McpError(msg.error.message || 'MCP Error', msg.error.code, msg.error.data));
      } else {
        resolve(msg.result || {});
      }
      return;
    }

    // Server Notification
    if (msg.method) {
      this.emit(msg.method, msg.params);
    }
  }

  _failAllPending(err) {
    for (const { reject, timer } of this._pendingRequests.values()) {
      clearTimeout(timer);
      reject(err);
    }
    this._pendingRequests.clear();
  }
}

/**
 * Hub for managing multiple MCP server connections and bridging their tools
 * into FRIDAY's AsyncToolRegistry.
 */
class McpHub {
  constructor() {
    /** @type {Map<string, { client: McpClient, config: object }>} */
    this.servers = new Map();
  }

  /**
   * Registers an MCP server configuration.
   */
  registerServer(name, config) {
    if (!name || typeof name !== 'string') {
      throw new TypeError('Server name must be a string.');
    }
    const cleanName = name.toLowerCase().replace(/[^a-z0-9_-]/g, '_');
    const client = new McpClient({ ...config, serverName: cleanName });
    this.servers.set(cleanName, { client, config });
    return client;
  }

  getServer(name) {
    const entry = this.servers.get(name.toLowerCase());
    return entry ? entry.client : null;
  }

  listServers() {
    return Array.from(this.servers.entries()).map(([name, entry]) => ({
      name,
      connected: entry.client.connected,
      serverInfo: entry.client.serverInfo
    }));
  }

  /**
   * Discovers tools across all connected MCP servers and bridges them into AsyncToolRegistry.
   *
   * @param {object} toolRegistry - Instance of AsyncToolRegistry
   * @returns {Promise<number>} Number of bridged tools
   */
  async bridgeToToolRegistry(toolRegistry) {
    if (!toolRegistry || typeof toolRegistry.registerTool !== 'function') {
      throw new TypeError('Invalid toolRegistry provided.');
    }

    let count = 0;

    for (const [serverName, entry] of this.servers.entries()) {
      const client = entry.client;
      if (!client.connected) {
        try {
          await client.connect();
        } catch (err) {
          console.warn(`[McpHub] ⚠️ Skipping '${serverName}' tool bridging: connection failed (${err.message}).`);
          continue;
        }
      }

      try {
        const tools = await client.listTools();
        for (const t of tools) {
          const cleanToolName = t.name.toLowerCase().replace(/[^a-z0-9_-]/g, '_');
          const bridgedName = `mcp__${serverName}__${cleanToolName}`;
          const riskTier = entry.config.riskTier || RISK_TIERS.TIER_2_MEDIUM;

          toolRegistry.registerTool({
            name: bridgedName,
            description: `[MCP Server: ${serverName}] ${t.description || t.name}`,
            parameters: t.inputSchema || { type: 'object', properties: {} },
            riskTier,
            requiredLeases: [],
            timeoutMs: entry.config.timeoutMs || 25_000,
            execute: async (params) => {
              const res = await client.callTool(t.name, params);
              return res;
            }
          });
          count++;
        }
      } catch (err) {
        console.warn(`[McpHub] ⚠️ Failed to list tools from MCP server '${serverName}':`, err.message);
      }
    }

    return count;
  }

  /**
   * Automatically registers Composio remote MCP server if COMPOSIO_API_KEY is available.
   * @param {object} [options]
   * @returns {McpClient|null}
   */
  registerComposioIfAvailable(options = {}) {
    let apiKey = options.apiKey || process.env.COMPOSIO_API_KEY;
    if (!apiKey) {
      const candidatePaths = [
        path.join(__dirname, '../secrets.json'),
        path.join(__dirname, '../../secrets.json'),
        path.join(process.cwd(), 'secrets.json'),
        path.join(process.cwd(), 'resources/app/secrets.json')
      ];
      for (const p of candidatePaths) {
        try {
          if (fs.existsSync(p)) {
            const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
            if (parsed.composioApiKey) {
              apiKey = parsed.composioApiKey;
              break;
            }
          }
        } catch {}
      }
    }
    if (!apiKey) return null;

    const serverUrl = options.serverUrl || process.env.COMPOSIO_MCP_URL || 'https://connect.composio.dev/mcp';
    return this.registerServer('composio', {
      serverUrl,
      headers: {
        'x-consumer-api-key': apiKey
      },
      timeoutMs: options.timeoutMs || 30_000,
      riskTier: options.riskTier
    });
  }

  async disconnectAll() {
    for (const entry of this.servers.values()) {
      await entry.client.disconnect();
    }
  }
}

const defaultMcpHub = new McpHub();
try {
  defaultMcpHub.registerComposioIfAvailable();
} catch {}

module.exports = {
  McpClient,
  McpHub,
  McpError,
  defaultMcpHub
};
