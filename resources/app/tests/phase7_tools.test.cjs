/* ===========================================================================
 * FRIDAY 2.0 — Phase 7 Test Suite: Integrated Tools (Astra §18, §19, §20, §30)
 * ========================================================================= */

'use strict';

process.env.FRIDAY_RUNTIME = 'v2';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  defaultToolRegistry
} = require('../agent/runtime/async_tool_registry.cjs');
const {
  defaultJournal
} = require('../agent/memory/work_context_journal.cjs');

test('Phase 7 Tools: journal_add_note and journal_query execute successfully', async () => {
  const sessionId = `test_tool_session_${Date.now()}`;

  // Record a step into the default journal
  defaultJournal.recordStep({
    sessionId,
    stepIndex: 1,
    goal: 'Test tool pipeline execution',
    actionType: 'TOOL_CALL',
    toolName: 'file_view',
    toolOutput: 'Loaded 42 lines of code'
  });

  // Execute journal_add_note via registry
  const noteExec = await defaultToolRegistry.executeTool('journal_add_note', {
    sessionId,
    key: 'finding_1',
    content: 'All configuration parameters are valid',
    category: 'FACT'
  });
  assert.equal(noteExec.success, true);
  assert.equal(noteExec.result.key, 'finding_1');
  assert.equal(noteExec.result.category, 'FACT');

  // Execute journal_query via registry
  const queryExec = await defaultToolRegistry.executeTool('journal_query', {
    sessionId,
    query: 'pipeline'
  });
  assert.equal(queryExec.success, true);
  assert(Array.isArray(queryExec.result.results));
  assert.equal(queryExec.result.results.length, 1);
  assert.equal(queryExec.result.results[0].step_index, 1);
});

test('Phase 7 Tools: reasoning_checkpoint save, load, add_fact, fork and merge', async () => {
  const taskId = `test_reasoning_task_${Date.now()}`;

  // 1. Save checkpoint
  const saveExec = await defaultToolRegistry.executeTool('reasoning_checkpoint', {
    action: 'save',
    taskId,
    state: {
      stepIndex: 1,
      goal: 'Benchmark latency',
      activeHypothesis: 'Direct buffer access is 2x faster',
      verifiedFacts: ['Platform is x64']
    }
  });
  assert.equal(saveExec.success, true);
  assert.equal(saveExec.result.taskId, taskId);

  // 2. Add fact
  const factExec = await defaultToolRegistry.executeTool('reasoning_checkpoint', {
    action: 'add_fact',
    taskId,
    fact: 'SIMD instructions supported'
  });
  assert.equal(factExec.success, true);
  assert.equal(factExec.result.taskId, taskId);

  // 3. Fork branch
  const forkExec = await defaultToolRegistry.executeTool('reasoning_checkpoint', {
    action: 'fork_branch',
    taskId,
    branchName: 'speculative_branch'
  });
  assert.equal(forkExec.success, true);
  assert.equal(forkExec.result.branchName, 'speculative_branch');

  // 4. Merge branch
  const mergeExec = await defaultToolRegistry.executeTool('reasoning_checkpoint', {
    action: 'merge_branch',
    taskId,
    branchName: 'speculative_branch',
    conclusions: ['SIMD confirmed to yield 3x boost']
  });
  assert.equal(mergeExec.success, true);
  assert.equal(mergeExec.result.branchName, 'main');

  // 5. Load
  const loadExec = await defaultToolRegistry.executeTool('reasoning_checkpoint', {
    action: 'load',
    taskId
  });
  assert.equal(loadExec.success, true);
  assert(loadExec.result.verifiedFacts.includes('SIMD instructions supported'));
  assert(loadExec.result.verifiedFacts.includes('SIMD confirmed to yield 3x boost'));
});

test('Phase 7 Tools: compact_context executes heuristic compaction on history', async () => {
  const history = [
    { role: 'user', content: 'Inspect the project configuration' },
    { role: 'tool', toolName: 'fs_read', content: '{\n  "version": "1.0.0",\n  "name": "friday"\n}' },
    { role: 'assistant', content: 'Config inspected. Proceeding to tests.' }
  ];

  const compactExec = await defaultToolRegistry.executeTool('compact_context', {
    history,
    goal: 'Run health check',
    cwd: 'd:/testing/FRIDAY'
  });

  assert.equal(compactExec.success, true);
  assert.equal(compactExec.result.compacted, true);
  assert.equal(compactExec.result.anchors.goal, 'Run health check');
  assert(Array.isArray(compactExec.result.messages));
});

test('Phase 7 Tools: session_resume detect and prepare actions', async () => {
  const sessionId = `test_resume_session_${Date.now()}`;

  defaultJournal.recordStep({
    sessionId,
    stepIndex: 1,
    goal: 'Deploy service update',
    actionType: 'TOOL_CALL',
    toolName: 'run_cmd'
  });

  // Action detect
  const detectExec = await defaultToolRegistry.executeTool('session_resume', {
    action: 'detect'
  });
  assert.equal(detectExec.success, true);
  assert(Array.isArray(detectExec.result.interruptedSessions));
  const found = detectExec.result.interruptedSessions.find(s => s.sessionId === sessionId);
  assert(found !== undefined);

  // Action prepare
  const prepareExec = await defaultToolRegistry.executeTool('session_resume', {
    action: 'prepare',
    sessionId
  });
  assert.equal(prepareExec.success, true);
  assert.equal(prepareExec.result.resumable, true);
  assert.equal(prepareExec.result.sessionId, sessionId);
  assert.equal(prepareExec.result.resumeFromStepIndex, 2);
});
