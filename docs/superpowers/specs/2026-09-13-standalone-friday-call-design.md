# Standalone FRIDAY Call Subsystem Specification

- **Date:** 2026-09-13
- **Status:** Approved
- **Target Application:** `FridayCall.exe` (Standalone Desktop Calling App) & `FRIDAY.exe` (Core Desktop AI)

---

## 1. Overview & Objectives

Decouple the entire audio calling subsystem from the main FRIDAY Desktop application into an independent, standalone Windows application (`FridayCall.exe`).

### Key Objectives
1. **Full Decoupling:** Terminating, restarting, or updating FRIDAY Desktop will have zero impact on the calling system.
2. **Silent Background Daemon:** `FridayCall.exe` starts automatically on Windows boot/login in `--hidden` mode and sits quietly in the Windows system tray.
3. **Glassy Floating UI:** A small, centered rectangular floating window (380px x 240px) featuring modern frosted glassmorphism (`backdrop-filter: blur(28px)`), rounded corners, and glowing borders.
4. **Auto-Popup on Ringing:** When an incoming call arrives from Android, the window appears and gains focus automatically with accept/decline controls.
5. **Manual Trigger:** Outgoing calls or dialer view can be opened at any time via double-clicking the system tray icon or pressing `Ctrl+Alt+C`.
6. **FRIDAY Desktop Cleansing:** Remove all calling HTML, CSS, client-side scripts, IPC bridges, and voice recognition grammar (`call home`, `call mom`) from the main FRIDAY app.

---

## 2. Standalone Application Architecture (`friday-call/`)

### 2.1 File & Directory Structure
```
<repo-root>\friday-call\
â”œâ”€â”€ FridayCall.exe               # Dedicated Electron launcher executable
â”œâ”€â”€ resources\
â”‚   â””â”€â”€ app\
â”‚       â”œâ”€â”€ package.json         # Package configuration
â”‚       â”œâ”€â”€ main.cjs             # Main process: Tray, window lifecycle, auto-start, IPC
â”‚       â”œâ”€â”€ preload.cjs          # Context bridge exposing call API to renderer
â”‚       â”œâ”€â”€ call_manager.cjs     # WebSocket signaling and WebRTC state machine
â”‚       â”œâ”€â”€ secrets.json         # Signaling URL & authentication tokens
â”‚       â”œâ”€â”€ assets\
â”‚       â”‚   â”œâ”€â”€ icon.ico         # Tray and window icon
â”‚       â”‚   â””â”€â”€ ringtone.mp3     # Incoming call ringtone
â”‚       â””â”€â”€ renderer\
â”‚           â”œâ”€â”€ index.html       # Centered glassy floating card
â”‚           â”œâ”€â”€ style.css        # Frosted glassmorphic dark theme
â”‚           â””â”€â”€ app.js           # WebRTC audio stream & UI state management
```

### 2.2 Main Process Lifecycle (`main.cjs`)
- **Single Instance Lock:** Uses `app.requestSingleInstanceLock()`. Secondary launches focus the existing floating window.
- **Windows Boot Auto-Start:**
  ```javascript
  app.setLoginItemSettings({
    openAtLogin: true,
    path: process.execPath,
    args: ['--hidden']
  });
  ```
- **System Tray:**
  - Icon in notification area.
  - Left/Double click toggles the floating dialer window.
  - Context menu: "Open Dialer", "Presence: Online/Offline", "Toggle Auto-Start", "Exit".
- **Global Shortcut:** `CommandOrControl+Alt+C` toggles the floating dialer window.
- **Window Management:**
  - Dimensions: `width: 380, height: 240`.
  - Position: Computed to exact screen center using `screen.getPrimaryDisplay().workArea`.
  - Properties: `frame: false`, `transparent: true`, `alwaysOnTop: true`, `skipTaskbar: false`, `resizable: false`.
  - Auto-Show: Triggered whenever `call_manager` emits an incoming call or state transition.

### 2.3 Audio & Signaling Pipeline (`call_manager.cjs` & `app.js`)
- Connects to `wss://friday-signaling-server.onrender.com/ws` with token `<desktop-auth-token>`.
- Maintains heartbeat pings every 25s with exponential backoff auto-reconnect.
- Emits presence events: reports Android online/offline status to UI.
- WebRTC PeerConnection configured with standard STUN servers:
  ```javascript
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' }
  ]
  ```
- Captures microphone input (`navigator.mediaDevices.getUserMedia({ audio: true })`) and plays remote incoming audio through Web Audio / HTML5 audio tag.

---

## 3. UI Design Specifications

### 3.1 Visual Aesthetics
- **Card:** `background: rgba(15, 23, 42, 0.78); backdrop-filter: blur(28px) saturate(180%);`
- **Border:** `1px solid rgba(255, 255, 255, 0.12); border-radius: 20px; box-shadow: 0 20px 50px rgba(0, 0, 0, 0.6), 0 0 20px rgba(56, 189, 248, 0.15);`
- **Typography:** Modern clean sans-serif (Inter / system-ui), high contrast.

### 3.2 UI States
1. **Idle / Dialer:**
   - Status badge: `â— Home (Online/Offline)`.
   - "Call Home" prominent pill button with phone icon.
   - Close/Minimize to tray button.
2. **Incoming Call:**
   - Pulsing glowing avatar/wave ring.
   - Label: `Incoming Call: Xiaomi Phone`.
   - Dual actions: **Accept** (glowing emerald green glass) & **Decline** (glowing crimson red glass).
3. **Active Call:**
   - Call duration timer (`00:14`).
   - Animated live audio waveform visualizer.
   - Micro controls: **Mute Mic** toggle and **End Call** button.

---

## 4. FRIDAY Desktop Stripping Plan

Complete removal of all calling coupling from FRIDAY Desktop:
1. `resources/app/dist/index.html`:
   - Delete `#friday-bottomleft-call-widget`, `#fcall-dock`, `#fcall-card` elements and inline calling `<script>`.
2. `resources/app/electron/main.cjs`:
   - Remove `DesktopCallManager` require and initialization (`initCallManager()`).
   - Remove IPC handlers: `friday:call-start`, `friday:call-accept`, `friday:call-reject`, `friday:call-end`, `friday:call-status`.
   - Remove call event listeners forwarding call events to window.
   - Remove `call home` and `call mom` phrases from voice wake-word grammar and intent dispatcher.
3. `resources/app/electron/preload.cjs`:
   - Remove `friday.call` API exposure from `contextBridge`.

---

## 5. Verification Plan

1. **Compilation & Packaging:**
   - Verify `friday-call` directory structure and executable launch.
2. **Auto-Start & Tray Verification:**
   - Verify `--hidden` launches silently with tray icon visible.
   - Verify double-click or `Ctrl+Alt+C` centers the 380x240 floating window.
3. **Incoming Call Auto-Popup:**
   - Initiate call from Android app (`com.friday.calling`).
   - Verify floating glassy window instantly appears centered and ringing.
   - Verify Accept connects WebRTC two-way audio.
   - Verify Decline dismisses and notifies Android.
4. **Outgoing Call:**
   - Open dialer, click "Call Home", verify Android rings and call connects.
5. **Decoupling Verification:**
   - Terminate `FRIDAY.exe`.
   - Verify `FridayCall.exe` remains connected, active, and can send/receive calls.
   - Verify `FRIDAY.exe` has no call UI, no call errors in logs, and ignores calling voice triggers.
