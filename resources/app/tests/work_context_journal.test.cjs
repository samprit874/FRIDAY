/* ===========================================================================
 * FRIDAY 2.0 — Phase 7 Test Suite: Work Context Journal (Astra §18)
 * ========================================================================= */

'use strict';

process.env.FRIDAY_RUNTIME = 'v2';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  WorkContextJournal,
  JournalError
} = require('../agent/memory/work_context_journal.cjs');

test('WorkContextJournal: Initializes in-memory SQLite and records steps', () => {
  const journal = new WorkContextJournal({ dbPath: ':memory:' });

  const record = journal.recordStep({
    sessionId: 'sess_test_1',
    stepIndex: 1,
    goal: 'Investigating file structure',
    actionType: 'TOOL_CALL',
    toolName: 'fs_list',
    toolInput: { path: './src' }
  });

  assert.equal(record.stepIndex, 1);
  assert.equal(record.sessionId, 'sess_test_1');
  assert.equal(typeof record.stepId, 'string');

  // Query back step
  const steps = journal.querySteps('sess_test_1');
  assert.equal(steps.length, 1);
  assert.equal(steps[0].goal, 'Investigating file structure');
  assert.equal(steps[0].tool_name, 'fs_list');
  assert.deepEqual(JSON.parse(steps[0].tool_input), { path: './src' });

  journal.close();
});

test('WorkContextJournal: Records file mutations and queries timeline', () => {
  const journal = new WorkContextJournal({ dbPath: ':memory:' });

  journal.recordStep({
    sessionId: 'sess_test_2',
    stepIndex: 1,
    actionType: 'TOOL_CALL',
    toolName: 'apply_patch',
    toolInput: { file: 'index.js' }
  });

  // Log file mutation
  const mut = journal.recordFileMutation({
    sessionId: 'sess_test_2',
    stepIndex: 1,
    filePath: 'd:/project/src/index.js',
    action: 'MODIFY',
    beforeHash: 'aaa111',
    afterHash: 'bbb222',
    diffSummary: '+ 12 lines'
  });
  assert.equal(mut.action, 'MODIFY');
  assert.equal(mut.filePath, 'd:/project/src/index.js');

  const timeline = journal.getStructuredTimeline('sess_test_2');
  assert.equal(timeline.sessionId, 'sess_test_2');
  assert.equal(timeline.totalStepsRecorded, 1);
  assert.equal(timeline.fileMutations.length, 1);
  assert.equal(timeline.fileMutations[0].file, 'd:/project/src/index.js');
  assert.equal(timeline.fileMutations[0].action, 'MODIFY');

  journal.close();
});

test('WorkContextJournal: Note scratchpad works per session and category', () => {
  const journal = new WorkContextJournal({ dbPath: ':memory:' });

  journal.addNote('sess_test_3', 'jwt_token', 'Found JWT token in config.json', 'FACT');
  journal.addNote('sess_test_3', 'database_choice', 'Prefer SQLite WAL over JSON files', 'DECISION');

  const notes = journal.getNotes('sess_test_3');
  assert.equal(notes.length, 2);

  const facts = journal.getNotes('sess_test_3', 'FACT');
  assert.equal(facts.length, 1);
  assert.equal(facts[0].key, 'jwt_token');
  assert.equal(facts[0].content, 'Found JWT token in config.json');

  const decisions = journal.getNotes('sess_test_3', 'DECISION');
  assert.equal(decisions.length, 1);
  assert.equal(decisions[0].key, 'database_choice');

  journal.close();
});

test('WorkContextJournal: Search and timeline queries ("What happened 50 steps ago?")', () => {
  const journal = new WorkContextJournal({ dbPath: ':memory:' });

  // Record 15 steps
  for (let i = 1; i <= 15; i++) {
    journal.recordStep({
      sessionId: 'sess_test_4',
      stepIndex: i,
      goal: `Step goal #${i} regarding task progress`,
      actionType: 'TOOL_CALL',
      toolName: i % 2 === 0 ? 'run_command' : 'file_view',
      toolInput: { index: i },
      toolOutput: i === 7 ? 'database_connection_timeout error' : `Completed step ${i}`,
      error: i === 7 ? 'DatabaseTimeoutError: timed out' : null
    });
  }

  // Query steps range: step 5 to 10
  const rangeSteps = journal.querySteps('sess_test_4', {
    minStep: 5,
    maxStep: 10
  });
  assert.equal(rangeSteps.length, 6);
  assert.equal(rangeSteps[0].step_index, 5);
  assert.equal(rangeSteps[5].step_index, 10);

  // Search journal by keyword
  const searchResults = journal.searchJournal('sess_test_4', 'database_connection_timeout');
  assert.equal(searchResults.length, 1);
  assert.equal(searchResults[0].step_index, 7);
  assert(searchResults[0].error.includes('DatabaseTimeoutError'));

  // Timeline summary
  const timeline = journal.getStructuredTimeline('sess_test_4');
  assert.equal(timeline.totalStepsRecorded, 15);
  assert.equal(timeline.steps.length, 15);
  assert.equal(timeline.steps.filter(s => s.hasError).length, 1);

  journal.close();
});

test('WorkContextJournal: Sanitizes sensitive payloads before writing to journal', () => {
  const journal = new WorkContextJournal({ dbPath: ':memory:' });

  journal.recordStep({
    sessionId: 'sess_test_5',
    stepIndex: 1,
    actionType: 'TOOL_CALL',
    toolName: 'auth_login',
    toolInput: {
      user: 'admin',
      password: 'SuperSecretPassword123!',
      apiKey: 'AIzaSyA_secret_key_value'
    }
  });

  const steps = journal.querySteps('sess_test_5');
  assert.equal(steps.length, 1);
  const parsed = JSON.parse(steps[0].tool_input);
  assert.equal(parsed.user, 'admin');
  assert.equal(parsed.password, '[REDACTED]');
  assert.equal(parsed.apiKey, '[REDACTED]');

  journal.close();
});

test('WorkContextJournal: Rejects invalid parameters fail-closed', () => {
  const journal = new WorkContextJournal({ dbPath: ':memory:' });

  assert.throws(() => {
    journal.recordStep({});
  }, (err) => {
    assert(err instanceof JournalError);
    assert(err.message.includes('sessionId is required'));
    return true;
  });

  assert.throws(() => {
    journal.addNote(null, 'key', 'content');
  }, (err) => {
    assert(err instanceof JournalError);
    return true;
  });

  journal.close();
});
