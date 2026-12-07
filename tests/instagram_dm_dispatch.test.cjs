'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { TaskSequenceEngine, splitCompoundCommand } = require('../resources/app/services/task_sequence_engine.cjs');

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

test('TaskSequenceEngine: handles variant send DM formats', async () => {
  const sent = [];
  const mockDmService = {
    sendDm: async (recipient, message) => {
      sent.push({ recipient, message });
      return {
        success: true,
        recipient,
        message,
        summary: `Sent Instagram DM to ${recipient}: "${message}"`
      };
    }
  };

  const engine = new TaskSequenceEngine({ instagramDmService: mockDmService });
  const res1 = await engine.dispatchNativeStep('send ig dm to john: Meet at 5');
  assert.equal(res1.success, true);
  assert.equal(res1.action, 'send_instagram_dm');
  assert.equal(res1.recipient, 'john');
  assert.equal(res1.content, 'Meet at 5');

  const res2 = await engine.dispatchNativeStep('dm alice: ping');
  assert.equal(res2.success, true);
  assert.equal(res2.action, 'send_instagram_dm');
  assert.equal(res2.recipient, 'alice');
  assert.equal(res2.content, 'ping');
});

test('splitCompoundCommand: splits compound commands containing DM actions', () => {
  const parts = splitCompoundCommand('open brave and check instagram dms');
  assert.deepEqual(parts, ['open brave', 'check instagram dms']);

  const parts2 = splitCompoundCommand('open brave and then send instagram dm to bob: hello');
  assert.deepEqual(parts2, ['open brave', 'send instagram dm to bob: hello']);
});
