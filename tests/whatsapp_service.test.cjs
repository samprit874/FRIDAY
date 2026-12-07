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
  const service = new WhatsAppService({
    authDir: path.join(__dirname, 'temp_auth_test'),
    messagesPath: null
  });
  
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

test('WhatsAppService: getPairingQr returns null image path if no QR exists', () => {
  const service = new WhatsAppService({ authDir: path.join(__dirname, 'temp_auth_test') });
  const qr = service.getPairingQr();
  assert.equal(qr.hasQr, false);
  assert.equal(qr.qrImagePath, null);
});

test('WhatsAppService: getRecentMessages unreadOnly filter works', async () => {
  const service = new WhatsAppService({
    authDir: path.join(__dirname, 'temp_auth_test'),
    messagesPath: null
  });
  service.recentMessages = [
    { sender: 'Bob', text: 'Hi', isUnread: true },
    { sender: 'Alice', text: 'Hey', isUnread: false },
    { sender: 'Charlie', text: 'Yo', isUnread: true }
  ];

  const unreadOnlyRes = await service.getRecentMessages({ limit: 5, unreadOnly: true });
  assert.equal(unreadOnlyRes.count, 2);
  assert.equal(unreadOnlyRes.messages[0].sender, 'Bob');
  assert.equal(unreadOnlyRes.messages[1].sender, 'Charlie');
});

test('WhatsAppService: sendMessage handles socket exceptions gracefully', async () => {
  const mockSocket = {
    sendMessage: async () => {
      throw new Error('Network timeout');
    }
  };

  const service = new WhatsAppService({ authDir: path.join(__dirname, 'temp_auth_test') });
  service.sock = mockSocket;
  service.connectionStatus = 'connected';

  const res = await service.sendMessage('919876543210', 'Test error handling');
  assert.equal(res.success, false);
  assert.match(res.summary, /Failed to send WhatsApp message.*Network timeout/i);
});

test('WhatsAppService: disconnect clears timer and socket reference', async () => {
  let ended = false;
  const service = new WhatsAppService({ authDir: path.join(__dirname, 'temp_auth_test') });
  service.reconnectTimer = setTimeout(() => {}, 10000);
  service.sock = {
    end: () => { ended = true; }
  };
  service.connectionStatus = 'connected';

  await service.disconnect();

  assert.equal(service.connectionStatus, 'disconnected');
  assert.equal(service.sock, null);
  assert.equal(ended, true);
});

test('WhatsAppService: rich message extraction handles ephemeral, viewOnce, and captions', () => {
  const service = new WhatsAppService({ authDir: path.join(__dirname, 'temp_auth_test') });

  const ephemeralMsg = {
    ephemeralMessage: {
      message: {
        extendedTextMessage: { text: 'Secret message' }
      }
    }
  };
  assert.equal(service._extractText(ephemeralMsg), 'Secret message');

  const viewOnceMsg = {
    viewOnceMessageV2: {
      message: {
        imageMessage: { caption: 'Photo caption' }
      }
    }
  };
  assert.equal(service._extractText(viewOnceMsg), 'Photo caption');
});

test('WhatsAppService: persists messages to disk and reloads on startup', () => {
  const tempMsgPath = path.join(__dirname, 'temp_messages_test.json');
  try {
    if (fs.existsSync(tempMsgPath)) fs.unlinkSync(tempMsgPath);
  } catch {}

  const service1 = new WhatsAppService({
    authDir: path.join(__dirname, 'temp_auth_test'),
    messagesPath: tempMsgPath
  });

  service1._handleMessagesUpsert({
    messages: [{
      key: { id: 'msg_persist_1', remoteJid: '12345@s.whatsapp.net', fromMe: false },
      pushName: 'Charlie',
      message: { conversation: 'Persistent greeting' },
      messageTimestamp: 1700000000
    }]
  });

  assert.equal(fs.existsSync(tempMsgPath), true);

  const service2 = new WhatsAppService({
    authDir: path.join(__dirname, 'temp_auth_test'),
    messagesPath: tempMsgPath
  });

  assert.equal(service2.recentMessages.length, 1);
  assert.equal(service2.recentMessages[0].text, 'Persistent greeting');
  assert.equal(service2.recentMessages[0].sender, 'Charlie');

  try {
    if (fs.existsSync(tempMsgPath)) fs.unlinkSync(tempMsgPath);
  } catch {}
});

test('WhatsAppService: resolves contact names over push names and formats group senders', () => {
  const service = new WhatsAppService({
    authDir: path.join(__dirname, 'temp_auth_test'),
    messagesPath: null,
    contactsPath: null
  });

  service._handleContactsUpdate([
    { id: '915550101099@s.whatsapp.net', name: 'Alex Doe', notify: 'AD' },
    { id: '1234567890-987654@g.us', name: 'College Group' }
  ]);

  // Direct 1-on-1 message resolution
  assert.equal(service._resolveSenderName('915550101099@s.whatsapp.net', 'AD'), 'Alex Doe');

  // Group message sender label
  const groupLabel = service._formatSenderLabel('1234567890-987654@g.us', '915550101099@s.whatsapp.net', 'AD');
  assert.equal(groupLabel, 'Alex Doe (in College Group group)');
});

test('WhatsAppService: getRecentMessages prioritizes and returns all unread messages', async () => {
  const service = new WhatsAppService({
    authDir: path.join(__dirname, 'temp_auth_test'),
    messagesPath: null,
    contactsPath: null
  });

  service.recentMessages = [
    { remoteJid: '123@s.whatsapp.net', sender: 'Alice', text: 'Msg 1', isUnread: true, timestamp: 300 },
    { remoteJid: '456@s.whatsapp.net', sender: 'Bob', text: 'Msg 2', isUnread: true, timestamp: 200 },
    { remoteJid: '789@s.whatsapp.net', sender: 'Charlie', text: 'Msg 3', isUnread: true, timestamp: 100 },
    { remoteJid: '999@s.whatsapp.net', sender: 'Dave', text: 'Old Msg 4', isUnread: false, timestamp: 50 }
  ];

  const res = await service.getRecentMessages();
  assert.equal(res.success, true);
  assert.equal(res.count, 3);
  assert.equal(res.unreadCount, 3);
  assert.match(res.summary, /unread/i);
});

test('WhatsAppService: getRecentMessages formats conversation-grouped executive summary', async () => {
  const service = new WhatsAppService({
    authDir: path.join(__dirname, 'temp_auth_test'),
    messagesPath: null,
    contactsPath: null
  });

  service._handleContactsUpdate([
    { id: '11111-22222@g.us', name: 'Project Alpha' },
    { id: '33333@s.whatsapp.net', name: 'Dad' }
  ]);

  service.recentMessages = [
    { remoteJid: '11111-22222@g.us', sender: 'Rahul (in Project Alpha group)', text: 'Update ready', isUnread: true, timestamp: 300 },
    { remoteJid: '11111-22222@g.us', sender: 'BD (in Project Alpha group)', text: 'Awesome', isUnread: true, timestamp: 290 },
    { remoteJid: '33333@s.whatsapp.net', sender: 'Dad', text: 'Call me', isUnread: true, timestamp: 200 }
  ];

  const res = await service.getRecentMessages();
  assert.equal(res.success, true);
  assert.equal(res.count, 3);
  assert.equal(res.conversationsCount, 2);
  assert.match(res.summary, /2 messages from Project Alpha group/i);
  assert.match(res.summary, /1 message from Dad/i);
});

test('WhatsAppService: resolves contact alias from contacts store and refreshes messages', () => {
  const service = new WhatsAppService({
    authDir: path.join(__dirname, 'temp_auth_test'),
    messagesPath: null,
    contactsPath: null
  });

  service.contacts.set('AL', { id: 'AL', name: 'Alex' });
  assert.equal(service._resolveSenderName(null, 'AL'), 'Alex');

  service.recentMessages = [
    {
      id: 'msg_legacy_al',
      remoteJid: '5550009999-1606229305@g.us',
      pushName: 'AL',
      sender: 'AL',
      text: 'Hello',
      isUnread: true,
      timestamp: 1000
    }
  ];

  service.contacts.set('5550009999-1606229305@g.us', {
    id: '5550009999-1606229305@g.us',
    name: 'Project Alpha'
  });

  service._refreshMessageSenders();
  assert.equal(service.recentMessages[0].sender, 'Alex (in Project Alpha group)');
});

test('WhatsAppService: resolves LID participant to Contact Name via reverse mapping and contacts store', () => {
  const tempAuth = path.join(__dirname, 'temp_auth_lid_test');
  if (!fs.existsSync(tempAuth)) fs.mkdirSync(tempAuth, { recursive: true });
  fs.writeFileSync(path.join(tempAuth, 'lid-mapping-108018494615622_reverse.json'), '"915550101001"');

  const service = new WhatsAppService({
    authDir: tempAuth,
    messagesPath: null,
    contactsPath: null
  });

  service.contacts.set('915550101001@s.whatsapp.net', {
    id: '915550101001@s.whatsapp.net',
    name: 'Alex Doe'
  });

  service.contacts.set('5550009999-1606229305@g.us', {
    id: '5550009999-1606229305@g.us',
    name: 'Project Alpha'
  });

  // Direct sender resolution for LID
  const resolvedName = service._resolveSenderName('108018494615622@lid', null);
  assert.equal(resolvedName, 'Alex Doe');

  // Group formatting for LID participant
  const groupLabel = service._formatSenderLabel('5550009999-1606229305@g.us', '108018494615622@lid', null);
  assert.equal(groupLabel, 'Alex Doe (in Project Alpha group)');

  try {
    fs.rmSync(tempAuth, { recursive: true, force: true });
  } catch {}
});

test('WhatsAppService: messaging-history.set marks unread messages according to chat unreadCount', () => {
  const service = new WhatsAppService({
    authDir: path.join(__dirname, 'temp_auth_test'),
    messagesPath: null,
    contactsPath: null
  });

  service.sock = null;

  // Simulate messaging-history.set event
  const history = {
    chats: [
      { id: 'chat1@s.whatsapp.net', name: 'Friend', unreadCount: 2 },
      { id: 'group1@g.us', name: 'Work Group', unreadCount: 0 }
    ],
    messages: [
      { key: { id: 'm1', remoteJid: 'chat1@s.whatsapp.net', fromMe: false }, message: { conversation: 'Old read message' }, messageTimestamp: 100 },
      { key: { id: 'm2', remoteJid: 'chat1@s.whatsapp.net', fromMe: false }, message: { conversation: 'Unread 1' }, messageTimestamp: 200 },
      { key: { id: 'm3', remoteJid: 'chat1@s.whatsapp.net', fromMe: false }, message: { conversation: 'Unread 2' }, messageTimestamp: 300 },
      { key: { id: 'm4', remoteJid: 'group1@g.us', fromMe: false }, message: { conversation: 'Group old message' }, messageTimestamp: 150 }
    ]
  };

  service._handleMessagingHistory(history);

  const unread = service.recentMessages.filter(m => m.isUnread);
  assert.equal(unread.length, 2);
  assert.equal(unread[0].id, 'm3');
  assert.equal(unread[1].id, 'm2');

  const read = service.recentMessages.filter(m => !m.isUnread);
  assert.equal(read.length, 2);
});

test('WhatsAppService: relink resets connection status and clears auth directory', async () => {
  const tempAuth = path.join(__dirname, 'temp_auth_relink_test');
  if (!fs.existsSync(tempAuth)) fs.mkdirSync(tempAuth, { recursive: true });
  fs.writeFileSync(path.join(tempAuth, 'creds.json'), '{"test":1}');

  const service = new WhatsAppService({
    authDir: tempAuth,
    messagesPath: null,
    contactsPath: null
  });
  service.connectionStatus = 'connected';

  await service.relink();
  assert.equal(service.connectionStatus, 'pairing_required');
  assert.equal(fs.existsSync(path.join(tempAuth, 'creds.json')), false);

  await service.disconnect();

  try {
    fs.rmSync(tempAuth, { recursive: true, force: true });
  } catch {}
});

test('WhatsAppService: importGoogleContactsCsv parses contacts and normalizes phone numbers to JIDs', () => {
  const service = new WhatsAppService({
    authDir: path.join(__dirname, 'temp_auth_test'),
    messagesPath: null,
    contactsPath: null
  });

  const sampleCsv = `First Name,Middle Name,Last Name,Phonetic First Name,Phonetic Middle Name,Phonetic Last Name,Name Prefix,Name Suffix,Nickname,File As,Organization Name,Organization Title,Organization Department,Birthday,Notes,Photo,Labels,Phone 1 - Label,Phone 1 - Value,Phone 2 - Label,Phone 2 - Value
Alex,Test,User,,,,,,,,,,,,,,Imported on 02/08/22 ::: * myContacts,,5550101001,,
J.Doe.,,,,,,,,,,,,,,,,* myContacts,Mobile,55501 01002 ::: 55501 01003,,
JordanTest,,,,,,,,,,,,,,,,* myContacts,Custom,+91 55501 01004,,
TaylorTest,,,,,,,,,,,,,,,,* myContacts,Mobile,+91 55501 01005,,`;

  const result = service.importGoogleContactsCsv(sampleCsv);
  assert.equal(result.success, true);
  assert.ok(result.count >= 4);

  // Verify normalized entries in service.contacts
  assert.equal(service.contacts.get('915550101001@s.whatsapp.net')?.name, 'Alex Test User');
  assert.equal(service.contacts.get('915550101002@s.whatsapp.net')?.name, 'J.Doe.');
  assert.equal(service.contacts.get('915550101003@s.whatsapp.net')?.name, 'J.Doe.');
  assert.equal(service.contacts.get('915550101004@s.whatsapp.net')?.name, 'JordanTest');
  assert.equal(service.contacts.get('915550101005@s.whatsapp.net')?.name, 'TaylorTest');
});

test('WhatsAppService: setContactAlias renames phone number and its linked LID', () => {
  const tempAuth = path.join(__dirname, 'temp_auth_rename_test');
  if (!fs.existsSync(tempAuth)) fs.mkdirSync(tempAuth, { recursive: true });
  fs.writeFileSync(path.join(tempAuth, 'lid-mapping-915550101099.json'), '"187484113735796"');
  fs.writeFileSync(path.join(tempAuth, 'lid-mapping-187484113735796_reverse.json'), '"915550101099"');

  const service = new WhatsAppService({
    authDir: tempAuth,
    messagesPath: null,
    contactsPath: null
  });

  service.contacts.set('915550101099@s.whatsapp.net', { id: '915550101099@s.whatsapp.net', name: 'Old Name' });
  service.contacts.set('187484113735796@lid', { id: '187484113735796@lid', name: 'Old Name' });

  // Rename using 10-digit phone number
  const success = service.setContactAlias('5550101099', 'User (Me)');
  assert.equal(success, true);

  assert.equal(service.contacts.get('915550101099@s.whatsapp.net')?.name, 'User (Me)');
  assert.equal(service.contacts.get('187484113735796@lid')?.name, 'User (Me)');
  assert.equal(service._resolveSenderName('187484113735796@lid', null), 'User (Me)');
  assert.equal(service._resolveSenderName('915550101099@s.whatsapp.net', null), 'User (Me)');

  try {
    fs.rmSync(tempAuth, { recursive: true, force: true });
  } catch {}
});

