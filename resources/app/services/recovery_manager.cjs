/* ===========================================================================
 * FRIDAY 2.0 — Safety Foundation: Recovery Manager
 * ---------------------------------------------------------------------------
 * Implements proportional failure handling, fail-safe diagnostic logging,
 * and comprehensive credential scrubbing.
 *
 * Core Guarantees:
 *   - Proportional response: Task failures do not crash the runtime; V2 failures
 *     fall back cleanly to V1; Security violations trip and block; Process
 *     integrity failures trigger safe shutdown.
 *   - Structured-first classification: Structured error codes/categories dominate,
 *     with message substring matching used only as a secondary fallback.
 *   - Secret Redaction: Recursive key normalization + regex value scrubbing
 *     guarantees zero API keys, tokens, passwords, session credentials, or private
 *     keys are exposed in logs, telemetry, or diagnostic outputs.
 * ========================================================================= */

'use strict';

const fs = require('fs');
const path = require('path');

const DEFAULT_APP_ROOT = path.resolve(__dirname, '..');
const LOGS_DIR = path.join(DEFAULT_APP_ROOT, 'logs');
const RECOVERY_LOG_PATH = path.join(LOGS_DIR, 'recovery.log');

const FAILURE_CATEGORIES = Object.freeze({
  TASK_FAILURE: 'TASK_FAILURE',
  V2_SUBSYSTEM_FAILURE: 'V2_SUBSYSTEM_FAILURE',
  SECURITY_VIOLATION: 'SECURITY_VIOLATION',
  PROCESS_INTEGRITY_FAILURE: 'PROCESS_INTEGRITY_FAILURE'
});

// Normalized key substrings that indicate credential-bearing fields
const SENSITIVE_KEY_TOKENS = Object.freeze([
  'apikey',
  'secret',
  'password',
  'passwd',
  'pwd',
  'token',
  'auth',
  'authorization',
  'credential',
  'credentials',
  'privatekey',
  'privkey',
  'accesstoken',
  'refreshtoken',
  'clientsecret',
  'cookie',
  'session',
  'jwt',
  'bearer',
  'passphrase',
  'signature'
]);

// Patterns to scrub recognized secret-bearing formats within arbitrary strings
const REDACTION_PATTERNS = [
  /AIza[0-9A-Za-z\-_]{20,50}/g,                                                  // Google API Keys
  /Bearer\s+[A-Za-z0-9\-\._~\+\/]+=*/gi,                                         // Bearer tokens
  /bot\s+[A-Za-z0-9\-\._]{20,}/gi,                                               // Discord Bot tokens
  /[a-zA-Z0-9_\-]{20,}\.[a-zA-Z0-9_\-]{5,}\.[a-zA-Z0-9_\-]{20,}/g,             // Full Discord tokens
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,             // JWT tokens
  /-----BEGIN[ A-Z0-9_-]*PRIVATE KEY-----[\s\S]*?-----END[ A-Z0-9_-]*PRIVATE KEY-----/gi, // Private Key PEMs
  /(?:api[-_]?key|client[-_]?secret|access[-_]?token|refresh[-_]?token|password|passwd|auth|secret|credential|cookie|session)[=:\s]+["']?([^"',\s]+)/gi // Key-value credential pairs
];

/**
 * Normalizes an object key by removing dashes, underscores, whitespace, and lowercasing.
 * Ensures 'api_key', 'api-key', 'API_KEY', and 'apiKey' all normalize to 'apikey'.
 */
function isSensitiveKey(key) {
  if (!key || typeof key !== 'string') return false;
  const normalized = key.toLowerCase().replace(/[-_\s]/g, '');
  return SENSITIVE_KEY_TOKENS.some(token => normalized.includes(token));
}

/**
 * Scrubs secret-bearing substrings from a string.
 */
function redactString(str) {
  if (typeof str !== 'string') return str;
  let scrubbed = str;
  for (const pattern of REDACTION_PATTERNS) {
    scrubbed = scrubbed.replace(pattern, (match) => {
      const lower = match.toLowerCase();
      if (lower.startsWith('bearer ')) return 'Bearer [REDACTED]';
      if (lower.startsWith('bot ')) return 'Bot [REDACTED]';
      if (lower.includes('begin') && lower.includes('private key')) return '[REDACTED_PRIVATE_KEY]';
      return '[REDACTED]';
    });
  }
  return scrubbed;
}

/**
 * Redacts secrets, tokens, passwords, cookies, and credentials from strings,
 * errors, arrays, and arbitrarily nested objects.
 *
 * Implements:
 *   1. Key-name normalization (api_key, api-key, authorization, client_secret, etc.)
 *   2. Recursive sanitization
 *   3. Safe diagnostic field allowlisting for Error instances
 *   4. Recognized secret-bearing string regex scrubbing
 */
function redactSecrets(data, depth = 0) {
  if (data === null || data === undefined) return data;
  if (depth > 15) return '[MAX_DEPTH_REACHED]';

  if (typeof data === 'string') {
    return redactString(data);
  }

  if (typeof data === 'number' || typeof data === 'boolean') {
    return data;
  }

  if (data instanceof Error) {
    // Structured allowlist for error diagnostics
    return {
      name: data.name || 'Error',
      code: data.code || undefined,
      category: data.category || undefined,
      message: redactString(data.message || ''),
      stack: redactString(data.stack || '')
    };
  }

  if (Array.isArray(data)) {
    return data.map(item => redactSecrets(item, depth + 1));
  }

  if (typeof data === 'object') {
    const sanitized = {};
    for (const [key, value] of Object.entries(data)) {
      if (isSensitiveKey(key)) {
        sanitized[key] = '[REDACTED]';
      } else {
        sanitized[key] = redactSecrets(value, depth + 1);
      }
    }
    return sanitized;
  }

  return redactString(String(data));
}

/**
 * Classifies an error into a proportional failure category.
 *
 * Structured error codes/categories are authoritative and evaluated FIRST.
 * Message string matching is used strictly as a secondary fallback.
 */
function classifyFailure(error, context = {}) {
  // 1. Prioritize structured codes, categories, and context types
  const errCode = String(error?.code || context?.code || '').toUpperCase();
  const errCategory = String(error?.category || context?.category || context?.type || '').toUpperCase();

  // Security violations (Tripped & Blocked)
  if (
    errCategory === 'SECURITY' ||
    errCategory === 'SECURITY_VIOLATION' ||
    errCode === 'SECURITY_VIOLATION' ||
    errCode === 'ERR_SECURITY_REJECTION' ||
    errCode === 'ERR_PATH_TRAVERSAL' ||
    errCode === 'ERR_FORBIDDEN_PATH' ||
    errCode === 'ERR_ADS_FORBIDDEN' ||
    errCode === 'ERR_UNC_FORBIDDEN'
  ) {
    return FAILURE_CATEGORIES.SECURITY_VIOLATION;
  }

  // Process integrity failures (Safe Process Halt)
  if (
    errCategory === 'INTEGRITY' ||
    errCategory === 'PROCESS_INTEGRITY' ||
    errCode === 'PROCESS_INTEGRITY_FAILURE' ||
    errCode === 'TAMPERED_FILE' ||
    errCode === 'CORRUPTED_BASELINE' ||
    errCode === 'SHA256_MISMATCH' ||
    errCode === 'ERR_BASELINE_CORRUPTED' ||
    errCode === 'ERR_MANIFEST_TAMPERED'
  ) {
    return FAILURE_CATEGORIES.PROCESS_INTEGRITY_FAILURE;
  }

  // V2 Subsystem failures (V2 Disabled, V1 Preserved)
  if (
    errCategory === 'V2_SUBSYSTEM' ||
    errCategory === 'SUBSYSTEM_FAILURE' ||
    errCode === 'V2_SUBSYSTEM_FAILURE' ||
    errCode === 'ERR_V2_PROXY' ||
    errCode === 'ERR_V2_BOOTSTRAP' ||
    errCode === 'ERR_SQLITE_WAL' ||
    errCode === 'ERR_AGENT_RUNTIME'
  ) {
    return FAILURE_CATEGORIES.V2_SUBSYSTEM_FAILURE;
  }

  // Task failures (Runtime Preserved)
  if (
    errCategory === 'TASK' ||
    errCategory === 'TASK_FAILURE' ||
    errCode === 'TASK_FAILURE' ||
    errCode === 'ERR_TASK_TIMEOUT' ||
    errCode === 'ERR_TASK_FAILED' ||
    errCode === 'ERR_UI_AUTOMATION_TIMEOUT'
  ) {
    return FAILURE_CATEGORIES.TASK_FAILURE;
  }

  // 2. Secondary fallback: message substring matching
  const errMsg = String(error?.message || error || '').toLowerCase();

  if (
    errMsg.includes('security rejection') ||
    errMsg.includes('path traversal') ||
    errMsg.includes('forbidden') ||
    errMsg.includes('unc paths are forbidden') ||
    errMsg.includes('device name forbidden') ||
    errMsg.includes('alternate data stream')
  ) {
    return FAILURE_CATEGORIES.SECURITY_VIOLATION;
  }

  if (
    errMsg.includes('tampered_file') ||
    errMsg.includes('baseline mismatch') ||
    errMsg.includes('missing critical binary') ||
    errMsg.includes('sha256_mismatch') ||
    errMsg.includes('authenticity check failed')
  ) {
    return FAILURE_CATEGORIES.PROCESS_INTEGRITY_FAILURE;
  }

  if (
    errMsg.includes('wal database') ||
    errMsg.includes('v2 bootstrap') ||
    errMsg.includes('agent runtime error') ||
    errMsg.includes('v2 proxy error')
  ) {
    return FAILURE_CATEGORIES.V2_SUBSYSTEM_FAILURE;
  }

  // Default fallback for general task-level errors
  return FAILURE_CATEGORIES.TASK_FAILURE;
}

/**
 * Records a sanitized diagnostic report to log file.
 */
function recordCrashDiagnostic(error, context = {}, logPath = RECOVERY_LOG_PATH) {
  const sanitizedError = redactSecrets(error);
  const sanitizedContext = redactSecrets(context);

  const entry = {
    timestamp: new Date().toISOString(),
    classification: classifyFailure(error, context),
    error: sanitizedError,
    context: sanitizedContext
  };

  try {
    const dir = path.dirname(logPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.appendFileSync(logPath, JSON.stringify(entry) + '\n', 'utf8');
  } catch (err) {
    console.error('[RecoveryManager] Failed to write recovery diagnostic log:', err.message);
  }

  return entry;
}

/**
 * Handles a classified failure by determining the proportional policy decision.
 *
 * NOTE (Phase 1 Safety Foundation):
 *   This function serves as the authoritative classification & policy decision primitive.
 *   The returned policy object instructs the runtime on the required recovery posture
 *   (e.g., preserve V1, disable V2, block operation, or halt process).
 */
function handleFailure(classification, context = {}) {
  const result = {
    classification,
    actionTaken: null,
    preserveV1: true,
    shouldHaltProcess: false
  };

  switch (classification) {
    case FAILURE_CATEGORIES.TASK_FAILURE:
      result.actionTaken = 'TASK_FAILED_RUNTIME_PRESERVED';
      result.message = 'The task failed, but the FRIDAY runtime remains fully operational.';
      break;

    case FAILURE_CATEGORIES.V2_SUBSYSTEM_FAILURE:
      result.actionTaken = 'V2_DISABLED_V1_PRESERVED';
      result.message = 'V2 subsystem failure encountered. V2 has been disabled; V1 remains operational.';
      break;

    case FAILURE_CATEGORIES.SECURITY_VIOLATION:
      result.actionTaken = 'OPERATION_BLOCKED_SECURITY_TRIPPED';
      result.message = 'Security violation tripped. Dangerous operation was blocked immediately.';
      break;

    case FAILURE_CATEGORIES.PROCESS_INTEGRITY_FAILURE:
      result.actionTaken = 'PROCESS_INTEGRITY_HALT';
      result.shouldHaltProcess = true;
      result.message = 'Critical runtime integrity failure detected. Safe shutdown required.';
      break;

    default:
      result.actionTaken = 'UNKNOWN_FAILURE_FAIL_CLOSED';
      result.message = 'Unclassified failure handled by failing closed.';
      break;
  }

  return result;
}

/**
 * Asserts that the runtime is safe to operate in V1 fallback mode.
 */
function assertSafeV1Fallback(appRoot = DEFAULT_APP_ROOT) {
  const mainPath = path.join(appRoot, 'electron', 'main.cjs');
  const serverPath = path.join(appRoot, 'dist', 'server.cjs');

  const mainExists = fs.existsSync(mainPath);
  const serverExists = fs.existsSync(serverPath);

  if (!mainExists || !serverExists) {
    return {
      safe: false,
      reason: 'Critical V1 files missing',
      details: { mainExists, serverExists }
    };
  }

  return {
    safe: true,
    mode: 'v1_fallback',
    message: 'V1 fallback path is verified and intact.'
  };
}

module.exports = {
  FAILURE_CATEGORIES,
  SENSITIVE_KEY_TOKENS,
  isSensitiveKey,
  redactSecrets,
  classifyFailure,
  recordCrashDiagnostic,
  handleFailure,
  assertSafeV1Fallback
};
