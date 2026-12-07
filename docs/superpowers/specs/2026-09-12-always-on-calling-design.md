# FRIDAY Always-On Background Calling & Native Incoming Call UI Design Spec

- **Date**: 2026-09-12
- **Scope**: `friday-android` (Android native layer + Web layer)
- **Status**: Approved for Planning

---

## 1. Overview & Problem Statement

Currently, `FRIDAY Calling` functions when `MainActivity` is open or actively foregrounded. If the user swipes away the app, locks their phone, or browses other apps, Android's OS terminates the WebView process or suspends timers and network sockets. Incoming voice calls from the son/desktop fail to alert the user.

### Goals
1. **Always-On System Binding**: Keep the calling client connected to the FRIDAY signaling server 24/7 in the background, regardless of whether the app is open, minimized, or closed.
2. **Auto-Start on Boot**: Automatically resume the background calling listener on device restart without requiring manual app opening.
3. **Full-Screen Incoming Call UI (Locked Phone)**: Turn on the screen when locked, bypass lockscreen via `setShowWhenLocked(true)` and `setTurnScreenOn(true)`, and display a dedicated high-contrast full-screen UI with green (Accept) and red (Decline) buttons.
4. **Heads-Up Notification Banner (Unlocked / In Other Apps)**: Display a non-intrusive floating heads-up banner at the top of the screen with inline Green ("Answer") and Red ("Decline") action buttons when surfing other apps.
5. **Clean Media Transition**: Hand off accepted calls smoothly to WebRTC voice streaming and active call management.

---

## 2. System Architecture & Components

```
+----------------------------------------------------------------------------+
|                             Android OS                                     |
|  [BootReceiver] -> Triggers -> [BackgroundCallService] (START_STICKY)      |
+----------------------------------------------------------------------------+
                                        |
               Holds Native OkHttp WebSocket Connection 24/7
                                        |
                                        v
                    [FRIDAY Signaling Server / Cloudflare]
                                        |
                     Receives `call_incoming` Event
                                        |
               +------------------------+------------------------+
               |                                                 |
      Screen Locked / Off                               Screen Unlocked
               |                                                 |
               v                                                 v
    [fullScreenIntent]                               [Heads-Up Notification]
  IncomingCallActivity                              Inline Buttons:
  - Big Pulsing Avatar                              - [Answer] (Green)
  - [Accept] (Green Button)                         - [Decline] (Red)
  - [Decline] (Red Button)                                       |
               |                                                 |
               +------------------------+------------------------+
                                        |
                               User Action
                                        |
                 +----------------------+----------------------+
                 |                                             |
            User Declines                                 User Answers
                 |                                             |
                 v                                             v
  - Send `call_rejected`                         - Send `call_accepted`
  - Stop Ringtone/Vibrate                        - Stop Ringtone/Vibrate
  - Dismiss Notification                         - Dismiss Notification
  - Close Activity                               - Start CallForegroundService (Audio)
                                                 - Bring up MainActivity / WebRTC
```

### Component Details

#### 1. `BackgroundCallService.java`
- Persistent Android Foreground Service (`START_STICKY`).
- Maintained in background with an ongoing low-priority channel (`IMPORTANCE_LOW` / `MIN`) so the Android OS low-memory killer does not kill it.
- Establishes and manages a native `OkHttp` WebSocket client connection to the signaling server (`wss://...`).
- Handles ping/pong keepalives every 25 seconds to preserve cellular NAT and Cloudflare tunnels.
- Broadcasts presence and parses incoming signaling events (`call_incoming`, `call_cancelled`).

#### 2. `BootReceiver.java`
- Registered for `android.intent.action.BOOT_COMPLETED` and `android.intent.action.MY_PACKAGE_REPLACED`.
- Starts `BackgroundCallService` automatically on system startup.

#### 3. `NetworkChangeReceiver.java`
- Listens to connectivity changes (`android.net.conn.CONNECTIVITY_CHANGE`).
- Signals `BackgroundCallService` to reconnect immediately whenever the device switches between Wi-Fi and 4G/5G mobile data.

#### 4. `IncomingCallActivity.java`
- Standalone Native Activity launched by `fullScreenIntent` when the phone is locked.
- Window attributes:
  - `setShowWhenLocked(true)` & `setTurnScreenOn(true)` (Android 8+)
  - `FLAG_KEEP_SCREEN_ON`, `FLAG_DISMISS_KEYGUARD`
- UI Elements:
  - Caller name ("Son") & status ("FRIDAY Voice Call").
  - Large circular green button for Accept (`#10B981`).
  - Large circular red button for Decline (`#EF4444`).
- Loops system ringtone (`RingtoneManager.TYPE_RINGTONE`) and vibration pattern.

#### 5. `CallActionReceiver.java`
- `BroadcastReceiver` receiving intent actions from the Heads-Up notification buttons (`ACTION_ANSWER_CALL` and `ACTION_DECLINE_CALL`).
- Allows answering or declining directly without forcing the user to switch apps unless they answer.

#### 6. `CallForegroundService.java` (Active Call Phase)
- Switches foreground service type to `microphone` once call is accepted.
- Holds audio focus, wake lock, and keeps WebView timers active during the active call.

---

## 3. UI/UX Specifications

### A. Locked Phone (Full-Screen View)
- Dark immersive theme (`#0F172A` background).
- Top: FRIDAY logo / Caller title ("Incoming Call from Son").
- Center: Large pulsing avatar with ripple animation.
- Bottom:
  - Left/Bottom: Large Red Button (`64dp` x `64dp` circle, icon ✕, labeled "Decline").
  - Right/Bottom: Large Green Button (`64dp` x `64dp` circle, icon 📞, labeled "Accept").
  - Single tap or slide action to avoid accidental pockets triggers.

### B. Unlocked Phone / In Another App (Heads-Up Banner)
- High-priority notification banner (`NotificationManager.IMPORTANCE_HIGH`).
- Title: "FRIDAY Incoming Call"
- Text: "Son is calling..."
- Action 1: Green icon / text `Answer` (launches `CallActionReceiver` with `ACTION_ANSWER_CALL`).
- Action 2: Red icon / text `Decline` (launches `CallActionReceiver` with `ACTION_DECLINE_CALL`).

---

## 4. Android Manifest Permissions & Configuration

```xml
<!-- Background & Persistence -->
<uses-permission android:name="android.permission.INTERNET" />
<uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
<uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />
<uses-permission android:name="android.permission.WAKE_LOCK" />
<uses-permission android:name="android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS" />

<!-- Calling & Notifications -->
<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
<uses-permission android:name="android.permission.FOREGROUND_SERVICE_MICROPHONE" />
<uses-permission android:name="android.permission.FOREGROUND_SERVICE_SPECIAL_USE" />
<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
<uses-permission android:name="android.permission.USE_FULL_SCREEN_INTENT" />
<uses-permission android:name="android.permission.VIBRATE" />

<!-- Audio -->
<uses-permission android:name="android.permission.RECORD_AUDIO" />
<uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />
```

---

## 5. State Machine & Edge Cases

| Current State | Event | Next State | Action |
|---|---|---|---|
| `IDLE` | App booted / restarted | `ONLINE_LISTENING` | `BackgroundCallService` connects WebSocket |
| `ONLINE_LISTENING` | `call_incoming` received | `RINGING` | Start ringtone/vibrator. If locked: show `IncomingCallActivity`. If unlocked: show Heads-Up banner |
| `RINGING` | User taps Decline | `ONLINE_LISTENING` | Stop ringtone, dismiss notification, send `call_rejected` |
| `RINGING` | Caller cancels (`call_cancelled`) | `ONLINE_LISTENING` | Stop ringtone, dismiss notification, finish activity |
| `RINGING` | User taps Accept | `IN_CALL` | Stop ringtone, send `call_accepted`, start `CallForegroundService`, open `MainActivity` WebRTC |
| `IN_CALL` | Call ended | `ONLINE_LISTENING` | Release audio focus, stop `CallForegroundService`, reset to listener |
| `ONLINE_LISTENING` | Network drops | `RECONNECTING` | Retry with exponential backoff (1s, 2s, 5s) |

---

## 6. Verification Plan

### Automated Tests
1. `test/calling_background.test.js`:
   - Verify `AndroidManifest.xml` declares `RECEIVE_BOOT_COMPLETED`, `USE_FULL_SCREEN_INTENT`, `VIBRATE`.
   - Verify `BackgroundCallService`, `IncomingCallActivity`, `BootReceiver`, `CallActionReceiver` are declared.
2. `test/calling_logic.test.js`:
   - Verify signaling events (`call_incoming`, `call_accepted`, `call_rejected`, `call_cancelled`) trigger corresponding state transitions.

### Build Verification
- Compile native Android debug build:
  ```bash
  cd friday-android/android && ./gradlew assembleDebug
  ```
- Verify APK generates without compilation or resource errors in `friday-android/android/app/build/outputs/apk/debug/app-debug.apk`.
