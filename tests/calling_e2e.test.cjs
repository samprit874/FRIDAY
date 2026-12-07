const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');

const { startServer } = require('../signaling-server/src/server.js');
const CallManager = require('../resources/app/services/call_manager.cjs');
const MobileCallingClient = require('../friday-android/www/js/calling_core.cjs');
const WebSocket = require('../signaling-server/node_modules/ws');

const TEST_PORT = 3463;
const DESKTOP_TOKEN = 'desktop_e2e_secret';
const ANDROID_TOKEN = 'android_e2e_secret';

process.env.FRIDAY_CALL_TOKEN_DESKTOP = DESKTOP_TOKEN;
process.env.FRIDAY_CALL_TOKEN_ANDROID = ANDROID_TOKEN;

let serverInstance;

before(async () => {
  serverInstance = await startServer(TEST_PORT);
});

after(async () => {
  if (serverInstance && serverInstance.closeAll) {
    await new Promise((resolve) => serverInstance.closeAll(resolve));
  }
});

describe('FRIDAY Internet Calling Full E2E Integration', () => {
  test('Complete call lifecycle: presence, calling, accepting, signaling, and termination', async () => {
    const signalingUrl = `ws://127.0.0.1:${TEST_PORT}/ws`;

    // 1. Initialize Desktop Call Manager
    const desktopManager = new CallManager({
      serverUrl: signalingUrl,
      token: DESKTOP_TOKEN,
      autoReconnect: false
    });

    // 2. Initialize Mobile Calling Client
    const mobileClient = new MobileCallingClient({
      serverUrl: signalingUrl,
      token: ANDROID_TOKEN,
      WebSocketClass: WebSocket,
      autoReconnect: false
    });

    try {
      // Step 1: Connect Desktop
      await desktopManager.connect();
      assert.strictEqual(desktopManager.getState(), 'ONLINE');

      // Step 2: Setup Mobile Presence listener BEFORE connect
      const presencePromise = new Promise((resolve) => {
        mobileClient.on('presence', (data) => {
          if (data.desktopStatus === 'online') resolve(data.desktopStatus);
        });
      });

      await mobileClient.connect();
      if (mobileClient.getDesktopStatus() !== 'online') {
        await presencePromise;
      }
      assert.strictEqual(mobileClient.getDesktopStatus(), 'online');

      // Step 3: Mom taps CALL button on Android
      const incomingCallPromise = new Promise((resolve) => {
        desktopManager.on('incoming-call', (callData) => {
          resolve(callData);
        });
      });

      const activeCallId = mobileClient.startCall();
      assert.ok(activeCallId, 'Call ID should be generated');
      assert.strictEqual(mobileClient.getCallState(), 'CALLING');

      const incomingData = await incomingCallPromise;
      assert.strictEqual(incomingData.callId, activeCallId);
      assert.strictEqual(desktopManager.getState(), 'INCOMING');

      // Step 4: Son accepts call on Desktop Dynamic Island
      const callAcceptedPromise = new Promise((resolve) => {
        mobileClient.on('call-accepted', (data) => {
          resolve(data);
        });
      });

      desktopManager.acceptCall(activeCallId);
      const acceptedData = await callAcceptedPromise;
      assert.strictEqual(acceptedData.callId, activeCallId);
      assert.strictEqual(mobileClient.getCallState(), 'CONNECTED');
      assert.strictEqual(desktopManager.getState(), 'CONNECTING');

      // Step 5: WebRTC SDP Offer / Answer Exchange
      const mockOffer = { type: 'offer', sdp: 'v=0\r\no=mobile 12345 ...' };
      const mockAnswer = { type: 'answer', sdp: 'v=0\r\no=desktop 54321 ...' };

      const desktopOfferPromise = new Promise((resolve) => {
        desktopManager.on('webrtc-offer', (data) => {
          resolve(data);
        });
      });

      mobileClient.sendSignal({
        type: 'webrtc_offer',
        callId: activeCallId,
        sdp: mockOffer
      });

      const receivedOffer = await desktopOfferPromise;
      assert.strictEqual(receivedOffer.sdp.sdp, mockOffer.sdp);

      // Desktop answers
      const mobileAnswerPromise = new Promise((resolve) => {
        mobileClient.on('signal', (signal) => {
          if (signal.type === 'webrtc_answer') resolve(signal);
        });
      });

      desktopManager.sendAnswer(activeCallId, mockAnswer);
      const receivedAnswer = await mobileAnswerPromise;
      assert.strictEqual(receivedAnswer.sdp.sdp, mockAnswer.sdp);

      // Step 6: WebRTC ICE Candidate Exchange
      const mockCandidate = { candidate: 'candidate:1 1 UDP ...', sdpMid: '0' };
      const mobileIcePromise = new Promise((resolve) => {
        mobileClient.on('signal', (signal) => {
          if (signal.type === 'webrtc_ice') resolve(signal);
        });
      });

      desktopManager.sendIceCandidate(activeCallId, mockCandidate);
      const receivedIce = await mobileIcePromise;
      assert.strictEqual(receivedIce.candidate.candidate, mockCandidate.candidate);

      // Step 7: Call Termination by Mom
      const desktopEndedPromise = new Promise((resolve) => {
        desktopManager.on('call-ended', (data) => {
          resolve(data);
        });
      });

      mobileClient.endCall();
      assert.strictEqual(mobileClient.getCallState(), 'IDLE');

      const endedData = await desktopEndedPromise;
      assert.strictEqual(endedData.callId, activeCallId);
      assert.strictEqual(desktopManager.getState(), 'ONLINE');
    } finally {
      desktopManager.disconnect();
      mobileClient.disconnect();
    }
  });
});
