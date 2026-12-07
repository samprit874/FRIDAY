# AI Chess Bot & Live Screen-Watch Coach Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a complete real-time AI Chess Bot & Live Coach inside FRIDAY that tracks 2D/3D (Roblox) boards from the screen, detects opponent moves deterministically, runs Stockfish NNUE + Opening Book + Endgame Tablebase + Blunder/Threat analysis, renders a click-through overlay HUD, and speaks accurate coaching through Gemini Live.

**Architecture:** `chess_vision.py` handles 2D auto-detection, 4-corner projective perspective warping, and 64-square visual diffing; `chess_game_tracker.cjs` maintains authoritative `chess.js` state and matches diffs to legal moves; `chess_engine.cjs` runs Stockfish UCI, ECO opening lookup, and Syzygy tablebase queries; `chess_coach_service.cjs` orchestrates live frame watching and pushes overlay updates to `screen_glow.html` and spoken advice to `server.cjs`.

**Tech Stack:** Node.js v24 (CommonJS `.cjs` in `resources/app`), `chess.js`, `stockfish` (npm WASM/JS), Python 3.14 (`PIL`, `numpy`), Electron transparent overlay (`screen_glow.html`), `node:test`.

**Spec:** [2026-11-30-ai-chess-bot-coach-design.md](file:///d:/testing/FRIDAY/docs/superpowers/specs/2026-11-30-ai-chess-bot-coach-design.md)

## Global Constraints
- All runtime services live under `resources/app/services/`, Electron overlay under `resources/app/electron/`, server integration in `resources/app/dist/server.cjs`, and tests in `tests/*.test.cjs`.
- Overlay MUST stay click-through (`setIgnoreMouseEvents(true)`) so mouse clicks go straight to Roblox/browser.
- Auto-play clicking is OFF by default and only active when explicitly enabled in config for offline/bot practice.
- TDD required for every service: write failing test first, verify failure, implement minimal code, verify pass.

---

### Task 1: Install `chess.js` and `stockfish` in `resources/app`

**Files:**
- Modify: `resources/app/package.json`

- [ ] **Step 1: Install dependencies in `resources/app`**
Run: `npm install --prefix "<repo-root>\resources\app" chess.js stockfish`
- [ ] **Step 2: Verify `chess.js` and `stockfish` load cleanly in Node**
Run: `node -e "const c = require('d:/testing/FRIDAY/resources/app/node_modules/chess.js'); console.log('chess.js ok', typeof c.Chess);"`

---

### Task 2: Stockfish Engine, Opening Book & Tablebase Service (`chess_engine.cjs`)

**Files:**
- Create: `resources/app/services/chess_openings.json`
- Create: `resources/app/services/chess_engine.cjs`
- Test: `tests/chess_engine.test.cjs`

**Interfaces:**
- Produces: `ChessEngineService`, `formatEvalScore(cp, mate)`, `lookupOpening(sanMoves)`, `queryEndgameTablebase(fen, fetchFn)`

- [ ] **Step 1: Write failing tests in `tests/chess_engine.test.cjs`** covering Stockfish mate-in-1 detection, Multi-PV top 3 lines, WDL/eval text formatting, ECO opening book matching, and Syzygy tablebase parsing with mocked fetch + offline fallback.
- [ ] **Step 2: Run `node --test <repo-root>\tests\chess_engine.test.cjs`** and verify it fails (`MODULE_NOT_FOUND`).
- [ ] **Step 3: Create `resources/app/services/chess_openings.json` and `resources/app/services/chess_engine.cjs`** implementing persistent UCI worker management, Multi-PV parsing, `UCI_ShowWDL`, skill/Elo limits, ECO book lookup, and Syzygy tablebase lookup.
- [ ] **Step 4: Run `node --test <repo-root>\tests\chess_engine.test.cjs`** and verify all tests pass.

---

### Task 3: Game State Tracker, Legal-Move Diff Matcher & Tactical Radar (`chess_game_tracker.cjs`)

**Files:**
- Create: `resources/app/services/chess_game_tracker.cjs`
- Test: `tests/chess_game_tracker.test.cjs`

**Interfaces:**
- Produces: `ChessGameTracker`, `classifyMoveQuality(cpLoss, isBest, hadMate)`, `detectTacticalMotifs(fen, bestMoveUci)`

- [ ] **Step 1: Write failing tests in `tests/chess_game_tracker.test.cjs`** covering normal move diff, capture diff, kingside/queenside castling 4-square diff, en passant 3-square diff, promotion, blunder classification (`cpLoss >= 200`), fork/pin/hanging-piece motif detection, and PGN export.
- [ ] **Step 2: Run `node --test <repo-root>\tests\chess_game_tracker.test.cjs`** and verify failure.
- [ ] **Step 3: Implement `resources/app/services/chess_game_tracker.cjs`**.
- [ ] **Step 4: Run `node --test <repo-root>\tests\chess_game_tracker.test.cjs`** and verify pass.

---

### Task 4: Board Vision, Perspective-Warp & Square Diffing (`chess_vision.py`)

**Files:**
- Create: `resources/app/services/chess_vision.py`
- Test: `tests/chess_vision.test.cjs`

**Interfaces:**
- Produces: CLI/stdio JSON worker (`chess_vision.py`) supporting `calibrate_auto`, `set_corners`, `diff_frame`, `square_to_screen` commands using `PIL` + `numpy`.

- [ ] **Step 1: Write failing tests in `tests/chess_vision.test.cjs`** generating synthetic 2D boards and perspective-skewed 3D-like quad boards via Python/PIL, simulating a piece moving from `e2` to `e4`, and asserting `diff_frame` ranks `e2` and `e4` as top changed squares and maps square centers accurately back to screen coordinates.
- [ ] **Step 2: Run `node --test <repo-root>\tests\chess_vision.test.cjs`** and verify failure.
- [ ] **Step 3: Implement `resources/app/services/chess_vision.py`**.
- [ ] **Step 4: Run `node --test <repo-root>\tests\chess_vision.test.cjs`** and verify pass.

---

### Task 5: Live Chess Coach Orchestrator (`chess_coach_service.cjs`)

**Files:**
- Create: `resources/app/services/chess_coach_service.cjs`
- Test: `tests/chess_coach_integration.test.cjs`

**Interfaces:**
- Consumes: `ChessEngineService`, `ChessGameTracker`, `chess_vision.py`, optional Gemini Vision FEN resync callback
- Produces: `ChessCoachService`, `defaultChessCoach`

- [ ] **Step 1: Write failing tests in `tests/chess_coach_integration.test.cjs`** verifying start/stop session, calibration, frame diff -> opponent move detection -> Stockfish analysis -> red threat + green best arrow overlay payload -> concise voice coaching message -> blunder alert when player blunders -> optional inverse-homography practice auto-click coordinates.
- [ ] **Step 2: Run `node --test <repo-root>\tests\chess_coach_integration.test.cjs`** and verify failure.
- [ ] **Step 3: Implement `resources/app/services/chess_coach_service.cjs`**.
- [ ] **Step 4: Run `node --test <repo-root>\tests\chess_coach_integration.test.cjs`** and verify pass.

---

### Task 6: Transparent Overlay HUD & FRIDAY Server/Voice Wiring

**Files:**
- Modify: `resources/app/electron/main.cjs`
- Modify: `resources/app/electron/screen_glow.html`
- Modify: `resources/app/dist/server.cjs`
- Test: `tests/chess_server_wiring.test.cjs`

- [ ] **Step 1: Write failing wiring test in `tests/chess_server_wiring.test.cjs`** verifying overlay HUD APIs and server tool declarations/handlers exist and emit valid overlay payloads.
- [ ] **Step 2: Add `chess_overlay_update` IPC forwarding in `resources/app/electron/main.cjs`** (preserving `setIgnoreMouseEvents(true)` click-through).
- [ ] **Step 3: Add SVG arrow canvas, eval bar, and compact coach pill to `resources/app/electron/screen_glow.html`**.
- [ ] **Step 4: Register chess coach tools, reactive screen-frame hook, Vision-LLM 4-corner/FEN resync helper, and system prompt discipline in `resources/app/dist/server.cjs`**.
- [ ] **Step 5: Run all chess tests + relevant existing screen share tests** (`node --test <repo-root>\tests\chess_*.test.cjs <repo-root>\tests\screen_radar.test.cjs`).
