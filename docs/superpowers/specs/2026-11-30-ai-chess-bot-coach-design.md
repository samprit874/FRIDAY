# FRIDAY AI Chess Bot & Live Screen-Watch Coach Design

**Date:** 2026-11-30
**Status:** Approved

## 1. Problem Statement & Root Cause
When Sam played Roblox chess while sharing his screen, FRIDAY streamed throttled, compressed JPEGs (`resources/app/dist/server.cjs`) directly to Gemini Live without:
- Persistent 64-square FEN state tracking
- Perspective-corrected 2D/3D board parsing
- Turn-by-turn opponent move diffing
- A real chess calculation engine (Stockfish)

As a result, the conversational LLM guessed square coordinates and missed tactics, causing bad move recommendations.

## 2. Goals & Non-Goals
### Goals
Deliver a complete, real-time AI Chess Bot & Live Coach inside FRIDAY supporting Roblox (3D/2D), Chess.com, Lichess, and any on-screen board:
1. **Universal Board Vision & 3D Roblox Calibration:** Auto-detect 2D boards and perspective-warp angled 3D Roblox boards into a clean 8×8 grid (`PIL` + `numpy`).
2. **Opponent Move Watcher:** Poll board frames every ~250ms, diff all 64 squares, and deterministically match changes against legal chess moves (`chess.js`) with Vision-LLM FEN resync fallback.
3. **Grandmaster Engine Core:** Local Stockfish NNUE (`stockfish` WASM/JS UCI worker) with Multi-PV top 3 lines, centipawn/mate evaluation, Win/Draw/Loss (WDL) probabilities, configurable ELO/skill, and Bullet/Blitz/Rapid time management.
4. **Opening Book & Endgame Tablebase:** ECO opening book recognition + Syzygy ≤7-piece endgame tablebase queries (with local Stockfish fallback offline).
5. **Tactical Radar & Blunder Guard:** Opponent threat arrow (null-move search), move quality classification (`Brilliant`, `Great`, `Best`, `Good`, `Inaccuracy`, `Mistake`, `Blunder`), hanging-piece/fork/pin/back-rank/mate-in-N detection, and premove hints.
6. **Transparent Click-Through Overlay HUD:** Render best-move arrows, threat arrows, last-move highlights, vertical evaluation bar, and compact coach card directly over the game via FRIDAY's `screen_glow.html` Electron overlay.
7. **Live Voice Coach & Game Review:** Push exact engine-verified move callouts to Gemini Live without hallucination, plus PGN export and post-game blunder review.
8. **Optional Practice Auto-Play (Off by Default):** Explicit opt-in mode that clicks `from` → `to` squares via inverse homography for offline/bot practice only.

## 3. Architecture
```
[Screen Frame (FastScreenCap / Client Video)]
        │
        ▼
[chess_vision.py]  ──(4-corner homography + 8×8 square signatures & diffs)──┐
        │                                                                     │
        ▼                                                                     ▼
[chess_game_tracker.cjs] ◄──(Vision-LLM FEN resync if mid-game/shifted)── [chess_coach_service.cjs]
  • chess.js FEN & PGN                                                      • Orchestrates polling
  • Deterministic move-diff matcher                                         • Triggers engine + tactics
  • Material & move classification                                          • Emits overlay & voice events
        │                                                                     │
        ▼                                                                     ├──► [Electron IPC -> screen_glow.html]
[chess_engine.cjs]                                                            │     (Arrows, Eval Bar, Coach HUD)
  • Stockfish NNUE UCI worker (Multi-PV, WDL, Skill/Elo)                      │
  • ECO Opening Book (chess_openings.json)                                    └──► [server.cjs -> Gemini Live]
  • Lichess Syzygy Tablebase (<=7 pieces)                                           (Spoken coaching + tools)
```

## 4. Component Details

### 4.1 `resources/app/services/chess_vision.py`
- Accepts a base64 JPEG/PNG frame and optional calibration (`corners` 4-point polygon in screen pixels or normalized `[0..1]`, `orientation`: `'white'|'black'|'auto'`).
- **Auto-Detection (2D):** Edge/autocorrelation grid finder locates rectangular 8×8 checkerboards automatically.
- **3D Perspective Warp:** Computes 3×3 projective homography (`numpy.linalg.solve`) from the 4 board corners to a square `512×512` canonical top-down image, then slices 64 `64×64` tiles.
- **Square Signatures & Diffing:** Computes per-square color histogram, center-vs-border variance (occupancy score), and dark/light piece intensity; returns `changedSquares` sorted by visual delta against the previous frame.
- **Coordinate Mapping:** Maps any square (`e2`, `e4`) through the inverse homography back to exact screen pixel coordinates for the overlay HUD (and optional practice auto-click).

### 4.2 `resources/app/services/chess_game_tracker.cjs`
- Wraps `chess.js` to hold authoritative FEN, PGN, move history, captured pieces, material advantage, and game termination states.
- **`matchLegalMoveFromDiff(changedSquares)`:** Tests every legal move in `chess.js` against the changed square set:
  - Normal move: 2 squares (`from`, `to`)
  - Castling: 4 squares (`e1,f1,g1,h1`, etc.)
  - En passant: 3 squares (`from`, `to`, `capturedPawnSquare`)
  - Scores each legal move by how strongly its affected squares appear in `changedSquares` (plus edge/occupancy consistency), picking the clear winner only above a confidence margin.
- **Turn & Color Lock:** Tracks `playerColor` (`'w'` or `'b'`). Distinguishes opponent moves from player moves.
- **Move Classification:** Evaluates centipawn / win-probability change (`cpLoss`) after each move to tag `Brilliant`, `Great`, `Best`, `Good`, `Inaccuracy`, `Mistake`, `Blunder`, or `Missed Win`.

### 4.3 `resources/app/services/chess_engine.cjs`
- Manages a persistent local **Stockfish** UCI worker (`stockfish` npm package) inside `resources/app`.
- Exposes `analyzePosition(fen, options)`:
  - Configurable `depth` / `movetimeMs` (Bullet `150ms`, Blitz `350ms`, Rapid `700ms`, Deep `1200ms`)
  - `multiPv` (default `3`), `skillLevel` (`0..20`), `elo` (`800..3200`)
  - Parses UCI `info` + `bestmove` into `{ bestMove, ponderMove, lines: [{ pv, uci, san, cp, mate, wdl }], evalCp, evalText, winPct }`.
- **Opening Book (`resources/app/services/chess_openings.json`):** Matches opening move sequences to ECO code, opening name, and book theory continuations.
- **Syzygy Endgame Tablebase:** When piece count ≤ 7, queries `https://tablebase.lichess.ovh/standard?fen=...` with an `800ms` timeout and falls back cleanly to Stockfish if offline.
- **Opponent Threat Analysis:** Computes Stockfish's best reply for the opponent if it were their turn (red threat arrow) + detects tactical motifs (checks, captures on undefended pieces, forks, pins, mate threats).

### 4.4 `resources/app/services/chess_coach_service.cjs`
- Stateful coordinator tying vision, tracker, engine, overlay, and voice together.
- Poll loop (`250ms`–`350ms`) runs only when Chess Coach is active; skips unchanged frames via fast hash/byte diff.
- Handles `startSession`, `stopSession`, `calibrateBoard`, `resyncFromFen`, `processFrame`, `getStatus`, `getGameReview`, `exportPgn`, and `setConfig`.
- Emits structured events:
  - `overlay_update` → sent via `process.send({ type: 'chess_overlay_update', data })` to `main.cjs` → `screen_glow.html`.
  - `coach_advice` → sent to Gemini Live when a new opponent move arrives, a threat/blunder occurs, or Sam asks for advice.

### 4.5 `resources/app/electron/main.cjs`, `overlay_preload.cjs`, `screen_glow.html`
- `main.cjs` forwards `chess_overlay_update` IPC messages to `screenGlowWindows` (click-through `setIgnoreMouseEvents(true)` stays untouched so Roblox clicks pass right through!).
- `screen_glow.html` adds a dedicated `<svg id="chessOverlaySvg">` + compact `#chessCoachCard` + `#chessEvalBar` anchored cleanly without disturbing the existing Dynamic Island or Screen Glow perimeter.

### 4.6 `resources/app/dist/server.cjs`
- Registers Gemini Live tools: `startChessCoach`, `stopChessCoach`, `calibrateChessBoard`, `analyzeChessPosition`, `setChessCoachConfig`, `getChessGameReview`.
- Integrates `chessCoachService` with `latestScreenFrameBase64` and `captureDesktopScreenshotBase64` so live screen sharing automatically feeds the Chess Coach loop when active.
- Updates `baseInstructions` with a strict rule: for any chess game/board request, FRIDAY MUST use the Chess Coach tools and never invent moves visually.

## 5. Testing Strategy
All new Node modules and Python vision logic will follow TDD (`node --test` in `tests/`):
1. `tests/chess_engine.test.cjs` — Stockfish initialization, mate-in-1/2 detection, Multi-PV, opening book match, WDL/eval normalization, ELO limiting.
2. `tests/chess_game_tracker.test.cjs` — Legal-move diff matching (normal, capture, castling, en passant, promotion), PGN export, blunder classification, tactical motif detection.
3. `tests/chess_vision.test.cjs` — Synthetic 2D & perspective-warped 3D board image tests verifying 4-corner warp, square coordinate mapping, and move-diff accuracy via `chess_vision.py`.
4. `tests/chess_coach_integration.test.cjs` — End-to-end frame → diff → tracker → Stockfish → overlay payload + spoken coaching output verification.
