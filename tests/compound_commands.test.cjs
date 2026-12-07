const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { splitCompoundCommand, defaultTaskSequenceEngine } = require('../resources/app/services/task_sequence_engine.cjs');

describe('Compound Command Splitting & Dispatching', () => {
  it('splits diverse English compound commands correctly', () => {
    assert.deepEqual(
      splitCompoundCommand('open spotify and play believer'),
      ['open spotify', 'play believer']
    );
    assert.deepEqual(
      splitCompoundCommand('open notepad and open chrome'),
      ['open notepad', 'open chrome']
    );
    assert.deepEqual(
      splitCompoundCommand('open calculator, open settings and open paint'),
      ['open calculator', 'open settings', 'open paint']
    );
    assert.deepEqual(
      splitCompoundCommand('play music and then open vscode'),
      ['play music', 'open vscode']
    );
    assert.deepEqual(
      splitCompoundCommand('open brave then search for weather'),
      ['open brave', 'search for weather']
    );
  });

  it('dispatches native steps without throwing or timing out', async () => {
    const res1 = await defaultTaskSequenceEngine.dispatchNativeStep('open notepad');
    assert.equal(res1.success, true);

    const res2 = await defaultTaskSequenceEngine.dispatchNativeStep('search for weather');
    assert.equal(res2.success, true);
    assert.equal(res2.action, 'search');
  });

  it('server.cjs includes compoundTaskInstruction in finalInstructions', () => {
    const serverPath = path.join(__dirname, '../resources/app/dist/server.cjs');
    const content = fs.readFileSync(serverPath, 'utf8');

    assert.ok(content.includes('compoundTaskInstruction'), 'Must define compoundTaskInstruction');
    assert.ok(content.includes('COMPOUND COMMAND & SEQUENTIAL MULTI-TASK DISCIPLINE'), 'Must include compound command discipline in instructions');
  });
});

