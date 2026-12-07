const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

describe('Task Sequence Tool Integration', () => {
  it('server.cjs declares executeTaskSequence tool and handler', () => {
    const serverPath = path.join(__dirname, '../resources/app/dist/server.cjs');
    const content = fs.readFileSync(serverPath, 'utf8');

    assert.ok(content.includes('name: "executeTaskSequence"'), 'Must declare executeTaskSequence tool');
    assert.ok(content.includes('fc.name === "executeTaskSequence"'), 'Must handle executeTaskSequence function call');
    assert.ok(content.includes('TaskSequenceEngine'), 'Must import TaskSequenceEngine');
  });
});

