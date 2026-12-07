'use strict';

const { Chess } = require('chess.js');

const PIECE_VALUES = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0
};

/**
 * Classifies move quality from centipawn loss (from the mover's perspective).
 */
function classifyMoveQuality(cpLoss = 0, isBest = false, hadMissedMate = false, isSacrificeBest = false) {
  if (hadMissedMate && !isBest) return 'Missed Win';
  if (isBest && isSacrificeBest) return 'Brilliant';
  if (isBest || cpLoss <= 5) return 'Best';
  if (cpLoss <= 25) return 'Good';
  if (cpLoss <= 95) return 'Inaccuracy';
  if (cpLoss <= 195) return 'Mistake';
  return 'Blunder';
}

function getExpectedSquaresForMove(move) {
  const squares = [move.from, move.to];
  if (move.flags && move.flags.includes('k')) {
    const rank = move.from[1];
    squares.push(`h${rank}`, `f${rank}`);
  } else if (move.flags && move.flags.includes('q')) {
    const rank = move.from[1];
    squares.push(`a${rank}`, `d${rank}`);
  } else if (move.flags && move.flags.includes('e')) {
    // En passant captured pawn sits on destination file and origin rank
    squares.push(`${move.to[0]}${move.from[1]}`);
  }
  return Array.from(new Set(squares));
}

/**
 * Detects tactical motifs produced by playing `moveUci` in `fen`.
 */
function detectTacticalMotifs(fen, moveUci) {
  const motifs = [];
  if (!fen || !moveUci || moveUci.length < 4) return motifs;
  try {
    const chess = new Chess(fen);
    const from = moveUci.slice(0, 2);
    const to = moveUci.slice(2, 4);
    const promotion = moveUci.length > 4 ? moveUci[4] : undefined;
    const moverColor = chess.turn();
    const enemyColor = moverColor === 'w' ? 'b' : 'w';

    const played = chess.move({ from, to, promotion });
    if (!played) return motifs;

    if (chess.isCheckmate()) motifs.push('checkmate');
    else if (chess.inCheck()) motifs.push('check');

    if (played.captured) motifs.push('capture');
    if (played.promotion) motifs.push('promotion');
    if (played.flags && (played.flags.includes('k') || played.flags.includes('q'))) {
      motifs.push('castling');
    }

    // Fork detection: inspect enemy valuable pieces/king attacked from `to`
    // Flip turn to inspect attacks by `moverColor` from `to` using chess.js `attackers`
    const files = 'abcdefgh';
    let highValueTargets = 0;
    for (let f = 0; f < 8; f++) {
      for (let r = 1; r <= 8; r++) {
        const sq = `${files[f]}${r}`;
        const target = chess.get(sq);
        if (!target || target.color !== enemyColor) continue;
        // Check if `to` square attacks `sq`
        if (doesPieceAttackSquare(chess, to, played.piece, moverColor, sq)) {
          const val = PIECE_VALUES[target.type] || 0;
          if (target.type === 'k' || val >= 3) {
            highValueTargets++;
          }
        }
      }
    }
    if (highValueTargets >= 2) {
      motifs.push('fork');
    }

    return motifs;
  } catch (_) {
    return motifs;
  }
}

function doesPieceAttackSquare(chess, fromSq, pieceType, color, targetSq) {
  const ff = fromSq.charCodeAt(0) - 97;
  const fr = parseInt(fromSq[1], 10) - 1;
  const tf = targetSq.charCodeAt(0) - 97;
  const tr = parseInt(targetSq[1], 10) - 1;
  const df = tf - ff;
  const dr = tr - fr;
  const adf = Math.abs(df);
  const adr = Math.abs(dr);

  if (df === 0 && dr === 0) return false;

  if (pieceType === 'n') {
    return (adf === 1 && adr === 2) || (adf === 2 && adr === 1);
  }
  if (pieceType === 'k') {
    return adf <= 1 && adr <= 1;
  }
  if (pieceType === 'p') {
    const dir = color === 'w' ? 1 : -1;
    return dr === dir && adf === 1;
  }

  const isDiag = adf === adr;
  const isOrtho = df === 0 || dr === 0;
  if (pieceType === 'b' && !isDiag) return false;
  if (pieceType === 'r' && !isOrtho) return false;
  if (pieceType === 'q' && !isDiag && !isOrtho) return false;

  const stepF = df === 0 ? 0 : (df > 0 ? 1 : -1);
  const stepR = dr === 0 ? 0 : (dr > 0 ? 1 : -1);
  let cf = ff + stepF;
  let cr = fr + stepR;
  const files = 'abcdefgh';
  while (cf !== tf || cr !== tr) {
    const midSq = `${files[cf]}${cr + 1}`;
    if (chess.get(midSq)) return false;
    cf += stepF;
    cr += stepR;
  }
  return true;
}

class ChessGameTracker {
  constructor(options = {}) {
    this.chess = new Chess(options.fen || undefined);
    this.playerColor = options.playerColor === 'b' ? 'b' : 'w';
    this.moveRecords = [];
  }

  setPlayerColor(color) {
    if (color === 'w' || color === 'b') {
      this.playerColor = color;
    }
  }

  getFen() {
    return this.chess.fen();
  }

  getTurn() {
    return this.chess.turn();
  }

  isPlayerTurn() {
    return this.chess.turn() === this.playerColor;
  }

  getPgn() {
    return this.chess.pgn();
  }

  getSanHistory() {
    return this.chess.history();
  }

  resyncFen(newFen, playerColor = null) {
    const validated = new Chess(newFen);
    this.chess = validated;
    if (playerColor === 'w' || playerColor === 'b') {
      this.playerColor = playerColor;
    }
    this.moveRecords = [];
    return this.getFen();
  }

  applyMove(moveInput, annotation = {}) {
    const move = this.chess.move(moveInput);
    if (!move) return null;
    const isOpponentMove = move.color !== this.playerColor;
    const record = {
      ply: this.moveRecords.length + 1,
      uci: `${move.from}${move.to}${move.promotion || ''}`,
      san: move.san,
      from: move.from,
      to: move.to,
      color: move.color,
      piece: move.piece,
      captured: move.captured || null,
      promotion: move.promotion || null,
      isOpponentMove,
      fenAfter: this.chess.fen(),
      quality: annotation.quality || null,
      cpLoss: typeof annotation.cpLoss === 'number' ? annotation.cpLoss : null,
      evalText: annotation.evalText || null,
      timestamp: Date.now()
    };
    this.moveRecords.push(record);
    return record;
  }

  /**
   * Matches ranked visual square-diff scores [{ square, delta }] against legal chess moves.
   */
  matchAndApplyMoveFromDiff(changedSquares = [], options = {}) {
    const minSquareDelta = options.minSquareDelta || 0.12;
    const minAvgDelta = options.minAvgDelta || 0.22;

    const deltaMap = new Map();
    for (const item of changedSquares) {
      if (!item || !item.square) continue;
      deltaMap.set(item.square, Number(item.delta || 0));
    }

    const activeChanged = Array.from(deltaMap.entries())
      .filter(([, d]) => d >= minSquareDelta)
      .sort((a, b) => b[1] - a[1]);

    if (activeChanged.length < 2) {
      return { matched: false, reason: 'insufficient_changed_squares' };
    }

    const legalMoves = this.chess.moves({ verbose: true });
    if (legalMoves.length === 0) {
      return { matched: false, reason: 'no_legal_moves' };
    }

    const scored = [];
    for (const mv of legalMoves) {
      // Prefer queen promotion automatically when visually ambiguous
      if (mv.promotion && mv.promotion !== 'q') continue;

      const expected = getExpectedSquaresForMove(mv);
      const deltas = expected.map((sq) => deltaMap.get(sq) || 0);
      const minExpected = Math.min(...deltas);
      const avgExpected = deltas.reduce((a, b) => a + b, 0) / expected.length;

      if (minExpected < minSquareDelta || avgExpected < minAvgDelta) continue;

      const expectedSet = new Set(expected);
      let unexpectedPenalty = 0;
      for (const [sq, d] of activeChanged.slice(0, 6)) {
        if (!expectedSet.has(sq)) {
          unexpectedPenalty += d * 0.65;
        }
      }

      const totalScore = deltas.reduce((a, b) => a + b, 0) - unexpectedPenalty;
      scored.push({ mv, expected, avgExpected, totalScore });
    }

    if (scored.length === 0) {
      return { matched: false, reason: 'no_matching_legal_move' };
    }

    scored.sort((a, b) => b.totalScore - a.totalScore);
    const best = scored[0];
    const runnerUp = scored[1];

    // If two genuinely different moves tie closely, require vision resync instead of guessing
    if (runnerUp && (best.totalScore - runnerUp.totalScore) < 0.08 &&
        (best.mv.from !== runnerUp.mv.from || best.mv.to !== runnerUp.mv.to)) {
      return {
        matched: false,
        reason: 'ambiguous_diff',
        candidates: [best.mv.san, runnerUp.mv.san]
      };
    }

    const record = this.applyMove({
      from: best.mv.from,
      to: best.mv.to,
      promotion: best.mv.promotion
    });

    return {
      matched: true,
      move: record,
      isOpponentMove: record.isOpponentMove,
      confidence: Math.round(Math.min(1, best.avgExpected) * 100) / 100,
      fen: this.getFen(),
      pgn: this.getPgn()
    };
  }

  getSummary() {
    const board = this.chess.board();
    let whiteMat = 0;
    let blackMat = 0;
    const onBoardCounts = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } };

    for (const row of board) {
      for (const cell of row) {
        if (!cell) continue;
        const val = PIECE_VALUES[cell.type] || 0;
        if (cell.color === 'w') whiteMat += val;
        else blackMat += val;
        if (cell.type !== 'k') {
          onBoardCounts[cell.color][cell.type]++;
        }
      }
    }

    const startCounts = { p: 8, n: 2, b: 2, r: 2, q: 1 };
    const capturedByWhite = [];
    const capturedByBlack = [];
    for (const t of ['q', 'r', 'b', 'n', 'p']) {
      const missingBlack = Math.max(0, startCounts[t] - onBoardCounts.b[t]);
      for (let i = 0; i < missingBlack; i++) capturedByWhite.push(t);
      const missingWhite = Math.max(0, startCounts[t] - onBoardCounts.w[t]);
      for (let i = 0; i < missingWhite; i++) capturedByBlack.push(t);
    }

    return {
      fen: this.getFen(),
      turn: this.getTurn(),
      playerColor: this.playerColor,
      isPlayerTurn: this.isPlayerTurn(),
      inCheck: this.chess.inCheck(),
      isGameOver: this.chess.isGameOver(),
      isCheckmate: this.chess.isCheckmate(),
      isDraw: this.chess.isDraw(),
      materialAdvantage: this.playerColor === 'w' ? (whiteMat - blackMat) : (blackMat - whiteMat),
      whiteMaterial: whiteMat,
      blackMaterial: blackMat,
      capturedByWhite,
      capturedByBlack,
      moveCount: this.moveRecords.length,
      moves: this.moveRecords.slice(-12),
      allMoves: this.moveRecords
    };
  }
}

module.exports = {
  ChessGameTracker,
  classifyMoveQuality,
  detectTacticalMotifs,
  getExpectedSquaresForMove
};
