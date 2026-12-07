const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const discordBridge = require('../resources/app/services/discord_bridge.cjs');

describe('Discord Unread Filter & Self/Bot Message Exclusion', () => {
  test('isSelfOrBotMessage correctly identifies bot and self messages', () => {
    // 1. Friday bot message
    assert.equal(discordBridge.isSelfOrBotMessage({
      author: { id: '200000000000000001', username: 'Friday', bot: true }
    }), true);

    // 2. Friday bot by name
    assert.equal(discordBridge.isSelfOrBotMessage({
      author: { id: '9999999', username: 'Friday', bot: false }
    }), true);

    // 3. Webhook message
    assert.equal(discordBridge.isSelfOrBotMessage({
      webhook_id: '123456789',
      author: { id: '88888', username: 'Webhook Alert' }
    }), true);

    // 4. User's own message (configured owner ID / username)
    assert.equal(discordBridge.isSelfOrBotMessage(
      { author: { id: '100000000000000001', username: 'owner_user' } },
      { ownerId: '100000000000000001', ownerUsername: 'owner_user' }
    ), true);

    assert.equal(discordBridge.isSelfOrBotMessage(
      { author: { id: '55555', username: 'owner_user' } },
      { ownerId: '100000000000000001', ownerUsername: 'owner_user' }
    ), true);

    // 5. Another actual contact / peer message -> NOT bot or self!
    assert.equal(discordBridge.isSelfOrBotMessage(
      { author: { id: '300000000000000001', username: 'alex_friend' } },
      { ownerId: '100000000000000001', ownerUsername: 'owner_user' }
    ), false);
  });

  test('filterNewUnreadMessages returns only new messages from other users', () => {
    const prevOwner = process.env.DISCORD_OWNER_ID;
    process.env.DISCORD_OWNER_ID = '100000000000000001';
    try {
      const rawMessages = [
        { id: '1', author: { id: '100000000000000001', username: 'owner_user' }, content: 'my own msg', timestamp: '2026-11-19T03:00:00Z' },
        { id: '2', author: { id: '200000000000000001', username: 'Friday', bot: true }, content: 'bot response', timestamp: '2026-11-19T03:01:00Z' },
        { id: '3', author: { id: '300000000000000001', username: 'alex_friend' }, content: 'Hey there!', timestamp: '2026-11-19T03:02:00Z' }
      ];

      const filtered = discordBridge.filterCandidateMessages(rawMessages, { channelName: 'general' }, 0);
      assert.equal(filtered.length, 1);
      assert.equal(filtered[0].author, 'alex_friend');
      assert.equal(filtered[0].content, 'Hey there!');
    } finally {
      if (prevOwner === undefined) delete process.env.DISCORD_OWNER_ID;
      else process.env.DISCORD_OWNER_ID = prevOwner;
    }
  });

  test('getRecentMessages does not recite old messages when 0 new unread messages exist', async () => {
    const result = await discordBridge.getRecentMessages({
      mockMessages: [
        { id: '1', author: { id: '300000000000000001', username: 'alex_friend' }, content: 'Old seen message', timestamp: '2026-11-10T00:00:00Z' }
      ],
      lastReadTimestamp: new Date('2026-11-15T00:00:00Z').getTime()
    });

    assert.equal(result.unreadCount, 0);
    assert.match(result.summary, /quiet|no new unread/i);
    assert.equal(result.messages.length, 0);
  });

  test('filterReadableTextChannels excludes private channels (#private) and #all-bots', () => {
    assert.equal(typeof discordBridge.filterReadableTextChannels, 'function');
    const channels = [
      { id: '400000000000000001', name: 'private', type: 0 },
      { id: '400000000000000002', name: 'all-bots', type: 0 },
      { id: '400000000000000003', name: 'friday-chat', type: 0 },
      { id: '555', name: 'general', type: 0 },
      { id: '400000000000000004', name: 'Gaming', type: 2 }
    ];

    const readable = discordBridge.filterReadableTextChannels(channels);
    assert.deepEqual(readable.map(c => c.name), ['friday-chat', 'general']);
  });
});
