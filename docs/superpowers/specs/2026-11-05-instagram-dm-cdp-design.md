# FRIDAY Upgrade: Personal Instagram DM Automation via Brave CDP

## Overview
This specification defines the architecture for enabling FRIDAY to read and send Instagram Direct Messages (DMs) on personal accounts on-demand, without requiring a Meta Business Manager account, enterprise verification, or paid cloud APIs.

FRIDAY will leverage the user's existing logged-in Brave Instagram PWA session using the Chrome DevTools Protocol (CDP) over a local loopback port (`127.0.0.1:9222`), with an automated fallback to native GUI automation.

---

## 1. Problem & Architecture Fit

### 1.1 The Challenge
- **Meta Graph API Restriction**: Meta restricts direct message APIs strictly to verified Business accounts or accounts converted to Professional/Creator mode linked with a Facebook Page and Meta Developer App.
- **Bot Detection on Headless Scraping**: Direct REST login (`instagram-private-api`) triggers immediate email/SMS 2FA checkpoints and temporary bans.

### 1.2 The Solution: Local CDP Session Attachment
- The user is already logged in to Instagram inside their Brave desktop browser / Brave PWA (`Brave._crx_akpamiohjfcnimfljfndmaldlcfphjmp`).
- By running Brave with `--remote-debugging-port=9222`, FRIDAY uses lightweight WebSocket calls (`ws`) to evaluate DOM commands inside the existing trusted session.
- **Zero Account Flags**: Traffic originates from the real desktop user profile, using genuine session cookies, TLS fingerprints, and hardware identity.
- **Zero Screen Hijacking**: CDP executes commands in background tabs without moving the user's physical mouse cursor or stealing keyboard focus.

---

## 2. Component Design

### 2.1 Instagram DM Service (`resources/app/services/instagram_dm_service.cjs`)
A dedicated service managing connection, tab discovery, and DOM operations.

#### Methods & Responsibilities:
1. `isPortOpen()`:
   - Performs a 200ms HTTP GET to `http://127.0.0.1:9222/json/version`.
   - Returns `true` if Brave's CDP port is listening.
2. `ensureSession()`:
   - Fetches open tabs from `http://127.0.0.1:9222/json`.
   - Finds an existing tab matching `instagram.com`.
   - If no Instagram tab is open, calls `PUT http://127.0.0.1:9222/json/new?https://www.instagram.com/direct/inbox/` to create a background tab.
   - Extracts the tab's `webSocketDebuggerUrl`.
3. `getRecentDms({ limit = 5 })`:
   - Connects to the tab via WebSocket (`ws`).
   - Sends CDP `Runtime.evaluate` to inspect Instagram's inbox thread list.
   - Extracts:
     - `username`: Sender/Chat title.
     - `snippet`: Last message preview.
     - `isUnread`: Presence of unread indicator badges.
     - `timestamp`: Thread activity time.
   - Returns structured JSON: `{ success: true, count: N, threads: [...] }`.
4. `sendDm(recipient, message)`:
   - Evaluates search/navigation to the recipient's direct thread.
   - Populates the message input container (`div[role="textbox"]` or `div[contenteditable="true"]`).
   - Dispatches Enter key event or clicks the Send button.
   - Verifies message appears in thread DOM before returning `{ success: true, recipient, message }`.
5. `fallbackGuiSend(recipient, message)`:
   - Fallback when port 9222 is disabled: Uses `app_launcher.cjs` to focus Instagram, then uses `FastWindow.exe` and `gui_automation_engine.cjs` to paste and submit.

---

### 2.2 App Launcher Flag Integration (`resources/app/services/app_launcher.cjs`)
- Update Brave / Instagram PWA launch arguments in `app_launcher.cjs`:
  - Ensure `--remote-debugging-port=9222` is appended when launching `brave.exe` or `chrome_proxy.exe`.
  - Ensures seamless availability whenever FRIDAY launches or interacts with the browser.

---

### 2.3 Task Sequence Engine Integration (`resources/app/services/task_sequence_engine.cjs`)
Register conversational natural language steps in `dispatchNativeStep`:
1. **Checking DMs**:
   - Matches: `^(?:check|read|get|view)\s+(?:my\s+)?(?:instagram\s+dms?|ig\s+dms?|insta\s+dms?|dms)$`
   - Calls `instagramDmService.getRecentDms()`.
   - Formats human-readable summary for FRIDAY's voice & chat output.
2. **Sending DMs**:
   - Matches: `^(?:send\s+)?(?:instagram\s+dm|ig\s+dm|insta\s+dm|dm)\s+(?:to\s+)?([^\s:]+)\s*[:\s]\s*(.+)$`
   - Calls `instagramDmService.sendDm(recipient, message)`.
   - Returns confirmation message.

---

## 3. Data Flow & Security

```
[User Voice / Chat Command]
            │
            ▼
[TaskSequenceEngine (dispatchNativeStep)]
            │
            ▼
[InstagramDmService]
      │
      ├─ 1. Check http://127.0.0.1:9222/json/version (CDP available?)
      │     ├─ Yes ──> Connect via WebSocket to Instagram tab
      │     │          └─ Evaluate DOM queries (Inbox / Send)
      │     └─ No  ──> Fallback: app_launcher + FastWindow GUI
      │
      ▼
[Structured Response to FRIDAY Voice / Chat]
```

- **Loopback Only**: Debugging port listens strictly on `127.0.0.1`. No external or remote network exposure.
- **Zero Credential Storage**: FRIDAY does not store Instagram usernames or passwords; authentication relies entirely on Brave's encrypted OS credential store.

---

## 4. Verification & Testing

1. **Unit Testing (`tests/instagram_dm_service.test.cjs`)**:
   - Test CDP HTTP discovery and JSON parsing.
   - Mock WebSocket server responding to CDP `Runtime.evaluate` calls.
   - Verify pattern matching for recipient extraction and message parsing.
2. **Task Sequence Dispatch Testing**:
   - Verify `dispatchNativeStep("check instagram dms")` returns structured message list.
   - Verify `dispatchNativeStep("send instagram dm to alice: Hello from Friday")` triggers correct parameters.
3. **Graceful Fallback Testing**:
   - Test behavior when port 9222 is closed (clean error or GUI fallback, zero unhandled rejections).

