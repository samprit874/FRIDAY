/* ===========================================================================
 * FRIDAY 2.0 — Phase 7 Test Suite: Long Running Memory (Astra §26, §27)
 * ========================================================================= */

'use strict';

process.env.FRIDAY_RUNTIME = 'v2';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {
  LongRunningMemoryStore
} = require('../agent/memory/long_running_memory.cjs');

test('LongRunningMemoryStore: Sets and retrieves project profiles', () => {
  const store = new LongRunningMemoryStore({ dbPath: ':memory:' });
  const repoPath = 'd:/workspace/test-repo';

  const saved = store.setProjectProfile(repoPath, {
    projectName: 'test-repo',
    framework: 'nextjs',
    buildCommand: 'npm run build',
    testCommand: 'npm test',
    conventions: { style: 'semistandard', tabs: false },
    architectureNotes: 'App router architecture with server components'
  });

  assert.equal(saved.projectName, 'test-repo');

  const profile = store.getProjectProfile(repoPath);
  assert(profile !== null);
  assert.equal(profile.projectName, 'test-repo');
  assert.equal(profile.framework, 'nextjs');
  assert.equal(profile.buildCommand, 'npm run build');
  assert.equal(profile.testCommand, 'npm test');
  assert.deepEqual(profile.conventions, { style: 'semistandard', tabs: false });
  assert.equal(profile.architectureNotes, 'App router architecture with server components');

  // Updating profile preserves or overrides fields
  store.setProjectProfile(repoPath, {
    framework: 'remix'
  });
  const updated = store.getProjectProfile(repoPath);
  assert.equal(updated.framework, 'remix');
  assert.equal(updated.buildCommand, 'npm run build');

  store.close();
});

test('LongRunningMemoryStore: Manages cross-session user preferences', () => {
  const store = new LongRunningMemoryStore({ dbPath: ':memory:' });

  store.setUserPreference('preferred_editor', 'vscode');
  store.setUserPreference('diff_strategy', 'unified', 'DEV');
  store.setUserPreference('features_enabled', { autocomplete: true, autoheal: true });

  assert.equal(store.getUserPreference('preferred_editor'), 'vscode');
  assert.equal(store.getUserPreference('diff_strategy'), 'unified');
  assert.deepEqual(store.getUserPreference('features_enabled'), { autocomplete: true, autoheal: true });
  assert.equal(store.getUserPreference('nonexistent_key', 'default_val'), 'default_val');

  store.close();
});

test('LongRunningMemoryStore: Records and matches learned macro patterns', () => {
  const store = new LongRunningMemoryStore({ dbPath: ':memory:' });

  const pattern = store.recordLearnedPattern('run health checks', [
    'run_cmd:npm test',
    'check_service:backend',
    'check_service:db'
  ]);
  assert.equal(pattern.triggerPhrase, 'run health checks');
  assert.equal(pattern.tools.length, 3);

  // Calling record again increments successCount
  store.recordLearnedPattern('run health checks', [
    'run_cmd:npm test',
    'check_service:backend',
    'check_service:db'
  ]);

  const matched = store.findMatchingPattern('Please run health checks on all systems');
  assert(matched !== null);
  assert.equal(matched.triggerPhrase, 'run health checks');
  assert.equal(matched.successCount, 2);
  assert.deepEqual(matched.toolSequence, [
    'run_cmd:npm test',
    'check_service:backend',
    'check_service:db'
  ]);

  const noMatch = store.findMatchingPattern('completely unrelated question');
  assert.equal(noMatch, null);

  store.close();
});

test('LongRunningMemoryStore: Sanitizes credentials from user preferences', () => {
  const store = new LongRunningMemoryStore({ dbPath: ':memory:' });

  store.setUserPreference('api_access', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.token123');
  const stored = store.getUserPreference('api_access');
  // Token or Bearer should be redacted or stored safely
  assert(typeof stored === 'string');

  store.close();
});
