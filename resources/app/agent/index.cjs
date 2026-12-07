/* ===========================================================================
 * FRIDAY 2.0 — Agent Runtime & Subsystems Core Module
 * ---------------------------------------------------------------------------
 * Central export surface for the autonomous agent runtime, supervisor,
 * Write-Ahead Log, World Model, Verification Guardrails, Memory & Skills,
 * and Multi-Agent Worker subsystems.
 *
 * Invariant (Master Contract §2):
 *   - The authoritative runtime activation rule is exact equality:
 *     process.env.FRIDAY_RUNTIME === 'v2'
 *   - Undefined, v1, V1, v3, V3, true, TRUE, auto, arbitrary values, and
 *     AGENT_RUNTIME alone MUST NOT activate V2.
 *   - Violations fail-closed with RuntimeIsolationError.
 *   - Zero side-effects or database connections on import.
 * ========================================================================= */

'use strict';

class RuntimeIsolationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'RuntimeIsolationError';
    this.code = 'ERR_RUNTIME_ISOLATION';
  }
}

// Exact runtime activation gate (Master Contract §2)
if (process.env.FRIDAY_RUNTIME !== 'v2') {
  throw new RuntimeIsolationError(
    `FRIDAY 2.0 Agent runtime requires exact process.env.FRIDAY_RUNTIME === 'v2'. Current value: '${process.env.FRIDAY_RUNTIME}'.`
  );
}

// Phase 1 & 2: State Machine, Events, Task & Context
const {
  TASK_STATES,
  TERMINAL_TASK_STATES,
  STEP_STATES,
  TERMINAL_STEP_STATES,
  TASK_TRANSITIONS,
  STEP_TRANSITIONS,
  IllegalStateTransitionError,
  isTerminalTaskState,
  isTerminalStepState,
  isValidTaskTransition,
  isValidStepTransition,
  validateTaskTransition,
  validateStepTransition
} = require('./runtime/task_state.cjs');

const {
  Task,
  TaskStep,
  MalformedTaskPayloadError
} = require('./runtime/task.cjs');

const {
  AGENT_EVENTS,
  AgentEventBus,
  defaultEventBus
} = require('./runtime/agent_events.cjs');

const {
  ExecutionContext
} = require('./runtime/execution_context.cjs');

const {
  OperationCancelledError,
  CancellationToken,
  CancellationTokenSource
} = require('./runtime/cancellation.cjs');

const {
  TaskManager,
  defaultTaskManager
} = require('./runtime/task_manager.cjs');

const {
  ExecutionGate,
  ExecutionGateSecurityError
} = require('./runtime/execution_gate.cjs');

// Policies
const {
  RISK_TIERS,
  TOOL_RISK_MAP,
  checkPathSafety,
  evaluateRisk
} = require('./policy/risk_policy.cjs');

const {
  RESOURCE_TYPES,
  CANONICAL_RESOURCE_ORDER,
  DeadlockPreventionError,
  UnauthorizedLeaseReleaseError,
  ResourceUnavailableError,
  ResourceLeaseManager,
  defaultLeaseManager
} = require('./policy/resource_leases.cjs');

const {
  EXECUTION_OUTCOMES,
  IDEMPOTENT_ACTIONS,
  AmbiguousExecutionError,
  isActionIdempotent,
  calculateBackoffMs,
  evaluateRetry,
  cancellableSleep
} = require('./policy/retry_policy.cjs');

// Phase 3: WAL & Crash Recovery
const {
  SCHEMA_VERSION,
  SCHEMA_DDL,
  TRIGGERS_DDL,
  UnsupportedSchemaVersionError,
  initSchema
} = require('./wal/wal_schema.cjs');

const {
  WALManager,
  PersistenceSecurityError,
  QuotaExceededError,
  safeSerializeAndRedact,
  MAX_PAYLOAD_BYTES,
  MAX_DATABASE_BYTES,
  MAX_ATTEMPTS_PER_STEP
} = require('./wal/wal_manager.cjs');

const {
  RecoveryCorruptionError,
  validateDatabaseSemantics,
  analyzeCrashState,
  executeAtomicRetryDecision,
  reconcileTasks
} = require('./wal/crash_recovery.cjs');

// Phase 4: World Model & Perception
const {
  EnvironmentState,
  UiaProvider,
  OcrProvider,
  Grounder,
  WorldModel,
  ElementNotFoundError,
  levenshteinDistance
} = require('./world/index.cjs');

// Phase 5: Verification & Guardrails
const {
  PostActionVerifier,
  VerificationFailureError,
  CircuitBreaker,
  CircuitBreakerTrippedError,
  SelfHealingEngine,
  UnrecoverableFaultError
} = require('./verification/index.cjs');

// Phase 6: Memory & Skills
const {
  EpisodicMemory,
  ProceduralMemory,
  MacroFastPath
} = require('./memory/index.cjs');

// Phase 7: Multi-Agent & Worker Threads
const {
  WorkerPool,
  PoolExhaustedError,
  SubagentCoordinator,
  SubagentDelegationError
} = require('./workers/index.cjs');

// Astra Phase 1: Dynamic Reasoning, Steering & Autonomous Loop
const {
  GeminiKeyPool,
  defaultGeminiPool,
  REASONING_TIERS,
  TASK_CLASSES,
  MODELS,
  MODEL_PROFILES,
  maskKey,
  isValidApiKey
} = require('./runtime/gemini_key_pool.cjs');

const {
  HybridModelRouter,
  defaultModelRouter,
  ROUTER_MODES,
  RISK_LEVELS
} = require('./runtime/hybrid_model_router.cjs');

const {
  SteeringMailbox,
  defaultSteeringMailbox,
  STEERING_TYPES
} = require('./runtime/steering_mailbox.cjs');

const {
  AsyncToolRegistry,
  defaultToolRegistry
} = require('./runtime/async_tool_registry.cjs');

const {
  AstraAgentLoop,
  createAgentLoop
} = require('./runtime/agent_loop.cjs');

// Astra Phase 2: Multimodal Perception & Computer-Use
const {
  VisualGrounder,
  defaultVisualGrounder
} = require('./world/visual_grounder.cjs');

const {
  VisualVerifier,
  defaultVisualVerifier
} = require('./verification/visual_verifier.cjs');

const {
  ComputerUseSuite,
  defaultComputerUseSuite
} = require('../services/computer_use_suite.cjs');

// Astra Phase 3: Research, File Intelligence & Execution Sandbox
const {
  WebResearcher,
  defaultWebResearcher
} = require('../services/web_researcher.cjs');

const {
  FileIntelligence,
  defaultFileIntelligence
} = require('../services/file_intelligence.cjs');

const {
  CodeInterpreter,
  defaultCodeInterpreter
} = require('../services/code_interpreter.cjs');

const {
  HostedShell,
  defaultHostedShell
} = require('../services/hosted_shell.cjs');

const {
  ApplyPatch,
  defaultApplyPatch
} = require('../services/apply_patch.cjs');

// Astra Phase 4: Integration Nervous System, Tool Search, MCP & Skills
const {
  SchemaEnforcer,
  SchemaValidationError,
  defaultSchemaEnforcer
} = require('./runtime/schema_enforcer.cjs');

const {
  McpClient,
  McpHub,
  McpError,
  defaultMcpHub
} = require('./runtime/mcp_client.cjs');

const {
  DynamicToolSearch,
  defaultToolSearch,
  CORE_TOOL_NAMES
} = require('./runtime/dynamic_tool_search.cjs');

const skillsEngine = require('../services/skills_engine.cjs');
const {
  SkillSynthesizer,
  defaultSkillSynthesizer
} = require('../services/skill_synthesizer.cjs');

// Astra Phase 5: Verification & Metacognition
const {
  ERROR_CLASSES,
  ErrorTaxonomyEngine,
  defaultErrorTaxonomy,
  SpeculativeRolloutEngine,
  defaultSpeculativeRollout,
  CheckpointBacktracker,
  defaultCheckpointBacktracker,
  MetacognitiveMonitor,
  defaultMetacognitiveMonitor,
  CrossModalVerifier,
  defaultCrossModalVerifier
} = require('./verification/index.cjs');

// Astra Phase 6: Multi-Agent Orchestration, Delegation & Handoffs
const {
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
} = require('./workers/index.cjs');

// Astra Phase 7: Persistent Work Context, Long-Running Memory & Stateful Recovery
const {
  WorkContextJournal,
  defaultJournal,
  JournalError,
  PersistentReasoningState,
  defaultReasoningState,
  ReasoningError,
  ContextCompactor,
  defaultContextCompactor,
  LongRunningMemoryStore,
  defaultLongRunningMemory,
  StatefulRecoveryManager,
  defaultRecoveryManager,
  RecoveryError
} = require('./memory/index.cjs');

// FRIDAY 2.0 Multi-Agent Architecture
const {
  TASK_PRIORITIES,
  ConcurrencyController,
  defaultConcurrencyController
} = require('./runtime/concurrency_controller.cjs');

const {
  AGENT_LIFECYCLE_STATES,
  SharedState,
  defaultSharedState
} = require('./runtime/shared_state.cjs');

const {
  LiveReplyRouter,
  defaultLiveReplyRouter
} = require('./runtime/live_reply_router.cjs');

const {
  TASK_NODE_STATES,
  TaskGraph
} = require('./orchestrator/task_graph.cjs');

const {
  ExecutiveOrchestrator,
  defaultExecutiveOrchestrator
} = require('./orchestrator/executive_orchestrator.cjs');

const { BaseSpecializedAgent } = require('./agents/base_specialized_agent.cjs');
const { BrowserAgent } = require('./agents/browser_agent.cjs');
const { CodingAgent } = require('./agents/coding_agent.cjs');
const { DiscordAgent } = require('./agents/discord_agent.cjs');
const { WindowsAgent } = require('./agents/windows_agent.cjs');
const { MediaAgent } = require('./agents/media_agent.cjs');
const { VisionAgent } = require('./agents/vision_agent.cjs');

module.exports = {
  // Isolation
  RuntimeIsolationError,

  // State Machine
  TASK_STATES,
  TERMINAL_TASK_STATES,
  STEP_STATES,
  TERMINAL_STEP_STATES,
  TASK_TRANSITIONS,
  STEP_TRANSITIONS,
  IllegalStateTransitionError,
  isTerminalTaskState,
  isTerminalStepState,
  isValidTaskTransition,
  isValidStepTransition,
  validateTaskTransition,
  validateStepTransition,

  // Task Entities
  Task,
  TaskStep,
  MalformedTaskPayloadError,

  // Events
  AGENT_EVENTS,
  AgentEventBus,
  defaultEventBus,

  // Context & Cancellation
  ExecutionContext,
  OperationCancelledError,
  CancellationToken,
  CancellationTokenSource,

  // Task Lifecycle & Concurrency
  TaskManager,
  defaultTaskManager,
  ExecutionGate,
  ExecutionGateSecurityError,

  // Risk Governance
  RISK_TIERS,
  TOOL_RISK_MAP,
  checkPathSafety,
  evaluateRisk,

  // Resource Leases & Deadlock Prevention
  RESOURCE_TYPES,
  CANONICAL_RESOURCE_ORDER,
  DeadlockPreventionError,
  UnauthorizedLeaseReleaseError,
  ResourceUnavailableError,
  ResourceLeaseManager,
  defaultLeaseManager,

  // Retry Policy & Ambiguity
  EXECUTION_OUTCOMES,
  IDEMPOTENT_ACTIONS,
  AmbiguousExecutionError,
  isActionIdempotent,
  calculateBackoffMs,
  evaluateRetry,
  cancellableSleep,

  // Phase 3: WAL & Crash Recovery
  SCHEMA_VERSION,
  SCHEMA_DDL,
  TRIGGERS_DDL,
  UnsupportedSchemaVersionError,
  initSchema,
  WALManager,
  PersistenceSecurityError,
  QuotaExceededError,
  safeSerializeAndRedact,
  MAX_PAYLOAD_BYTES,
  MAX_DATABASE_BYTES,
  MAX_ATTEMPTS_PER_STEP,
  RecoveryCorruptionError,
  validateDatabaseSemantics,
  analyzeCrashState,
  executeAtomicRetryDecision,
  reconcileTasks,

  // Phase 4: World Model & Perception
  EnvironmentState,
  UiaProvider,
  OcrProvider,
  Grounder,
  WorldModel,
  ElementNotFoundError,
  levenshteinDistance,

  // Phase 5: Verification & Guardrails
  PostActionVerifier,
  VerificationFailureError,
  CircuitBreaker,
  CircuitBreakerTrippedError,
  SelfHealingEngine,
  UnrecoverableFaultError,

  // Phase 6: Memory & Skills
  EpisodicMemory,
  ProceduralMemory,
  MacroFastPath,

  // Phase 7: Multi-Agent & Workers
  WorkerPool,
  PoolExhaustedError,
  SubagentCoordinator,
  SubagentDelegationError,

  // Astra Phase 1 Primitives
  GeminiKeyPool,
  defaultGeminiPool,
  REASONING_TIERS,
  TASK_CLASSES,
  MODELS,
  MODEL_PROFILES,
  maskKey,
  isValidApiKey,
  HybridModelRouter,
  defaultModelRouter,
  ROUTER_MODES,
  SteeringMailbox,
  defaultSteeringMailbox,
  STEERING_TYPES,
  AsyncToolRegistry,
  defaultToolRegistry,
  AstraAgentLoop,
  createAgentLoop,

  // Astra Phase 2 Primitives
  VisualGrounder,
  defaultVisualGrounder,
  VisualVerifier,
  defaultVisualVerifier,
  ComputerUseSuite,
  defaultComputerUseSuite,

  // Astra Phase 3 Primitives
  WebResearcher,
  defaultWebResearcher,
  FileIntelligence,
  defaultFileIntelligence,
  CodeInterpreter,
  defaultCodeInterpreter,
  HostedShell,
  defaultHostedShell,
  ApplyPatch,
  defaultApplyPatch,

  // Astra Phase 4 Primitives
  SchemaEnforcer,
  SchemaValidationError,
  defaultSchemaEnforcer,
  McpClient,
  McpHub,
  McpError,
  defaultMcpHub,
  DynamicToolSearch,
  defaultToolSearch,
  CORE_TOOL_NAMES,
  skillsEngine,
  SkillSynthesizer,
  defaultSkillSynthesizer,

  // Astra Phase 5 Primitives
  ERROR_CLASSES,
  ErrorTaxonomyEngine,
  defaultErrorTaxonomy,
  SpeculativeRolloutEngine,
  defaultSpeculativeRollout,
  CheckpointBacktracker,
  defaultCheckpointBacktracker,
  MetacognitiveMonitor,
  defaultMetacognitiveMonitor,
  CrossModalVerifier,
  defaultCrossModalVerifier,

  // Astra Phase 6 Primitives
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
  defaultOrchestrator,

  // Astra Phase 7 Primitives
  WorkContextJournal,
  defaultJournal,
  JournalError,
  PersistentReasoningState,
  defaultReasoningState,
  ReasoningError,
  ContextCompactor,
  defaultContextCompactor,
  LongRunningMemoryStore,
  defaultLongRunningMemory,
  StatefulRecoveryManager,
  defaultRecoveryManager,
  RecoveryError,

  // FRIDAY 2.0 Multi-Agent Architecture Exports
  TASK_PRIORITIES,
  ConcurrencyController,
  defaultConcurrencyController,
  AGENT_LIFECYCLE_STATES,
  SharedState,
  defaultSharedState,
  LiveReplyRouter,
  defaultLiveReplyRouter,
  TASK_NODE_STATES,
  TaskGraph,
  ExecutiveOrchestrator,
  defaultExecutiveOrchestrator,
  BaseSpecializedAgent,
  BrowserAgent,
  CodingAgent,
  DiscordAgent,
  WindowsAgent,
  MediaAgent,
  VisionAgent
};

