/* ===========================================================================
 * FRIDAY — Unit Test: Antigravity IDE Recognition & Launching
 * ========================================================================= */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { tools } = require('../resources/app/services/desktop_agent_service.cjs');
const gui = require('../resources/app/services/gui_automation_engine.cjs');

test('Antigravity: desktop_agent_service openApplication handles Antigravity IDE', async () => {
  const variations = ['antigravity', 'agy', 'Antigravity IDE', 'antigravity air', 'google antigravity'];
  for (const name of variations) {
    const res = await tools.openApplication({ name });
    assert.equal(res.ok, true, `Failed for variation: ${name}`);
    assert.match(res.result, /Antigravity IDE/i, `Result message should mention Antigravity IDE for ${name}`);
  }
});

test('Antigravity: gui_automation_engine focusWindow targets Antigravity', async () => {
  const res = await gui.focusWindow('Antigravity');
  assert.equal(res.success, true);
  assert.match(res.details, /FOCUSED:|WINDOW_NOT_FOUND/);
});

test('Antigravity: server.cjs includes Antigravity knowledge, fast-path, and aliases', () => {
  const serverCode = fs.readFileSync(path.join(__dirname, '../resources/app/dist/server.cjs'), 'utf8');

  // Verify persona & knowledge
  assert.match(serverCode, /ANTIGRAVITY IDE \(GOOGLE ANTIGRAVITY\)/, 'server.cjs must include Antigravity knowledge section in baseInstructions');
  assert.match(serverCode, /Antigravity IDE \(Google Antigravity \/ agy\) are installed apps on this PC/, 'safetyInstruction must list Antigravity');

  // Verify tool declaration
  assert.match(serverCode, /Open a desktop application \(e\.g\. Antigravity IDE/);

  // Verify fast-path regex and handler
  assert.match(serverCode, /antigravity\|anti-gravity\|agy\|antigravity\\s\*ide\|antigravity\\s\*air\|google\\s\*antigravity/);

  // Verify alias dictionary
  assert.match(serverCode, /"antigravity":\s*"Antigravity IDE"/);
  assert.match(serverCode, /"agy":\s*"Antigravity IDE"/);
  assert.match(serverCode, /"Antigravity IDE":\s*"Google\.AntigravityIDE"/);
  assert.match(serverCode, /"Antigravity IDE":\s*"Antigravity IDE"/);
});

test('Antigravity: long-term memory contains Antigravity definition', () => {
  const repoMemories = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/memories/memories.json'), 'utf8'));
  const found = repoMemories.some(m => m.id === 'antigrav9x' && m.text.includes('Google Antigravity IDE'));
  assert.equal(found, true, 'memories.json must contain Antigravity entry');
});
