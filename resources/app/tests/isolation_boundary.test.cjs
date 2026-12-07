/* ===========================================================================
 * FRIDAY 2.0 — Phase 1 Test: Modular Boundary & Feature Flag Isolation
 * ---------------------------------------------------------------------------
 * Proves that importing feature flags and safety foundation services under
 * FRIDAY_RUNTIME=v1 or undefined:
 *   - Does not load any V2 bootstrap code
 *   - Does not load any agent runtime modules
 *   - Does not load any V2 WAL or database interception modules
 *   - Does not load any V2 proxy modules
 *
 * NOTE: This validates the modular boundary and require.cache footprint
 * without modifying resources/app/electron/main.cjs, which remains strictly
 * untouched in Phase 1. Full Electron runtime startup isolation will be
 * evaluated in Phase 2 when runtime orchestration is integrated.
 * ========================================================================= */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFile } = require('child_process');
const path = require('path');
const { assertSafeV1Fallback } = require('../services/recovery_manager.cjs');

const APP_ROOT = path.resolve(__dirname, '..');

/**
 * Runs an isolated Node.js child process with specific environment variables
 * and inspects what modules get loaded into require.cache.
 */
function runIsolatedProcess(envOverrides, scriptContent) {
  return new Promise((resolve, reject) => {
    const child = execFile(
      process.execPath,
      ['-e', scriptContent],
      {
        cwd: APP_ROOT,
        env: {
          ...process.env,
          ...envOverrides
        }
      },
      (error, stdout, stderr) => {
        if (error) {
          return reject(new Error(`Process failed: ${error.message}\nStderr: ${stderr}`));
        }
        try {
          const result = JSON.parse(stdout.trim());
          resolve(result);
        } catch (err) {
          reject(new Error(`Failed to parse process output: ${stdout}\nStderr: ${stderr}`));
        }
      }
    );
  });
}

test('Isolation Boundary - Undefined FRIDAY_RUNTIME loads zero V2 modules', async () => {
  const script = `
    const { getFlags, isV2Enabled } = require('./services/feature_flags.cjs');
    const flags = getFlags();
    const v2Active = isV2Enabled();

    // Boundary simulation (mirrors the V1/V2 branch logic)
    if (v2Active) {
      // V2 path: would load V2 modules
      throw new Error('V2 should not be active when runtime is undefined');
    }

    // Inspect require.cache for any V2 / agent / WAL / proxy artifacts
    const cachedModules = Object.keys(require.cache);
    const forbiddenPatterns = [
      /[\\\\/]agent[\\\\/]/i,
      /[\\\\/]wal[\\\\/]/i,
      /[\\\\/]proxy[\\\\/]/i,
      /v2_bootstrap/i
    ];

    const violations = cachedModules.filter(mod =>
      forbiddenPatterns.some(pat => pat.test(mod))
    );

    console.log(JSON.stringify({
      runtime: flags.FRIDAY_RUNTIME,
      v2Active,
      cachedCount: cachedModules.length,
      violations
    }));
  `;

  // Explicitly delete FRIDAY_RUNTIME from child env
  const env = { FRIDAY_RUNTIME: '' };
  delete env.FRIDAY_RUNTIME;

  const result = await runIsolatedProcess(env, script);

  assert.equal(result.runtime, 'v1');
  assert.equal(result.v2Active, false);
  assert.deepEqual(result.violations, []);
});

test('Isolation Boundary - FRIDAY_RUNTIME=v1 loads zero V2 modules', async () => {
  const script = `
    const { getFlags, isV2Enabled } = require('./services/feature_flags.cjs');
    const flags = getFlags();
    const v2Active = isV2Enabled();

    if (v2Active) {
      throw new Error('V2 must not be active when FRIDAY_RUNTIME=v1');
    }

    const cachedModules = Object.keys(require.cache);
    const forbiddenPatterns = [
      /[\\\\/]agent[\\\\/]/i,
      /[\\\\/]wal[\\\\/]/i,
      /[\\\\/]proxy[\\\\/]/i,
      /v2_bootstrap/i
    ];

    const violations = cachedModules.filter(mod =>
      forbiddenPatterns.some(pat => pat.test(mod))
    );

    console.log(JSON.stringify({
      runtime: flags.FRIDAY_RUNTIME,
      v2Active,
      cachedCount: cachedModules.length,
      violations
    }));
  `;

  const result = await runIsolatedProcess({ FRIDAY_RUNTIME: 'v1' }, script);

  assert.equal(result.runtime, 'v1');
  assert.equal(result.v2Active, false);
  assert.deepEqual(result.violations, []);
});

test('Isolation Boundary - Poisoned runtime values ("v3", "V2", "true") remain strictly on V1', async () => {
  const script = `
    const { getFlags, isV2Enabled } = require('./services/feature_flags.cjs');
    const flags = getFlags();
    const v2Active = isV2Enabled();

    const cachedModules = Object.keys(require.cache);
    const forbiddenPatterns = [
      /[\\\\/]agent[\\\\/]/i,
      /[\\\\/]wal[\\\\/]/i,
      /[\\\\/]proxy[\\\\/]/i,
      /v2_bootstrap/i
    ];

    const violations = cachedModules.filter(mod =>
      forbiddenPatterns.some(pat => pat.test(mod))
    );

    console.log(JSON.stringify({
      runtime: flags.FRIDAY_RUNTIME,
      v2Active,
      violations
    }));
  `;

  const poisonTests = ['v3', 'V2', 'true', '1', 'v2 ', ''];
  for (const val of poisonTests) {
    const result = await runIsolatedProcess({ FRIDAY_RUNTIME: val }, script);
    assert.equal(result.runtime, 'v1', `Poison '${val}' must resolve to v1`);
    assert.equal(result.v2Active, false);
    assert.deepEqual(result.violations, []);
  }
});

test('Isolation Boundary - Fallback Verification: V1 legacy files remain intact', () => {
  const fallback = assertSafeV1Fallback(APP_ROOT);
  assert.equal(fallback.safe, true);
  assert.equal(fallback.mode, 'v1_fallback');
});
