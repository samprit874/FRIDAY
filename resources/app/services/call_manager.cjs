'use strict';

const EventEmitter = require('events');
const WebSocket = require('ws');
const path = require('path');
const fs = require('fs');

/**
 * Manages signaling connection and call states for FRIDAY Desktop.
 */
class DesktopCallManager extends EventEmitter {
  constructor(options = {}) {
    super();

    const secrets = this._loadSecrets();
    this.serverUrl = options.serverUrl || secrets.callSignalingUrl || process.env.FRIDAY_SIGNALING_URL || 'ws://127.0.0.1:3001/ws';
    this.token = options.token || secrets.callTokenDesktop || process.env.FRIDAY_CALL_TOKEN_DESKTOP || 'friday_default_desktop_secret_2026';
    this.autoReconnect = options.autoReconnect !== undefined ? options.autoReconnect : true;

    this.ws = null;
    this.state = 'OFFLINE';
    this.activeCallId = null;
    this.caller = null;
    this.heartbeatTimer = null;
    this.reconnectTimer = null;
    this.reconnectDelay = 2000;
  }

  _loadSecrets() {
    try {
      const secretsPath = path.join(__dirname, '..', 'secrets.json');
      if (fs.existsSync(secretsPath)) {
        return JSON.parse(fs.readFileSync(secretsPath, 'utf8'));
      }
    } catch (e) {
      // Fallback
    }
    return {};
  }

  _setState(newState) {
    if (this.state !== newState) {
      const oldState = this.state;
      this.state = newState;
      this.emit('state-changed', { oldState, newState, callId: this.activeCallId });
    }
  }

  getState() {
    return this.state;
  }

  getActiveCall() {
    return {
      callId: this.activeCallId,
      caller: this.caller,
      state: this.state,
      androidStatus: this.androidStatus || 'offline'
    };
  }

  connect() {
    return new Promise((resolve, reject) => {
      if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
        return resolve();
      }

      clearTimeout(this.reconnectTimer);

      try {
        this.ws = new WebSocket(this.serverUrl);
      } catch (err) {
        this._setState('OFFLINE');
        if (this.autoReconnect) this._scheduleReconnect();
        return reject(err);
      }

      let connected = false;

      let settled = false;

      this.ws.on('open', () => {
        // Authenticate as desktop
        this.ws.send(JSON.stringify({
          type: 'auth',
          deviceId: 'desktop',
          token: this.token
        }));
      });

      this.ws.on('message', (raw, isBinary) => {
        if (isBinary || (Buffer.isBuffer(raw) && raw.length > 0 && raw[0] !== 123)) {
          this.emit('audio-chunk', raw);
          return;
        }

        let msg;
        try {
          msg = JSON.parse(raw.toString());
        } catch {
          return;
        }

        if (msg.type === 'auth_ok') {
          connected = true;
          this.reconnectDelay = 2000;
          this._setState('ONLINE');
          this._startHeartbeat();
          this.emit('connected');
          try {
            this.ws.send(JSON.stringify({ type: 'presence_query' }));
          } catch {}
          if (!settled) {
            settled = true;
            resolve();
          }
          return;
        }

        this._handleSignalingMessage(msg);
      });

      this.ws.on('close', (code, reason) => {
        this._stopHeartbeat();
        this._setState('OFFLINE');
        this.emit('disconnected', { code, reason: reason?.toString() });

        if (!connected && !settled) {
          settled = true;
          reject(new Error(`Connection closed before auth (code ${code})`));
        }

        if (this.autoReconnect) {
          this._scheduleReconnect();
        }
      });

      this.ws.on('error', (err) => {
        if (this.listenerCount('error') > 0) {
          this.emit('error', err);
        }
        if (!connected && !settled) {
          settled = true;
          reject(err);
        }
        if (this.autoReconnect) {
          this._scheduleReconnect();
        }
      });
    });
  }

  _startHeartbeat() {
    this._stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        try {
          this.ws.send(JSON.stringify({ type: 'heartbeat' }));
          this.ws.send(JSON.stringify({ type: 'presence_query' }));
        } catch {}
      } else if (this.autoReconnect) {
        this.connect().catch(() => {});
      }
    }, 15000);
    this.heartbeatTimer.unref?.();
  }

  _stopHeartbeat() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  _scheduleReconnect() {
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectDelay = Math.min(this.reconnectDelay * 1.5, 30000);
      this.connect().catch(() => {});
    }, this.reconnectDelay);
    this.reconnectTimer.unref?.();
  }

  _handleSignalingMessage(msg) {
    switch (msg.type) {
      case 'call_incoming': {
        this.activeCallId = msg.callId;
        this.caller = msg.from || 'Home';
        this._setState('INCOMING');
        this.emit('incoming-call', {
          callId: msg.callId,
          from: this.caller,
          timestamp: msg.timestamp || Date.now()
        });
        break;
      }

      case 'call_cancelled': {
        const cancelledId = msg.callId || this.activeCallId;
        this._setState('ONLINE');
        this.activeCallId = null;
        this.caller = null;
        this.emit('call-cancelled', { callId: cancelledId });
        break;
      }

      case 'call_ended': {
        const endedId = msg.callId || this.activeCallId;
        this._setState('ONLINE');
        this.activeCallId = null;
        this.caller = null;
        this.emit('call-ended', { callId: endedId });
        break;
      }

      case 'webrtc_offer': {
        this.emit('webrtc-offer', { callId: msg.callId, sdp: msg.sdp });
        break;
      }

      case 'webrtc_answer': {
        this._setState('CONNECTED');
        this.emit('webrtc-answer', { callId: msg.callId, sdp: msg.sdp });
        break;
      }

      case 'webrtc_ice': {
        this.emit('webrtc-ice', { callId: msg.callId, candidate: msg.candidate });
        break;
      }

      case 'presence_update': {
        if (msg.androidStatus !== undefined) {
          this.androidStatus = msg.androidStatus;
        }
        if (msg.desktopStatus !== undefined && msg.desktopStatus !== 'online') {
          console.log('[CallManager] Server reports desktop is not online! Re-asserting authentication...');
          try {
            if (this.ws && this.ws.readyState === WebSocket.OPEN) {
              this.ws.send(JSON.stringify({
                type: 'auth',
                deviceId: 'desktop',
                token: this.token
              }));
            } else if (this.autoReconnect) {
              this.connect().catch(() => {});
            }
          } catch (e) {}
        }
        this.emit('presence-update', {
          androidStatus: this.androidStatus || 'offline',
          timestamp: msg.timestamp || Date.now()
        });
        break;
      }

      case 'call_failed': {
        this._setState('ONLINE');
        this.activeCallId = null;
        this.emit('call-failed', { callId: msg.callId, reason: msg.reason, message: msg.message });
        break;
      }

      case 'call_accepted': {
        this._setState('CONNECTED');
        this.emit('call-accepted', { callId: msg.callId });
        break;
      }

      case 'call_rejected': {
        this._setState('ONLINE');
        this.activeCallId = null;
        this.caller = null;
        this.emit('call-rejected', { callId: msg.callId });
        break;
      }

      default:
        break;
    }
  }

  startCall(targetDeviceId = 'android') {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return null;
    const callId = 'call_' + Date.now();
    this.activeCallId = callId;
    this.caller = 'Home';
    this._setState('OUTGOING');
    this.ws.send(JSON.stringify({
      type: 'call_request',
      callId,
      target: targetDeviceId
    }));
    this.emit('call-outgoing', { callId, target: targetDeviceId });
    return callId;
  }

  acceptCall(callId) {
    const targetCallId = callId || this.activeCallId;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.activeCallId = targetCallId;
    this._setState('CONNECTING');
    this.ws.send(JSON.stringify({
      type: 'call_accepted',
      callId: targetCallId
    }));
    this.emit('call-accepted', { callId: targetCallId });
    return true;
  }

  rejectCall(callId) {
    const targetCallId = callId || this.activeCallId;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify({
      type: 'call_rejected',
      callId: targetCallId
    }));
    this.activeCallId = null;
    this.caller = null;
    this._setState('ONLINE');
    this.emit('call-rejected', { callId: targetCallId });
    return true;
  }

  endCall(callId) {
    const targetCallId = callId || this.activeCallId;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({
        type: 'call_ended',
        callId: targetCallId
      }));
    }
    this.activeCallId = null;
    this.caller = null;
    this._setState('ONLINE');
    this.emit('call-ended', { callId: targetCallId });
    return true;
  }

  sendOffer(callId, sdp) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify({
      type: 'webrtc_offer',
      callId,
      sdp
    }));
    return true;
  }

  sendAnswer(callId, sdp) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify({
      type: 'webrtc_answer',
      callId,
      sdp
    }));
    this._setState('CONNECTED');
    return true;
  }

  sendIceCandidate(callId, candidate) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify({
      type: 'webrtc_ice',
      callId,
      candidate
    }));
    return true;
  }

  sendAudioChunk(buffer) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !buffer) return false;
    this.ws.send(buffer, { binary: true });
    return true;
  }

  disconnect() {
    this.autoReconnect = false;
    clearTimeout(this.reconnectTimer);
    this._stopHeartbeat();
    if (this.ws) {
      try { this.ws.close(); } catch {}
      this.ws = null;
    }
    this._setState('OFFLINE');
  }
}

module.exports = DesktopCallManager;
