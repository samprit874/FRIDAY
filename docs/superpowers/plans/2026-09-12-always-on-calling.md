# FRIDAY Always-On Background Calling & Native Incoming Call UI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build always-on native background calling persistence and incoming call UI for FRIDAY Caller on Android, keeping it online 24/7 with full-screen lockscreen display and heads-up banner controls.

**Architecture:** A native Android Foreground Service (`BackgroundCallService`) running `START_STICKY` with native OkHttp WebSocket maintains connectivity to the signaling server 24/7. Auto-starts on boot via `BootReceiver`. Incoming calls trigger `IncomingCallNotificationHelper` which launches `IncomingCallActivity` over lockscreen via `fullScreenIntent` with green/red buttons when locked, or a high-priority Heads-Up Notification banner with Answer/Decline buttons when unlocked.

**Tech Stack:** Android Java (SDK 34), OkHttp 4.12.0, AndroidX Core, Capacitor Android, WebRTC, Vanilla JS.

**Spec:** [docs/superpowers/specs/2026-09-12-always-on-calling-design.md](file:///d:/testing/FRIDAY/docs/superpowers/specs/2026-09-12-always-on-calling-design.md)

## Global Constraints
- Target Android SDK 34, minimum SDK 22.
- Must not terminate background listener when app is swiped away, minimized, or closed.
- Lockscreen calling screen must turn screen on and bypass keyguard without prompting for unlock.
- Unlocked calling notification must provide instant inline Answer/Decline without forcing app switch.
- All existing tests in `friday-android/test/` must continue to pass.

---

### Task 1: Android Dependencies & Manifest Permissions Configuration

**Files:**
- Modify: `friday-android/android/app/build.gradle`
- Modify: `friday-android/android/app/src/main/AndroidManifest.xml`
- Modify: `friday-android/test/calling_background.test.js`

**Interfaces:**
- Consumes: None
- Produces: Manifest permissions and service/receiver/activity component declarations required by later tasks.

- [ ] **Step 1: Write the failing test for new permissions and component declarations**

Add test cases in `friday-android/test/calling_background.test.js`:
```javascript
test('AndroidManifest.xml must declare always-on background services, receivers, and permissions', () => {
  const manifest = fs.readFileSync(manifestPath, 'utf8');
  assert.ok(manifest.includes('android.permission.RECEIVE_BOOT_COMPLETED'), 'Must have RECEIVE_BOOT_COMPLETED permission');
  assert.ok(manifest.includes('android.permission.USE_FULL_SCREEN_INTENT'), 'Must have USE_FULL_SCREEN_INTENT permission');
  assert.ok(manifest.includes('android.permission.VIBRATE'), 'Must have VIBRATE permission');
  assert.ok(manifest.includes('android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS'), 'Must have REQUEST_IGNORE_BATTERY_OPTIMIZATIONS permission');
  assert.ok(manifest.includes('BackgroundCallService'), 'Must declare BackgroundCallService in manifest');
  assert.ok(manifest.includes('BootReceiver'), 'Must declare BootReceiver in manifest');
  assert.ok(manifest.includes('CallActionReceiver'), 'Must declare CallActionReceiver in manifest');
  assert.ok(manifest.includes('IncomingCallActivity'), 'Must declare IncomingCallActivity in manifest');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test` in `friday-android`
Expected: FAIL with missing permissions or component declarations in `AndroidManifest.xml`.

- [ ] **Step 3: Update `build.gradle` and `AndroidManifest.xml`**

In `friday-android/android/app/build.gradle`, add OkHttp dependency:
```groovy
dependencies {
    // Existing dependencies...
    implementation "com.squareup.okhttp3:okhttp:4.12.0"
}
```

In `friday-android/android/app/src/main/AndroidManifest.xml`, declare permissions and components:
```xml
    <!-- Permissions -->
    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.RECORD_AUDIO" />
    <uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_MICROPHONE" />
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
    <uses-permission android:name="android.permission.WAKE_LOCK" />
    <uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />
    <uses-permission android:name="android.permission.USE_FULL_SCREEN_INTENT" />
    <uses-permission android:name="android.permission.VIBRATE" />
    <uses-permission android:name="android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS" />
```
And inside `<application>`:
```xml
        <service
            android:name=".BackgroundCallService"
            android:exported="false" />

        <activity
            android:name=".IncomingCallActivity"
            android:showWhenLocked="true"
            android:turnScreenOn="true"
            android:launchMode="singleTask"
            android:excludeFromRecents="true"
            android:theme="@style/Theme.AppCompat.NoActionBar"
            android:exported="false" />

        <receiver
            android:name=".BootReceiver"
            android:enabled="true"
            android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED" />
                <action android:name="android.intent.action.MY_PACKAGE_REPLACED" />
            </intent-filter>
        </receiver>

        <receiver
            android:name=".CallActionReceiver"
            android:exported="false" />
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test` in `friday-android`
Expected: PASS

---

### Task 2: Native Background Daemon (`BackgroundCallService.java`) & Boot Receiver

**Files:**
- Create: `friday-android/android/app/src/main/java/com/friday/calling/BackgroundCallService.java`
- Create: `friday-android/android/app/src/main/java/com/friday/calling/BootReceiver.java`
- Create: `friday-android/android/app/src/main/java/com/friday/calling/SignalingConfig.java`

**Interfaces:**
- Consumes: `SignalingConfig` (signaling URLs, tokens)
- Produces: `BackgroundCallService.startService(context)`, `BackgroundCallService.sendSignalingMessage(String)`

- [ ] **Step 1: Create `SignalingConfig.java`**

Create `friday-android/android/app/src/main/java/com/friday/calling/SignalingConfig.java`:
```java
package com.friday.calling;

public class SignalingConfig {
    public static final String SIGNALING_URL = "wss://friday-signaling-server.onrender.com/ws";
    public static final String COORDINATOR_URL = "https://your-coordinator.example.com/calling-endpoint";
    public static final String AUTH_TOKEN = "<android-auth-token>";
    public static final String DEVICE_ID = "android";
}
```

- [ ] **Step 2: Create `BackgroundCallService.java` with native OkHttp WebSocket**

Implement:
- `START_STICKY` service lifecycle.
- Low-priority persistent notification ("FRIDAY Caller Ready").
- OkHttp WebSocket client connecting to `SignalingConfig.SIGNALING_URL`.
- 25s ping/pong keepalives.
- Exponential backoff reconnect logic on disconnect.
- Parsing of `call_incoming` and `call_cancelled`.
- Static helper `sendEvent(String json)`.

- [ ] **Step 3: Create `BootReceiver.java`**

Implement:
- Listens for `Intent.ACTION_BOOT_COMPLETED` and `ACTION_MY_PACKAGE_REPLACED`.
- Starts `BackgroundCallService` via `ContextCompat.startForegroundService`.

- [ ] **Step 4: Verify syntax and compilation**

Run: `node --test test/*.test.js` in `friday-android`
Expected: PASS

---

### Task 3: Full-Screen Lockscreen UI (`IncomingCallActivity.java`) & Layout

**Files:**
- Create: `friday-android/android/app/src/main/res/layout/activity_incoming_call.xml`
- Create: `friday-android/android/app/src/main/res/drawable/btn_accept_circle.xml`
- Create: `friday-android/android/app/src/main/res/drawable/btn_decline_circle.xml`
- Create: `friday-android/android/app/src/main/java/com/friday/calling/IncomingCallActivity.java`

**Interfaces:**
- Consumes: `EXTRA_CALL_ID`, `EXTRA_CALLER_NAME` from intent
- Produces: Fullscreen window over lockscreen, buttons triggering Accept or Decline

- [ ] **Step 1: Create drawables for circular green and red buttons**

Create `btn_accept_circle.xml` (Green `#10B981` oval with ripple) and `btn_decline_circle.xml` (Red `#EF4444` oval with ripple).

- [ ] **Step 2: Create `activity_incoming_call.xml` layout**

Design layout with:
- Root dark background (`#0F172A`).
- Top caller text ("FRIDAY Voice Call").
- Center pulsing avatar / "Son is Calling...".
- Bottom horizontal layout with:
  - Red circular decline button with "DECLINE" label.
  - Green circular accept button with "ACCEPT" label.

- [ ] **Step 3: Create `IncomingCallActivity.java`**

Implement:
- Lockscreen wake flags:
  ```java
  if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
      setShowWhenLocked(true);
      setTurnScreenOn(true);
  }
  getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
          | WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD
          | WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
          | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
  ```
- Ringtones and vibrations playing continuously until user interacts or call cancelled.
- On Accept: Send `call_accepted` via `BackgroundCallService`, stop ringtone, launch `MainActivity` with `EXTRA_CALL_ID`, finish.
- On Decline: Send `call_rejected` via `BackgroundCallService`, stop ringtone, finish.
- Broadcast receiver inside activity to listen for `ACTION_CALL_CANCELLED` from caller to dismiss automatically.

---

### Task 4: Heads-Up Notification Banner & Action Receiver (`CallActionReceiver.java`)

**Files:**
- Create: `friday-android/android/app/src/main/java/com/friday/calling/IncomingCallNotificationHelper.java`
- Create: `friday-android/android/app/src/main/java/com/friday/calling/CallActionReceiver.java`

**Interfaces:**
- Consumes: `callId`, `callerName`
- Produces: `showIncomingCallNotification(context, callId, callerName)`, `cancelIncomingCallNotification(context)`

- [ ] **Step 1: Create `IncomingCallNotificationHelper.java`**

Implement:
- High-priority NotificationChannel `friday_incoming_calls` (`IMPORTANCE_HIGH`, sound, vibration).
- `PendingIntent` for `fullScreenIntent` pointing to `IncomingCallActivity`.
- `PendingIntent` for Action 1 (Green "Answer") pointing to `CallActionReceiver` with `ACTION_ANSWER`.
- `PendingIntent` for Action 2 (Red "Decline") pointing to `CallActionReceiver` with `ACTION_DECLINE`.
- Set priority `PRIORITY_MAX`, category `CATEGORY_CALL`, ongoing `true`.

- [ ] **Step 2: Create `CallActionReceiver.java`**

Implement:
- Handles `ACTION_ANSWER`:
  - Stops ringtone.
  - Cancels notification.
  - Sends `call_accepted` through `BackgroundCallService`.
  - Starts `CallForegroundService` (microphone).
  - Starts `MainActivity` with flags `FLAG_ACTIVITY_NEW_TASK | FLAG_ACTIVITY_SINGLE_TOP`.
- Handles `ACTION_DECLINE`:
  - Stops ringtone.
  - Cancels notification.
  - Sends `call_rejected` through `BackgroundCallService`.

- [ ] **Step 3: Hook helper into `BackgroundCallService.java`**

When `call_incoming` arrives in `BackgroundCallService`:
- Call `IncomingCallNotificationHelper.showIncomingCallNotification(this, callId, "Son")`.
When `call_cancelled` arrives:
- Call `IncomingCallNotificationHelper.cancelIncomingCallNotification(this)`.

---

### Task 5: Bridge & Frontend Integration (`AndroidCallBridge.java` & `calling.js`)

**Files:**
- Modify: `friday-android/android/app/src/main/java/com/friday/calling/MainActivity.java`
- Modify: `friday-android/android/app/src/main/java/com/friday/calling/AndroidCallBridge.java`
- Modify: `friday-android/www/js/calling.js`

**Interfaces:**
- Consumes: Native background service status and answered call intent
- Produces: JavaScript bridge methods `window.AndroidCallBridge.startBackgroundService()`

- [ ] **Step 1: Update `MainActivity.java`**

In `onCreate()`, trigger `BackgroundCallService` to ensure it is always alive:
```java
Intent bgIntent = new Intent(this, BackgroundCallService.class);
if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
    ContextCompat.startForegroundService(this, bgIntent);
} else {
    startService(bgIntent);
}
```
Also handle `onNewIntent` to catch calls answered from lockscreen or heads-up banner and trigger WebRTC connection immediately.

- [ ] **Step 2: Update `AndroidCallBridge.java`**

Add bridge methods:
```java
@JavascriptInterface
public void startBackgroundService() {
    Intent intent = new Intent(mContext, BackgroundCallService.class);
    ContextCompat.startForegroundService(mContext, intent);
}

@JavascriptInterface
public void requestBatteryOptimizationExemption() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
        intent.setData(Uri.parse("package:" + mContext.getPackageName()));
        mContext.startActivity(intent);
    }
}
```

- [ ] **Step 3: Update `www/js/calling.js`**

In `init()`:
- Call `window.AndroidCallBridge?.startBackgroundService?.()`.
- Listen for window events or parameters when launched directly into an accepted call.

- [ ] **Step 4: Run unit tests**

Run: `npm test` in `friday-android`
Expected: PASS (all tests pass).

---

### Task 6: Android Build & Artifact Verification

**Files:**
- Output: `friday-android/android/app/build/outputs/apk/debug/app-debug.apk`
- Target: `friday-android/FRIDAY_Caller.apk`

- [ ] **Step 1: Run Capacitor Sync**

Run: `npx cap sync android` in `friday-android`

- [ ] **Step 2: Compile Debug APK**

Run: `cd android && ./gradlew assembleDebug`
Expected: BUILD SUCCESSFUL

- [ ] **Step 3: Copy generated APK to root artifact**

Copy `friday-android/android/app/build/outputs/apk/debug/app-debug.apk` to `friday-android/FRIDAY_Caller.apk`.

- [ ] **Step 4: Final verification test run**

Run: `npm test` in `friday-android`
Expected: PASS (100% tests passing).
