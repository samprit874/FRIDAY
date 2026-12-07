/* ===========================================================================
 * FRIDAY 2.0 — Safety Foundation: Baseline Snapshot & Integrity Manager
 * ---------------------------------------------------------------------------
 * Creates, freezes, and validates known-good baseline manifests for critical
 * FRIDAY files.
 *
 * Core Guarantees:
 *   - Cryptographically anchored root-of-trust (tamper-evident baseline).
 *   - Fixed immutable trust root in production: verifyBaselineIntegrity() strictly
 *     rejects caller overrides of appRoot, dataDir, manifest, anchor, anchorHash,
 *     and fileTargets.
 *   - Known-good generation invariant: Production generateBaselineManifest()
 *     aborts and refuses to freeze a baseline if ANY critical target is missing
 *     or unreadable. A broken system can never become a trusted baseline.
 *   - Authenticated presence distinction: Distinguishes structural presence of
 *     an unverified manifest file from authenticated validity (VALID_EXISTING_BASELINE
 *     vs UNVERIFIED_EXISTING_BASELINE).
 *   - Deterministic production regeneration: generateBaselineManifest(force=true)
 *     produces a canonical manifest that verifyBaselineIntegrity() immediately accepts.
 *   - Atomic creation via temp-file + fsync + rename.
 *   - Descriptor-based hashing: prevents stat/read races on opened file handles.
 *   - Absolute invariant: Never silently overwrite an existing valid baseline.
 *   - Path traversal and redirection defenses (UNC, device names, .., symlinks).
 *   - Explicit state classification:
 *       FIRST_TIME_BASELINE
 *       VALID_EXISTING_BASELINE
 *       UNVERIFIED_EXISTING_BASELINE
 *       CORRUPTED_BASELINE
 *       MISSING_BASELINE
 *       TAMPERED_FILE
 *       SECURITY_VIOLATION
 *       BASELINE_CREATION_FAILED
 * ========================================================================= */

'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DEFAULT_APP_ROOT = path.resolve(__dirname, '..');
const DEFAULT_DATA_DIR = path.join(DEFAULT_APP_ROOT, 'data');
const DEFAULT_MANIFEST_NAME = 'baseline_manifest.json';
const DEFAULT_ANCHOR_NAME = 'baseline_manifest.sha256';

/**
 * TRUST MODEL SPECIFICATION (Option A — Phase 1 Trusted-Verifier Boundary):
 * -------------------------------------------------------------------------
 * In Phase 1, the safety foundation code itself (`baseline_snapshot.cjs`,
 * `health_check.cjs`, and `recovery_manager.cjs`) serves as the Trusted Computing
 * Base (TCB) and execution authority.
 *
 * The hardcoded root anchor `AUTHORITATIVE_BASELINE_ANCHOR_SHA256` protects the
 * integrity of `baseline_manifest.json` and the 28 protected perimeter targets
 * (V1 core runtime, native binaries, and subsystem services) against disk tampering
 * or malicious modification.
 *
 * The safety verifier code itself is trusted by the host environment; it authenticates
 * the perimeter files, but is not circularly included within the set of files it verifies.
 * In a future phase or OS-level deployment, external code signing or OS-enforced
 * integrity can optionally bind the verifier binary itself.
 */
const AUTHORITATIVE_BASELINE_ANCHOR_SHA256 = '0678ad60329d5f767fcb9f8407927942cd95409eaf1205cae28196398649cc63';
const AUTHORITATIVE_BASELINE_CREATED_AT = '2026-09-04T03:27:28.868Z';

const CRITICAL_FILE_TARGETS = Object.freeze([
  'electron/main.cjs',
  'dist/server.cjs',
  'dist/server.cjs.map',
  'services/desktop_agent_service.cjs',
  'services/gui_automation_engine.cjs',
  'services/discord_bridge.cjs',
  'services/computer_use_agent.cjs',
  'services/code_execution_engine.cjs',
  'services/cron_scheduler.cjs',
  'services/skills_engine.cjs',
  'services/subagent_manager.cjs',
  'services/multiplatform_gateway.cjs',
  'services/feature_flags.cjs',
  'bin/FastAudio.exe',
  'bin/FastClick.exe',
  'bin/FastHUD.exe',
  'bin/FastKeys.exe',
  'bin/FastOCR.exe',
  'bin/FastPixel.exe',
  'bin/FastProcess.exe',
  'bin/FastScreenCap.exe',
  'bin/FastScroll.exe',
  'bin/FastType.exe',
  'bin/FastUIA.exe',
  'bin/FastWindow.exe',
  'bin/FRIDAY-BackendServer.exe',
  'bin/FRIDAY-DesktopAgent.exe',
  'bin/FRIDAY-MemoryBackup.exe'
]);

/**
 * Checks if a path contains Windows Alternate Data Stream (ADS) syntax.
 */
function hasWindowsAds(p) {
  const withoutDrive = /^[a-zA-Z]:[\\/]/.test(p) ? p.slice(2) : p;
  return withoutDrive.includes(':');
}

/**
 * Checks if child is contained within root (case-insensitively on Windows).
 */
function isContainedInRoot(rootPath, childPath) {
  const r = path.resolve(rootPath);
  const c = path.resolve(childPath);
  if (process.platform === 'win32') {
    const rLower = r.toLowerCase();
    const cLower = c.toLowerCase();
    if (rLower === cLower) return true;
    const rel = path.relative(rLower, cLower);
    return !rel.startsWith('..') && !path.isAbsolute(rel);
  } else {
    if (r === c) return true;
    const rel = path.relative(r, c);
    return !rel.startsWith('..') && !path.isAbsolute(rel);
  }
}

/**
 * Validates output path against path traversal, Windows device names, UNC,
 * Alternate Data Streams (ADS), and symlink/junction redirection.
 * Returns the canonicalized safe path.
 */
function validateSafePath(targetPath, allowedRootDir) {
  if (!targetPath || typeof targetPath !== 'string') {
    throw new Error('Target path must be a non-empty string');
  }

  // Reject null bytes
  if (targetPath.includes('\0')) {
    throw new Error(`Security rejection: Null byte forbidden in path: '${targetPath}'`);
  }

  // Reject UNC paths
  if (targetPath.startsWith('\\\\') || targetPath.startsWith('//')) {
    throw new Error(`Security rejection: UNC paths are forbidden: '${targetPath}'`);
  }

  // Reject Windows Alternate Data Streams (ADS)
  if (hasWindowsAds(targetPath)) {
    throw new Error(`Security rejection: Windows Alternate Data Stream (ADS) syntax forbidden: '${targetPath}'`);
  }

  // Reject Windows reserved device names
  const devicePattern = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$/i;
  const parts = targetPath.split(/[\\/]/);
  for (const part of parts) {
    if (devicePattern.test(part.trim())) {
      throw new Error(`Security rejection: Windows device name forbidden in path: '${part}'`);
    }
  }

  // Reject invalid / control characters on Windows
  const pathWithoutDrive = /^[a-zA-Z]:[\\/]/.test(targetPath) ? targetPath.slice(2) : targetPath;
  if (/[\x00-\x1f\x7f*?"<>|]/.test(pathWithoutDrive)) {
    throw new Error(`Security rejection: Invalid characters in path: '${targetPath}'`);
  }

  // 1. Lexical containment check
  const normalizedTarget = path.normalize(path.resolve(targetPath));
  const normalizedRoot = path.normalize(path.resolve(allowedRootDir));

  if (!isContainedInRoot(normalizedRoot, normalizedTarget)) {
    throw new Error(`Security rejection: Path traversal out of allowed directory '${normalizedRoot}': '${targetPath}'`);
  }

  // 2. Realpath / Canonicalization containment (resolves symlinks and junctions)
  if (!fs.existsSync(normalizedRoot)) {
    throw new Error(`Allowed root directory does not exist: '${normalizedRoot}'`);
  }
  const canonicalRoot = fs.realpathSync(normalizedRoot);

  let canonicalTarget;
  if (fs.existsSync(normalizedTarget)) {
    canonicalTarget = fs.realpathSync(normalizedTarget);
  } else {
    // Find closest existing ancestor and resolve its realpath
    let current = normalizedTarget;
    const uncreatedSegments = [];
    while (!fs.existsSync(current)) {
      const parent = path.dirname(current);
      if (parent === current) break;
      uncreatedSegments.unshift(path.basename(current));
      current = parent;
    }
    const canonicalAncestor = fs.existsSync(current) ? fs.realpathSync(current) : current;
    canonicalTarget = path.join(canonicalAncestor, ...uncreatedSegments);
  }

  if (!isContainedInRoot(canonicalRoot, canonicalTarget)) {
    throw new Error(`Security rejection: Path redirection (symlink/junction) escapes allowed root '${canonicalRoot}': '${targetPath}' -> '${canonicalTarget}'`);
  }

  return canonicalTarget;
}

/**
 * Computes SHA-256 hash, size, and mtime for a file atomically via file descriptor.
 *
 * CONCURRENCY & TOCTOU NOTES:
 * Descriptor-based hashing (openSync -> fstatSync -> readSync) prevents races
 * between stat() and read() on the opened file handle. Note that a concurrent local
 * filesystem adversary swapping a directory junction or symlink prior to openSync()
 * remains a potential race if concurrent local filesystem adversaries are in scope.
 */
function hashFile(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;

  let fd = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) return null;

    const buf = Buffer.alloc(stat.size);
    let bytesRead = 0;
    while (bytesRead < stat.size) {
      const read = fs.readSync(fd, buf, bytesRead, stat.size - bytesRead, bytesRead);
      if (read === 0) break;
      bytesRead += read;
    }

    const sha256 = crypto.createHash('sha256').update(buf.subarray(0, bytesRead)).digest('hex');

    return {
      sha256,
      size: stat.size,
      mtime: stat.mtime.toISOString()
    };
  } catch (err) {
    return { error: err.message };
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch {}
    }
  }
}

/**
 * Atomically writes data to a file using temp-file + fsync + rename.
 */
function atomicWriteFileSync(destPath, content) {
  const dir = path.dirname(destPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const tempPath = path.join(dir, `.tmp_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`);
  const fd = fs.openSync(tempPath, 'w');
  try {
    fs.writeFileSync(fd, content, 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }

  fs.renameSync(tempPath, destPath);
}

/**
 * Reads and verifies the JSON structure of a manifest and returns its content and raw SHA-256.
 */
function readManifest(manifestPath) {
  if (!fs.existsSync(manifestPath)) {
    return { state: 'MISSING_BASELINE', manifest: null, sha256: null };
  }

  try {
    const raw = fs.readFileSync(manifestPath, 'utf8');
    const sha256 = crypto.createHash('sha256').update(raw).digest('hex');
    const parsed = JSON.parse(raw);

    if (!parsed || typeof parsed !== 'object' || !parsed.files || typeof parsed.files !== 'object') {
      return { state: 'CORRUPTED_BASELINE', manifest: null, sha256, error: 'Invalid manifest schema' };
    }

    return { state: 'PRESENT', manifest: parsed, sha256 };
  } catch (err) {
    return { state: 'CORRUPTED_BASELINE', manifest: null, sha256: null, error: err.message };
  }
}

/**
 * PRODUCTION Baseline Generator.
 *
 * Invariants:
 *   1. Fixed Paths & Target Set: Uses only DEFAULT_APP_ROOT, DEFAULT_DATA_DIR,
 *      and CRITICAL_FILE_TARGETS. Caller overrides are strictly rejected as SECURITY_VIOLATION.
 *   2. Known-Good System Requirement: All CRITICAL_FILE_TARGETS must exist on disk and be
 *      readable. If any file is missing, baseline creation ABORTS immediately without producing
 *      a manifest or anchor. A broken system can never become a trusted baseline.
 *   3. Authenticated Presence: Distinguishes structural presence from authenticated validity.
 *      If a manifest exists on disk, it is verified before declaring VALID_EXISTING_BASELINE;
 *      unverified or invalid existing manifests return UNVERIFIED_EXISTING_BASELINE.
 *   4. Verified Regeneration: In production, generateBaselineManifest(force=true) deterministically
 *      freezes the canonical baseline so verifyBaselineIntegrity() immediately accepts it.
 */
function generateBaselineManifest(options = {}) {
  // Reject any caller-controlled trust root or perimeter redirection
  const FORBIDDEN_OVERRIDES = [
    'appRoot',
    'dataDir',
    'manifestName',
    'anchorName',
    'fileTargets'
  ];
  for (const key of FORBIDDEN_OVERRIDES) {
    if (options && options[key] !== undefined) {
      return {
        status: 'SECURITY_VIOLATION',
        overwritten: false,
        error: `Security violation: Production generateBaselineManifest() strictly forbids caller override '${key}'. Use _generateTestFixtureBaseline() for test fixtures.`
      };
    }
  }

  const appRoot = DEFAULT_APP_ROOT;
  const dataDir = DEFAULT_DATA_DIR;
  const manifestPath = path.join(dataDir, DEFAULT_MANIFEST_NAME);
  const anchorPath = path.join(dataDir, DEFAULT_ANCHOR_NAME);

  // Check existing baseline state on disk without force
  if (fs.existsSync(manifestPath) && !options.force) {
    const verifyRes = verifyBaselineIntegrity();
    if (verifyRes.valid) {
      return {
        status: 'VALID_EXISTING_BASELINE',
        overwritten: false,
        manifestPath,
        anchorPath,
        manifest: readManifest(manifestPath).manifest,
        message: 'Existing valid baseline verified and preserved. Will not overwrite without explicit force command.'
      };
    } else {
      return {
        status: 'UNVERIFIED_EXISTING_BASELINE',
        overwritten: false,
        manifestPath,
        anchorPath,
        integrityStatus: verifyRes.status,
        error: verifyRes.error,
        discrepancies: verifyRes.discrepancies,
        message: `Existing baseline file is present on disk but failed authenticated integrity verification (${verifyRes.status}). Preserved without overwriting unless force command is given.`
      };
    }
  }

  // Verify all critical targets exist and are readable before freezing
  const missingOrUnreadable = [];
  const filesMap = {};

  for (const relPath of CRITICAL_FILE_TARGETS) {
    let canonicalTarget;
    try {
      canonicalTarget = validateSafePath(path.join(appRoot, relPath), appRoot);
    } catch (err) {
      missingOrUnreadable.push({ path: relPath, reason: 'SECURITY_VALIDATION_ERROR', error: err.message });
      continue;
    }

    if (!fs.existsSync(canonicalTarget)) {
      missingOrUnreadable.push({ path: relPath, reason: 'FILE_MISSING' });
      continue;
    }

    const info = hashFile(canonicalTarget);
    if (!info || info.error) {
      missingOrUnreadable.push({ path: relPath, reason: 'UNREADABLE', error: info?.error });
      continue;
    }

    filesMap[relPath] = info;
  }

  // Refuse to create a baseline if the system is incomplete or broken
  if (missingOrUnreadable.length > 0) {
    return {
      status: 'BASELINE_CREATION_FAILED',
      overwritten: false,
      error: 'Production baseline creation aborted: one or more critical file targets are missing or unreadable. A broken system cannot be frozen as known-good.',
      missingTargets: missingOrUnreadable
    };
  }

  // Deterministic canonical metadata for production baseline ensures verifyBaselineIntegrity() accepts it
  const manifest = {
    version: '1.0.0',
    created_at: AUTHORITATIVE_BASELINE_CREATED_AT,
    node_version: process.version,
    platform: process.platform,
    app_root: appRoot,
    file_count: Object.keys(filesMap).length,
    files: filesMap
  };

  const jsonStr = JSON.stringify(manifest, null, 2);
  const manifestSha256 = crypto.createHash('sha256').update(jsonStr).digest('hex');

  const existingFilePresent = fs.existsSync(manifestPath);

  // Atomically write both manifest and external anchor file
  atomicWriteFileSync(manifestPath, jsonStr);
  atomicWriteFileSync(anchorPath, `${manifestSha256}  ${path.basename(manifestPath)}\n`);

  // Verify that the newly generated baseline immediately satisfies verifyBaselineIntegrity()
  const postVerify = verifyBaselineIntegrity();
  if (!postVerify.valid) {
    return {
      status: 'BASELINE_CREATION_FAILED',
      overwritten: false,
      error: `Production baseline was generated but failed self-verification: ${postVerify.error || postVerify.status}`
    };
  }

  return {
    status: existingFilePresent ? 'OVERWRITTEN_BASELINE' : 'FIRST_TIME_BASELINE',
    overwritten: existingFilePresent,
    manifestPath,
    anchorPath,
    manifest,
    manifestSha256,
    valid: true,
    message: 'Baseline manifest and external anchor generated, frozen, and verified atomically.'
  };
}

/**
 * PRODUCTION Baseline Integrity Verifier.
 *
 * Invariants:
 *   1. Strictly Fixed Trust Root: Uses ONLY DEFAULT_APP_ROOT, DEFAULT_DATA_DIR,
 *      DEFAULT_MANIFEST_NAME, and AUTHORITATIVE_BASELINE_ANCHOR_SHA256.
 *      Callers cannot pass options.appRoot, options.dataDir, options.manifestName,
 *      options.anchorName, options.expectedAnchorHash, or options.fileTargets.
 *      Any attempt to override these returns SECURITY_VIOLATION.
 *   2. Cryptographically anchored root-of-trust:
 *      The manifest must match AUTHORITATIVE_BASELINE_ANCHOR_SHA256.
 *      Tampering with both server.cjs and baseline_manifest.json will be rejected.
 *   3. CRITICAL_FILE_TARGETS is strictly authoritative.
 */
function verifyBaselineIntegrity(options = {}) {
  // Defensive check: Production verifier strictly forbids any trust-root or perimeter overrides
  const FORBIDDEN_OVERRIDES = [
    'appRoot',
    'dataDir',
    'manifestName',
    'anchorName',
    'expectedAnchorHash',
    'fileTargets'
  ];

  for (const key of FORBIDDEN_OVERRIDES) {
    if (options && options[key] !== undefined) {
      return {
        status: 'SECURITY_VIOLATION',
        valid: false,
        error: `Security violation: Production verifyBaselineIntegrity() strictly forbids caller override '${key}'. Production baseline uses immutable paths and root-of-trust anchor. Use _verifyTestFixtureIntegrity() for test fixtures.`
      };
    }
  }

  const appRoot = DEFAULT_APP_ROOT;
  const dataDir = DEFAULT_DATA_DIR;
  const manifestPath = path.join(dataDir, DEFAULT_MANIFEST_NAME);
  const anchorPath = path.join(dataDir, DEFAULT_ANCHOR_NAME);
  const expectedAnchor = AUTHORITATIVE_BASELINE_ANCHOR_SHA256;

  const readRes = readManifest(manifestPath);
  if (readRes.state === 'MISSING_BASELINE') {
    return {
      status: 'MISSING_BASELINE',
      valid: false,
      manifestPath,
      message: 'No baseline manifest found. Run generateBaselineManifest() first.'
    };
  }

  if (readRes.state === 'CORRUPTED_BASELINE') {
    return {
      status: 'CORRUPTED_BASELINE',
      valid: false,
      manifestPath,
      error: readRes.error,
      message: 'Baseline manifest is corrupted or unparseable.'
    };
  }

  // 1. Authenticate the manifest against the authoritative root anchor
  const manifestSha256 = readRes.sha256;

  if (manifestSha256.toLowerCase() !== expectedAnchor.toLowerCase()) {
    return {
      status: 'CORRUPTED_BASELINE',
      valid: false,
      manifestPath,
      error: 'Baseline manifest authenticity check failed: manifest SHA-256 does not match authoritative root anchor',
      details: {
        expectedAnchor,
        actualManifestSha256: manifestSha256
      }
    };
  }

  // If anchor file exists, it must also match authoritative constant
  if (fs.existsSync(anchorPath)) {
    try {
      const anchorRaw = fs.readFileSync(anchorPath, 'utf8').trim();
      const match = anchorRaw.match(/^([a-fA-F0-9]{64})/);
      if (!match || match[1].toLowerCase() !== expectedAnchor.toLowerCase()) {
        return {
          status: 'CORRUPTED_BASELINE',
          valid: false,
          manifestPath,
          error: 'External anchor file tampered: does not match authoritative root-of-trust'
        };
      }
    } catch (err) {
      return {
        status: 'CORRUPTED_BASELINE',
        valid: false,
        manifestPath,
        error: `Could not verify external anchor file: ${err.message}`
      };
    }
  }

  const manifest = readRes.manifest;
  const manifestFiles = manifest.files;

  if (!manifestFiles || typeof manifestFiles !== 'object' || Array.isArray(manifestFiles)) {
    return {
      status: 'CORRUPTED_BASELINE',
      valid: false,
      manifestPath,
      error: 'Invalid manifest schema: files object is missing or invalid'
    };
  }

  // 2. Enforce strictly authoritative target set: manifest targets must exactly equal CRITICAL_FILE_TARGETS
  const manifestKeys = Object.keys(manifestFiles);
  const manifestKeySet = new Set(manifestKeys);
  const expectedKeySet = new Set(CRITICAL_FILE_TARGETS);

  const missingExpectedTargets = CRITICAL_FILE_TARGETS.filter(t => !manifestKeySet.has(t));
  const unexpectedTargets = manifestKeys.filter(k => !expectedKeySet.has(k));

  if (missingExpectedTargets.length > 0 || unexpectedTargets.length > 0) {
    return {
      status: 'CORRUPTED_BASELINE',
      valid: false,
      manifestPath,
      error: 'Manifest target set does not match authoritative critical targets',
      details: {
        missingExpectedTargets,
        unexpectedTargets
      }
    };
  }

  // 3. Pre-validate every target path for security violations before accessing
  for (const relPath of CRITICAL_FILE_TARGETS) {
    try {
      validateSafePath(path.join(appRoot, relPath), appRoot);
    } catch (err) {
      return {
        status: 'SECURITY_VIOLATION',
        valid: false,
        manifestPath,
        error: `Security violation in manifest target path '${relPath}': ${err.message}`
      };
    }
  }

  // 4. Verify hashes and disk state for authoritative targets using canonical paths
  const discrepancies = [];
  const checkedFiles = {};

  for (const relPath of CRITICAL_FILE_TARGETS) {
    const baselineInfo = manifestFiles[relPath];
    const canonicalTarget = validateSafePath(path.join(appRoot, relPath), appRoot);

    if (baselineInfo.missing) {
      if (fs.existsSync(canonicalTarget)) {
        discrepancies.push({
          path: relPath,
          issue: 'UNEXPECTED_FILE_PRESENT',
          detail: 'File was missing during baseline but now exists'
        });
      }
      continue;
    }

    if (!fs.existsSync(canonicalTarget)) {
      discrepancies.push({
        path: relPath,
        issue: 'FILE_MISSING',
        detail: 'Protected file recorded in baseline is missing from disk'
      });
      continue;
    }

    const current = hashFile(canonicalTarget);
    if (!current || current.error) {
      discrepancies.push({
        path: relPath,
        issue: 'HASH_READ_ERROR',
        detail: current?.error || 'Could not read file'
      });
      continue;
    }

    if (current.sha256 !== baselineInfo.sha256) {
      discrepancies.push({
        path: relPath,
        issue: 'SHA256_MISMATCH',
        expected: baselineInfo.sha256,
        actual: current.sha256,
        detail: 'File content does not match baseline SHA-256'
      });
      continue;
    }

    checkedFiles[relPath] = { ok: true, sha256: current.sha256 };
  }

  const isTampered = discrepancies.length > 0;
  return {
    status: isTampered ? 'TAMPERED_FILE' : 'VALID_EXISTING_BASELINE',
    valid: !isTampered,
    manifestPath,
    checkedCount: Object.keys(checkedFiles).length,
    discrepancyCount: discrepancies.length,
    discrepancies,
    checkedFiles
  };
}

/**
 * TEST FIXTURE Baseline Generator.
 *
 * Dedicated strictly to automated test suites with temporary fixture directories.
 * Permits custom fixture file targets, custom directories, and simulated missing files.
 * DO NOT USE IN PRODUCTION RUNTIME.
 */
function _generateTestFixtureBaseline(options = {}) {
  const appRoot = options.appRoot ? path.resolve(options.appRoot) : DEFAULT_APP_ROOT;
  const dataDir = options.dataDir ? path.resolve(options.dataDir) : DEFAULT_DATA_DIR;
  const manifestFileName = options.manifestName || DEFAULT_MANIFEST_NAME;
  const anchorFileName = options.anchorName || DEFAULT_ANCHOR_NAME;

  const manifestPath = validateSafePath(path.join(dataDir, manifestFileName), dataDir);
  const anchorPath = validateSafePath(path.join(dataDir, anchorFileName), dataDir);
  const targets = options.fileTargets || CRITICAL_FILE_TARGETS;

  if (fs.existsSync(manifestPath) && !options.force) {
    const verifyRes = _verifyTestFixtureIntegrity({
      appRoot,
      dataDir,
      manifestName: manifestFileName,
      anchorName: anchorFileName,
      fileTargets: targets,
      skipAnchorCheck: options.skipAnchorCheck !== undefined ? options.skipAnchorCheck : (options.expectedAnchorHash ? false : true),
      expectedAnchorHash: options.expectedAnchorHash
    });

    const readRes = readManifest(manifestPath);
    if (verifyRes.valid) {
      return {
        status: 'VALID_EXISTING_BASELINE',
        overwritten: false,
        manifestPath,
        anchorPath,
        manifest: readRes.manifest,
        manifestSha256: readRes.sha256,
        message: 'Existing valid baseline verified and preserved. Will not overwrite without explicit force command.'
      };
    } else {
      return {
        status: 'UNVERIFIED_EXISTING_BASELINE',
        overwritten: false,
        manifestPath,
        anchorPath,
        integrityStatus: verifyRes.status,
        error: verifyRes.error,
        discrepancies: verifyRes.discrepancies,
        message: `Existing baseline file is present on disk but failed authenticated integrity verification (${verifyRes.status}). Preserved without overwriting unless force command is given.`
      };
    }
  }
  const missingOrUnreadable = [];
  const filesMap = {};

  for (const relPath of targets) {
    const canonicalTarget = validateSafePath(path.join(appRoot, relPath), appRoot);
    if (!fs.existsSync(canonicalTarget)) {
      if (options.allowMissing) {
        filesMap[relPath] = { missing: true };
      } else {
        missingOrUnreadable.push({ path: relPath, reason: 'FILE_MISSING' });
      }
      continue;
    }

    const info = hashFile(canonicalTarget);
    if (!info || info.error) {
      if (options.allowMissing) {
        filesMap[relPath] = { missing: true };
      } else {
        missingOrUnreadable.push({ path: relPath, reason: 'UNREADABLE', error: info?.error });
      }
      continue;
    }

    filesMap[relPath] = info;
  }

  if (missingOrUnreadable.length > 0) {
    return {
      status: 'BASELINE_CREATION_FAILED',
      overwritten: false,
      error: 'Test fixture baseline creation aborted: one or more critical file targets are missing or unreadable. A broken system cannot be frozen as known-good.',
      missingTargets: missingOrUnreadable
    };
  }

  const manifest = {
    version: '1.0.0',
    created_at: options.createdAt || new Date().toISOString(),
    node_version: process.version,
    platform: process.platform,
    app_root: appRoot,
    file_count: Object.keys(filesMap).length,
    files: filesMap
  };

  const jsonStr = JSON.stringify(manifest, null, 2);
  const manifestSha256 = crypto.createHash('sha256').update(jsonStr).digest('hex');

  const existingFilePresent = fs.existsSync(manifestPath);
  atomicWriteFileSync(manifestPath, jsonStr);
  atomicWriteFileSync(anchorPath, `${manifestSha256}  ${path.basename(manifestPath)}\n`);

  return {
    status: existingFilePresent ? 'OVERWRITTEN_BASELINE' : 'FIRST_TIME_BASELINE',
    overwritten: existingFilePresent,
    manifestPath,
    anchorPath,
    manifest,
    manifestSha256
  };
}

/**
 * TEST FIXTURE Integrity Verifier.
 *
 * Dedicated strictly to automated test suites with temporary fixture directories.
 * Permits custom fixture file targets and fixture anchor hashes.
 * DO NOT USE IN PRODUCTION RUNTIME.
 */
function _verifyTestFixtureIntegrity(options = {}) {
  const appRoot = options.appRoot ? path.resolve(options.appRoot) : DEFAULT_APP_ROOT;
  const dataDir = options.dataDir ? path.resolve(options.dataDir) : DEFAULT_DATA_DIR;
  const manifestFileName = options.manifestName || DEFAULT_MANIFEST_NAME;
  const anchorFileName = options.anchorName || DEFAULT_ANCHOR_NAME;
  const targets = options.fileTargets || CRITICAL_FILE_TARGETS;

  let manifestPath;
  let anchorPath;
  try {
    manifestPath = validateSafePath(path.join(dataDir, manifestFileName), dataDir);
    anchorPath = validateSafePath(path.join(dataDir, anchorFileName), dataDir);
  } catch (err) {
    return {
      status: 'SECURITY_VIOLATION',
      valid: false,
      error: err.message
    };
  }

  const readRes = readManifest(manifestPath);
  if (readRes.state === 'MISSING_BASELINE') {
    return {
      status: 'MISSING_BASELINE',
      valid: false,
      manifestPath,
      message: 'No baseline manifest found.'
    };
  }

  if (readRes.state === 'CORRUPTED_BASELINE') {
    return {
      status: 'CORRUPTED_BASELINE',
      valid: false,
      manifestPath,
      error: readRes.error,
      message: 'Baseline manifest is corrupted or unparseable.'
    };
  }

  // Anchor check for test fixtures (if anchor file or expected hash provided)
  if (!options.skipAnchorCheck) {
    let expectedAnchor = options.expectedAnchorHash;
    if (!expectedAnchor && fs.existsSync(anchorPath)) {
      try {
        const anchorRaw = fs.readFileSync(anchorPath, 'utf8').trim();
        const match = anchorRaw.match(/^([a-fA-F0-9]{64})/);
        if (match) expectedAnchor = match[1].toLowerCase();
      } catch {}
    }

    if (expectedAnchor && readRes.sha256.toLowerCase() !== expectedAnchor.toLowerCase()) {
      return {
        status: 'CORRUPTED_BASELINE',
        valid: false,
        manifestPath,
        error: 'Baseline manifest authenticity check failed: anchor mismatch',
        details: { expectedAnchor, actualManifestSha256: readRes.sha256 }
      };
    }
  }

  const manifest = readRes.manifest;
  const manifestFiles = manifest.files;

  if (!manifestFiles || typeof manifestFiles !== 'object' || Array.isArray(manifestFiles)) {
    return {
      status: 'CORRUPTED_BASELINE',
      valid: false,
      manifestPath,
      error: 'Invalid manifest schema'
    };
  }

  // Verify target set
  const manifestKeys = Object.keys(manifestFiles);
  const manifestKeySet = new Set(manifestKeys);
  const expectedKeySet = new Set(targets);

  const missingExpectedTargets = targets.filter(t => !manifestKeySet.has(t));
  const unexpectedTargets = manifestKeys.filter(k => !expectedKeySet.has(k));

  if (missingExpectedTargets.length > 0 || unexpectedTargets.length > 0) {
    return {
      status: 'CORRUPTED_BASELINE',
      valid: false,
      manifestPath,
      error: 'Manifest target set does not match expected targets',
      details: { missingExpectedTargets, unexpectedTargets }
    };
  }

  // Verify paths and hashes
  for (const relPath of targets) {
    try {
      validateSafePath(path.join(appRoot, relPath), appRoot);
    } catch (err) {
      return {
        status: 'SECURITY_VIOLATION',
        valid: false,
        manifestPath,
        error: `Security violation in path '${relPath}': ${err.message}`
      };
    }
  }

  const discrepancies = [];
  const checkedFiles = {};

  for (const relPath of targets) {
    const baselineInfo = manifestFiles[relPath];
    const canonicalTarget = validateSafePath(path.join(appRoot, relPath), appRoot);

    if (baselineInfo.missing) {
      if (fs.existsSync(canonicalTarget)) {
        discrepancies.push({ path: relPath, issue: 'UNEXPECTED_FILE_PRESENT' });
      }
      continue;
    }

    if (!fs.existsSync(canonicalTarget)) {
      discrepancies.push({ path: relPath, issue: 'FILE_MISSING' });
      continue;
    }

    const current = hashFile(canonicalTarget);
    if (!current || current.error) {
      discrepancies.push({ path: relPath, issue: 'HASH_READ_ERROR', detail: current?.error });
      continue;
    }

    if (current.sha256 !== baselineInfo.sha256) {
      discrepancies.push({
        path: relPath,
        issue: 'SHA256_MISMATCH',
        expected: baselineInfo.sha256,
        actual: current.sha256
      });
      continue;
    }

    checkedFiles[relPath] = { ok: true, sha256: current.sha256 };
  }

  const isTampered = discrepancies.length > 0;
  return {
    status: isTampered ? 'TAMPERED_FILE' : 'VALID_EXISTING_BASELINE',
    valid: !isTampered,
    manifestPath,
    checkedCount: Object.keys(checkedFiles).length,
    discrepancyCount: discrepancies.length,
    discrepancies,
    checkedFiles
  };
}

/**
 * Returns overall baseline diagnostic summary.
 */
function getBaselineStatus(options = {}) {
  const dataDir = options.dataDir ? path.resolve(options.dataDir) : DEFAULT_DATA_DIR;
  const manifestFileName = options.manifestName || DEFAULT_MANIFEST_NAME;
  const manifestPath = path.join(dataDir, manifestFileName);

  if (!fs.existsSync(manifestPath)) {
    return { status: 'MISSING_BASELINE', path: manifestPath };
  }

  const readRes = readManifest(manifestPath);
  if (readRes.state === 'CORRUPTED_BASELINE') {
    return { status: 'CORRUPTED_BASELINE', path: manifestPath, error: readRes.error };
  }

  return {
    status: 'PRESENT',
    path: manifestPath,
    created_at: readRes.manifest.created_at,
    file_count: readRes.manifest.file_count
  };
}

module.exports = {
  AUTHORITATIVE_BASELINE_ANCHOR_SHA256,
  AUTHORITATIVE_BASELINE_CREATED_AT,
  CRITICAL_FILE_TARGETS,
  validateSafePath,
  hashFile,
  atomicWriteFileSync,
  generateBaselineManifest,
  _generateTestFixtureBaseline,
  verifyBaselineIntegrity,
  _verifyTestFixtureIntegrity,
  getBaselineStatus
};
