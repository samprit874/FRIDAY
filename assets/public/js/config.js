/**
 * FRIDAY Mobile Companion Configuration
 * Configure your own signaling server URL and shared token before deployment.
 */
window.FRIDAY_CONFIG = {
  coordinatorUrlIpv6: null,
  coordinatorUrl: null,

  // Active signaling server for wireless Wi-Fi & 4G/5G cellular calling
  signalingUrls: [
    'ws://127.0.0.1:3001/ws'
  ],
  signalingUrl: 'ws://127.0.0.1:3001/ws',

  // Shared authentication token (set your own secret before use)
  token: '',

  // STUN + TURN servers for 4G/5G mobile data connection
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' }
  ]
};
