/* ===========================================================================
 * FRIDAY 2.0 — Safety Foundation: Health Check Subsystem
 * ---------------------------------------------------------------------------
 * Validates runtime semantics, file integrity, configuration validity,
 * database connectivity, and active service signatures.
 *
 * Core Guarantees:
 *   - Semantic verification, not merely file/port existence.
 *   - Zero data leakage: Never echoes arbitrary remote payload fields in diagnostics.
 *   - Defensive redaction applied to all diagnostic reports.
 *   - Strict repository-derived structural invariants (zero weak JSON fallbacks).
 *   - Strict SemVer 2.0.0 validation for desktop agent version.
 *   - Rogue process detection: Non-FRIDAY services on expected ports are flagged.
 *   - Real non-destructive SQLite verification (SELECT 1).
 *   - Secret redaction: Zero secrets, tokens, or passwords leaked into reports.
 * ========================================================================= */

'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const { DatabaseSync } = require('node:sqlite');
const { getFlags } = require('./feature_flags.cjs');
const { redactSecrets } = require('./recovery_manager.cjs');

const DEFAULT_APP_ROOT = path.resolve(__dirname, '..');

const REQUIRED_FILES = Object.freeze([
  'electron/main.cjs',
  'dist/server.cjs',
  'package.json'
]);

const REQUIRED_BINARIES = Object.freeze([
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
  'bin/FastWindow.exe'
]);

// Official SemVer 2.0.0 Regular Expression
const SEMVER_REGEX = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;

/**
 * Performs a timed HTTP GET request returning parsed JSON or string body.
 */
function fetchEndpoint(urlStr, timeoutMs = 1500) {
  return new Promise((resolve) => {
    try {
      const parsedUrl = new URL(urlStr);
      const req = http.get({
        hostname: parsedUrl.hostname,
        port: parsedUrl.port,
        path: parsedUrl.pathname + parsedUrl.search,
        timeout: timeoutMs
      }, (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', chunk => { raw += chunk; });
        res.on('end', () => {
          let json = null;
          try { json = JSON.parse(raw); } catch {}
          resolve({
            ok: res.statusCode >= 200 && res.statusCode < 300,
            statusCode: res.statusCode,
            headers: res.headers,
            body: raw,
            json
          });
        });
      });

      req.on('timeout', () => {
        req.destroy();
        resolve({ ok: false, error: 'TIMEOUT', detail: `Request exceeded ${timeoutMs}ms` });
      });

      req.on('error', (err) => {
        resolve({ ok: false, error: 'CONNECTION_REFUSED', detail: redactSecrets(err.message) });
      });
    } catch (err) {
      resolve({ ok: false, error: 'INVALID_URL', detail: redactSecrets(err.message) });
    }
  });
}

/**
 * Validates Desktop Agent service signature on Port 8765.
 * Strictly verifies status, agent name, tool count, and SemVer 2.0.0 version format.
 * Never echoes arbitrary remote payload fields to prevent credential leakage.
 */
function verifyDesktopAgentSignature(res) {
  if (!res || !res.ok) {
    return {
      status: res?.error === 'CONNECTION_REFUSED' ? 'offline' : 'unhealthy',
      error: res?.error || 'HTTP_ERROR',
      detail: redactSecrets(res?.detail) || `HTTP ${res?.statusCode}`
    };
  }

  const data = res.json;
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return {
      status: 'unhealthy',
      error: 'ROGUE_PROCESS',
      detail: 'Port 8765 responded with non-JSON data'
    };
  }

  // Strict FRIDAY Desktop Agent invariants
  const failureReasons = [];
  if (data.status !== 'ok') failureReasons.push('invalid status');
  if (data.agent !== 'FRIDAY Desktop Agent') failureReasons.push('invalid agent identifier');
  if (typeof data.version !== 'string' || !SEMVER_REGEX.test(data.version)) failureReasons.push('invalid version format');
  if (typeof data.tool_count !== 'number' || !Number.isInteger(data.tool_count) || (data.tool_count !== 58 && data.tool_count !== 84)) {
    failureReasons.push('invalid tool count');
  }

  if (failureReasons.length > 0) {
    return {
      status: 'unhealthy',
      error: 'ROGUE_PROCESS',
      detail: `Port 8765 signature violates FRIDAY Desktop Agent invariants: ${failureReasons.join(', ')}`
    };
  }

  return {
    status: 'ok',
    agent: data.agent,
    version: data.version,
    tool_count: data.tool_count
  };
}

/**
 * Validates Memory Backup service signature on Port 3030.
 * Never echoes arbitrary remote payload fields to prevent credential leakage.
 */
function verifyMemoryBackupSignature(res) {
  if (!res || !res.ok) {
    return {
      status: res?.error === 'CONNECTION_REFUSED' ? 'offline' : 'unhealthy',
      error: res?.error || 'HTTP_ERROR',
      detail: redactSecrets(res?.detail) || `HTTP ${res?.statusCode}`
    };
  }

  const data = res.json;
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return {
      status: 'unhealthy',
      error: 'ROGUE_PROCESS',
      detail: 'Port 3030 responded with non-JSON data'
    };
  }

  // Strict FRIDAY Memory Backup invariants
  const failureReasons = [];
  if (data.ok !== true) failureReasons.push('ok is not true');
  if (typeof data.sourceFile !== 'string' || !data.sourceFile.toLowerCase().endsWith('memories.json')) failureReasons.push('invalid sourceFile');
  if (typeof data.backupDir !== 'string' || data.backupDir.length === 0) failureReasons.push('invalid backupDir');
  if (typeof data.pid !== 'number' || !Number.isInteger(data.pid) || data.pid <= 0) failureReasons.push('invalid pid');
  if (typeof data.uptime !== 'number' || data.uptime < 0) failureReasons.push('invalid uptime');

  if (failureReasons.length > 0) {
    return {
      status: 'unhealthy',
      error: 'ROGUE_PROCESS',
      detail: `Port 3030 signature violates FRIDAY Memory Backup invariants: ${failureReasons.join(', ')}`
    };
  }

  return {
    status: 'ok',
    pid: data.pid,
    uptime: data.uptime
  };
}

/**
 * Validates Backend Server signature on Port 3000.
 *
 * Exclusively enforces repository-derived structural invariants from dist/index.html:
 *   - <title>FRIDAY</title>
 *   - /assets/index-
 *   - Structural DOM markers (friday-desktop, friday-inapp-screen-glow, etc.)
 *
 * Rogue JSON or non-SPA responses on Port 3000 are rejected as ROGUE_PROCESS.
 */
function verifyBackendServerSignature(res) {
  if (!res || !res.ok) {
    return {
      status: res?.error === 'CONNECTION_REFUSED' ? 'offline' : 'unhealthy',
      error: res?.error || 'HTTP_ERROR',
      detail: redactSecrets(res?.detail) || `HTTP ${res?.statusCode}`
    };
  }

  // Backend responds with HTML (Root SPA served by server.cjs at /)
  if (typeof res.body === 'string') {
    const body = res.body;
    // Strict repository-derived structural invariants from dist/index.html:
    const hasTitle = body.includes('<title>FRIDAY</title>');
    const hasViteAssets = body.includes('/assets/index-');
    const hasFridayDomMarker = body.includes('friday-desktop') ||
                               body.includes('friday-inapp-screen-glow') ||
                               body.includes('friday-now-playing-hud') ||
                               body.includes('window.__fridayHandleSystemResume');

    if (hasTitle && hasViteAssets && hasFridayDomMarker) {
      return {
        status: 'ok',
        detail: 'FRIDAY Backend Server active (SPA structure verified)'
      };
    }
  }

  // Any non-matching HTML, arbitrary JSON, or forgeable payload on Port 3000 is rejected
  return {
    status: 'unhealthy',
    error: 'ROGUE_PROCESS',
    detail: 'Port 3000 responded but content failed authoritative FRIDAY Backend SPA structural invariants'
  };
}

/**
 * Validates a JSON configuration file safely without leaking secrets.
 */
function validateConfigFile(filePath, label) {
  if (!fs.existsSync(filePath)) {
    return { exists: false, status: 'missing', label };
  }

  try {
    const content = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(content);

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { exists: true, status: 'malformed', label, error: 'Root is not an object' };
    }

    // Safely list keys without exposing any values
    const keys = Object.keys(parsed);
    return {
      exists: true,
      status: 'valid',
      label,
      keyCount: keys.length,
      keysPresent: keys
    };
  } catch (err) {
    return { exists: true, status: 'malformed', label, error: redactSecrets(err.message) };
  }
}

/**
 * Validates SQLite database connection and runs a harmless SELECT 1 query.
 */
function validateDatabase(dbPath) {
  if (!fs.existsSync(dbPath)) {
    return { status: 'missing', path: dbPath };
  }

  let db = null;
  try {
    // Open in read-only mode to prevent any modification
    db = new DatabaseSync(dbPath, { readOnly: true });
    const stmt = db.prepare('SELECT 1 AS alive;');
    const row = stmt.get();

    if (row && row.alive === 1) {
      return { status: 'ok', path: dbPath, queryOk: true };
    } else {
      return { status: 'unhealthy', path: dbPath, error: 'Unexpected query result' };
    }
  } catch (err) {
    return { status: 'unhealthy', path: dbPath, error: redactSecrets(err.message) };
  } finally {
    if (db) {
      try { db.close(); } catch {}
    }
  }
}

/**
 * Runs the comprehensive FRIDAY health check.
 * Applies defensive redaction on the entire diagnostic report before returning.
 *
 * @param {object} [options]
 * @param {string} [options.appRoot]
 * @param {boolean} [options.checkServices=true]
 * @param {string} [options.desktopAgentUrl]
 * @param {string} [options.serverUrl]
 * @param {string} [options.backupUrl]
 * @param {string} [options.dbPath]
 * @param {object} [options.flags]
 */
async function runHealthCheck(options = {}) {
  const appRoot = options.appRoot ? path.resolve(options.appRoot) : DEFAULT_APP_ROOT;
  const flags = options.flags || getFlags({ appRoot });
  const checkServices = options.checkServices !== false;

  const checks = {
    files: {},
    binaries: {},
    config: {},
    database: {},
    services: {}
  };

  let hasUnhealthy = false;
  let hasDegraded = false;

  // 1. Validate Files
  for (const rel of REQUIRED_FILES) {
    const full = path.join(appRoot, rel);
    const exists = fs.existsSync(full);
    checks.files[rel] = { exists, status: exists ? 'ok' : 'missing' };
    if (!exists) hasUnhealthy = true;
  }

  // 2. Validate Binaries
  for (const rel of REQUIRED_BINARIES) {
    const full = path.join(appRoot, rel);
    const exists = fs.existsSync(full);
    checks.binaries[rel] = { exists, status: exists ? 'ok' : 'missing' };
    if (!exists) hasDegraded = true;
  }

  // 3. Validate Configuration (Redacting secrets)
  const settingsCandidates = [
    path.join(appRoot, 'settings.json'),
    path.join(process.env.APPDATA || '', 'FRIDAY', 'settings.json')
  ];

  for (const p of settingsCandidates) {
    const res = validateConfigFile(p, path.basename(p));
    checks.config[p] = res;
    if (res.status === 'malformed') hasUnhealthy = true;
  }

  const secretsPath = path.join(appRoot, 'secrets.json');
  if (fs.existsSync(secretsPath)) {
    const secRes = validateConfigFile(secretsPath, 'secrets.json');
    checks.config[secretsPath] = secRes;
    if (secRes.status === 'malformed') hasUnhealthy = true;
  }

  // 4. Validate Database
  const dbCandidate = options.dbPath || path.join(appRoot, 'friday_project_index.sqlite');
  checks.database[dbCandidate] = validateDatabase(dbCandidate);
  if (checks.database[dbCandidate].status === 'unhealthy') {
    hasUnhealthy = true;
  } else if (checks.database[dbCandidate].status === 'missing') {
    hasDegraded = true;
  }

  // 5. Validate Services
  if (checkServices) {
    const agentUrl = options.desktopAgentUrl || 'http://127.0.0.1:8765/health';
    const serverUrl = options.serverUrl || 'http://127.0.0.1:3000/';
    const backupUrl = options.backupUrl || 'http://127.0.0.1:3030/api/memory-backups/health';

    const [agentRes, serverRes, backupRes] = await Promise.all([
      fetchEndpoint(agentUrl, options.timeoutMs || 1500),
      fetchEndpoint(serverUrl, options.timeoutMs || 1500),
      fetchEndpoint(backupUrl, options.timeoutMs || 1500)
    ]);

    const agentSig = verifyDesktopAgentSignature(agentRes);
    const serverSig = verifyBackendServerSignature(serverRes);
    const backupSig = verifyMemoryBackupSignature(backupRes);

    checks.services['desktop_agent_8765'] = agentSig;
    checks.services['backend_server_3000'] = serverSig;
    checks.services['memory_backup_3030'] = backupSig;

    // Service Aggregation Rules:
    // 1. Rogue process on ANY port is an immediate UNHEALTHY security state
    if (agentSig.error === 'ROGUE_PROCESS' || serverSig.error === 'ROGUE_PROCESS' || backupSig.error === 'ROGUE_PROCESS') {
      hasUnhealthy = true;
    }

    // 2. Core Backend Server (Port 3000) is a REQUIRED service.
    // If Port 3000 is offline, timeout, or unhealthy, overall health CANNOT be ok.
    if (serverSig.status !== 'ok') {
      hasUnhealthy = true;
    }

    // 3. Secondary Services (Desktop Agent 8765, Memory Backup 3030).
    // If a secondary service is offline/timeout/unhealthy (but not rogue), system is DEGRADED.
    if (agentSig.status !== 'ok' && agentSig.error !== 'ROGUE_PROCESS') {
      hasDegraded = true;
    }
    if (backupSig.status !== 'ok' && backupSig.error !== 'ROGUE_PROCESS') {
      hasDegraded = true;
    }
  }

  let overallStatus = 'ok';
  if (hasUnhealthy) {
    overallStatus = 'unhealthy';
  } else if (hasDegraded) {
    overallStatus = 'degraded';
  }

  const report = {
    status: overallStatus,
    timestamp: new Date().toISOString(),
    runtime: flags.FRIDAY_RUNTIME,
    checks
  };

  // Defensive deep redaction of all report contents
  return redactSecrets(report);
}

module.exports = {
  REQUIRED_FILES,
  REQUIRED_BINARIES,
  SEMVER_REGEX,
  runHealthCheck,
  fetchEndpoint,
  verifyDesktopAgentSignature,
  verifyMemoryBackupSignature,
  verifyBackendServerSignature,
  validateConfigFile,
  validateDatabase
};
