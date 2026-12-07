const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');

const VISION_SCRIPT = path.join(__dirname, '..', 'resources', 'app', 'services', 'chess_vision.py');

function runVision(payload) {
  const out = execFileSync('python', [VISION_SCRIPT], {
    input: JSON.stringify(payload),
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024
  });
  return JSON.parse(out.trim());
}

describe('chess_vision.py (2D Auto-Detect + 3D Perspective Warp + Square Diffing)', () => {
  test('auto-detects 2D board, detects e2->e4 diff, and maps squares to screen pixels', () => {
    const genCode = `
import base64, io, json
from PIL import Image, ImageDraw

img = Image.new("RGB", (640, 480), (24, 24, 30))
draw = ImageDraw.Draw(img)
bx, by, cell = 120, 40, 50  # 400x400 board at (120, 40)

def draw_board(pawn_row):
    im = img.copy()
    d = ImageDraw.Draw(im)
    for r in range(8):
        for c in range(8):
            col = (240, 217, 181) if (r + c) % 2 == 0 else (181, 136, 99)
            x0, y0 = bx + c * cell, by + r * cell
            d.rectangle([x0, y0, x0 + cell - 1, y0 + cell - 1], fill=col)
    # Draw white pieces on bottom ranks (row 6 and 7) and black on top (0 and 1)
    for c in range(8):
        # Black pieces
        d.ellipse([bx + c*cell + 10, by + 10, bx + (c+1)*cell - 10, by + cell - 10], fill=(30,30,30))
        d.ellipse([bx + c*cell + 12, by + cell + 12, bx + (c+1)*cell - 12, by + 2*cell - 12], fill=(30,30,30))
        # White back rank
        d.ellipse([bx + c*cell + 10, by + 7*cell + 10, bx + (c+1)*cell - 10, by + 8*cell - 10], fill=(250,250,250), outline=(20,20,20))
        # White pawns (move e2 -> e4 when pawn_row == 4 for col 4)
        pr = pawn_row if c == 4 else 6
        d.ellipse([bx + c*cell + 12, by + pr*cell + 12, bx + (c+1)*cell - 12, by + (pr+1)*cell - 12], fill=(250,250,250), outline=(20,20,20))
    buf = io.BytesIO()
    im.save(buf, format="JPEG", quality=95)
    return base64.b64encode(buf.getvalue()).decode("ascii")

print(json.dumps({"f1": draw_board(6), "f2": draw_board(4)}))
`;
    const frames = JSON.parse(execFileSync('python', ['-c', genCode], { encoding: 'utf8' }));

    const cal = runVision({ action: 'calibrate_auto', imageBase64: frames.f1 });
    assert.equal(cal.ok, true);
    assert.ok(Array.isArray(cal.corners) && cal.corners.length === 4);

    // Explicitly set exact corners to test perspective diff deterministically too
    const corners = [[120, 40], [520, 40], [520, 440], [120, 440]];
    const d1 = runVision({
      action: 'diff_frame',
      imageBase64: frames.f1,
      corners,
      orientation: 'white'
    });
    assert.equal(d1.ok, true);

    const d2 = runVision({
      action: 'diff_frame',
      imageBase64: frames.f2,
      prevSignatures: d1.signatures,
      corners,
      orientation: 'white'
    });
    assert.equal(d2.ok, true);
    const topTwo = d2.changedSquares.slice(0, 2).map((s) => s.square).sort();
    assert.deepEqual(topTwo, ['e2', 'e4']);

    // Verify inverse homography square->screen center
    const mapped = runVision({
      action: 'square_to_screen',
      corners,
      orientation: 'white',
      squares: ['e2', 'e4']
    });
    assert.equal(mapped.ok, true);
    assert.ok(Math.abs(mapped.points.e2.x - 345) <= 3);
    assert.ok(Math.abs(mapped.points.e2.y - 365) <= 3);
    assert.ok(Math.abs(mapped.points.e4.x - 345) <= 3);
    assert.ok(Math.abs(mapped.points.e4.y - 265) <= 3);
  });

  test('supports perspective-warped 3D angled Roblox quad board diffing', () => {
    const genQuadCode = `
import base64, io, json
import numpy as np
from PIL import Image, ImageDraw

# Render flat 400x400 board first, then warp into a 3D trapezoid inside 800x600
def render_quad(moved_e4):
    flat = Image.new("RGB", (400, 400), (240, 217, 181))
    d = ImageDraw.Draw(flat)
    cell = 50
    for r in range(8):
        for c in range(8):
            col = (240, 217, 181) if (r + c) % 2 == 0 else (181, 136, 99)
            d.rectangle([c*cell, r*cell, (c+1)*cell-1, (r+1)*cell-1], fill=col)
    pr = 4 if moved_e4 else 6
    d.ellipse([4*cell+10, pr*cell+10, 5*cell-10, (pr+1)*cell-10], fill=(255,255,255), outline=(0,0,0))

    # Projective transform from flat (0,0)-(400,400) to trapezoid [(220,120),(580,120),(680,480),(120,480)]
    dst_pts = [(220,120), (580,120), (680,480), (120,480)]
    src_pts = [(0,0), (400,0), (400,400), (0,400)]
    matrix = []
    for (x, y), (u, v) in zip(dst_pts, src_pts):
        matrix.append([x, y, 1, 0, 0, 0, -u*x, -u*y])
        matrix.append([0, 0, 0, x, y, 1, -v*x, -v*y])
    A = np.array(matrix, dtype=float)
    B = np.array([val for uv in src_pts for val in uv], dtype=float)
    coeffs = np.linalg.solve(A, B)

    bg = Image.new("RGB", (800, 600), (20, 30, 40))
    warped = flat.transform((800, 600), Image.Transform.PERSPECTIVE, coeffs, Image.Resampling.BILINEAR)
    # Composite warped quad mask
    mask = Image.new("L", (400, 400), 255)
    warped_mask = mask.transform((800, 600), Image.Transform.PERSPECTIVE, coeffs, Image.Resampling.NEAREST)
    bg.paste(warped, (0, 0), warped_mask)

    buf = io.BytesIO()
    bg.save(buf, format="JPEG", quality=95)
    return base64.b64encode(buf.getvalue()).decode("ascii")

print(json.dumps({"f1": render_quad(False), "f2": render_quad(True)}))
`;
    const frames = JSON.parse(execFileSync('python', ['-c', genQuadCode], { encoding: 'utf8' }));
    const corners = [[220, 120], [580, 120], [680, 480], [120, 480]];

    const d1 = runVision({ action: 'diff_frame', imageBase64: frames.f1, corners, orientation: 'white' });
    const d2 = runVision({
      action: 'diff_frame',
      imageBase64: frames.f2,
      prevSignatures: d1.signatures,
      corners,
      orientation: 'white'
    });
    assert.equal(d2.ok, true);
    const topTwo = d2.changedSquares.slice(0, 2).map((s) => s.square).sort();
    assert.deepEqual(topTwo, ['e2', 'e4']);
  });
});
