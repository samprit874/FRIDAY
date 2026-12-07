/* ===========================================================================
 * FRIDAY 2.0 — Phase 6 Test Suite: Shared Blackboard & Event Bus (Astra §25)
 * ========================================================================= */

'use strict';

process.env.FRIDAY_RUNTIME = 'v2';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  AgentBlackboard,
  BlackboardConflictError,
  BlackboardTimeoutError
} = require('../agent/workers/agent_blackboard.cjs');

test('AgentBlackboard: Monotonic versioning and namespace isolation', () => {
  const bb = new AgentBlackboard();

  const res1 = bb.set('target_port', 8080, { namespace: 'network', author: 'agent_a' });
  assert.equal(res1.version, 1);
  assert.equal(bb.get('target_port', 'network'), 8080);
  assert.equal(bb.get('target_port', 'global'), undefined);

  const res2 = bb.set('target_port', 9090, { namespace: 'network', author: 'agent_b' });
  assert.equal(res2.version, 2);
  assert.equal(bb.get('target_port', 'network'), 9090);

  const record = bb.getRecord('target_port', 'network');
  assert.equal(record.author, 'agent_b');
  assert.equal(record.version, 2);
});

test('AgentBlackboard: Atomic CAS prevents concurrent overwrites', () => {
  const bb = new AgentBlackboard();
  bb.set('counter', 10, { namespace: 'shared' });

  // Successful CAS with current version 1
  const update1 = bb.compareAndSwap('counter', 1, 11, { namespace: 'shared', author: 'worker_1' });
  assert.equal(update1.version, 2);
  assert.equal(bb.get('counter', 'shared'), 11);

  // Conflicting CAS: expecting version 1 when version is now 2
  assert.throws(() => {
    bb.compareAndSwap('counter', 1, 999, { namespace: 'shared', author: 'worker_2' });
  }, (err) => {
    assert(err instanceof BlackboardConflictError);
    assert.equal(err.code, 'ERR_BLACKBOARD_CONFLICT');
    assert.equal(err.details.expectedVersion, 1);
    assert.equal(err.details.currentVersion, 2);
    return true;
  });

  assert.equal(bb.get('counter', 'shared'), 11);
});

test('AgentBlackboard: waitForKey asynchronously resolves when key is set', async () => {
  const bb = new AgentBlackboard();

  const promise = bb.waitForKey('auth_token', 2000, 'auth');

  // Trigger set asynchronously
  setTimeout(() => {
    bb.set('auth_token', 'jwt_secret_token_123', { namespace: 'auth' });
  }, 50);

  const val = await promise;
  assert.equal(val, 'jwt_secret_token_123');
});

test('AgentBlackboard: waitForKey rejects with BlackboardTimeoutError on expiry', async () => {
  const bb = new AgentBlackboard();

  await assert.rejects(
    async () => {
      await bb.waitForKey('never_set_key', 50, 'global');
    },
    (err) => {
      assert(err instanceof BlackboardTimeoutError);
      assert.equal(err.code, 'ERR_BLACKBOARD_TIMEOUT');
      return true;
    }
  );
});

test('AgentBlackboard: Publishes and queries structured artifacts', () => {
  const bb = new AgentBlackboard();

  const art1 = bb.publishArtifact('report.txt', 'Analysis results', 'doc', { author: 'researcher' });
  const art2 = bb.publishArtifact('diff.patch', '--- a\n+++ b', 'diff', { author: 'coder' });

  assert.equal(typeof art1.id, 'string');
  assert.equal(typeof art2.id, 'string');

  const diffs = bb.queryArtifacts({ type: 'diff' });
  assert.equal(diffs.length, 1);
  assert.equal(diffs[0].name, 'diff.patch');

  const all = bb.queryArtifacts();
  assert.equal(all.length, 2);
});
