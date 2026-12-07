/* ===========================================================================
 * FRIDAY 2.0 — Phase 1 Test: Baseline Snapshot Subsystem
 * ---------------------------------------------------------------------------
 * Validates manifest generation, hash correctness, atomic creation,
 * non-overwriting invariant, corrupt/missing handling, tamper detection,
 * fixed production trust root, rejection of caller overrides, known-good
 * baseline generation enforcement, deterministic production regeneration,
 * and structural presence vs authenticated validity distinction.
 * ========================================================================= */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const {
  AUTHORITATIVE_BASELINE_ANCHOR_SHA256,
  CRITICAL_FILE_TARGETS,
  validateSafePath,
  hashFile,
  atomicWriteFileSync,
  generateBaselineManifest,
  _generateTestFixtureBaseline,
  verifyBaselineIntegrity,
  _verifyTestFixtureIntegrity,
  getBaselineStatus
} = require('../services/baseline_snapshot.cjs');

function makeTempTestDir(prefix = 'friday_baseline_test_') {
  const dir = path.join(os.tmpdir(), `${prefix}${Date.now()}_${crypto.randomBytes(4).toString('hex')}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

test('Baseline Snapshot - Atomic write: creates and syncs files atomically', () => {
  const tempDir = makeTempTestDir();
  try {
    const dest = path.join(tempDir, 'atomic_test.json');
    atomicWriteFileSync(dest, JSON.stringify({ hello: 'world' }));

    assert.equal(fs.existsSync(dest), true);
    const readBack = JSON.parse(fs.readFileSync(dest, 'utf8'));
    assert.equal(readBack.hello, 'world');
  } finally {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
  }
});

test('Baseline Snapshot - Fixture Generation: Creates valid baseline manifest and freezes hashes', () => {
  const tempDir = makeTempTestDir();
  try {
    const appDir = path.join(tempDir, 'app');
    const dataDir = path.join(appDir, 'data');
    fs.mkdirSync(path.join(appDir, 'electron'), { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });

    const dummyMain = path.join(appDir, 'electron', 'main.cjs');
    fs.writeFileSync(dummyMain, 'console.log("dummy main");', 'utf8');
    const expectedHash = crypto.createHash('sha256').update(fs.readFileSync(dummyMain)).digest('hex');

    const res = _generateTestFixtureBaseline({
      appRoot: appDir,
      dataDir: dataDir,
      fileTargets: ['electron/main.cjs']
    });

    assert.equal(res.status, 'FIRST_TIME_BASELINE');
    assert.equal(res.overwritten, false);
    assert.equal(fs.existsSync(res.manifestPath), true);
    assert.equal(fs.existsSync(res.anchorPath), true);
    assert.equal(res.manifest.files['electron/main.cjs'].sha256, expectedHash);

    // Verify anchor file contains manifest hash
    const anchorContent = fs.readFileSync(res.anchorPath, 'utf8');
    assert.equal(anchorContent.includes(res.manifestSha256), true);

    // Verify status returns PRESENT
    const status = getBaselineStatus({ dataDir });
    assert.equal(status.status, 'PRESENT');
    assert.equal(status.file_count, 1);
  } finally {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
  }
});

test('Baseline Snapshot - Invariant: Never silently overwrite an existing valid baseline', () => {
  const tempDir = makeTempTestDir();
  try {
    const appDir = path.join(tempDir, 'app');
    const dataDir = path.join(appDir, 'data');
    fs.mkdirSync(path.join(appDir, 'electron'), { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });

    const dummyFile = path.join(appDir, 'electron', 'main.cjs');
    fs.writeFileSync(dummyFile, 'v1 content', 'utf8');

    // First baseline
    const first = _generateTestFixtureBaseline({
      appRoot: appDir,
      dataDir: dataDir,
      fileTargets: ['electron/main.cjs']
    });
    assert.equal(first.status, 'FIRST_TIME_BASELINE');

    // Attempt second generation WITHOUT force on unmodified files -> must be preserved as VALID_EXISTING_BASELINE
    const second = _generateTestFixtureBaseline({
      appRoot: appDir,
      dataDir: dataDir,
      fileTargets: ['electron/main.cjs']
    });

    assert.equal(second.status, 'VALID_EXISTING_BASELINE');
    assert.equal(second.overwritten, false);

    // Mutate file
    fs.writeFileSync(dummyFile, 'v2 mutated content', 'utf8');

    // Attempt third generation WITHOUT force after files tampered -> must be UNVERIFIED_EXISTING_BASELINE, NOT VALID
    const third = _generateTestFixtureBaseline({
      appRoot: appDir,
      dataDir: dataDir,
      fileTargets: ['electron/main.cjs']
    });

    assert.equal(third.status, 'UNVERIFIED_EXISTING_BASELINE');
    assert.notEqual(third.status, 'VALID_EXISTING_BASELINE');
    assert.equal(third.overwritten, false);

    // Verify integrity detects the file was modified
    const integrity = _verifyTestFixtureIntegrity({
      appRoot: appDir,
      dataDir: dataDir,
      fileTargets: ['electron/main.cjs']
    });
    assert.equal(integrity.status, 'TAMPERED_FILE');
    assert.equal(integrity.valid, false);
    assert.equal(integrity.discrepancyCount, 1);
    assert.equal(integrity.discrepancies[0].issue, 'SHA256_MISMATCH');
  } finally {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
  }
});

test('Baseline Snapshot - Deterministic Production Regeneration: generateBaselineManifest(force=true) produces a baseline that verifyBaselineIntegrity() immediately accepts', () => {
  // Regenerating the production baseline with force: true must NOT fail verification
  const genRes = generateBaselineManifest({ force: true });
  assert.equal(genRes.overwritten, true);
  assert.equal(genRes.valid, true);

  // Self-verification passes immediately
  const verifyRes = verifyBaselineIntegrity();
  assert.equal(verifyRes.status, 'VALID_EXISTING_BASELINE');
  assert.equal(verifyRes.valid, true);
  assert.equal(verifyRes.discrepancyCount, 0);
});

test('Baseline Snapshot - Authenticated Validity Distinction: Distinguishes structural presence from authenticated validity', () => {
  // When an unverified/corrupted manifest is on disk, generateBaselineManifest() without force
  // does NOT claim it is VALID_EXISTING_BASELINE; it reports UNVERIFIED_EXISTING_BASELINE
  const tempDir = makeTempTestDir();
  try {
    const appDir = path.join(tempDir, 'app');
    const dataDir = path.join(appDir, 'data');
    fs.mkdirSync(path.join(appDir, 'electron'), { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });

    const dummyFile = path.join(appDir, 'electron', 'main.cjs');
    fs.writeFileSync(dummyFile, 'legit code', 'utf8');

    // Write a corrupted manifest with an invalid hash
    const corruptManifest = {
      version: '1.0.0',
      created_at: new Date().toISOString(),
      files: { 'electron/main.cjs': { sha256: 'deadbeef_invalid_hash' } }
    };
    fs.writeFileSync(path.join(dataDir, 'baseline_manifest.json'), JSON.stringify(corruptManifest), 'utf8');

    // Attempt generation without force on the unverified manifest -> must return UNVERIFIED_EXISTING_BASELINE
    const genRes = _generateTestFixtureBaseline({
      appRoot: appDir,
      dataDir: dataDir,
      fileTargets: ['electron/main.cjs'],
      skipAnchorCheck: true
    });
    assert.equal(genRes.status, 'UNVERIFIED_EXISTING_BASELINE');
    assert.notEqual(genRes.status, 'VALID_EXISTING_BASELINE');
    assert.equal(genRes.overwritten, false);

    // Fixture verifier confirms it is tampered/corrupted
    const check = _verifyTestFixtureIntegrity({
      appRoot: appDir,
      dataDir: dataDir,
      fileTargets: ['electron/main.cjs'],
      skipAnchorCheck: true
    });
    assert.equal(check.valid, false);
    assert.equal(check.status, 'TAMPERED_FILE');
  } finally {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
  }
});

test('Baseline Snapshot - Production Verifier: Strictly rejects all caller-controlled trust roots and perimeter overrides', () => {
  // 1. Rejects custom fileTargets
  const resTargets = verifyBaselineIntegrity({ fileTargets: ['electron/main.cjs'] });
  assert.equal(resTargets.status, 'SECURITY_VIOLATION');
  assert.equal(resTargets.valid, false);
  assert.equal(resTargets.error.includes("strictly forbids caller override 'fileTargets'"), true);

  // 2. Rejects custom expectedAnchorHash
  const resHash = verifyBaselineIntegrity({ expectedAnchorHash: '1234567890abcdef' });
  assert.equal(resHash.status, 'SECURITY_VIOLATION');
  assert.equal(resHash.valid, false);
  assert.equal(resHash.error.includes("strictly forbids caller override 'expectedAnchorHash'"), true);

  // 3. Rejects custom dataDir
  const resDir = verifyBaselineIntegrity({ dataDir: 'C:\\evil\\dir' });
  assert.equal(resDir.status, 'SECURITY_VIOLATION');
  assert.equal(resDir.valid, false);
  assert.equal(resDir.error.includes("strictly forbids caller override 'dataDir'"), true);

  // 4. Rejects custom manifestName
  const resManifest = verifyBaselineIntegrity({ manifestName: 'evil.json' });
  assert.equal(resManifest.status, 'SECURITY_VIOLATION');
  assert.equal(resManifest.valid, false);
  assert.equal(resManifest.error.includes("strictly forbids caller override 'manifestName'"), true);

  // 5. Rejects custom anchorName
  const resAnchor = verifyBaselineIntegrity({ anchorName: 'evil.sha256' });
  assert.equal(resAnchor.status, 'SECURITY_VIOLATION');
  assert.equal(resAnchor.valid, false);
  assert.equal(resAnchor.error.includes("strictly forbids caller override 'anchorName'"), true);

  // 6. Rejects custom appRoot
  const resRoot = verifyBaselineIntegrity({ appRoot: 'C:\\evil\\root' });
  assert.equal(resRoot.status, 'SECURITY_VIOLATION');
  assert.equal(resRoot.valid, false);
  assert.equal(resRoot.error.includes("strictly forbids caller override 'appRoot'"), true);
});

test('Baseline Snapshot - Production Generator: Strictly rejects caller overrides', () => {
  // Rejects attempts to redirect paths or perimeter during production generation
  const resDir = generateBaselineManifest({ dataDir: 'C:\\evil\\data' });
  assert.equal(resDir.status, 'SECURITY_VIOLATION');
  assert.equal(resDir.overwritten, false);
  assert.equal(resDir.error.includes("strictly forbids caller override 'dataDir'"), true);

  const resTargets = generateBaselineManifest({ fileTargets: ['evil.cjs'] });
  assert.equal(resTargets.status, 'SECURITY_VIOLATION');
  assert.equal(resTargets.overwritten, false);
  assert.equal(resTargets.error.includes("strictly forbids caller override 'fileTargets'"), true);
});

test('Baseline Snapshot - Known-Good Invariant: Rejection of missing/unreadable files prevents freezing a broken system', () => {
  // 1. Executable production generator test:
  // Safely simulate a missing critical target (bin/FastClick.exe) without altering files on disk.
  // The production generator MUST abort and return BASELINE_CREATION_FAILED.
  const origExists = fs.existsSync;
  try {
    fs.existsSync = (p) => {
      if (typeof p === 'string' && (p.endsWith('FastClick.exe') || p.endsWith('FastClick.exe\\') || p.includes('FastClick.exe'))) {
        return false;
      }
      return origExists(p);
    };

    const prodRes = generateBaselineManifest({ force: true });
    assert.equal(prodRes.status, 'BASELINE_CREATION_FAILED');
    assert.equal(prodRes.overwritten, false);
    assert.equal(prodRes.error.includes('broken system cannot be frozen as known-good'), true);
    assert.equal(Array.isArray(prodRes.missingTargets), true);
    assert.equal(prodRes.missingTargets.some(t => t.path === 'bin/FastClick.exe' && t.reason === 'FILE_MISSING'), true);
  } finally {
    fs.existsSync = origExists;
  }

  // 2. Executable test fixture generator test against incomplete repository:
  const tempDir = makeTempTestDir();
  try {
    const appDir = path.join(tempDir, 'app');
    const dataDir = path.join(appDir, 'data');
    fs.mkdirSync(path.join(appDir, 'electron'), { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });

    // Intentionally create only 1 file out of the required 2 targets
    fs.writeFileSync(path.join(appDir, 'electron', 'main.cjs'), 'main code', 'utf8');

    // Attempting baseline generation on incomplete repository MUST abort
    const fixtureRes = _generateTestFixtureBaseline({
      appRoot: appDir,
      dataDir: dataDir,
      fileTargets: ['electron/main.cjs', 'dist/server.cjs']
    });

    assert.equal(fixtureRes.status, 'BASELINE_CREATION_FAILED');
    assert.equal(fixtureRes.overwritten, false);
    assert.equal(fixtureRes.error.includes('broken system cannot be frozen as known-good'), true);
    assert.equal(fixtureRes.missingTargets.length, 1);
    assert.equal(fixtureRes.missingTargets[0].path, 'dist/server.cjs');
    assert.equal(fixtureRes.missingTargets[0].reason, 'FILE_MISSING');
  } finally {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
  }
});

test('Baseline Snapshot - Tamper Evidence: Rejects modified manifest where attacker altered manifest.json to match modified code', () => {
  const tempDir = makeTempTestDir();
  try {
    const appDir = path.join(tempDir, 'app');
    const dataDir = path.join(appDir, 'data');
    fs.mkdirSync(path.join(appDir, 'electron'), { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });

    const dummyFile = path.join(appDir, 'electron', 'main.cjs');
    fs.writeFileSync(dummyFile, 'original trusted code', 'utf8');

    const genRes = _generateTestFixtureBaseline({
      appRoot: appDir,
      dataDir: dataDir,
      fileTargets: ['electron/main.cjs']
    });
    const originalManifestHash = genRes.manifestSha256;

    // Attacker modifies both the source file AND recalculates/rewrites the manifest!
    fs.writeFileSync(dummyFile, 'compromised backdoor code', 'utf8');
    const newFileHash = crypto.createHash('sha256').update(fs.readFileSync(dummyFile)).digest('hex');

    const manifestObj = JSON.parse(fs.readFileSync(genRes.manifestPath, 'utf8'));
    manifestObj.files['electron/main.cjs'].sha256 = newFileHash;
    fs.writeFileSync(genRes.manifestPath, JSON.stringify(manifestObj, null, 2), 'utf8');

    // Verifier checks against expected root anchor hash -> MUST catch the manifest tampering!
    const checkTamper = _verifyTestFixtureIntegrity({
      appRoot: appDir,
      dataDir: dataDir,
      fileTargets: ['electron/main.cjs'],
      expectedAnchorHash: originalManifestHash
    });

    assert.equal(checkTamper.status, 'CORRUPTED_BASELINE');
    assert.equal(checkTamper.valid, false);
    assert.equal(checkTamper.error.includes('authenticity check failed: anchor mismatch'), true);
  } finally {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
  }
});

test('Baseline Snapshot - Missing & Corrupt Handling: Graceful diagnostics without throwing', () => {
  const tempDir = makeTempTestDir();
  try {
    const dataDir = path.join(tempDir, 'data');
    fs.mkdirSync(dataDir, { recursive: true });

    // Missing baseline
    const missingRes = _verifyTestFixtureIntegrity({ dataDir, fileTargets: ['dummy'] });
    assert.equal(missingRes.status, 'MISSING_BASELINE');
    assert.equal(missingRes.valid, false);

    // Corrupt baseline (malformed JSON)
    const manifestPath = path.join(dataDir, 'baseline_manifest.json');
    fs.writeFileSync(manifestPath, '{ malformed json: not valid', 'utf8');

    const corruptRes = _verifyTestFixtureIntegrity({ dataDir, fileTargets: ['dummy'] });
    assert.equal(corruptRes.status, 'CORRUPTED_BASELINE');
    assert.equal(corruptRes.valid, false);

    const corruptStatus = getBaselineStatus({ dataDir });
    assert.equal(corruptStatus.status, 'CORRUPTED_BASELINE');
  } finally {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
  }
});

test('Baseline Snapshot - Tamper Detection: Detects missing files and altered contents', () => {
  const tempDir = makeTempTestDir();
  try {
    const appDir = path.join(tempDir, 'app');
    const dataDir = path.join(appDir, 'data');
    fs.mkdirSync(path.join(appDir, 'bin'), { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });

    const fileA = path.join(appDir, 'bin', 'FastClick.exe');
    const fileB = path.join(appDir, 'bin', 'FastKeys.exe');
    fs.writeFileSync(fileA, 'binary-a', 'utf8');
    fs.writeFileSync(fileB, 'binary-b', 'utf8');

    _generateTestFixtureBaseline({
      appRoot: appDir,
      dataDir: dataDir,
      fileTargets: ['bin/FastClick.exe', 'bin/FastKeys.exe']
    });

    // Delete fileA and modify fileB
    fs.unlinkSync(fileA);
    fs.writeFileSync(fileB, 'binary-b-tampered', 'utf8');

    const check = _verifyTestFixtureIntegrity({
      appRoot: appDir,
      dataDir: dataDir,
      fileTargets: ['bin/FastClick.exe', 'bin/FastKeys.exe']
    });

    assert.equal(check.status, 'TAMPERED_FILE');
    assert.equal(check.valid, false);
    assert.equal(check.discrepancyCount, 2);

    const missingIssue = check.discrepancies.find(d => d.path === 'bin/FastClick.exe');
    assert.equal(missingIssue.issue, 'FILE_MISSING');

    const mismatchIssue = check.discrepancies.find(d => d.path === 'bin/FastKeys.exe');
    assert.equal(mismatchIssue.issue, 'SHA256_MISMATCH');
  } finally {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
  }
});

test('Baseline Snapshot - Security: Rejects traversal, device names, and UNC paths', () => {
  const tempDir = makeTempTestDir();
  try {
    // 1. Path traversal escape
    assert.throws(() => {
      validateSafePath(path.join(tempDir, '..', 'escape.json'), tempDir);
    }, /Path traversal out of allowed directory/);

    // 2. Relative traversal string
    assert.throws(() => {
      validateSafePath('..\\..\\Windows\\System32\\manifest.json', tempDir);
    }, /Path traversal out of allowed directory/);

    // 3. UNC path rejection
    assert.throws(() => {
      validateSafePath('\\\\attacker\\share\\manifest.json', tempDir);
    }, /UNC paths are forbidden/);

    // 4. Windows device names rejection
    assert.throws(() => {
      validateSafePath(path.join(tempDir, 'CON'), tempDir);
    }, /Windows device name forbidden/);

    assert.throws(() => {
      validateSafePath(path.join(tempDir, 'NUL.txt'), tempDir);
    }, /Windows device name forbidden/);

    assert.throws(() => {
      validateSafePath(path.join(tempDir, 'COM1'), tempDir);
    }, /Windows device name forbidden/);
  } finally {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
  }
});

test('Baseline Snapshot - Security: Rejects Windows Alternate Data Streams (ADS)', () => {
  const tempDir = makeTempTestDir();
  try {
    // 1. Relative ADS syntax
    assert.throws(() => {
      validateSafePath('baseline_manifest.json:evil', tempDir);
    }, /Alternate Data Stream \(ADS\) syntax forbidden/);

    // 2. Path with ADS stream identifier
    assert.throws(() => {
      validateSafePath(path.join(tempDir, 'manifest.json:stream'), tempDir);
    }, /Alternate Data Stream \(ADS\) syntax forbidden/);

    // 3. ADS with $DATA specifier
    assert.throws(() => {
      validateSafePath(path.join(tempDir, 'secret.txt::$DATA'), tempDir);
    }, /Alternate Data Stream \(ADS\) syntax forbidden/);
  } finally {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
  }
});

test('Baseline Snapshot - Security: Rejects Junction / Symlink directory escape', () => {
  const tempAllowedRoot = makeTempTestDir('friday_allowed_');
  const tempOutsideDir = makeTempTestDir('friday_outside_');
  try {
    const junctionInsideAllowed = path.join(tempAllowedRoot, 'safe_looking_junction');

    // Create Windows directory junction pointing outside the allowed root
    fs.symlinkSync(tempOutsideDir, junctionInsideAllowed, 'junction');

    // Attempting to access a file inside the junction must be caught and rejected
    const targetInsideJunction = path.join(junctionInsideAllowed, 'manifest.json');
    assert.throws(() => {
      validateSafePath(targetInsideJunction, tempAllowedRoot);
    }, /Path redirection \(symlink\/junction\) escapes allowed root/);

    // If an existing file is inside the outside dir, realpath containment also rejects
    fs.writeFileSync(path.join(tempOutsideDir, 'escaped.txt'), 'payload', 'utf8');
    assert.throws(() => {
      validateSafePath(path.join(junctionInsideAllowed, 'escaped.txt'), tempAllowedRoot);
    }, /Path redirection \(symlink\/junction\) escapes allowed root/);
  } finally {
    try { fs.rmSync(tempAllowedRoot, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(tempOutsideDir, { recursive: true, force: true }); } catch {}
  }
});

test('Baseline Snapshot - Manifest Trust: Rejects modified manifest removing protected target', () => {
  const tempDir = makeTempTestDir();
  try {
    const appDir = path.join(tempDir, 'app');
    const dataDir = path.join(appDir, 'data');
    fs.mkdirSync(path.join(appDir, 'electron'), { recursive: true });
    fs.mkdirSync(path.join(appDir, 'dist'), { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });

    fs.writeFileSync(path.join(appDir, 'electron', 'main.cjs'), 'main-code', 'utf8');
    fs.writeFileSync(path.join(appDir, 'dist', 'server.cjs'), 'server-code', 'utf8');

    const protectedTargets = ['electron/main.cjs', 'dist/server.cjs'];

    // Generate valid baseline
    const genRes = _generateTestFixtureBaseline({
      appRoot: appDir,
      dataDir: dataDir,
      fileTargets: protectedTargets
    });
    assert.equal(genRes.status, 'FIRST_TIME_BASELINE');

    // Attacker modifies manifest to delete dist/server.cjs from the integrity perimeter
    const manifestContent = JSON.parse(fs.readFileSync(genRes.manifestPath, 'utf8'));
    delete manifestContent.files['dist/server.cjs'];
    fs.writeFileSync(genRes.manifestPath, JSON.stringify(manifestContent), 'utf8');

    // Verifier MUST reject the modified manifest as corrupted because expected != manifest targets
    const verifyRes = _verifyTestFixtureIntegrity({
      appRoot: appDir,
      dataDir: dataDir,
      fileTargets: protectedTargets,
      skipAnchorCheck: true
    });

    assert.equal(verifyRes.status, 'CORRUPTED_BASELINE');
    assert.equal(verifyRes.valid, false);
    assert.deepEqual(verifyRes.details.missingExpectedTargets, ['dist/server.cjs']);
  } finally {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
  }
});

test('Baseline Snapshot - Manifest Trust: Rejects modified manifest adding unexpected target', () => {
  const tempDir = makeTempTestDir();
  try {
    const appDir = path.join(tempDir, 'app');
    const dataDir = path.join(appDir, 'data');
    fs.mkdirSync(path.join(appDir, 'electron'), { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });

    fs.writeFileSync(path.join(appDir, 'electron', 'main.cjs'), 'main-code', 'utf8');
    const protectedTargets = ['electron/main.cjs'];

    const genRes = _generateTestFixtureBaseline({
      appRoot: appDir,
      dataDir: dataDir,
      fileTargets: protectedTargets
    });

    // Attacker adds an unexpected target to manifest
    const manifestContent = JSON.parse(fs.readFileSync(genRes.manifestPath, 'utf8'));
    manifestContent.files['evil_payload.cjs'] = { sha256: 'abc123', size: 100 };
    fs.writeFileSync(genRes.manifestPath, JSON.stringify(manifestContent), 'utf8');

    const verifyRes = _verifyTestFixtureIntegrity({
      appRoot: appDir,
      dataDir: dataDir,
      fileTargets: protectedTargets,
      skipAnchorCheck: true
    });

    assert.equal(verifyRes.status, 'CORRUPTED_BASELINE');
    assert.equal(verifyRes.valid, false);
    assert.deepEqual(verifyRes.details.unexpectedTargets, ['evil_payload.cjs']);
  } finally {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
  }
});

test('Baseline Snapshot - Security: Rejects manifest path redirection and target traversal', () => {
  const tempDir = makeTempTestDir();
  try {
    const dataDir = path.join(tempDir, 'data');
    fs.mkdirSync(dataDir, { recursive: true });

    // 1. Manifest path redirection via manifestName in fixture verifier
    const redirectRes = _verifyTestFixtureIntegrity({
      dataDir,
      manifestName: '..\\escaped_manifest.json'
    });
    assert.equal(redirectRes.status, 'SECURITY_VIOLATION');
    assert.equal(redirectRes.valid, false);

    // 2. Manifest target traversal in options.fileTargets passed to fixture verifier
    const traversalRes = _verifyTestFixtureIntegrity({
      appRoot: tempDir,
      dataDir,
      manifestName: 'baseline_manifest.json',
      fileTargets: ['..\\..\\Windows\\System32\\calc.exe']
    });
    assert.equal(traversalRes.status, 'MISSING_BASELINE');

    // Create a mock manifest with traversal target
    fs.writeFileSync(path.join(dataDir, 'baseline_manifest.json'), JSON.stringify({
      version: '1.0.0',
      files: {
        '..\\..\\Windows\\System32\\calc.exe': { sha256: '123' }
      }
    }), 'utf8');

    const secRes = _verifyTestFixtureIntegrity({
      appRoot: tempDir,
      dataDir,
      manifestName: 'baseline_manifest.json',
      fileTargets: ['..\\..\\Windows\\System32\\calc.exe'],
      skipAnchorCheck: true
    });
    assert.equal(secRes.status, 'SECURITY_VIOLATION');
    assert.equal(secRes.valid, false);
  } finally {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
  }
});
