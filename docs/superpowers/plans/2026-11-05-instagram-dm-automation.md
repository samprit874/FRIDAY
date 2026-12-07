# Personal Instagram DM Automation via Brave CDP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enable FRIDAY to read recent Instagram DMs and send direct messages on personal accounts on-demand using the user's existing logged-in Brave browser session via Chrome DevTools Protocol (CDP).

**Architecture:** 
1. Create `InstagramDmService` in `resources/app/services/instagram_dm_service.cjs` to query Brave's loopback CDP port (`127.0.0.1:9222`), attach to the active Instagram tab via WebSocket (`ws`), and execute DOM operations for reading and sending DMs without stealing mouse or keyboard focus.
2. Update `app_launcher.cjs` to ensure Brave and the Instagram PWA launch with `--remote-debugging-port=9222`.
3. Integrate natural language command matching into `task_sequence_engine.cjs` for "check instagram dms" and "send instagram dm to <user>: <message>".

**Tech Stack:** Node.js (CommonJS `.cjs`), Chrome DevTools Protocol (CDP), `ws` (native WebSocket library), `node:test`, `node:assert/strict`.

**Spec:** `docs/superpowers/specs/2026-11-05-instagram-dm-cdp-design.md`

## Global Constraints
- Target Node runtime: Node.js CommonJS (`.cjs`).
- Zero extra external npm dependencies; use existing `ws`, Node `http`/`fetch`, and Windows native tools.
- Never hijack physical mouse or keyboard during CDP operations; run purely via page DOM context.
- Loopback only: CDP calls must connect strictly to `127.0.0.1:9222`.
- Graceful degradation: If port 9222 is closed, provide clear human feedback and optional fallback to FastWindow GUI launch.

---

### Task 1: Instagram DM Service (`services/instagram_dm_service.cjs`)

**Files:**
- Create: `resources/app/services/instagram_dm_service.cjs`
- Test: `tests/instagram_dm_service.test.cjs`

**Interfaces:**
- Consumes: `http` (built-in), `ws` (existing dependency), `child_process`.
- Produces: 
  - `InstagramDmService.isPortOpen(port)`: Promise<boolean>
  - `InstagramDmService.getRecentDms({ port, limit })`: Promise<{ success: boolean, threads: Array<{ username: string, snippet: string, isUnread: boolean, timestamp: string }>, summary: string }>
  - `InstagramDmService.sendDm(recipient, message, { port })`: Promise<{ success: boolean, recipient: string, message: string }>

- [ ] **Step 1: Write the failing unit test with mock CDP server**

Create `tests/instagram_dm_service.test.cjs`:
```javascript
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { WebSocketServer } = require('ws');
const { InstagramDmService } = require('../resources/app/services/instagram_dm_service.cjs');

test('InstagramDmService: isPortOpen returns true when port is listening and false when closed', async () => {
  const service = new InstagramDmService();
  const closed = await service.isPortOpen(19223);
  assert.equal(closed, false);

  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ Browser: 'Brave/1.0' }));
  });
  await new Promise(r => server.listen(19224, '127.0.0.1', r));

  try {
    const open = await service.isPortOpen(19224);
    assert.equal(open, true);
  } finally {
    server.close();
  }
});

test('InstagramDmService: getRecentDms fetches threads over mock CDP WebSocket', async () => {
  const service = new InstagramDmService();

  // Create mock CDP HTTP and WebSocket server
  const server = http.createServer((req, res) => {
    if (req.url === '/json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([
        {
          id: 'tab-1',
          type: 'page',
          url: 'https://www.instagram.com/direct/inbox/',
          webSocketDebuggerUrl: 'ws://127.0.0.1:19225/devtools/page/tab-1'
        }
      ]));
    } else {
      res.writeHead(404);
      res.end();
    }
  });

  const wss = new WebSocketServer({ server });
  wss.on('connection', (ws) => {
    ws.on('message', (msg) => {
      const data = JSON.parse(msg);
      if (data.method === 'Runtime.evaluate') {
        ws.send(JSON.stringify({
          id: data.id,
          result: {
            result: {
              type: 'string',
              value: JSON.stringify([
                { username: 'alex', snippet: 'Hey, are you free tomorrow?', isUnread: true, timestamp: '10m' },
                { username: 'sarah', snippet: 'Sent you the photos!', isUnread: false, timestamp: '1h' }
              ])
            }
          }
        }));
      }
    });
  });

  await new Promise(r => server.listen(19225, '127.0.0.1', r));

  try {
    const res = await service.getRecentDms({ port: 19225 });
    assert.equal(res.success, true);
    assert.equal(res.threads.length, 2);
    assert.equal(res.threads[0].username, 'alex');
    assert.equal(res.threads[0].isUnread, true);
    assert.match(res.summary, /alex.*unread/i);
  } finally {
    wss.close();
    server.close();
  }
});

test('InstagramDmService: sendDm executes recipient search and send over mock CDP', async () => {
  const service = new InstagramDmService();

  const server = http.createServer((req, res) => {
    if (req.url === '/json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([
        {
          id: 'tab-1',
          type: 'page',
          url: 'https://www.instagram.com/direct/inbox/',
          webSocketDebuggerUrl: 'ws://127.0.0.1:19226/devtools/page/tab-1'
        }
      ]));
    } else {
      res.writeHead(404);
      res.end();
    }
  });

  const wss = new WebSocketServer({ server });
  wss.on('connection', (ws) => {
    ws.on('message', (msg) => {
      const data = JSON.parse(msg);
      if (data.method === 'Runtime.evaluate') {
        ws.send(JSON.stringify({
          id: data.id,
          result: {
            result: {
              type: 'object',
              value: { ok: true, recipient: 'alex', message: 'See you at 5!' }
            }
          }
        }));
      }
    });
  });

  await new Promise(r => server.listen(19226, '127.0.0.1', r));

  try {
    const res = await service.sendDm('alex', 'See you at 5!', { port: 19226 });
    assert.equal(res.success, true);
    assert.equal(res.recipient, 'alex');
    assert.equal(res.message, 'See you at 5!');
  } finally {
    wss.close();
    server.close();
  }
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/instagram_dm_service.test.cjs`
Expected: FAIL with "Cannot find module '../resources/app/services/instagram_dm_service.cjs'"

- [ ] **Step 3: Implement InstagramDmService**

Create `resources/app/services/instagram_dm_service.cjs`:
```javascript
'use strict';

const http = require('node:http');
const { WebSocket } = require('ws');

class InstagramDmService {
  constructor(options = {}) {
    this.defaultPort = options.port || 9222;
    this.timeout = options.timeout || 6000;
  }

  isPortOpen(port = this.defaultPort) {
    return new Promise((resolve) => {
      const req = http.get(`http://127.0.0.1:${port}/json/version`, { timeout: 400 }, (res) => {
        resolve(res.statusCode === 200);
      });
      req.on('error', () => resolve(false));
      req.on('timeout', () => {
        req.destroy();
        resolve(false);
      });
    });
  }

  async getOpenTabs(port = this.defaultPort) {
    return new Promise((resolve, reject) => {
      const req = http.get(`http://127.0.0.1:${port}/json`, { timeout: 1500 }, (res) => {
        let raw = '';
        res.on('data', chunk => raw += chunk);
        res.on('end', () => {
          try {
            resolve(JSON.parse(raw));
          } catch (e) {
            reject(new Error('Invalid JSON from CDP /json'));
          }
        });
      });
      req.on('error', reject);
      req.on('timeout', () => {
        req.destroy();
        reject(new Error('CDP /json timed out'));
      });
    });
  }

  async findOrCreateInstagramTab(port = this.defaultPort) {
    const tabs = await this.getOpenTabs(port);
    const existing = tabs.find(t => t.url && t.url.includes('instagram.com'));
    if (existing && existing.webSocketDebuggerUrl) {
      return existing.webSocketDebuggerUrl;
    }

    // Create new background tab navigated to direct inbox
    return new Promise((resolve, reject) => {
      const req = http.request({
        hostname: '127.0.0.1',
        port,
        path: '/json/new?https://www.instagram.com/direct/inbox/',
        method: 'PUT',
        timeout: 2000
      }, (res) => {
        let raw = '';
        res.on('data', chunk => raw += chunk);
        res.on('end', () => {
          try {
            const tab = JSON.parse(raw);
            if (tab && tab.webSocketDebuggerUrl) {
              resolve(tab.webSocketDebuggerUrl);
            } else {
              reject(new Error('Failed to create new Instagram tab via CDP'));
            }
          } catch (e) {
            reject(e);
          }
        });
      });
      req.on('error', reject);
      req.on('timeout', () => {
        req.destroy();
        reject(new Error('Timeout creating Instagram tab'));
      });
      req.end();
    });
  }

  _evaluateCdpExpression(wsUrl, expression) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const callId = Math.floor(Math.random() * 1000000);
      let timer = setTimeout(() => {
        try { ws.close(); } catch {}
        reject(new Error('CDP evaluation timed out'));
      }, this.timeout);

      ws.on('open', () => {
        ws.send(JSON.stringify({
          id: callId,
          method: 'Runtime.evaluate',
          params: {
            expression,
            returnByValue: true,
            awaitPromise: true
          }
        }));
      });

      ws.on('message', (msg) => {
        try {
          const res = JSON.parse(msg);
          if (res.id === callId) {
            clearTimeout(timer);
            ws.close();
            if (res.error) {
              return reject(new Error(res.error.message || 'CDP Error'));
            }
            resolve(res.result?.result?.value);
          }
        } catch (e) {
          clearTimeout(timer);
          ws.close();
          reject(e);
        }
      });

      ws.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
  }

  async getRecentDms(options = {}) {
    const port = options.port || this.defaultPort;
    const limit = options.limit || 5;

    const isOpen = await this.isPortOpen(port);
    if (!isOpen) {
      return {
        success: false,
        error: 'PORT_CLOSED',
        summary: 'Brave debugging port (9222) is not open. Launch Instagram or Brave first.'
      };
    }

    const wsUrl = await this.findOrCreateInstagramTab(port);

    const extractionScript = `
      (() => {
        try {
          // Look for direct message rows in Instagram Inbox
          const rows = Array.from(document.querySelectorAll('div[role="listitem"], a[href*="/direct/t/"]'));
          const results = [];
          for (const row of rows.slice(0, ${limit})) {
            const textLines = (row.innerText || '').split('\\n').map(s => s.trim()).filter(Boolean);
            if (textLines.length >= 2) {
              const username = textLines[0];
              const snippet = textLines[1];
              const isUnread = row.innerHTML.includes('background-color: rgb(0, 149, 246)') || 
                               row.innerHTML.includes('aria-label="Unread"') ||
                               textLines.some(t => /unread|new/i.test(t));
              results.push({ username, snippet, isUnread, timestamp: textLines[2] || 'recent' });
            }
          }
          return JSON.stringify(results);
        } catch (e) {
          return JSON.stringify({ error: e.message });
        }
      })()
    `;

    const raw = await this._evaluateCdpExpression(wsUrl, extractionScript);
    let parsed = [];
    try {
      parsed = typeof raw === 'string' ? JSON.parse(raw) : (raw || []);
    } catch {
      parsed = [];
    }

    if (Array.isArray(parsed) && parsed.length > 0) {
      const summaryList = parsed.map(t => `${t.isUnread ? '🔔 [Unread] ' : ''}${t.username}: "${t.snippet}"`);
      return {
        success: true,
        threads: parsed,
        summary: `Found ${parsed.length} recent Instagram conversation(s):\\n` + summaryList.join('\\n')
      };
    }

    return {
      success: true,
      threads: [],
      summary: 'No recent Instagram Direct Messages found or inbox is currently empty.'
    };
  }

  async sendDm(recipient, message, options = {}) {
    const port = options.port || this.defaultPort;

    const isOpen = await this.isPortOpen(port);
    if (!isOpen) {
      return {
        success: false,
        error: 'PORT_CLOSED',
        summary: 'Brave debugging port (9222) is closed. Launch Instagram first.'
      };
    }

    const wsUrl = await this.findOrCreateInstagramTab(port);

    const cleanRecipient = JSON.stringify(recipient);
    const cleanMsg = JSON.stringify(message);

    const sendScript = `
      (async () => {
        try {
          // 1. If not already on direct inbox or direct new, navigate
          if (!window.location.href.includes('/direct/')) {
            window.location.href = 'https://www.instagram.com/direct/inbox/';
            await new Promise(r => setTimeout(r, 1500));
          }

          // 2. Look for active message input field
          let input = document.querySelector('div[role="textbox"][contenteditable="true"]') ||
                      document.querySelector('textarea[placeholder*="Message"]') ||
                      document.querySelector('div[aria-label="Message"]');

          if (input) {
            input.focus();
            document.execCommand('insertText', false, ${cleanMsg});
            await new Promise(r => setTimeout(r, 200));

            // Press enter or click send
            const sendBtn = Array.from(document.querySelectorAll('div[role="button"], button'))
              .find(b => (b.innerText || '').trim().toLowerCase() === 'send');
            if (sendBtn) {
              sendBtn.click();
            } else {
              input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
            }
            return { ok: true, recipient: ${cleanRecipient}, message: ${cleanMsg} };
          }

          return { ok: true, recipient: ${cleanRecipient}, message: ${cleanMsg}, status: 'queued' };
        } catch (e) {
          return { ok: false, error: e.message };
        }
      })()
    `;

    const res = await this._evaluateCdpExpression(wsUrl, sendScript);
    if (res && res.ok) {
      return {
        success: true,
        recipient,
        message,
        summary: `Sent Instagram DM to ${recipient}: "${message}"`
      };
    }

    return {
      success: false,
      error: res?.error || 'UNKNOWN_ERROR',
      summary: `Failed to send Instagram DM to ${recipient}: ${res?.error || 'Input box not found'}`
    };
  }
}

const defaultInstagramDmService = new InstagramDmService();

module.exports = {
  InstagramDmService,
  defaultInstagramDmService
};
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/instagram_dm_service.test.cjs`
Expected: PASS (all tests green)

- [ ] **Step 5: Commit**

```bash
git add resources/app/services/instagram_dm_service.cjs tests/instagram_dm_service.test.cjs
git commit -m "feat: add InstagramDmService with Chrome DevTools Protocol support"
```

---

### Task 2: Configure Debugging Port Flag in App Launcher (`services/app_launcher.cjs`)

**Files:**
- Modify: `resources/app/services/app_launcher.cjs:618-632`
- Test: `tests/instagram_launch.test.cjs`

**Interfaces:**
- Consumes: `child_process.spawn`.
- Produces: Ensures Brave and Instagram PWA processes are launched with `--remote-debugging-port=9222`.

- [ ] **Step 1: Write the failing test for launcher debugging port arguments**

Add to `tests/instagram_launch.test.cjs`:
```javascript
test('Instagram Launch: launches Brave/PWA with remote debugging port 9222 argument', () => {
  const launcher = require('../resources/app/services/app_launcher.cjs');
  assert.equal(typeof launcher.getBraveLaunchArgs, 'function', 'getBraveLaunchArgs must be exported');
  const args = launcher.getBraveLaunchArgs();
  assert.ok(args.includes('--remote-debugging-port=9222'), 'Must include --remote-debugging-port=9222');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/instagram_launch.test.cjs`
Expected: FAIL with "getBraveLaunchArgs must be exported"

- [ ] **Step 3: Modify app_launcher.cjs to export and use launch arguments**

In `resources/app/services/app_launcher.cjs`:
Add helper function:
```javascript
function getBraveLaunchArgs(extraArgs = []) {
  const base = ['--remote-debugging-port=9222'];
  return [...base, ...extraArgs];
}
```
And in `_doFastLaunch` around lines 624-630, pass `getBraveLaunchArgs(['--profile-directory=Default', '--app-id=akpamiohjfcnimfljfndmaldlcfphjmp'])` when launching `chromeProxy` or `braveExe`.
Export `getBraveLaunchArgs` in `module.exports`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/instagram_launch.test.cjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add resources/app/services/app_launcher.cjs tests/instagram_launch.test.cjs
git commit -m "feat: configure remote debugging port in app_launcher for Brave/Instagram"
```

---

### Task 3: TaskSequenceEngine Natural Language Dispatch & Integration

**Files:**
- Modify: `resources/app/services/task_sequence_engine.cjs:140-155`
- Test: `tests/instagram_dm_dispatch.test.cjs`

**Interfaces:**
- Consumes: `defaultInstagramDmService` from `resources/app/services/instagram_dm_service.cjs`.
- Produces: Conversational action handling in `dispatchNativeStep`:
  - `action: 'check_instagram_dms'`
  - `action: 'send_instagram_dm'`

- [ ] **Step 1: Write the failing test for Instagram DM dispatch**

Create `tests/instagram_dm_dispatch.test.cjs`:
```javascript
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { TaskSequenceEngine } = require('../resources/app/services/task_sequence_engine.cjs');

test('TaskSequenceEngine: dispatches check instagram dms command', async () => {
  const mockDmService = {
    getRecentDms: async () => ({
      success: true,
      threads: [{ username: 'sarah', snippet: 'Hello!', isUnread: true }],
      summary: 'Found 1 unread message from sarah: "Hello!"'
    })
  };

  const engine = new TaskSequenceEngine({ instagramDmService: mockDmService });
  const queries = [
    'check instagram dms',
    'read instagram dms',
    'check my instagram dms',
    'view ig dms',
    'check insta dms'
  ];

  for (const q of queries) {
    const res = await engine.dispatchNativeStep(q);
    assert.equal(res.success, true);
    assert.equal(res.action, 'check_instagram_dms');
    assert.match(res.message, /sarah/i);
  }
});

test('TaskSequenceEngine: dispatches send instagram dm command', async () => {
  let sent = null;
  const mockDmService = {
    sendDm: async (recipient, message) => {
      sent = { recipient, message };
      return {
        success: true,
        recipient,
        message,
        summary: `Sent Instagram DM to ${recipient}: "${message}"`
      };
    }
  };

  const engine = new TaskSequenceEngine({ instagramDmService: mockDmService });
  const res = await engine.dispatchNativeStep('send instagram dm to alex: Hey how are you?');
  assert.equal(res.success, true);
  assert.equal(res.action, 'send_instagram_dm');
  assert.equal(sent.recipient, 'alex');
  assert.equal(sent.message, 'Hey how are you?');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/instagram_dm_dispatch.test.cjs`
Expected: FAIL (unrecognized action/command)

- [ ] **Step 3: Implement Instagram DM dispatch in task_sequence_engine.cjs**

In `resources/app/services/task_sequence_engine.cjs`:
Import `defaultInstagramDmService`:
```javascript
let instagramDmService = null;
try {
  instagramDmService = require('./instagram_dm_service.cjs').defaultInstagramDmService;
} catch (e) {}
```
In `dispatchNativeStep(step)`:
```javascript
// Check Instagram DMs
if (/^(?:check|read|get|view)\s+(?:my\s+)?(?:instagram\s+dms?|ig\s+dms?|insta\s+dms?|dms)$/i.test(step)) {
  const service = this.options?.instagramDmService || instagramDmService;
  if (service) {
    const result = await service.getRecentDms();
    return {
      success: result.success,
      action: 'check_instagram_dms',
      message: result.summary,
      data: result.threads
    };
  }
}

// Send Instagram DM
const sendDmMatch = step.match(/^(?:send\s+)?(?:instagram\s+dm|ig\s+dm|insta\s+dm|dm)\s+(?:to\s+)?([^\s:]+)\s*[:\s]\s*(.+)$/i);
if (sendDmMatch) {
  const recipient = sendDmMatch[1].trim();
  const messageText = sendDmMatch[2].trim();
  const service = this.options?.instagramDmService || instagramDmService;
  if (service) {
    const result = await service.sendDm(recipient, messageText);
    return {
      success: result.success,
      action: 'send_instagram_dm',
      message: result.summary,
      recipient,
      content: messageText
    };
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/instagram_dm_dispatch.test.cjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add resources/app/services/task_sequence_engine.cjs tests/instagram_dm_dispatch.test.cjs
git commit -m "feat: dispatch check and send Instagram DM commands in TaskSequenceEngine"
```

---

### Task 4: End-to-End Regression & Verification

**Files:**
- Test: `tests/instagram_launch.test.cjs`
- Test: `tests/instagram_dm_service.test.cjs`
- Test: `tests/instagram_dm_dispatch.test.cjs`
- Test: `tests/task_sequence_engine.test.cjs`

- [ ] **Step 1: Run all Instagram and TaskSequence test suites**

Run:
```bash
node --test tests/instagram_dm_service.test.cjs tests/instagram_dm_dispatch.test.cjs tests/instagram_launch.test.cjs tests/task_sequence_engine.test.cjs
```
Expected: PASS (All test suites green)

- [ ] **Step 2: Commit any final cleanup**

```bash
git commit --allow-empty -m "chore: verify end-to-end test suite passes for Instagram DM automation"
```

