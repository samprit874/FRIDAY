# Implementation Plan: Automated Startup Briefing

Implement a modular `StartupBriefingService` that aggregates Weather, WhatsApp, Gmail, Discord, and Chatpata News into an automated conversational morning/startup briefing spoken on launch.

## Proposed Changes

### 1. `resources/app/services/startup_briefing_service.cjs`
- Modular service class `StartupBriefingService`
- `fetchWeather()`: Queries Open-Meteo for Local City / local coordinates (lat: 25.6198, lon: 88.1256), returns friendly temperature and weather condition.
- `fetchWhatsAppDigest()`: Calls `WhatsAppService.getRecentMessages()`, formats unread message summary.
- `fetchEmailDigest()`: Reads unread emails via IMAP/Gmail credentials if configured in `secrets.json` or settings.
- `fetchDiscordDigest()`: Reads recent mentions/unread channel messages from `discord_bridge.cjs`.
- `fetchChatpataNews()`: Fetches top 2-3 trending Bollywood/Tech/India stories via reliable news RSS (e.g. NDTV / Google News RSS) with graceful offline fallback.
- `generateBriefingScript()`: Assembles an engaging, friendly conversational script tailored for Sam.
- `hasDeliveredToday()` / `markDelivered()`: Avoids duplicate auto-briefings on every quick reconnect.

### 2. `resources/app/services/task_sequence_engine.cjs`
- Add command matcher: `/^(?:morning\s+briefing|startup\s+briefing|daily\s+briefing|give\s+me\s+(?:my\s+)?briefing|brief\s+me)$/i`
- Dispatches action `get_startup_briefing`.

### 3. `resources/app/dist/server.cjs`
- Register `getStartupBriefing` tool function in Gemini Live tools.
- On active session establishment (line 10927), trigger the automatic startup briefing if not already delivered in the current launch session.

### 4. Tests
- `tests/startup_briefing.test.cjs`: Unit tests with mock components covering weather parsing, whatsapp digest integration, news parsing, script formatting, and error tolerance.

## Verification Plan
- `node --test tests/startup_briefing.test.cjs`
- Full regression: `node --test tests/instagram_dm_service.test.cjs tests/instagram_launch.test.cjs tests/whatsapp_service.test.cjs tests/whatsapp_dispatch.test.cjs tests/startup_briefing.test.cjs`
- Live dry-run of briefing output.

