/* ===========================================================================
 * FRIDAY 2.0 — Phase 4 Test Suite: World Model & Perception Engine
 * ---------------------------------------------------------------------------
 * Empirically validates UIA-first grounding, OCR fallback, environment state,
 * snapshot immutability, fail-closed ElementNotFoundError, secret redaction,
 * and capability isolation (Master Contract §6.2, §16, §17).
 * ========================================================================= */

'use strict';

process.env.FRIDAY_RUNTIME = 'v2';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const { spawnSync } = require('child_process');

const perceptionCap = require('../agent/runtime/capabilities/perception.cjs');
const {
  EnvironmentState,
  UiaProvider,
  OcrProvider,
  Grounder,
  WorldModel,
  ElementNotFoundError,
  levenshteinDistance
} = require('../agent/world/index.cjs');

// =============================================================================
// 1. AST Capability Boundary (Master Contract §6.2)
// =============================================================================
test('AST Capability Boundary - Zero unapproved side-effect imports outside capabilities/', () => {
  const agentDir = path.resolve(__dirname, '../agent');
  const capDir = path.resolve(agentDir, 'runtime/capabilities');
  const forbidden = [
    'child_process',
    'node:child_process',
    'http',
    'node:http',
    'https',
    'node:https',
    'dgram',
    'net'
  ];

  function scan(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (path.resolve(full) === capDir) continue; // Approved capability folder
        scan(full);
      } else if (ent.isFile() && ent.name.endsWith('.cjs')) {
        const code = fs.readFileSync(full, 'utf8');
        for (const mod of forbidden) {
          const regex = new RegExp(`require\\(['"\`]\\s*${mod}\\s*['"\`]\\)`);
          assert.equal(
            regex.test(code),
            false,
            `Module '${path.relative(agentDir, full)}' illegally imports '${mod}' outside capabilities/!`
          );
        }
      }
    }
  }

  scan(agentDir);
});

// =============================================================================
// 2. Environment State & Window Geometry
// =============================================================================
test('EnvironmentState - listVisibleWindows and getActiveWindow filter off-screen items', async () => {
  const mockCap = {
    queryWindows: async (cmd) => {
      assert.equal(cmd, 'list');
      return [
        { hwnd: 101, title: 'Code - FRIDAY', process: 'Code', pid: 1001, x: 0, y: 0, w: 1920, h: 1080, minimized: false, maximized: true },
        { hwnd: 102, title: '', process: 'Background', pid: 1002, x: 0, y: 0, w: 100, h: 100, minimized: false, maximized: false }, // Empty title
        { hwnd: 103, title: 'Minimized App', process: 'notepad', pid: 1003, x: -32000, y: -32000, w: 100, h: 100, minimized: true, maximized: false }, // Minimized
        { hwnd: 104, title: 'Browser - AIzaSyA12345678901234567890123456789012', process: 'chrome', pid: 1004, x: 100, y: 100, w: 800, h: 600, minimized: false, maximized: false }
      ];
    }
  };

  const env = new EnvironmentState(mockCap);
  const visible = await env.listVisibleWindows();

  assert.equal(visible.length, 2, 'Must filter out minimized and empty-titled windows');
  assert.equal(visible[0].title, 'Code - FRIDAY');
  assert.equal(visible[0].maximized, true);
  assert.ok(!visible[1].title.includes('AIzaSyA12345678901234567890123456789012'), 'Secrets in window title must be redacted');

  const active = await env.getActiveWindow();
  assert.equal(active.hwnd, 101);
  assert.equal(active.process, 'Code');
});

test('EnvironmentState - findWindow matches regex and process names', async () => {
  const mockCap = {
    queryWindows: async () => [
      { hwnd: 201, title: 'Visual Studio Code', process: 'Code.exe', pid: 2001, x: 0, y: 0, w: 1000, h: 800, minimized: false },
      { hwnd: 202, title: 'Settings', process: 'SystemSettings.exe', pid: 2002, x: 50, y: 50, w: 600, h: 400, minimized: false }
    ]
  };

  const env = new EnvironmentState(mockCap);

  const foundByTitle = await env.findWindow('Visual Studio');
  assert.ok(foundByTitle);
  assert.equal(foundByTitle.hwnd, 201);

  const foundByProc = await env.findWindow(/SystemSettings/);
  assert.ok(foundByProc);
  assert.equal(foundByProc.hwnd, 202);

  const notFound = await env.findWindow('NonExistentApp123');
  assert.equal(notFound, null);
});

// =============================================================================
// 3. UI Automation (UIA) Provider
// =============================================================================
test('UiaProvider - Parses coords, pattern, and not-found responses cleanly', async () => {
  const mockCap = {
    queryUia: async (target, container) => {
      if (target === 'btnSubmit') {
        return { found: true, cx: 450, cy: 320, bounds: { x: 440, y: 310, w: 20, h: 20 } };
      }
      if (target === 'mnuFile') {
        return { found: true, pattern: true };
      }
      return { found: false, output: 'ELEMENT_NOT_FOUND' };
    }
  };

  const uia = new UiaProvider(mockCap);

  const resCoords = await uia.queryElement('btnSubmit', 'winMain');
  assert.equal(resCoords.grounded, true);
  assert.equal(resCoords.source, 'UIA');
  assert.equal(resCoords.cx, 450);
  assert.equal(resCoords.cy, 320);

  const resPattern = await uia.queryElement('mnuFile');
  assert.equal(resPattern.grounded, true);
  assert.equal(resPattern.pattern, true);

  const resNotFound = await uia.queryElement('btnMissing');
  assert.equal(resNotFound, null);
});

// =============================================================================
// 4. Optical Character Recognition (OCR) Provider
// =============================================================================
test('OcrProvider - Levenshtein fuzzy distance and center coordinate calculation', async () => {
  assert.equal(levenshteinDistance('submit', 'submit'), 0);
  assert.equal(levenshteinDistance('submit', 'subnit'), 1);
  assert.equal(levenshteinDistance('cancel', 'cncel'), 1);

  const mockCap = {
    queryOcr: async () => ({
      ok: true,
      tokens: [
        { text: 'File', x: 10, y: 20, w: 40, h: 16, cx: 30, cy: 28 },
        { text: 'Subrnit', x: 200, y: 500, w: 80, h: 24 }, // OCR typo for 'Submit'
        { text: 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.e30.t-IDcSemACt8x4iTMCda8Yhe3iZaWbvV5XKSTbuAn0M', x: 100, y: 100, w: 200, h: 20 }
      ]
    })
  };

  const ocr = new OcrProvider(mockCap);
  const tokens = await ocr.scanTokens();

  assert.equal(tokens.length, 3);
  assert.equal(tokens[0].cx, 30);
  assert.equal(tokens[0].cy, 28);
  // Center auto-calculated when cx missing: 200 + 80/2 = 240
  assert.equal(tokens[1].cx, 240);
  assert.equal(tokens[1].cy, 512);
  assert.ok(!tokens[2].text.includes('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9'), 'OCR tokens must scrub auth secrets');

  // Exact match
  const exact = await ocr.findToken('File', tokens);
  assert.equal(exact.confidence, 'EXACT');
  assert.equal(exact.match.text, 'File');

  // Fuzzy match on OCR typo
  const fuzzy = await ocr.findToken('Submit', tokens);
  assert.ok(fuzzy);
  assert.equal(fuzzy.confidence, 'FUZZY');
  assert.equal(fuzzy.match.rawText, 'Subrnit');
  assert.equal(fuzzy.match.cx, 240);
});

// =============================================================================
// 5. UIA-First Grounding Pipeline with OCR Fallback
// =============================================================================
test('Grounder - Tier 1: UIA Grounding wins when available', async () => {
  const mockUia = {
    queryElement: async (target) => ({
      grounded: true,
      source: 'UIA',
      target,
      cx: 150,
      cy: 250,
      bounds: { x: 140, y: 240, w: 20, h: 20 }
    })
  };
  const mockOcr = {
    findToken: async () => assert.fail('OCR must not be called when UIA succeeds')
  };
  const mockEnv = {
    findWindow: async () => null
  };

  const grounder = new Grounder({ uiaProvider: mockUia, ocrProvider: mockOcr, envState: mockEnv });
  const result = await grounder.groundElement('btnNext');

  assert.equal(result.grounded, true);
  assert.equal(result.source, 'UIA');
  assert.equal(result.tier, 1);
  assert.equal(result.cx, 150);
  assert.equal(result.cy, 250);
});

test('Grounder - Tier 2: Window Grounding wins when target is window', async () => {
  const mockUia = { queryElement: async () => null };
  const mockEnv = {
    findWindow: async (target) => ({
      hwnd: 555,
      title: 'Calculator',
      bounds: { x: 100, y: 100, w: 400, h: 500 }
    })
  };
  const mockOcr = {
    findToken: async () => assert.fail('OCR must not be called when Window matches')
  };

  const grounder = new Grounder({ uiaProvider: mockUia, ocrProvider: mockOcr, envState: mockEnv });
  const result = await grounder.groundElement('Calculator');

  assert.equal(result.grounded, true);
  assert.equal(result.source, 'WINDOW');
  assert.equal(result.tier, 2);
  assert.equal(result.cx, 300); // 100 + 400/2
  assert.equal(result.cy, 350); // 100 + 500/2
});

test('Grounder - Tier 3: OCR Fallback succeeds when UIA and Window fail', async () => {
  const mockUia = { queryElement: async () => null };
  const mockEnv = { findWindow: async () => null };
  const mockOcr = {
    findToken: async (text) => ({
      match: { rawText: 'Settings', x: 600, y: 400, w: 70, h: 20, cx: 635, cy: 410 },
      score: 1.0,
      confidence: 'EXACT'
    })
  };

  const grounder = new Grounder({ uiaProvider: mockUia, ocrProvider: mockOcr, envState: mockEnv });
  const result = await grounder.groundElement('Settings');

  assert.equal(result.grounded, true);
  assert.equal(result.source, 'OCR');
  assert.equal(result.tier, 3);
  assert.equal(result.cx, 635);
  assert.equal(result.cy, 410);
});

test('Grounder - Fail-Closed: Throws ElementNotFoundError when all tiers fail', async () => {
  const mockUia = { queryElement: async () => null };
  const mockEnv = { findWindow: async () => null };
  const mockOcr = { findToken: async () => null };

  const grounder = new Grounder({ uiaProvider: mockUia, ocrProvider: mockOcr, envState: mockEnv });

  await assert.rejects(async () => {
    await grounder.groundElement('PhantomButton');
  }, (err) => {
    assert.equal(err instanceof ElementNotFoundError, true);
    assert.equal(err.code, 'ERR_ELEMENT_NOT_FOUND');
    assert.deepEqual(err.details.attemptedTiers, ['UIA', 'WINDOW', 'OCR']);
    return true;
  });
});

// =============================================================================
// 6. World Model Snapshot Immutability & Secret Redaction
// =============================================================================
test('WorldModel - Snapshot is frozen and scrubbed of sensitive data', async () => {
  const mockEnv = {
    getActiveWindow: async () => ({
      hwnd: 999,
      title: 'Terminal - api_key=AIzaSyA12345678901234567890123456789012',
      process: 'wt.exe'
    }),
    listVisibleWindows: async () => []
  };

  const mockOcr = {
    scanTokens: async () => [
      { text: 'Password: SuperSecretPassword999', cx: 100, cy: 200 }
    ]
  };

  const wm = new WorldModel({ envState: mockEnv, ocrProvider: mockOcr });
  const snapshot = await wm.captureSnapshot();

  assert.ok(Object.isFrozen(snapshot), 'Snapshot must be strictly frozen/immutable');
  assert.ok(snapshot.timestamp);
  assert.ok(!snapshot.activeWindow.title.includes('AIzaSyA12345678901234567890123456789012'));
  assert.ok(snapshot.activeWindow.title.includes('[REDACTED]'));
  assert.ok(!snapshot.ocrSample[0].text.includes('SuperSecretPassword999'));
  assert.ok(snapshot.ocrSample[0].text.includes('[REDACTED]'));
});

// =============================================================================
// 7. Live Windows Perception Integration
// =============================================================================
test('Live Perception - Native queryWindows list returns valid desktop schema', async () => {
  const windows = await perceptionCap.queryWindows('list');
  assert.ok(Array.isArray(windows));
  if (windows.length > 0) {
    const w = windows[0];
    assert.equal(typeof w.hwnd, 'number');
    assert.equal(typeof w.process, 'string');
    assert.equal(typeof w.x, 'number');
    assert.equal(typeof w.w, 'number');
  }
});

test('Live Perception - Native queryOcr all returns token array or empty', async () => {
  const res = await perceptionCap.queryOcr('all');
  assert.equal(res.ok, true);
  assert.ok(Array.isArray(res.tokens));
});

// =============================================================================
// 8. Module Isolation Boundary under FRIDAY_RUNTIME=v1
// =============================================================================
test('Isolation Boundary - Requiring agent/index.cjs under FRIDAY_RUNTIME=v1 throws RuntimeIsolationError', () => {
  const result = spawnSync(process.execPath, [
    '-e',
    "delete process.env.FRIDAY_RUNTIME; require('./resources/app/agent/index.cjs');"
  ], {
    cwd: path.resolve(__dirname, '../../..'),
    encoding: 'utf8'
  });

  assert.equal(result.status, 1);
  assert.match(result.stderr, /RuntimeIsolationError/);
});
