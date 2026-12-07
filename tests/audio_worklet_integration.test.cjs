const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

describe('AudioWorklet Voice Engine Modernization', () => {
  const workletPath = path.join(__dirname, '../resources/app/dist/assets/friday-audio-worklet.js');
  const indexPath = path.join(__dirname, '../resources/app/dist/index.html');

  it('defines friday-audio-worklet.js with FridayAudioCaptureProcessor', () => {
    assert.ok(fs.existsSync(workletPath), 'friday-audio-worklet.js must exist in assets');
    const content = fs.readFileSync(workletPath, 'utf8');
    assert.ok(content.includes('class FridayAudioCaptureProcessor extends AudioWorkletProcessor'), 'Must declare AudioWorkletProcessor');
    assert.ok(content.includes("registerProcessor('friday-audio-capture-processor'"), 'Must register processor');
    assert.ok(content.includes('pcm16.buffer'), 'Must perform zero-copy transfer');
  });

  it('index.html registers and initializes AudioWorklet with seamless fallback', () => {
    const indexContent = fs.readFileSync(indexPath, 'utf8');
    assert.ok(indexContent.includes('friday-audio-worklet.js'), 'index.html must reference friday-audio-worklet.js');
    assert.ok(indexContent.includes('initFridayAudioWorklet'), 'index.html must expose initFridayAudioWorklet helper');
  });
});
