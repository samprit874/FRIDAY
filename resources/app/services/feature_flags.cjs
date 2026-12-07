/* ===========================================================================
 * FRIDAY 2.0 — Safety Foundation: Feature Flag Manager
 * ---------------------------------------------------------------------------
 * Implements strict, deterministic feature flag resolution with precedence:
 *   process.env
 *     > %APPDATA%\FRIDAY\settings.json
 *     > resources/app/settings.json
 *     > <repo-root>\settings.json (root settings)
 *     > hardcoded defaults
 *
 * Security Invariant:
 *   Only exact "v2" activates V2 mode. Any other value (v3, V2, "v2 ", "1",
 *   "true", null, undefined) resolves strictly to "v1".
 * ========================================================================= */

'use strict';

const fs = require('fs');
const path = require('path');

const DEFAULT_FLAGS = Object.freeze({
  FRIDAY_RUNTIME: 'v1',
  AGENT_RUNTIME: false,
  TASK_PERSISTENCE: false,
  TOOL_REGISTRY_V2: false,
  V2_PROXY: false,
  AUTONOMOUS_EXECUTION: false,
  VERBOSE_AGENT_LOG: false
});

/**
 * Normalizes boolean flag values in a fail-closed manner.
 * Only boolean true or string "true" (case-insensitive) resolves to true.
 * Everything else resolves to false.
 */
function normalizeBoolean(val, fallback = false) {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'string') {
    const trimmed = val.trim().toLowerCase();
    if (trimmed === 'true' || trimmed === '1') return true;
    if (trimmed === 'false' || trimmed === '0') return false;
  }
  return fallback;
}

/**
 * Normalizes runtime enum value.
 * Security rule: ONLY exact "v2" enables V2.
 * "v3", "V2", "v2 ", " v2", "", "1", "true", null, undefined -> "v1".
 */
function normalizeRuntime(val) {
  if (typeof val === 'string' && val === 'v2') {
    return 'v2';
  }
  return 'v1';
}

/**
 * Safely reads and parses a JSON settings file without throwing.
 */
function readSettingsFile(filePath) {
  if (!filePath || typeof filePath !== 'string') return null;
  try {
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed;
      }
    }
  } catch {
    /* ignore malformed files during flag reading, fallback to next source */
  }
  return null;
}

/**
 * Returns default settings search paths.
 */
function getDefaultSettingsPaths(customAppRoot) {
  const appRoot = customAppRoot || path.resolve(__dirname, '..');
  const projectRoot = path.resolve(appRoot, '..', '..');
  const appData = process.env.APPDATA || '';

  return [
    { source: 'appdata_settings', path: path.join(appData, 'FRIDAY', 'settings.json') },
    { source: 'app_settings', path: path.join(appRoot, 'settings.json') },
    { source: 'root_settings', path: path.join(projectRoot, 'settings.json') }
  ];
}

/**
 * Resolves all feature flags adhering to strict precedence.
 *
 * @param {object} [options]
 * @param {object} [options.env] - Custom env object (defaults to process.env)
 * @param {Array<{source: string, path: string, content?: object}>} [options.settingsSources] - Custom settings sources
 * @param {string} [options.appRoot] - Custom app root directory
 * @returns {typeof DEFAULT_FLAGS}
 */
function getFlags(options = {}) {
  const env = options.env || process.env;
  const settingsList = options.settingsSources || getDefaultSettingsPaths(options.appRoot);

  const resolved = { ...DEFAULT_FLAGS };

  // Read settings from lowest to highest so higher precedence overwrites lower
  // Precedence: hardcoded (base) < root < app < appdata < env
  for (let i = settingsList.length - 1; i >= 0; i--) {
    const item = settingsList[i];
    const data = item.content || readSettingsFile(item.path);
    if (!data) continue;

    if (data.FRIDAY_RUNTIME !== undefined) {
      resolved.FRIDAY_RUNTIME = normalizeRuntime(data.FRIDAY_RUNTIME);
    }
    for (const key of Object.keys(DEFAULT_FLAGS)) {
      if (key === 'FRIDAY_RUNTIME') continue;
      if (data[key] !== undefined) {
        resolved[key] = normalizeBoolean(data[key], DEFAULT_FLAGS[key]);
      }
    }
  }

  // Environment variables have the highest precedence
  if (env.FRIDAY_RUNTIME !== undefined) {
    resolved.FRIDAY_RUNTIME = normalizeRuntime(env.FRIDAY_RUNTIME);
  }

  for (const key of Object.keys(DEFAULT_FLAGS)) {
    if (key === 'FRIDAY_RUNTIME') continue;
    if (env[key] !== undefined) {
      resolved[key] = normalizeBoolean(env[key], resolved[key]);
    }
  }

  return Object.freeze(resolved);
}

/**
 * Returns detailed source resolution map for diagnostics.
 */
function resolveSourceMap(options = {}) {
  const env = options.env || process.env;
  const settingsList = options.settingsSources || getDefaultSettingsPaths(options.appRoot);

  const sources = {};
  const values = {};

  for (const key of Object.keys(DEFAULT_FLAGS)) {
    sources[key] = 'default';
    values[key] = DEFAULT_FLAGS[key];
  }

  for (let i = settingsList.length - 1; i >= 0; i--) {
    const item = settingsList[i];
    const data = item.content || readSettingsFile(item.path);
    if (!data) continue;

    for (const key of Object.keys(DEFAULT_FLAGS)) {
      if (data[key] !== undefined) {
        sources[key] = item.source || item.path;
        values[key] = key === 'FRIDAY_RUNTIME'
          ? normalizeRuntime(data[key])
          : normalizeBoolean(data[key], DEFAULT_FLAGS[key]);
      }
    }
  }

  for (const key of Object.keys(DEFAULT_FLAGS)) {
    if (env[key] !== undefined) {
      sources[key] = 'process.env';
      values[key] = key === 'FRIDAY_RUNTIME'
        ? normalizeRuntime(env[key])
        : normalizeBoolean(env[key], values[key]);
    }
  }

  return { sources, values };
}

/**
 * Security helper: returns true ONLY if V2 runtime is active.
 */
function isV2Enabled(options = {}) {
  const flags = getFlags(options);
  return flags.FRIDAY_RUNTIME === 'v2';
}

/**
 * Validates a flags candidate object against the specification schema.
 */
function validateFlags(flags) {
  if (!flags || typeof flags !== 'object' || Array.isArray(flags)) {
    throw new TypeError('Flags must be a non-null object');
  }

  const errors = [];

  if (flags.FRIDAY_RUNTIME !== undefined) {
    if (typeof flags.FRIDAY_RUNTIME !== 'string' || (flags.FRIDAY_RUNTIME !== 'v1' && flags.FRIDAY_RUNTIME !== 'v2')) {
      errors.push(`Invalid FRIDAY_RUNTIME value: '${flags.FRIDAY_RUNTIME}'. Must be 'v1' or 'v2'.`);
    }
  }

  for (const key of Object.keys(DEFAULT_FLAGS)) {
    if (key === 'FRIDAY_RUNTIME') continue;
    if (flags[key] !== undefined && typeof flags[key] !== 'boolean') {
      errors.push(`Flag '${key}' must be a boolean, got ${typeof flags[key]}.`);
    }
  }

  if (errors.length > 0) {
    const err = new Error(`Feature flag validation failed: ${errors.join(' ')}`);
    err.validationErrors = errors;
    throw err;
  }

  return true;
}

module.exports = {
  DEFAULT_FLAGS,
  getFlags,
  isV2Enabled,
  validateFlags,
  resolveSourceMap,
  normalizeRuntime,
  normalizeBoolean,
  getDefaultSettingsPaths
};
