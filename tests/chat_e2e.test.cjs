/**
 * FRIDAY Chat Subsystem End-to-End Verification Test
 * Comprehensive validation across all chat features, voice isolation,
 * audio effects, themes, ThoughtLine, SSE streaming, and dual reactions.
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const vm = require('vm');

console.log('======================================================');
console.log('FRIDAY Chat Subsystem: End-to-End Test Suite');
console.log('======================================================\n');

// ---------------------------------------------------------------------------
// 1. Static Asset & CSS Verification
// ---------------------------------------------------------------------------
console.log('[E2E 1/8] Verifying static assets & theme definitions...');

const htmlPath = path.resolve('resources/app/dist/index.html');
const cssPath = path.resolve('resources/app/dist/assets/friday-minimal.css');
const themesCssPath = path.resolve('resources/app/dist/assets/friday_themes.css');
const audioJsPath = path.resolve('resources/app/dist/assets/friday_audio_effects.js');
const componentsJsPath = path.resolve('resources/app/dist/assets/friday_chat_components.js');

assert.ok(fs.existsSync(htmlPath), 'index.html must exist');
assert.ok(fs.existsSync(cssPath), 'friday-minimal.css must exist');
assert.ok(fs.existsSync(themesCssPath), 'friday_themes.css must exist');
assert.ok(fs.existsSync(audioJsPath), 'friday_audio_effects.js must exist');
assert.ok(fs.existsSync(componentsJsPath), 'friday_chat_components.js must exist');

const htmlContent = fs.readFileSync(htmlPath, 'utf8');
const cssContent = fs.readFileSync(cssPath, 'utf8');
const themesCssContent = fs.readFileSync(themesCssPath, 'utf8');
const audioJsContent = fs.readFileSync(audioJsPath, 'utf8');
const componentsJsContent = fs.readFileSync(componentsJsPath, 'utf8');

// Verify 7 themes in CSS
const ALL_7_THEMES = [
  'theme-oled',
  'theme-slate',
  'theme-midnight',
  'theme-neon',
  'theme-emerald',
  'theme-purple',
  'theme-monolith'
];

ALL_7_THEMES.forEach(t => {
  assert.ok(themesCssContent.includes('.' + t), `friday_themes.css must define class .${t}`);
});

// Verify CSS animations and layout rules
assert.ok(themesCssContent.includes('--chat-bg') && themesCssContent.includes('--chat-accent'), 'themes CSS must define tokens');
assert.ok(cssContent.includes('.friday-user-vibe-badge') || cssContent.includes('.user-vibe-badge'), 'CSS must style user vibe badge');
assert.ok(cssContent.includes('.chat-ai-reaction-bar') || cssContent.includes('.friday-ai-reaction-bar'), 'CSS must style AI reaction bar');
assert.ok(cssContent.includes('.chat-ai-reaction-badge'), 'CSS must style AI reaction badges');
assert.ok(componentsJsContent.includes('thought-line-shimmer'), 'components must include thought-line-shimmer animation');

console.log('✓ All 7 themes, CSS tokens, and component assets verified.\n');

// ---------------------------------------------------------------------------
// 2. Mock Audio Environment for Real FridayAudioEffects Execution
// ---------------------------------------------------------------------------
const audioTelemetry = {
  oscillatorsCreated: 0,
  oscillatorsStarted: 0,
  oscillatorsStopped: 0,
  playSendCalls: 0,
  playReceiveCalls: 0,
  playReactionCalls: 0,
  playModeSwitchCalls: 0
};

class MockAudioParam {
  constructor(val = 0) {
    this.value = val;
  }
  setValueAtTime(val) { this.value = val; return this; }
  linearRampToValueAtTime(val) { this.value = val; return this; }
  exponentialRampToValueAtTime(val) { this.value = val; return this; }
}

class MockGainNode {
  constructor() {
    this.gain = new MockAudioParam(1);
  }
  connect() {}
  disconnect() {}
}

class MockOscillatorNode {
  constructor() {
    audioTelemetry.oscillatorsCreated++;
    this.frequency = new MockAudioParam(440);
    this.type = 'sine';
  }
  connect() {}
  disconnect() {}
  start() { audioTelemetry.oscillatorsStarted++; }
  stop() { audioTelemetry.oscillatorsStopped++; }
}

class MockAudioBufferSourceNode {
  constructor() {
    this.playbackRate = new MockAudioParam(1);
  }
  connect() {}
  start() {}
  stop() {}
}

class MockAudioContext {
  constructor() {
    this.state = 'running';
    this.currentTime = 0;
    this.destination = {};
  }
  createGain() { return new MockGainNode(); }
  createOscillator() { return new MockOscillatorNode(); }
  createBuffer(channels, length, sampleRate) {
    return {
      getChannelData: () => new Float32Array(length)
    };
  }
  createBufferSource() { return new MockAudioBufferSourceNode(); }
  resume() { return Promise.resolve(); }
}

// ---------------------------------------------------------------------------
// 3. Mock DOM Environment for Real Component & Integration Scripts
// ---------------------------------------------------------------------------
class MockClassList {
  constructor() {
    this._classes = new Set();
  }
  add(...names) { names.forEach(n => n && this._classes.add(n)); }
  remove(...names) { names.forEach(n => n && this._classes.delete(n)); }
  toggle(name, force) {
    if (force === true) { this._classes.add(name); return true; }
    if (force === false) { this._classes.delete(name); return false; }
    if (this._classes.has(name)) { this._classes.delete(name); return false; }
    this._classes.add(name); return true;
  }
  contains(name) { return this._classes.has(name); }
  get value() { return Array.from(this._classes).join(' '); }
  toString() { return this.value; }
}

class MockTextNode {
  constructor(text = '') {
    this.nodeType = 3;
    this.textContent = String(text);
    this.parentElement = null;
  }
}

class MockElement {
  constructor(tagName = 'div') {
    this.tagName = tagName.toUpperCase();
    this.nodeType = 1;
    this.children = [];
    this.childNodes = [];
    this.parentElement = null;
    this.classList = new MockClassList();
    this.style = {
      display: '',
      setProperty: function(prop, val) { this[prop] = val; },
      getPropertyValue: function(prop) { return this[prop] || ''; }
    };
    this.attributes = {};
    this.eventListeners = {};
    this._innerHTML = '';
    this._textContent = '';
    this.value = '';
    this.scrollHeight = 200;
    this.scrollTop = 0;
    this.dataset = {};
  }

  get id() { return this.attributes['id'] || ''; }
  set id(val) { this.attributes['id'] = val; }

  get title() { return this.attributes['title'] || ''; }
  set title(val) { this.attributes['title'] = val; }

  get type() { return this.attributes['type'] || ''; }
  set type(val) { this.attributes['type'] = val; }

  get className() { return this.classList.value; }
  set className(val) {
    this.classList = new MockClassList();
    String(val).split(/\s+/).filter(Boolean).forEach(c => this.classList.add(c));
  }

  getAttribute(attr) { return this.attributes[attr] || null; }
  setAttribute(attr, val) { this.attributes[attr] = String(val); }
  removeAttribute(attr) { delete this.attributes[attr]; }

  appendChild(child) {
    if (!child) return child;
    if (child.parentElement) {
      child.parentElement.removeChild(child);
    }
    child.parentElement = this;
    if (child.nodeType !== 3) {
      this.children.push(child);
    }
    this.childNodes.push(child);
    return child;
  }

  insertBefore(newChild, refChild) {
    if (!refChild) return this.appendChild(newChild);
    if (newChild.parentElement) {
      newChild.parentElement.removeChild(newChild);
    }
    newChild.parentElement = this;
    const idx = this.children.indexOf(refChild);
    if (idx !== -1 && newChild.nodeType !== 3) {
      this.children.splice(idx, 0, newChild);
    } else if (newChild.nodeType !== 3) {
      this.children.push(newChild);
    }
    const cIdx = this.childNodes.indexOf(refChild);
    if (cIdx !== -1) {
      this.childNodes.splice(cIdx, 0, newChild);
    } else {
      this.childNodes.push(newChild);
    }
    return newChild;
  }

  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx !== -1) {
      this.children.splice(idx, 1);
    }
    const cIdx = this.childNodes.indexOf(child);
    if (cIdx !== -1) {
      this.childNodes.splice(cIdx, 1);
    }
    child.parentElement = null;
    return child;
  }

  remove() {
    if (this.parentElement) {
      this.parentElement.removeChild(this);
    }
  }

  get firstChild() { return this.children[0] || null; }
  get nextSibling() {
    if (!this.parentElement) return null;
    const idx = this.parentElement.children.indexOf(this);
    return this.parentElement.children[idx + 1] || null;
  }

  addEventListener(event, handler) {
    if (!this.eventListeners[event]) this.eventListeners[event] = [];
    this.eventListeners[event].push(handler);
  }

  removeEventListener(event, handler) {
    if (!this.eventListeners[event]) return;
    this.eventListeners[event] = this.eventListeners[event].filter(h => h !== handler);
  }

  dispatchEvent(evt) {
    const handlers = this.eventListeners[evt.type] || [];
    handlers.forEach(h => h.call(this, evt));
  }

  click() {
    this.dispatchEvent({
      type: 'click',
      target: this,
      preventDefault: () => {},
      stopPropagation: () => {}
    });
  }

  focus() {}
  blur() {}

  getContext() {
    return {
      clearRect: () => {},
      beginPath: () => {},
      arc: () => {},
      fill: () => {},
      fillStyle: '',
      shadowBlur: 0,
      shadowColor: ''
    };
  }

  get textContent() {
    if (this.childNodes.length === 0) return this._textContent;
    return this.childNodes.map(c => c.textContent).join('');
  }
  set textContent(val) {
    this._textContent = String(val);
    this.children = [];
    this.childNodes = [];
  }

  get innerHTML() {
    if (this._innerHTML) return this._innerHTML;
    return this.textContent;
  }
  set innerHTML(htmlStr) {
    this._innerHTML = htmlStr;
    this.children = [];
    this.childNodes = [];
    this._textContent = '';
    if (!htmlStr) return;

    const stack = [this];
    const regex = /<(\/)?([a-zA-Z0-9-]+)([^>]*)>|([^<]+)/g;
    let match;
    while ((match = regex.exec(htmlStr)) !== null) {
      const [full, isClosing, tagName, attrsStr, text] = match;
      if (text) {
        if (stack.length > 0) {
          const parent = stack[stack.length - 1];
          parent.appendChild(new MockTextNode(text));
        }
      } else if (isClosing) {
        if (stack.length > 1 && stack[stack.length - 1].tagName.toLowerCase() === tagName.toLowerCase()) {
          stack.pop();
        }
      } else {
        const el = new MockElement(tagName);
        if (attrsStr) {
          const attrRegex = /([a-zA-Z0-9_-]+)(?:=["'](.*?)["'])?/g;
          let aMatch;
          while ((aMatch = attrRegex.exec(attrsStr)) !== null) {
            const attrName = aMatch[1];
            const attrVal = aMatch[2] !== undefined ? aMatch[2] : '';
            if (attrName === 'id') el.id = attrVal;
            else if (attrName === 'class') el.className = attrVal;
            else if (attrName === 'title') el.title = attrVal;
            else if (attrName === 'type') el.type = attrVal;
            else el.setAttribute(attrName, attrVal);
          }
        }
        if (stack.length > 0) {
          stack[stack.length - 1].appendChild(el);
        }
        const isSelfClosing = full.endsWith('/>') || ['br', 'img', 'input', 'hr'].includes(tagName.toLowerCase());
        if (!isSelfClosing) {
          stack.push(el);
        }
      }
    }
  }

  querySelector(selector) { return this._find(selector); }
  querySelectorAll(selector) {
    const results = [];
    this._findAll(selector, results);
    return results;
  }

  _find(selector) {
    for (const child of this.children) {
      if (this._matches(child, selector)) return child;
      const found = child._find(selector);
      if (found) return found;
    }
    return null;
  }

  _findAll(selector, acc) {
    for (const child of this.children) {
      if (this._matches(child, selector)) acc.push(child);
      child._findAll(selector, acc);
    }
  }

  _matches(el, selector) {
    if (selector.includes(',')) {
      return selector.split(',').some(s => this._matches(el, s.trim()));
    }
    if (selector.includes('>')) {
      const parts = selector.split('>').map(p => p.trim());
      let current = el;
      for (let i = parts.length - 1; i >= 0; i--) {
        if (!current || !this._matchesSingle(current, parts[i])) return false;
        current = current.parentElement;
      }
      return true;
    }
    return this._matchesSingle(el, selector);
  }

  _matchesSingle(el, sel) {
    let s = sel.replace(/:last-child/, '');
    if (sel.includes(':last-child')) {
      if (el.parentElement) {
        const siblings = el.parentElement.children;
        if (siblings[siblings.length - 1] !== el) return false;
      }
    }
    if (!s) return true;
    if (s.startsWith('#')) return el.id === s.slice(1);
    if (s.startsWith('.')) {
      const classes = s.split('.').filter(Boolean);
      return classes.every(c => el.classList.contains(c));
    }
    if (s.includes('.')) {
      const [tag, ...classes] = s.split('.');
      if (tag && el.tagName.toLowerCase() !== tag.toLowerCase()) return false;
      return classes.every(c => el.classList.contains(c));
    }
    if (s.startsWith('[')) {
      const match = s.match(/\[([a-zA-Z0-9_-]+)(?:=["']?(.*?)["']?)?\]/);
      if (match) {
        const attr = match[1];
        const val = match[2];
        if (val === undefined) return el.getAttribute(attr) !== null;
        return el.getAttribute(attr) === val;
      }
    }
    return el.tagName.toLowerCase() === s.toLowerCase();
  }
}

class MockDocument {
  constructor() {
    this.body = new MockElement('body');
    this.head = new MockElement('head');
    this.documentElement = this.body;
    this.eventListeners = {};
  }
  createElement(tag) { return new MockElement(tag); }
  createElementNS(ns, tag) { return new MockElement(tag); }
  getElementById(id) { return this.body.querySelector('#' + id); }
  querySelector(sel) { return this.body.querySelector(sel); }
  querySelectorAll(sel) { return this.body.querySelectorAll(sel); }
  addEventListener(event, handler) {
    if (!this.eventListeners[event]) this.eventListeners[event] = [];
    this.eventListeners[event].push(handler);
  }
  removeEventListener(event, handler) {
    if (!this.eventListeners[event]) return;
    this.eventListeners[event] = this.eventListeners[event].filter(h => h !== handler);
  }
}

// ---------------------------------------------------------------------------
// 4. Construct Full DOM Tree matching production index.html
// ---------------------------------------------------------------------------
const doc = new MockDocument();

// #friday-desktop
const desktop = new MockElement('div');
desktop.id = 'friday-desktop';
doc.body.appendChild(desktop);

// header with controls
const header = new MockElement('header');
const headerRight = new MockElement('div');
headerRight.className = 'flex items-center gap-5';
header.appendChild(headerRight);
desktop.appendChild(header);

// Core sleep and awake buttons
let sleepCoreClicked = false;
const sleepCoreBtn = new MockElement('button');
sleepCoreBtn.title = 'Sleep core';
sleepCoreBtn.addEventListener('click', () => { sleepCoreClicked = true; });
desktop.appendChild(sleepCoreBtn);

let awakeCoreClicked = false;
const awakeCoreBtn = new MockElement('button');
awakeCoreBtn.title = 'Awake Friday';
awakeCoreBtn.addEventListener('click', () => { awakeCoreClicked = true; });
desktop.appendChild(awakeCoreBtn);

// Existing chat subsystem markup
const subsystem = new MockElement('div');
subsystem.id = 'friday-chat-subsystem';
subsystem.className = 'friday-chat-subsystem theme-oled';
subsystem.style.display = 'none';

const topBar = new MockElement('div');
topBar.className = 'chat-top-bar';

// Mode toggle in chatbar
const chatModeToggle = new MockElement('div');
chatModeToggle.id = 'friday-chat-mode-toggle';
chatModeToggle.className = 'friday-header-mode-toggle chat-mode-toggle-pill';

const chatbarVoiceBtn = new MockElement('button');
chatbarVoiceBtn.id = 'friday-chatbar-voice-btn';
chatbarVoiceBtn.className = 'mode-toggle-btn';
chatModeToggle.appendChild(chatbarVoiceBtn);

const chatbarChatBtn = new MockElement('button');
chatbarChatBtn.id = 'friday-chatbar-chat-btn';
chatbarChatBtn.className = 'mode-toggle-btn is-active';
chatModeToggle.appendChild(chatbarChatBtn);

topBar.appendChild(chatModeToggle);

const themeSelect = new MockElement('select');
themeSelect.id = 'friday-chat-theme-select';
themeSelect.className = 'chat-theme-select';
ALL_7_THEMES.forEach(t => {
  const opt = new MockElement('option');
  opt.value = t;
  themeSelect.appendChild(opt);
});
topBar.appendChild(themeSelect);

const clearBtn = new MockElement('button');
clearBtn.id = 'friday-chat-clear-btn';
topBar.appendChild(clearBtn);
subsystem.appendChild(topBar);

const messagesContainer = new MockElement('div');
messagesContainer.id = 'friday-chat-messages';
messagesContainer.className = 'chat-messages-container';

const innerMessages = new MockElement('div');
innerMessages.id = 'friday-chat-inner';
innerMessages.className = 'chat-messages-inner';

const welcomePlaceholder = new MockElement('div');
welcomePlaceholder.id = 'friday-chat-welcome';
welcomePlaceholder.className = 'chat-welcome-placeholder';
innerMessages.appendChild(welcomePlaceholder);

messagesContainer.appendChild(innerMessages);
subsystem.appendChild(messagesContainer);

const promptbarWrapper = new MockElement('div');
promptbarWrapper.id = 'friday-chat-promptbar-wrapper';
promptbarWrapper.className = 'chat-promptbar-container';
subsystem.appendChild(promptbarWrapper);

desktop.appendChild(subsystem);

// ---------------------------------------------------------------------------
// 5. Setup Mock Services: Audio, MediaStream, LocalStorage, Fetch
// ---------------------------------------------------------------------------
const storage = new Map();
const mockLocalStorage = {
  getItem: (key) => storage.get(key) || null,
  setItem: (key, val) => storage.set(key, String(val)),
  removeItem: (key) => storage.delete(key),
  clear: () => storage.clear()
};

// MediaStream track monitoring
let trackStopped = false;
const mockMicTrack = {
  kind: 'audio',
  enabled: true,
  stop: () => {
    trackStopped = true;
    mockMicTrack.enabled = false;
  }
};
const mockMicStream = {
  getTracks: () => [mockMicTrack]
};

// SSE streaming payload simulation
let sseStreamRequested = false;
let lastPostPayload = null;
function mockFetch(url, options) {
  sseStreamRequested = true;
  lastPostPayload = options && options.body ? JSON.parse(options.body) : null;

  const ssePackets = [
    'data: {"type":"vibe","reaction":"💡"}\n\n',
    'data: {"type":"thought_step","step":"Parsing physics tensor equations"}\n\n',
    'data: {"type":"thought_step","step":"Consulting Einstein field equations"}\n\n',
    'data: {"type":"token","content":"General relativity describes **gravity** not as a force, ","token":"General relativity describes **gravity** not as a force, "}\n\n',
    'data: {"type":"token","content":"but as a curvature of `spacetime`.","token":"but as a curvature of `spacetime`."}\n\n',
    'data: {"type":"done","totalTokens":18}\n\n'
  ];

  return Promise.resolve({
    ok: true,
    status: 200,
    body: {
      getReader: () => {
        let i = 0;
        return {
          read: () => {
            if (i < ssePackets.length) {
              const chunk = ssePackets[i++];
              return Promise.resolve({ done: false, value: Buffer.from(chunk) });
            }
            return Promise.resolve({ done: true, value: undefined });
          }
        };
      }
    }
  });
}

// ---------------------------------------------------------------------------
// 6. Build Context & Execute Real JavaScript Modules
// ---------------------------------------------------------------------------
const sandbox = {
  window: {},
  document: doc,
  localStorage: mockLocalStorage,
  AudioContext: MockAudioContext,
  webkitAudioContext: MockAudioContext,
  fetch: mockFetch,
  TextDecoder: require('util').TextDecoder,
  AbortController: global.AbortController || class { constructor() { this.signal = {}; } abort() {} },
  MutationObserver: class { constructor(cb) { this.cb = cb; } observe() {} disconnect() {} },
  setTimeout: setTimeout,
  clearTimeout: clearTimeout,
  setInterval: setInterval,
  clearInterval: clearInterval,
  requestAnimationFrame: (cb) => setTimeout(cb, 16),
  cancelAnimationFrame: (id) => clearTimeout(id),
  console: console
};
sandbox.window = sandbox;

// Initialize mic stream on window
sandbox.window.__fridayMicStream = mockMicStream;

vm.createContext(sandbox);

// 1. Run real FridayAudioEffects script
vm.runInContext(audioJsContent, sandbox);
assert.ok(sandbox.window.FridayAudioEffects, 'FridayAudioEffects must be attached to window');

// Wrap AudioEffects methods with telemetry spies
const originalSend = sandbox.window.FridayAudioEffects.playSend;
sandbox.window.FridayAudioEffects.playSend = function() {
  audioTelemetry.playSendCalls++;
  return originalSend.apply(this, arguments);
};
const originalReceive = sandbox.window.FridayAudioEffects.playReceive;
sandbox.window.FridayAudioEffects.playReceive = function() {
  audioTelemetry.playReceiveCalls++;
  return originalReceive.apply(this, arguments);
};
const originalReaction = sandbox.window.FridayAudioEffects.playReaction;
sandbox.window.FridayAudioEffects.playReaction = function() {
  audioTelemetry.playReactionCalls++;
  return originalReaction.apply(this, arguments);
};
const originalModeSwitch = sandbox.window.FridayAudioEffects.playModeSwitch;
sandbox.window.FridayAudioEffects.playModeSwitch = function() {
  audioTelemetry.playModeSwitchCalls++;
  return originalModeSwitch.apply(this, arguments);
};

// 2. Run real ThoughtLine and PromptBar components script
vm.runInContext(componentsJsContent, sandbox);
assert.ok(typeof sandbox.window.createThoughtLineElement === 'function', 'createThoughtLineElement must be defined');
assert.ok(typeof sandbox.window.createPromptBarElement === 'function', 'createPromptBarElement must be defined');

// 3. Extract and run Friday Chat Subsystem script from index.html
const scriptMatch = htmlContent.match(/<script id="friday-chat-subsystem-script">([\s\S]*?)<\/script>/);
assert.ok(scriptMatch, 'index.html must include friday-chat-subsystem-script');
const chatSubsystemScript = scriptMatch[1];
vm.runInContext(chatSubsystemScript, sandbox);

// ---------------------------------------------------------------------------
// 7. Execute End-to-End Test Workflow
// ---------------------------------------------------------------------------

async function runEndToEndVerification() {
  // --- Check Initial Voice Mode State ---
  assert.strictEqual(sandbox.window.__fridayActiveMode, 'voice', 'Default mode must be voice');
  assert.strictEqual(sandbox.window.__fridayLiveVoiceMuted, false, 'Voice must initially be unmuted');
  assert.strictEqual(trackStopped, false, 'Mic track must initially be active');
  assert.strictEqual(subsystem.style.display, 'none', 'Chat subsystem must initially be hidden');

  const modeToggle = doc.getElementById('friday-header-mode-toggle');
  assert.strictEqual(modeToggle, null, '#friday-header-mode-toggle must NOT be mounted in voice header');
  const chatbarVoiceBtn = doc.getElementById('friday-chatbar-voice-btn');
  const chatbarChatBtn = doc.getElementById('friday-chatbar-chat-btn');
  assert.ok(chatbarVoiceBtn, 'Chatbar voice toggle button must exist');
  assert.ok(chatbarChatBtn, 'Chatbar chat toggle button must exist');

  // =========================================================================
  // a) Switching to Chat mode immediately puts voice into sleep mode
  // =========================================================================
  console.log('[E2E 2/8] Testing: a) Switching to Chat mode puts voice to sleep (zero mic usage)...');
  sandbox.window.fridaySetMode('chat');

  assert.strictEqual(sandbox.window.__fridayActiveMode, 'chat', 'Active mode must now be chat');
  assert.strictEqual(sandbox.window.__fridayLiveVoiceMuted, true, 'Live voice must be flagged muted');
  assert.strictEqual(trackStopped, true, 'Media stream track must be stopped immediately (zero mic usage)');
  assert.strictEqual(sandbox.window.__fridayMicStream, null, 'Mic stream reference must be cleared');
  assert.strictEqual(sleepCoreClicked, true, 'Core sleep button must have been clicked');
  assert.strictEqual(subsystem.style.display, 'flex', 'friday-chat-subsystem must be visible (display: flex)');
  assert.ok(chatbarChatBtn.classList.contains('is-active'), 'Chatbar chat button must have is-active class');
  assert.ok(!chatbarVoiceBtn.classList.contains('is-active'), 'Chatbar voice button must not have is-active class');
  assert.ok(audioTelemetry.playModeSwitchCalls >= 1, 'playModeSwitch audio must trigger');
  console.log('✓ Requirement a verified: Voice isolated, mic stopped, chat visible.\n');

  // =========================================================================
  // b) Sending message via PromptBar triggers playSend() and mounts ThoughtLine
  // =========================================================================
  console.log('[E2E 3/8] Testing: b) Sending message via PromptBar triggers playSend() & mounts ThoughtLine...');
  const promptBar = sandbox.window.__fridayPromptBar;
  assert.ok(promptBar, 'PromptBar must be initialized in chat subsystem');

  const textarea = promptBar.querySelector('textarea');
  assert.ok(textarea, 'PromptBar textarea must exist');
  const sendBtn = promptBar.querySelector('.pb-send-btn');
  assert.ok(sendBtn, 'PromptBar send button must exist');

  textarea.value = 'Explain Einstein relativity in detail.';
  const sendCallsBefore = audioTelemetry.playSendCalls;

  // Click send button
  sendBtn.click();

  assert.strictEqual(audioTelemetry.playSendCalls, sendCallsBefore + 1, 'playSend() must be called on message send');
  assert.ok(audioTelemetry.oscillatorsStarted > 0, 'Web Audio oscillators must be started for send chime');

  // Verify User Bubble
  const userRow = innerMessages.querySelector('.chat-message-row.is-user');
  assert.ok(userRow, 'User message row must be mounted in chat stream');
  const userBubble = userRow.querySelector('.chat-bubble-user');
  assert.ok(userBubble, 'User chat bubble must exist');
  assert.ok(userBubble.textContent.includes('Explain Einstein relativity in detail.'), 'User bubble text must match input');

  // Verify clean AI message row mounted without thinking animations
  const aiRow = innerMessages.querySelector('.chat-message-row.is-ai');
  assert.ok(aiRow, 'AI message row must be mounted');
  const thoughtLine = aiRow.querySelector('.friday-thoughtline');
  assert.strictEqual(thoughtLine, null, 'No ThoughtLine or thinking animation should be rendered in chat');

  console.log('✓ Requirement b verified: playSend triggered, clean stream without thinking animations.\n');

  // =========================================================================
  // c) AI vibe reaction emoji parsed and appended with pop animation
  // d) Token stream renders smoothly into the AI message bubble
  // e) ThoughtLine settles with timer duration, collapses, and plays receive chime
  // =========================================================================
  console.log('[E2E 4/8] Testing: c, d, e) Streaming SSE tokens, vibe reaction, ThoughtLine settle & receive sound...');
  const receiveCallsBefore = audioTelemetry.playReceiveCalls;
  const reactionCallsBefore = audioTelemetry.playReactionCalls;

  // Allow streaming fetch promise chain and setTimeout cycles to complete
  await new Promise(resolve => setTimeout(resolve, 150));

  // c) Vibe reaction verification
  const vibeBadge = userBubble.querySelector('.friday-user-vibe-badge');
  assert.ok(vibeBadge, 'User vibe badge must exist');
  assert.strictEqual(vibeBadge.textContent, '💡', 'Vibe badge emoji must be 💡 from SSE');
  assert.strictEqual(vibeBadge.style.display, 'inline-flex', 'Vibe badge must be displayed');
  assert.ok(audioTelemetry.playReactionCalls > reactionCallsBefore, 'playReaction() must be called when vibe arrives');
  console.log('✓ Requirement c verified: AI vibe 💡 appended to user bubble with audio pop.');

  // d) Token stream rendering verification
  const aiBubble = aiRow.querySelector('.chat-bubble-ai');
  assert.ok(aiBubble, 'AI chat bubble must exist');
  const markdownDiv = aiBubble.querySelector('.chat-bubble-markdown');
  assert.ok(markdownDiv, 'Markdown container must exist inside AI bubble');
  const renderedText = markdownDiv.textContent;
  assert.ok(renderedText.includes('General relativity describes gravity not as a force'), 'Accumulated tokens must render');
  const htmlOutput = markdownDiv.innerHTML;
  assert.ok(htmlOutput.includes('<strong>gravity</strong>'), 'Markdown bold **gravity** must render to <strong>');
  assert.ok(htmlOutput.includes('<code>spacetime</code>'), 'Markdown inline code `spacetime` must render to <code>');

  // Verify renderMarkdown code block handling with multi-paragraphs
  if (typeof sandbox.window.fridayRenderMarkdown === 'function') {
    const testDiv = new MockElement('div');
    const mdWithCode = 'Here is code:\n```javascript\nfunction a() {\n  return 1;\n}\n\nfunction b() {\n  return 2;\n}\n```\nDone.';
    sandbox.window.fridayRenderMarkdown(testDiv, mdWithCode);
    const html = testDiv.innerHTML;
    assert.ok(html.includes('<pre><code class="language-javascript">function a()'), 'Must contain <pre><code> block');
    assert.ok(html.includes('function b()'), 'Must preserve multi-paragraph code block contents');
    assert.ok(!html.includes('<p><pre>'), '<pre> should not be inside <p>');
  }

  console.log('✓ Requirement d verified: Token stream smoothly formatted with markdown.');

  // e) Settle & receive chime verification
  assert.strictEqual(promptBar.classList.contains('generating'), false, 'PromptBar should return to ready state');
  assert.strictEqual(audioTelemetry.playReceiveCalls, receiveCallsBefore + 1, 'playReceive() must be called upon stream completion');
  console.log('✓ Requirement e verified: Token stream complete, receive chime played.\n');

  // =========================================================================
  // f) User clicking reaction toolbar toggles reaction badges with sound
  // =========================================================================
  console.log('[E2E 5/8] Testing: f) Dual reactions toolbar toggling and sound effects...');
  const reactionBar = aiBubble.querySelector('.friday-ai-reaction-bar');
  assert.ok(reactionBar, 'AI bubble must have hover reaction bar');
  const reactionButtons = reactionBar.querySelectorAll('.ai-reaction-btn');
  assert.strictEqual(reactionButtons.length, 6, 'Must have 6 reaction choices: 👍, ❤️, 💡, 🚀, 😂, 👏');

  const rocketBtn = reactionButtons.find(b => b.dataset.reaction === '🚀');
  assert.ok(rocketBtn, 'Rocket 🚀 reaction button must exist');

  const preReactCalls = audioTelemetry.playReactionCalls;
  rocketBtn.click();

  const badgesContainer = aiBubble.querySelector('.chat-ai-reaction-badges');
  assert.ok(badgesContainer, 'Reaction badges container must exist');
  let rocketBadge = badgesContainer.querySelector('.chat-ai-reaction-badge');
  assert.ok(rocketBadge, 'Reaction badge should be created on click');
  assert.ok(rocketBadge.textContent.includes('🚀 1'), 'Badge must show reaction emoji and counter');
  assert.strictEqual(audioTelemetry.playReactionCalls, preReactCalls + 1, 'playReaction() must be called on user reaction click');

  // Click again to toggle off
  rocketBadge.click();
  const badgesAfterToggle = badgesContainer.querySelectorAll('.chat-ai-reaction-badge');
  assert.strictEqual(badgesAfterToggle.length, 0, 'Reaction badge must be removed when toggled off');
  assert.strictEqual(audioTelemetry.playReactionCalls, preReactCalls + 2, 'playReaction() must be called when removing badge');
  console.log('✓ Requirement f verified: Dual reactions toolbar toggles badge and triggers audio effect.\n');

  // =========================================================================
  // g) Switching theme applies all 7 themes and persists to localStorage
  // =========================================================================
  console.log('[E2E 6/8] Testing: g) Theme switching across all 7 themes & localStorage persistence...');
  for (const theme of ALL_7_THEMES) {
    themeSelect.value = theme;
    themeSelect.dispatchEvent({ type: 'change', target: themeSelect });

    assert.ok(subsystem.classList.contains(theme), `Subsystem must have class ${theme}`);
    ALL_7_THEMES.filter(t => t !== theme).forEach(other => {
      assert.ok(!subsystem.classList.contains(other), `Subsystem must NOT have previous theme ${other}`);
    });
    assert.strictEqual(mockLocalStorage.getItem('friday.chat.theme'), theme, `Theme ${theme} must persist in localStorage`);
  }
  console.log('✓ Requirement g verified: All 7 themes applied and persisted to localStorage.\n');

  // =========================================================================
  // h) Switching back to Live Voice mode hides chat and calls activateFridayMic()
  // =========================================================================
  console.log('[E2E 7/8] Testing: h) Switching back to Live Voice mode re-awakens Friday...');
  assert.strictEqual(awakeCoreClicked, false, 'Awake core should not have been called yet');
  chatbarVoiceBtn.click();

  assert.strictEqual(sandbox.window.__fridayActiveMode, 'voice', 'Active mode must be voice');
  assert.strictEqual(sandbox.window.__fridayLiveVoiceMuted, false, 'Live voice muted flag must be cleared');
  assert.strictEqual(awakeCoreClicked, true, 'activateFridayMic() must click Awake Friday button');
  assert.strictEqual(subsystem.style.display, 'none', 'friday-chat-subsystem must be hidden');
  assert.ok(chatbarVoiceBtn.classList.contains('is-active'), 'Chatbar voice button must have is-active class');
  assert.ok(!chatbarChatBtn.classList.contains('is-active'), 'Chatbar chat button must NOT have is-active class');
  assert.strictEqual(doc.getElementById('friday-header-mode-toggle'), null, 'Voice header must stay clean');
  console.log('✓ Requirement h verified: Chat hidden, Awake core triggered, voice mode restored.\n');

  // =========================================================================
  // Final Audio & Telemetry Assertions
  // =========================================================================
  console.log('[E2E 8/8] Verifying total audio synthesizer telemetry...');
  assert.ok(audioTelemetry.playSendCalls >= 1, 'At least 1 send sound played');
  assert.ok(audioTelemetry.playReceiveCalls >= 1, 'At least 1 receive sound played');
  assert.ok(audioTelemetry.playReactionCalls >= 3, 'At least 3 reaction sounds played (vibe + add + remove)');
  assert.ok(audioTelemetry.playModeSwitchCalls >= 8, 'Mode switches played (initial + 7 themes)');
  assert.ok(audioTelemetry.oscillatorsStarted >= 4, 'Multiple synthetic Web Audio oscillators triggered');
  console.log('✓ Audio synthesizer telemetry confirmed: %o\n', audioTelemetry);

  console.log('======================================================');
  console.log('🎉 ALL 8 E2E CHAT SUBSYSTEM VERIFICATIONS PASSED!');
  console.log('======================================================');
  process.exit(0);
}

runEndToEndVerification().catch(err => {
  console.error('\n❌ E2E VERIFICATION FAILED:', err);
  process.exit(1);
});
