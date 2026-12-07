/* ===========================================================================
 * FRIDAY 2.0 — Multi-Agent & Workers Export Surface
 * ========================================================================= */

'use strict';

const { WorkerPool, PoolExhaustedError } = require('./worker_pool.cjs');
const { SubagentCoordinator, SubagentDelegationError } = require('./subagent_coordinator.cjs');
const {
  AgentBlackboard,
  defaultBlackboard,
  BlackboardConflictError,
  BlackboardTimeoutError
} = require('./agent_blackboard.cjs');
const {
  AGENT_TYPES,
  SPECIALIZED_PROFILES,
  SpecializedAgent,
  createSpecializedAgent
} = require('./specialized_agents.cjs');
const {
  HANDOFF_MODES,
  HandoffError,
  AgentHandoffProtocol,
  defaultHandoffProtocol
} = require('./agent_handoff.cjs');
const {
  CONSENSUS_STRATEGIES,
  ConsensusResolutionError,
  AgentConsensusEngine,
  defaultConsensusEngine
} = require('./agent_consensus.cjs');
const {
  OrchestratorCycleError,
  OrchestratorExecutionError,
  AgentOrchestrator,
  defaultOrchestrator
} = require('./orchestrator.cjs');

module.exports = {
  // Worker Threads & Delegation
  WorkerPool,
  PoolExhaustedError,
  SubagentCoordinator,
  SubagentDelegationError,

  // Astra Multi-Agent Engine
  AgentBlackboard,
  defaultBlackboard,
  BlackboardConflictError,
  BlackboardTimeoutError,

  AGENT_TYPES,
  SPECIALIZED_PROFILES,
  SpecializedAgent,
  createSpecializedAgent,

  HANDOFF_MODES,
  HandoffError,
  AgentHandoffProtocol,
  defaultHandoffProtocol,

  CONSENSUS_STRATEGIES,
  ConsensusResolutionError,
  AgentConsensusEngine,
  defaultConsensusEngine,

  OrchestratorCycleError,
  OrchestratorExecutionError,
  AgentOrchestrator,
  defaultOrchestrator
};

