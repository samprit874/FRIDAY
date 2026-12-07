const EventEmitter = require('events');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { exec, execSync } = require('child_process');

let cachedUserToken = null;
let lastUserTokenCheck = 0;

function getUserDiscordToken() {
    const now = Date.now();
    if (cachedUserToken && (now - lastUserTokenCheck < 3600000)) {
        return cachedUserToken;
    }
    const sec = loadSecrets();
    if (sec.discordUserToken) {
        cachedUserToken = sec.discordUserToken;
        lastUserTokenCheck = now;
        return cachedUserToken;
    }
    if (process.env.DISCORD_USER_TOKEN) {
        cachedUserToken = process.env.DISCORD_USER_TOKEN;
        lastUserTokenCheck = now;
        return cachedUserToken;
    }

    try {
        const appData = process.env.APPDATA || '';
        const localStatePath = path.join(appData, 'discord', 'Local State');
        const levelDbDir = path.join(appData, 'discord', 'Local Storage', 'leveldb');

        if (!fs.existsSync(localStatePath) || !fs.existsSync(levelDbDir)) {
            return null;
        }

        const localState = JSON.parse(fs.readFileSync(localStatePath, 'utf8'));
        const encryptedMasterKey = Buffer.from(localState.os_crypt.encrypted_key, 'base64').slice(5);

        const b64Key = encryptedMasterKey.toString('base64');
        const psCmd = `Add-Type -AssemblyName System.Security; [Convert]::ToBase64String([System.Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String('${b64Key}'), $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser))`;
        const decryptedMasterKeyB64 = execSync(`powershell -NoProfile -NonInteractive -Command "${psCmd}"`, { encoding: 'utf8', timeout: 3500 }).trim();
        const masterKey = Buffer.from(decryptedMasterKeyB64, 'base64');

        const files = fs.readdirSync(levelDbDir).filter(f => f.endsWith('.ldb') || f.endsWith('.log'));
        for (const file of files) {
            try {
                const content = fs.readFileSync(path.join(levelDbDir, file));
                const regex = /dQw4w9WgXcQ:[^"\\\\]+/g;
                let match;
                while ((match = regex.exec(content.toString('latin1'))) !== null) {
                    const encryptedToken = Buffer.from(match[0].split('dQw4w9WgXcQ:')[1], 'base64');
                    const iv = encryptedToken.slice(3, 15);
                    const ciphertext = encryptedToken.slice(15, encryptedToken.length - 16);
                    const tag = encryptedToken.slice(encryptedToken.length - 16);

                    const decipher = crypto.createDecipheriv('aes-256-gcm', masterKey, iv);
                    decipher.setAuthTag(tag);
                    const token = decipher.update(ciphertext, 'binary', 'utf8') + decipher.final('utf8');
                    if (token && token.length > 50) {
                        cachedUserToken = token;
                        lastUserTokenCheck = now;
                        return token;
                    }
                }
            } catch { }
        }
    } catch (err) {
        console.warn('[User Token Decryption Warning]:', err.message);
    }
    return null;
}

// ─── Config & Secrets ───────────────────────────────────────────────
function getSecretsCandidates() {
    return [
        path.join(__dirname, '..', 'secrets.json'),
        path.join(process.cwd(), 'secrets.json'),
        path.join(__dirname, '..', '..', '..', 'friday-discord-bot', 'secrets.json'),
        path.join(process.env.APPDATA || '', 'FRIDAY', 'secrets.json')
    ];
}

function loadSecrets() {
    for (const p of getSecretsCandidates()) {
        try {
            if (fs.existsSync(p)) {
                return JSON.parse(fs.readFileSync(p, 'utf8'));
            }
        } catch { }
    }
    return {};
}

function getDiscordToken() {
    const sec = loadSecrets();
    return process.env.DISCORD_BOT_TOKEN || sec.discordBotToken || '';
}

function getCloudBotUrls() {
    const sec = loadSecrets();
    const urls = new Set();
    if (process.env.DISCORD_RENDER_URL) urls.add(process.env.DISCORD_RENDER_URL);
    if (sec.discordRenderUrl) urls.add(sec.discordRenderUrl);
    if (process.env.DISCORD_RAILWAY_URL) urls.add(process.env.DISCORD_RAILWAY_URL);
    if (sec.discordRailwayUrl) urls.add(sec.discordRailwayUrl);
    return Array.from(urls).map(u => u.trim().replace(/\/+$/, '')).filter(Boolean);
}

function getCloudBotUrl() {
    const list = getCloudBotUrls();
    return list[0] || '';
}

function getRenderBotUrl() {
    return getCloudBotUrl();
}

function getMemoriesFilePath() {
    const candidatePaths = [
        path.join(process.env.APPDATA || '', 'FRIDAY', 'memories.json'),
        path.join(__dirname, '..', '..', '..', 'friday-discord-bot', 'memories.json'),
        path.join(__dirname, '..', '..', '..', 'data', 'memories', 'memories.json'),
        path.join(__dirname, '..', 'memories.json')
    ];
    for (const p of candidatePaths) {
        if (fs.existsSync(p)) return p;
    }
    return candidatePaths[0];
}

function loadMemoriesArray() {
    const p = getMemoriesFilePath();
    try {
        if (fs.existsSync(p)) {
            const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
            if (Array.isArray(parsed)) return parsed;
        }
    } catch { }
    return [];
}

// ─── FridayCloudDiscordBridge Class ─────────────────────────────────
// Pure Cloud-hosted architecture:
// • ZERO local Discord bot / gateway hosting on desktop PC.
// • FRIDAY bot runs 24/7 in cloud on Railway / Render.
// • Desktop client communicates strictly via Cloud REST endpoints & pending commands queue.
function isSelfOrBotMessage(m, options = {}) {
    if (!m || !m.author) return false;
    const authorId = String(m.author.id || '');
    const username = String(m.author.username || '').toLowerCase().trim();
    const globalName = String(m.author.global_name || '').toLowerCase().trim();
    const sec = loadSecrets();
    const botId = String(options.botId || process.env.DISCORD_BOT_USER_ID || sec.discordBotUserId || '');
    const ownerId = String(options.ownerId || process.env.DISCORD_OWNER_ID || sec.discordOwnerId || '');
    const ownerUsername = String(options.ownerUsername || process.env.DISCORD_OWNER_USERNAME || sec.discordOwnerUsername || '').toLowerCase().trim();

    // 1. Bot check: author.bot flag, webhook_id, or known bot IDs/names
    const isBot = Boolean(
        m.author.bot ||
        m.webhook_id ||
        (botId && authorId === botId) ||
        /^(?:friday|friday\s*bot|jockie\s*music|carl-bot|mee6|dyno|probot)$/i.test(username) ||
        /^(?:friday|friday\s*bot|jockie\s*music)$/i.test(globalName)
    );
    if (isBot) return true;

    // 2. Self check: Owner's Discord accounts (configured via secrets/env)
    const isSelf = Boolean(
        (ownerId && authorId === ownerId) ||
        (ownerUsername && (username === ownerUsername || globalName === ownerUsername))
    );
    if (isSelf) return true;

    return false;
}

const PRIVATE_CHANNEL_IDS = new Set(
    String(process.env.DISCORD_PRIVATE_CHANNEL_IDS || '')
        .split(',')
        .map(s => s.trim())
        .filter(Boolean)
);

function isExcludedDiscordChannel(channel) {
    if (!channel) return true;
    const id = String(channel.id || '');
    if (PRIVATE_CHANNEL_IDS.has(id)) return true;
    const name = String(channel.name || '').toLowerCase().trim();
    return (
        name === 'all-bots' ||
        name.includes('private')
    );
}

function filterReadableTextChannels(channels) {
    if (!Array.isArray(channels)) return [];
    return channels.filter(c => c && c.type === 0 && !isExcludedDiscordChannel(c));
}

function filterCandidateMessages(msgs, channel, lastReadTimestamp = 0) {
    if (!Array.isArray(msgs)) return [];
    const collected = [];
    for (const m of msgs) {
        if (!m || !m.author) continue;
        if (isSelfOrBotMessage(m)) continue;
        const time = new Date(m.timestamp).getTime();
        collected.push({
            id: m.id,
            channelId: channel ? (channel.id || '') : '',
            channelName: channel ? (channel.name || '') : '',
            author: m.author.global_name || m.author.username,
            authorId: m.author.id,
            content: m.content || '',
            timestamp: time,
            isNew: lastReadTimestamp > 0 ? time > lastReadTimestamp : true
        });
    }
    return collected;
}

class FridayCloudDiscordBridge extends EventEmitter {
    constructor(token) {
        super();
        this.token = token || getDiscordToken();
        this.cloudUrl = getCloudBotUrl();
        this.renderUrl = this.cloudUrl;
        this.isReady = false;
        this.pollInterval = null;
        this.statusInterval = null;
        this.activityLog = [];
        this.maxActivityLogs = 60;
        this._lastHandledCallTimestamp = 0;
        this._lastHandledNotifyTimestamp = 0;
        this._lastHandledNotifyMsg = '';
        this._handledCommandIds = new Set();
        this._handledOutboxIds = new Set();
        this.cloudStatus = null;
        this.cachedChannels = [];
    }

    _logActivity(entry) {
        const item = {
            id: Date.now() + '-' + Math.random().toString(36).slice(2, 7),
            timestamp: new Date().toISOString(),
            ...entry
        };
        this.activityLog.unshift(item);
        if (this.activityLog.length > this.maxActivityLogs) {
            this.activityLog.pop();
        }
        this.emit('activity', item);
    }

    _handleIncomingCall(data = {}) {
        const now = Date.now();
        if (now - this._lastHandledCallTimestamp < 8000) {
            // Deduplicate if received within 8 seconds
            return;
        }
        this._lastHandledCallTimestamp = now;

        const caller = data.caller || data.requestedBy || 'Discord User';
        const avatar = data.avatar || null;
        const channel = data.channel || 'Discord';
        const channelId = data.channelId || null;
        const callId = data.callId || null;

        console.log(`[FRIDAY Cloud Link] 📞 INCOMING CALL from ${caller} (${channel} - ${channelId || 'no ID'}, callId: ${callId || 'none'})! Triggering Dynamic Island popup.`);

        this.emit('desktop_notify', {
            type: 'call',
            callId: callId,
            message: `${caller} calling...`,
            from: caller,
            author: caller,
            channel: channel.startsWith('#') ? channel : `#${channel}`,
            channelId: channelId,
            avatar: avatar,
            timestamp: now
        });

        this._logActivity({
            type: 'call',
            author: caller,
            channel: channel,
            prompt: '!call',
            response: `📞 Incoming Call from ${caller} triggered on Dynamic Island.`
        });
    }

    _startCloudQueuePolling() {
        if (this.pollInterval) clearInterval(this.pollInterval);

        // Adaptive polling: 3.5s default to prevent high CPU / socket churn
        this.pollInterval = setInterval(async () => {
            const targetUrls = getCloudBotUrls();
            if (this.cloudUrl && !targetUrls.includes(this.cloudUrl)) {
                targetUrls.unshift(this.cloudUrl);
            }

            const pollPromises = targetUrls.map(async (url) => {
                try {
                    const controller = new AbortController();
                    const timeout = setTimeout(() => controller.abort(), 4000);
                    const res = await fetch(`${url}/desktop/pending-commands`, {
                        headers: { 'x-friday-client': 'desktop_app' },
                        signal: controller.signal
                    });
                    clearTimeout(timeout);

                    if (res.ok) {
                        const data = await res.json();
                        if (!this.isReady) {
                            this.isReady = true;
                            this.emit('status_change', this.getStatus());
                        }

                        // 1. Handle Outbox messages (Render Cloud ➔ Desktop Residential Dispatch)
                        if (data && Array.isArray(data.outbox) && data.outbox.length > 0) {
                            for (const outItem of data.outbox) {
                                const outKey = String(outItem.id || outItem.timestamp);
                                if (this._handledOutboxIds.has(outKey)) continue;
                                this._handledOutboxIds.add(outKey);
                                if (this._handledOutboxIds.size > 200) {
                                    const oldest = this._handledOutboxIds.values().next().value;
                                    this._handledOutboxIds.delete(oldest);
                                }
                                this._dispatchOutboxMessageToDiscord(outItem);
                            }
                        }

                        // 2. Handle Pending Commands (lock, notify, call)
                        if (data && Array.isArray(data.commands) && data.commands.length > 0) {
                            for (const cmd of data.commands) {
                                const cmdKey = String(cmd.id || `${cmd.action}-${cmd.timestamp || Date.now()}`);
                                if (this._handledCommandIds.has(cmdKey)) continue;
                                this._handledCommandIds.add(cmdKey);
                                if (this._handledCommandIds.size > 200) {
                                    const oldest = this._handledCommandIds.values().next().value;
                                    this._handledCommandIds.delete(oldest);
                                }

                                if (cmd.action === 'lock') {
                                    console.log('[FRIDAY Cloud Queue] 🔒 EXECUTING WORKSTATION LOCK from Cloud Queue!');
                                    exec('rundll32.exe user32.dll,LockWorkStation', (err) => {
                                        if (err) console.error('[PC Lock Error]:', err);
                                    });
                                    this._logActivity({
                                        type: 'command',
                                        author: cmd.requestedBy || 'Discord User',
                                        channel: 'Discord Cloud',
                                        prompt: '!pc lock',
                                        response: '🔒 Workstation locked successfully on Windows PC.'
                                    });
                                    this.emit('desktop_notify', { message: 'Workstation locked via Discord', from: cmd.requestedBy });
                                } else if (cmd.action === 'notify') {
                                    const msgLower = (cmd.message || '').toLowerCase();
                                    if (msgLower.includes('!call') || msgLower.includes('!ring') || msgLower.includes('calling...')) {
                                        // Skip text message popup for call commands — only the dedicated call popup should appear
                                        continue;
                                    }
                                    const msgKey = `${cmd.message || ''}:${cmd.requestedBy || ''}`;
                                    const now = Date.now();
                                    if (now - this._lastHandledNotifyTimestamp < 5000 && this._lastHandledNotifyMsg === msgKey) {
                                        continue;
                                    }
                                    this._lastHandledNotifyTimestamp = now;
                                    this._lastHandledNotifyMsg = msgKey;

                                    console.log('[FRIDAY Cloud Queue] 🔔 Desktop Notification from Cloud Queue:', cmd.message);
                                    this.emit('desktop_notify', {
                                        message: cmd.message,
                                        from: cmd.requestedBy,
                                        channel: cmd.channel,
                                        type: 'voice',
                                        timestamp: now
                                    });
                                    this._logActivity({
                                        type: 'command',
                                        author: cmd.requestedBy || 'Discord User',
                                        channel: cmd.channel || 'Discord Cloud',
                                        prompt: '!desktop notify',
                                        response: `🔔 Notification shown on PC: "${cmd.message}"`
                                    });
                                } else if (cmd.action === 'call') {
                                    console.log('[FRIDAY Cloud Queue] 📞 Incoming Call from Cloud Queue:', cmd.caller || cmd.requestedBy, 'ChannelId:', cmd.channelId, 'CallId:', cmd.callId || cmd.id);
                                    this._handleIncomingCall({
                                        callId: cmd.callId || cmd.id || null,
                                        caller: cmd.caller || cmd.requestedBy || 'Discord User',
                                        avatar: cmd.avatar || null,
                                        channel: cmd.channel || 'Discord Call',
                                        channelId: cmd.channelId || null
                                    });
                                } else if (cmd.action === 'jockie_music_relay') {
                                    const sec = loadSecrets();
                                    const targetChannel = cmd.channelId || sec.discordMusicChannelId || '';
                                    const jockieCmd = cmd.command || 'm!play';
                                    if (targetChannel) {
                                        console.log(`[Jockie Music Relay] 🎵 Relaying command "${jockieCmd}" to #${targetChannel}...`);
                                        this.relayUserCommand(targetChannel, jockieCmd).catch(e => console.error('[Jockie Relay Error]:', e.message));
                                    }
                                }
                            }
                        }
                    }
                } catch (err) {
                    // Endpoint temporarily unreachable or waking from sleep
                }
            });

            await Promise.allSettled(pollPromises);
        }, 3500);

        // Periodically refresh bot status from Cloud
        if (this.statusInterval) clearInterval(this.statusInterval);
        this.statusInterval = setInterval(() => this._refreshCloudStatus(), 15000);
        this._refreshCloudStatus();
    }

    async _dispatchOutboxMessageToDiscord(item) {
        const token = this.token || getDiscordToken();
        if (!token || !item.channelId) return;

        try {
            const bodyObj = {};
            if (item.content) bodyObj.content = item.content;
            if (item.replyToId) {
                bodyObj.message_reference = { message_id: item.replyToId, fail_if_not_exists: false };
            }

            if (item.files && Array.isArray(item.files) && item.files.length > 0) {
                const formData = new FormData();
                formData.append('payload_json', JSON.stringify(bodyObj));
                for (let i = 0; i < item.files.length; i++) {
                    const f = item.files[i];
                    if (f.isBase64 && f.data) {
                        const blob = new Blob([Buffer.from(f.data, 'base64')]);
                        formData.append(`files[${i}]`, blob, f.name || `attachment_${i}`);
                    } else if (f.isUrl && f.url) {
                        const r = await fetch(f.url);
                        const blob = await r.blob();
                        formData.append(`files[${i}]`, blob, f.name || `attachment_${i}`);
                    }
                }
                const res = await fetch(`https://discord.com/api/v10/channels/${item.channelId}/messages`, {
                    method: 'POST',
                    headers: { 'Authorization': `Bot ${token}` },
                    body: formData
                });
                if (res.ok) {
                    console.log(`[Residential Relay] ✅ Delivered Outbox message (with attachment) to #${item.channelId}`);
                } else {
                    const errTxt = await res.text();
                    console.error(`[Residential Relay Error]: ${res.status} ${errTxt}`);
                }
            } else {
                const res = await fetch(`https://discord.com/api/v10/channels/${item.channelId}/messages`, {
                    method: 'POST',
                    headers: {
                        'Authorization': `Bot ${token}`,
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify(bodyObj)
                });
                if (res.ok) {
                    console.log(`[Residential Relay] ✅ Delivered Outbox message to #${item.channelId}: "${(item.content || '').slice(0, 40)}..."`);
                } else {
                    const errTxt = await res.text();
                    console.error(`[Residential Relay Error]: ${res.status} ${errTxt}`);
                }
            }
        } catch (err) {
            console.error(`[Residential Relay Exception]:`, err.message);
        }
    }

    async _refreshCloudStatus() {
        const targetUrls = getCloudBotUrls();
        for (const url of targetUrls) {
            try {
                const controller = new AbortController();
                const timeout = setTimeout(() => controller.abort(), 4000);
                const res = await fetch(`${url}/status`, { signal: controller.signal });
                clearTimeout(timeout);
                if (res.ok) {
                    const data = await res.json();
                    this.cloudStatus = data;
                    this.isReady = Boolean(data.connected);
                    this.emit('status_change', this.getStatus());
                    break;
                }
            } catch { }
        }
    }

    setCloudUrl(url) {
        if (!url) return;
        this.cloudUrl = url.trim().replace(/\/+$/, '');
        this.renderUrl = this.cloudUrl;
        const sec = loadSecrets();
        sec.discordRailwayUrl = this.cloudUrl;
        sec.discordRenderUrl = this.cloudUrl;
        try {
            const secPath = getSecretsCandidates()[0];
            fs.writeFileSync(secPath, JSON.stringify(sec, null, 2), 'utf8');
        } catch { }
        this._refreshCloudStatus();
    }

    setRenderUrl(url) {
        this.setCloudUrl(url);
    }

    async start(tokenOverride = null) {
        if (tokenOverride) {
            this.token = tokenOverride;
        } else if (!this.token) {
            this.token = getDiscordToken();
        }

        console.log(`[FRIDAY Cloud Link] 🌐 Starting Cloud Bot polling at: ${this.cloudUrl}`);
        this._startCloudQueuePolling();
        this._logActivity({ type: 'system', action: 'connected', detail: `Cloud Link connected to Render Bot (${this.cloudUrl})` });
        return true;
    }

    async stop() {
        if (this.pollInterval) {
            clearInterval(this.pollInterval);
            this.pollInterval = null;
        }
        if (this.statusInterval) {
            clearInterval(this.statusInterval);
            this.statusInterval = null;
        }
        this.isReady = false;
        this.emit('status_change', this.getStatus());
        this._logActivity({ type: 'system', action: 'disconnected', detail: 'Cloud link polling stopped.' });
        return true;
    }

    async sendMessage(channelIdOrName, text) {
        const cleanTarget = String(channelIdOrName || 'friday-chat').trim().replace(/^#/, '').toLowerCase() || 'friday-chat';
        const targetUrls = getCloudBotUrls();
        const sec = loadSecrets();
        const secret = sec.dashboardPassword || '820e083c27f5';

        // 1. Attempt dispatch to Cloud Bot instances (Render / Railway)
        for (const url of targetUrls) {
            try {
                const controller = new AbortController();
                const timeout = setTimeout(() => controller.abort(), 6000);
                const res = await fetch(`${url}/send`, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'x-friday-secret': secret
                    },
                    body: JSON.stringify({ channelId: channelIdOrName || 'friday-chat', channelName: cleanTarget, message: text }),
                    signal: controller.signal
                });
                clearTimeout(timeout);
                if (res.ok) {
                    const data = await res.json();
                    if (data && data.ok) {
                        this._logActivity({
                            type: 'dispatch',
                            channel: data.channel || cleanTarget || 'friday-chat',
                            prompt: '[Desktop Outgoing Dispatch via Cloud]',
                            response: text
                        });
                        return { success: true, channel: data.channel || cleanTarget };
                    }
                }
            } catch (e) { }
        }

        // 2. Direct Discord REST API fallback if cloud bot instance fails, is offline, or lacks token
        const token = this.token || getDiscordToken();
        if (token) {
            try {
                let targetChannelId = channelIdOrName && /^\d+$/.test(channelIdOrName) ? channelIdOrName : null;

                if (!targetChannelId) {
                    const channels = await this.fetchChannels();
                    const found = channels.find(c =>
                        (c.id && c.id === channelIdOrName) ||
                        c.name.toLowerCase() === cleanTarget ||
                        c.name.toLowerCase().includes(cleanTarget) ||
                        c.name.toLowerCase() === 'friday-chat'
                    );
                    if (found) targetChannelId = found.id;
                }

                if (!targetChannelId) {
                    targetChannelId = '1546471033714905138'; // Default #friday-chat channel
                }

                const res = await fetch(`https://discord.com/api/v10/channels/${targetChannelId}/messages`, {
                    method: 'POST',
                    headers: {
                        'Authorization': `Bot ${token}`,
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({ content: text })
                });

                if (res.ok) {
                    const msgData = await res.json();
                    const chName = cleanTarget || 'friday-chat';
                    this._logActivity({
                        type: 'dispatch',
                        channel: chName,
                        prompt: '[Desktop Direct Relay Dispatch]',
                        response: text
                    });
                    return { success: true, channel: chName };
                } else {
                    const errTxt = await res.text();
                    console.error(`[Discord Direct Dispatch Error]: ${res.status} ${errTxt}`);
                }
            } catch (fallbackErr) {
                console.error('[Discord Direct Dispatch Exception]:', fallbackErr.message);
            }
        }

        return { success: false, error: 'Could not dispatch message to any cloud bot instance or direct relay' };
    }

    async relayUserCommand(channelId, text) {
        const userToken = getUserDiscordToken();
        const targetChannelId = channelId || '1546419656317865985'; // Default #all-bots
        if (!userToken) {
            console.error('[Jockie Relay Error]: No Discord user token could be extracted from local Discord desktop.');
            return { success: false, error: 'No user token found' };
        }

        try {
            const res = await fetch(`https://discord.com/api/v10/channels/${targetChannelId}/messages`, {
                method: 'POST',
                headers: {
                    'Authorization': userToken,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ content: text })
            });

            if (res.ok) {
                const data = await res.json();
                console.log(`[Jockie Music Relay] ✅ Successfully dispatched "${text}" to #${targetChannelId} as user!`);
                this._logActivity({
                    type: 'command',
                    author: 'User Account (Relayed)',
                    channel: 'all-bots',
                    prompt: text,
                    response: `🎵 Relayed "${text}" to Jockie Music in #all-bots.`
                });
                return { success: true, messageId: data.id };
            } else {
                const errTxt = await res.text();
                console.error(`[Jockie Relay Error]: ${res.status} ${errTxt}`);
                return { success: false, error: errTxt };
            }
        } catch (err) {
            console.error('[Jockie Relay Exception]:', err.message);
            return { success: false, error: err.message };
        }
    }

    async fetchChannels() {
        const targetUrls = getCloudBotUrls();
        // 1. Try Cloud Bot endpoints
        for (const url of targetUrls) {
            try {
                const controller = new AbortController();
                const timeout = setTimeout(() => controller.abort(), 4000);
                const res = await fetch(`${url}/channels`, { signal: controller.signal });
                clearTimeout(timeout);
                if (res.ok) {
                    const data = await res.json();
                    if (data && Array.isArray(data.channels) && data.channels.length > 0) {
                        this.cachedChannels = data.channels;
                        return data.channels;
                    }
                }
            } catch { }
        }

        // 2. Direct Discord REST API fallback if cloud bot has no channels cached
        const token = this.token || getDiscordToken();
        if (token) {
            try {
                const gRes = await fetch('https://discord.com/api/v10/users/@me/guilds', {
                    headers: { 'Authorization': `Bot ${token}` }
                });
                if (gRes.ok) {
                    const guilds = await gRes.json();
                    const directChannels = [];
                    for (const g of guilds) {
                        const cRes = await fetch(`https://discord.com/api/v10/guilds/${g.id}/channels`, {
                            headers: { 'Authorization': `Bot ${token}` }
                        });
                        if (cRes.ok) {
                            const chList = await cRes.json();
                            for (const ch of chList) {
                                if (ch.type === 0 /* text channel */) {
                                    directChannels.push({
                                        id: ch.id,
                                        name: ch.name,
                                        guildId: g.id,
                                        guildName: g.name,
                                        isDefault: ch.name.toLowerCase().includes('friday') || ch.name === 'general'
                                    });
                                }
                            }
                        }
                    }
                    if (directChannels.length > 0) {
                        this.cachedChannels = directChannels;
                        return directChannels;
                    }
                }
            } catch (err) {
                console.error('[Discord Direct Fetch Channels Exception]:', err.message);
            }
        }

        return this.cachedChannels;
    }

    getChannels() {
        if (this.cachedChannels && this.cachedChannels.length > 0) {
            return this.cachedChannels;
        }
        this.fetchChannels().catch(() => { });
        return [];
    }

    async getRecentMessages(options = {}) {
        const sec = loadSecrets();
        const token = sec.discordBotToken || this.token;
        if (!token && !Array.isArray(options.mockMessages)) {
            return {
                success: false,
                connected: false,
                unreadCount: 0,
                messages: [],
                summary: 'Discord bot token is not configured.'
            };
        }

        try {
            const stateFile = path.resolve(__dirname, '..', 'data', 'discord_state.json');
            let lastReadTimestamp = options.lastReadTimestamp !== undefined ? Number(options.lastReadTimestamp) : 0;
            if (options.lastReadTimestamp === undefined) {
                try {
                    if (fs.existsSync(stateFile)) {
                        const st = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
                        lastReadTimestamp = Number(st.lastReadTimestamp || 0);
                    }
                } catch (_) { }
            }

            let collectedMessages = [];

            if (Array.isArray(options.mockMessages)) {
                collectedMessages = filterCandidateMessages(options.mockMessages, { id: 'mock', name: 'general' }, lastReadTimestamp);
            } else {
                const guildId = options.guildId || '1486456853683503126';
                const channelsRes = await fetch(`https://discord.com/api/v10/guilds/${guildId}/channels`, {
                    headers: { 'Authorization': `Bot ${token}`, 'User-Agent': 'FridayDesktop (v2.0)' }
                });
                if (!channelsRes.ok) {
                    return {
                        success: false,
                        connected: false,
                        unreadCount: 0,
                        messages: [],
                        summary: 'Could not fetch Discord channels.'
                    };
                }

                const channels = await channelsRes.json();
                const textChannels = filterReadableTextChannels(channels);

                for (const ch of textChannels) {
                    try {
                        const mRes = await fetch(`https://discord.com/api/v10/channels/${ch.id}/messages?limit=10`, {
                            headers: { 'Authorization': `Bot ${token}`, 'User-Agent': 'FridayDesktop (v2.0)' }
                        });
                        if (mRes.ok) {
                            const msgs = await mRes.json();
                            const validMsgs = filterCandidateMessages(msgs, ch, lastReadTimestamp);
                            collectedMessages.push(...validMsgs);
                        }
                    } catch (_) { }
                }
            }

            collectedMessages.sort((a, b) => b.timestamp - a.timestamp);

            const newMessages = collectedMessages.filter(m => m.isNew);
            const unreadOnly = options.unreadOnly !== undefined ? !!options.unreadOnly : true;
            const messagesToReport = unreadOnly ? newMessages : (newMessages.length > 0 ? newMessages : collectedMessages.slice(0, 5));

            // Persist lastReadTimestamp so new messages are not repeated on next query
            if (newMessages.length > 0) {
                const newestTimestamp = Math.max(...newMessages.map(m => m.timestamp));
                try {
                    const stateDir = path.dirname(stateFile);
                    if (!fs.existsSync(stateDir)) fs.mkdirSync(stateDir, { recursive: true });
                    fs.writeFileSync(stateFile, JSON.stringify({ lastReadTimestamp: newestTimestamp, updatedAt: Date.now() }, null, 2), 'utf8');
                } catch (_) { }
            }

            let summary = '';
            if (messagesToReport.length === 0) {
                summary = 'Discord is quiet with no new unread messages in your channels.';
            } else {
                const latest = messagesToReport[0];
                summary = `Found ${messagesToReport.length} new unread Discord message(s). Latest from ${latest.author} in #${latest.channelName}: "${latest.content}"`;
            }

            return {
                success: true,
                connected: true,
                unreadCount: newMessages.length,
                count: messagesToReport.length,
                messages: messagesToReport,
                summary
            };
        } catch (err) {
            return {
                success: false,
                connected: false,
                unreadCount: 0,
                messages: [],
                summary: `Failed to fetch Discord messages: ${err.message}`
            };
        }
    }

    async syncMemories(externalMemories = null) {
        try {
            let memories = externalMemories;
            if (!memories || !Array.isArray(memories)) {
                memories = loadMemoriesArray();
            }

            // Sync to all cloud bot endpoints over HTTP
            let cloudSynced = false;
            const targetUrls = getCloudBotUrls();
            for (const url of targetUrls) {
                try {
                    const res = await fetch(`${url}/sync-memories`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(memories)
                    });
                    if (res.ok) cloudSynced = true;
                } catch (e) { }
            }

            const botMemPath = path.join(__dirname, '..', '..', '..', 'friday-discord-bot', 'memories.json');
            try {
                fs.writeFileSync(botMemPath, JSON.stringify(memories, null, 2), 'utf8');
            } catch { }

            const dataMemPath = path.join(__dirname, '..', '..', '..', 'data', 'memories', 'memories.json');
            try {
                if (fs.existsSync(path.dirname(dataMemPath))) {
                    fs.writeFileSync(dataMemPath, JSON.stringify(memories, null, 2), 'utf8');
                }
            } catch { }

            this._logActivity({
                type: 'sync',
                detail: `Synchronized ${memories.length} memories with FRIDAY Cloud Discord (${cloudSynced ? 'Cloud Synced' : 'Local File Synced'}).`
            });
            return { success: true, count: memories.length, cloudSynced };
        } catch (err) {
            return { success: false, error: err.message };
        }
    }

    enterSleepMode(reason, source) {
        this._logActivity({ type: 'system', action: 'sleep', detail: `FRIDAY Discord entered sleep mode (${source || 'user'}).` });
    }

    wakeUp(reason, source) {
        this._logActivity({ type: 'system', action: 'wake', detail: `FRIDAY Discord awakened (${source || 'user'}).` });
    }

    getStatus() {
        const memCount = loadMemoriesArray().length;
        const ping = this.cloudStatus?.ping || 0;
        return {
            connected: Boolean(this.isReady || this.pollInterval),
            mode: 'Cloud-Hosted 24/7 (Render)',
            hostedOn: 'Render 24/7 Cloud (Zero Local Hosting)',
            cloudUrl: this.cloudUrl || getCloudBotUrl(),
            renderUrl: this.cloudUrl || getCloudBotUrl(),
            username: this.cloudStatus?.username || 'FRIDAY',
            tag: this.cloudStatus?.tag || 'FRIDAY#0374',
            avatar: this.cloudStatus?.avatar || null,
            guilds: this.cloudStatus?.guilds || 1,
            ping: ping >= 0 ? ping : 0,
            memoryCount: memCount,
            hasToken: true,
            isLocal: false
        };
    }

    getActivity() {
        return this.activityLog;
    }
}

// ─── Singleton Export ─────────────────────────────────────────────
const secrets = loadSecrets();
const bridge = new FridayCloudDiscordBridge(secrets.discordBotToken);
bridge.getUserDiscordToken = getUserDiscordToken;
bridge.isSelfOrBotMessage = isSelfOrBotMessage;
bridge.filterCandidateMessages = filterCandidateMessages;
bridge.filterReadableTextChannels = filterReadableTextChannels;
module.exports = bridge;
