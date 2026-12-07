# Standalone FRIDAY Call Subsystem Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Decouple the calling system from FRIDAY Desktop into an independent standalone application (`FridayCall.exe`) with a centered glassy floating UI, silent boot auto-start, and system tray integration, while completely stripping all call UI and voice commands from FRIDAY Desktop.

**Architecture:** A dedicated Electron runtime packaged in `<repo-root>\friday-call\FridayCall.exe` that runs silently on startup in the system tray, monitoring WebSocket signaling 24/7. When an incoming call arrives, it displays a 380x240 floating frameless frosted-glass window at screen center with WebRTC audio. FRIDAY Desktop is completely purged of calling widgets, scripts, IPC, and voice triggers.

**Tech Stack:** Electron, Node.js (`ws`, `events`), WebRTC (`RTCPeerConnection`, `getUserMedia`), HTML5/CSS3 glassmorphism (`backdrop-filter`).

**Spec:** [docs/superpowers/specs/2026-09-13-standalone-friday-call-design.md](file:///d:/testing/FRIDAY/docs/superpowers/specs/2026-09-13-standalone-friday-call-design.md)

## Global Constraints
- Target directory for standalone app: `<repo-root>\friday-call\`
- Window dimensions: exactly 380px width, 240px height, centered on primary display work area
- Window properties: `frame: false`, `transparent: true`, `alwaysOnTop: true`, `resizable: false`
- Autostart argument: `--hidden`
- Hotkey: `CommandOrControl+Alt+C`
- Signaling URL: `wss://friday-signaling-server.onrender.com/ws`
- Desktop Token: `<desktop-auth-token>`
- FRIDAY Desktop must have zero remaining calling references

---

### Task 1: Scaffold `friday-call` Directory & Runtime

**Files:**
- Create: `friday-call/package.json`
- Create: `friday-call/secrets.json`
- Create: `friday-call/assets/icon.ico`
- Create: `friday-call/FridayCall.exe` (using Electron distribution copy)
- Test: `friday-call/tests/test_scaffold.cjs`

**Interfaces:**
- Consumes: Electron distribution files in `<repo-root>\`
- Produces: Bootable standalone runtime `friday-call/FridayCall.exe`

- [ ] **Step 1: Write the scaffold test**
Create `friday-call/tests/test_scaffold.cjs` checking that `FridayCall.exe`, `package.json`, and `secrets.json` exist and have valid structure.

- [ ] **Step 2: Run test to verify failure**
Run: `node friday-call/tests/test_scaffold.cjs`
Expected: FAIL (files missing).

- [ ] **Step 3: Setup `friday-call` directory and copy Electron runtime**
Copy necessary runtime files (`ffmpeg.dll`, `icudtl.dat`, `resources.pak`, `*.pak`, `*.bin`, `locales/`, and rename `FRIDAY.exe` to `FridayCall.exe`).
Create `friday-call/package.json` and `friday-call/secrets.json`.

- [ ] **Step 4: Run test to verify success**
Run: `node friday-call/tests/test_scaffold.cjs`
Expected: PASS.

---

### Task 2: Implement Standalone `call_manager.cjs`

**Files:**
- Create: `friday-call/services/call_manager.cjs`
- Test: `friday-call/tests/test_call_manager.cjs`

**Interfaces:**
- Consumes: `secrets.json` (`callSignalingUrl`, `callTokenDesktop`)
- Produces: `DesktopCallManager` EventEmitter with methods `connect()`, `startCall()`, `acceptCall()`, `rejectCall()`, `endCall()`, and events `incoming-call`, `state-changed`, `presence-update`.

- [ ] **Step 1: Write unit test for `call_manager.cjs`**
Write `friday-call/tests/test_call_manager.cjs` testing initialization, state changes, and event emission.

- [ ] **Step 2: Run test to verify failure**
Run: `node friday-call/tests/test_call_manager.cjs`
Expected: FAIL.

- [ ] **Step 3: Implement `friday-call/services/call_manager.cjs`**
Port and optimize the call manager for the standalone app.

- [ ] **Step 4: Run test to verify success**
Run: `node friday-call/tests/test_call_manager.cjs`
Expected: PASS.

---

### Task 3: Build Main Process, Tray Daemon & Window Lifecycle

**Files:**
- Create: `friday-call/main.cjs`
- Create: `friday-call/preload.cjs`
- Test: `friday-call/tests/test_main_lifecycle.cjs`

**Interfaces:**
- Consumes: `friday-call/services/call_manager.cjs`
- Produces: System tray icon, auto-start registration (`app.setLoginItemSettings`), global shortcut `Ctrl+Alt+C`, 380x240 centered floating window.

- [ ] **Step 1: Write test for window placement calculations and IPC contracts**
Write `friday-call/tests/test_main_lifecycle.cjs` verifying window bounds and centering math.

- [ ] **Step 2: Run test to verify failure**
Run: `node friday-call/tests/test_main_lifecycle.cjs`
Expected: FAIL.

- [ ] **Step 3: Implement `friday-call/main.cjs` and `preload.cjs`**
Implement single instance lock, tray icon, context menu, window centering, auto-start, and IPC handlers (`call:start`, `call:accept`, `call:reject`, `call:end`, `call:mute`, `window:hide`).

- [ ] **Step 4: Run test to verify success**
Run: `node friday-call/tests/test_main_lifecycle.cjs`
Expected: PASS.

---

### Task 4: Build Glassy Floating Call UI

**Files:**
- Create: `friday-call/renderer/index.html`
- Create: `friday-call/renderer/style.css`
- Create: `friday-call/renderer/app.js`

**Interfaces:**
- Consumes: `window.fridayCall` from `preload.cjs`
- Produces: Frosted glassy UI card with three responsive states:
  1. Idle / Dialer (Home Online status, Call Home button, minimize)
  2. Incoming Call (pulsing avatar, Caller Name, Accept green glass, Decline red glass)
  3. Active Call (duration counter, animated audio waves, Mute, End Call)

- [ ] **Step 1: Create `friday-call/renderer/index.html`**
Write HTML structure with semantic sections for idle, ringing, and active states.

- [ ] **Step 2: Create `friday-call/renderer/style.css`**
Implement dark frosted glassmorphism (`backdrop-filter: blur(28px); background: rgba(15, 23, 42, 0.8)`), neon borders, pulsing ring animation, and glassy buttons.

- [ ] **Step 3: Create `friday-call/renderer/app.js`**
Implement WebRTC peer connection, microphone capture (`getUserMedia`), audio playback, UI state switcher, and call duration timer.

- [ ] **Step 4: Test UI rendering headlessly via Electron**
Launch `FridayCall.exe --test-ui` and verify clean load with no JavaScript errors.

---

### Task 5: Strip Call Subsystem from FRIDAY Desktop

**Files:**
- Modify: `resources/app/dist/index.html`
- Modify: `resources/app/electron/main.cjs`
- Modify: `resources/app/electron/preload.cjs`
- Test: `tests/test_friday_no_call.cjs`

**Interfaces:**
- Consumes: None (removal of call APIs)
- Produces: Clean FRIDAY Desktop without call widget, call IPC, or call voice commands.

- [ ] **Step 1: Write test verifying no call references remain in FRIDAY Desktop**
Create `tests/test_friday_no_call.cjs` that scans `resources/app/dist/index.html`, `main.cjs`, and `preload.cjs` for `#friday-bottomleft-call-widget`, `DesktopCallManager`, `friday:call-`, `call home`, `CALL_HOME`.

- [ ] **Step 2: Run test to verify it catches existing call code**
Run: `node tests/test_friday_no_call.cjs`
Expected: FAIL (call references detected).

- [ ] **Step 3: Remove call widget from `resources/app/dist/index.html`**
Delete `#friday-bottomleft-call-widget`, `#fcall-dock`, `#fcall-card` and calling script.

- [ ] **Step 4: Remove call manager and voice triggers from `resources/app/electron/main.cjs`**
Delete `DesktopCallManager` instance, `initCallManager()`, `friday:call-*` IPC handlers, and `call home`/`call mom` voice recognition grammar.

- [ ] **Step 5: Remove `friday.call` from `resources/app/electron/preload.cjs`**
Delete `call:` methods from `contextBridge`.

- [ ] **Step 6: Run test to verify clean decoupling**
Run: `node tests/test_friday_no_call.cjs`
Expected: PASS.

---

### Task 6: End-to-End Verification & Windows Startup Link

**Files:**
- Create: `friday-call/register_startup.bat` (and Windows shortcut)
- Test: Live verification with Android phone `6a617454`

- [ ] **Step 1: Create Windows startup shortcut**
Create shortcut in `shell:startup` pointing to `<repo-root>\friday-call\FridayCall.exe --hidden`.

- [ ] **Step 2: Launch `FridayCall.exe` in background**
Verify tray icon appears, signaling connection is established (`androidStatus: online`).

- [ ] **Step 3: Test incoming call from Android**
Trigger call from Xiaomi phone (`com.friday.calling`), verify centered floating window automatically pops up and rings.

- [ ] **Step 4: Test outgoing call from `FridayCall.exe`**
Press `Ctrl+Alt+C` or open dialer, click "Call Home", verify Android rings and call connects.

- [ ] **Step 5: Test independence**
Close/restart FRIDAY Desktop (`FRIDAY.exe`), verify `FridayCall.exe` remains running without interruption.
