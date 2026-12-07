# FRIDAY Internet Calling Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a 100% free, private Internet calling system between FRIDAY Desktop and an elder-friendly Android companion app for Mom.

**Architecture:** A standalone lightweight WebSocket signaling server handles device authentication (pre-shared tokens), presence detection, and WebRTC SDP/ICE relay. Audio connects directly between devices peer-to-peer using Google Public STUN and WebRTC DTLS-SRTP encryption, completely bypassing the AI model.

**Tech Stack:** Node.js, `ws`, Express, Electron (Chromium WebRTC), Capacitor/HTML5 Android WebRTC.

**Spec:** `docs/superpowers/specs/2026-09-11-friday-internet-calling-design.md`

## Global Constraints

- 100% Free to operate: Google Public STUN (`stun:stun.l.google.com:19302`), zero Twilio/telephony dependency.
- Security: Pre-shared token auth required on WebSocket connect. Unauthenticated connections terminated immediately.
- Audio Isolation: Voice streams directly between laptop and phone hardware; does not pass through the Gemini model.
- Elder-Friendly: Android companion UI must have zero logins/menus, extra-large fonts (24px+), and high-contrast buttons (120px+).

---

### Task 1: Standalone Signaling Server (`signaling-server/`)

**Files:**
- Create: `signaling-server/package.json`
- Create: `signaling-server/src/auth.js`
- Create: `signaling-server/src/presence.js`
- Create: `signaling-server/src/relay.js`
- Create: `signaling-server/src/server.js`
- Test: `signaling-server/test/signaling.test.js`

**Interfaces:**
- Consumes: Environment variables `FRIDAY_CALL_TOKEN_DESKTOP`, `FRIDAY_CALL_TOKEN_ANDROID`, `PORT`.
- Produces: WebSocket server accepting `{ type: "auth", deviceId, token }`, broadcasting presence updates and relaying `call_request`, `call_accepted`, `call_rejected`, `call_cancelled`, `call_ended`, and WebRTC SDP/ICE signals.

- [ ] **Step 1: Write the failing test for signaling server**
- [ ] **Step 2: Run test to verify it fails**
- [ ] **Step 3: Implement auth, presence, relay, and server modules**
- [ ] **Step 4: Run test to verify all passing**
- [ ] **Step 5: Verify health endpoint and standalone execution**

---

### Task 2: Desktop Calling Module in FRIDAY

**Files:**
- Create: `resources/app/services/call_manager.cjs`
- Modify: `resources/app/electron/preload.cjs` (expose `friday.call` APIs)
- Modify: `resources/app/electron/main.cjs` (register IPC handlers, ringing sound, incoming call window integration)
- Modify: `resources/app/electron/screen_glow.html` (render incoming call Accept/Reject UI and in-call widget)
- Test: `tests/call_manager.test.cjs`

**Interfaces:**
- Consumes: `secrets.json` (`callSignalingUrl`, `callTokenDesktop`), signaling server WebSocket.
- Produces: `friday.call` API with methods (`accept`, `reject`, `end`, `getState`) and events (`incoming-call`, `state-changed`, `presence-changed`).

- [ ] **Step 1: Write the failing test for Desktop Call Manager**
- [ ] **Step 2: Run test to verify it fails**
- [ ] **Step 3: Implement call_manager.cjs, preload.cjs bindings, and main.cjs IPC handlers**
- [ ] **Step 4: Integrate incoming call ringing and Accept/Reject UI in desktop overlay**
- [ ] **Step 5: Run tests and verify passing**

---

### Task 3: Elder-Friendly Android Companion App (`friday-android/`)

**Files:**
- Create: `friday-android/package.json`
- Create: `friday-android/www/index.html` (large text, high-contrast, zero clutter)
- Create: `friday-android/www/css/style.css`
- Create: `friday-android/www/js/config.js` (pre-configured signaling URL & token)
- Create: `friday-android/www/js/calling.js` (WebRTC + WebSocket calling client)
- Create: `friday-android/capacitor.config.json`
- Test: `friday-android/test/calling_logic.test.js`

**Interfaces:**
- Consumes: `config.js` settings, Android WebView WebRTC permissions.
- Produces: Installable Android app structure and single-screen calling interface.

- [ ] **Step 1: Write unit tests for Android calling logic**
- [ ] **Step 2: Verify test fails**
- [ ] **Step 3: Implement elder-friendly UI and calling client**
- [ ] **Step 4: Run tests to verify passing**
- [ ] **Step 5: Provide build/run scripts for generating the APK**

---

### Task 4: End-to-End Integration Verification

**Files:**
- Create: `tests/calling_e2e.test.cjs`

**Interfaces:**
- Consumes: Running signaling server, desktop call manager, and mock mobile client.
- Produces: Complete end-to-end verification report confirming presence, call initiation, desktop ring, acceptance, SDP negotiation, and clean hang-up.

- [ ] **Step 1: Write E2E test script**
- [ ] **Step 2: Run E2E test and verify all steps succeed**
- [ ] **Step 3: Document deployment and quick-start instructions**
