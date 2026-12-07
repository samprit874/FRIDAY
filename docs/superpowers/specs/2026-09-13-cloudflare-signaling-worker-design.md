# Cloudflare Worker Signaling Server Specification

- **Date:** 2026-09-13
- **Status:** Approved
- **Target:** Cloudflare Worker with Durable Objects (`friday-signaling`)
- **Clients:** Desktop Caller (`Caller.exe`) and Android Friday App

---

## 1. Problem Statement & Objectives

### Problem
The current WebRTC signaling server runs on Render's free tier (`friday-signaling-server.onrender.com`). Render automatically spins down services after 15 minutes of inactivity. When Mom calls from Android or when Desktop rings, the first call fails or times out while waiting 50+ seconds for the container to cold start.

### Objectives
1. **Zero Sleep / 24/7 Always Ready:** Eliminate cold starts completely using Cloudflare Workers edge network.
2. **Exact Protocol Compatibility:** Full drop-in replacement for the current Node.js `server.js` signaling protocol (`auth`, `auth_ok`, `presence_query`, `presence_update`, `heartbeat`, `call_request`, `call_accepted`, `call_rejected`, `call_cancelled`, `call_ended`, `webrtc_offer`, `webrtc_answer`, `webrtc_ice`).
3. **Low Cost / Free Tier Compliance:** Use Cloudflare Workers Free Tier (100,000 requests/day, Durable Objects free tier with WebSocket Hibernation). Zero audio data passes through the worker; only initial signaling JSON messages.
4. **Health Check Endpoint:** `GET /health` returning instant JSON status (`desktopStatus`, `androidStatus`).

---

## 2. Architecture & Components

```
                +---------------------------------------+
                |           Cloudflare Edge             |
                |                                       |
                |   GET /health    GET /ws (WebSocket)  |
                |        |                   |          |
                |   Worker Router            |          |
                |        |                   v          |
                |        |         [Durable Object]     |
                |        |         "SignalingHub"       |
                |        |         (Holds sockets in    |
                |        |          memory / hibernated)|
                +--------|-------------------|----------+
                         |                   |
            +------------+                   +------------+
            |                                             |
            v                                             v
     [Caller.exe]                                  [Mom's Android]
  (Desktop WebSocket)                           (Android WebSocket)
```

### 2.1 Cloudflare Worker Directory Structure
```
signaling-server/cloudflare-worker/
â”œâ”€â”€ wrangler.jsonc             # Worker configuration & Durable Object binding
â”œâ”€â”€ package.json               # Project manifest
â””â”€â”€ src/
    â”œâ”€â”€ index.js               # Worker entrypoint (HTTP routing & Durable Object proxy)
    â””â”€â”€ signaling_hub.js       # Durable Object class (WebSocket pairing & protocol relay)
```

### 2.2 Durable Object: `SignalingHub`
Durable Objects guarantee a single globally coordinated in-memory instance for the given name (e.g. `"friday-signaling-room"`). Both Desktop and Android connect to the same instance.

- **Storage/State:**
  - `sessions`: `Map<deviceId, WebSocket>` (`'desktop'` and `'android'`).
  - `heartbeats`: `Map<deviceId, number>` tracking last ping timestamp.
- **WebSocket Hibernation API (`this.ctx.acceptWebSocket(serverSocket)`):**
  - Allows WebSockets to stay open continuously without consuming active Worker CPU time or incurring billed execution duration when idle.
- **Protocol Handlers:**
  1. `auth`: Validates `token` against device-specific secrets (`<desktop-auth-token>` / `<android-auth-token>`). Sends `auth_ok`.
  2. `presence_query`: Returns `{ type: 'presence_update', desktopStatus, androidStatus }`.
  3. `heartbeat`: Updates socket liveness.
  4. `call_request`: Routes `call_incoming` to recipient. If recipient offline, immediately replies with `call_failed` (`android_offline` or `desktop_offline`).
  5. `call_accepted`, `call_rejected`, `call_cancelled`, `call_ended`: Forwards directly to counterpart.
  6. `webrtc_offer`, `webrtc_answer`, `webrtc_ice`: Forwards SDP & ICE candidates directly.
  7. `webSocketClose`: Automatically notifies counter-device if a call was active (`call_ended` / `call_cancelled`) and broadcasts updated presence (`offline`).

---

## 3. Configuration & Secrets

### 3.1 Worker Secrets / Environment Variables
- `DESKTOP_AUTH_TOKEN`: `"<desktop-auth-token>"`
- `ANDROID_AUTH_TOKEN`: `"<android-auth-token>"`

### 3.2 Client Updates
- **Desktop Caller (`friday-call/secrets.json`):**
  ```json
  {
    "callSignalingUrl": "wss://friday-signaling.<subdomain>.workers.dev/ws",
    "callTokenDesktop": "<desktop-auth-token>"
  }
  ```
- **Android App (`SignalingConfig.java`):**
  ```java
  public static final String DEFAULT_SIGNALING_URL = "wss://friday-signaling.<subdomain>.workers.dev/ws";
  ```

---

## 4. Verification Plan

1. **Automated Unit Tests (`signaling-server/cloudflare-worker/test/signaling.test.js`):**
   - Test Worker HTTP `/health` response.
   - Test WebSocket `auth` rejection with invalid token.
   - Test WebSocket `auth` acceptance and `auth_ok`.
   - Test `call_request` relay between Desktop and Android mocks.
   - Test `webrtc_offer` and `webrtc_ice` forwarding.
2. **Local Worker Emulation (`wrangler dev`):**
   - Run `npx wrangler dev --port 8787`.
   - Verify Desktop `Caller.exe` connects cleanly to `ws://localhost:8787/ws`.
3. **Deployment Verification (`wrangler deploy`):**
   - Deploy to Cloudflare Workers.
   - Run curl on `https://friday-signaling.<subdomain>.workers.dev/health`.
   - Verify `desktopStatus: online` once `Caller.exe` connects.
4. **Android Build & Test:**
   - Recompile `FRIDAY_Caller.apk` with updated signaling endpoint.
   - Verify both endpoints show green online status and incoming calls trigger immediately.
