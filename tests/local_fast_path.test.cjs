const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

describe('Local Hardware Fast-Path Engine', () => {
  const serverPath = path.join(__dirname, '../resources/app/dist/server.cjs');
  const serverContent = fs.readFileSync(serverPath, 'utf8');

  it('declares classifyLocalHardwareCommand function in server.cjs', () => {
    assert.ok(serverContent.includes('function classifyLocalHardwareCommand'), 'Must define classifyLocalHardwareCommand');
  });

  it('correctly classifies volume commands without cloud latency', () => {
    const m = serverContent.match(/function classifyLocalHardwareCommand[\s\S]*?return null;?\r?\n}/);
    assert.ok(m, 'Must find classifyLocalHardwareCommand definition');
    const classify = new Function('text', `${m[0]};\nreturn classifyLocalHardwareCommand(text);`);

    assert.deepEqual(classify('volume up'), { type: 'volume', action: 'volumeUp' });
    assert.deepEqual(classify('turn up the volume'), { type: 'volume', action: 'volumeUp' });
    assert.deepEqual(classify('volume down'), { type: 'volume', action: 'volumeDown' });
    assert.deepEqual(classify('set volume to 40%'), { type: 'volume', action: 'setVolume', percent: 40 });
    assert.deepEqual(classify('mute sound'), { type: 'volume', action: 'muteToggle' });
    assert.deepEqual(classify('unmute'), { type: 'volume', action: 'muteToggle' });

    // Punctuation and wake words (natural spoken Gemini transcripts)
    assert.deepEqual(classify('volume up.'), { type: 'volume', action: 'volumeUp' });
    assert.deepEqual(classify('Volume down.'), { type: 'volume', action: 'volumeDown' });
    assert.deepEqual(classify('Friday, volume up'), { type: 'volume', action: 'volumeUp' });
    assert.deepEqual(classify('Hey Friday, turn down the volume.'), { type: 'volume', action: 'volumeDown' });
    assert.deepEqual(classify('turn it up'), { type: 'volume', action: 'volumeUp' });
    assert.deepEqual(classify('turn it down'), { type: 'volume', action: 'volumeDown' });
  });

  it('correctly classifies media commands without cloud latency', () => {
    const m = serverContent.match(/function classifyLocalHardwareCommand[\s\S]*?return null;?\r?\n}/);
    assert.ok(m, 'Must find classifyLocalHardwareCommand definition');
    const classify = new Function('text', `${m[0]};\nreturn classifyLocalHardwareCommand(text);`);

    assert.deepEqual(classify('pause music'), { type: 'media', action: 'pause' });
    assert.deepEqual(classify('resume music'), { type: 'media', action: 'play' });
    assert.deepEqual(classify('next track'), { type: 'media', action: 'next' });
    assert.deepEqual(classify('previous song'), { type: 'media', action: 'previous' });
    assert.equal(classify('what is quantum computing'), null);
  });

  it('dispatches local hardware fast-path in WebSocket message handler and voice onmessage handler', () => {
    assert.ok(serverContent.includes('handleLocalHardwareFastPath'), 'Must call handleLocalHardwareFastPath in message handler');
    assert.ok(serverContent.includes('[Fast Voice Hardware Path]'), 'Must call handleLocalHardwareFastPath in voice onmessage handler');
  });
});
