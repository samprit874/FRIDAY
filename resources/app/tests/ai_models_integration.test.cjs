'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { defaultMcpHub } = require('../services/mcp_client.cjs');

test('AI Models Integration: McpHub connects to Composio and queries models', async () => {
  defaultMcpHub.registerComposioIfAvailable();
  const client = defaultMcpHub.getServer('composio');
  assert.ok(client, 'Composio client should be registered');

  if (!client.connected) {
    await client.connect();
  }
  assert.strictEqual(client.connected, true);

  // Execute DEEPSEEK_LIST_MODELS & OPENAI_LIST_MODELS via COMPOSIO_MULTI_EXECUTE_TOOL
  const res = await client.callTool('COMPOSIO_MULTI_EXECUTE_TOOL', {
    tools: [
      { tool_slug: 'DEEPSEEK_LIST_MODELS', arguments: {} },
      { tool_slug: 'OPENAI_LIST_MODELS', arguments: {} }
    ]
  });

  assert.ok(res?.content?.[0]?.text, 'Should return text response');
  const parsed = JSON.parse(res.content[0].text);
  const results = parsed?.data?.results || [];
  assert.ok(results.length >= 2, 'Should return results for both tools');

  const deepseekResult = results.find(r => (r.tool_slug || '').includes('DEEPSEEK'));
  const openaiResult = results.find(r => (r.tool_slug || '').includes('OPENAI'));

  assert.ok(deepseekResult, 'DeepSeek result should exist');
  assert.ok(openaiResult, 'OpenAI result should exist');

  const dsModels = (deepseekResult.response?.data?.data || []).map(m => m.id);
  const oaModels = (openaiResult.response?.data?.data || []).map(m => m.id);

  assert.ok(dsModels.length > 0, 'Should find at least 1 DeepSeek model');
  assert.ok(oaModels.length > 0, 'Should find at least 1 OpenAI model');

  assert.ok(dsModels.some(m => m.includes('deepseek')), 'DeepSeek models should contain "deepseek" in id');
  assert.ok(oaModels.some(m => m.includes('gpt') || m.includes('whisper')), 'OpenAI models should contain gpt or whisper');
});
