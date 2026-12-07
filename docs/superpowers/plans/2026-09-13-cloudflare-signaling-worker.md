# Cloudflare Worker Signaling Server Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and deploy a 24/7 zero-sleep WebRTC signaling server on Cloudflare Workers using Durable Objects to replace Render's sleeping free tier for Desktop Caller and Android FRIDAY.

**Architecture:** A Cloudflare Worker edge router handles HTTP `/health` and upgrades `/ws` connections to a single globally synchronized Durable Object (`SignalingHub`). The Durable Object uses the WebSocket Hibernation API to maintain persistent connections to Desktop and Android with zero idle CPU cost and exact protocol compatibility with the existing calling subsystem.

**Tech Stack:** Cloudflare Workers, Cloudflare Durable Objects, Web Standards `WebSocketPair`, Node.js `wrangler`, Electron (Desktop Caller), Java / WebRTC (Android).

**Spec:** [Cloudflare Signaling Worker Design Spec](file:///d:/testing/FRIDAY/docs/superpowers/specs/2026-09-13-cloudflare-signaling-worker-design.md)

## Global Constraints
- Zero cold start delay (< 50ms signaling connection response).
- Zero audio data relayed through worker (purely WebRTC JSON signaling).
- Exact protocol compatibility with existing Android & Desktop clients.
- Secrets matched: `<desktop-auth-token>` and `<android-auth-token>`.

---

### Task 1: Scaffold Cloudflare Worker Project Configuration

**Files:**
- Create: `signaling-server/cloudflare-worker/package.json`
- Create: `signaling-server/cloudflare-worker/wrangler.jsonc`

**Interfaces:**
- Produces: Cloudflare Worker project definition with Durable Object `SignalingHub` binding `SIGNALING_HUB` and ES module exports.

- [ ] **Step 1: Create package.json**
```json
{
  "name": "friday-signaling-worker",
  "version": "1.0.0",
  "description": "24/7 WebRTC Signaling Server on Cloudflare Workers",
  "main": "src/index.js",
  "type": "module",
  "scripts": {
    "dev": "wrangler dev",
    "deploy": "wrangler deploy",
    "test": "node test/signaling.test.js"
  },
  "dependencies": {},
  "devDependencies": {
    "wrangler": "^4.131.1"
  }
}
```

- [ ] **Step 2: Create wrangler.jsonc**
```jsonc
{
  "$schema": "node_modules/wrangler/config-schema.json",
  "name": "friday-signaling",
  "main": "src/index.js",
  "compatibility_date": "2024-09-23",
  "compatibility_flags": ["nodejs_compat"],
  "durable_objects": {
    "bindings": [
      {
        "name": "SIGNALING_HUB",
        "class_name": "SignalingHub"
      }
    ]
  },
  "migrations": [
    {
      "tag": "v1",
      "new_classes": ["SignalingHub"]
    }
  ],
  "vars": {
    "DESKTOP_AUTH_TOKEN": "<desktop-auth-token>",
    "ANDROID_AUTH_TOKEN": "<android-auth-token>"
  },
  "observability": {
    "enabled": true
  }
}
```

- [ ] **Step 3: Verify wrangler config parsing**
Run: `npx wrangler types` in `signaling-server/cloudflare-worker/` to verify configuration syntax.

---

### Task 2: Implement Durable Object `SignalingHub` and Worker Router

**Files:**
- Create: `signaling-server/cloudflare-worker/src/signaling_hub.js`
- Create: `signaling-server/cloudflare-worker/src/index.js`

**Interfaces:**
- Consumes: `WebSocketPair`, Durable Object State.
- Produces:
  - `SignalingHub`: class with `fetch(request)` and `webSocketMessage(ws, message)`, `webSocketClose(ws, code, reason)`.
  - `default`: worker object with `fetch(request, env, ctx)` routing `/health`, `/`, and `/ws`.

- [ ] **Step 1: Implement SignalingHub in `src/signaling_hub.js`**
```javascript
export class SignalingHub {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.sessions = new Map(); // deviceId -> WebSocket
    this.tokens = {
      desktop: env.DESKTOP_AUTH_TOKEN || '<desktop-auth-token>',
      android: env.ANDROID_AUTH_TOKEN || '<android-auth-token>'
    };
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/status') {
      return new Response(JSON.stringify({
        ok: true,
        desktopStatus: this.sessions.has('desktop') ? 'online' : 'offline',
        androidStatus: this.sessions.has('android') ? 'online' : 'offline',
        timestamp: new Date().toISOString()
      }), {
        headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }
      });
    }

    const upgradeHeader = request.headers.get('Upgrade');
    if (!upgradeHeader || upgradeHeader.toLowerCase() !== 'websocket') {
      return new Response('Expected Upgrade: websocket', { status: 426 });
    }

    const [clientSocket, serverSocket] = Object.values(new WebSocketPair());

    this.state.acceptWebSocket(serverSocket);
    return new Response(null, { status: 101, webSocket: clientSocket });
  }

  async webSocketMessage(ws, message) {
    let data;
    try {
      data = JSON.parse(message);
    } catch {
      return;
    }

    const currentDeviceId = ws.deserializeAttachment()?.deviceId;

    if (!currentDeviceId) {
      if (data.type === 'auth') {
        const expectedToken = this.tokens[data.deviceId];
        if (expectedToken && data.token === expectedToken) {
          ws.serializeAttachment({ deviceId: data.deviceId });
          this.sessions.set(data.deviceId, ws);

          ws.send(JSON.stringify({ type: 'auth_ok', deviceId: data.deviceId }));
          this.broadcastPresence();
          return;
        }
      }
      ws.close(4001, 'Invalid credentials');
      return;
    }

    this.handleRelayMessage(currentDeviceId, data, ws);
  }

  handleRelayMessage(senderId, data, ws) {
    const targetId = senderId === 'desktop' ? 'android' : 'desktop';
    const targetWs = this.sessions.get(targetId);

    switch (data.type) {
      case 'presence_query':
        ws.send(JSON.stringify({
          type: 'presence_update',
          desktopStatus: this.sessions.has('desktop') ? 'online' : 'offline',
          androidStatus: this.sessions.has('android') ? 'online' : 'offline',
          timestamp: Date.now()
        }));
        break;

      case 'heartbeat':
        break;

      case 'call_request':
        if (!targetWs) {
          ws.send(JSON.stringify({
            type: 'call_failed',
            callId: data.callId,
            reason: targetId === 'android' ? 'android_offline' : 'desktop_offline',
            message: targetId === 'android' ? 'Home phone is offline.' : 'FRIDAY Desktop is offline.'
          }));
          return;
        }
        targetWs.send(JSON.stringify({
          type: 'call_incoming',
          callId: data.callId,
          from: senderId,
          timestamp: Date.now()
        }));
        break;

      case 'call_accepted':
      case 'call_rejected':
      case 'call_cancelled':
      case 'call_ended':
      case 'webrtc_offer':
      case 'webrtc_answer':
      case 'webrtc_ice':
        if (targetWs) {
          targetWs.send(JSON.stringify({
            ...data,
            from: senderId
          }));
        }
        break;
    }
  }

  async webSocketClose(ws, code, reason) {
    const deviceId = ws.deserializeAttachment()?.deviceId;
    if (deviceId && this.sessions.get(deviceId) === ws) {
      this.sessions.delete(deviceId);
      const targetId = deviceId === 'desktop' ? 'android' : 'desktop';
      const targetWs = this.sessions.get(targetId);
      if (targetWs) {
        targetWs.send(JSON.stringify({
          type: deviceId === 'android' ? 'call_cancelled' : 'call_ended',
          reason: `${deviceId}_disconnected`,
          timestamp: Date.now()
        }));
      }
      this.broadcastPresence();
    }
  }

  broadcastPresence() {
    const payload = JSON.stringify({
      type: 'presence_update',
      desktopStatus: this.sessions.has('desktop') ? 'online' : 'offline',
      androidStatus: this.sessions.has('android') ? 'online' : 'offline',
      timestamp: Date.now()
    });
    for (const socket of this.sessions.values()) {
      try { socket.send(payload); } catch {}
    }
  }
}
```

- [ ] **Step 2: Implement Worker router in `src/index.js`**
```javascript
import { SignalingHub } from './signaling_hub.js';

export { SignalingHub };

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // CORS preflight
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization'
        }
      });
    }

    // Forward to singleton Durable Object instance
    const id = env.SIGNALING_HUB.idFromName('friday-signaling-hub-v1');
    const hub = env.SIGNALING_HUB.get(id);

    if (url.pathname === '/health') {
      const statusReq = new Request(new URL('/status', request.url), request);
      const res = await hub.fetch(statusReq);
      return res;
    }

    if (url.pathname === '/ws') {
      return hub.fetch(request);
    }

    if (url.pathname === '/') {
      const statusReq = new Request(new URL('/status', request.url), request);
      const statusRes = await hub.fetch(statusReq);
      const status = await statusRes.json();
      return new Response(`
        <!DOCTYPE html>
        <html>
          <head><title>FRIDAY Cloudflare Signaling</title></head>
          <body style="font-family: system-ui, sans-serif; background: #000; color: #fff; padding: 40px;">
            <h2>âš¡ FRIDAY Cloudflare Edge Signaling</h2>
            <p>Platform: <strong>Cloudflare Worker + Durable Objects (Zero Sleep)</strong></p>
            <p>Desktop: <strong>${status.desktopStatus === 'online' ? 'ðŸŸ¢ Online' : 'âš« Offline'}</strong></p>
            <p>Android: <strong>${status.androidStatus === 'online' ? 'ðŸŸ¢ Online' : 'âš« Offline'}</strong></p>
            <p>Endpoint: <code>/ws</code></p>
          </body>
        </html>
      `, {
        headers: { 'Content-Type': 'text/html; charset=utf-8' }
      });
    }

    return new Response('Not Found', { status: 404 });
  }
};
```

---

### Task 3: Automated Local Testing via `wrangler dev`

**Files:**
- Create: `signaling-server/cloudflare-worker/test/signaling.test.js`

**Interfaces:**
- Test execution verifies:
  1. Health check returns 200 with JSON payload.
  2. WebSocket auth rejects unauthorized connection.
  3. Desktop + Android dual connection establishes, receives `presence_update`.
  4. Outgoing `call_request` forwards to counterpart.

- [ ] **Step 1: Write integration test script**
- [ ] **Step 2: Start `wrangler dev --port 8787` in background**
- [ ] **Step 3: Run `node test/signaling.test.js`**
- [ ] **Step 4: Verify test PASS**

---

### Task 4: Deployment to Cloudflare Workers

**Commands:**
- Run: `npx wrangler deploy` in `signaling-server/cloudflare-worker/`
- Output: Extract live worker URL (e.g. `https://friday-signaling.<subdomain>.workers.dev`).

- [ ] **Step 1: Run wrangler deploy** (or guide user on one-click `wrangler login` if prompted).
- [ ] **Step 2: Verify `curl https://friday-signaling.<subdomain>.workers.dev/health` returns status healthy**.

---

### Task 5: Client Configuration Updates & End-to-End Verification

**Files:**
- Modify: `<repo-root>\friday-call\secrets.json`
- Modify: `<repo-root>\friday-android\android\app\src\main\java\com\friday\calling\SignalingConfig.java`

- [ ] **Step 1: Update `friday-call/secrets.json` with new `wss://...` URL**
- [ ] **Step 2: Restart `Caller.exe` background daemon and verify it connects to Cloudflare**
- [ ] **Step 3: Update `SignalingConfig.java` and compile `FRIDAY_Caller.apk`**
- [ ] **Step 4: Install updated APK on Mom's phone and verify dual green online status**
