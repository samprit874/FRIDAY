# FRIDAY Internet Calling — Design Specification

**Date:** 2026-09-11  
**Scope:** Private Internet Calling between FRIDAY Desktop (Windows Laptop) and FRIDAY Android Companion App (Mom's Phone)  
**Cost:** $0.00 (100% Free: Google public STUN + free WebSocket signaling + direct WebRTC media)

---

## 1. Overview

Add a dedicated private Internet calling capability to FRIDAY. The user can receive and conduct direct two-way voice calls with their mother directly from the FRIDAY Windows desktop application. Mom uses a dedicated, elder-friendly FRIDAY Android companion app (APK).

- **No SIM card** in laptop.
- **No paid telephony/VoIP providers** (zero Twilio, Vonage, Plivo).
- **Direct Internet Audio:** Two-way audio runs directly peer-to-peer via WebRTC (DTLS-SRTP encrypted).
- **Audio isolation:** Call audio connects laptop mic/speaker directly to phone mic/speaker. Call audio completely bypasses the Gemini AI model.

---

## 2. System Architecture

```
                      INTERNET
                         │
        ┌────────────────┼────────────────┐
        ▼                ▼                ▼
 💻 FRIDAY Desktop  📡 Signaling    📱 Mom's Android
  (Electron App)      Server          Companion APK
    (Port 3000)     (Node.js + WS)   (Elder-Friendly)
        │                │                │
        │◄─── WS Auth ───┴─── WS Auth ───►│
        │◄── Presence ─────── Presence ──►│
        │◄── Signaling ───── Signaling ──►│
        │                                 │
        └────── WebRTC (P2P / STUN) ──────┘
                   Direct Audio
```

### Components

| Component | Technology | Role |
| :--- | :--- | :--- |
| **Signaling Server** | Node.js + WebSocket (`ws`) + Express | Token authentication, presence tracking, SDP/ICE relay |
| **FRIDAY Desktop** | Electron (Chromium WebRTC + Node.js IPC) | Incoming call overlay, audio capture/playback, call state |
| **Android Companion APK** | Android WebView / WebRTC container | Elder-friendly single-screen UI, hardware mic/speaker audio |
| **STUN Traversal** | Google Public STUN (`stun:stun.l.google.com:19302`) | Free NAT traversal for direct P2P audio connection |

---

## 3. Security & Authentication

- **Pre-Shared Device Tokens:** Two cryptographically secure tokens are configured: `FRIDAY_CALL_TOKEN_DESKTOP` and `FRIDAY_CALL_TOKEN_ANDROID`.
- **Zero Registration / Zero Public Endpoints:** Only these two device identities exist.
- **WebSocket Handshake Auth:**
  ```json
  { "type": "auth", "deviceId": "desktop" | "android", "token": "<token_string>" }
  ```
  Any unrecognized token or unauthorized `deviceId` terminates connection immediately with code `4001`.
- **Encrypted Media:** WebRTC DTLS-SRTP mandatory end-to-end encryption for audio frames.

---

## 4. Presence Protocol

- Desktop maintains persistent authenticated WebSocket connection to signaling server.
- Desktop sends `{ "type": "presence", "status": "online" }` with 25s heartbeat interval.
- When desktop closes or goes offline, server immediately pushes `{ "type": "presence_update", "desktopStatus": "offline" }` to Android.
- If WebSocket drops ungracefully, server marks desktop offline after 35s timeout.
- Android app automatically displays current desktop status:
  - 🟢 **FRIDAY Active** (when desktop is connected)
  - ⚫ **FRIDAY Offline** (when desktop is closed/disconnected)

---

## 5. Elder-Friendly Android App Specification

Designed specifically for non-technical elderly users:
- **No logins, passwords, or settings menus.**
- **High-contrast, large-format typography (24px+).**
- **Extra-large touch targets (120px+ primary action buttons).**

### Screen States
1. **Desktop Offline:**
   - Big indicator: ⚫ **FRIDAY Offline**
   - Helper text: *"Son's computer is turned off or not connected."*
   - Call button: Grayed out and disabled.
2. **Desktop Active (Ready to Call):**
   - Big indicator: 🟢 **FRIDAY Active**
   - Center button: Massive green circle: **📞 CALL**
3. **Calling / Ringing:**
   - Status text: **📞 Calling son...**
   - Button: Large red: **❌ CANCEL**
4. **Connected (In Call):**
   - Status text: 🟢 **Connected**
   - Large digital timer: `02:45`
   - Bottom button: Massive red bar: **🛑 END CALL**

---

## 6. Desktop Calling Specification

- **Incoming Call Ringtone:** Plays `resources/app/electron/iphone.mp3`.
- **Dynamic Island / Notification Overlay:**
  - Shows: **📞 Mom is calling...**
  - Buttons: **[Accept]** (green) and **[Reject]** (red).
- **In-Call Controls:**
  - Active call timer, mute toggle, and **[End Call]** button.
- **Engine:** Built-in Electron Chromium WebRTC (`RTCPeerConnection` + `navigator.mediaDevices.getUserMedia`) — zero native C++ compiler dependency.

---

## 7. Signaling Message Protocol

All messages travel as JSON over the authenticated WebSocket:

| Message Type | Direction | Payload |
| :--- | :--- | :--- |
| `auth` | Client → Server | `{ type: "auth", deviceId: string, token: string }` |
| `auth_ok` | Server → Client | `{ type: "auth_ok", deviceId: string }` |
| `presence_query` | Android → Server | `{ type: "presence_query" }` |
| `presence_update` | Server → Both | `{ type: "presence_update", desktopStatus: "online"\|"offline" }` |
| `call_request` | Android → Server → Desktop | `{ type: "call_request", callId: string }` |
| `call_accepted` | Desktop → Server → Android | `{ type: "call_accepted", callId: string }` |
| `call_rejected` | Desktop → Server → Android | `{ type: "call_rejected", callId: string }` |
| `call_cancelled` | Android → Server → Desktop | `{ type: "call_cancelled", callId: string }` |
| `call_ended` | Either → Server → Other | `{ type: "call_ended", callId: string }` |
| `webrtc_offer` | Client → Server → Other | `{ type: "webrtc_offer", callId: string, sdp: object }` |
| `webrtc_answer` | Client → Server → Other | `{ type: "webrtc_answer", callId: string, sdp: object }` |
| `webrtc_ice` | Client → Server → Other | `{ type: "webrtc_ice", callId: string, candidate: object }` |

---

## 8. Error & Resilience Handling

1. **Network Drop During Call:** ICE connection detects disconnection within 5 seconds and resets state to `ONLINE`.
2. **Mom Closes App:** WebSocket disconnect signals `call_ended` to desktop immediately.
3. **Desktop Closes During Call:** WebSocket close signals `call_ended` and `presence_update: offline` to Android.
4. **Signaling Server Reconnection:** Both clients use exponential backoff auto-reconnect (1s to 15s).
