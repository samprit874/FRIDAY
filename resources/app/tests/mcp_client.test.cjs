'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PassThrough } = require('stream');
const { McpClient, McpHub, McpError } = require('../agent/runtime/mcp_client.cjs');
const { AsyncToolRegistry } = require('../agent/runtime/async_tool_registry.cjs');

/**
 * Creates a simulated bidirectional MCP server transport.
 */
function createMockMcpServer() {
  const clientToServer = new PassThrough();
  const serverToClient = new PassThrough();

  let lineBuffer = '';

  clientToServer.on('data', (chunk) => {
    lineBuffer += chunk.toString();
    const lines = lineBuffer.split('\n');
    lineBuffer = lines.pop(); // keep last partial line

    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const req = JSON.parse(line);
        handleServerRequest(req, serverToClient);
      } catch (err) {
        console.error('Mock server JSON error:', err);
      }
    }
  });

  function handleServerRequest(req, outStream) {
    if (req.method === 'initialize') {
      const res = {
        jsonrpc: '2.0',
        id: req.id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: { listChanged: true } },
          serverInfo: { name: 'mock-mcp-server', version: '1.0.0' }
        }
      };
      outStream.write(JSON.stringify(res) + '\n');
    } else if (req.method === 'notifications/initialized') {
      // Notification, no response needed
    } else if (req.method === 'tools/list') {
      const res = {
        jsonrpc: '2.0',
        id: req.id,
        result: {
          tools: [
            {
              name: 'fetch_stock_price',
              description: 'Fetches stock price for a symbol',
              inputSchema: {
                type: 'object',
                properties: { symbol: { type: 'string' } },
                required: ['symbol']
              }
            }
          ]
        }
      };
      outStream.write(JSON.stringify(res) + '\n');
    } else if (req.method === 'tools/call') {
      const symbol = req.params.arguments?.symbol || 'UNKNOWN';
      const res = {
        jsonrpc: '2.0',
        id: req.id,
        result: {
          content: [{ type: 'text', text: `Price of ${symbol}: $150.00` }],
          isError: false
        }
      };
      outStream.write(JSON.stringify(res) + '\n');
    } else if (req.method === 'ping') {
      const res = { jsonrpc: '2.0', id: req.id, result: { pong: true } };
      outStream.write(JSON.stringify(res) + '\n');
    }
  }

  return {
    clientTransport: { stdin: clientToServer, stdout: serverToClient }
  };
}

test('McpClient: Successfully connects and executes MCP protocol handshake', async () => {
  const { clientTransport } = createMockMcpServer();
  const client = new McpClient({
    serverName: 'test_mock_server',
    transport: clientTransport,
    timeoutMs: 2000
  });

  assert.equal(client.connected, false);
  await client.connect();

  assert.equal(client.connected, true);
  assert.equal(client.serverInfo.name, 'mock-mcp-server');
  assert.equal(client.serverInfo.version, '1.0.0');

  const ping = await client.ping();
  assert.deepEqual(ping, { pong: true });

  await client.disconnect();
  assert.equal(client.connected, false);
});

test('McpClient: Discovers tools via tools/list and calls tools via tools/call', async () => {
  const { clientTransport } = createMockMcpServer();
  const client = new McpClient({
    serverName: 'test_tools_server',
    transport: clientTransport,
    timeoutMs: 2000
  });

  await client.connect();

  const tools = await client.listTools();
  assert.equal(tools.length, 1);
  assert.equal(tools[0].name, 'fetch_stock_price');
  assert.equal(tools[0].description, 'Fetches stock price for a symbol');

  const callRes = await client.callTool('fetch_stock_price', { symbol: 'AAPL' });
  assert.equal(callRes.isError, false);
  assert.equal(callRes.content[0].text, 'Price of AAPL: $150.00');

  await client.disconnect();
});

test('McpHub: Registers servers and bridges tools directly into AsyncToolRegistry', async () => {
  const hub = new McpHub();
  const { clientTransport } = createMockMcpServer();

  hub.registerServer('financial_service', {
    transport: clientTransport,
    timeoutMs: 2000
  });

  const registry = new AsyncToolRegistry();
  const count = await hub.bridgeToToolRegistry(registry);

  assert.equal(count, 1);
  const tool = registry.getTool('mcp__financial_service__fetch_stock_price');
  assert.ok(tool, 'Bridged MCP tool must exist in registry');
  assert.match(tool.description, /financial_service/);

  // Execute bridged tool through AsyncToolRegistry
  const execResult = await registry.executeTool('mcp__financial_service__fetch_stock_price', { symbol: 'GOOG' });
  assert.equal(execResult.success, true);
  assert.equal(execResult.result.content[0].text, 'Price of GOOG: $150.00');

  await hub.disconnectAll();
});
