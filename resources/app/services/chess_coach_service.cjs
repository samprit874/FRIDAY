'use strict';

const EventEmitter = require('events');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const readline = require('readline');

const { ChessEngineService, lookupOpening } = require('./chess_engine.cjs');
const {
  ChessGameTracker,
  classifyMoveQuality,
  detectTacticalMotifs
} = require('./chess_game_tracker.cjs');

const VISION_SCRIPT = path.join(__dirname, 'chess_vision.py');

const TIME_CONTROL_MOVETIME = {
  bullet: 150,
  blitz: 320,
  rapid: 650,
  deep: 1200
};

const PIECE_NAMES = {
  p: 'pawn',
  n: 'Knight',
  b: 'Bishop',
  r: 'Rook',
  q: 'Queen',
  k: 'King'
};

function scoreToMoverCp(analysis, isBeforeMove = true) {
  if (!analysis) return 0;
  const sign = isBeforeMove ? 1 : -1;
  if (typeof analysis.mateSide === 'number' && analysis.mateSide !== null) {
    const mateVal = analysis.mateSide > 0 ? 1500 - analysis.mateSide * 20 : -1500 - analysis.mateSide * 20;
    return sign * mateVal;
  }
  return sign * Number(analysis.cpSide || 0);
}

function computeMoverCpLoss(beforeAnalysis, afterAnalysis, playedUci) {
  if (!beforeAnalysis || !afterAnalysis) return { cpLoss: 0, isBest: false, hadMissedMate: false };
  const isBest = Boolean(beforeAnalysis.bestMove && playedUci && beforeAnalysis.bestMove.startsWith(playedUci.slice(0, 4)));
  if (isBest) return { cpLoss: 0, isBest: true, hadMissedMate: false };

  const hadMissedMate = typeof beforeAnalysis.mateSide === 'number' && beforeAnalysis.mateSide > 0;
  const beforeCp = scoreToMoverCp(beforeAnalysis, true);
  const afterCp = scoreToMoverCp(afterAnalysis, false);
  const cpLoss = Math.max(0, Math.round(beforeCp - afterCp));
  return { cpLoss, isBest: false, hadMissedMate };
}

class PythonVisionClient {
  constructor(scriptPath = VISION_SCRIPT) {
    this.scriptPath = scriptPath;
    this.proc = null;
    this.rl = null;
    this.pending = new Map();
    this._seq = 1;
  }

  ensureStarted() {
    if (this.proc && !this.proc.killed) return;
    this.proc = spawn('python', [this.scriptPath, '--daemon'], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    });
    this.rl = readline.createInterface({ input: this.proc.stdout });
    this.rl.on('line', (line) => {
      const text = String(line || '').trim();
      if (!text) return;
      try {
        const parsed = JSON.parse(text);
        const entry = this.pending.get(parsed.id);
        if (entry) {
          this.pending.delete(parsed.id);
          clearTimeout(entry.timer);
          entry.resolve(parsed);
        }
      } catch (_) {}
    });
    this.proc.on('exit', () => {
      for (const [, entry] of this.pending) {
        clearTimeout(entry.timer);
        entry.resolve({ ok: false, error: 'vision worker exited' });
      }
      this.pending.clear();
      this.proc = null;
    });
  }

  request(payload, timeoutMs = 4000) {
    this.ensureStarted();
    const id = this._seq++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ ok: false, error: 'vision timeout' });
      }, timeoutMs);
      this.pending.set(id, { resolve, timer });
      try {
        this.proc.stdin.write(JSON.stringify({ ...payload, id }) + '\n');
      } catch (err) {
        this.pending.delete(id);
        clearTimeout(timer);
        resolve({ ok: false, error: err.message });
      }
    });
  }

  dispose() {
    if (this.rl) {
      try { this.rl.close(); } catch (_) {}
      this.rl = null;
    }
    if (this.proc) {
      try { this.proc.kill(); } catch (_) {}
      this.proc = null;
    }
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer);
    }
    this.pending.clear();
  }
}

class ChessCoachService extends EventEmitter {
  constructor(options = {}) {
    super();
    this.engine = options.engine || new ChessEngineService({
      defaultMovetimeMs: options.defaultMovetimeMs || 320
    });
    this.vision = options.vision || new PythonVisionClient();
    this.tracker = new ChessGameTracker({ playerColor: options.playerColor || 'w' });

    this.visionBoardFinder = options.visionBoardFinder || null;
    this.visionFenResync = options.visionFenResync || null;
    this.autoClickHandler = options.autoClickHandler || null;

    this.active = false;
    this.config = {
      playerColor: options.playerColor || 'w',
      timeControl: options.timeControl || 'blitz',
      elo: options.elo || null,
      skillLevel: typeof options.skillLevel === 'number' ? options.skillLevel : 20,
      autoPlay: Boolean(options.autoPlay),
      voiceOnOpponentMove: options.voiceOnOpponentMove !== false,
      showThreats: options.showThreats !== false,
      showBlunderAlerts: options.showBlunderAlerts !== false
    };

    this.corners = null;
    this.frameSize = null;
    this.prevSignatures = null;
    this.lastFrameHash = null;
    this.lastAnalysis = null;
    this.lastThreat = null;
    this.lastOverlay = null;
    this.consecutiveUnmatched = 0;
    this._processingFrame = false;
  }

  getMovetimeMs() {
    return TIME_CONTROL_MOVETIME[this.config.timeControl] || 320;
  }

  setConfig(partial = {}) {
    if (partial.playerColor === 'w' || partial.playerColor === 'b') {
      this.config.playerColor = partial.playerColor;
      this.tracker.setPlayerColor(partial.playerColor);
    }
    if (partial.timeControl && TIME_CONTROL_MOVETIME[partial.timeControl]) {
      this.config.timeControl = partial.timeControl;
    }
    if (partial.elo !== undefined) {
      this.config.elo = partial.elo === null ? null : Number(partial.elo);
    }
    if (typeof partial.skillLevel === 'number') {
      this.config.skillLevel = Math.max(0, Math.min(20, partial.skillLevel));
    }
    if (typeof partial.autoPlay === 'boolean') {
      this.config.autoPlay = partial.autoPlay;
    }
    if (typeof partial.voiceOnOpponentMove === 'boolean') {
      this.config.voiceOnOpponentMove = partial.voiceOnOpponentMove;
    }
    if (typeof partial.showThreats === 'boolean') {
      this.config.showThreats = partial.showThreats;
    }
    if (typeof partial.showBlunderAlerts === 'boolean') {
      this.config.showBlunderAlerts = partial.showBlunderAlerts;
    }
    return { ...this.config };
  }

  async startSession(options = {}) {
    if (options.playerColor) this.setConfig({ playerColor: options.playerColor });
    if (options.timeControl) this.setConfig({ timeControl: options.timeControl });
    if (options.elo !== undefined) this.setConfig({ elo: options.elo });
    if (typeof options.skillLevel === 'number') this.setConfig({ skillLevel: options.skillLevel });
    if (typeof options.autoPlay === 'boolean') this.setConfig({ autoPlay: options.autoPlay });

    await this.engine.init();
    this.active = true;
    this.prevSignatures = null;
    this.lastFrameHash = null;
    this.consecutiveUnmatched = 0;

    if (options.initialFen) {
      this.tracker.resyncFen(options.initialFen, this.config.playerColor);
    } else if (options.resetGame !== false) {
      this.tracker = new ChessGameTracker({ playerColor: this.config.playerColor });
    }

    if (Array.isArray(options.corners) && options.corners.length === 4) {
      this.corners = options.corners;
    }

    if (options.frameBase64) {
      const cal = await this.calibrateBoard({
        frameBase64: options.frameBase64,
        corners: this.corners,
        playerColor: options.playerColor
      });
      if (!cal.ok && !this.corners) {
        return { ok: false, error: cal.error || 'Could not detect chess board on screen' };
      }
    }

    const analysis = await this.analyzeCurrentPosition();
    const overlay = await this._buildAndEmitOverlay(null);

    return {
      ok: true,
      active: true,
      corners: this.corners,
      config: { ...this.config },
      summary: this.tracker.getSummary(),
      analysis,
      overlay
    };
  }

  async calibrateBoard({ frameBase64, corners, playerColor } = {}) {
    if (playerColor === 'w' || playerColor === 'b') {
      this.setConfig({ playerColor });
    }

    if (Array.isArray(corners) && corners.length === 4) {
      this.corners = corners;
    } else if (frameBase64) {
      // 1. Try fast 2D grid auto-detector
      const auto = await this.vision.request({ action: 'calibrate_auto', imageBase64: frameBase64 });
      if (auto.ok && Array.isArray(auto.corners) && auto.confidence >= 0.25) {
        this.corners = auto.corners;
        if (auto.frameWidth && auto.frameHeight) {
          this.frameSize = [auto.frameWidth, auto.frameHeight];
        }
        if (!playerColor && (auto.orientation === 'white' || auto.orientation === 'black')) {
          this.setConfig({ playerColor: auto.orientation === 'black' ? 'b' : 'w' });
        }
      } else if (typeof this.visionBoardFinder === 'function') {
        // 2. 3D Roblox / custom board fallback via Vision-LLM 4-corner finder
        const found = await this.visionBoardFinder(frameBase64);
        if (found && Array.isArray(found.corners) && found.corners.length === 4) {
          this.corners = found.corners;
          if (found.frameWidth && found.frameHeight) {
            this.frameSize = [found.frameWidth, found.frameHeight];
          }
          if (!playerColor && (found.playerColor === 'w' || found.playerColor === 'b')) {
            this.setConfig({ playerColor: found.playerColor });
          }
        }
      }
    }

    if (!this.corners) {
      return { ok: false, error: 'Unable to locate chessboard corners' };
    }

    if (frameBase64) {
      const orientation = this.config.playerColor === 'b' ? 'black' : 'white';
      const snap = await this.vision.request({
        action: 'diff_frame',
        imageBase64: frameBase64,
        corners: this.corners,
        orientation
      });
      if (snap.ok && snap.frameWidth && snap.frameHeight) {
        this.frameSize = [snap.frameWidth, snap.frameHeight];
      }
      if (snap.ok && snap.signatures) {
        this.prevSignatures = snap.signatures;
      }
    }

    return {
      ok: true,
      corners: this.corners,
      playerColor: this.config.playerColor
    };
  }

  async resyncFromFen(fen, playerColor = null) {
    this.tracker.resyncFen(fen, playerColor || this.config.playerColor);
    const analysis = await this.analyzeCurrentPosition();
    const overlay = await this._buildAndEmitOverlay(null);
    return { ok: true, fen: this.tracker.getFen(), analysis, overlay };
  }

  async analyzeCurrentPosition() {
    const fen = this.tracker.getFen();
    const analysis = await this.engine.analyzePosition(fen, {
      movetimeMs: this.getMovetimeMs(),
      multiPv: 3,
      elo: this.config.elo,
      skillLevel: this.config.skillLevel
    });
    this.lastAnalysis = analysis;

    if (this.config.showThreats && !analysis.isGameOver) {
      this.lastThreat = await this.engine.analyzeOpponentThreat(fen, { movetimeMs: 130 });
    } else {
      this.lastThreat = null;
    }

    return analysis;
  }

  async applyManualMoveAndCoach(moveInput) {
    const beforeAnalysis = this.lastAnalysis || await this.analyzeCurrentPosition();
    const record = this.tracker.applyMove(moveInput);
    if (!record) {
      return { ok: false, error: `Illegal move: ${JSON.stringify(moveInput)}` };
    }
    return this._postMoveUpdate(record, beforeAnalysis);
  }

  async processFrame(frameBase64) {
    if (!this.active || !frameBase64) {
      return { ok: false, skipped: true, reason: 'inactive_or_empty' };
    }
    if (this._processingFrame) {
      return { ok: true, skipped: true, reason: 'busy' };
    }

    const hash = crypto.createHash('md5').update(frameBase64.slice(0, 8192)).update(String(frameBase64.length)).digest('hex');
    if (hash === this.lastFrameHash && this.prevSignatures) {
      return { ok: true, moveDetected: false, unchanged: true };
    }
    this.lastFrameHash = hash;

    this._processingFrame = true;
    try {
      if (!this.corners) {
        const cal = await this.calibrateBoard({ frameBase64 });
        if (!cal.ok) {
          return { ok: false, moveDetected: false, reason: 'uncalibrated' };
        }
      }

      const orientation = this.config.playerColor === 'b' ? 'black' : 'white';
      const diffRes = await this.vision.request({
        action: 'diff_frame',
        imageBase64: frameBase64,
        prevSignatures: this.prevSignatures,
        corners: this.corners,
        orientation
      });

      if (!diffRes.ok) {
        return { ok: false, moveDetected: false, error: diffRes.error };
      }
      if (diffRes.frameWidth && diffRes.frameHeight) {
        this.frameSize = [diffRes.frameWidth, diffRes.frameHeight];
      }

      if (!this.prevSignatures) {
        this.prevSignatures = diffRes.signatures;
        return { ok: true, moveDetected: false, initializedBaseline: true };
      }

      const beforeAnalysis = this.lastAnalysis;
      const match = this.tracker.matchAndApplyMoveFromDiff(diffRes.changedSquares);
      if (!match.matched) {
        const topDelta = diffRes.changedSquares?.[0]?.delta || 0;
        if (topDelta > 0.35) {
          this.consecutiveUnmatched++;
          if (this.consecutiveUnmatched >= 4 && typeof this.visionFenResync === 'function') {
            this.consecutiveUnmatched = 0;
            const resynced = await this.visionFenResync(frameBase64, this.tracker.getFen());
            if (resynced && resynced.fen) {
              this.prevSignatures = diffRes.signatures;
              const res = await this.resyncFromFen(resynced.fen, resynced.playerColor);
              return { ok: true, resynced: true, ...res };
            }
          }
        } else {
          this.consecutiveUnmatched = 0;
        }
        return { ok: true, moveDetected: false, reason: match.reason };
      }

      this.consecutiveUnmatched = 0;
      this.prevSignatures = diffRes.signatures;
      return await this._postMoveUpdate(match.move, beforeAnalysis);
    } finally {
      this._processingFrame = false;
    }
  }

  async _postMoveUpdate(moveRecord, beforeAnalysis) {
    const afterAnalysis = await this.analyzeCurrentPosition();

    // Grade the move that was just played
    if (beforeAnalysis && moveRecord) {
      const { cpLoss, isBest, hadMissedMate } = computeMoverCpLoss(beforeAnalysis, afterAnalysis, moveRecord.uci);
      moveRecord.cpLoss = cpLoss;
      moveRecord.quality = classifyMoveQuality(cpLoss, isBest, hadMissedMate);
      moveRecord.evalText = afterAnalysis.evalText;
    }

    const overlay = await this._buildAndEmitOverlay(moveRecord);
    const advice = this._buildCoachAdvice(moveRecord, afterAnalysis, overlay);

    if (advice && (moveRecord.isOpponentMove || overlay.blunderWarning)) {
      this.emit('coach_advice', advice);
    }

    if (this.config.autoPlay && this.tracker.isPlayerTurn() && afterAnalysis.bestMove && typeof this.autoClickHandler === 'function') {
      const bestArrow = overlay.arrows.find((a) => a.type === 'best');
      if (bestArrow && bestArrow.fromPt && bestArrow.toPt) {
        try {
          await this.autoClickHandler(bestArrow.fromPt, bestArrow.toPt, afterAnalysis);
        } catch (_) {}
      }
    }

    return {
      ok: true,
      moveDetected: true,
      move: moveRecord,
      isOpponentMove: moveRecord.isOpponentMove,
      analysis: afterAnalysis,
      overlay,
      advice
    };
  }

  async _buildAndEmitOverlay(lastMoveRecord) {
    const analysis = this.lastAnalysis;
    const threat = this.lastThreat;
    const summary = this.tracker.getSummary();
    const opening = lookupOpening(this.tracker.getSanHistory());
    const orientation = this.config.playerColor === 'b' ? 'black' : 'white';

    const squaresNeeded = new Set();
    const rawArrows = [];

    if (analysis && analysis.bestMove && analysis.bestMove.length >= 4 && this.tracker.isPlayerTurn()) {
      const from = analysis.bestMove.slice(0, 2);
      const to = analysis.bestMove.slice(2, 4);
      squaresNeeded.add(from);
      squaresNeeded.add(to);
      rawArrows.push({ type: 'best', from, to, san: analysis.bestSan, evalText: analysis.evalText });

      if (analysis.lines && analysis.lines[1] && analysis.lines[1].uci && analysis.lines[1].uci.length >= 4) {
        const sFrom = analysis.lines[1].uci.slice(0, 2);
        const sTo = analysis.lines[1].uci.slice(2, 4);
        squaresNeeded.add(sFrom);
        squaresNeeded.add(sTo);
        rawArrows.push({ type: 'alt', from: sFrom, to: sTo, san: analysis.lines[1].san, evalText: analysis.lines[1].evalText });
      }
    }

    if (threat && threat.threatMove && threat.threatMove.length >= 4 && this.tracker.isPlayerTurn()) {
      const tFrom = threat.threatMove.slice(0, 2);
      const tTo = threat.threatMove.slice(2, 4);
      squaresNeeded.add(tFrom);
      squaresNeeded.add(tTo);
      rawArrows.push({ type: 'threat', from: tFrom, to: tTo, san: threat.threatSan });
    }

    if (lastMoveRecord) {
      squaresNeeded.add(lastMoveRecord.from);
      squaresNeeded.add(lastMoveRecord.to);
    }

    let squarePoints = {};
    if (this.corners && squaresNeeded.size > 0) {
      const mapped = await this.vision.request({
        action: 'square_to_screen',
        corners: this.corners,
        orientation,
        squares: Array.from(squaresNeeded),
        frameSize: this.frameSize
      });
      if (mapped.ok && mapped.points) {
        squarePoints = mapped.points;
      }
    }

    const cornersNorm = (this.corners && this.frameSize)
      ? this.corners.map(([x, y]) => [
          Math.round((x / this.frameSize[0]) * 10000) / 10000,
          Math.round((y / this.frameSize[1]) * 10000) / 10000
        ])
      : null;

    const arrows = rawArrows.map((a) => ({
      ...a,
      fromPt: squarePoints[a.from] || null,
      toPt: squarePoints[a.to] || null
    }));

    const blunderWarning = Boolean(
      this.config.showBlunderAlerts &&
      lastMoveRecord &&
      !lastMoveRecord.isOpponentMove &&
      (lastMoveRecord.quality === 'Blunder' || lastMoveRecord.quality === 'Mistake' || lastMoveRecord.quality === 'Missed Win')
    );

    const payload = {
      active: this.active,
      corners: this.corners,
      cornersNorm,
      frameSize: this.frameSize,
      playerColor: this.config.playerColor,
      isPlayerTurn: this.tracker.isPlayerTurn(),
      evalText: analysis ? analysis.evalText : '0.00',
      winPct: analysis ? analysis.winPct : 50,
      wdl: analysis ? analysis.wdl : null,
      bestMove: analysis ? analysis.bestMove : null,
      bestSan: analysis ? analysis.bestSan : null,
      ponderMove: analysis ? analysis.ponderMove : null,
      topLines: analysis ? (analysis.lines || []).slice(0, 3).map((l) => ({
        san: l.san,
        uci: l.uci,
        evalText: l.evalText,
        line: (l.sanPv || []).slice(0, 5).join(' ')
      })) : [],
      threat: threat ? { move: threat.threatMove, san: threat.threatSan } : null,
      opening: `${opening.eco}: ${opening.name}`,
      tablebase: analysis?.tablebase?.available ? analysis.tablebase : null,
      lastMove: lastMoveRecord
        ? {
            san: lastMoveRecord.san,
            from: lastMoveRecord.from,
            to: lastMoveRecord.to,
            fromPt: squarePoints[lastMoveRecord.from] || null,
            toPt: squarePoints[lastMoveRecord.to] || null,
            quality: lastMoveRecord.quality,
            isOpponentMove: lastMoveRecord.isOpponentMove
          }
        : null,
      blunderWarning,
      materialAdvantage: summary.materialAdvantage,
      inCheck: summary.inCheck,
      isGameOver: summary.isGameOver,
      arrows,
      recentMoves: summary.moves.map((m) => m.san)
    };

    this.lastOverlay = payload;
    this.emit('overlay_update', payload);
    return payload;
  }

  _buildCoachAdvice(moveRecord, analysis, overlay) {
    if (!analysis) return null;
    if (analysis.isGameOver) {
      const spokenText = analysis.isCheckmate
        ? (this.tracker.isPlayerTurn() ? 'Checkmate against you — game over.' : 'Checkmate! You won the game.')
        : 'Game drawn.';
      return { spokenText, overlay };
    }

    const motifs = analysis.bestMove ? detectTacticalMotifs(this.tracker.getFen(), analysis.bestMove) : [];
    const motifHint = motifs.includes('checkmate')
      ? 'for forced checkmate'
      : motifs.includes('fork')
        ? 'setting up a fork'
        : motifs.includes('check')
          ? 'with check'
          : motifs.includes('capture')
            ? 'winning material'
            : '';

    if (overlay.blunderWarning && moveRecord && !moveRecord.isOpponentMove) {
      return {
        spokenText: `Watch out — ${moveRecord.san} was a ${moveRecord.quality.toLowerCase()}. Eval is now ${analysis.evalText}.`,
        motifs,
        overlay
      };
    }

    if (moveRecord && moveRecord.isOpponentMove) {
      const threatPart = overlay.threat && overlay.threat.san
        ? ` Threatening ${overlay.threat.san}.`
        : '';
      const bestPart = analysis.bestSan
        ? ` Play ${analysis.bestSan}${motifHint ? ' ' + motifHint : ''} (${analysis.evalText}).`
        : '';
      return {
        spokenText: `Opponent played ${moveRecord.san}.${threatPart}${bestPart}`.trim(),
        motifs,
        overlay
      };
    }

    return {
      spokenText: analysis.bestSan
        ? `Best move here is ${analysis.bestSan}${motifHint ? ' ' + motifHint : ''} (${analysis.evalText}).`
        : `Position evaluated at ${analysis.evalText}.`,
      motifs,
      overlay
    };
  }

  getGameReview() {
    const summary = this.tracker.getSummary();
    const opening = lookupOpening(this.tracker.getSanHistory());
    const counts = {
      Brilliant: 0,
      Best: 0,
      Good: 0,
      Inaccuracy: 0,
      Mistake: 0,
      Blunder: 0,
      'Missed Win': 0
    };
    let playerMoves = 0;
    let totalCpLoss = 0;

    for (const m of summary.allMoves) {
      if (!m.isOpponentMove) {
        playerMoves++;
        if (m.quality && counts[m.quality] !== undefined) counts[m.quality]++;
        if (typeof m.cpLoss === 'number') totalCpLoss += m.cpLoss;
      }
    }

    const avgCpLoss = playerMoves > 0 ? Math.round(totalCpLoss / playerMoves) : 0;
    const accuracy = Math.max(0, Math.min(100, Math.round(103.1668 * Math.exp(-0.04354 * avgCpLoss) - 3.1669)));

    return {
      fen: summary.fen,
      pgn: this.tracker.getPgn(),
      opening,
      totalMoves: summary.moveCount,
      playerMoves,
      accuracyPct: playerMoves > 0 ? accuracy : 100,
      avgCpLoss,
      qualityCounts: counts,
      materialAdvantage: summary.materialAdvantage,
      moves: summary.allMoves
    };
  }

  async stopSession() {
    this.active = false;
    this.prevSignatures = null;
    this.lastFrameHash = null;
    const hidePayload = { active: false };
    this.lastOverlay = hidePayload;
    this.emit('overlay_update', hidePayload);
    return { ok: true, active: false };
  }

  async dispose() {
    this.active = false;
    this.vision.dispose();
    await this.engine.dispose();
  }
}

const defaultChessCoach = new ChessCoachService();

module.exports = {
  ChessCoachService,
  defaultChessCoach,
  computeMoverCpLoss,
  TIME_CONTROL_MOVETIME,
  PIECE_NAMES
};
