/* ===========================================================================
 * FRIDAY 2.0 — Verification & Metacognition: Checkpoint Backtracker & Rollback
 * ---------------------------------------------------------------------------
 * Implements Astra §18:
 *   - State Checkpointing: Captures verified execution snapshots (completed steps,
 *     filesystem backups, active windows, and environment contexts).
 *   - Autonomous Backtracking: When consecutive failures occur or dead ends are hit,
 *     rewinds agent scratchpad to the last known-good checkpoint.
 *   - Safe Rollback: Restores .bak backups for any damaged files.
 *   - Branch Pruning: Marks failed paths as pruned to prevent circular repetition.
 * ========================================================================= */

'use strict';

const fs = require('fs');
const path = require('path');

class CheckpointBacktracker {
  constructor() {
    /** @type {Map<string, Array<object>>} taskId -> Array of checkpoints */
    this.checkpoints = new Map();
    /** @type {Map<string, Set<string>>} taskId -> Set of pruned action signatures */
    this.prunedBranches = new Map();
  }

  /**
   * Captures a state checkpoint for a task.
   *
   * @param {string} taskId
   * @param {string} name - Checkpoint name (e.g. "step_2_verified")
   * @param {object} state - Snapshot data (completedSteps, scratchpad, fileBackups, cwd)
   * @returns {object} Created checkpoint
   */
  createCheckpoint(taskId, name, state = {}) {
    if (!taskId) throw new TypeError('taskId is required to create a checkpoint.');

    if (!this.checkpoints.has(taskId)) {
      this.checkpoints.set(taskId, []);
    }

    const checkpoint = {
      id: `${taskId}_cp_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      name: name || 'milestone',
      timestamp: Date.now(),
      completedStepsCount: (state.completedSteps || []).length,
      completedStepsSnapshot: JSON.parse(JSON.stringify(state.completedSteps || [])),
      activeGoal: state.activeGoal || '',
      fileBackups: Array.isArray(state.fileBackups) ? [...state.fileBackups] : [],
      metadata: state.metadata || {}
    };

    this.checkpoints.get(taskId).push(checkpoint);
    return checkpoint;
  }

  /**
   * Retrieves the most recent checkpoint for a task.
   */
  getLatestCheckpoint(taskId) {
    const list = this.checkpoints.get(taskId);
    if (!list || list.length === 0) return null;
    return list[list.length - 1];
  }

  /**
   * Lists all checkpoints for a task.
   */
  listCheckpoints(taskId) {
    return this.checkpoints.get(taskId) || [];
  }

  /**
   * Backtracks to a specific checkpoint (or the most recent known-good checkpoint).
   * Restores file backups and prunes the failed branch.
   *
   * @param {string} taskId
   * @param {string} [checkpointId] - Optional specific checkpoint ID to revert to
   * @param {string} [failedActionSignature] - Signature of the failed action to prune
   * @returns {object} Rollback result
   */
  backtrack(taskId, checkpointId = null, failedActionSignature = null) {
    const list = this.checkpoints.get(taskId);
    if (!list || list.length === 0) {
      return {
        success: false,
        error: `No checkpoints available for task '${taskId}' to backtrack.`
      };
    }

    let targetCheckpoint = null;
    let targetIndex = -1;

    if (checkpointId) {
      targetIndex = list.findIndex(c => c.id === checkpointId);
      if (targetIndex !== -1) {
        targetCheckpoint = list[targetIndex];
      }
    } else {
      targetIndex = list.length - 1;
      targetCheckpoint = list[targetIndex];
    }

    if (!targetCheckpoint) {
      return {
        success: false,
        error: `Checkpoint '${checkpointId}' not found.`
      };
    }

    // Restore any modified files that have backups
    const restoredFiles = [];
    if (Array.isArray(targetCheckpoint.fileBackups)) {
      for (const backupPath of targetCheckpoint.fileBackups) {
        if (fs.existsSync(backupPath) && backupPath.endsWith('.bak')) {
          const originalPath = backupPath.slice(0, -4);
          try {
            fs.copyFileSync(backupPath, originalPath);
            restoredFiles.push(originalPath);
          } catch (err) {
            console.warn(`[CheckpointBacktracker] Failed to restore backup '${backupPath}':`, err.message);
          }
        }
      }
    }

    // Prune the failed branch so the agent doesn't repeat it
    if (failedActionSignature) {
      this.pruneBranch(taskId, failedActionSignature);
    }

    // Remove any checkpoints that were created after the target checkpoint
    this.checkpoints.set(taskId, list.slice(0, targetIndex + 1));

    return {
      success: true,
      checkpoint: targetCheckpoint,
      restoredStepsCount: targetCheckpoint.completedStepsCount,
      restoredSteps: targetCheckpoint.completedStepsSnapshot,
      restoredFiles
    };
  }

  /**
   * Prunes a failed action branch to avoid circular retry.
   */
  pruneBranch(taskId, actionSignature) {
    if (!taskId || !actionSignature) return;
    if (!this.prunedBranches.has(taskId)) {
      this.prunedBranches.set(taskId, new Set());
    }
    this.prunedBranches.get(taskId).add(String(actionSignature).toLowerCase());
  }

  /**
   * Checks if an action branch has been pruned for a task.
   */
  isBranchPruned(taskId, actionSignature) {
    if (!taskId || !actionSignature) return false;
    const branches = this.prunedBranches.get(taskId);
    return branches ? branches.has(String(actionSignature).toLowerCase()) : false;
  }

  /**
   * Cleans up checkpoint state when a task completes.
   */
  cleanupTask(taskId) {
    this.checkpoints.delete(taskId);
    this.prunedBranches.delete(taskId);
  }
}

const defaultCheckpointBacktracker = new CheckpointBacktracker();

module.exports = {
  CheckpointBacktracker,
  defaultCheckpointBacktracker
};
