/* ===========================================================================
 * FRIDAY 2.0 — Memory & Skills Export Surface
 * ========================================================================= */

'use strict';

const { EpisodicMemory, PersistenceSecurityError } = require('./episodic_memory.cjs');
const { ProceduralMemory } = require('./procedural_memory.cjs');
const { MacroFastPath, MissingMacroExecutorError } = require('./macro_fast_path.cjs');

// Phase 7: Persistent Work Context & Stateful Recovery
const { WorkContextJournal, defaultJournal, JournalError } = require('./work_context_journal.cjs');
const { PersistentReasoningState, defaultReasoningState, ReasoningError } = require('./persistent_reasoning.cjs');
const { ContextCompactor, defaultContextCompactor } = require('./context_compactor.cjs');
const { LongRunningMemoryStore, defaultLongRunningMemory } = require('./long_running_memory.cjs');
const { StatefulRecoveryManager, defaultRecoveryManager, RecoveryError } = require('./stateful_recovery.cjs');

module.exports = {
  EpisodicMemory,
  PersistenceSecurityError,
  ProceduralMemory,
  MacroFastPath,
  MissingMacroExecutorError,

  // Phase 7 Exports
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
};
