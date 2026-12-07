/* ===========================================================================
 * FRIDAY 2.0 — Unit Test: Advanced Computer-Use Action Suite
 * ========================================================================= */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.FRIDAY_RUNTIME = 'v2';

const { ComputerUseSuite } = require('../services/computer_use_suite.cjs');

test('ComputerUseSuite: smartClick resolves target via Grounder and executes', async () => {
  const mockGrounder = {
    groundElement: async (target) => ({
      grounded: true,
      source: 'VISUAL_GROUNDER',
      target,
      cx: 500,
      cy: 300,
      bounds: { x: 490, y: 290, w: 20, h: 20 },
      tier: 4
    })
  };

  const suite = new ComputerUseSuite({
    grounder: mockGrounder,
    logger: { log: () => {}, warn: () => {} }
  });

  const res = await suite.smartClick('search icon', { button: 'left' });
  assert.equal(res.success, true);
  assert.equal(res.target, 'search icon');
  assert.equal(res.cx, 500);
  assert.equal(res.cy, 300);
  assert.equal(res.tier, 4);
  assert.equal(res.source, 'VISUAL_GROUNDER');
});

test('ComputerUseSuite: smartType handles field clearing and typing', async () => {
  const mockGrounder = {
    groundElement: async (target) => ({
      grounded: true,
      source: 'UIA',
      target,
      cx: 200,
      cy: 150,
      tier: 1
    })
  };

  const suite = new ComputerUseSuite({
    grounder: mockGrounder,
    logger: { log: () => {}, warn: () => {} }
  });

  const res = await suite.smartType('notepad input', 'Hello Astra', {
    clearFirst: true,
    pressEnter: true
  });

  assert.equal(res.success, true);
  assert.equal(res.charsTyped, 11);
  assert.equal(res.pressedEnter, true);
});

test('ComputerUseSuite: manageWindow supports all window actions', async () => {
  const suite = new ComputerUseSuite({
    logger: { log: () => {}, warn: () => {} }
  });

  const focusRes = await suite.manageWindow('focus', 'Notepad');
  assert.ok(focusRes);

  const minRes = await suite.manageWindow('minimize', 'Notepad');
  assert.ok(minRes);

  const maxRes = await suite.manageWindow('maximize', 'Notepad');
  assert.ok(maxRes);

  // Unknown action throws
  await assert.rejects(
    suite.manageWindow('invalid_action', 'Notepad'),
    /Unknown window action/
  );
});

test('ComputerUseSuite: fillForm executes sequential field input', async () => {
  const mockGrounder = {
    groundElement: async (target) => ({
      grounded: true,
      source: 'OCR',
      target,
      cx: 100,
      cy: 100,
      tier: 3
    })
  };

  const suite = new ComputerUseSuite({
    grounder: mockGrounder,
    logger: { log: () => {}, warn: () => {} }
  });

  const fields = [
    { target: 'Username', value: 'testuser' },
    { target: 'Password', value: 'secret123' },
    { target: 'Submit', type: 'click' }
  ];

  const res = await suite.fillForm(fields);
  assert.equal(res.success, true);
  assert.equal(res.fieldsCount, 3);
  assert.equal(res.results.length, 3);
  assert.equal(res.results[0].action, 'type');
  assert.equal(res.results[2].action, 'click');
});
