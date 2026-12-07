# Friday 5-Phase Performance & Capability Upgrade Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement all 5 core upgrades: (1) Local Hardware Fast-Path, (2) Visual Action Verification in TaskSequenceEngine, (3) Visual Diff Gating for screen streams, (4) Semantic & FTS Memory Indexing via SQLite, and (5) AudioWorklet Real-Time Voice Modernization.

**Architecture:** Keep existing backward-compatible Node/Electron structure, zero regressions on all existing tests, and enforce test-driven development (RED-GREEN-REFACTOR) for each phase.

**Tech Stack:** Node.js v24, Electron, SQLite3 (`node:sqlite`), Web Audio API, Gemini Multimodal Live API.

---

### Task 1: Local Hardware Fast-Path (Volume & Media)
**Files:**
- Modify: `resources/app/dist/server.cjs`
- Create: `tests/local_fast_path.test.cjs`

- [x] Step 1: Write test in `tests/local_fast_path.test.cjs` validating regex classification and instant dispatch for volume and media control.
- [x] Step 2: Run test to confirm it fails (RED).
- [x] Step 3: Implement `handleLocalHardwareFastPath(text, clientWs)` and `classifyLocalHardwareCommand(text)` in `resources/app/dist/server.cjs`.
- [x] Step 4: Run test to confirm it passes (GREEN).

---

### Task 2: Visual Action Verification in TaskSequenceEngine
**Files:**
- Modify: `resources/app/services/task_sequence_engine.cjs`
- Modify: `resources/app/services/gui_automation_engine.cjs`
- Create: `tests/visual_action_verification.test.cjs`

- [x] Step 1: Write test in `tests/visual_action_verification.test.cjs` verifying active window check before `type` steps.
- [x] Step 2: Run test to confirm it fails (RED).
- [x] Step 3: Add `verifyWindowFocus(targetAppName, timeoutMs)` hook to `gui_automation_engine.cjs` and wire into `task_sequence_engine.cjs`.
- [x] Step 4: Run test to confirm it passes (GREEN).

---

### Task 3: Visual Diff Gating for Screen Video Stream
**Files:**
- Modify: `resources/app/dist/server.cjs`
- Create: `tests/visual_diff_gating.test.cjs`

- [x] Step 1: Write test in `tests/visual_diff_gating.test.cjs` asserting perceptual diff calculation and frame skipping when identical.
- [x] Step 2: Run test to confirm it fails (RED).
- [x] Step 3: Implement `calculateFrameByteDiff(currentBase64, previousBase64)` and diff gating in `resources/app/dist/server.cjs`.
- [x] Step 4: Run test to confirm it passes (GREEN).

---

### Task 4: Semantic & FTS Memory Indexing via SQLite
**Files:**
- Create: `resources/app/services/memory_indexer.cjs`
- Modify: `resources/app/dist/server.cjs`
- Create: `tests/memory_indexer.test.cjs`

- [x] Step 1: Write test in `tests/memory_indexer.test.cjs` asserting indexing of `memories.json` into SQLite and relevance querying.
- [x] Step 2: Run test to confirm it fails (RED).
- [x] Step 3: Implement `MemoryIndexer` in `resources/app/services/memory_indexer.cjs` with FTS search and integrate into `loadMemories`/`saveMemories` in `server.cjs`.
- [x] Step 4: Run test to confirm it passes (GREEN).

---

### Task 5: AudioWorklet Real-Time Voice Modernization
**Files:**
- Create: `resources/app/dist/assets/friday-audio-worklet.js`
- Modify: `resources/app/dist/index.html`
- Create: `tests/audio_worklet_integration.test.cjs`

- [x] Step 1: Write test in `tests/audio_worklet_integration.test.cjs` verifying worklet file structure and registration in index.html.
- [x] Step 2: Run test to confirm it fails (RED).
- [x] Step 3: Create `friday-audio-worklet.js` with off-thread PCM16 chunking and output ring buffer, and register it in `index.html`.
- [x] Step 4: Run test to confirm it passes (GREEN).

---

### Task 6: Full Regression Verification
- [x] Run full test suite across all 14 test suites to verify 100% pass rate (55/55 tests passed in 2.0s).
