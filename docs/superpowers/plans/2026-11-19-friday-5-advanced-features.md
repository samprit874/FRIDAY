# Friday 5 Advanced Features Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement 5 advanced intelligence and desktop integration upgrades for Friday: Proactive Notification Triage, Offline Local Command Fallback, Antigravity IDE/Terminal Bridge, Multi-Monitor Cursor Radar, and Contextual Mood/Work Pace Engine.

**Architecture:** Modular CommonJS services in `resources/app/services/` with clean functional interfaces, integrated into `server.cjs` and tested via dedicated Node.js test suites.

**Tech Stack:** Node.js v24, Electron, WinRT/PowerShell, WebSockets (`ws`), `node:test`, `node:assert`.

**Spec:** [docs/superpowers/specs/2026-11-19-friday-advanced-features.md](file:///d:/testing/FRIDAY/docs/superpowers/specs/2026-11-19-friday-advanced-features.md)

## Global Constraints
- Node.js v24 CommonJS (`.cjs` or `.js` in CommonJS root).
- Zero external native C++ compilation dependencies (pure Node.js / built-in modules / existing dependencies).
- ADHD-friendly output style and strict test verification for every task.
- 100% test passing across all test suites.

---

### Task 1: Proactive Windows Notification Triage Service
**Files:**
- Create: `resources/app/services/notification_monitor.cjs`
- Test: `tests/notification_monitor.test.cjs`

- [x] **Step 1: Write the failing test** (`tests/notification_monitor.test.cjs`)
- [x] **Step 2: Run test to verify it fails** (FAIL with `MODULE_NOT_FOUND`)
- [x] **Step 3: Implement `notification_monitor.cjs`** (Priority classifier, deduplication queue, voice alert briefing generator)
- [x] **Step 4: Run test to verify it passes** (PASS 5/5 tests)
- [x] **Step 5: Integrate into `server.cjs`** (`/api/notifications` routes)

---

### Task 2: Offline Local Voice & Command Fallback
**Files:**
- Create: `resources/app/services/local_command_engine.cjs`
- Test: `tests/local_command_engine.test.cjs`

- [x] **Step 1: Write the failing test** (`tests/local_command_engine.test.cjs`)
- [x] **Step 2: Run test to verify it fails** (FAIL with `MODULE_NOT_FOUND`)
- [x] **Step 3: Implement `local_command_engine.cjs`** (Volume, media keys, app launch, window commands, lock workstation)
- [x] **Step 4: Run test to verify it passes** (PASS 4/4 tests)
- [x] **Step 5: Integrate with `server.cjs`** (`/api/offline/execute` route)

---

### Task 3: Antigravity IDE & Terminal Dev Bridge
**Files:**
- Create: `resources/app/services/dev_bridge.cjs`
- Test: `tests/dev_bridge.test.cjs`

- [x] **Step 1: Write the failing test** (`tests/dev_bridge.test.cjs`)
- [x] **Step 2: Run test to verify it fails** (FAIL with `MODULE_NOT_FOUND`)
- [x] **Step 3: Implement `dev_bridge.cjs`** (Terminal stderr parsing, stack trace line extraction, voice summary generator, WS server)
- [x] **Step 4: Run test to verify it passes** (PASS 4/4 tests)
- [x] **Step 5: Integrate into `server.cjs`** (Antigravity memory definition and app aliases verified in `tests/antigravity_launch.test.cjs`)

---

### Task 4: Multi-Monitor Geometry & Active Cursor Radar
**Files:**
- Create: `resources/app/services/screen_radar.cjs`
- Test: `tests/screen_radar.test.cjs`
- Modify: `resources/app/dist/server.cjs`

- [x] **Step 1: Write the failing test** (`tests/screen_radar.test.cjs`)
- [x] **Step 2: Run test to verify it fails** (FAIL with `MODULE_NOT_FOUND`)
- [x] **Step 3: Implement `screen_radar.cjs`** (Display point boundary matching, nearest rect clamping, normalized coordinates, hysteresis debounce)
- [x] **Step 4: Run test to verify it passes** (PASS 5/5 tests)
- [x] **Step 5: Connect to `server.cjs`** (`defaultScreenRadar` imported and available)

---

### Task 5: Contextual Mood & Adaptive Work Pace Engine
**Files:**
- Create: `resources/app/services/work_pace_engine.cjs`
- Test: `tests/work_pace_engine.test.cjs`
- Modify: `resources/app/dist/server.cjs`

- [x] **Step 1: Write the failing test** (`tests/work_pace_engine.test.cjs`)
- [x] **Step 2: Run test to verify it fails** (FAIL with `MODULE_NOT_FOUND`)
- [x] **Step 3: Implement `work_pace_engine.cjs`** (IDE/Terminal Deep Work detection, preamble/pleasantry striping, 1-sentence brevity)
- [x] **Step 4: Run test to verify it passes** (PASS 5/5 tests)
- [x] **Step 5: Integrate with `server.cjs`** (`/api/workpace` endpoints)
