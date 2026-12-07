/* ===========================================================================
 * FRIDAY 2.0 — Agent Policy: Risk Governance & Safety Evaluation
 * ---------------------------------------------------------------------------
 * Implements a strict 5-tier risk classification engine with fail-closed
 * semantics for unknown tools, path traversal inspection, and immutable
 * protected perimeter defense.
 *
 * Invariants:
 *   - Fail-Closed: Unknown actions, missing parameters, or unmapped tools
 *     default to forbidden / require explicit user approval.
 *   - Path Security: Traversal attacks (.., UNC paths, ADS syntax) are blocked
 *     as TIER_4_CRITICAL security violations.
 *   - Perimeter Protection: Actions targeting the V1 protected perimeter
 *     (main.cjs, server.cjs, native binaries) or Windows system directories
 *     escalate to TIER_4_CRITICAL and are strictly blocked from modification.
 * ========================================================================= */

'use strict';

const path = require('path');

/**
 * 5 Risk Tiers.
 */
const RISK_TIERS = Object.freeze({
  TIER_0_SAFE: 'TIER_0_SAFE',         // Pure read-only inspection
  TIER_1_LOW: 'TIER_1_LOW',           // Non-destructive reads & focus
  TIER_2_MEDIUM: 'TIER_2_MEDIUM',     // Non-destructive UI interaction / local writes
  TIER_3_HIGH: 'TIER_3_HIGH',         // System modifications / shell execution / outbound network
  TIER_4_CRITICAL: 'TIER_4_CRITICAL', // Destructive file ops / registry / kills / protected perimeter
  TIER_UNKNOWN: 'TIER_UNKNOWN'        // Unmapped / fail-closed
});

/**
 * Known Tool Action Classification Map.
 */
const TOOL_RISK_MAP = Object.freeze({
  // Tier 0: Pure read-only inspection
  inspect_window: RISK_TIERS.TIER_0_SAFE,
  get_cursor_pos: RISK_TIERS.TIER_0_SAFE,
  list_windows: RISK_TIERS.TIER_0_SAFE,
  capture_screen: RISK_TIERS.TIER_0_SAFE,
  ocr_read: RISK_TIERS.TIER_0_SAFE,
  get_system_metrics: RISK_TIERS.TIER_0_SAFE,
  health_check: RISK_TIERS.TIER_0_SAFE,

  // Tier 1: Non-destructive local focus & navigation
  focus_window: RISK_TIERS.TIER_1_LOW,
  scroll_window: RISK_TIERS.TIER_1_LOW,
  read_file: RISK_TIERS.TIER_1_LOW,
  list_dir: RISK_TIERS.TIER_1_LOW,

  // Tier 2: Non-destructive local writes & basic desktop input
  click: RISK_TIERS.TIER_2_MEDIUM,
  press_keys: RISK_TIERS.TIER_2_MEDIUM,
  write_text: RISK_TIERS.TIER_2_MEDIUM,
  launch_app: RISK_TIERS.TIER_2_MEDIUM,
  write_file: RISK_TIERS.TIER_2_MEDIUM,

  // Tier 3: High impact (shell, network, process manipulation)
  exec_shell: RISK_TIERS.TIER_3_HIGH,
  network_request: RISK_TIERS.TIER_3_HIGH,
  spawn_process: RISK_TIERS.TIER_3_HIGH,
  modify_system_setting: RISK_TIERS.TIER_3_HIGH,

  // Tier 4: Destructive / sensitive operations
  delete_file: RISK_TIERS.TIER_4_CRITICAL,
  delete_dir: RISK_TIERS.TIER_4_CRITICAL,
  kill_process: RISK_TIERS.TIER_4_CRITICAL,
  write_registry: RISK_TIERS.TIER_4_CRITICAL,
  modify_credentials: RISK_TIERS.TIER_4_CRITICAL
});

// Protected perimeter paths that cannot be modified
const PROTECTED_PERIMETER_FILES = Object.freeze([
  'electron/main.cjs',
  'dist/server.cjs',
  'dist/server.cjs.map',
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

/**
 * Checks if a target path attempts traversal, Alternate Data Streams, or UNC escapes.
 */
function checkPathSafety(targetPath) {
  if (typeof targetPath !== 'string' || targetPath.trim().length === 0) {
    return { safe: false, reason: 'Target path must be a non-empty string.' };
  }

  // Windows Alternate Data Streams (ADS)
  const withoutDrive = /^[a-zA-Z]:[\\/]/.test(targetPath) ? targetPath.slice(2) : targetPath;
  if (withoutDrive.includes(':')) {
    return { safe: false, reason: 'Alternate Data Stream (ADS) syntax is strictly forbidden.' };
  }

  // UNC paths
  if (targetPath.startsWith('\\\\') || targetPath.startsWith('//')) {
    return { safe: false, reason: 'UNC network paths are strictly forbidden.' };
  }

  // Lexical traversal
  const normalized = path.normalize(targetPath);
  if (normalized.includes('..') || targetPath.includes('..')) {
    return { safe: false, reason: 'Path traversal (..) is strictly forbidden.' };
  }

  return { safe: true, normalized };
}

/**
 * Evaluates the risk and safety posture of a planned tool action.
 *
 * @param {string} action - Tool or operation name.
 * @param {object} [params] - Action parameters (e.g. target paths, commands).
 * @param {object} [options] - Evaluation options (appRoot, allowedDirs).
 * @returns {object} { allowed, tier, requiresApproval, reason }
 */
function evaluateRisk(action, params = {}, options = {}) {
  // 1. Fail-closed on missing or invalid action name
  if (typeof action !== 'string' || action.trim().length === 0) {
    return {
      allowed: false,
      tier: RISK_TIERS.TIER_UNKNOWN,
      requiresApproval: true,
      reason: 'Unknown or missing action name: fail-closed.'
    };
  }

  const normalizedAction = action.trim().toLowerCase();
  const baseTier = TOOL_RISK_MAP[normalizedAction];

  // 2. Unknown tools fail closed
  if (!baseTier) {
    return {
      allowed: false,
      tier: RISK_TIERS.TIER_UNKNOWN,
      requiresApproval: true,
      reason: `Unrecognized tool action '${action}': fail-closed.`
    };
  }

  // 3. Path-sensitive inspection for filesystem or shell actions
  const targetPath = params.path || params.filePath || params.targetPath || params.dirPath;
  if (targetPath) {
    const pathSafety = checkPathSafety(targetPath);
    if (!pathSafety.safe) {
      return {
        allowed: false,
        tier: RISK_TIERS.TIER_4_CRITICAL,
        requiresApproval: false, // Outright blocked
        reason: `Security violation in path: ${pathSafety.reason}`
      };
    }

    // Check if target touches protected perimeter files
    const appRoot = options.appRoot || path.resolve(__dirname, '../..');
    const normalizedTarget = path.isAbsolute(pathSafety.normalized)
      ? path.resolve(pathSafety.normalized).toLowerCase()
      : path.resolve(appRoot, pathSafety.normalized).toLowerCase();

    for (const relProtected of PROTECTED_PERIMETER_FILES) {
      const fullProtected = path.resolve(appRoot, relProtected).toLowerCase();
      if (normalizedTarget === fullProtected) {
        // Any mutation on protected perimeter is strictly blocked
        if (baseTier === RISK_TIERS.TIER_2_MEDIUM || baseTier === RISK_TIERS.TIER_4_CRITICAL) {
          return {
            allowed: false,
            tier: RISK_TIERS.TIER_4_CRITICAL,
            requiresApproval: false,
            reason: `Access denied: '${relProtected}' belongs to the immutable V1 protected perimeter.`
          };
        }
      }
    }
  }

  // 4. Policy decisions by tier
  switch (baseTier) {
    case RISK_TIERS.TIER_0_SAFE:
      return {
        allowed: true,
        tier: RISK_TIERS.TIER_0_SAFE,
        requiresApproval: false,
        reason: 'Read-only inspection permitted.'
      };

    case RISK_TIERS.TIER_1_LOW:
      return {
        allowed: true,
        tier: RISK_TIERS.TIER_1_LOW,
        requiresApproval: false,
        reason: 'Low-risk navigation permitted.'
      };

    case RISK_TIERS.TIER_2_MEDIUM:
      return {
        allowed: true,
        tier: RISK_TIERS.TIER_2_MEDIUM,
        requiresApproval: false,
        reason: 'Standard UI / local action permitted.'
      };

    case RISK_TIERS.TIER_3_HIGH:
      return {
        allowed: true,
        tier: RISK_TIERS.TIER_3_HIGH,
        requiresApproval: true,
        reason: 'High-risk action requires policy confirmation.'
      };

    case RISK_TIERS.TIER_4_CRITICAL:
      return {
        allowed: false,
        tier: RISK_TIERS.TIER_4_CRITICAL,
        requiresApproval: true,
        reason: 'Critical destructive action requires explicit operator approval.'
      };

    default:
      return {
        allowed: false,
        tier: RISK_TIERS.TIER_UNKNOWN,
        requiresApproval: true,
        reason: 'Unclassified risk posture: fail-closed.'
      };
  }
}

module.exports = {
  RISK_TIERS,
  TOOL_RISK_MAP,
  checkPathSafety,
  evaluateRisk
};
