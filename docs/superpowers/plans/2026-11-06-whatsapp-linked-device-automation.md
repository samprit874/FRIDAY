# WhatsApp Linked Device Automation via Baileys Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enable FRIDAY to link as an autonomous secondary WhatsApp device using `@whiskeysockets/baileys`, providing 24/7 background capability to read recent messages and send WhatsApp messages on personal accounts without business verification.

**Architecture:** 
1. Build `WhatsAppService` in `resources/app/services/whatsapp_service.cjs` wrapping `@whiskeysockets/baileys` with `useMultiFileAuthState` in `resources/app/data/whatsapp_auth/`.
2. Implement auto-reconnection loop handling network drops and token rotations silently, with QR generation via `qrcode` for one-time pairing.
3. Integrate natural language command matching into `task_sequence_engine.cjs` for "link whatsapp", "check whatsapp messages", and "send whatsapp message to <contact>: <message>".

**Tech Stack:** Node.js (CommonJS `.cjs`), `@whiskeysockets/baileys`, `qrcode`, `pino`, `node:test`, `node:assert/strict`.

**Spec:** `docs/superpowers/specs/2026-11-06-whatsapp-linked-device-design.md`

## Global Constraints
- Target Node runtime: Node.js CommonJS (`.cjs`).
- Zero browser window dependencies; pure headless WebSocket connection.
- Persistent session storage in `resources/app/data/whatsapp_auth/` (never committed to git).
- Auto-reconnect with exponential backoff on disconnects; never require re-scanning QR unless explicitly logged out.
- Graceful degradation: If not yet paired, provide clear voice/text guidance to scan `whatsapp_qr.png`.

---

### Task 1: WhatsApp Service Daemon (`services/whatsapp_service.cjs`)

**Files:**
- Create: `resources/app/services/whatsapp_service.cjs`
- Test: `tests/whatsapp_service.test.cjs`

**Interfaces:**
- Consumes: `@whiskeysockets/baileys`, `qrcode`, `pino`, `node:fs`, `node:path`.
- Produces:
  - `WhatsAppService.init()`: Promise<void>
  - `WhatsAppService.getStatus()`: { status: 'connected' | 'pairing_required' | 'disconnected', userJid: string | null, hasQr: boolean }
  - `WhatsAppService.getPairingQr()`: { hasQr: boolean, qrImagePath: string | null }
  - `WhatsAppService.getRecentMessages({ limit, unreadOnly })`: Promise<{ success: boolean, count: number, messages: Array<{ sender: string, text: string, timestamp: number, isUnread: boolean }>, summary: string }>
  - `WhatsAppService.sendMessage(recipient, text)`: Promise<{ success: boolean, recipient: string, text: string, summary: string }>
  - `WhatsAppService.disconnect()`: Promise<void>

- [ ] **Step 1: Write the failing unit test with mock Baileys socket**

Create `tests/whatsapp_service.test.cjs`:
```javascript
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { WhatsAppService } = require('../resources/app/services/whatsapp_service.cjs');

test('WhatsAppService: getStatus returns initial disconnected or pairing state', () => {
  const service = new WhatsAppService({ authDir: path.join(__dirname, 'temp_auth_test') });
  const status = service.getStatus();
  assert.equal(typeof status.status, 'string');
  assert.equal(status.hasQr, false);
});

test('WhatsAppService: parses recipient phone numbers into standard WhatsApp JID format', () => {
  const service = new WhatsAppService({ authDir: path.join(__dirname, 'temp_auth_test') });
  assert.equal(service._formatJid('+91 98765 43210'), '919876543210@s.whatsapp.net');
  assert.equal(service._formatJid('1234567890'), '1234567890@s.whatsapp.net');
  assert.equal(service._formatJid('1234567890@s.whatsapp.net'), '1234567890@s.whatsapp.net');
  assert.equal(service._formatJid('12345-67890@g.us'), '12345-67890@g.us');
});

test('WhatsAppService: caches incoming messages from upsert events', async () => {
  const service = new WhatsAppService({ authDir: path.join(__dirname, 'temp_auth_test') });
  
  // Simulate incoming message event
  service._handleMessagesUpsert({
    messages: [
      {
        key: { remoteJid: '919876543210@s.whatsapp.net', fromMe: false },
        pushName: 'Alex',
        message: { conversation: 'Hey Friday, are you online?' },
        messageTimestamp: Math.floor(Date.now() / 1000)
      }
    ]
  });

  const res = await service.getRecentMessages({ limit: 5 });
  assert.equal(res.success, true);
  assert.equal(res.count, 1);
  assert.equal(res.messages[0].sender, 'Alex');
  assert.equal(res.messages[0].text, 'Hey Friday, are you online?');
  assert.match(res.summary, /Alex.*Hey Friday/i);
});

test('WhatsAppService: sendMessage sends via active socket', async () => {
  let sentData = null;
  const mockSocket = {
    sendMessage: async (jid, content) => {
      sentData = { jid, content };
      return { key: { id: 'msg_123' } };
    }
  };

  const service = new WhatsAppService({ authDir: path.join(__dirname, 'temp_auth_test') });
  service.sock = mockSocket;
  service.connectionStatus = 'connected';

  const res = await service.sendMessage('919876543210', 'Test message from FRIDAY');
  assert.equal(res.success, true);
  assert.equal(sentData.jid, '919876543210@s.whatsapp.net');
  assert.equal(sentData.content.text, 'Test message from FRIDAY');
});

test('WhatsAppService: handles disconnected state gracefully when sending', async () => {
  const service = new WhatsAppService({ authDir: path.join(__dirname, 'temp_auth_test') });
  service.connectionStatus = 'disconnected';

  const res = await service.sendMessage('919876543210', 'Hello');
  assert.equal(res.success, false);
  assert.match(res.summary, /not connected|link whatsapp/i);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/whatsapp_service.test.cjs`
Expected: FAIL with "Cannot find module '../resources/app/services/whatsapp_service.cjs'"

- [ ] **Step 3: Implement WhatsAppService**

Create `resources/app/services/whatsapp_service.cjs`:
```javascript
'use strict';

const path = require('node:path');
const fs = require('node:fs');
const qrcode = require('qrcode');
const pino = require('pino');

let baileys = null;
try {
  baileys = require('@whiskeysockets/baileys');
} catch (e) {
  // Graceful fallback if module not compiled
}

const defaultAuthDir = path.resolve(__dirname, '..', 'data', 'whatsapp_auth');

class WhatsAppService {
  constructor(options = {}) {
    this.authDir = options.authDir || defaultAuthDir;
    this.qrPath = options.qrPath || path.resolve(__dirname, '..', 'data', 'whatsapp_qr.png');
    this.connectionStatus = 'disconnected';
    this.sock = null;
    this.userJid = null;
    this.latestQr = null;
    this.recentMessages = [];
    this.maxRecent = 50;
    this.reconnectTimer = null;
    this.reconnectAttempts = 0;
    this.logger = pino({ level: 'silent' });
  }

  _formatJid(recipient) {
    if (!recipient || typeof recipient !== 'string') return '';
    const clean = recipient.trim();
    if (clean.endsWith('@s.whatsapp.net') || clean.endsWith('@g.us')) {
      return clean;
    }
    const digitsOnly = clean.replace(/\D/g, '');
    if (digitsOnly.length > 0) {
      return `${digitsOnly}@s.whatsapp.net`;
    }
    return clean;
  }

  getStatus() {
    return {
      status: this.connectionStatus,
      userJid: this.userJid,
      hasQr: !!this.latestQr
    };
  }

  getPairingQr() {
    return {
      hasQr: !!this.latestQr,
      qrImagePath: this.latestQr && fs.existsSync(this.qrPath) ? this.qrPath : null
    };
  }

  _handleMessagesUpsert(upsert) {
    if (!upsert || !Array.isArray(upsert.messages)) return;
    for (const msg of upsert.messages) {
      if (!msg.message) continue;
      const text = msg.message.conversation ||
                   msg.message.extendedTextMessage?.text ||
                   msg.message.imageMessage?.caption ||
                   '';
      if (!text) continue;

      const remoteJid = msg.key?.remoteJid || 'unknown';
      const sender = msg.pushName || remoteJid.split('@')[0];
      const timestamp = msg.messageTimestamp ? Number(msg.messageTimestamp) * 1000 : Date.now();
      const fromMe = !!msg.key?.fromMe;

      const entry = {
        id: msg.key?.id,
        remoteJid,
        sender,
        text,
        timestamp,
        fromMe,
        isUnread: !fromMe
      };

      this.recentMessages.unshift(entry);
      if (this.recentMessages.length > this.maxRecent) {
        this.recentMessages.pop();
      }
    }
  }

  async init() {
    if (!baileys) {
      this.connectionStatus = 'unavailable';
      return;
    }

    if (!fs.existsSync(this.authDir)) {
      fs.mkdirSync(this.authDir, { recursive: true });
    }

    const { state, saveCreds } = await baileys.useMultiFileAuthState(this.authDir);

    const sock = baileys.makeWASocket({
      auth: state,
      printQRInTerminal: false,
      logger: this.logger
    });

    this.sock = sock;

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        this.latestQr = qr;
        this.connectionStatus = 'pairing_required';
        try {
          await qrcode.toFile(this.qrPath, qr, { width: 320 });
        } catch (e) {}
      }

      if (connection === 'open') {
        this.connectionStatus = 'connected';
        this.latestQr = null;
        this.reconnectAttempts = 0;
        this.userJid = sock.user?.id || null;
        if (fs.existsSync(this.qrPath)) {
          try { fs.unlinkSync(this.qrPath); } catch {}
        }
      }

      if (connection === 'close') {
        this.connectionStatus = 'disconnected';
        const DisconnectReason = baileys.DisconnectReason || {};
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const shouldReconnect = statusCode !== DisconnectReason.loggedOut;

        if (statusCode === DisconnectReason.loggedOut) {
          this.connectionStatus = 'logged_out';
          try {
            fs.rmSync(this.authDir, { recursive: true, force: true });
          } catch {}
        } else if (shouldReconnect) {
          const delay = Math.min(3000 * Math.pow(1.5, this.reconnectAttempts), 30000);
          this.reconnectAttempts++;
          clearTimeout(this.reconnectTimer);
          this.reconnectTimer = setTimeout(() => {
            this.init().catch(() => {});
          }, delay);
        }
      }
    });

    sock.ev.on('messages.upsert', (upsert) => {
      this._handleMessagesUpsert(upsert);
    });
  }

  async getRecentMessages(options = {}) {
    const limit = options.limit || 5;
    const unreadOnly = !!options.unreadOnly;

    let filtered = this.recentMessages;
    if (unreadOnly) {
      filtered = filtered.filter(m => m.isUnread);
    }

    const sliced = filtered.slice(0, limit);

    if (sliced.length === 0) {
      if (this.connectionStatus !== 'connected') {
        return {
          success: false,
          count: 0,
          messages: [],
          summary: `WhatsApp is currently ${this.connectionStatus}. Say "link whatsapp" to connect.`
        };
      }
      return {
        success: true,
        count: 0,
        messages: [],
        summary: 'No recent WhatsApp messages found.'
      };
    }

    const summaryItems = sliced.map(m => `${m.isUnread ? '🔔 ' : ''}${m.sender}: "${m.text}"`);
    return {
      success: true,
      count: sliced.length,
      messages: sliced,
      summary: `Found ${sliced.length} recent WhatsApp message(s):\\n` + summaryItems.join('\\n')
    };
  }

  async sendMessage(recipient, text) {
    if (this.connectionStatus !== 'connected' || !this.sock) {
      return {
        success: false,
        recipient,
        text,
        summary: `WhatsApp is not connected (${this.connectionStatus}). Say "link whatsapp" to connect.`
      };
    }

    const targetJid = this._formatJid(recipient);
    if (!targetJid) {
      return {
        success: false,
        recipient,
        text,
        summary: `Invalid WhatsApp recipient: "${recipient}". Provide a valid phone number or contact.`
      };
    }

    try {
      await this.sock.sendMessage(targetJid, { text });
      return {
        success: true,
        recipient: targetJid,
        text,
        summary: `Sent WhatsApp message to ${recipient}: "${text}"`
      };
    } catch (e) {
      return {
        success: false,
        recipient: targetJid,
        text,
        summary: `Failed to send WhatsApp message to ${recipient}: ${e.message}`
      };
    }
  }

  async disconnect() {
    clearTimeout(this.reconnectTimer);
    if (this.sock) {
      try {
        this.sock.end();
      } catch {}
      this.sock = null;
    }
    this.connectionStatus = 'disconnected';
  }
}

const defaultWhatsAppService = new WhatsAppService();

module.exports = {
  WhatsAppService,
  defaultWhatsAppService
};
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/whatsapp_service.test.cjs`
Expected: PASS (all tests green)

- [ ] **Step 5: Commit**

```bash
git add resources/app/services/whatsapp_service.cjs tests/whatsapp_service.test.cjs
git commit -m "feat: add WhatsAppService daemon using Baileys with auto-reconnection"
```

---

### Task 2: TaskSequenceEngine Natural Language Dispatch & Integration

**Files:**
- Modify: `resources/app/services/task_sequence_engine.cjs`
- Test: `tests/whatsapp_dispatch.test.cjs`

**Interfaces:**
- Consumes: `defaultWhatsAppService` from `resources/app/services/whatsapp_service.cjs`.
- Produces: Conversational action handling in `dispatchNativeStep`:
  - `action: 'link_whatsapp'`
  - `action: 'check_whatsapp_messages'`
  - `action: 'send_whatsapp_message'`

- [ ] **Step 1: Write the failing test for WhatsApp dispatch**

Create `tests/whatsapp_dispatch.test.cjs`:
```javascript
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { TaskSequenceEngine } = require('../resources/app/services/task_sequence_engine.cjs');

test('TaskSequenceEngine: dispatches check whatsapp messages command', async () => {
  const mockWhatsAppService = {
    getRecentMessages: async () => ({
      success: true,
      count: 1,
      messages: [{ sender: 'Alex', text: 'Hey there!' }],
      summary: 'Found 1 recent WhatsApp message from Alex: "Hey there!"'
    })
  };

  const engine = new TaskSequenceEngine({ whatsappService: mockWhatsAppService });
  const queries = [
    'check whatsapp messages',
    'read whatsapp messages',
    'check my whatsapp dms',
    'view whatsapp chats',
    'check whatsapp'
  ];

  for (const q of queries) {
    const res = await engine.dispatchNativeStep(q);
    assert.equal(res.success, true);
    assert.equal(res.action, 'check_whatsapp_messages');
    assert.match(res.message, /Alex.*Hey there/i);
  }
});

test('TaskSequenceEngine: dispatches send whatsapp message command', async () => {
  let sent = null;
  const mockWhatsAppService = {
    sendMessage: async (recipient, text) => {
      sent = { recipient, text };
      return {
        success: true,
        recipient,
        text,
        summary: `Sent WhatsApp message to ${recipient}: "${text}"`
      };
    }
  };

  const engine = new TaskSequenceEngine({ whatsappService: mockWhatsAppService });
  const res = await engine.dispatchNativeStep('send whatsapp message to 9876543210: Hello from Friday');
  assert.equal(res.success, true);
  assert.equal(res.action, 'send_whatsapp_message');
  assert.equal(sent.recipient, '9876543210');
  assert.equal(sent.text, 'Hello from Friday');
});

test('TaskSequenceEngine: dispatches link whatsapp command', async () => {
  const mockWhatsAppService = {
    getStatus: () => ({ status: 'pairing_required', hasQr: true }),
    getPairingQr: () => ({ hasQr: true, qrImagePath: 'd:/path/whatsapp_qr.png' }),
    init: async () => {}
  };

  const engine = new TaskSequenceEngine({ whatsappService: mockWhatsAppService });
  const res = await engine.dispatchNativeStep('link whatsapp');
  assert.equal(res.success, true);
  assert.equal(res.action, 'link_whatsapp');
  assert.match(res.message, /QR/i);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/whatsapp_dispatch.test.cjs`
Expected: FAIL (unrecognized action/command)

- [ ] **Step 3: Implement WhatsApp dispatch in task_sequence_engine.cjs**

In `resources/app/services/task_sequence_engine.cjs`:
Import `defaultWhatsAppService`:
```javascript
let whatsappService = null;
try {
  whatsappService = require('./whatsapp_service.cjs').defaultWhatsAppService;
} catch (e) {}
```
In `dispatchNativeStep(step)`:
```javascript
// Link WhatsApp
if (/^(?:link|pair|connect)\s+whatsapp$|^(?:show\s+)?whatsapp\s+qr(?:code)?$/i.test(step)) {
  const service = this.options?.whatsappService || whatsappService;
  if (service) {
    const status = service.getStatus();
    if (status.status === 'connected') {
      return { success: true, action: 'link_whatsapp', message: 'WhatsApp is already linked and connected.' };
    }
    const qrInfo = service.getPairingQr();
    return {
      success: true,
      action: 'link_whatsapp',
      message: 'WhatsApp pairing code generated. Scan the QR code displayed in your terminal or at resources/app/data/whatsapp_qr.png using Linked Devices on your phone.',
      qrImagePath: qrInfo.qrImagePath
    };
  }
}

// Check WhatsApp Messages
if (/^(?:check|read|get|view)\s+(?:my\s+)?whatsapp(?:\s+(?:messages?|dms?|chats?))?$/i.test(step)) {
  const service = this.options?.whatsappService || whatsappService;
  if (service) {
    const result = await service.getRecentMessages();
    return {
      success: result.success,
      action: 'check_whatsapp_messages',
      message: result.summary,
      data: result.messages
    };
  }
}

// Send WhatsApp Message
const sendWaMatch = step.match(/^(?:send\s+)?whatsapp\s+(?:message|dm)\s+(?:to\s+)?([^\s:]+)\s*[:\s]\s*(.+)$/i);
if (sendWaMatch) {
  const recipient = sendWaMatch[1].trim();
  const messageText = sendWaMatch[2].trim();
  const service = this.options?.whatsappService || whatsappService;
  if (service) {
    const result = await service.sendMessage(recipient, messageText);
    return {
      success: result.success,
      action: 'send_whatsapp_message',
      message: result.summary,
      recipient,
      content: messageText
    };
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/whatsapp_dispatch.test.cjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add resources/app/services/task_sequence_engine.cjs tests/whatsapp_dispatch.test.cjs
git commit -m "feat: dispatch link, check, and send WhatsApp commands in TaskSequenceEngine"
```

---

### Task 3: Full Suite Regression & Verification

**Files:**
- Test: `tests/whatsapp_service.test.cjs`
- Test: `tests/whatsapp_dispatch.test.cjs`
- Test: `tests/instagram_dm_service.test.cjs`
- Test: `tests/instagram_dm_dispatch.test.cjs`
- Test: `tests/instagram_launch.test.cjs`
- Test: `tests/task_sequence_engine.test.cjs`
- Test: `tests/compound_commands.test.cjs`

- [ ] **Step 1: Run all WhatsApp, Instagram, and TaskSequence test suites**

Run:
```bash
node --test tests/whatsapp_service.test.cjs tests/whatsapp_dispatch.test.cjs tests/instagram_dm_service.test.cjs tests/instagram_dm_dispatch.test.cjs tests/instagram_launch.test.cjs tests/task_sequence_engine.test.cjs tests/compound_commands.test.cjs
```
Expected: PASS (All test suites green)

- [ ] **Step 2: Commit final verification**

```bash
git commit --allow-empty -m "chore: verify end-to-end test suite passes for WhatsApp and Instagram automation"
```

