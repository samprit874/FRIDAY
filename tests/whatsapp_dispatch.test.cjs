'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { TaskSequenceEngine, splitCompoundCommand } = require('../resources/app/services/task_sequence_engine.cjs');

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

test('TaskSequenceEngine: handles variant send WhatsApp message formats', async () => {
  const sent = [];
  const mockWhatsAppService = {
    sendMessage: async (recipient, text) => {
      sent.push({ recipient, text });
      return {
        success: true,
        recipient,
        text,
        summary: `Sent WhatsApp message to ${recipient}: "${text}"`
      };
    }
  };

  const engine = new TaskSequenceEngine({ whatsappService: mockWhatsAppService });
  const res1 = await engine.dispatchNativeStep('whatsapp message to 12345: Howdy');
  assert.equal(res1.success, true);
  assert.equal(res1.action, 'send_whatsapp_message');
  assert.equal(res1.recipient, '12345');
  assert.equal(res1.content, 'Howdy');

  const res2 = await engine.dispatchNativeStep('whatsapp dm 98765: test ping');
  assert.equal(res2.success, true);
  assert.equal(res2.action, 'send_whatsapp_message');
  assert.equal(res2.recipient, '98765');
  assert.equal(res2.content, 'test ping');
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
  assert.equal(res.qrImagePath, 'd:/path/whatsapp_qr.png');
});

test('TaskSequenceEngine: link whatsapp handles already connected status', async () => {
  const mockWhatsAppService = {
    getStatus: () => ({ status: 'connected', hasQr: false }),
    getPairingQr: () => ({ hasQr: false }),
    init: async () => {}
  };

  const engine = new TaskSequenceEngine({ whatsappService: mockWhatsAppService });
  const res = await engine.dispatchNativeStep('connect whatsapp');
  assert.equal(res.success, true);
  assert.equal(res.action, 'link_whatsapp');
  assert.match(res.message, /already linked/i);
});

test('TaskSequenceEngine: dispatches relink whatsapp command', async () => {
  let relinkCalled = false;
  const mockWhatsAppService = {
    getStatus: () => ({ status: 'pairing_required', hasQr: true }),
    getPairingQr: () => ({ hasQr: true, qrImagePath: 'd:/path/whatsapp_qr.png' }),
    relink: async () => { relinkCalled = true; return { hasQr: true, qrImagePath: 'd:/path/whatsapp_qr.png' }; }
  };

  const engine = new TaskSequenceEngine({ whatsappService: mockWhatsAppService });
  const res = await engine.dispatchNativeStep('relink whatsapp');
  assert.equal(res.success, true);
  assert.equal(res.action, 'link_whatsapp');
  assert.equal(relinkCalled, true);
  assert.match(res.message, /regenerated|opened/i);
});

test('TaskSequenceEngine: handles unavailable whatsapp service', async () => {
  const engine = new TaskSequenceEngine({ whatsappService: null });
  const res1 = await engine.dispatchNativeStep('link whatsapp');
  assert.equal(res1.success, false);
  assert.equal(res1.action, 'link_whatsapp');
  assert.match(res1.message, /unavailable/i);

  const res2 = await engine.dispatchNativeStep('check whatsapp messages');
  assert.equal(res2.success, false);
  assert.equal(res2.action, 'check_whatsapp_messages');
  assert.match(res2.message, /unavailable/i);

  const res3 = await engine.dispatchNativeStep('send whatsapp message to 123: hello');
  assert.equal(res3.success, false);
  assert.equal(res3.action, 'send_whatsapp_message');
  assert.match(res3.message, /unavailable/i);
});

test('splitCompoundCommand: splits compound commands containing WhatsApp actions', () => {
  const parts = splitCompoundCommand('open chrome and check whatsapp messages');
  assert.deepEqual(parts, ['open chrome', 'check whatsapp messages']);

  const parts2 = splitCompoundCommand('link whatsapp and then send whatsapp message to 12345: hi');
  assert.deepEqual(parts2, ['link whatsapp', 'send whatsapp message to 12345: hi']);
});
