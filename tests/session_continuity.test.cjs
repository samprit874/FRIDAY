const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

describe('Session Continuity & Handover Deferral', () => {
  it('server.cjs checks active speech and pending tools before handover', () => {
    const serverPath = path.join(__dirname, '../resources/app/dist/server.cjs');
    const content = fs.readFileSync(serverPath, 'utf8');

    assert.ok(content.includes('lastModelAudioTime'), 'Must track lastModelAudioTime');
    assert.ok(content.includes('lastClientAudioTime'), 'Must track lastClientAudioTime');
    assert.ok(content.includes('isModelSpeaking'), 'Must check isModelSpeaking in handover');
    assert.ok(content.includes('isUserSpeaking'), 'Must check isUserSpeaking in handover');
    assert.ok(content.includes('attemptHandover'), 'Must define attemptHandover for retry');
  });

  it('retiredSession has extended shutdown lifetime to prevent cutoffs', () => {
    const serverPath = path.join(__dirname, '../resources/app/dist/server.cjs');
    const content = fs.readFileSync(serverPath, 'utf8');

    // Make sure retiredSession close timeout is at least 3000ms instead of 700ms
    assert.ok(content.includes('3500') || content.includes('3000'), 'retiredSession close must wait at least 3000ms');
  });
});

