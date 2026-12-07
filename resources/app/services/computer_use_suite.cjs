/* ===========================================================================
 * FRIDAY 2.0 — Services: Advanced Computer-Use Action Suite
 * ---------------------------------------------------------------------------
 * High-level, human-like desktop automation primitives powered by 4-tier
 * physical grounding (UIA, Window, OCR, and Gemini Vision).
 *
 * Capabilities:
 *   - smartClick: 4-tier element grounding + Win32 click.
 *   - smartType: Focus grounding + optional field clear + native typing.
 *   - manageWindow: Focus, maximize, minimize, restore, snap, and close.
 *   - fillForm: Multi-field sequential visual form completion.
 *   - troubleshootVisualErrors: Screen inspection and dismissal of blocking modals.
 * ========================================================================= */

'use strict';

const path = require('path');
const { Grounder } = require('../agent/world/grounder.cjs');
const desktopCap = require('../agent/runtime/capabilities/desktop.cjs');
const perceptionCap = require('../agent/runtime/capabilities/perception.cjs');
const { defaultGeminiPool, REASONING_TIERS } = require('../agent/runtime/gemini_key_pool.cjs');
const { defaultVisualGrounder } = require('../agent/world/visual_grounder.cjs');

// Lazy-load ClickEngine classes
let ClickEngineModule = null;
function getClickEngineModule() {
  if (ClickEngineModule === null) {
    try {
      ClickEngineModule = require('../agent/world/click_engine.cjs');
    } catch {
      ClickEngineModule = false;
    }
  }
  return ClickEngineModule;
}

class ComputerUseSuite {
  constructor(options = {}) {
    this.grounder = options.grounder || new Grounder({ visualGrounder: defaultVisualGrounder });
    this.geminiPool = options.geminiPool || defaultGeminiPool;
    this.logger = options.logger || console;
    this._clickEngine = options.clickEngine || null;
  }

  /**
   * Grounds target element via 4 tiers and performs physical click.
   * Enhanced: Routes through ClickEngine for caching, confidence-based
   * routing, and instrumentation when available. Falls back to the
   * original Grounder-based path if ClickEngine is not loaded.
   */
  async smartClick(target, options = {}) {
    // Try ClickEngine path (cache-aware, instrumented, confidence-routed)
    let engine = this._clickEngine;
    
    if (!engine) {
      const mod = getClickEngineModule();
      if (mod) {
        // If the grounder was overridden (e.g. in tests), create a custom engine.
        // Otherwise use the optimized default singleton.
        if (this.grounder !== mod.defaultClickEngine.grounder) {
          this._clickEngine = new mod.ClickEngine({
            grounder: this.grounder,
            logger: this.logger
          });
          engine = this._clickEngine;
        } else {
          engine = mod.defaultClickEngine;
        }
      }
    }

    if (engine) {
      try {
        const result = await engine.click(target, options);
        // Return backward-compatible structure
        return {
          success: result.success,
          target: result.target,
          cx: result.cx,
          cy: result.cy,
          tier: result.tier || 0,
          source: result.source || 'CLICK_ENGINE',
          bounds: result.bounds || null,
          confidence: result.confidence,
          metrics: result.metrics
        };
      } catch (err) {
        // If ClickEngine throws ElementNotFoundError, propagate it
        if (err.code === 'ERR_ELEMENT_NOT_FOUND') throw err;
        // For other ClickEngine errors, fall back to original path
        this.logger.warn(`[ComputerUseSuite] ClickEngine error, falling back to Grounder: ${err.message}`);
      }
    }

    // Original Grounder-based path (preserved for backward compatibility)
    let cx = null;
    let cy = null;
    let source = 'COORDINATES';
    let tier = 0;
    let bounds = null;

    // 1. Direct coordinate support: options.x/y or "x,y" string
    const optX = options.x !== undefined && options.x !== null ? Number(options.x) : NaN;
    const optY = options.y !== undefined && options.y !== null ? Number(options.y) : NaN;
    if (!isNaN(optX) && !isNaN(optY)) {
      cx = Math.round(optX);
      cy = Math.round(optY);
    } else if (typeof target === 'string' && /^\s*(\d+)\s*,\s*(\d+)\s*$/.test(target)) {
      const match = target.match(/^\s*(\d+)\s*,\s*(\d+)\s*$/);
      cx = parseInt(match[1], 10);
      cy = parseInt(match[2], 10);
    } else {
      if (!target || typeof target !== 'string') {
        throw new TypeError('target string or numeric coordinates (x, y) are required for smartClick.');
      }
      const grounded = await this.grounder.groundElement(target, options);
      cx = grounded.cx;
      cy = grounded.cy;
      source = grounded.source;
      tier = grounded.tier;
      bounds = grounded.bounds;
    }

    if (cx === null || cy === null || isNaN(cx) || isNaN(cy)) {
      throw new Error(`Invalid click target coordinates: (${cx}, ${cy}) for target: "${target}"`);
    }

    // Clamp to physical screen boundaries
    const screenRes = desktopCap.getScreenResolution();
    cx = Math.max(0, Math.min(screenRes.width - 1, cx));
    cy = Math.max(0, Math.min(screenRes.height - 1, cy));

    const button = (options.button || 'left').toLowerCase();
    const isDouble = Boolean(options.double);

    // FastClick.exe expects args[2] to be 'double', 'right', or 'left'
    const btnArg = isDouble ? 'double' : (button === 'right' ? 'right' : 'left');
    const args = [String(cx), String(cy), btnArg];

    const clickRes = await desktopCap.invokeDesktopBinary('FastClick', args);
    if (!clickRes.success) {
      throw new Error(`Physical click at (${cx}, ${cy}) failed: ${clickRes.stderr || clickRes.error}`);
    }

    this.logger.log(`[ComputerUseSuite] 🖱️ Smart Click at (${cx}, ${cy}) via ${source} [Target: "${target}"]`);

    return {
      success: true,
      target,
      cx,
      cy,
      tier,
      source,
      bounds
    };
  }

  /**
   * Focuses an input field, optionally clears it, and types text.
   */
  async smartType(target, text, options = {}) {
    if (text === undefined || text === null) {
      throw new TypeError('text string is required for smartType.');
    }

    const strText = String(text);

    // If target provided, focus and click input field first
    if (target && typeof target === 'string') {
      try {
        await this.smartClick(target, options);
        await new Promise(r => setTimeout(r, 150));
      } catch (err) {
        this.logger.warn(`[ComputerUseSuite] Could not click target "${target}" before typing: ${err.message}`);
      }
    }

    // Optional field clear: Ctrl+A, Backspace
    if (options.clearFirst) {
      await desktopCap.invokeDesktopBinary('FastKeys', ['ctrl+a']);
      await new Promise(r => setTimeout(r, 80));
      await desktopCap.invokeDesktopBinary('FastKeys', ['backspace']);
      await new Promise(r => setTimeout(r, 80));
    }

    // Physical typing
    const typeRes = await desktopCap.invokeDesktopBinary('FastType', [strText]);
    if (!typeRes.success) {
      throw new Error(`Physical typing failed: ${typeRes.stderr || typeRes.error}`);
    }

    // Optional Enter
    if (options.pressEnter) {
      await new Promise(r => setTimeout(r, 100));
      await desktopCap.invokeDesktopBinary('FastKeys', ['enter']);
    }

    this.logger.log(`[ComputerUseSuite] ⌨️ Smart Typed ${strText.length} chars into "${target || 'active window'}"`);

    return {
      success: true,
      target: target || null,
      charsTyped: strText.length,
      pressedEnter: Boolean(options.pressEnter)
    };
  }

  /**
   * Manages desktop application windows (focus, snap, max, min, close).
   */
  async manageWindow(action, targetTitle, options = {}) {
    if (!action || typeof action !== 'string') {
      throw new TypeError('action string is required for manageWindow.');
    }

    const act = action.toLowerCase();
    const title = String(targetTitle || '').trim();

    switch (act) {
      case 'focus':
        return await desktopCap.invokeDesktopBinary('FastWindow', ['focus', title]);
      case 'maximize':
      case 'max':
        return await desktopCap.invokeDesktopBinary('FastWindow', ['max', title]);
      case 'minimize':
      case 'min':
        return await desktopCap.invokeDesktopBinary('FastWindow', ['min', title]);
      case 'restore':
        return await desktopCap.invokeDesktopBinary('FastWindow', ['restore', title]);
      case 'close':
        return await desktopCap.invokeDesktopBinary('FastWindow', ['close', title]);
      case 'snap_left':
        await desktopCap.invokeDesktopBinary('FastWindow', ['focus', title]);
        await new Promise(r => setTimeout(r, 100));
        return await desktopCap.invokeDesktopBinary('FastKeys', ['win+left']);
      case 'snap_right':
        await desktopCap.invokeDesktopBinary('FastWindow', ['focus', title]);
        await new Promise(r => setTimeout(r, 100));
        return await desktopCap.invokeDesktopBinary('FastKeys', ['win+right']);
      default:
        throw new Error(`Unknown window action '${action}'. Supported: focus, max, min, restore, close, snap_left, snap_right.`);
    }
  }

  /**
   * Sequentially fills multiple form fields with values.
   */
  async fillForm(fields, options = {}) {
    if (!Array.isArray(fields) || fields.length === 0) {
      throw new TypeError('fields array is required for fillForm.');
    }

    const results = [];
    for (let i = 0; i < fields.length; i++) {
      const f = fields[i];
      if (f.type === 'click') {
        const cRes = await this.smartClick(f.target, options);
        results.push({ field: f.target, action: 'click', success: cRes.success });
      } else {
        const tRes = await this.smartType(f.target, f.value, {
          clearFirst: f.clearFirst !== false,
          pressEnter: Boolean(f.pressEnter)
        });
        results.push({ field: f.target, action: 'type', value: f.value, success: tRes.success });
      }
      await new Promise(r => setTimeout(r, 200));
    }

    return {
      success: true,
      fieldsCount: fields.length,
      results
    };
  }

  /**
   * Inspects screen for unexpected blocking dialogs/modals and attempts diagnosis/dismissal.
   */
  async troubleshootVisualErrors(options = {}) {
    const cap = await perceptionCap.captureScreen();
    if (!cap.ok || !cap.base64) {
      return { hasError: false, message: 'Screen capture unavailable' };
    }

    const prompt = `Analyze this Windows desktop screenshot.
Are there any unexpected error dialogs, crash popups, warning alerts, or blocking modals visible?
If so, provide the label of the error and coordinates to dismiss it (e.g. "OK", "Close", "Cancel").

Respond ONLY with this JSON structure:
{
  "hasBlockingDialog": boolean,
  "dialogType": "ERROR" | "WARNING" | "PERMISSION" | "CONFIRMATION" | "NONE",
  "message": "Summary of dialog text",
  "dismissButton": {
    "label": "OK" | "Close" | "Cancel" | "None",
    "box_2d": [ymin, xmin, ymax, xmax]
  }
}`;

    const res = await this.geminiPool.generateContent({
      contents: [
        {
          role: 'user',
          parts: [
            { text: prompt },
            { inlineData: { mimeType: 'image/jpeg', data: cap.base64 } }
          ]
        }
      ],
      reasoningTier: REASONING_TIERS.MEDIUM,
      schema: {
        type: 'OBJECT',
        properties: {
          hasBlockingDialog: { type: 'BOOLEAN' },
          dialogType: { type: 'STRING' },
          message: { type: 'STRING' },
          dismissButton: {
            type: 'OBJECT',
            properties: {
              label: { type: 'STRING' },
              box_2d: { type: 'ARRAY', items: { type: 'INTEGER' } }
            }
          }
        },
        required: ['hasBlockingDialog']
      }
    });

    let analysis = {};
    try {
      analysis = JSON.parse(res.text);
    } catch {
      return { hasBlockingDialog: false };
    }

    if (analysis.hasBlockingDialog && analysis.dismissButton && Array.isArray(analysis.dismissButton.box_2d) && options.autoDismiss) {
      const [ymin, xmin, ymax, xmax] = analysis.dismissButton.box_2d;
      const normCx = (xmin + xmax) / 2;
      const normCy = (ymin + ymax) / 2;
      const { getScreenResolution } = require('../agent/world/visual_grounder.cjs');
      const scr = getScreenResolution();
      const cx = Math.round((normCx / 1000) * scr.width);
      const cy = Math.round((normCy / 1000) * scr.height);

      this.logger.log(`[ComputerUseSuite] 🚨 Auto-dismissing blocking ${analysis.dialogType} dialog at (${cx}, ${cy})`);
      await desktopCap.invokeDesktopBinary('FastClick', [String(cx), String(cy)]);
      return {
        hasBlockingDialog: true,
        dismissed: true,
        details: analysis
      };
    }

    return {
      hasBlockingDialog: Boolean(analysis.hasBlockingDialog),
      dismissed: false,
      details: analysis
    };
  }
}

const defaultComputerUseSuite = new ComputerUseSuite();

module.exports = {
  ComputerUseSuite,
  defaultComputerUseSuite
};
