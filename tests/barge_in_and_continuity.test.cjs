const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

describe('Barge-in & Context Retention', () => {
  it('does not drop user audio when model is speaking', () => {
    const serverPath = path.join(__dirname, '../resources/app/dist/server.cjs');
    const content = fs.readFileSync(serverPath, 'utf8');

    // Confirm that the unconditional drop of audio during speaking is removed
    const hasAudioDrop = /const isActivelySpeaking = \(Date\.now\(\) - lastModelAudioTime < 350\);\s*if \(!isActivelySpeaking \|\| msg\.force\)/.test(content);
    assert.equal(hasAudioDrop, false, 'Should not drop client audio during model speech');
  });

  it('includes persistent conversation continuity directives', () => {
    const serverPath = path.join(__dirname, '../resources/app/dist/server.cjs');
    const content = fs.readFileSync(serverPath, 'utf8');

    assert.ok(content.includes('ZERO RE-GREETINGS'), 'Must enforce zero re-greetings');
    assert.ok(content.includes('ABSOLUTE CONTEXT PERSISTENCE'), 'Must enforce context persistence');
  });
});

