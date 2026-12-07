/* ===========================================================================
 * FRIDAY 2.0 — Memory & Skills: Hardened Procedural Memory (Macros)
 * ---------------------------------------------------------------------------
 * Catalogs high-confidence, verified action sequences with fail-closed
 * size limits, secret scrubbing, and provenance tracking.
 * ========================================================================= */

'use strict';

const { redactSecrets } = require('../../services/recovery_manager.cjs');

const MAX_PAYLOAD_BYTES = 1024 * 1024; // 1 MB limit

class ProceduralMemory {
  constructor() {
    this.macros = new Map(); // macroId -> macroObject
  }

  /**
   * Registers a procedural macro action template with payload validation.
   */
  registerMacro(macroId, name, goalPattern, actionSequence, provenance = {}) {
    if (!macroId || !name || !actionSequence || !Array.isArray(actionSequence)) {
      throw new TypeError('macroId, name, and actionSequence array are required.');
    }

    // Scrub and size-check action sequence
    const scrubbedSequence = redactSecrets(actionSequence);
    const jsonSequence = JSON.stringify(scrubbedSequence);
    if (Buffer.byteLength(jsonSequence, 'utf8') > MAX_PAYLOAD_BYTES) {
      throw new Error(`Macro registration rejected: actionSequence exceeds maximum allowed payload limit of ${MAX_PAYLOAD_BYTES} bytes.`);
    }

    const scrubbedProvenance = redactSecrets(provenance);

    const macro = {
      macroId: String(macroId),
      name: redactSecrets(String(name)),
      goalPattern: goalPattern instanceof RegExp ? goalPattern : new RegExp(String(goalPattern), 'i'),
      actionSequence: scrubbedSequence,
      successCount: 1,
      failureCount: 0,
      confidence: 0.95,
      provenance: {
        sourceTaskId: scrubbedProvenance.sourceTaskId || null,
        author: scrubbedProvenance.author || 'system',
        createdAt: new Date().toISOString()
      }
    };

    this.macros.set(macroId, macro);
    return macro;
  }

  findMatchingMacro(goal) {
    if (!goal || typeof goal !== 'string') return null;

    let bestMatch = null;
    let highestConfidence = 0;

    for (const macro of this.macros.values()) {
      if (macro.goalPattern.test(goal)) {
        if (macro.confidence > highestConfidence) {
          highestConfidence = macro.confidence;
          bestMatch = macro;
        }
      }
    }

    return bestMatch;
  }

  recordOutcome(macroId, success) {
    const macro = this.macros.get(macroId);
    if (!macro) return;

    if (success) {
      macro.successCount += 1;
      macro.confidence = Math.min(1.0, macro.confidence + 0.02);
    } else {
      macro.failureCount += 1;
      macro.confidence = Math.max(0.1, macro.confidence - 0.15);
    }
  }

  getMacro(macroId) {
    return this.macros.get(macroId) || null;
  }

  listMacros() {
    return Array.from(this.macros.values());
  }
}

module.exports = { ProceduralMemory };
