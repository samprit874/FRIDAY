'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const {
  CrossModalVerifier,
  defaultCrossModalVerifier
} = require('../agent/verification/cross_modal_verifier.cjs');

test('CrossModalVerifier: Programmatic shell command exit code verification', async () => {
  const verifier = new CrossModalVerifier();

  // Successful exit code 0
  const successRes = await verifier.verify({
    action: 'shell_command',
    toolResult: { success: true, result: { exitCode: 0, stdout: 'OK' } }
  });
  assert.equal(successRes.verified, true);
  assert.equal(successRes.modality, 'PROGRAMMATIC');
  assert.ok(successRes.confidence >= 0.9);

  // Failed exit code 1
  const failRes = await verifier.verify({
    action: 'shell_command',
    toolResult: { success: true, result: { exitCode: 1, stderr: 'Error' } }
  });
  assert.equal(failRes.verified, false);
});

test('CrossModalVerifier: Programmatic filesystem patch verification', async () => {
  const verifier = new CrossModalVerifier();
  const tempFile = path.join(os.tmpdir(), `test_verify_file_${Date.now()}.txt`);
  fs.writeFileSync(tempFile, 'patched content');

  try {
    const res = await verifier.verify({
      action: 'apply_patch',
      toolParams: { filePath: tempFile },
      toolResult: { success: true }
    });

    assert.equal(res.verified, true);
    assert.equal(res.modality, 'PROGRAMMATIC');
  } finally {
    try { fs.unlinkSync(tempFile); } catch {}
  }
});

test('CrossModalVerifier: Text query results verification', async () => {
  const verifier = new CrossModalVerifier();

  // Valid search results
  const searchRes = await verifier.verify({
    action: 'search_files',
    expectedOutcome: 'Found matching lines',
    toolResult: { success: true, result: [{ file: 'test.js', line: 5 }] }
  });
  assert.equal(searchRes.verified, true);
  assert.equal(searchRes.modality, 'TEXT');

  // Empty search results when expecting matches
  const emptyRes = await verifier.verify({
    action: 'search_files',
    expectedOutcome: 'Found matching lines',
    toolResult: { success: true, result: [] }
  });
  assert.equal(emptyRes.verified, false);
});

test('CrossModalVerifier: Multimodal visual verification integration', async () => {
  const mockVisual = {
    verifyStateChange: async (opts) => ({
      verified: true,
      confidence: 0.95,
      method: 'GEMINI_VISION',
      notes: 'Play button visually transitioned to Pause state'
    })
  };

  const verifier = new CrossModalVerifier({ visualVerifier: mockVisual });
  const result = await verifier.verify({
    action: 'smart_click',
    expectedOutcome: 'Play button changes to Pause',
    toolResult: { success: true }
  });

  assert.equal(result.verified, true);
  assert.equal(result.modality, 'VISUAL');
  assert.equal(result.confidence, 0.95);
  assert.match(result.notes, /Play button visually transitioned/);
});
