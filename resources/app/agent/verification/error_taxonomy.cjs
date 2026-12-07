/* ===========================================================================
 * FRIDAY 2.0 — Verification & Metacognition: Error Taxonomy & Self-Critique
 * ---------------------------------------------------------------------------
 * Implements Astra §16:
 *   - Error Taxonomy: Classifies execution and verification faults into canonical
 *     classes (TOOL_NOT_FOUND, SCHEMA_VALIDATION_ERROR, TARGET_NOT_FOUND, etc.).
 *   - Automated Failure Classifier: Maps raw runtime errors and verification
 *     discrepancies to structured root causes.
 *   - Structured Self-Critique: Produces diagnostic root-cause analyses and
 *     actionable recovery remedies for agent loop scratchpads.
 * ========================================================================= */

'use strict';

const ERROR_CLASSES = Object.freeze({
  TOOL_NOT_FOUND: 'TOOL_NOT_FOUND',
  SCHEMA_VALIDATION_ERROR: 'SCHEMA_VALIDATION_ERROR',
  TARGET_NOT_FOUND: 'TARGET_NOT_FOUND',
  EXECUTION_TIMEOUT: 'EXECUTION_TIMEOUT',
  PERMISSION_OR_RISK_DENIED: 'PERMISSION_OR_RISK_DENIED',
  STATE_ASSERTION_MISMATCH: 'STATE_ASSERTION_MISMATCH',
  TRANSIENT_ENVIRONMENT_ERROR: 'TRANSIENT_ENVIRONMENT_ERROR',
  SYNTAX_OR_CODE_ERROR: 'SYNTAX_OR_CODE_ERROR',
  UNKNOWN_FAILURE: 'UNKNOWN_FAILURE'
});

class ErrorTaxonomyEngine {
  /**
   * Automatically classifies a step execution or verification failure.
   *
   * @param {string} toolName - Tool name
   * @param {object} params - Supplied parameters
   * @param {object} toolResult - Outcome from AsyncToolRegistry
   * @param {object} [verification] - Outcome from verification engine
   * @returns {object} Classification result { errorClass, rawError, isRecoverable }
   */
  classifyFailure(toolName, params = {}, toolResult = {}, verification = null) {
    const errorMsg = String(toolResult?.error || verification?.notes || '').toLowerCase();

    // 1. Tool missing from registry
    if (errorMsg.includes('not found in tool registry') || errorMsg.includes('does not exist in registry')) {
      return {
        errorClass: ERROR_CLASSES.TOOL_NOT_FOUND,
        rawError: toolResult.error,
        isRecoverable: true,
        reason: `Tool '${toolName}' is not registered.`
      };
    }

    // 2. Schema / Parameter validation
    if (errorMsg.includes('schema') || errorMsg.includes('required field') || errorMsg.includes('expected string') || errorMsg.includes('expected number') || errorMsg.includes('invalid type')) {
      return {
        errorClass: ERROR_CLASSES.SCHEMA_VALIDATION_ERROR,
        rawError: toolResult.error,
        isRecoverable: true,
        reason: `Parameters provided to '${toolName}' failed schema validation.`
      };
    }

    // 3. Execution Timeout
    if (errorMsg.includes('timed out') || errorMsg.includes('timeout')) {
      return {
        errorClass: ERROR_CLASSES.EXECUTION_TIMEOUT,
        rawError: toolResult.error,
        isRecoverable: true,
        reason: `Execution of '${toolName}' exceeded timeout threshold.`
      };
    }

    // 4. Permission / Risk Policy Blocked
    if (errorMsg.includes('riskpolicy') || errorMsg.includes('scope violation') || errorMsg.includes('blocked by security') || errorMsg.includes('lease temporarily unavailable')) {
      return {
        errorClass: ERROR_CLASSES.PERMISSION_OR_RISK_DENIED,
        rawError: toolResult.error,
        isRecoverable: false,
        reason: `Action '${toolName}' was blocked by security governance or resource lease contention.`
      };
    }

    // 5. Target UI element or window not found
    if (errorMsg.includes('elementnotfound') || errorMsg.includes('not visually identified') || errorMsg.includes('could not ground') || errorMsg.includes('not found on screen')) {
      return {
        errorClass: ERROR_CLASSES.TARGET_NOT_FOUND,
        rawError: toolResult.error || verification?.notes,
        isRecoverable: true,
        reason: `Physical target element or window for '${toolName}' could not be located.`
      };
    }

    // 6. Syntax or runtime code error
    if (errorMsg.includes('syntaxerror') || errorMsg.includes('referenceerror') || errorMsg.includes('typeerror') || errorMsg.includes('exited with code') || errorMsg.includes('exit code 1')) {
      return {
        errorClass: ERROR_CLASSES.SYNTAX_OR_CODE_ERROR,
        rawError: toolResult.error,
        isRecoverable: true,
        reason: `Code or command executed by '${toolName}' failed with a runtime or syntax error.`
      };
    }

    // 7. Physical state assertion mismatch (tool succeeded, but post-state did not change)
    if (toolResult?.success && verification && !verification.verified) {
      return {
        errorClass: ERROR_CLASSES.STATE_ASSERTION_MISMATCH,
        rawError: verification.notes,
        isRecoverable: true,
        reason: `Tool '${toolName}' reported success, but physical verification proved expected outcome did not materialize.`
      };
    }

    // 8. Transient network / rate limit
    if (errorMsg.includes('429') || errorMsg.includes('rate limit') || errorMsg.includes('econnrefused') || errorMsg.includes('enotfound')) {
      return {
        errorClass: ERROR_CLASSES.TRANSIENT_ENVIRONMENT_ERROR,
        rawError: toolResult.error,
        isRecoverable: true,
        reason: 'Temporary network connection or rate-limit cooldown.'
      };
    }

    return {
      errorClass: ERROR_CLASSES.UNKNOWN_FAILURE,
      rawError: toolResult.error || verification?.notes || 'Unknown error',
      isRecoverable: true,
      reason: 'General unclassified step failure.'
    };
  }

  /**
   * Formulates a structured self-critique with root cause diagnosis and remedy suggestions.
   *
   * @param {object} context
   * @param {string} context.goal - Active goal
   * @param {string} context.tool - Executed tool
   * @param {object} context.params - Tool parameters
   * @param {object} context.toolResult - Tool output
   * @param {object} context.verification - Verification output
   * @returns {object} Critique diagnostic
   */
  generateCritique(context) {
    const classification = this.classifyFailure(
      context.tool,
      context.params,
      context.toolResult,
      context.verification
    );

    let remedy = '';
    let suggestedAlternativeTools = [];

    switch (classification.errorClass) {
      case ERROR_CLASSES.TOOL_NOT_FOUND:
        remedy = `Search available tools using search_tools({ query: "${context.tool}" }) or check AsyncToolRegistry.`;
        suggestedAlternativeTools = ['search_tools'];
        break;

      case ERROR_CLASSES.SCHEMA_VALIDATION_ERROR:
        remedy = 'Check parameter types and required fields. Coerce strings to numbers/booleans or pass all required arguments.';
        break;

      case ERROR_CLASSES.TARGET_NOT_FOUND:
        remedy = 'Target is not visible or focused. Try inspect_screen to view current windows or use visual_ground for Gemini Vision coordinate detection.';
        suggestedAlternativeTools = ['inspect_screen', 'visual_ground', 'window_manager'];
        break;

      case ERROR_CLASSES.EXECUTION_TIMEOUT:
        remedy = 'Action hung or took too long. Consider reducing workload, increasing timeoutMs, or checking for blocking modal popups with troubleshoot_screen.';
        suggestedAlternativeTools = ['troubleshoot_screen', 'wait_condition'];
        break;

      case ERROR_CLASSES.PERMISSION_OR_RISK_DENIED:
        remedy = 'Action was blocked by risk policy. Do not attempt destructive OS operations; pick an approved safe alternative.';
        break;

      case ERROR_CLASSES.STATE_ASSERTION_MISMATCH:
        remedy = 'Command was issued but desired state change did not take effect. Re-inspect screen, verify focus, or try an alternative interaction method (e.g. smart_click vs desktop_action).';
        suggestedAlternativeTools = ['smart_click', 'window_manager', 'troubleshoot_screen'];
        break;

      case ERROR_CLASSES.SYNTAX_OR_CODE_ERROR:
        remedy = 'Fix script syntax or command flags. Inspect stderr output and test simpler atomic commands.';
        suggestedAlternativeTools = ['execute_code', 'hosted_shell'];
        break;

      case ERROR_CLASSES.TRANSIENT_ENVIRONMENT_ERROR:
        remedy = 'Transient issue detected. Wait briefly with wait_condition or retry with key pool rotation.';
        suggestedAlternativeTools = ['wait_condition'];
        break;

      default:
        remedy = 'Review previous step observations and try an alternate tool or different parameter combination.';
        break;
    }

    const diagnosisText = `[Self-Critique] Error Class: ${classification.errorClass}. Root Cause: ${classification.reason} Remedy: ${remedy}`;

    return {
      errorClass: classification.errorClass,
      isRecoverable: classification.isRecoverable,
      rootCause: classification.reason,
      remedy,
      suggestedAlternativeTools,
      diagnosisText,
      timestamp: Date.now()
    };
  }
}

const defaultErrorTaxonomy = new ErrorTaxonomyEngine();

module.exports = {
  ERROR_CLASSES,
  ErrorTaxonomyEngine,
  defaultErrorTaxonomy
};
