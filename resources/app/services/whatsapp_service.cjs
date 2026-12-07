'use strict';

const path = require('node:path');
const fs = require('node:fs');

// Ensure root node_modules is accessible when running under Electron / FRIDAY.exe
const rootNodeModules = path.resolve(__dirname, '..', '..', '..', 'node_modules');
if (fs.existsSync(rootNodeModules) && !module.paths.includes(rootNodeModules)) {
  module.paths.push(rootNodeModules);
}

let qrcode = null;
try {
  qrcode = require('qrcode');
} catch (e) {
  try {
    qrcode = require(path.join(rootNodeModules, 'qrcode'));
  } catch (_) {}
}

let pino = null;
try {
  pino = require('pino');
} catch (e) {
  try {
    pino = require(path.join(rootNodeModules, 'pino'));
  } catch (_) {
    pino = () => ({ level: 'silent', child: () => ({ info: () => {}, error: () => {}, warn: () => {}, debug: () => {} }), info: () => {}, error: () => {}, warn: () => {}, debug: () => {} });
  }
}

let baileys = null;
try {
  baileys = require('@whiskeysockets/baileys');
} catch (e) {
  try {
    baileys = require(path.join(rootNodeModules, '@whiskeysockets', 'baileys'));
  } catch (_) {}
}

const defaultAuthDir = path.resolve(__dirname, '..', 'data', 'whatsapp_auth');

class WhatsAppService {
  constructor(options = {}) {
    this.authDir = options.authDir || defaultAuthDir;
    this.qrPath = options.qrPath || path.resolve(__dirname, '..', 'data', 'whatsapp_qr.png');
    this.messagesPath = options.messagesPath !== undefined
      ? options.messagesPath
      : (options.authDir && options.authDir !== defaultAuthDir
          ? path.join(options.authDir, 'whatsapp_messages.json')
          : path.resolve(__dirname, '..', 'data', 'whatsapp_messages.json'));
    this.contactsPath = options.contactsPath !== undefined
      ? options.contactsPath
      : (options.authDir && options.authDir !== defaultAuthDir
          ? path.join(options.authDir, 'whatsapp_contacts.json')
          : path.resolve(__dirname, '..', 'data', 'whatsapp_contacts.json'));
    this.connectionStatus = 'disconnected';
    this.sock = null;
    this.userJid = null;
    this.latestQr = null;
    this.maxRecent = 100;
    this.lidMap = new Map();
    this.contacts = this._loadPersistedContacts();
    this.recentMessages = this._loadPersistedMessages();
    this.reconnectTimer = null;
    this.reconnectAttempts = 0;
    this.isExplicitDisconnect = false;
    this.logger = pino({ level: 'silent' });
  }

  _loadPersistedContacts() {
    const map = new Map();
    if (!this.contactsPath) return map;
    try {
      if (fs.existsSync(this.contactsPath)) {
        const raw = fs.readFileSync(this.contactsPath, 'utf8');
        const parsed = JSON.parse(raw);
        if (typeof parsed === 'object' && parsed !== null) {
          for (const [k, v] of Object.entries(parsed)) {
            map.set(k, v);
          }
        }
      }
    } catch (_) {}
    return map;
  }

  _persistContacts() {
    if (!this.contactsPath) return;
    try {
      const dir = path.dirname(this.contactsPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const obj = {};
      for (const [k, v] of this.contacts.entries()) {
        obj[k] = v;
      }
      fs.writeFileSync(this.contactsPath, JSON.stringify(obj, null, 2), 'utf8');
    } catch (_) {}
  }

  _handleContactsUpdate(contacts) {
    if (!contacts) return;
    const list = Array.isArray(contacts) ? contacts : [contacts];
    let modified = false;
    for (const c of list) {
      if (!c || !c.id) continue;
      const jid = c.id.includes('@') ? c.id : `${c.id}@s.whatsapp.net`;
      const existing = this.contacts.get(jid) || {};
      const updated = {
        id: jid,
        name: c.name || existing.name || null,
        notify: c.notify || existing.notify || null,
        verifiedName: c.verifiedName || existing.verifiedName || null
      };
      this.contacts.set(jid, updated);
      modified = true;
    }
    if (modified) {
      this._persistContacts();
      this._refreshMessageSenders();
    }
  }

  _resolveLidToPn(lidJid) {
    if (!lidJid || typeof lidJid !== 'string') return null;
    const clean = lidJid.trim();
    const lid = clean.replace('@lid', '').split(':')[0];
    if (this.lidMap.has(lid)) {
      return this.lidMap.get(lid);
    }

    if (this.authDir && fs.existsSync(this.authDir)) {
      const reverseFile = path.join(this.authDir, `lid-mapping-${lid}_reverse.json`);
      if (fs.existsSync(reverseFile)) {
        try {
          const raw = fs.readFileSync(reverseFile, 'utf8');
          const pn = JSON.parse(raw);
          if (pn && typeof pn === 'string') {
            const pnJid = pn.includes('@') ? pn : `${pn}@s.whatsapp.net`;
            this.lidMap.set(lid, pnJid);
            return pnJid;
          }
        } catch (_) {}
      }
    }
    return null;
  }

  _resolveSenderName(remoteJid, pushName) {
    if (!remoteJid && !pushName) return 'Unknown';

    let targetJid = remoteJid;
    if (targetJid && (targetJid.endsWith('@lid') || !targetJid.includes('@'))) {
      const pnJid = this._resolveLidToPn(targetJid);
      if (pnJid) targetJid = pnJid;
    }

    const contact = (targetJid ? this.contacts.get(targetJid) : null) ||
                    (remoteJid ? this.contacts.get(remoteJid) : null);
    if (contact) {
      if (contact.name && contact.name.trim().length > 0) return contact.name.trim();
      if (contact.verifiedName && contact.verifiedName.trim().length > 0) return contact.verifiedName.trim();
    }
    if (pushName) {
      const pClean = pushName.trim();
      if (this.contacts.has(pClean)) {
        const alias = this.contacts.get(pClean);
        if (alias && alias.name) return alias.name.trim();
      }
    }
    if (pushName && pushName.trim().length > 0 && pushName.trim().length > 2) return pushName.trim();
    if (contact?.notify && contact.notify.trim().length > 0) return contact.notify.trim();
    if (pushName && pushName.trim().length > 0) return pushName.trim();
    const num = targetJid ? targetJid.split('@')[0] : (remoteJid ? remoteJid.split('@')[0] : '');
    return num || 'Unknown';
  }

  async _getGroupName(groupJid) {
    if (!groupJid || !groupJid.endsWith('@g.us')) return null;
    const cached = this.contacts.get(groupJid);
    if (cached && cached.name) return cached.name;
    if (this.sock && typeof this.sock.groupMetadata === 'function') {
      try {
        const metadata = await this.sock.groupMetadata(groupJid);
        if (metadata && metadata.subject) {
          this.contacts.set(groupJid, { id: groupJid, name: metadata.subject });
          this._persistContacts();
          return metadata.subject;
        }
      } catch (_) {}
    }
    return null;
  }

  _formatSenderLabel(remoteJid, participantJid, pushName) {
    const isGroup = remoteJid && remoteJid.endsWith('@g.us');
    const personJid = participantJid || (!isGroup ? remoteJid : null);
    const personName = this._resolveSenderName(personJid, pushName);
    if (!isGroup) return personName;

    const groupContact = this.contacts.get(remoteJid);
    const groupName = groupContact?.name || null;
    if (groupName) {
      return `${personName} (in ${groupName} group)`;
    }
    this._getGroupName(remoteJid).then((name) => {
      if (name) this._refreshMessageSenders();
    }).catch(() => {});

    return `${personName} (in Group)`;
  }

  _refreshMessageSenders() {
    let changed = false;
    for (const msg of this.recentMessages) {
      const resolved = this._formatSenderLabel(msg.remoteJid, msg.participantJid, msg.pushName);
      if (resolved && resolved !== msg.sender) {
        msg.sender = resolved;
        changed = true;
      }
    }
    if (changed) {
      this._persistMessages();
    }
  }

  setContactAlias(phoneOrJid, name) {
    if (!phoneOrJid || !name) return false;
    const trimmedName = name.trim();
    const jid = this._formatJid(phoneOrJid);

    const existing = this.contacts.get(jid) || { id: jid };
    existing.name = trimmedName;
    this.contacts.set(jid, existing);

    const rawDigits = phoneOrJid.replace(/\D/g, '');
    if (rawDigits.length > 0) {
      this.contacts.set(rawDigits, { id: rawDigits, name: trimmedName });
      if (rawDigits.length === 10) {
        this.contacts.set(`91${rawDigits}`, { id: `91${rawDigits}`, name: trimmedName });
        this.contacts.set(`91${rawDigits}@s.whatsapp.net`, { id: `91${rawDigits}@s.whatsapp.net`, name: trimmedName });
      }
    }

    const pnToCheck = rawDigits.length === 10 ? `91${rawDigits}` : (rawDigits.length === 12 ? rawDigits : null);
    if (pnToCheck && this.authDir && fs.existsSync(this.authDir)) {
      const directFile = path.join(this.authDir, `lid-mapping-${pnToCheck}.json`);
      if (fs.existsSync(directFile)) {
        try {
          const rawLid = JSON.parse(fs.readFileSync(directFile, 'utf8'));
          if (rawLid && typeof rawLid === 'string') {
            const lidJid = `${rawLid}@lid`;
            this.contacts.set(lidJid, { id: lidJid, name: trimmedName });
            this.lidMap.set(rawLid, jid);
          }
        } catch (_) {}
      }
    }

    if (jid.endsWith('@lid')) {
      const pnJid = this._resolveLidToPn(jid);
      if (pnJid) {
        const pnContact = this.contacts.get(pnJid) || { id: pnJid };
        pnContact.name = trimmedName;
        this.contacts.set(pnJid, pnContact);
      }
    }

    this._persistContacts();
    this._refreshMessageSenders();
    return true;
  }

  importGoogleContactsCsv(csvInput) {
    if (!csvInput) return { success: false, count: 0, message: 'No CSV input provided' };
    let content = csvInput;
    if (typeof csvInput === 'string' && fs.existsSync(csvInput)) {
      try {
        content = fs.readFileSync(csvInput, 'utf8');
      } catch (err) {
        return { success: false, count: 0, message: `Failed to read file: ${err.message}` };
      }
    }

    if (typeof content !== 'string') {
      return { success: false, count: 0, message: 'Invalid CSV content' };
    }

    const lines = content.split(/\r?\n/).filter(line => line.trim().length > 0);
    if (lines.length <= 1) return { success: false, count: 0, message: 'Empty or header-only CSV' };

    const parseCsvLine = (text) => {
      const row = [];
      let current = '';
      let insideQuotes = false;
      for (let i = 0; i < text.length; i++) {
        const char = text[i];
        if (char === '"') {
          if (insideQuotes && text[i + 1] === '"') {
            current += '"';
            i++;
          } else {
            insideQuotes = !insideQuotes;
          }
        } else if (char === ',' && !insideQuotes) {
          row.push(current.trim());
          current = '';
        } else {
          current += char;
        }
      }
      row.push(current.trim());
      return row;
    };

    const header = parseCsvLine(lines[0]);
    const getIndex = (name) => header.findIndex(h => h.trim().toLowerCase() === name.trim().toLowerCase());

    const idxFirst = getIndex('First Name');
    const idxMiddle = getIndex('Middle Name');
    const idxLast = getIndex('Last Name');
    const idxNick = getIndex('Nickname');
    const idxFileAs = getIndex('File As');
    const idxOrg = getIndex('Organization Name');
    const idxPhone1 = getIndex('Phone 1 - Value');
    const idxPhone2 = getIndex('Phone 2 - Value');

    let importedCount = 0;

    for (let i = 1; i < lines.length; i++) {
      const row = parseCsvLine(lines[i]);
      if (row.length === 0) continue;

      const firstName = idxFirst !== -1 ? (row[idxFirst] || '') : '';
      const middleName = idxMiddle !== -1 ? (row[idxMiddle] || '') : '';
      const lastName = idxLast !== -1 ? (row[idxLast] || '') : '';
      const nickName = idxNick !== -1 ? (row[idxNick] || '') : '';
      const fileAs = idxFileAs !== -1 ? (row[idxFileAs] || '') : '';
      const orgName = idxOrg !== -1 ? (row[idxOrg] || '') : '';

      const nameParts = [firstName, middleName, lastName].filter(p => p && p.trim().length > 0);
      let displayName = nameParts.join(' ').trim();
      if (!displayName || displayName.length === 0) displayName = nickName || fileAs || orgName || '';
      displayName = displayName.trim();

      const phoneFields = [];
      if (idxPhone1 !== -1 && row[idxPhone1]) phoneFields.push(row[idxPhone1]);
      if (idxPhone2 !== -1 && row[idxPhone2]) phoneFields.push(row[idxPhone2]);

      const phoneNumbers = [];
      for (const field of phoneFields) {
        const sub = field.split(':::');
        for (const s of sub) {
          const digits = s.replace(/\D/g, '');
          if (digits.length >= 7) {
            let normalized = digits;
            if (digits.length === 10) {
              normalized = `91${digits}`;
            } else if (digits.length === 11 && digits.startsWith('0')) {
              normalized = `91${digits.slice(1)}`;
            } else if (digits.length === 12 && digits.startsWith('91')) {
              normalized = digits;
            }
            phoneNumbers.push(normalized);
          }
        }
      }

      if (phoneNumbers.length === 0) continue;

      if (!displayName || /^\+?\d+$/.test(displayName.replace(/\s+/g, ''))) {
        displayName = fileAs || nickName || orgName || '';
      }
      if (!displayName) continue;

      for (const pn of phoneNumbers) {
        const jid = `${pn}@s.whatsapp.net`;
        const existing = this.contacts.get(jid) || { id: jid };
        existing.name = displayName;
        this.contacts.set(jid, existing);

        if (this.authDir && fs.existsSync(this.authDir)) {
          const directFile = path.join(this.authDir, `lid-mapping-${pn}.json`);
          if (fs.existsSync(directFile)) {
            try {
              const rawLid = JSON.parse(fs.readFileSync(directFile, 'utf8'));
              if (rawLid && typeof rawLid === 'string') {
                const lidJid = `${rawLid}@lid`;
                this.contacts.set(lidJid, { id: lidJid, name: displayName });
                this.lidMap.set(rawLid, jid);
              }
            } catch (_) {}
          }
        }

        importedCount++;
      }
    }

    if (importedCount > 0) {
      this._persistContacts();
      this._refreshMessageSenders();
    }

    return {
      success: true,
      count: importedCount,
      uniqueContacts: this.contacts.size
    };
  }

  _loadPersistedMessages() {
    if (!this.messagesPath) return [];
    try {
      if (fs.existsSync(this.messagesPath)) {
        const raw = fs.readFileSync(this.messagesPath, 'utf8');
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.slice(0, this.maxRecent);
      }
    } catch (_) {}
    return [];
  }

  markChatAsRead(chatJid) {
    if (!chatJid) return 0;
    const formatted = this._formatJid(chatJid);
    let changed = 0;
    for (const msg of this.recentMessages) {
      if (msg.remoteJid === formatted || msg.remoteJid === chatJid) {
        if (msg.isUnread) {
          msg.isUnread = false;
          changed++;
        }
      }
    }
    if (changed > 0) {
      this._persistMessages();
    }
    return changed;
  }

  markAllAsRead() {
    let changed = 0;
    for (const msg of this.recentMessages) {
      if (msg.isUnread) {
        msg.isUnread = false;
        changed++;
      }
    }
    if (changed > 0) {
      this._persistMessages();
    }
    return changed;
  }

  _handleChatsUpdate(chats) {
    if (!Array.isArray(chats)) return;
    for (const chat of chats) {
      if (!chat) continue;
      if (chat.name) {
        this._handleContactsUpdate([{ id: chat.id, name: chat.name }]);
      }
      if (chat.id && (chat.unreadCount === 0 || chat.unreadCount === false)) {
        this.markChatAsRead(chat.id);
      }
    }
  }

  _persistMessages() {
    if (!this.messagesPath) return;
    try {
      const dir = path.dirname(this.messagesPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(this.messagesPath, JSON.stringify(this.recentMessages.slice(0, this.maxRecent), null, 2), 'utf8');
    } catch (_) {}
  }

  _extractText(message) {
    if (!message) return '';
    if (message.ephemeralMessage?.message) {
      return this._extractText(message.ephemeralMessage.message);
    }
    if (message.viewOnceMessage?.message) {
      return this._extractText(message.viewOnceMessage.message);
    }
    if (message.viewOnceMessageV2?.message) {
      return this._extractText(message.viewOnceMessageV2.message);
    }
    if (message.documentWithCaptionMessage?.message?.documentMessage) {
      return message.documentWithCaptionMessage.message.documentMessage.caption || '';
    }
    return message.conversation ||
           message.extendedTextMessage?.text ||
           message.imageMessage?.caption ||
           message.videoMessage?.caption ||
           message.documentMessage?.caption ||
           '';
  }

  _formatJid(recipient) {
    if (!recipient || typeof recipient !== 'string') return '';
    const clean = recipient.trim();
    if (clean.endsWith('@s.whatsapp.net') || clean.endsWith('@g.us') || clean.endsWith('@lid')) {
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
    let modified = false;
    for (const msg of upsert.messages) {
      if (!msg) continue;
      const rawMsg = msg.message ? msg : (msg.msg || msg);
      if (!rawMsg || !rawMsg.message) continue;
      const text = this._extractText(rawMsg.message);
      if (!text) continue;

      const remoteJid = rawMsg.key?.remoteJid || 'unknown';
      if (remoteJid === 'status@broadcast' || remoteJid.endsWith('@newsletter')) continue;

      const participantJid = rawMsg.key?.participant || rawMsg.participant || null;
      const pushName = rawMsg.pushName || null;
      const sender = this._formatSenderLabel(remoteJid, participantJid, pushName);
      const timestamp = rawMsg.messageTimestamp ? Number(rawMsg.messageTimestamp) * 1000 : Date.now();
      const fromMe = !!rawMsg.key?.fromMe;

      const entry = {
        id: rawMsg.key?.id || `${remoteJid}_${timestamp}`,
        remoteJid,
        participantJid,
        pushName,
        sender,
        text,
        timestamp,
        fromMe,
        isUnread: msg.isUnread !== undefined ? !!msg.isUnread : !fromMe
      };

      const existingIdx = this.recentMessages.findIndex(m => m.id && m.id === entry.id);
      if (existingIdx !== -1) {
        this.recentMessages[existingIdx] = entry;
      } else {
        this.recentMessages.unshift(entry);
      }
      modified = true;
    }

    if (modified) {
      this.recentMessages.sort((a, b) => b.timestamp - a.timestamp);
      if (this.recentMessages.length > this.maxRecent) {
        this.recentMessages = this.recentMessages.slice(0, this.maxRecent);
      }
      this._persistMessages();
    }
  }

  async init() {
    this.isExplicitDisconnect = false;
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
        this.syncGroups().catch(() => {});
      }

      if (connection === 'close') {
        this.connectionStatus = 'disconnected';
        if (this.isExplicitDisconnect) return;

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

    sock.ev.on('contacts.set', ({ contacts }) => {
      this._handleContactsUpdate(contacts);
    });

    sock.ev.on('contacts.upsert', (contacts) => {
      this._handleContactsUpdate(contacts);
    });

    sock.ev.on('contacts.update', (contacts) => {
      this._handleContactsUpdate(contacts);
    });

    sock.ev.on('chats.set', ({ chats }) => {
      if (Array.isArray(chats)) {
        for (const chat of chats) {
          if (chat.name) {
            this._handleContactsUpdate([{ id: chat.id, name: chat.name }]);
          }
          if (Array.isArray(chat.messages)) {
            const unreadCount = Number(chat.unreadCount || 0);
            const msgs = chat.messages.map((m, idx) => {
              const unwrapped = m.message ? m.message : m;
              const isUnread = idx >= (chat.messages.length - unreadCount);
              return { ...unwrapped, isUnread };
            });
            this._handleMessagesUpsert({ messages: msgs });
          }
        }
      }
    });

    sock.ev.on('chats.upsert', (chats) => {
      if (Array.isArray(chats)) {
        for (const chat of chats) {
          if (chat.name) {
            this._handleContactsUpdate([{ id: chat.id, name: chat.name }]);
          }
        }
      }
    });

    sock.ev.on('chats.update', (chats) => {
      this._handleChatsUpdate(chats);
    });

    sock.ev.on('messaging-history.set', (history) => {
      this._handleMessagingHistory(history);
    });
  }

  _handleMessagingHistory(history) {
    if (!history) return;
    if (Array.isArray(history.lidPnMappings)) {
      for (const m of history.lidPnMappings) {
        if (m.lid && m.pn) {
          const lid = m.lid.replace('@lid', '').split(':')[0];
          const pnJid = m.pn.includes('@') ? m.pn : `${m.pn}@s.whatsapp.net`;
          this.lidMap.set(lid, pnJid);
        }
      }
    }
    if (Array.isArray(history.contacts)) {
      this._handleContactsUpdate(history.contacts);
    }

    const unreadCountByChat = new Map();
    if (Array.isArray(history.chats)) {
      for (const chat of history.chats) {
        if (!chat || !chat.id) continue;
        if (chat.name) {
          this._handleContactsUpdate([{ id: chat.id, name: chat.name }]);
        }
        const count = Number(chat.unreadCount || 0);
        if (count > 0) {
          unreadCountByChat.set(chat.id, count);
        }
      }
    }

    const allCandidateMsgs = [];
    if (Array.isArray(history.messages)) {
      allCandidateMsgs.push(...history.messages);
    }
    if (Array.isArray(history.chats)) {
      for (const chat of history.chats) {
        if (Array.isArray(chat.messages)) {
          for (const m of chat.messages) {
            allCandidateMsgs.push(m.message ? m.message : m);
          }
        }
      }
    }

    const msgsByChat = new Map();
    const seenIds = new Set();
    for (const m of allCandidateMsgs) {
      if (!m) continue;
      const rawMsg = m.message ? m : (m.msg || m);
      const msgId = rawMsg.key?.id;
      if (msgId && seenIds.has(msgId)) continue;
      if (msgId) seenIds.add(msgId);

      const remoteJid = rawMsg.key?.remoteJid;
      if (!remoteJid) continue;
      if (!msgsByChat.has(remoteJid)) msgsByChat.set(remoteJid, []);
      msgsByChat.get(remoteJid).push(rawMsg);
    }

    const finalMsgs = [];
    for (const [chatJid, chatMsgs] of msgsByChat.entries()) {
      chatMsgs.sort((a, b) => Number(a.messageTimestamp || 0) - Number(b.messageTimestamp || 0));
      const unreadTarget = unreadCountByChat.get(chatJid) || 0;
      const incoming = chatMsgs.filter(m => !m.key?.fromMe);
      const unreadStartIndex = incoming.length - unreadTarget;

      let incomingCount = 0;
      for (const m of chatMsgs) {
        if (m.key?.fromMe) {
          finalMsgs.push({ ...m, isUnread: false });
        } else {
          const isUnread = incomingCount >= unreadStartIndex;
          incomingCount++;
          finalMsgs.push({ ...m, isUnread });
        }
      }
    }

    if (finalMsgs.length > 0) {
      this._handleMessagesUpsert({ messages: finalMsgs });
    }
  }

  async syncGroups() {
    if (!this.sock || typeof this.sock.groupFetchAllParticipating !== 'function') return 0;
    try {
      const groups = await this.sock.groupFetchAllParticipating();
      const entries = Object.entries(groups || {});
      for (const [jid, g] of entries) {
        if (jid && g && g.subject) {
          this.contacts.set(jid, { id: jid, name: g.subject });
        }
      }
      if (entries.length > 0) {
        this._persistContacts();
        this._refreshMessageSenders();
      }
      return entries.length;
    } catch (_) {
      return 0;
    }
  }

  async relink() {
    await this.disconnect();
    this.latestQr = null;
    this.connectionStatus = 'pairing_required';
    if (fs.existsSync(this.qrPath)) {
      try { fs.unlinkSync(this.qrPath); } catch (_) {}
    }
    if (fs.existsSync(this.authDir)) {
      try {
        fs.rmSync(this.authDir, { recursive: true, force: true });
      } catch (_) {}
    }
    if (baileys) {
      await this.init();
    }
    return this.getPairingQr();
  }

  async ensureConnection() {
    if (this.connectionStatus === 'connected') return true;
    if (this.connectionStatus === 'disconnected' && fs.existsSync(this.authDir)) {
      try {
        const files = fs.readdirSync(this.authDir);
        if (files.length > 0) {
          await this.init();
          for (let i = 0; i < 25; i++) {
            if (this.connectionStatus === 'connected') return true;
            await new Promise(r => setTimeout(r, 200));
          }
        }
      } catch (_) {}
    }
    return this.connectionStatus === 'connected';
  }

  async getRecentMessages(options = {}) {
    await this.ensureConnection();

    // If connected but no messages loaded yet, give socket up to 2.5s to receive initial message packets
    if (this.connectionStatus === 'connected' && this.recentMessages.length === 0) {
      for (let i = 0; i < 10; i++) {
        if (this.recentMessages.length > 0) break;
        await new Promise(r => setTimeout(r, 250));
      }
    }

    const limit = options.limit || 50;
    const unreadOnly = options.unreadOnly !== undefined ? !!options.unreadOnly : false;
    const markAsRead = options.markAsRead !== undefined ? !!options.markAsRead : false;

    // Filter unread messages
    const unreadMessages = this.recentMessages.filter(m => m.isUnread);
    const targetList = unreadOnly ? unreadMessages : (unreadMessages.length > 0 ? unreadMessages : this.recentMessages);
    const sliced = targetList.slice(0, limit);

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
        unreadCount: 0,
        summary: unreadOnly ? 'You have no new unread WhatsApp messages. All caught up, Sam!' : 'No recent WhatsApp messages found.'
      };
    }

    // Resolve group names for any group chat in the list
    for (const msg of sliced) {
      if (msg.remoteJid && msg.remoteJid.endsWith('@g.us') && !this.contacts.get(msg.remoteJid)?.name) {
        try {
          await this._getGroupName(msg.remoteJid);
        } catch (_) {}
      }
    }

    // Group messages by conversation (chatJid)
    const conversationMap = new Map();
    for (const msg of sliced) {
      const chatJid = msg.remoteJid || 'unknown';
      if (!conversationMap.has(chatJid)) {
        const isGroup = Boolean(chatJid && chatJid.endsWith('@g.us'));
        const groupName = isGroup ? (this.contacts.get(chatJid)?.name || null) : null;
        const directName = !isGroup && chatJid !== 'unknown' ? this._resolveSenderName(chatJid, msg.pushName) : null;
        const displayName = groupName || directName || msg.sender || (isGroup ? 'Group Chat' : chatJid.split('@')[0]);

        conversationMap.set(chatJid, {
          chatJid,
          isGroup,
          displayName,
          messages: []
        });
      }
      conversationMap.get(chatJid).messages.push(msg);
    }

    const isUnreadSet = unreadMessages.length > 0 && targetList === unreadMessages;
    const statusWord = isUnreadSet ? 'unread' : 'recent';

    // Build the executive summary digest: "3 from X group, 4 from Y, and 1 from Z"
    const chatDigestItems = [];
    for (const conv of conversationMap.values()) {
      const count = conv.messages.length;
      const countLabel = count === 1 ? '1 message' : `${count} messages`;
      const fromLabel = conv.isGroup ? `from ${conv.displayName} group` : `from ${conv.displayName}`;
      chatDigestItems.push(`${countLabel} ${fromLabel}`);
    }

    let headline = '';
    if (conversationMap.size === 1) {
      const single = Array.from(conversationMap.values())[0];
      if (single.messages.length === 1) {
        const m = single.messages[0];
        if (single.isGroup) {
          const person = this._resolveSenderName(m.participantJid, m.pushName);
          headline = `You have 1 ${statusWord} message in ${single.displayName} group from ${person}: "${m.text}"`;
        } else {
          headline = `You have 1 ${statusWord} message from ${single.displayName}: "${m.text}"`;
        }
      } else {
        headline = `You have ${single.messages.length} ${statusWord} messages in ${single.displayName} group.`;
      }
    } else {
      const last = chatDigestItems.pop();
      const joinedList = chatDigestItems.length > 0 ? `${chatDigestItems.join(', ')} and ${last}` : last;
      headline = `You have ${sliced.length} ${statusWord} WhatsApp messages across ${conversationMap.size} chats: ${joinedList}.`;
    }

    // Detailed section breakdown per chat
    const sections = [];
    for (const conv of conversationMap.values()) {
      const header = `📌 ${conv.displayName} (${conv.messages.length} ${statusWord}):`;
      const items = conv.messages.slice(0, 5).map(m => {
        if (conv.isGroup) {
          const person = this._resolveSenderName(m.participantJid, m.pushName);
          return `  • ${person}: "${m.text}"`;
        }
        return `  • "${m.text}"`;
      });
      sections.push(`${header}\n${items.join('\n')}`);
    }

    if (markAsRead) {
      for (const msg of sliced) {
        msg.isUnread = false;
      }
      this._persistMessages();
    }

    const fullSummary = `${headline}\n\n${sections.join('\n\n')}`;

    return {
      success: true,
      count: sliced.length,
      unreadCount: unreadMessages.length,
      conversationsCount: conversationMap.size,
      messages: sliced,
      summary: fullSummary
    };
  }

  async sendMessage(recipient, text) {
    await this.ensureConnection();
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
      this.markChatAsRead(targetJid);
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
    this.isExplicitDisconnect = true;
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
