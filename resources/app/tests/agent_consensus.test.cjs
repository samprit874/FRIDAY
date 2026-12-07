/* ===========================================================================
 * FRIDAY 2.0 — Phase 6 Test Suite: Consensus, Voting & Synthesis (Astra §24)
 * ========================================================================= */

'use strict';

process.env.FRIDAY_RUNTIME = 'v2';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  CONSENSUS_STRATEGIES,
  ConsensusResolutionError,
  AgentConsensusEngine
} = require('../agent/workers/agent_consensus.cjs');

test('AgentConsensusEngine: Evaluates majority voting and supermajority check', () => {
  const engine = new AgentConsensusEngine();

  const votes = [
    { agent: 'agent_1', vote: 'APPROVE' },
    { agent: 'agent_2', vote: 'APPROVE' },
    { agent: 'agent_3', vote: 'REJECT' }
  ];

  const result = engine.majorityVote(votes);
  assert.equal(result.winner, 'APPROVE');
  assert.equal(result.voteCount, 2);
  assert.equal(result.totalVotes, 3);
  assert.equal(result.supermajorityMet, true); // 2/3 = 66.7%

  // Test failing supermajority
  const votesSplit = [
    { agent: 'agent_1', vote: 'APPROVE' },
    { agent: 'agent_2', vote: 'REJECT' }
  ];

  assert.throws(() => {
    engine.majorityVote(votesSplit, { requireSupermajority: true });
  }, (err) => {
    assert(err instanceof ConsensusResolutionError);
    assert.equal(err.code, 'ERR_CONSENSUS_RESOLUTION');
    return true;
  });
});

test('AgentConsensusEngine: Confidence-weighted arbitration selects highest weighted proposal', () => {
  const engine = new AgentConsensusEngine();

  const proposals = [
    { agent: 'generalist', proposal: 'Use simple regex', confidence: 0.9, weight: 1.0 },   // score: 0.9
    { agent: 'coder', proposal: 'Use AST parser', confidence: 0.8, weight: 2.0 },           // score: 1.6
    { agent: 'intern', proposal: 'Manual search', confidence: 0.95, weight: 0.5 }           // score: 0.475
  ];

  const arbitrated = engine.weightedArbitration(proposals);
  assert.equal(arbitrated.winningAgent, 'coder');
  assert.equal(arbitrated.winner, 'Use AST parser');
  assert.equal(arbitrated.winningScore, 1.6);
});

test('AgentConsensusEngine: Generative proposal synthesis produces unified plan', async () => {
  const engine = new AgentConsensusEngine();

  const topic = 'How to safely patch production SQLite schema';
  const proposals = [
    { agent: 'coder', proposal: 'Run ALTER TABLE with transaction barrier' },
    { agent: 'reviewer', proposal: 'Verify disk backup exists and validate checksum' }
  ];

  const res = await engine.synthesizeProposals(topic, proposals);
  assert.equal(res.strategy, CONSENSUS_STRATEGIES.GENERATIVE_SYNTHESIS);
  assert(typeof res.consensusVerdict === 'string');
  assert(Array.isArray(res.unifiedPlan));
  assert(res.unifiedPlan.length > 0);
});
