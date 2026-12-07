'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

describe('Notepad Service', () => {
  const service = require('../resources/app/services/notepad_service.cjs');

  it('exports required interface methods', () => {
    assert.equal(typeof service.launchNotepad, 'function', 'Must have launchNotepad');
    assert.equal(typeof service.focusNotepad, 'function', 'Must have focusNotepad');
    assert.equal(typeof service.typeTextIntoNotepad, 'function', 'Must have typeTextIntoNotepad');
    assert.equal(typeof service.openAndType, 'function', 'Must have openAndType');
  });

  it('launchNotepad launches or connects to running Notepad', async () => {
    const res = await service.launchNotepad();
    assert.equal(res.ok, true, 'launchNotepad should succeed');
    assert.ok(res.pid > 0 || res.app === 'Notepad', 'Must return pid or app');
  });

  it('focusNotepad brings Notepad window to front', async () => {
    const focused = await service.focusNotepad();
    assert.equal(focused, true, 'focusNotepad should return true');
  });

  it('openAndType executes "hello from suzi" and keeps Notepad open', async () => {
    const res = await service.openAndType('hello from suzi');
    assert.equal(res.success, true, 'openAndType should succeed');
    assert.ok(res.message.includes('hello from suzi'), 'Message should confirm text');

    // Verify Notepad process is still alive and running
    const { execSync } = require('node:child_process');
    const procs = execSync('powershell.exe -NoProfile -Command "(Get-Process notepad -ErrorAction SilentlyContinue).Count"').toString().trim();
    assert.ok(parseInt(procs, 10) > 0, 'Notepad must remain running');
  });
});
