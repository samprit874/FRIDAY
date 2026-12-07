'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  ERROR_CLASSES,
  ErrorTaxonomyEngine,
  defaultErrorTaxonomy
} = require('../agent/verification/error_taxonomy.cjs');

test('ErrorTaxonomy: Classifies TOOL_NOT_FOUND and produces discovery critique', () => {
  const engine = new ErrorTaxonomyEngine();
  const res = engine.classifyFailure('unknown_widget_tool', {}, {
    success: false,
    error: "Tool 'unknown_widget_tool' not found in tool registry."
  });

  assert.equal(res.errorClass, ERROR_CLASSES.TOOL_NOT_FOUND);
  assert.equal(res.isRecoverable, true);

  const critique = engine.generateCritique({
    goal: 'Click widget',
    tool: 'unknown_widget_tool',
    toolResult: { success: false, error: "Tool 'unknown_widget_tool' not found in tool registry." }
  });

  assert.match(critique.remedy, /search_tools/);
  assert.deepEqual(critique.suggestedAlternativeTools, ['search_tools']);
});

test('ErrorTaxonomy: Classifies SCHEMA_VALIDATION_ERROR and TARGET_NOT_FOUND', () => {
  const engine = new ErrorTaxonomyEngine();

  // Schema error
  const schemaRes = engine.classifyFailure('smart_click', {}, {
    success: false,
    error: "Parameter 'target' is required by schema"
  });
  assert.equal(schemaRes.errorClass, ERROR_CLASSES.SCHEMA_VALIDATION_ERROR);

  // Target not found error
  const targetRes = engine.classifyFailure('smart_click', { target: 'SaveButton' }, {
    success: false,
    error: "ElementNotFoundError: Could not ground element 'SaveButton' on screen"
  });
  assert.equal(targetRes.errorClass, ERROR_CLASSES.TARGET_NOT_FOUND);
  assert.equal(targetRes.isRecoverable, true);

  const critique = engine.generateCritique({
    goal: 'Save file',
    tool: 'smart_click',
    params: { target: 'SaveButton' },
    toolResult: { success: false, error: "Could not ground element 'SaveButton'" }
  });
  assert.ok(critique.suggestedAlternativeTools.includes('visual_ground'));
});

test('ErrorTaxonomy: Classifies STATE_ASSERTION_MISMATCH when action succeeds but verification fails', () => {
  const engine = new ErrorTaxonomyEngine();
  const mismatchRes = engine.classifyFailure(
    'desktop_action',
    { action: 'click', x: 100, y: 100 },
    { success: true },
    { verified: false, notes: 'Active window did not change' }
  );

  assert.equal(mismatchRes.errorClass, ERROR_CLASSES.STATE_ASSERTION_MISMATCH);
  assert.equal(mismatchRes.isRecoverable, true);

  const critique = engine.generateCritique({
    goal: 'Open settings',
    tool: 'desktop_action',
    params: { action: 'click' },
    toolResult: { success: true },
    verification: { verified: false, notes: 'Active window did not change' }
  });

  assert.match(critique.remedy, /desired state change did not take effect/);
});

test('ErrorTaxonomy: Classifies PERMISSION_OR_RISK_DENIED as non-recoverable via same action', () => {
  const engine = new ErrorTaxonomyEngine();
  const riskRes = engine.classifyFailure('hosted_shell', { command: 'format c:' }, {
    success: false,
    error: "Command blocked by RiskPolicy: Destructive OS operation"
  });

  assert.equal(riskRes.errorClass, ERROR_CLASSES.PERMISSION_OR_RISK_DENIED);
  assert.equal(riskRes.isRecoverable, false);
});
