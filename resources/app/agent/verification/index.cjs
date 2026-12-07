/* ===========================================================================
 * FRIDAY 2.0 — Verification, Metacognition & Guardrails Export Surface
 * ========================================================================= */

'use strict';

const { PostActionVerifier, VerificationFailureError } = require('./post_action_verifier.cjs');
const { CircuitBreaker, CircuitBreakerTrippedError } = require('./circuit_breaker.cjs');
const { SelfHealingEngine, UnrecoverableFaultError } = require('./self_healing.cjs');
const { VisualVerifier, defaultVisualVerifier } = require('./visual_verifier.cjs');

// Astra Phase 5: Verification & Metacognition
const { ERROR_CLASSES, ErrorTaxonomyEngine, defaultErrorTaxonomy } = require('./error_taxonomy.cjs');
const { SpeculativeRolloutEngine, defaultSpeculativeRollout } = require('./speculative_rollout.cjs');
const { CheckpointBacktracker, defaultCheckpointBacktracker } = require('./checkpoint_backtracker.cjs');
const { MetacognitiveMonitor, defaultMetacognitiveMonitor } = require('./metacognitive_monitor.cjs');
const { CrossModalVerifier, defaultCrossModalVerifier } = require('./cross_modal_verifier.cjs');

module.exports = {
  // Baseline V2 Verification
  PostActionVerifier,
  VerificationFailureError,
  CircuitBreaker,
  CircuitBreakerTrippedError,
  SelfHealingEngine,
  UnrecoverableFaultError,

  // Astra Visual Verifier
  VisualVerifier,
  defaultVisualVerifier,

  // Astra Phase 5 Metacognition & Verification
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
};
