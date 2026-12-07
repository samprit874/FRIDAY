const fs = require('fs');
const path = require('path');
const assert = require('assert');
const vm = require('vm');

console.log('--- Step 1: Static Code and Asset Inclusions ---');

const htmlPath = path.resolve('resources/app/dist/index.html');
const cssPath = path.resolve('resources/app/dist/assets/friday-minimal.css');

assert.ok(fs.existsSync(htmlPath), 'index.html must exist');
assert.ok(fs.existsSync(cssPath), 'friday-minimal.css must exist');

const html = fs.readFileSync(htmlPath, 'utf8');
const css = fs.readFileSync(cssPath, 'utf8');

// 1. Check index.html asset tags
assert.ok(html.includes('friday_chat_components.js'), 'index.html must load chat components');
assert.ok(html.includes('friday_audio_effects.js'), 'index.html must load audio effects');
assert.ok(html.includes('friday_themes.css'), 'index.html must load themes css');

// 2. Check subsystem elements and IDs
assert.ok(html.includes('friday-chat-subsystem'), 'index.html must contain friday-chat-subsystem');
assert.ok(!html.includes('attachHeaderModeToggle'), 'index.html must not attach friday-header-mode-toggle in voice header');
assert.ok(html.includes('friday-chat-mode-toggle'), 'index.html must mount friday-chat-mode-toggle in chat top bar');
assert.ok(html.includes('sleepFriday'), 'index.html must define or call sleepFriday');
assert.ok(html.includes('activateFridayMic') || html.includes('Awake Friday'), 'index.html must support re-awakening core');
assert.ok(html.includes('friday.chat.theme'), 'index.html must persist theme in localStorage friday.chat.theme');

// 3. Check CSS styling in friday-minimal.css
assert.ok(css.includes('#friday-header-mode-toggle') && css.includes('display: none !important'), 'friday-minimal.css must hide friday-header-mode-toggle on voice side');
assert.ok(css.includes('#friday-chat-subsystem'), 'friday-minimal.css must style friday-chat-subsystem');
assert.ok(css.includes('width: 100vw') && css.includes('height: 100vh'), 'friday-minimal.css must style friday-chat-subsystem to fill full window');
assert.ok(css.includes('820px'), 'friday-minimal.css must restrict chat stream width to max 820px');
assert.ok(css.includes('friday-vibe-badge') || css.includes('user-vibe-badge'), 'friday-minimal.css must style vibe reaction badge');
assert.ok(css.includes('friday-ai-reaction-bar') || css.includes('ai-reaction-bar'), 'friday-minimal.css must style AI hover reaction bar');

console.log('✓ Static asset & CSS verification passed');

// --- Step 2: Functional DOM & Runtime Integration Test ---
console.log('--- Step 2: Functional DOM Simulation & Integration ---');

class MockClassList {
  constructor() {
    this._classes = new Set();
  }
  add(...names) { names.forEach(n => n && this._classes.add(n)); }
  remove(...names) { names.forEach(n => names && this._classes.delete(n)); }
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

class MockStyle {
  constructor() {
    this.display = '';
  }
  setProperty(prop, val) {
    this[prop] = val;
  }
  getPropertyValue(prop) {
    return this[prop] || '';
  }
}

class MockElement {
  constructor(tagName = 'div') {
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.parentElement = null;
    this.classList = new MockClassList();
    this.style = new MockStyle();
    this.attributes = {};
    this.eventListeners = {};
    this._innerHTML = '';
    this._textContent = '';
    this.value = '';
    this.scrollHeight = 100;
    this.scrollTop = 0;
    this.dataset = {};
  }

  get id() { return this.attributes['id'] || ''; }
  set id(val) { this.attributes['id'] = val; }

  get className() { return this.classList.value; }
  set className(val) {
    this.classList = new MockClassList();
    String(val).split(/\s+/).filter(Boolean).forEach(c => this.classList.add(c));
  }

  get title() { return this.attributes['title'] || ''; }
  set title(val) { this.attributes['title'] = val; }

  getAttribute(attr) { return this.attributes[attr] || null; }
  setAttribute(attr, val) { this.attributes[attr] = String(val); }
  removeAttribute(attr) { delete this.attributes[attr]; }

  appendChild(child) {
    if (!child) return child;
    if (child.parentElement) {
      child.parentElement.removeChild(child);
    }
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  insertBefore(newChild, refChild) {
    if (!refChild) return this.appendChild(newChild);
    if (newChild.parentElement) {
      newChild.parentElement.removeChild(newChild);
    }
    const idx = this.children.indexOf(refChild);
    if (idx === -1) return this.appendChild(newChild);
    newChild.parentElement = this;
    this.children.splice(idx, 0, newChild);
    return newChild;
  }

  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx !== -1) {
      child.parentElement = null;
      this.children.splice(idx, 1);
    }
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

  click() {
    const handlers = this.eventListeners['click'] || [];
    handlers.forEach(h => h.call(this, { target: this, stopPropagation: () => {} }));
  }

  get textContent() {
    if (this.children.length === 0) return this._textContent;
    return this.children.map(c => c.textContent).join('');
  }
  set textContent(val) {
    this._textContent = String(val);
    this.children = [];
  }

  get innerHTML() {
    if (this._innerHTML) return this._innerHTML;
    return this.textContent;
  }
  set innerHTML(htmlStr) {
    this._innerHTML = htmlStr;
    this.children = [];
    if (!htmlStr) return;

    const stack = [this];
    const regex = /<(\/)?([a-zA-Z0-9-]+)([^>]*)>|([^<]+)/g;
    let match;
    while ((match = regex.exec(htmlStr)) !== null) {
      const [full, isClosing, tagName, attrsStr, text] = match;
      if (text) {
        const t = text.trim();
        if (t && stack.length > 0) {
          const parent = stack[stack.length - 1];
          if (!parent._textContent) parent._textContent = t;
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
    this.documentElement = this.body;
    this.elementsById = new Map();
    this.eventListeners = {};
  }

  createElement(tag) { return new MockElement(tag); }
  createElementNS(ns, tag) { return new MockElement(tag); }

  getElementById(id) {
    return this.body.querySelector('#' + id);
  }

  querySelector(selector) { return this.body.querySelector(selector); }
  querySelectorAll(selector) { return this.body.querySelectorAll(selector); }

  addEventListener(event, handler) {
    if (!this.eventListeners[event]) this.eventListeners[event] = [];
    this.eventListeners[event].push(handler);
  }
}

// Extract script from index.html
const scriptMatch = html.match(/<script id="friday-chat-subsystem-script">([\s\S]*?)<\/script>/);
assert.ok(scriptMatch, 'index.html must include friday-chat-subsystem-script');
const chatIntegrationScript = scriptMatch[1];

// Set up mock DOM & Window
const doc = new MockDocument();
const desktop = new MockElement('div');
desktop.id = 'friday-desktop';
doc.body.appendChild(desktop);

const header = new MockElement('header');
const headerRight = new MockElement('div');
headerRight.className = 'flex items-center gap-5';
header.appendChild(headerRight);
desktop.appendChild(header);

const sleepCoreBtn = new MockElement('button');
sleepCoreBtn.title = 'Sleep core';
let coreSlept = false;
sleepCoreBtn.addEventListener('click', () => { coreSlept = true; });
desktop.appendChild(sleepCoreBtn);

const awakeCoreBtn = new MockElement('button');
awakeCoreBtn.title = 'Awake Friday';
let coreAwakened = false;
awakeCoreBtn.addEventListener('click', () => { coreAwakened = true; });
desktop.appendChild(awakeCoreBtn);

// Existing HTML chat subsystem container
const subsystem = new MockElement('div');
subsystem.id = 'friday-chat-subsystem';
subsystem.className = 'friday-chat-subsystem theme-oled';
subsystem.style.display = 'none';

// Left Sidebar for chat history
const sidebar = new MockElement('aside');
sidebar.id = 'friday-chat-sidebar';
sidebar.className = 'chat-sidebar';

const newChatBtn = new MockElement('button');
newChatBtn.id = 'friday-chat-new-btn';
newChatBtn.className = 'chat-sidebar-new-btn';
sidebar.appendChild(newChatBtn);

const sessionsList = new MockElement('div');
sessionsList.id = 'friday-chat-sessions-list';
sessionsList.className = 'chat-sidebar-sessions';
sidebar.appendChild(sessionsList);

subsystem.appendChild(sidebar);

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
['theme-oled', 'theme-slate', 'theme-midnight', 'theme-neon', 'theme-emerald', 'theme-purple', 'theme-monolith'].forEach(t => {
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

doc.body.appendChild(subsystem);

// Mock Sound Effects
const audioCalls = { send: 0, receive: 0, reaction: 0, modeSwitch: 0 };
const mockAudioEffects = {
  playSend: () => { audioCalls.send++; },
  playReceive: () => { audioCalls.receive++; },
  playReaction: () => { audioCalls.reaction++; },
  playModeSwitch: () => { audioCalls.modeSwitch++; }
};

// Mock LocalStorage
const storage = new Map();
const mockLocalStorage = {
  getItem: (key) => storage.get(key) || null,
  setItem: (key, val) => storage.set(key, String(val)),
  removeItem: (key) => storage.delete(key),
  clear: () => storage.clear()
};

// Mock PromptBar factory
let lastCreatedPromptBar = null;
function mockCreatePromptBarElement(opts) {
  const el = new MockElement('div');
  el.className = 'friday-promptbar';
  el.onSend = opts && opts.onSend;
  el.onStop = opts && opts.onStop;
  el.isGenerating = false;
  el.setGenerating = function(g) { el.isGenerating = !!g; };
  el.focus = function() {};
  lastCreatedPromptBar = el;
  return el;
}

// Mock Streaming Fetch
let mockFetchPayload = null;
function mockFetch(url, options) {
  mockFetchPayload = options ? JSON.parse(options.body) : null;
  const sseLines = [
    'data: {"type":"vibe","reaction":"💡"}\n\n',
    'data: {"type":"thought_step","step":"Reading the question"}\n\n',
    'data: {"type":"token","token":"Quantum "}\n\n',
    'data: {"type":"token","token":"computing is fascinating."}\n\n',
    'data: {"type":"done","totalTokens":5}\n\n'
  ];

  return Promise.resolve({
    ok: true,
    status: 200,
    body: {
      getReader: () => {
        let index = 0;
        return {
          read: () => {
            if (index < sseLines.length) {
              const str = sseLines[index++];
              return Promise.resolve({ done: false, value: Buffer.from(str) });
            }
            return Promise.resolve({ done: true, value: undefined });
          }
        };
      }
    }
  });
}

// Execute chat script in VM context
const windowEventListeners = {};
const context = {
  window: {},
  document: doc,
  localStorage: mockLocalStorage,
  FridayAudioEffects: mockAudioEffects,
  createPromptBarElement: mockCreatePromptBarElement,
  fetch: mockFetch,
  TextDecoder: require('util').TextDecoder,
  AbortController: global.AbortController || class { constructor() { this.signal = {}; } abort() {} },
  MutationObserver: class { constructor(cb) { this.cb = cb; } observe() {} disconnect() {} },
  setTimeout: setTimeout,
  clearTimeout: clearTimeout,
  console: console,
  addEventListener: (evt, fn) => {
    if (!windowEventListeners[evt]) windowEventListeners[evt] = [];
    windowEventListeners[evt].push(fn);
  },
  removeEventListener: (evt, fn) => {
    if (windowEventListeners[evt]) {
      const idx = windowEventListeners[evt].indexOf(fn);
      if (idx !== -1) windowEventListeners[evt].splice(idx, 1);
    }
  }
};
context.window = context;

vm.createContext(context);
vm.runInContext(chatIntegrationScript, context);

// 1. Verify Header Mode Toggle is NOT mounted in Voice UI header
const modeToggle = doc.getElementById('friday-header-mode-toggle');
assert.strictEqual(modeToggle, null, '#friday-header-mode-toggle must NOT be mounted in voice header');
assert.strictEqual(context.window.__fridayActiveMode, 'voice', 'Default mode should be voice');

// 2. Test Switching to Chat Mode via Keyboard Shortcut or fridaySetMode
console.log('Testing switch to chat mode via keyboard shortcut / fridaySetMode...');
if (windowEventListeners['keydown']) {
  windowEventListeners['keydown'].forEach(h => h({ ctrlKey: true, shiftKey: true, key: 'c', preventDefault: () => {} }));
} else {
  context.window.fridaySetMode('chat');
}
assert.strictEqual(context.window.__fridayActiveMode, 'chat', 'Mode should transition to chat');
assert.strictEqual(context.window.__fridayLiveVoiceMuted, true, 'Live voice must be muted in chat mode');
assert.ok(subsystem.querySelector('#friday-chat-sidebar'), 'Left chat sidebar must exist');
assert.ok(subsystem.querySelector('#friday-chat-new-btn'), 'New chat button must exist');
assert.strictEqual(subsystem.style.display, 'flex', 'friday-chat-subsystem must be visible');
assert.ok(chatbarChatBtn.classList.contains('is-active'), 'Chatbar chat button should have is-active');
assert.ok(!chatbarVoiceBtn.classList.contains('is-active'), 'Chatbar voice button should not have is-active');
assert.ok(audioCalls.modeSwitch >= 1, 'FridayAudioEffects.playModeSwitch should be called');
console.log('✓ Switch to chat mode passed (voice isolation verified)');

// 3. Test Theme Switching
console.log('Testing theme switching & persistence...');
themeSelect.value = 'theme-neon';
themeSelect.eventListeners['change'][0]({ target: themeSelect });
assert.ok(subsystem.classList.contains('theme-neon'), 'Subsystem should have theme-neon');
assert.strictEqual(mockLocalStorage.getItem('friday.chat.theme'), 'theme-neon', 'Theme should be persisted in localStorage');
console.log('✓ Theme switching & persistence passed');

// 4. Test PromptBar Message Send & Streaming Flow (Clean direct stream - NO thinking/loading animations)
console.log('Testing message sending and SSE streaming (NO thinking animations)...');
assert.ok(lastCreatedPromptBar, 'PromptBar should have been created');
const prevSendCalls = audioCalls.send;
const prevReceiveCalls = audioCalls.receive;
const prevReactionCalls = audioCalls.reaction;

lastCreatedPromptBar.onSend({
  text: 'What is quantum computing?',
  model: 'nova-3',
  effort: 'Medium',
  attachments: []
});

assert.strictEqual(audioCalls.send, prevSendCalls + 1, 'playSend should be called on message send');

// Check user bubble
const userBubble = subsystem.querySelector('.chat-bubble-user');
assert.ok(userBubble, 'User bubble must be rendered');
assert.ok(userBubble.textContent.includes('What is quantum computing?'), 'User text should match input');

// Allow fetch promise chain to run
setTimeout(() => {
  // Verify NO thinking animation or ThoughtLine element was rendered
  const thoughtlineEl = subsystem.querySelector('.friday-thoughtline');
  assert.strictEqual(thoughtlineEl, null, 'No ThoughtLine or thinking animation should be rendered in chat');

  // Check Vibe Reaction on User Bubble
  const vibeBadge = subsystem.querySelector('.friday-user-vibe-badge');
  assert.ok(vibeBadge, 'User vibe badge must be present');
  assert.strictEqual(vibeBadge.textContent, '💡', 'Vibe badge should display 💡');
  assert.ok(audioCalls.reaction > prevReactionCalls, 'playReaction should be called on vibe');

  // Check AI response bubble
  const aiBubble = subsystem.querySelector('.chat-bubble-ai');
  assert.ok(aiBubble, 'AI bubble must be rendered');
  const markdownDiv = aiBubble.querySelector('.chat-bubble-markdown');
  assert.ok(markdownDiv, 'Markdown div must exist in AI bubble');
  assert.ok(markdownDiv.textContent.includes('Quantum computing is fascinating.'), 'AI response tokens should be rendered directly');

  assert.strictEqual(audioCalls.receive, prevReceiveCalls + 1, 'playReceive should be called on completion');
  console.log('✓ Direct streaming tokens & vibe reaction passed (no thinking animations)');

  // 5. Test Dual Reactions on AI Message Bubble
  console.log('Testing dual reactions on AI message...');
  const reactionBar = aiBubble.querySelector('.friday-ai-reaction-bar');
  assert.ok(reactionBar, 'AI bubble must have hover reaction bar');
  const reactionButtons = reactionBar.querySelectorAll('.ai-reaction-btn');
  assert.strictEqual(reactionButtons.length, 6, 'Reaction bar must offer 6 reaction emojis');

  const heartBtn = reactionButtons.find(b => b.dataset.reaction === '❤️');
  assert.ok(heartBtn, 'Heart reaction button must exist');

  const beforeReact = audioCalls.reaction;
  heartBtn.click();
  const badgesContainer = aiBubble.querySelector('.chat-ai-reaction-badges');
  const heartBadge = badgesContainer.querySelector('.chat-ai-reaction-badge');
  assert.ok(heartBadge, 'Clicking reaction must create a reaction badge');
  assert.ok(heartBadge.textContent.includes('❤️'), 'Badge text must include ❤️');
  assert.strictEqual(audioCalls.reaction, beforeReact + 1, 'Clicking reaction must playReaction');

  // Clicking again toggles reaction off
  heartBadge.click();
  assert.strictEqual(badgesContainer.querySelectorAll('.chat-ai-reaction-badge').length, 0, 'Reaction badge should toggle off when clicked');
  console.log('✓ Dual reactions toolbar & toggling passed');

  // 6. Test Switching back to Live Voice from Chat Bar Toggle and Escape key
  console.log('Testing switch back to live voice from chat top bar...');
  chatbarVoiceBtn.click();
  assert.strictEqual(context.window.__fridayActiveMode, 'voice', 'Mode should return to voice');
  assert.strictEqual(context.window.__fridayLiveVoiceMuted, false, 'Live voice must not be muted');
  assert.ok(coreAwakened, 'activateFridayMic should have re-awakened core');
  assert.strictEqual(subsystem.style.display, 'none', 'friday-chat-subsystem must be hidden');
  assert.ok(chatbarVoiceBtn.classList.contains('is-active'), 'Chatbar voice button should have is-active');
  assert.ok(!chatbarChatBtn.classList.contains('is-active'), 'Chatbar chat button should not have is-active');
  assert.strictEqual(doc.getElementById('friday-header-mode-toggle'), null, 'Voice header must stay clean with no mode toggle pill');
  console.log('✓ Switch back to live voice from chat top bar passed');

  // 7. Test Escape key in chat mode
  console.log('Testing Escape key returns to voice mode...');
  context.window.fridaySetMode('chat');
  assert.strictEqual(context.window.__fridayActiveMode, 'chat', 'Mode should be chat before Escape');
  if (windowEventListeners['keydown']) {
    windowEventListeners['keydown'].forEach(h => h({ key: 'Escape', preventDefault: () => {} }));
  }
  assert.strictEqual(context.window.__fridayActiveMode, 'voice', 'Escape key should return to voice mode');
  assert.strictEqual(subsystem.style.display, 'none', 'Subsystem should be hidden after Escape');
  console.log('✓ Escape key return to voice mode passed');

  console.log('\n===========================================');
  console.log('✓ ALL CHAT INTEGRATION TESTS PASSED CLEANLY');
  console.log('===========================================');
}, 100);
