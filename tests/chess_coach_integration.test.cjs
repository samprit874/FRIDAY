const { test, describe, after } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');

const { ChessCoachService } = require('../resources/app/services/chess_coach_service.cjs');

function renderBoardPair() {
  const py = `
import base64, io, json
from PIL import Image, ImageDraw

def make_frame(e4_moved=False, e5_moved=False):
    im = Image.new("RGB", (640, 480), (20, 22, 28))
    d = ImageDraw.Draw(im)
    bx, by, cell = 120, 40, 50
    for r in range(8):
        for c in range(8):
            col = (240, 217, 181) if (r + c) % 2 == 0 else (181, 136, 99)
            d.rectangle([bx+c*cell, by+r*cell, bx+(c+1)*cell-1, by+(r+1)*cell-1], fill=col)
    for c in range(8):
        # Black back rank + pawns
        d.ellipse([bx+c*cell+10, by+10, bx+(c+1)*cell-10, by+cell-10], fill=(28,28,28))
        br = 3 if (e5_moved and c == 4) else 1
        d.ellipse([bx+c*cell+12, by+br*cell+12, bx+(c+1)*cell-12, by+(br+1)*cell-12], fill=(28,28,28))
        # White back rank + pawns
        d.ellipse([bx+c*cell+10, by+7*cell+10, bx+(c+1)*cell-10, by+8*cell-10], fill=(250,250,250), outline=(20,20,20))
        wr = 4 if (e4_moved and c == 4) else 6
        d.ellipse([bx+c*cell+12, by+wr*cell+12, bx+(c+1)*cell-12, by+(wr+1)*cell-12], fill=(250,250,250), outline=(20,20,20))
    buf = io.BytesIO()
    im.save(buf, format="JPEG", quality=95)
    return base64.b64encode(buf.getvalue()).decode("ascii")

print(json.dumps({
    "start": make_frame(False, False),
    "afterE4": make_frame(True, False),
    "afterE5": make_frame(True, True)
}))
`;
  return JSON.parse(execFileSync('python', ['-c', py], { encoding: 'utf8' }));
}

describe('ChessCoachService End-to-End Pipeline', () => {
  let coach;

  after(async () => {
    if (coach) {
      await coach.stopSession();
      await coach.dispose();
    }
  });

  test('tracks live frame -> e4 -> opponent e5 -> Stockfish recommendation + overlay + spoken callout', async () => {
    const frames = renderBoardPair();
    const overlayUpdates = [];
    const adviceEvents = [];

    coach = new ChessCoachService({ defaultMovetimeMs: 180 });
    coach.on('overlay_update', (p) => overlayUpdates.push(p));
    coach.on('coach_advice', (a) => adviceEvents.push(a));

    const startRes = await coach.startSession({
      playerColor: 'w',
      corners: [[120, 40], [520, 40], [520, 440], [120, 440]],
      frameBase64: frames.start,
      timeControl: 'blitz'
    });
    assert.equal(startRes.ok, true);
    assert.ok(startRes.analysis.bestMove);
    assert.ok(overlayUpdates.length >= 1);

    // Player plays e4
    const r1 = await coach.processFrame(frames.afterE4);
    assert.equal(r1.moveDetected, true);
    assert.equal(r1.move.san, 'e4');
    assert.equal(r1.isOpponentMove, false);

    // Opponent plays e5 -> should trigger Stockfish analysis + coach_advice + green/red arrows
    const r2 = await coach.processFrame(frames.afterE5);
    assert.equal(r2.moveDetected, true);
    assert.equal(r2.move.san, 'e5');
    assert.equal(r2.isOpponentMove, true);
    assert.ok(r2.analysis.bestMove);
    assert.ok(r2.overlay.arrows.some((a) => a.type === 'best' && a.fromPt && a.toPt));
    assert.ok(adviceEvents.length >= 1);
    assert.match(adviceEvents[adviceEvents.length - 1].spokenText, /e5/i);

    const review = coach.getGameReview();
    assert.equal(review.totalMoves, 2);
    assert.match(review.pgn, /1\. e4 e5/);
  });

  test('detects blunder when player plays a terrible move and emits blunder alert', async () => {
    coach = coach || new ChessCoachService({ defaultMovetimeMs: 180 });
    // Fool's mate setup: 1. f3 e5 2. g4??
    await coach.resyncFromFen('rnbqkbnr/pppp1ppp/8/4p3/8/5P2/PPPPP1PP/RNBQKBNR w KQkq - 0 2', 'w');
    const reviewBefore = await coach.analyzeCurrentPosition();
    assert.ok(reviewBefore.bestMove);

    const res = await coach.applyManualMoveAndCoach('g4');
    assert.equal(res.move.san, 'g4');
    assert.equal(res.move.quality, 'Blunder');
    assert.ok(res.overlay.blunderWarning);
  });
});
