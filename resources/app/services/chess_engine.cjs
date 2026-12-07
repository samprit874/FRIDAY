'use strict';

const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const readline = require('readline');
const { Chess } = require('chess.js');

const OPENINGS_PATH = path.join(__dirname, 'chess_openings.json');
let cachedOpenings = null;

function loadOpenings() {
  if (cachedOpenings) return cachedOpenings;
  try {
    const raw = fs.readFileSync(OPENINGS_PATH, 'utf8');
    cachedOpenings = JSON.parse(raw);
  } catch (_) {
    cachedOpenings = [];
  }
  return cachedOpenings;
}

/**
 * Formats centipawn or mate score into human-readable chess notation (+1.45, -2.30, M3, -M2).
 * Scores are always normalized from White's perspective unless caller keeps side-to-move.
 */
function formatEvalScore(cp, mate) {
  if (typeof mate === 'number' && !Number.isNaN(mate)) {
    return mate > 0 ? `M${mate}` : `-M${Math.abs(mate)}`;
  }
  const val = (Number(cp || 0) / 100);
  if (Math.abs(val) < 0.005) return '0.00';
  return `${val > 0 ? '+' : ''}${val.toFixed(2)}`;
}

/**
 * Converts centipawn / mate score into estimated winning probability (0..100) for side to move.
 */
function cpToWinPct(cp, mate) {
  if (typeof mate === 'number' && !Number.isNaN(mate)) {
    return mate > 0 ? 100 : 0;
  }
  const clamped = Math.max(-2000, Math.min(2000, Number(cp || 0)));
  // Standard Lichess-style logistic win% formula
  const pct = 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
  return Math.round(pct * 10) / 10;
}

function countPiecesInFen(fen) {
  if (!fen || typeof fen !== 'string') return 32;
  const boardPart = fen.split(' ')[0] || '';
  let count = 0;
  for (const ch of boardPart) {
    if (/[pnbrqkPNBRQK]/.test(ch)) count++;
  }
  return count;
}

/**
 * Matches an array of SAN moves (e.g. ['e4','e5','Nf3']) to the deepest ECO opening entry.
 */
function lookupOpening(sanMoves = []) {
  const openings = loadOpenings();
  if (!Array.isArray(sanMoves) || sanMoves.length === 0) {
    return { eco: 'A00', name: 'Starting Position', matchedLength: 0, bookNextMoves: ['e4', 'd4', 'Nf3', 'c4'] };
  }

  let best = null;
  const bookNext = new Set();

  for (const entry of openings) {
    const seq = entry.moves || [];
    if (seq.length === 0) continue;

    let prefixLen = 0;
    const limit = Math.min(seq.length, sanMoves.length);
    let matchesAll = true;
    for (let i = 0; i < limit; i++) {
      if (seq[i] === sanMoves[i]) {
        prefixLen++;
      } else {
        matchesAll = false;
        break;
      }
    }

    if (matchesAll && prefixLen === seq.length) {
      if (!best || seq.length > best.matchedLength) {
        best = { eco: entry.eco, name: entry.name, matchedLength: seq.length };
      }
    } else if (matchesAll && prefixLen === sanMoves.length && seq.length > sanMoves.length) {
      bookNext.add(seq[sanMoves.length]);
    }
  }

  if (!best) {
    return { eco: 'A00', name: 'Unclassified Opening', matchedLength: 0, bookNextMoves: Array.from(bookNext).slice(0, 4) };
  }
  return {
    ...best,
    bookNextMoves: Array.from(bookNext).slice(0, 4)
  };
}

/**
 * Queries Lichess Syzygy 7-piece endgame tablebase API with short timeout and safe offline fallback.
 */
async function queryEndgameTablebase(fen, fetchFn = global.fetch, timeoutMs = 800) {
  if (!fen || countPiecesInFen(fen) > 7 || typeof fetchFn !== 'function') {
    return { available: false };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const url = `https://tablebase.lichess.ovh/standard?fen=${encodeURIComponent(fen)}`;
    const res = await fetchFn(url, { signal: controller.signal });
    if (!res || !res.ok) {
      return { available: false };
    }
    const data = await res.json();
    const top = Array.isArray(data.moves) && data.moves.length > 0 ? data.moves[0] : null;
    return {
      available: true,
      category: data.category || 'unknown',
      dtz: typeof data.dtz === 'number' ? data.dtz : null,
      dtm: typeof data.dtm === 'number' ? data.dtm : null,
      bestMove: top ? top.uci : null,
      bestSan: top ? top.san : null
    };
  } catch (_) {
    return { available: false };
  } finally {
    clearTimeout(timer);
  }
}

function uciToSanLine(fen, pvUciList = []) {
  if (!fen || !Array.isArray(pvUciList) || pvUciList.length === 0) return [];
  try {
    const chess = new Chess(fen);
    const sans = [];
    for (const uci of pvUciList) {
      if (!uci || uci.length < 4) break;
      const moveObj = {
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci.length > 4 ? uci[4] : undefined
      };
      const played = chess.move(moveObj);
      if (!played) break;
      sans.push(played.san);
    }
    return sans;
  } catch (_) {
    return [];
  }
}

function parseInfoLine(line) {
  if (!line || !line.startsWith('info ')) return null;
  if (!line.includes(' pv ')) return null;

  const depthMatch = line.match(/\bdepth (\d+)/);
  const multipvMatch = line.match(/\bmultipv (\d+)/);
  const scoreCpMatch = line.match(/\bscore cp (-?\d+)/);
  const scoreMateMatch = line.match(/\bscore mate (-?\d+)/);
  const wdlMatch = line.match(/\bwdl (\d+) (\d+) (\d+)/);
  const pvMatch = line.match(/\bpv (.+)$/);

  if (!pvMatch) return null;
  const pv = pvMatch[1].trim().split(/\s+/);
  const multipv = multipvMatch ? parseInt(multipvMatch[1], 10) : 1;
  const depth = depthMatch ? parseInt(depthMatch[1], 10) : 0;
  const cp = scoreCpMatch ? parseInt(scoreCpMatch[1], 10) : null;
  const mate = scoreMateMatch ? parseInt(scoreMateMatch[1], 10) : null;
  const wdl = wdlMatch
    ? {
        win: parseInt(wdlMatch[1], 10) / 10,
        draw: parseInt(wdlMatch[2], 10) / 10,
        loss: parseInt(wdlMatch[3], 10) / 10
      }
    : null;

  return { multipv, depth, cp, mate, wdl, pv };
}

class ChessEngineService {
  constructor(options = {}) {
    this.defaultMovetimeMs = options.defaultMovetimeMs || 350;
    this.enginePath = options.enginePath || path.join(
      path.dirname(require.resolve('stockfish')),
      'bin',
      'stockfish-19-lite-single.js'
    );
    this.engine = null;
    this.rl = null;
    this.ready = false;
    this._queue = Promise.resolve();
    this._activeListeners = new Set();
    this._lastOptions = {};
  }

  async init() {
    if (this.ready && this.engine && !this.engine.killed) return;
    this.engine = spawn(process.execPath, [this.enginePath], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    });
    this.rl = readline.createInterface({ input: this.engine.stdout });
    this.rl.on('line', (line) => {
      const text = String(line || '').trim();
      for (const fn of this._activeListeners) {
        try { fn(text); } catch (_) {}
      }
    });
    this.engine.on('exit', () => {
      this.ready = false;
    });

    await this._sendAndWait('uci', (l) => l === 'uciok', 6000);
    await this._sendOption('UCI_ShowWDL', 'true');
    await this._sendAndWait('isready', (l) => l === 'readyok', 6000);
    this.ready = true;
  }

  _send(cmd) {
    if (!this.engine || !this.engine.stdin || this.engine.stdin.destroyed) {
      throw new Error('Stockfish engine is not initialized');
    }
    this.engine.stdin.write(`${cmd}\n`);
  }

  async _sendOption(name, value) {
    const key = `${name}:${value}`;
    if (this._lastOptions[name] === value) return;
    this._lastOptions[name] = value;
    this._send(`setoption name ${name} value ${value}`);
  }

  _sendAndWait(cmd, predicate, timeoutMs = 4000) {
    return new Promise((resolve, reject) => {
      const lines = [];
      const timer = setTimeout(() => {
        this._activeListeners.delete(handler);
        reject(new Error(`UCI command timed out: ${cmd}`));
      }, timeoutMs);

      const handler = (line) => {
        lines.push(line);
        if (predicate(line, lines)) {
          clearTimeout(timer);
          this._activeListeners.delete(handler);
          resolve(lines);
        }
      };

      this._activeListeners.add(handler);
      this._send(cmd);
    });
  }

  async _configureStrength(options = {}) {
    const multiPv = Math.max(1, Math.min(5, Number(options.multiPv || 3)));
    await this._sendOption('MultiPV', String(multiPv));

    if (typeof options.skillLevel === 'number') {
      const skill = Math.max(0, Math.min(20, Math.round(options.skillLevel)));
      await this._sendOption('Skill Level', String(skill));
    } else {
      await this._sendOption('Skill Level', '20');
    }

    if (typeof options.elo === 'number') {
      const elo = Math.max(1320, Math.min(3190, Math.round(options.elo)));
      await this._sendOption('UCI_LimitStrength', 'true');
      await this._sendOption('UCI_Elo', String(elo));
    } else {
      await this._sendOption('UCI_LimitStrength', 'false');
    }
  }

  /**
   * Analyzes a FEN position using Stockfish 19 NNUE + optional Syzygy endgame tablebase.
   * Serialized via internal queue so concurrent requests never interleave UCI output.
   */
  analyzePosition(fen, options = {}) {
    const task = this._queue.then(() => this._analyzeInternal(fen, options));
    this._queue = task.catch(() => {});
    return task;
  }

  async _analyzeInternal(fen, options = {}) {
    if (!this.ready) await this.init();

    const movetimeMs = Math.max(50, Math.min(5000, Number(options.movetimeMs || this.defaultMovetimeMs)));
    const depth = options.depth ? Math.max(1, Math.min(24, Number(options.depth))) : null;
    const multiPv = Math.max(1, Math.min(5, Number(options.multiPv || 3)));

    const chess = new Chess(fen);
    const turn = chess.turn(); // 'w' or 'b'

    if (chess.isGameOver()) {
      return {
        fen,
        turn,
        isGameOver: true,
        isCheckmate: chess.isCheckmate(),
        isDraw: chess.isDraw(),
        bestMove: null,
        bestSan: null,
        ponderMove: null,
        cp: chess.isCheckmate() ? (turn === 'w' ? -10000 : 10000) : 0,
        mate: chess.isCheckmate() ? 0 : null,
        evalText: chess.isCheckmate() ? 'Checkmate' : 'Draw',
        winPct: chess.isCheckmate() ? 0 : 50,
        lines: [],
        tablebase: { available: false }
      };
    }

    await this._configureStrength({ ...options, multiPv });
    await this._sendAndWait('isready', (l) => l === 'readyok', 3000);
    this._send(`position fen ${fen}`);

    const goCmd = depth ? `go depth ${depth}` : `go movetime ${movetimeMs}`;
    const rawLines = await this._sendAndWait(goCmd, (l) => l.startsWith('bestmove '), movetimeMs + 3500);

    const bestLine = rawLines.find((l) => l.startsWith('bestmove ')) || '';
    const bestMatch = bestLine.match(/^bestmove\s+(\S+)(?:\s+ponder\s+(\S+))?/);
    const bestMove = bestMatch && bestMatch[1] !== '(none)' ? bestMatch[1] : null;
    const ponderMove = bestMatch && bestMatch[2] ? bestMatch[2] : null;

    const pvByIndex = new Map();
    for (const raw of rawLines) {
      const parsed = parseInfoLine(raw);
      if (parsed) {
        pvByIndex.set(parsed.multipv, parsed);
      }
    }

    const lines = Array.from(pvByIndex.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([, info]) => {
        const sanPv = uciToSanLine(fen, info.pv);
        const whiteCp = info.cp !== null ? (turn === 'w' ? info.cp : -info.cp) : null;
        const whiteMate = info.mate !== null ? (turn === 'w' ? info.mate : -info.mate) : null;
        return {
          multipv: info.multipv,
          depth: info.depth,
          uci: info.pv[0] || bestMove,
          san: sanPv[0] || null,
          pv: info.pv,
          sanPv,
          cpSide: info.cp,
          mateSide: info.mate,
          cpWhite: whiteCp,
          mateWhite: whiteMate,
          evalText: formatEvalScore(whiteCp, whiteMate),
          evalSideText: formatEvalScore(info.cp, info.mate),
          wdl: info.wdl,
          winPctSide: info.wdl ? info.wdl.win : cpToWinPct(info.cp, info.mate)
        };
      });

    const primary = lines[0] || {
      uci: bestMove,
      san: uciToSanLine(fen, [bestMove])[0] || null,
      cpSide: 0,
      mateSide: null,
      cpWhite: 0,
      mateWhite: null,
      evalText: '0.00',
      evalSideText: '0.00',
      wdl: null,
      winPctSide: 50
    };

    let tablebase = { available: false };
    if (options.useTablebase !== false && countPiecesInFen(fen) <= 7) {
      tablebase = await queryEndgameTablebase(fen, options.fetchFn || global.fetch, 700);
    }

    return {
      fen,
      turn,
      isGameOver: false,
      bestMove: primary.uci || bestMove,
      bestSan: primary.san || (bestMove ? uciToSanLine(fen, [bestMove])[0] || null : null),
      ponderMove,
      cp: primary.cpWhite,
      mate: primary.mateWhite,
      cpSide: primary.cpSide,
      mateSide: primary.mateSide,
      evalText: primary.evalText,
      evalSideText: primary.evalSideText,
      winPct: primary.winPctSide,
      wdl: primary.wdl,
      lines,
      tablebase
    };
  }

  /**
   * Computes opponent's strongest threat if it were their turn right now (null-move check).
   */
  async analyzeOpponentThreat(fen, options = {}) {
    try {
      const parts = fen.split(' ');
      if (parts.length < 4) return null;
      const chess = new Chess(fen);
      if (chess.inCheck()) {
        return null; // Cannot pass turn while already in check
      }
      parts[1] = parts[1] === 'w' ? 'b' : 'w';
      parts[3] = '-'; // Clear en passant when flipping turn
      const flippedFen = parts.join(' ');
      // Validate legal flipped FEN before sending to Stockfish
      new Chess(flippedFen);
      const res = await this.analyzePosition(flippedFen, {
        movetimeMs: options.movetimeMs || 140,
        multiPv: 1,
        useTablebase: false
      });
      return {
        threatMove: res.bestMove,
        threatSan: res.bestSan,
        cpSide: res.cpSide,
        mateSide: res.mateSide,
        evalSideText: res.evalSideText
      };
    } catch (_) {
      return null;
    }
  }

  async dispose() {
    this.ready = false;
    if (this.rl) {
      try { this.rl.close(); } catch (_) {}
      this.rl = null;
    }
    if (this.engine) {
      try { this._send('quit'); } catch (_) {}
      try { this.engine.kill(); } catch (_) {}
      this.engine = null;
    }
    this._activeListeners.clear();
  }
}

module.exports = {
  ChessEngineService,
  formatEvalScore,
  cpToWinPct,
  lookupOpening,
  queryEndgameTablebase,
  countPiecesInFen
};
