const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

describe('Visual Diff Gating Engine', () => {
  const serverPath = path.join(__dirname, '../resources/app/dist/server.cjs');
  const serverContent = fs.readFileSync(serverPath, 'utf8');

  it('declares calculateFrameByteDiff function in server.cjs', () => {
    assert.ok(serverContent.includes('function calculateFrameByteDiff'), 'Must define calculateFrameByteDiff');
  });

  it('accurately identifies identical vs changed frames', () => {
    const m = serverContent.match(/function calculateFrameByteDiff[\s\S]*?return diffCount \/ samples;?\r?\n}/);
    assert.ok(m, 'Must find calculateFrameByteDiff definition');
    const diffFn = new Function('currBase64, prevBase64', `${m[0]};\nreturn calculateFrameByteDiff(currBase64, prevBase64);`);

    const f1 = Buffer.from('StaticScreenWindowData_A'.repeat(50)).toString('base64');
    const f1_dup = Buffer.from('StaticScreenWindowData_A'.repeat(50)).toString('base64');
    const f2 = Buffer.from('TotallyNewActiveApplicationOpenedNow_B'.repeat(50)).toString('base64');

    assert.equal(diffFn(f1, f1_dup), 0.0, 'Identical frames must have diff 0.0');
    assert.ok(diffFn(f1, f2) > 0.05, 'Different frames must exceed 0.05 diff');
    assert.equal(diffFn(f1, null), 1.0, 'First frame with null prev must yield 1.0');
  });

  it('applies adaptive transmission intervals for idle vs active frames', () => {
    assert.ok(serverContent.includes('lastSentScreenFrameBase64'), 'Must track lastSentScreenFrameBase64');
    assert.ok(serverContent.includes('calculateFrameByteDiff(msg.video, lastSentScreenFrameBase64)'), 'Must calculate diff on incoming video frame');
    assert.ok(serverContent.includes('isSignificantChange ? 450 : 4500'), 'Must use adaptive intervals (fast on change, throttled on idle)');
  });
});
