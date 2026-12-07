'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DynamicToolSearch, CORE_TOOL_NAMES } = require('../agent/runtime/dynamic_tool_search.cjs');
const { defaultToolRegistry } = require('../agent/runtime/async_tool_registry.cjs');

test('DynamicToolSearch: Always includes Core Tools regardless of goal', () => {
  const searcher = new DynamicToolSearch({
    toolRegistry: defaultToolRegistry,
    maxDynamicTools: 5
  });

  const selected = searcher.selectToolsForContext('Arbitrary simple goal');
  const selectedNames = new Set(selected.map(t => t.name));

  for (const core of CORE_TOOL_NAMES) {
    assert.ok(selectedNames.has(core), `Selected tools must contain core tool '${core}'`);
  }
});

test('DynamicToolSearch: Activates web tools for web-related intent', () => {
  const searcher = new DynamicToolSearch({
    toolRegistry: defaultToolRegistry,
    maxDynamicTools: 5
  });

  const selected = searcher.selectToolsForContext('Search DuckDuckGo and read web page about Node.js release');
  const selectedNames = selected.map(t => t.name);

  assert.ok(selectedNames.includes('web_search'), 'web_search must be selected');
  assert.ok(selectedNames.includes('read_web_page'), 'read_web_page must be selected');
});

test('DynamicToolSearch: Activates code interpreter for code and calculation intent', () => {
  const searcher = new DynamicToolSearch({
    toolRegistry: defaultToolRegistry,
    maxDynamicTools: 5
  });

  const selected = searcher.selectToolsForContext('Write a python script to calculate fibonacci and plot a chart');
  const selectedNames = selected.map(t => t.name);

  assert.ok(selectedNames.includes('execute_code'), 'execute_code must be selected');
});

test('DynamicToolSearch: Activates file search tools for file/grep intent', () => {
  const searcher = new DynamicToolSearch({
    toolRegistry: defaultToolRegistry,
    maxDynamicTools: 5
  });

  const selected = searcher.selectToolsForContext('Search files in directory for error logs and read document');
  const selectedNames = selected.map(t => t.name);

  assert.ok(selectedNames.includes('search_files'), 'search_files must be selected');
  assert.ok(selectedNames.includes('read_document'), 'read_document must be selected');
});

test('DynamicToolSearch: searchTools meta-tool discovers and pins matching tools', () => {
  const searcher = new DynamicToolSearch({
    toolRegistry: defaultToolRegistry,
    maxDynamicTools: 2
  });

  const results = searcher.searchTools('patch unified diff code');
  assert.ok(results.length > 0);
  assert.equal(results[0].name, 'apply_patch');

  // Next selectToolsForContext must contain the pinned tool
  const nextSelected = searcher.selectToolsForContext('unrelated prompt');
  const nextNames = nextSelected.map(t => t.name);
  assert.ok(nextNames.includes('apply_patch'), 'apply_patch must be pinned in subsequent selection');

  searcher.clearPinnedTools();
  assert.equal(searcher.pinnedTools.size, 0);
});
