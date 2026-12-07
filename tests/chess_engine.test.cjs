const { test, describe, after } = require('node:test');
const assert = require('node:assert/strict');

const {
  ChessEngineService,
  formatEvalScore,
  lookupOpening,
  queryEndgameTablebase,
  countPiecesInFen
} = require('../resources/app/services/chess_engine.cjs');

describe('ChessEngineService (Stockfish NNUE + Opening Book + Tablebase)', () => {
  let sharedEngine;

  after(async () => {
    if (sharedEngine) {
      await sharedEngine.dispose();
    }
  });

  test('formatEvalScore formats centipawn and mate scores cleanly', () => {
    assert.equal(formatEvalScore(145, null), '+1.45');
    assert.equal(formatEvalScore(-230, null), '-2.30');
    assert.equal(formatEvalScore(0, null), '0.00');
    assert.equal(formatEvalScore(null, 3), 'M3');
    assert.equal(formatEvalScore(null, -2), '-M2');
  });

  test('lookupOpening matches longest ECO opening line and suggests book continuation', () => {
    const match = lookupOpening(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6']);
    assert.equal(match.eco, 'C55');
    assert.match(match.name, /Two Knights/i);

    const sicilian = lookupOpening(['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6']);
    assert.equal(sicilian.eco, 'B90');
    assert.match(sicilian.name, /Najdorf/i);
  });

  test('countPiecesInFen accurately counts pieces for endgame tablebase eligibility', () => {
    assert.equal(countPiecesInFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'), 32);
    assert.equal(countPiecesInFen('8/8/8/8/4k3/8/4P3/4K3 w - - 0 1'), 3);
  });

  test('queryEndgameTablebase returns WDL/DTZ best move from API and falls back safely offline', async () => {
    const mockFetch = async () => ({
      ok: true,
      json: async () => ({
        category: 'win',
        dtz: 15,
        dtm: 19,
        moves: [
          { uci: 'e2e4', san: 'e4', category: 'loss', dtz: -14, dtm: -18 }
        ]
      })
    });

    const tb = await queryEndgameTablebase('8/8/8/8/4k3/8/4P3/4K3 w - - 0 1', mockFetch);
    assert.equal(tb.available, true);
    assert.equal(tb.category, 'win');
    assert.equal(tb.bestMove, 'e2e4');
    assert.equal(tb.bestSan, 'e4');

    const offlineTb = await queryEndgameTablebase(
      '8/8/8/8/4k3/8/4P3/4K3 w - - 0 1',
      async () => { throw new Error('network down'); }
    );
    assert.equal(offlineTb.available, false);
  });

  test('Stockfish finds forced mate-in-1 and returns Multi-PV + WDL', async () => {
    sharedEngine = new ChessEngineService({ defaultMovetimeMs: 250 });
    await sharedEngine.init();

    // White to move: Qxf7# (Scholar's mate position)
    const mateInOneFen = 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4';
    const result = await sharedEngine.analyzePosition(mateInOneFen, {
      movetimeMs: 300,
      multiPv: 3
    });

    assert.equal(result.bestMove, 'h5f7');
    assert.equal(result.mate, 1);
    assert.equal(result.evalText, 'M1');
    assert.ok(Array.isArray(result.lines) && result.lines.length >= 1);
    assert.equal(result.lines[0].uci, 'h5f7');
    assert.ok(result.winPct >= 95);
  });

  test('Stockfish supports skill/ELO configuration and opponent threat check', async () => {
    if (!sharedEngine) {
      sharedEngine = new ChessEngineService({ defaultMovetimeMs: 200 });
      await sharedEngine.init();
    }

    // Black just played Qh4?? or White has hanging piece on e4
    const fen = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
    const res = await sharedEngine.analyzePosition(fen, {
      movetimeMs: 180,
      multiPv: 2,
      elo: 2400
    });
    assert.ok(res.bestMove && res.bestMove.length >= 4);
    assert.ok(typeof res.winPct === 'number');
  });
});
