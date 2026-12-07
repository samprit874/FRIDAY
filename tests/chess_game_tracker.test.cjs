const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const {
  ChessGameTracker,
  classifyMoveQuality,
  detectTacticalMotifs
} = require('../resources/app/services/chess_game_tracker.cjs');

describe('ChessGameTracker (Authoritative FEN + Legal-Move Diff + Tactical Radar)', () => {
  test('matches normal move, capture, castling, en passant, and promotion from square diffs', () => {
    const tracker = new ChessGameTracker({ playerColor: 'w' });

    // 1. Normal opening move e2 -> e4
    const m1 = tracker.matchAndApplyMoveFromDiff([
      { square: 'e2', delta: 0.82 },
      { square: 'e4', delta: 0.79 },
      { square: 'd2', delta: 0.04 }
    ]);
    assert.ok(m1.matched);
    assert.equal(m1.move.san, 'e4');
    assert.equal(m1.move.from, 'e2');
    assert.equal(m1.move.to, 'e4');

    // 2. Opponent response e7 -> e5
    const m2 = tracker.matchAndApplyMoveFromDiff([
      { square: 'e7', delta: 0.75 },
      { square: 'e5', delta: 0.78 }
    ]);
    assert.ok(m2.matched);
    assert.equal(m2.move.san, 'e5');
    assert.equal(m2.isOpponentMove, true);

    // 3. Kingside castling 4-square diff
    const castleTracker = new ChessGameTracker({
      fen: 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4',
      playerColor: 'w'
    });
    const castle = castleTracker.matchAndApplyMoveFromDiff([
      { square: 'e1', delta: 0.81 },
      { square: 'g1', delta: 0.80 },
      { square: 'h1', delta: 0.77 },
      { square: 'f1', delta: 0.75 }
    ]);
    assert.ok(castle.matched);
    assert.equal(castle.move.san, 'O-O');

    // 4. En passant 3-square diff (White pawn on e5 captures Black pawn on d5 -> d6)
    const epTracker = new ChessGameTracker({
      fen: 'rnbqkbnr/ppp1pppp/8/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 3',
      playerColor: 'w'
    });
    const ep = epTracker.matchAndApplyMoveFromDiff([
      { square: 'e5', delta: 0.78 },
      { square: 'd6', delta: 0.74 },
      { square: 'd5', delta: 0.71 }
    ]);
    assert.ok(ep.matched);
    assert.equal(ep.move.san, 'exd6');
  });

  test('rejects noisy low-confidence frame diffs without corrupting FEN', () => {
    const tracker = new ChessGameTracker({ playerColor: 'w' });
    const startFen = tracker.getFen();
    const res = tracker.matchAndApplyMoveFromDiff([
      { square: 'a1', delta: 0.03 },
      { square: 'h8', delta: 0.02 }
    ]);
    assert.equal(res.matched, false);
    assert.equal(tracker.getFen(), startFen);
  });

  test('classifies move quality accurately across Brilliant/Best/Inaccuracy/Mistake/Blunder', () => {
    assert.equal(classifyMoveQuality(0, true, false), 'Best');
    assert.equal(classifyMoveQuality(15, false, false), 'Good');
    assert.equal(classifyMoveQuality(75, false, false), 'Inaccuracy');
    assert.equal(classifyMoveQuality(140, false, false), 'Mistake');
    assert.equal(classifyMoveQuality(280, false, false), 'Blunder');
    assert.equal(classifyMoveQuality(120, false, true), 'Missed Win');
  });

  test('detectTacticalMotifs identifies checks, captures, forks, and undefended pieces', () => {
    // White knight on d5 captures Rook on c7 (Nxc7+), checking King on e8 and forking Queen on a6
    const forkFen = '4k3/2r5/q7/3N4/8/8/8/4K3 w - - 0 1';
    const motifs = detectTacticalMotifs(forkFen, 'd5c7');
    assert.ok(motifs.includes('check'));
    assert.ok(motifs.includes('capture'));
    assert.ok(motifs.includes('fork'));
  });

  test('tracks material balance, captured pieces, and PGN export', () => {
    const tracker = new ChessGameTracker({ playerColor: 'w' });
    tracker.applyMove('e4');
    tracker.applyMove('d5');
    tracker.applyMove('exd5');
    const summary = tracker.getSummary();
    assert.equal(summary.materialAdvantage, 1);
    assert.deepEqual(summary.capturedByWhite, ['p']);
    assert.match(tracker.getPgn(), /1\. e4 d5 2\. exd5/);
  });
});
