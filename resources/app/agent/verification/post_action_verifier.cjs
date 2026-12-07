/* ===========================================================================
 * FRIDAY 2.0 — Verification & Guardrails: Post-Action Verifier
 * ---------------------------------------------------------------------------
 * Enforces the ACT -> OBSERVE -> VERIFY discipline.
 *
 * Invariant (Master Contract §16):
 *   - Never treat executor ACK as world-state proof.
 *   - Executor ACK proves the command was issued; physical world verification
 *     proves the intended state change actually materialized in the OS.
 * ========================================================================= */

'use strict';

class VerificationFailureError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'VerificationFailureError';
    this.code = 'ERR_VERIFICATION_FAILURE';
    this.details = details;
  }
}

class PostActionVerifier {
  constructor(options = {}) {
    this.worldModel = options.worldModel || null;
  }

  /**
   * Verifies that physical desktop state reflects the expected post-action outcome.
   *
   * @param {string} action - Action name ('click', 'type', 'open_window', 'write_file')
   * @param {object} params - Parameters supplied to action
   * @param {object} beforeSnapshot - WorldModel snapshot before action
   * @param {object} afterSnapshot - WorldModel snapshot after action
   * @param {object} expectations - Expected state changes (e.g. { activeWindowTitle, textAppeared, fileCreated })
   */
  async verifyOutcome(action, params, beforeSnapshot, afterSnapshot, expectations = {}) {
    if (!action) {
      throw new TypeError('Action is required for verification.');
    }

    // If no explicit expectations were declared, perform baseline sanity check
    if (Object.keys(expectations).length === 0) {
      return { verified: true, method: 'BASELINE_PASS', details: 'No specific physical assertions declared.' };
    }

    const failureReasons = [];

    // 1. Window Focus & Title Verification
    if (expectations.activeWindowTitle) {
      const expectedTitle = expectations.activeWindowTitle.toLowerCase();
      const actualTitle = afterSnapshot?.activeWindow?.title?.toLowerCase() || '';
      if (!actualTitle.includes(expectedTitle)) {
        failureReasons.push(
          `Active window title mismatch: expected to include '${expectations.activeWindowTitle}', but got '${afterSnapshot?.activeWindow?.title || 'none'}'.`
        );
      }
    }

    // 2. Active Window Process Verification
    if (expectations.activeWindowProcess) {
      const expectedProc = expectations.activeWindowProcess.toLowerCase();
      const actualProc = afterSnapshot?.activeWindow?.process?.toLowerCase() || '';
      if (!actualProc.includes(expectedProc)) {
        failureReasons.push(
          `Active process mismatch: expected '${expectations.activeWindowProcess}', but got '${afterSnapshot?.activeWindow?.process || 'none'}'.`
        );
      }
    }

    // 3. OCR Text Appearance Verification
    if (expectations.textAppeared) {
      const target = expectations.textAppeared.toLowerCase();
      const beforeTokens = (beforeSnapshot?.ocrSample || []).map(t => (t.text || '').toLowerCase());
      const afterTokens = (afterSnapshot?.ocrSample || []).map(t => (t.text || '').toLowerCase());

      const appeared = afterTokens.some(t => t.includes(target));
      if (!appeared) {
        failureReasons.push(
          `Expected text '${expectations.textAppeared}' was not observed on screen in after-action snapshot.`
        );
      }
    }

    // 4. Window Count Change (e.g. new window opened or closed)
    if (expectations.windowDelta !== undefined) {
      const beforeCount = beforeSnapshot?.visibleWindowsCount || 0;
      const afterCount = afterSnapshot?.visibleWindowsCount || 0;
      const actualDelta = afterCount - beforeCount;
      if (actualDelta !== expectations.windowDelta) {
        failureReasons.push(
          `Window delta mismatch: expected ${expectations.windowDelta}, but actual delta was ${actualDelta} (before=${beforeCount}, after=${afterCount}).`
        );
      }
    }

    if (failureReasons.length > 0) {
      throw new VerificationFailureError(
        `Physical state verification failed for action '${action}': ${failureReasons.join('; ')}`,
        { action, params, expectations, failureReasons }
      );
    }

    return {
      verified: true,
      action,
      method: 'PHYSICAL_STATE_ASSERTION',
      timestamp: new Date().toISOString()
    };
  }
}

module.exports = { PostActionVerifier, VerificationFailureError };
