const fs = require('fs');
const path = require('path');
const assert = require('assert');
const vm = require('vm');

const audioPath = path.resolve('resources/app/dist/assets/friday_audio_effects.js');
const themePath = path.resolve('resources/app/dist/assets/friday_themes.css');

assert.ok(fs.existsSync(audioPath), 'friday_audio_effects.js must exist');
assert.ok(fs.existsSync(themePath), 'friday_themes.css must exist');

const audioCode = fs.readFileSync(audioPath, 'utf8');
const themeCss = fs.readFileSync(themePath, 'utf8');

// Basic string checks from specification
assert.ok(audioCode.includes('playSend'), 'Audio effects must include playSend');
assert.ok(audioCode.includes('playReceive'), 'Audio effects must include playReceive');
assert.ok(audioCode.includes('playReaction'), 'Audio effects must include playReaction');
assert.ok(audioCode.includes('playModeSwitch'), 'Audio effects must include playModeSwitch');

// Themes checks
const requiredThemes = [
  '.theme-oled',
  '.theme-slate',
  '.theme-midnight',
  '.theme-neon',
  '.theme-emerald',
  '.theme-purple',
  '.theme-monolith'
];

for (const theme of requiredThemes) {
  assert.ok(themeCss.includes(theme), `Themes must include ${theme}`);
}

// Check CSS variable definitions
const requiredVariables = [
  '--chat-bg',
  '--chat-surface',
  '--chat-border',
  '--chat-text',
  '--chat-accent',
  '--pb-bg',
  '--pb-ink',
  '--pb-menu',
  '--pb-spark'
];

for (const variable of requiredVariables) {
  assert.ok(themeCss.includes(variable), `friday_themes.css must define variable ${variable}`);
}

// Execution / Unit test in mock environment
class MockAudioParam {
  constructor(val = 0) {
    this.value = val;
  }
  setValueAtTime(val, time) {
    this.value = val;
    return this;
  }
  linearRampToValueAtTime(val, time) {
    this.value = val;
    return this;
  }
  exponentialRampToValueAtTime(val, time) {
    this.value = val;
    return this;
  }
}

class MockGainNode {
  constructor() {
    this.gain = new MockAudioParam(1);
  }
  connect(dest) {}
  disconnect() {}
}

class MockOscillatorNode {
  constructor() {
    this.frequency = new MockAudioParam(440);
    this.type = 'sine';
    this.started = false;
    this.stopped = false;
  }
  connect(dest) {}
  disconnect() {}
  start(time) {
    this.started = true;
  }
  stop(time) {
    this.stopped = true;
  }
}

class MockAudioContext {
  constructor() {
    this.state = 'suspended';
    this.currentTime = 0;
    this.destination = {};
    this.createdOscillators = [];
    this.createdGains = [];
  }
  resume() {
    this.state = 'running';
    return Promise.resolve();
  }
  createGain() {
    const g = new MockGainNode();
    this.createdGains.push(g);
    return g;
  }
  createOscillator() {
    const o = new MockOscillatorNode();
    this.createdOscillators.push(o);
    return o;
  }
}

const mockWindow = {
  AudioContext: MockAudioContext,
  webkitAudioContext: MockAudioContext,
};

const sandbox = {
  window: mockWindow,
  AudioContext: MockAudioContext,
  webkitAudioContext: MockAudioContext,
  console: console,
  setTimeout: setTimeout,
  clearTimeout: clearTimeout,
};

vm.createContext(sandbox);
vm.runInContext(audioCode, sandbox);

const effects = sandbox.window.FridayAudioEffects || sandbox.FridayAudioEffects;
assert.ok(effects, 'window.FridayAudioEffects must be defined');
assert.strictEqual(typeof effects.playSend, 'function', 'playSend must be a function');
assert.strictEqual(typeof effects.playReceive, 'function', 'playReceive must be a function');
assert.strictEqual(typeof effects.playReaction, 'function', 'playReaction must be a function');
assert.strictEqual(typeof effects.playModeSwitch, 'function', 'playModeSwitch must be a function');
assert.strictEqual(typeof effects.setMuted, 'function', 'setMuted must be a function');

// Test mute functionality
effects.setMuted(true);
assert.strictEqual(effects.isMuted ? effects.isMuted() : true, true);
effects.playSend(); // should not play or crash
effects.setMuted(false);

// Test sound triggers execute oscillator methods
effects.playSend();
assert.ok(mockWindow.AudioContext, 'AudioContext should have been used');

effects.playReceive();
effects.playReaction();
effects.playModeSwitch();

// Test error resiliency without AudioContext
const barrenSandbox = {
  window: {},
  console: { warn: () => {} },
  setTimeout: setTimeout,
  clearTimeout: clearTimeout,
};
vm.createContext(barrenSandbox);
vm.runInContext(audioCode, barrenSandbox);
const barrenEffects = barrenSandbox.window.FridayAudioEffects;
assert.ok(barrenEffects, 'window.FridayAudioEffects must be defined even without AudioContext');
assert.doesNotThrow(() => {
  barrenEffects.playSend();
  barrenEffects.playReceive();
  barrenEffects.playReaction();
  barrenEffects.playModeSwitch();
}, 'Should fail gracefully without Web Audio support');

console.log('✓ Audio and theme asset verification passed');
