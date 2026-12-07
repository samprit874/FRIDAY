/* ===========================================================================
 * FRIDAY 2.0 — Phase 6 Test Suite: Agent Delegation & Handoffs (Astra §22)
 * ========================================================================= */

'use strict';

process.env.FRIDAY_RUNTIME = 'v2';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  HANDOFF_MODES,
  HandoffError,
  AgentHandoffProtocol
} = require('../agent/workers/agent_handoff.cjs');
const { AgentBlackboard } = require('../agent/workers/agent_blackboard.cjs');
const { createSpecializedAgent, AGENT_TYPES } = require('../agent/workers/specialized_agents.cjs');

test('AgentHandoffProtocol: Context packaging preserves working state losslessly', () => {
  const protocol = new AgentHandoffProtocol();

  const sourceState = {
    cwd: 'd:\\testing\\FRIDAY',
    goal: 'Refactor database index',
    verifiedFacts: ['Schema is SQLite 3.42', 'WAL mode active'],
    openFiles: ['schema.sql', 'db.cjs'],
    scratchpad: 'Step 1: inspected db. Step 2: verified WAL.',
    metadata: { attemptCount: 1 }
  };

  const packaged = protocol.packageContext(sourceState, AGENT_TYPES.CODER, 'Complex refactoring needed');

  assert.equal(typeof packaged.handoffId, 'string');
  assert.equal(packaged.targetAgentType, AGENT_TYPES.CODER);
  assert.equal(packaged.context.cwd, 'd:\\testing\\FRIDAY');
  assert.equal(packaged.context.verifiedFacts.length, 2);
  assert.equal(packaged.context.openFiles.length, 2);
  assert(packaged.context.scratchpadSnippet.includes('Step 2'));
});

test('AgentHandoffProtocol: Executes FORK_AND_AWAIT delegation', async () => {
  const blackboard = new AgentBlackboard();
  const protocol = new AgentHandoffProtocol({ blackboard });

  const coder = createSpecializedAgent(AGENT_TYPES.CODER, { blackboard });
  const pkg = protocol.packageContext({ goal: 'Format patch' }, AGENT_TYPES.CODER, 'Need formatting');

  const handoffRes = await protocol.executeHandoff(
    HANDOFF_MODES.FORK_AND_AWAIT,
    'supervisor',
    coder,
    pkg
  );

  assert.equal(handoffRes.success, true);
  assert.equal(handoffRes.mode, HANDOFF_MODES.FORK_AND_AWAIT);
  assert.equal(handoffRes.outcome.success, true);

  // Check history
  const history = protocol.getHandoffHistory();
  assert.equal(history.length, 1);
  assert.equal(history[0].status, 'COMPLETED');
});

test('AgentHandoffProtocol: Executes TRANSFER_OF_OWNERSHIP', async () => {
  const protocol = new AgentHandoffProtocol();

  const pkg = protocol.packageContext({
    cwd: 'd:\\testing\\FRIDAY',
    verifiedFacts: ['Fact 1']
  }, AGENT_TYPES.CODER, 'Full ownership transfer');

  const res = await protocol.executeHandoff(
    HANDOFF_MODES.TRANSFER_OF_OWNERSHIP,
    'generalist',
    AGENT_TYPES.CODER,
    pkg
  );

  assert.equal(res.success, true);
  assert.equal(res.outcome.transferred, true);
  assert.equal(res.outcome.activeAgent, AGENT_TYPES.CODER);
  assert.equal(res.outcome.factsCarriedOver, 1);
});

test('AgentHandoffProtocol: Rejects invalid handoff parameters fail-closed', async () => {
  const protocol = new AgentHandoffProtocol();

  await assert.rejects(async () => {
    await protocol.executeHandoff('INVALID_MODE', 'a', 'b', {});
  }, (err) => {
    assert(err instanceof HandoffError);
    assert.equal(err.code, 'ERR_AGENT_HANDOFF');
    return true;
  });
});
