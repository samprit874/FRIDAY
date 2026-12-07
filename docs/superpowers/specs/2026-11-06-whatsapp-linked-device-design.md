# FRIDAY Upgrade: WhatsApp Linked Device Daemon via Baileys

## Overview
This specification details the architecture for integrating WhatsApp messaging into FRIDAY for personal accounts using the WhatsApp Web multi-device WebSocket protocol (`@whiskeysockets/baileys`).

This provides autonomous 24/7 background operation: FRIDAY functions as a linked secondary device (like WhatsApp Desktop/Web) paired once via phone QR code scan, without requiring a Meta Business account, third-party phone proxies, or active browser windows.

---

## 1. Problem & Architecture Fit

### 1.1 The Challenge
- **Meta Cloud API Limitations**: The official WhatsApp Business Platform API requires Meta Business verification, a dedicated unlinked phone number, and charges per conversation. Personal numbers cannot be used with official Cloud APIs.
- **Browser Automation Overhead**: Running WhatsApp Web in a browser tab consumes 400MB+ of RAM and requires browser rendering and DOM parsing.

### 1.2 The Solution: Headless Linked Device Protocol
- Uses `@whiskeysockets/baileys` to communicate directly with WhatsApp's multi-device WebSocket servers.
- Stores encrypted session keys locally in `resources/app/data/whatsapp_auth/` using `useMultiFileAuthState`.
- Initial pairing: FRIDAY generates a QR code (rendered using the existing `qrcode` dependency to console and saved as `resources/app/data/whatsapp_qr.png`).
- Subsequent boots: Connects silently in ~1.5s in the background with zero user interaction.
- RAM footprint: ~40MB (10x lighter than browser automation).

---

## 2. Component Design

### 2.1 WhatsApp Service (`resources/app/services/whatsapp_service.cjs`)
A singleton daemon managing socket connection, authentication state, message caching, and transmission.

#### Key Methods & Responsibilities:
1. `init()`:
   - Loads auth keys from `resources/app/data/whatsapp_auth/`.
   - Initializes `makeWASocket` with silent pino logger.
   - Handles `connection.update`:
     - `qr`: Generates QR code image / terminal ASCII string for initial phone pairing.
     - `connection === 'open'`: Marks status as `connected`, clears pending QR.
     - `connection === 'close'`: Automatically handles reconnects unless logged out.
2. `getStatus()`:
   - Returns `{ status: 'connected' | 'pairing_required' | 'disconnected', userJid, hasQr }`.
3. `getRecentMessages({ limit = 5, unreadOnly = false })`:
   - Returns cached recent chat summaries `{ success: true, count: N, messages: [...] }`.
   - Extracts sender name, message snippet, timestamp, and unread count.
4. `sendMessage(recipient, text)`:
   - Resolves `recipient` (either raw phone number e.g. `919876543210` or fuzzy matching contact/chat title).
   - Calls `socket.sendMessage(targetJid, { text })`.
   - Returns `{ success: true, recipient: targetJid, text, timestamp }`.
5. `disconnect()`:
   - Gracefully closes WebSocket session.

---

### 2.2 Task Sequence Engine Integration (`resources/app/services/task_sequence_engine.cjs`)
Register conversational natural language steps in `dispatchNativeStep`:
1. **Link / Pair WhatsApp**:
   - Matches: `^(?:link|pair|connect)\s+whatsapp$` or `^(?:show\s+)?whatsapp\s+qr(?:code)?$`
   - Returns QR status and file path `resources/app/data/whatsapp_qr.png` for display.
2. **Checking WhatsApp Messages**:
   - Matches: `^(?:check|read|get|view)\s+(?:my\s+)?whatsapp\s+(?:messages?|dms?|chats?)$`
   - Calls `whatsappService.getRecentMessages()`.
   - Returns human-friendly text for voice/chat synthesis.
3. **Sending WhatsApp Messages**:
   - Matches: `^(?:send\s+)?whatsapp\s+(?:message|dm)\s+(?:to\s+)?([^\s:]+)\s*[:\s]\s*(.+)$`
   - Calls `whatsappService.sendMessage(recipient, message)`.
   - Returns confirmation.

---

## 3. Disconnection & Auto-Reconnection Strategy

### 3.1 Persistent Authentication State
- Session keys are stored on disk in `resources/app/data/whatsapp_auth/` using `useMultiFileAuthState`.
- Once paired, credentials persist across computer restarts and app reloads. Re-scanning the QR code is **never** required for routine restarts or network drops.

### 3.2 Handling Disconnect Events
- **Temporary Network Drops / Laptop Sleep**:
  - `connection.update` reports `connection === 'close'`.
  - Service inspects `lastDisconnect.error?.output?.statusCode`.
  - If `statusCode !== DisconnectReason.loggedOut` (401), automatically triggers reconnect loop with exponential backoff (3s -> 6s -> 12s -> max 30s).
- **Server Token Rotation (`DisconnectReason.restartRequired`)**:
  - Caught immediately; triggers an instant in-process restart without backoff delay.
- **Manual Phone Logout (`DisconnectReason.loggedOut`)**:
  - Only when explicitly unlinked from WhatsApp mobile app (*Linked Devices* -> *Log Out*).
  - Wipes `resources/app/data/whatsapp_auth/`, sets status to `pairing_required`, and awaits next `"link whatsapp"` command to generate a fresh QR code.

---

## 4. Data Flow

```
[User Command: "send whatsapp message to Alex: Running 5 mins late"]
            │
            ▼
[TaskSequenceEngine (dispatchNativeStep)]
            │
            ▼
[WhatsAppService (whatsapp_service.cjs)]
      │
      ├─ 1. Check socket state (connected?)
      │     ├─ Yes ──> Resolve JID (e.g. 123456789@s.whatsapp.net)
      │     │          └─ socket.sendMessage() via WebSocket
      │     │          └─ Return success
      │     └─ No  ──> Check if pairing required (return QR instructions)
      │
      ▼
[Spoken / Text Confirmation in FRIDAY]
```

---

## 4. Security & Persistence

- **Credential Isolation**: Session keys reside strictly on the local machine in `resources/app/data/whatsapp_auth/`, excluded from git via `.gitignore`.
- **No Cloud Middleman**: Direct peer-to-peer end-to-end encrypted connection between FRIDAY and WhatsApp's official infrastructure.
- **Zero Enterprise Costs**: Personal number usage at 100% free tier.

---

## 5. Verification & Testing

1. **Unit Testing (`tests/whatsapp_service.test.cjs`)**:
   - Test socket initialization, state transitions (`open`, `connecting`, `close`), and error boundaries.
   - Mock Baileys socket with simulated incoming messages (`messages.upsert`) and mock `sendMessage`.
   - Verify phone number formatting and JID resolution (`1234567890` -> `1234567890@s.whatsapp.net`).
2. **Task Sequence Dispatch Testing (`tests/whatsapp_dispatch.test.cjs`)**:
   - Test command recognition for check messages, send message, and link QR.
   - Verify compound command compatibility (e.g. `"open spotify and check whatsapp messages"`).

