const fs = require('fs');
const path = require('path');
const assert = require('assert');
const vm = require('vm');

const compPath = path.resolve('resources/app/dist/assets/friday_chat_components.js');

// 1. Basic file existence and export checks
assert.ok(fs.existsSync(compPath), 'friday_chat_components.js must exist');
const compCode = fs.readFileSync(compPath, 'utf8');

assert.ok(compCode.includes('createThoughtLineElement'), 'Must export createThoughtLineElement');
assert.ok(compCode.includes('createPromptBarElement'), 'Must export createPromptBarElement');
assert.ok(compCode.includes('thought-line-shimmer'), 'Must contain ThoughtLine shimmer animation');
assert.ok(compCode.includes('prompt-bar-pop'), 'Must contain PromptBar pop animation');

// 2. Mock DOM environment for functional verification
class MockClassList {
  constructor() {
    this._classes = new Set();
  }
  add(...names) { names.forEach(n => this._classes.add(n)); }
  remove(...names) { names.forEach(n => this._classes.delete(n)); }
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

class MockElement {
  constructor(tagName = 'div') {
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.childNodes = [];
    this.parentElement = null;
    this.classList = new MockClassList();
    this.style = {};
    this.attributes = {};
    this.eventListeners = {};
    this.innerHTML = '';
    this.innerText = '';
    this.textContent = '';
    this.value = '';
    this.scrollHeight = 36;
    this.dataset = {};
  }

  get className() {
    return this.classList.value;
  }
  set className(val) {
    this.classList = new MockClassList();
    String(val).split(/\s+/).filter(Boolean).forEach(c => this.classList.add(c));
  }
  get firstChild() {
    return this.children[0] || null;
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
    if (name === 'class') {
      this.classList = new MockClassList();
      String(value).split(/\s+/).filter(Boolean).forEach(c => this.classList.add(c));
    }
  }

  getAttribute(name) {
    return this.attributes[name] || null;
  }

  removeAttribute(name) {
    delete this.attributes[name];
  }

  appendChild(child) {
    child.parentElement = this;
    this.children.push(child);
    this.childNodes.push(child);
    return child;
  }

  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx !== -1) {
      this.children.splice(idx, 1);
      child.parentElement = null;
    }
    const idxChild = this.childNodes.indexOf(child);
    if (idxChild !== -1) {
      this.childNodes.splice(idxChild, 1);
    }
    return child;
  }

  querySelector(selector) {
    return this._find(selector);
  }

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
    if (selector.startsWith('.')) {
      return el.classList.contains(selector.slice(1));
    }
    if (selector.startsWith('#')) {
      return el.getAttribute('id') === selector.slice(1);
    }
    if (selector.startsWith('[')) {
      const match = selector.match(/\[([a-zA-Z0-9_-]+)(?:=["']?(.*?)["']?)?\]/);
      if (match) {
        const attr = match[1];
        const val = match[2];
        if (val === undefined) return el.getAttribute(attr) !== null;
        return el.getAttribute(attr) === val;
      }
    }
    return el.tagName.toLowerCase() === selector.toLowerCase();
  }

  addEventListener(event, handler) {
    if (!this.eventListeners[event]) {
      this.eventListeners[event] = [];
    }
    this.eventListeners[event].push(handler);
  }

  removeEventListener(event, handler) {
    if (!this.eventListeners[event]) return;
    this.eventListeners[event] = this.eventListeners[event].filter(h => h !== handler);
  }

  dispatchEvent(event) {
    const handlers = this.eventListeners[event.type] || [];
    handlers.forEach(h => h.call(this, event));
  }

  click() {
    this.dispatchEvent({ type: 'click', target: this, preventDefault: () => {}, stopPropagation: () => {} });
  }

  focus() {}
  blur() {}

  getContext(type) {
    return {
      clearRect: () => {},
      beginPath: () => {},
      arc: () => {},
      fill: () => {},
      fillStyle: '',
      shadowBlur: 0,
      shadowColor: '',
    };
  }
}

let docListeners = [];
const mockDocument = {
  createElement: (tag) => new MockElement(tag),
  createElementNS: (ns, tag) => new MockElement(tag),
  getElementById: (id) => null,
  head: new MockElement('head'),
  body: new MockElement('body'),
  addEventListener: (type, handler) => { docListeners.push({ type, handler }); },
  removeEventListener: (type, handler) => {
    docListeners = docListeners.filter(l => !(l.type === type && l.handler === handler));
  },
};

const mockWindow = {
  document: mockDocument,
  requestAnimationFrame: (cb) => setTimeout(cb, 16),
  cancelAnimationFrame: (id) => clearTimeout(id),
  setInterval: setInterval,
  clearInterval: clearInterval,
  setTimeout: setTimeout,
  clearTimeout: clearTimeout,
  addEventListener: () => {},
  removeEventListener: () => {},
};

const sandbox = {
  window: mockWindow,
  document: mockDocument,
  console: console,
  setInterval: setInterval,
  clearInterval: clearInterval,
  setTimeout: setTimeout,
  clearTimeout: clearTimeout,
  requestAnimationFrame: mockWindow.requestAnimationFrame,
  cancelAnimationFrame: mockWindow.cancelAnimationFrame,
};

vm.createContext(sandbox);
vm.runInContext(compCode, sandbox);

assert.strictEqual(typeof sandbox.window.createThoughtLineElement, 'function', 'createThoughtLineElement must be defined');
assert.strictEqual(typeof sandbox.window.createPromptBarElement, 'function', 'createPromptBarElement must be defined');

// 3. Functional Test: createThoughtLineElement
let settleFired = false;
const thoughtLine = sandbox.window.createThoughtLineElement({
  steps: ['Reading the question'],
  label: 'Thinking...',
  doneLabel: 'Thought for 1.2s',
  onSettle: () => { settleFired = true; }
});

assert.ok(thoughtLine, 'ThoughtLine element must be created');
assert.ok(thoughtLine.classList.contains('friday-thoughtline'), 'Root must have friday-thoughtline class');
assert.strictEqual(typeof thoughtLine.addStep, 'function', 'Must have addStep method');
assert.strictEqual(typeof thoughtLine.settle, 'function', 'Must have settle method');
assert.strictEqual(typeof thoughtLine.toggleCollapse, 'function', 'Must have toggleCollapse method');

// Test adding steps
thoughtLine.addStep('Searching your notes & memory');
thoughtLine.addStep('Synthesizing reasoning paths');
const steps = thoughtLine.querySelectorAll('.thought-step-item');
assert.strictEqual(steps.length, 3, 'Must render 3 steps');

// Test settle
thoughtLine.settle({ duration: '1.2s' });
assert.ok(thoughtLine.classList.contains('settled'), 'Must have settled class after settle()');
assert.strictEqual(settleFired, true, 'onSettle callback must be triggered');

// 4. Functional Test: createPromptBarElement
let sentPayload = null;
let stopped = false;
let dictateActive = false;
let attachClicked = false;

const promptBar = sandbox.window.createPromptBarElement({
  placeholder: 'Ask FRIDAY anything...',
  models: ['FRIDAY Nova (Default)', 'FRIDAY Pro', 'FRIDAY Ultra'],
  efforts: ['Low', 'Medium', 'High', 'Extra', 'Max'],
  onSend: (data) => { sentPayload = data; },
  onStop: () => { stopped = true; },
  onAttach: () => { attachClicked = true; },
  onDictate: (active) => { dictateActive = active; },
});

assert.ok(promptBar, 'PromptBar element must be created');
assert.ok(promptBar.classList.contains('friday-promptbar'), 'Must have friday-promptbar class');

// Check child components
const textarea = promptBar.querySelector('textarea');
assert.ok(textarea, 'Must have a textarea');

const sendBtn = promptBar.querySelector('.pb-send-btn');
assert.ok(sendBtn, 'Must have send button');

// Model selector and dictate (mic) buttons are removed by default as requested
assert.strictEqual(promptBar.querySelector('.pb-model-btn'), null, 'Model selection section must be removed from prompt bar');
assert.strictEqual(promptBar.querySelector('.pb-dictate-btn'), null, 'Mic button must be removed from prompt bar');

const effortSlider = promptBar.querySelector('.pb-effort-slider');
assert.ok(effortSlider, 'Must have effort slider');

const attachBtn = promptBar.querySelector('.pb-attach-btn');
assert.ok(attachBtn, 'Must have attach/sources button');

const canvas = promptBar.querySelector('.pb-particle-canvas');
assert.ok(canvas, 'Must have particle canvas');

// Test typing and sending
textarea.value = 'Hello FRIDAY, what is the meaning of life?';
sendBtn.click();
assert.ok(sentPayload, 'onSend must be fired');
assert.strictEqual(sentPayload.text, 'Hello FRIDAY, what is the meaning of life?');
assert.strictEqual(sentPayload.effort, 'Medium'); // default effort

// Test generating state & stop button
promptBar.setGenerating(true);
assert.ok(promptBar.classList.contains('generating'), 'Must have generating class');
sendBtn.click();
assert.strictEqual(stopped, true, 'onStop must be fired when clicked during generation');
promptBar.setGenerating(false);

// Test effort change to Max activates particle effect
assert.strictEqual(typeof promptBar.setEffort, 'function');
promptBar.setEffort('Max');
assert.strictEqual(promptBar.getEffort(), 'Max');
assert.ok(promptBar.classList.contains('effort-max'), 'Must have effort-max class when effort is Max');

// Test optional dictation when explicitly requested via opts.showDictate
const pbWithDictate = sandbox.window.createPromptBarElement({
  showDictate: true,
  onDictate: (active) => { dictateActive = active; }
});
const dictateBtn = pbWithDictate.querySelector('.pb-dictate-btn');
assert.ok(dictateBtn, 'Dictate button should exist when showDictate: true');
dictateBtn.click();
assert.strictEqual(dictateActive, true, 'onDictate must be called with true');
dictateBtn.click();
assert.strictEqual(dictateActive, false, 'onDictate must be called with false');
pbWithDictate.destroy();

// Test attachments
assert.strictEqual(typeof promptBar.addAttachment, 'function');
promptBar.addAttachment({ id: 'att-1', name: 'document.pdf', type: 'application/pdf', size: 2048 });
const chips = promptBar.querySelectorAll('.pb-attachment-chip');
assert.strictEqual(chips.length, 1, 'Should have 1 attachment chip');
promptBar.removeAttachment('att-1');
const chipsAfter = promptBar.querySelectorAll('.pb-attachment-chip');
assert.strictEqual(chipsAfter.length, 0, 'Should have 0 attachment chips after removal');

// Test opts.doneLabel fallback
const tlFallback = sandbox.window.createThoughtLineElement({
  doneLabel: 'Default Done Label'
});
tlFallback.settle();
const tlFallbackLabel = tlFallback.querySelector('.thoughtline-label');
assert.strictEqual(tlFallbackLabel.textContent, 'Default Done Label', 'settle() must fall back to opts.doneLabel');
tlFallback.destroy();

// Test IME composition check
let imeSent = false;
const pbIme = sandbox.window.createPromptBarElement({
  onSend: () => { imeSent = true; }
});
const pbImeText = pbIme.querySelector('textarea');
pbImeText.value = '日本語テスト';
pbImeText.dispatchEvent({ type: 'keydown', key: 'Enter', shiftKey: false, isComposing: true, preventDefault: () => {} });
assert.strictEqual(imeSent, false, 'onSend must not fire when isComposing is true');
pbIme.destroy();

// Verify document listener cleanup on promptBar destroy
const initialDocClickCount = docListeners.filter(l => l.type === 'click').length;
assert.ok(initialDocClickCount > 0, 'Document click listener should have been registered');
promptBar.destroy();
const finalDocClickCount = docListeners.filter(l => l.type === 'click').length;
assert.strictEqual(finalDocClickCount, 0, 'Document click listener must be removed on destroy()');

thoughtLine.destroy();

console.log('✓ Chat components verification passed');
process.exit(0);
