# Wireless Auto-Update Architecture Ideas

### Answer: Yes, 100% possible.

Because FRIDAY uses **Capacitor (Android)** and **Electron (Desktop)**, you have two tiers of wireless updates:
1. **Web Code (HTML/CSS/JS)**: Can update **silently and instantly over the air** without reinstalling the APK.
2. **Native Code (Java/APK)**: Can auto-download in the background and prompt a 1-tap install.

---

### Top 4 Architectures for Wireless Auto-Updates

#### 1. Capgo Live Updates (Recommended for Android UI/Signaling Logic)
* **How it works**: Open-source OTA (Over-The-Air) update plugin built specifically for Capacitor.
* **Workflow**: Run `capgo deploy` or git push -> Cloudflare/Capgo hosts the bundle -> Mom's phone silently downloads the JS/CSS on startup and reloads. 
* **User impact**: Zero taps for Mom. No APK reinstallation needed for UI or WebRTC logic changes.

#### 2. Cloudflare Worker + In-App APK Downloader (Simplest Full-App Updater)
* **How it works**: 
  1. Store `latest-version.json` and `FRIDAY_Caller.apk` on Cloudflare R2 or Worker.
  2. When the Android app launches, it checks `https://friday-signaling.../latest-version.json`.
  3. If version code is higher, Android downloads the APK to `/Download` and automatically opens the Android Package Installer prompt: *"Update FRIDAY?" -> Tap Install*.

#### 3. GitHub Actions CI/CD Pipeline (`git push` -> Build)
* **How it works**:
  1. You type `git push origin main`.
  2. A GitHub Action automatically runs `gradlew assembleDebug` in the cloud.
  3. It uploads `FRIDAY_Caller.apk` to a GitHub Release with an incremented version tag (e.g. `v1.2.0`).
  4. Both phone and desktop detect the new GitHub release URL and fetch the update.

#### 4. Electron Auto-Updater (For Desktop Caller)
* **How it works**: Uses standard `electron-updater`.
* **Workflow**: When `Caller.exe` opens, it queries GitHub Releases. If an update exists, it downloads in the background and applies on restart.

---

### Next Action (Under 2 Minutes)
Choose which auto-update pipeline you want to implement first:
* **Reply 1**: **In-App APK Updater** (App checks Cloudflare on launch and auto-downloads the newest APK with 1 tap).
* **Reply 2**: **Capgo Live OTA** (Silent instant background JS updates without touching APK).
