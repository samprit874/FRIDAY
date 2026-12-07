# Multi-Device Call Management Plan: Laptop + Mom (Redmi) + GF (Realme 14x)

> **Goal:** Manage calls across 3 devices (Laptop, Mom's Xiaomi Redmi, GF's Realme 14x) using a single universal APK without any mobile UI changes, maintaining complete privacy so Mom never knows about GF.

---

## 1. Architecture & Design Summary
- **Universal Mobile APK**:
  - Automatically identifies whether it is on Mom's device or GF's device:
    - If `Build.MANUFACTURER` or `Build.MODEL` contains `realme` or `rmx` (case-insensitive) -> deviceId: `"android_gf"`.
    - Otherwise (Xiaomi, Redmi `220333QBI`, etc.) -> deviceId: `"android_mom"`.
  - Mobile UI remains 100% identical: "FRIDAY", "FRIDAY Calling", "Calling Home...".
  - Neither mobile phone receives any information, contact, or ringing events from the other.
- **Signaling Hub (`signaling_hub.js`)**:
  - Authenticates `desktop`, `android_mom`, and `android_gf`.
  - When `android_mom` calls -> only rings `desktop` (tagged `from: 'mom'`).
  - When `android_gf` calls -> only rings `desktop` (tagged `from: 'gf'`).
  - When `desktop` calls -> user specifies `target: 'mom'` or `target: 'gf'`, and only that target rings.
  - Media/Audio relay: forwards packets strictly between `desktop` and the active participant.
- **Desktop Caller (`friday-call`)**:
  - Independent presence dots for Mom and GF.
  - Buttons / select to call Mom or call GF.
  - Displays incoming caller identity: "Incoming: Mom" or "Incoming: GF".

---

## 2. File Changes & Responsibilities

| File Path | Responsibility |
| :--- | :--- |
| `friday-android/android/app/src/main/java/com/friday/calling/SignalingConfig.java` | Device ID dynamic detection logic (`getDeviceId(context)`). |
| `friday-android/android/app/src/main/java/com/friday/calling/BackgroundCallService.java` | Authenticate with dynamic device ID. |
| `friday-android/android/app/src/main/java/com/friday/calling/MainActivity.java` | Inject detected device ID into WebView so frontend uses matching ID. |
| `friday-android/www/js/calling.js` | Use injected `window.FRIDAY_DEVICE_ID` for frontend WebSocket auth. |
| `signaling-server/cloudflare-worker/src/signaling_hub.js` | 3-way routing logic, presence tracking, and isolated call relay. |
| `friday-call/resources/app/services/call_manager.cjs` | Desktop client multi-target calling and caller tagging. |
| `friday-call/resources/app/renderer/index.html` & `app.js` | Desktop UI controls for choosing call target and displaying caller. |

---

## 3. Tasks Breakdown

### Task 1: Android Client Dynamic Device Identification
- **Files**:
  - `friday-android/android/app/src/main/java/com/friday/calling/SignalingConfig.java`
  - `friday-android/android/app/src/main/java/com/friday/calling/BackgroundCallService.java`
  - `friday-android/android/app/src/main/java/com/friday/calling/MainActivity.java`
  - `friday-android/www/js/calling.js`
- **Actions**:
  1. In `SignalingConfig.java`, implement `getDeviceId(Context context)`:
     ```java
     public static String getDeviceId(Context context) {
         String manufacturer = Build.MANUFACTURER != null ? Build.MANUFACTURER.toLowerCase() : "";
         String model = Build.MODEL != null ? Build.MODEL.toLowerCase() : "";
         String brand = Build.BRAND != null ? Build.BRAND.toLowerCase() : "";
         if (manufacturer.contains("realme") || model.contains("realme") || brand.contains("realme") || model.contains("rmx")) {
             return "android_gf";
         }
         return "android_mom";
     }
     ```
  2. In `BackgroundCallService.java`, use `SignalingConfig.getDeviceId(this)` when constructing the `{type: "auth", deviceId: ...}` payload.
  3. In `MainActivity.java`, evaluate `window.FRIDAY_DEVICE_ID = '...'` in WebView `onPageReady` and `configureWebView`.
  4. In `calling.js`, use `window.FRIDAY_DEVICE_ID || 'android_mom'`.
- **Verification**:
  - Run verification script checking that on connected Xiaomi device (`220333QBI`), `getDeviceId()` returns `"android_mom"`.
  - Simulate Realme model strings in unit test and verify `"android_gf"`.

### Task 2: Signaling Hub Multi-Device Routing & Isolation
- **Files**:
  - `signaling-server/cloudflare-worker/src/signaling_hub.js`
- **Actions**:
  1. Add accepted device IDs: `desktop`, `android_mom`, `android_gf` (and legacy `android` aliased to `android_mom`).
  2. Track separate presence: `desktopStatus`, `momStatus`, `gfStatus`.
  3. Update `handleRelayMessage`:
     - From `android_mom`: target is `desktop`, payload tagged `caller: "mom"`.
     - From `android_gf`: target is `desktop`, payload tagged `caller: "gf"`.
     - From `desktop`: target resolved from `data.target` (`'gf'` -> `android_gf`, default `'mom'` -> `android_mom`).
     - WebRTC offer/answer/candidates: route between `desktop` and the specific active peer socket.
- **Verification**:
  - Run Node.js simulated 3-client test:
    - Connect Desktop + Mom + GF.
    - Mom calls -> verify only Desktop receives `call_incoming`.
    - GF calls -> verify only Desktop receives `call_incoming`.
    - Desktop calls GF -> verify only GF receives `call_incoming` (Mom receives 0 packets).
    - Desktop calls Mom -> verify only Mom receives `call_incoming` (GF receives 0 packets).

### Task 3: Desktop Caller UI & Target Selection
- **Files**:
  - `friday-call/resources/app/services/call_manager.cjs`
  - `friday-call/resources/app/renderer/index.html`
  - `friday-call/resources/app/renderer/app.js`
- **Actions**:
  1. In `call_manager.cjs`, accept target in `startCall(target = 'mom')` and pass `target` in `call_request`.
  2. Parse incoming `caller` tag in `call_incoming` (`"Mom"` vs `"GF"`).
  3. In `index.html` & `app.js`, add target selector (e.g. "Mom" / "GF") and show online dot for each.
  4. When incoming call rings, display "Mom is calling..." or "GF is calling...".
- **Verification**:
  - Run automated test simulating incoming and outgoing flows.

### Task 4: Build, Deploy & Live Verification
- **Actions**:
  1. Deploy Cloudflare Worker signaling hub (`npm run deploy` / wrangler).
  2. Rebuild Android debug APK with Gradle.
  3. Install APK on connected Xiaomi device.
  4. Verify Xiaomi connects to signaling hub as `android_mom`.
  5. Verify desktop caller registers and routes calls properly.
