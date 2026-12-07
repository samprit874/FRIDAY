/* ===========================================================================
 * FRIDAY 2.0 — Phase 7 Test Suite: Persistent Reasoning State (Astra §19)
 * ========================================================================= */

'use strict';

process.env.FRIDAY_RUNTIME = 'v2';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  PersistentReasoningState,
  ReasoningError
} = require('../agent/memory/persistent_reasoning.cjs');

test('PersistentReasoningState: Saves and loads reasoning checkpoints', () => {
  const rs = new PersistentReasoningState({ dbPath: ':memory:' });

  const res = rs.saveCheckpoint('task_reason_1', {
    stepIndex: 1,
    goal: 'Migrate database to SQLite',
    activeHypothesis: 'node:sqlite is faster than better-sqlite3 for standard queries',
    verifiedFacts: ['Node.js runtime version is v24.16.0', 'node:sqlite is builtin'],
    pendingQuestions: ['Does node:sqlite support transactions with RETURNING clause?'],
    resolvedConstraints: ['Must use zero external npm binaries']
  });

  assert.equal(res.taskId, 'task_reason_1');
  assert.equal(res.stepIndex, 1);
  assert.equal(res.branchName, 'main');

  const loaded = rs.loadLatestCheckpoint('task_reason_1');
  assert(loaded !== null);
  assert.equal(loaded.goal, 'Migrate database to SQLite');
  assert.equal(loaded.activeHypothesis, 'node:sqlite is faster than better-sqlite3 for standard queries');
  assert.equal(loaded.verifiedFacts.length, 2);
  assert.equal(loaded.verifiedFacts[0], 'Node.js runtime version is v24.16.0');
  assert.equal(loaded.pendingQuestions[0], 'Does node:sqlite support transactions with RETURNING clause?');
  assert.equal(loaded.resolvedConstraints[0], 'Must use zero external npm binaries');

  rs.close();
});

test('PersistentReasoningState: Appends verified facts monotonically', () => {
  const rs = new PersistentReasoningState({ dbPath: ':memory:' });

  rs.saveCheckpoint('task_reason_2', {
    stepIndex: 1,
    goal: 'Analyze network latency',
    verifiedFacts: ['Server IP is 127.0.0.1']
  });

  rs.addVerifiedFact('task_reason_2', 'Port 8080 is listening');
  rs.addVerifiedFact('task_reason_2', 'Firewall rules permit inbound TCP');

  const latest = rs.loadLatestCheckpoint('task_reason_2');
  assert.equal(latest.verifiedFacts.length, 3);
  assert(latest.verifiedFacts.includes('Server IP is 127.0.0.1'));
  assert(latest.verifiedFacts.includes('Port 8080 is listening'));
  assert(latest.verifiedFacts.includes('Firewall rules permit inbound TCP'));

  // Duplicate facts should not duplicate
  rs.addVerifiedFact('task_reason_2', 'Port 8080 is listening');
  const deduplicated = rs.loadLatestCheckpoint('task_reason_2');
  assert.equal(deduplicated.verifiedFacts.length, 3);

  rs.close();
});

test('PersistentReasoningState: Forks exploratory reasoning branch and merges back', () => {
  const rs = new PersistentReasoningState({ dbPath: ':memory:' });

  // Main branch seed
  rs.saveCheckpoint('task_reason_3', {
    stepIndex: 1,
    goal: 'Optimize data processing throughput',
    verifiedFacts: ['Current bottleneck is JSON parsing'],
    resolvedConstraints: ['Memory must stay under 500MB']
  });

  // Fork branch: explore_worker_threads
  const forked = rs.forkBranch('task_reason_3', 'explore_workers', 'Using Worker threads will eliminate UI lag');
  assert.equal(forked.branchName, 'explore_workers');

  // Verify branch inherits parent facts
  const branchCheckpoint = rs.loadLatestCheckpoint('task_reason_3', 'explore_workers');
  assert.equal(branchCheckpoint.verifiedFacts.length, 1);
  assert.equal(branchCheckpoint.activeHypothesis, 'Using Worker threads will eliminate UI lag');

  // Add discovery to branch
  rs.addVerifiedFact('task_reason_3', 'Worker threads reduced UI frame drops by 85%', 'explore_workers');

  // Merge branch back to main with conclusions
  const mergeResult = rs.mergeBranch('task_reason_3', 'explore_workers', [
    'Workers provide sufficient offload benefit despite message copying overhead'
  ]);
  assert.equal(mergeResult.branchName, 'main');

  // Main should now contain both the branch facts and the conclusion
  const mainAfterMerge = rs.loadLatestCheckpoint('task_reason_3', 'main');
  assert.equal(mainAfterMerge.verifiedFacts.length, 3);
  assert(mainAfterMerge.verifiedFacts.includes('Current bottleneck is JSON parsing'));
  assert(mainAfterMerge.verifiedFacts.includes('Worker threads reduced UI frame drops by 85%'));
  assert(mainAfterMerge.verifiedFacts.includes('Workers provide sufficient offload benefit despite message copying overhead'));
  assert.equal(mainAfterMerge.metadata.mergedFromBranch, 'explore_workers');

  rs.close();
});

test('PersistentReasoningState: Rejects invalid parameters fail-closed', () => {
  const rs = new PersistentReasoningState({ dbPath: ':memory:' });

  assert.throws(() => {
    rs.saveCheckpoint(null, {});
  }, (err) => {
    assert(err instanceof ReasoningError);
    assert(err.message.includes('taskId is required'));
    return true;
  });

  assert.throws(() => {
    rs.forkBranch(null, 'test');
  }, (err) => {
    assert(err instanceof ReasoningError);
    return true;
  });

  assert.throws(() => {
    rs.mergeBranch('task_1', null);
  }, (err) => {
    assert(err instanceof ReasoningError);
    return true;
  });

  rs.close();
});
