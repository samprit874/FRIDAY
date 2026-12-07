# Friday Android Calling App Architecture Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Redesign Friday Android Calling app background persistence and incoming call resilience using the multi-process anchor, WorkManager JobScheduler watchdog, and sticky foreground service mechanics reverse-engineered from Link to Windows (com.microsoft.appmanager).

**Architecture:** Implement a 3-tier persistence model: (1) An isolated anchor service `FridayKeepAliveListenerService` in process `:watchdog` bound by Android System Server to survive "Clear All / Swipe from Recents", (2) A WorkManager-based `KeepAliveWorker` using OS JobScheduler to bypass Android 12+ `ForegroundServiceStartNotAllowedException`, and (3) An enhanced `BackgroundCallService` with companion device / connected device foreground types, immediate re-binding, exponential-backoff WebSocket keep-alive, and incoming call heads-up wake-locks.

**Tech Stack:** Android SDK (API 26-34), Java 17, Gradle 8.2.1, AndroidX WorkManager (v2.9.0), OkHttp 4.12.0 (WebSocket), Android NotificationManagerService, CompanionDeviceManager APIs.

**Spec:** Reverse engineering report of `D:\Downloads\enlace-a-windows-1-24082-214-0-canary.apk`.

## Global Constraints
- Target Android SDK 34, Min SDK 22.
- Must compile and assemble cleanly into `FRIDAY_Caller.apk` using `gradlew.bat assembleDebug`.
- No `ForegroundServiceStartNotAllowedException` crashes when swiped from Recent Apps.
- Android 14 foreground service types properly registered (`connectedDevice`, `remoteMessaging`, `microphone`, `dataSync`).
- Must operate on real phones even without Google Play Services (via native WebSocket signaling to Cloudflare Worker).

---

### Task 1: Add WorkManager Dependency to Gradle Build
**Files:**
- Modify: `<repo-root>\friday-android\android\app\build.gradle:40-45`
- Modify: `<repo-root>\friday-android\android\variables.gradle:10-16`

**Interfaces:**
- Consumes: Google Maven / AndroidX repositories
- Produces: `androidx.work:work-runtime` classes for WorkManager

- [ ] **Step 1: Add work-runtime version variable in variables.gradle**
- [ ] **Step 2: Add work-runtime dependency in app/build.gradle**
- [ ] **Step 3: Run `./gradlew.bat compileDebugJavaWithJavac` to verify dependency resolution**

---

### Task 2: Implement WorkManager Keep-Alive Worker (`KeepAliveWorker.java`)
**Files:**
- Create: `<repo-root>\friday-android\android\app\src\main\java\com\friday\calling\KeepAliveWorker.java`

**Interfaces:**
- Consumes: AndroidX `Worker`, `WorkerParameters`
- Produces: `KeepAliveWorker.schedulePeriodicWatchdog(Context)` and `KeepAliveWorker.enqueueImmediateRevival(Context)`

- [ ] **Step 1: Implement `KeepAliveWorker` extending `Worker`**
- [ ] **Step 2: Implement `doWork()` to check if `BackgroundCallService` is running and start it safely**
- [ ] **Step 3: Implement static helpers `schedulePeriodicWatchdog` (15 min interval) and `enqueueImmediateRevival` (Expedited OneTimeWorkRequest)**

---

### Task 3: Implement Isolated Process Anchor (`FridayKeepAliveListenerService.java`)
**Files:**
- Create: `<repo-root>\friday-android\android\app\src\main\java\com\friday\calling\FridayKeepAliveListenerService.java`

**Interfaces:**
- Consumes: `android.service.notification.NotificationListenerService`
- Produces: Multi-process system anchor in process `:watchdog` that restarts `BackgroundCallService` upon `onListenerConnected()` and calls `requestRebind()` on `onListenerDisconnected()`

- [ ] **Step 1: Create `FridayKeepAliveListenerService` extending `NotificationListenerService`**
- [ ] **Step 2: Implement `onListenerConnected()` to trigger `BackgroundCallService.startService(this)` and `KeepAliveWorker.enqueueImmediateRevival(this)`**
- [ ] **Step 3: Implement `onListenerDisconnected()` with `requestRebind()` logic mirrored from Link to Windows**

---

### Task 4: Upgrade `BackgroundCallService` & `BootReceiver`
**Files:**
- Modify: `<repo-root>\friday-android\android\app\src\main\java\com\friday\calling\BackgroundCallService.java`
- Modify: `<repo-root>\friday-android\android\app\src\main\java\com\friday\calling\BootReceiver.java`

**Interfaces:**
- Consumes: `KeepAliveWorker`, `FridayKeepAliveListenerService`
- Produces: Robust `onTaskRemoved()`, multi-tier `scheduleResurrection()`, and safe `startForeground()` with Android 14 `FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE | FOREGROUND_SERVICE_TYPE_DATA_SYNC`

- [ ] **Step 1: Update `onTaskRemoved()` and `scheduleResurrection()` to use WorkManager immediate revival + AlarmManager safe intent**
- [ ] **Step 2: Update `startForegroundNotification()` to use `FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE` and `REMOTE_MESSAGING`**
- [ ] **Step 3: Update `BootReceiver.java` to handle system boot and schedule periodic WorkManager watchdog**

---

### Task 5: Update `AndroidManifest.xml` with Multi-Process Components & Permissions
**Files:**
- Modify: `<repo-root>\friday-android\android\app\src\main\AndroidManifest.xml`

**Interfaces:**
- Consumes: `FridayKeepAliveListenerService`, `BackgroundCallService`, `KeepAliveWorker`
- Produces: Service declarations with `android:process=":watchdog"`, `BIND_NOTIFICATION_LISTENER_SERVICE`, companion device permissions

- [ ] **Step 1: Add companion device and connected device permissions**
- [ ] **Step 2: Register `FridayKeepAliveListenerService` in process `:watchdog`**
- [ ] **Step 3: Ensure `BackgroundCallService` has `stopWithTask="false"` and proper foreground service types**

---

### Task 6: Add Companion Device & Notification Access Helpers in `MainActivity.java`
**Files:**
- Modify: `<repo-root>\friday-android\android\app\src\main\java\com\friday\calling\MainActivity.java`

**Interfaces:**
- Consumes: Android Settings intent, CompanionDeviceManager
- Produces: User permission prompts for Notification Access and Battery Optimization exemption

- [ ] **Step 1: Add prompt helper for Notification Access (enables the `:watchdog` anchor)**
- [ ] **Step 2: Add Companion Device / auto-start guidance check**
- [ ] **Step 3: Initialize WorkManager periodic watchdog on app launch**

---

### Task 7: Build & Package Output APK
**Files:**
- Build output: `<repo-root>\friday-android\android\app\build\outputs\apk\debug\app-debug.apk`
- Destination: `<repo-root>\FRIDAY_Caller.apk` and `<repo-root>\friday-android\FRIDAY_Caller.apk`

- [ ] **Step 1: Run `./gradlew.bat assembleDebug` and verify exit code 0**
- [ ] **Step 2: Copy the resulting debug APK to `FRIDAY_Caller.apk`**
- [ ] **Step 3: Verify APK manifest and components with `aapt.exe dump badging`**
