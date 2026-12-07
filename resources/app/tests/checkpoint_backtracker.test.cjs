'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const {
  CheckpointBacktracker,
  defaultCheckpointBacktracker
} = require('../agent/verification/checkpoint_backtracker.cjs');

test('CheckpointBacktracker: Creates checkpoints and retrieves latest', () => {
  const backtracker = new CheckpointBacktracker();
  const taskId = 'task_test_cp_1';

  const cp1 = backtracker.createCheckpoint(taskId, 'step_1_verified', {
    completedSteps: [{ tool: 'inspect_screen', success: true }]
  });

  assert.ok(cp1.id);
  assert.equal(cp1.completedStepsCount, 1);

  const cp2 = backtracker.createCheckpoint(taskId, 'step_2_verified', {
    completedSteps: [{ tool: 'inspect_screen' }, { tool: 'smart_click' }]
  });

  assert.equal(cp2.completedStepsCount, 2);
  const latest = backtracker.getLatestCheckpoint(taskId);
  assert.equal(latest.id, cp2.id);

  backtracker.cleanupTask(taskId);
  assert.equal(backtracker.listCheckpoints(taskId).length, 0);
});

test('CheckpointBacktracker: Backtracks and restores file backups', () => {
  const backtracker = new CheckpointBacktracker();
  const taskId = 'task_test_rollback';
  const tempDir = path.join(os.tmpdir(), `friday_cp_test_${Date.now()}`);
  fs.mkdirSync(tempDir, { recursive: true });

  const targetFile = path.join(tempDir, 'config.json');
  const backupFile = path.join(tempDir, 'config.json.bak');

  try {
    // Initial file state
    fs.writeFileSync(targetFile, JSON.stringify({ version: '1.0' }));
    // Backup created before risky edit
    fs.writeFileSync(backupFile, JSON.stringify({ version: '1.0' }));

    const cp = backtracker.createCheckpoint(taskId, 'pre_edit', {
      completedSteps: [{ tool: 'step1' }],
      fileBackups: [backupFile]
    });

    // Risky edit damages target file
    fs.writeFileSync(targetFile, 'CORRUPTED SYNTAX {{{{');

    // Backtrack to checkpoint
    const rollback = backtracker.backtrack(taskId, cp.id, 'apply_patch:config.json');

    assert.equal(rollback.success, true);
    assert.equal(rollback.restoredStepsCount, 1);
    assert.ok(rollback.restoredFiles.includes(targetFile));

    // Target file content must be restored to original
    const restoredContent = JSON.parse(fs.readFileSync(targetFile, 'utf8'));
    assert.equal(restoredContent.version, '1.0');

    // Failed branch must now be pruned
    assert.equal(backtracker.isBranchPruned(taskId, 'apply_patch:config.json'), true);
    assert.equal(backtracker.isBranchPruned(taskId, 'other_tool'), false);

  } finally {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
    backtracker.cleanupTask(taskId);
  }
});
