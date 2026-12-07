/* ===========================================================================
 * FRIDAY — Desktop Overlay Preload (Dynamic Island & Screen Outline)
 * ========================================================================= */

'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronOverlay', {
  setIgnoreMouseEvents: (ignore) => {
    ipcRenderer.send('friday:overlay-mouse', ignore);
  },
  openFridayDiscord: () => {
    ipcRenderer.send('friday:open-discord-app');
  },
  openRealDiscord: () => {
    ipcRenderer.send('friday:open-discord-app');
  },
  showWindow: () => {
    ipcRenderer.send('friday:show-window', true);
  },
  sendCallAction: (action, callData) => {
    ipcRenderer.send('friday:call-action', { action, ...callData });
  },
  acceptCall: (callId) => {
    ipcRenderer.send('friday:call-accept', callId);
  },
  rejectCall: (callId) => {
    ipcRenderer.send('friday:call-reject', callId);
  },
  endCall: (callId) => {
    ipcRenderer.send('friday:call-end', callId);
  },
  sendCallSignal: (signal) => {
    ipcRenderer.send('friday:call-signal', signal);
  },
  onCallSignal: (callback) => {
    const handler = (_event, signal) => callback(signal);
    ipcRenderer.on('friday:call-signal-relay', handler);
    return () => ipcRenderer.removeListener('friday:call-signal-relay', handler);
  },
  onCallState: (callback) => {
    const handler = (_event, state) => callback(state);
    ipcRenderer.on('friday:call-state', handler);
    return () => ipcRenderer.removeListener('friday:call-state', handler);
  },
  onCallOutgoing: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('friday:call-outgoing', handler);
    return () => ipcRenderer.removeListener('friday:call-outgoing', handler);
  },
  onCallAccepted: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('friday:call-accepted', handler);
    return () => ipcRenderer.removeListener('friday:call-accepted', handler);
  },
  onCallCancelled: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('friday:call-cancelled', handler);
    return () => ipcRenderer.removeListener('friday:call-cancelled', handler);
  },
  onCallEnded: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('friday:call-ended', handler);
    return () => ipcRenderer.removeListener('friday:call-ended', handler);
  },
  sendAudioChunk: (buf) => {
    ipcRenderer.send('friday:audio-chunk', buf);
  },
  onAudioChunk: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('friday:audio-chunk', handler);
    return () => ipcRenderer.removeListener('friday:audio-chunk', handler);
  },
});
