/* ===========================================================================
 * FRIDAY 2.0 — Unit Test: Astra Apply Patch Engine (Astra §10)
 * ========================================================================= */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const os = require('os');

process.env.FRIDAY_RUNTIME = 'v2';

const { ApplyPatch } = require('../services/apply_patch.cjs');

test('ApplyPatch: applySearchReplace modifies file and creates backup', async () => {
  const patcher = new ApplyPatch({ logger: { log: () => {} } });
  const tmpFile = path.join(os.tmpdir(), `patch_test_${Date.now()}.txt`);

  fs.writeFileSync(tmpFile, 'Line 1\nTarget Old Line\nLine 3', 'utf8');

  try {
    const res = await patcher.applySearchReplace(tmpFile, 'Target Old Line', 'Replacement New Line');
    assert.equal(res.success, true);
    assert.ok(fs.existsSync(res.backupPath));

    const updated = fs.readFileSync(tmpFile, 'utf8');
    assert.equal(updated, 'Line 1\nReplacement New Line\nLine 3');

    // Clean up backup
    if (fs.existsSync(res.backupPath)) fs.unlinkSync(res.backupPath);
  } finally {
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
  }
});

test('ApplyPatch: Throws if target content is missing', async () => {
  const patcher = new ApplyPatch({ logger: { log: () => {} } });
  const tmpFile = path.join(os.tmpdir(), `patch_missing_${Date.now()}.txt`);
  fs.writeFileSync(tmpFile, 'Original Text', 'utf8');

  try {
    await assert.rejects(
      patcher.applySearchReplace(tmpFile, 'Nonexistent Text', 'New Text'),
      /Target content not found/
    );
  } finally {
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
  }
});

test('ApplyPatch: Automatically rolls back if patch breaks JSON syntax', async () => {
  const patcher = new ApplyPatch({ logger: { log: () => {} } });
  const tmpJson = path.join(os.tmpdir(), `patch_json_${Date.now()}.json`);
  const validJson = '{\n  "status": "ok",\n  "count": 1\n}';
  fs.writeFileSync(tmpJson, validJson, 'utf8');

  try {
    await assert.rejects(
      patcher.applySearchReplace(tmpJson, '"count": 1', '"count": INVALID_JSON_BREAK'),
      /Patch produced invalid JSON/
    );

    // Verify file was restored to original valid JSON
    const current = fs.readFileSync(tmpJson, 'utf8');
    assert.equal(current, validJson);
  } finally {
    if (fs.existsSync(tmpJson)) fs.unlinkSync(tmpJson);
  }
});

test('ApplyPatch: applyUnifiedDiff applies standard unified diff hunks', async () => {
  const patcher = new ApplyPatch({ logger: { log: () => {} } });
  const tmpFile = path.join(os.tmpdir(), `patch_diff_${Date.now()}.txt`);

  fs.writeFileSync(tmpFile, 'alpha\nbeta\ngamma\n', 'utf8');

  const diff = `--- a/file
+++ b/file
@@ -1,3 +1,3 @@
 alpha
-beta
+BETA_MODIFIED
 gamma
`;

  try {
    const res = await patcher.applyUnifiedDiff(tmpFile, diff);
    assert.equal(res.success, true);

    const updated = fs.readFileSync(tmpFile, 'utf8');
    assert.match(updated, /BETA_MODIFIED/);
    assert.doesNotMatch(updated, /^beta$/m);

    if (fs.existsSync(res.backupPath)) fs.unlinkSync(res.backupPath);
  } finally {
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
  }
});
