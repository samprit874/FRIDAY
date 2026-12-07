# FRIDAY Internet Calling — Design Specification

**Date:** 2026-09-10  
**Scope:** Private peer-to-peer Internet calling between FRIDAY desktop (laptop) and FRIDAY Android companion app (mom's phone)

---

## 1. Overview

Add a private Internet calling capability to FRIDAY so the user can receive and conduct voice calls with their mother directly from the FRIDAY desktop application. Mom uses a dedicated FRIDAY Android companion APK. No SIM card, no paid telephony provider (Twilio/Vonage/Plivo) is required. Voice audio travels peer-to-peer via WebRTC; a lightweight signaling server (hosted free on a cloud platform) handles authentication, presence, and call negotiation.

---

## 2. System Architecture

```
                        INTERNET
                           |
              +------------+------------+
              |            |            |
              v            v            v
       FRIDAY Desktop   Signaling    FRIDAY Android
        (Electron)       Server       Companion APK
                        (Node.js
                         + WS)
              |                         |
              +--- WebRTC (ICE/DTLS) ---+
                     (direct P2P or
                      STUN relay)
```

### Components

| Component | Tech | Host |
|-----------|------|------|
| Signaling Server | Node.js + WebSocket (ws) + Express | Free cloud tier (Render/Railway/Fly.io) |
| FRIDAY Desktop | Existing Electron app — new calling module | User's laptop (Windows) |
| FRIDAY Android APK | React Native + react-native-webrtc | Mom's phone |
| STUN | Google public STUN (stun.l.google.com:19302) | Free, zero-config |
| TURN | Not in Phase 1 — add later if P2P fails across NAT | — |

---

## 3. Authentication & Security

### Token-based device auth
- Two pre-shared device tokens are baked into both apps at build time (one for desktop, one for Android APK).
- On WebSocket connect, each client sends: `{ type: "auth", deviceId: "desktop" | "android", token: "<sha256_secret>" }`.
- The server validates the token against env variables (FRIDAY_CALL_TOKEN_DESKTOP, FRIDAY_CALL_TOKEN_ANDROID).
- Any unrecognised token → connection closed immediately (code 4001).
- Only two device IDs exist in the system. No public registration endpoint.

### WebRTC security
- WebRTC uses DTLS-SRTP by default — audio is encrypted in transit at the media layer.
- Signaling channel is over WSS (TLS) in production.

---

## 4. Presence System

### Desktop → Signaling
- When FRIDAY desktop starts, it opens a persistent authenticated WebSocket to the signaling server.
- It sends a `{ type: "presence", status: "online" }` heartbeat every 25 seconds.
- When FRIDAY desktop closes gracefully, it sends `{ type: "presence", status: "offline" }` before disconnecting.
- If the WebSocket drops without a graceful close, the server marks desktop as offline after 35 seconds of missed heartbeats.

### Android reads presence
- When the Android app opens (or resumes), it sends an authenticated WebSocket presence_query.
- The server responds with: `{ type: "presence_update", desktopStatus: "online" | "offline" }`.
- The server also pushes presence_update to Android whenever desktop status changes.
- Android UI shows: green FRIDAY Active / Connected or black FRIDAY Offline.

---

## 5. Call Flow (Signaling Protocol)

All signaling messages use JSON over the authenticated WebSocket.

### 5.1 Outgoing call (Android to Desktop)

```
Android           Signaling Server         Desktop
   |                     |                    |
   |-- call_request ----->                    |
   |   {type:"call_request", callId:"uuid"}   |
   |                     |-- call_incoming -->|
   |                     |                    |
   |                     |<-- call_accepted --|   (user clicks Accept)
   |<-- call_accepted ---|                    |
   |                     |                    |
   |---- offer (SDP) ---->---- offer (SDP) -->|
   |<--- answer (SDP) ---<--- answer (SDP) ---|
   |---- ICE candidate -->---- ICE candidate >|
   |<--- ICE candidate --<--- ICE candidate --|
   |                     |                    |
   [WebRTC P2P established — audio flows directly]
```

### 5.2 Call rejection
- Desktop clicks Reject → sends `{ type: "call_rejected", callId }` → server forwards to Android.
- Android UI shows "Call declined."

### 5.3 Call cancellation
- Android cancels before answer → sends `{ type: "call_cancelled", callId }` → server forwards to Desktop.
- Desktop incoming-call UI dismisses.

### 5.4 Call end
- Either side sends `{ type: "call_ended", callId }` → server forwards to the other.
- Both sides close WebRTC peer connection.

### 5.5 Connection failure
- If ICE fails within 15 seconds of call_accepted, both sides detect via iceConnectionState === "failed" and emit call_ended.

---

## 6. Call State Machine

```
OFFLINE        -- signaling WS not connected
   |
ONLINE         -- WS connected, heartbeat active, no call
   |
INCOMING       -- call_incoming received, showing notification
   |
ACCEPTING      -- user clicked Accept, sending call_accepted
   |
CONNECTING     -- WebRTC negotiating (offer/answer/ICE)
   |
CONNECTED      -- ICE connected, audio flowing
   |
ENDED          -- call ended, cleaning up -> returns to ONLINE after 1.5s
```

Additional transitions:
- INCOMING → ONLINE if call_cancelled received
- INCOMING → ONLINE if user clicks Reject (send call_rejected)
- CONNECTING → ONLINE on ICE failure timeout (15s)
- Any state → OFFLINE if signaling WS drops

---

## 7. Component Specifications

### 7.1 Signaling Server (signaling-server/)

A standalone Node.js app deployed to a free cloud host.

Endpoints:
- GET /health — returns { ok: true } (cloud platform health checks / keep-alive)
- WS /ws — authenticated WebSocket endpoint

In-memory state:
```js
{
  desktop: { ws, status: 'online'|'offline', lastHeartbeat },
  android: { ws, status: 'online'|'offline', lastHeartbeat }
}
```

Message routing:
Server is a pure relay. It does NOT interpret SDP or ICE content. It routes offer, answer, ice_candidate from one authenticated client to the other.

Key files:
```
signaling-server/
  server.js          -- main entry, WS + Express
  auth.js            -- token validation
  presence.js        -- heartbeat tracking, status broadcast
  relay.js           -- call signal routing (offer/answer/ice)
  package.json
  render.yaml        -- Render.com deploy config
```

---

### 7.2 Desktop Calling Module

New service: resources/app/services/call_manager.cjs

Responsibilities:
- Maintains persistent WebSocket connection to signaling server
- Sends presence heartbeats every 25 seconds
- Receives call_incoming → notifies Electron main process via IPC
- Manages WebRTC RTCPeerConnection via @roamhq/wrtc npm package
- Captures laptop microphone audio, sends via WebRTC track
- Plays received remote audio track through system speakers

IPC events exposed to renderer via preload additions:
```js
friday.call.onIncomingCall(callback)   // fires when call_incoming received
friday.call.accept(callId)             // user accepted
friday.call.reject(callId)            // user rejected
friday.call.end()                      // end active call
friday.call.onStateChange(callback)   // OFFLINE|ONLINE|INCOMING|CONNECTING|CONNECTED|ENDED
```

Modified files:
- resources/app/services/call_manager.cjs    [NEW]
- resources/app/electron/main.cjs            [MODIFY] register IPC handlers for calls
- resources/app/electron/preload.cjs         [MODIFY] expose friday.call API

---

### 7.3 Desktop Call UI (React component in dist/index.html)

Incoming call overlay:
```
+---------------------------------+
|  Mom is calling...  (phone icon)|
|                                 |
|  [Accept (check)]  [Reject (x)] |
+---------------------------------+
```

In-call overlay:
```
+---------------------------------+
|  In call with Mom (red circle)  |
|  Duration: 00:02:14             |
|                                 |
|        [End Call (phone icon)]  |
+---------------------------------+
```

Components listen on window.friday.call.onIncomingCall and window.friday.call.onStateChange (exposed via preload).

---

### 7.4 FRIDAY Android Companion APK (friday-android/)

React Native app with react-native-webrtc.

Screens (Phase 1 only):
1. HomeScreen — shows FRIDAY status (green/black) + Call button
2. CallingScreen — "Calling FRIDAY..." + Cancel button
3. InCallScreen — "Connected to FRIDAY" + End call button + duration timer

Key files:
```
friday-android/
  android/                     -- native Android project
  src/
    App.tsx
    screens/
      HomeScreen.tsx           -- presence display + Call button
      CallingScreen.tsx        -- ringing / connecting state
      InCallScreen.tsx         -- active call UI
    services/
      SignalingService.ts      -- WS connect, auth, message handling
      CallService.ts           -- WebRTC peer connection, audio tracks
    config.ts                  -- signaling server URL + device tokens
  package.json
```

---

## 8. Technology Choices

| Concern | Choice | Reason |
|---------|--------|--------|
| Signaling transport | WebSocket (ws on server, native WS on clients) | Already in FRIDAY deps (ws 8.x); no extra infra |
| Desktop WebRTC | @roamhq/wrtc (maintained node-webrtc fork) | Node.js native WebRTC; works in Electron |
| Android WebRTC | react-native-webrtc | Stable React Native WebRTC bindings |
| STUN | stun.l.google.com:19302 (free, no account) | Zero cost, universally available |
| TURN (Phase 2) | Metered.ca free tier (50 GB/month) | Add when needed; not in Phase 1 |
| Cloud host | Render.com free tier | Free, persistent WebSocket support, no credit card |
| Auth | Pre-shared tokens (SHA-256 hashed) in env variables | Simple, no DB needed, sufficient for 2-device system |

---

## 9. Error Handling

| Scenario | Handling |
|----------|----------|
| Desktop goes offline mid-call | Android detects WS disconnect; shows "Call ended (disconnected)" |
| Android closes app mid-call | Desktop detects WS disconnect; cleans up peer connection |
| ICE fails (strict NAT) | Both sides timeout after 15s; state → ENDED; show "Connection failed. Try again." |
| Signaling server down | Both clients retry WS connection with exponential backoff (max 30s) |
| Call rejected | Android shows "Call declined" briefly then returns to home |
| Call cancelled (Android) | Desktop dismisses incoming-call overlay |
| Mom opens app twice | Single WS connection enforced; second connect replaces first |
| Heartbeat missed | Server marks desktop offline after 35s; pushes presence_update to Android |

---

## 10. Security Constraints

- Tokens never transmitted in plaintext over HTTP — WSS (TLS) enforced in production
- Signaling server only accepts 2 known device IDs; all others rejected immediately
- No user registration, no public API
- WebRTC DTLS-SRTP encrypts all media
- Tokens stored in: desktop secrets.json (already exists in FRIDAY), Android config.ts (build-time constant; APK is private/sideloaded)

---

## 11. Out of Scope (Phase 1)

- Video calling
- Chat / messaging
- Contacts management
- Push notifications (FCM) — Android app must be open for incoming calls
- TURN server (add in Phase 2 if P2P fails on mobile data)
- Multiple callers / group calls
- Call history / logs

---

## 12. Deployment (Summary)

1. Deploy signaling-server/ to Render.com free tier (set FRIDAY_CALL_TOKEN_DESKTOP and FRIDAY_CALL_TOKEN_ANDROID env vars)
2. Update desktop secrets.json with signaling server URL + FRIDAY_CALL_TOKEN_DESKTOP value
3. Build and install @roamhq/wrtc in desktop node_modules
4. Update Android config.ts with signaling server WSS URL + FRIDAY_CALL_TOKEN_ANDROID value
5. Build Android APK (React Native) and sideload to mom's phone
