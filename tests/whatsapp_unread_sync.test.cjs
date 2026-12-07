const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { WhatsAppService } = require('../resources/app/services/whatsapp_service.cjs');

describe('WhatsApp Unread Message Sync & Read-State Management', () => {
  const tmpMessagesPath = path.join(__dirname, 'tmp_whatsapp_messages.json');

  test('markChatAsRead marks all messages in a specific chat as read', () => {
    const service = new WhatsAppService({ messagesPath: tmpMessagesPath });
    service.recentMessages = [
      { id: '1', remoteJid: '12345@s.whatsapp.net', text: 'Hello', isUnread: true, timestamp: 1000 },
      { id: '2', remoteJid: '12345@s.whatsapp.net', text: 'Are you free?', isUnread: true, timestamp: 2000 },
      { id: '3', remoteJid: '99999@s.whatsapp.net', text: 'Different chat', isUnread: true, timestamp: 3000 }
    ];

    service.markChatAsRead('12345@s.whatsapp.net');

    assert.equal(service.recentMessages[0].isUnread, false);
    assert.equal(service.recentMessages[1].isUnread, false);
    // Other chat remains untouched
    assert.equal(service.recentMessages[2].isUnread, true);
  });

  test('chats.update with unreadCount 0 marks chat messages as read', () => {
    const service = new WhatsAppService({ messagesPath: tmpMessagesPath });
    service.recentMessages = [
      { id: '1', remoteJid: '12345@s.whatsapp.net', text: 'Did you see this?', isUnread: true, timestamp: 1000 }
    ];

    service._handleChatsUpdate([
      { id: '12345@s.whatsapp.net', unreadCount: 0 }
    ]);

    assert.equal(service.recentMessages[0].isUnread, false);
  });

  test('sendMessage automatically marks prior received messages in that chat as read', async () => {
    const service = new WhatsAppService({ messagesPath: tmpMessagesPath });
    service.recentMessages = [
      { id: '1', remoteJid: '12345@s.whatsapp.net', text: 'Call me please', isUnread: true, timestamp: 1000 }
    ];
    // Mock socket
    service.connectionStatus = 'connected';
    service.sock = {
      sendMessage: async () => ({ key: { id: 'sent_1' } })
    };

    await service.sendMessage('12345', 'Sure, calling now!');
    assert.equal(service.recentMessages[0].isUnread, false);
  });

  test('getRecentMessages with unreadOnly returns only unread and marks them read when requested', async () => {
    const service = new WhatsAppService({ messagesPath: tmpMessagesPath });
    service.connectionStatus = 'connected';
    service.recentMessages = [
      { id: '1', remoteJid: '12345@s.whatsapp.net', text: 'Hey there!', isUnread: true, timestamp: 5000 },
      { id: '2', remoteJid: '67890@s.whatsapp.net', text: 'Old message', isUnread: false, timestamp: 1000 }
    ];

    // Read with markAsRead: true
    const result = await service.getRecentMessages({ unreadOnly: true, markAsRead: true });
    assert.equal(result.count, 1);
    assert.equal(result.messages[0].id, '1');
    assert.equal(service.recentMessages[0].isUnread, false);

    // Subsequent call should now find 0 unread messages!
    const result2 = await service.getRecentMessages({ unreadOnly: true });
    assert.equal(result2.count, 0);
    assert.match(result2.summary, /no (?:new|unread)/i);
  });

  // Cleanup
  test.after(() => {
    try {
      if (fs.existsSync(tmpMessagesPath)) fs.unlinkSync(tmpMessagesPath);
    } catch (_) {}
  });
});
