'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { McpClient, McpHub } = require('../services/mcp_client.cjs');
const { AsyncToolRegistry } = require('../agent/runtime/async_tool_registry.cjs');

/**
 * Creates a mock HTTP/SSE MCP server.
 */
function createMockHttpMcpServer() {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      // Validate headers
      if (!req.headers['x-consumer-api-key']) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'Missing x-consumer-api-key' }));
      }
      if (!req.headers['accept'] || !req.headers['accept'].includes('text/event-stream')) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'Must accept text/event-stream' }));
      }

      let payload;
      try {
        payload = JSON.parse(body);
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'Invalid JSON' }));
      }

      if (payload.method === 'initialize') {
        const responseData = {
          jsonrpc: '2.0',
          id: payload.id,
          result: {
            protocolVersion: '2024-11-05',
            capabilities: { tools: { listChanged: true } },
            serverInfo: { name: 'mock-composio-mcp', version: '1.0.0' }
          }
        };
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end(`event: message\ndata: ${JSON.stringify(responseData)}\n\n`);
      } else if (payload.method === 'tools/list') {
        const responseData = {
          jsonrpc: '2.0',
          id: payload.id,
          result: {
            tools: [
              {
                name: 'COMPOSIO_SEARCH_TOOLS',
                description: 'Search Composio tools',
                inputSchema: { type: 'object', properties: { query: { type: 'string' } } }
              },
              {
                name: 'GMAIL_SEND_EMAIL',
                description: 'Send an email via Gmail',
                inputSchema: { type: 'object', properties: { recipient: { type: 'string' }, subject: { type: 'string' } }, required: ['recipient'] }
              }
            ]
          }
        };
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end(`event: message\ndata: ${JSON.stringify(responseData)}\n\n`);
      } else if (payload.method === 'tools/call') {
        const responseData = {
          jsonrpc: '2.0',
          id: payload.id,
          result: {
            content: [{ type: 'text', text: `Email sent to ${payload.params.arguments.recipient}` }]
          }
        };
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end(`event: message\ndata: ${JSON.stringify(responseData)}\n\n`);
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: payload.id, result: {} }));
      }
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({
        serverUrl: `http://127.0.0.1:${port}/mcp`,
        close: () => new Promise(r => server.close(r))
      });
    });
  });
}

test('McpClient: connects to remote HTTP/SSE server and calls tools', async () => {
  const mockServer = await createMockHttpMcpServer();

  try {
    const client = new McpClient({
      serverName: 'composio_test',
      serverUrl: mockServer.serverUrl,
      headers: {
        'x-consumer-api-key': 'test-key'
      }
    });

    await client.connect();
    assert.strictEqual(client.connected, true);
    assert.strictEqual(client.serverInfo.name, 'mock-composio-mcp');

    const tools = await client.listTools();
    assert.strictEqual(tools.length, 2);
    assert.strictEqual(tools[1].name, 'GMAIL_SEND_EMAIL');

    const callRes = await client.callTool('GMAIL_SEND_EMAIL', { recipient: 'test@example.com', subject: 'Hello' });
    assert.deepStrictEqual(callRes.content[0].text, 'Email sent to test@example.com');

    await client.disconnect();
    assert.strictEqual(client.connected, false);
  } finally {
    await mockServer.close();
  }
});

test('McpHub: bridges remote Composio server into AsyncToolRegistry', async () => {
  const mockServer = await createMockHttpMcpServer();

  try {
    const hub = new McpHub();
    hub.registerServer('composio', {
      serverUrl: mockServer.serverUrl,
      headers: {
        'x-consumer-api-key': 'test-key'
      }
    });

    const registry = new AsyncToolRegistry();
    const count = await hub.bridgeToToolRegistry(registry);

    assert.strictEqual(count, 2);
    assert.strictEqual(registry.hasTool('mcp__composio__gmail_send_email'), true);

    const execRes = await registry.executeTool('mcp__composio__gmail_send_email', { recipient: 'boss@corp.com' });
    assert.strictEqual(execRes.success, true);
    assert.strictEqual(execRes.result.content[0].text, 'Email sent to boss@corp.com');

    await hub.disconnectAll();
  } finally {
    await mockServer.close();
  }
});
