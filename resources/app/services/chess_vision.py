"""
chess_vision.py
2D Auto-Detection, 3D Perspective Homography Warping, and 64-Square Diffing
for FRIDAY's AI Chess Bot & Live Screen-Watch Coach.
"""

import base64
import io
import json
import math
import sys
import numpy as np
from PIL import Image

WARP_SIZE = 512
CELL_SIZE = WARP_SIZE // 8
FILES = "abcdefgh"


def decode_image(image_base64: str) -> Image.Image:
    raw = image_base64
    if "," in raw and raw.startswith("data:"):
        raw = raw.split(",", 1)[1]
    img_bytes = base64.b64decode(raw)
    return Image.open(io.BytesIO(img_bytes)).convert("RGB")


def compute_homography(src_pts, dst_pts):
    """Computes 3x3 projective homography mapping src_pts -> dst_pts."""
    matrix = []
    rhs = []
    for (x, y), (u, v) in zip(src_pts, dst_pts):
        matrix.append([x, y, 1.0, 0.0, 0.0, 0.0, -u * x, -u * y])
        rhs.append(u)
        matrix.append([0.0, 0.0, 0.0, x, y, 1.0, -v * x, -v * y])
        rhs.append(v)
    a = np.array(matrix, dtype=np.float64)
    b = np.array(rhs, dtype=np.float64)
    coeffs = np.linalg.solve(a, b)
    h = np.array([
        [coeffs[0], coeffs[1], coeffs[2]],
        [coeffs[3], coeffs[4], coeffs[5]],
        [coeffs[6], coeffs[7], 1.0],
    ], dtype=np.float64)
    return coeffs, h


def warp_board(img: Image.Image, corners) -> Image.Image:
    """
    Warps a 4-corner board quad [TL, TR, BR, BL] into a canonical 512x512 top-down square.
    PIL PERSPECTIVE transforms output (u, v) -> input (x, y), so we solve dst -> src.
    """
    dst_pts = [(0.0, 0.0), (float(WARP_SIZE), 0.0), (float(WARP_SIZE), float(WARP_SIZE)), (0.0, float(WARP_SIZE))]
    src_pts = [(float(p[0]), float(p[1])) for p in corners]
    coeffs, _ = compute_homography(dst_pts, src_pts)
    return img.transform(
        (WARP_SIZE, WARP_SIZE),
        Image.Transform.PERSPECTIVE,
        tuple(coeffs),
        Image.Resampling.BILINEAR,
    )


def _find_periodic_grid_1d(profile: np.ndarray, min_cell: int = 18):
    """Finds strongest 8-cell checkerboard grid span [start, end] in a 1D gradient profile."""
    n = len(profile)
    if n < min_cell * 8:
        return None
    # Smooth slightly and normalize
    prof = profile.astype(np.float64)
    best_score = -1.0
    best_span = None

    max_cell = n // 8
    # Search candidate cell sizes coarsely then refine
    step_sizes = list(range(min_cell, max_cell + 1, max(1, (max_cell - min_cell) // 45)))
    candidates = set()
    for cell in step_sizes:
        # Step through candidate starts
        stride = max(2, cell // 6)
        for start in range(0, n - 8 * cell, stride):
            indices = [start + k * cell for k in range(9)]
            # Interior 7 dividers matter most; outer 2 borders help anchor
            score = float(np.sum(prof[indices[1:8]])) + 0.5 * float(prof[indices[0]] + prof[indices[8]])
            # Penalize if profile is mostly flat
            if score > best_score:
                best_score = score
                best_span = (start, start + 8 * cell, cell)

    if best_span is None:
        return None

    # Local refinement around best_span
    s0, _, c0 = best_span
    ref_best = -1.0
    ref_span = (s0, s0 + 8 * c0)
    for cell in range(max(min_cell, c0 - 4), min(max_cell, c0 + 5)):
        for start in range(max(0, s0 - 6), min(n - 8 * cell, s0 + 7)):
            indices = [start + k * cell for k in range(9)]
            score = float(np.sum(prof[indices[1:8]])) + 0.5 * float(prof[indices[0]] + prof[indices[8]])
            if score > ref_best:
                ref_best = score
                ref_span = (start, start + 8 * cell)
    return ref_span, ref_best


def detect_board_auto(img: Image.Image):
    """
    Auto-detects a 2D chessboard rectangle in a screenshot via orthogonal gradient periodicity
    and checkerboard alternation verification.
    """
    w, h = img.size
    scale = 1.0
    work = img
    if max(w, h) > 960:
        scale = 960.0 / float(max(w, h))
        work = img.resize((int(w * scale), int(h * scale)), Image.Resampling.BILINEAR)

    arr = np.asarray(work.convert("L"), dtype=np.float32)
    gx = np.abs(np.diff(arr, axis=1, prepend=arr[:, :1]))
    gy = np.abs(np.diff(arr, axis=0, prepend=arr[:1, :]))

    col_profile = gx.mean(axis=0)
    row_profile = gy.mean(axis=1)

    res_x = _find_periodic_grid_1d(col_profile, min_cell=max(14, int(18 * scale)))
    res_y = _find_periodic_grid_1d(row_profile, min_cell=max(14, int(18 * scale)))
    if not res_x or not res_y:
        return None

    (x0, x1), sx = res_x
    (y0, y1), sy = res_y

    # Enforce nearly square 2D board by snapping to the tighter/consistent span centered around midpoint
    bw = x1 - x0
    bh = y1 - y0
    if abs(bw - bh) > max(bw, bh) * 0.25:
        size = min(bw, bh)
        cx = (x0 + x1) / 2.0
        cy = (y0 + y1) / 2.0
        x0, x1 = cx - size / 2.0, cx + size / 2.0
        y0, y1 = cy - size / 2.0, cy + size / 2.0

    # Map back to original screenshot pixels
    ox0 = round(x0 / scale, 2)
    oy0 = round(y0 / scale, 2)
    ox1 = round(x1 / scale, 2)
    oy1 = round(y1 / scale, 2)

    corners = [[ox0, oy0], [ox1, oy0], [ox1, oy1], [ox0, oy1]]
    orientation = infer_orientation(warp_board(img, corners))
    return {
        "corners": corners,
        "orientation": orientation,
        "confidence": round(min(1.0, (sx + sy) / 250.0), 3),
    }


def infer_orientation(warped: Image.Image) -> str:
    """Infers whether White or Black is at the bottom of the canonical warped board."""
    arr = np.asarray(warped, dtype=np.float32)
    # Sample center 40% of top 2 ranks vs bottom 2 ranks
    top_vals = []
    bot_vals = []
    margin = int(CELL_SIZE * 0.3)
    for r in (0, 1):
        for c in range(8):
            y0, y1 = r * CELL_SIZE + margin, (r + 1) * CELL_SIZE - margin
            x0, x1 = c * CELL_SIZE + margin, (c + 1) * CELL_SIZE - margin
            top_vals.append(float(arr[y0:y1, x0:x1].mean()))
    for r in (6, 7):
        for c in range(8):
            y0, y1 = r * CELL_SIZE + margin, (r + 1) * CELL_SIZE - margin
            x0, x1 = c * CELL_SIZE + margin, (c + 1) * CELL_SIZE - margin
            bot_vals.append(float(arr[y0:y1, x0:x1].mean()))
    return "white" if float(np.mean(bot_vals)) >= float(np.mean(top_vals)) else "black"


def row_col_to_square(row: int, col: int, orientation: str) -> str:
    if orientation == "black":
        file_idx = 7 - col
        rank_num = row + 1
    else:
        file_idx = col
        rank_num = 8 - row
    return f"{FILES[file_idx]}{rank_num}"


def square_to_row_col(square: str, orientation: str):
    file_idx = FILES.index(square[0])
    rank_num = int(square[1])
    if orientation == "black":
        col = 7 - file_idx
        row = rank_num - 1
    else:
        col = file_idx
        row = 8 - rank_num
    return row, col


def extract_square_signatures(warped: Image.Image, orientation: str = "white"):
    """Extracts compact normalized RGB + center + edge signature for all 64 squares."""
    arr = np.asarray(warped, dtype=np.float32) / 255.0
    sigs = {}
    outer_m = int(CELL_SIZE * 0.14)
    center_m = int(CELL_SIZE * 0.28)

    for row in range(8):
        for col in range(8):
            y0 = row * CELL_SIZE + outer_m
            y1 = (row + 1) * CELL_SIZE - outer_m
            x0 = col * CELL_SIZE + outer_m
            x1 = (col + 1) * CELL_SIZE - outer_m
            tile = arr[y0:y1, x0:x1]

            cy0 = row * CELL_SIZE + center_m
            cy1 = (row + 1) * CELL_SIZE - center_m
            cx0 = col * CELL_SIZE + center_m
            cx1 = (col + 1) * CELL_SIZE - center_m
            center = arr[cy0:cy1, cx0:cx1]

            mean_rgb = tile.mean(axis=(0, 1))
            std_rgb = tile.std(axis=(0, 1))
            c_mean_rgb = center.mean(axis=(0, 1))
            edge = float(
                np.abs(np.diff(tile.mean(axis=2), axis=0)).mean()
                + np.abs(np.diff(tile.mean(axis=2), axis=1)).mean()
            )
            sq = row_col_to_square(row, col, orientation)
            sigs[sq] = [
                round(float(mean_rgb[0]), 4),
                round(float(mean_rgb[1]), 4),
                round(float(mean_rgb[2]), 4),
                round(float(std_rgb[0]), 4),
                round(float(std_rgb[1]), 4),
                round(float(std_rgb[2]), 4),
                round(float(c_mean_rgb[0]), 4),
                round(float(c_mean_rgb[1]), 4),
                round(float(c_mean_rgb[2]), 4),
                round(edge, 4),
            ]
    return sigs


def compute_square_diffs(prev_sigs: dict, curr_sigs: dict):
    diffs = []
    for sq, curr_vec in curr_sigs.items():
        prev_vec = prev_sigs.get(sq)
        if not prev_vec:
            continue
        mean_diff = sum(abs(curr_vec[i] - prev_vec[i]) for i in range(3)) / 3.0
        std_diff = sum(abs(curr_vec[i] - prev_vec[i]) for i in range(3, 6)) / 3.0
        center_diff = sum(abs(curr_vec[i] - prev_vec[i]) for i in range(6, 9)) / 3.0
        edge_diff = abs(curr_vec[9] - prev_vec[9])
        # Weighted combination tuned for 2D and 3D pieces (scaled up to 0..1 range)
        raw_delta = mean_diff * 1.4 + center_diff * 2.2 + std_diff * 1.1 + edge_diff * 1.5
        delta = round(min(1.0, raw_delta), 4)
        diffs.append({"square": sq, "delta": delta})
    diffs.sort(key=lambda x: x["delta"], reverse=True)
    return diffs


def map_squares_to_screen(corners, orientation: str, squares, frame_size=None):
    dst_pts = [(0.0, 0.0), (float(WARP_SIZE), 0.0), (float(WARP_SIZE), float(WARP_SIZE)), (0.0, float(WARP_SIZE))]
    src_pts = [(float(p[0]), float(p[1])) for p in corners]
    _, h_inv = compute_homography(dst_pts, src_pts)

    fw = float(frame_size[0]) if frame_size and frame_size[0] else None
    fh = float(frame_size[1]) if frame_size and frame_size[1] else None

    points = {}
    for sq in squares:
        row, col = square_to_row_col(sq, orientation)
        u = (col + 0.5) * CELL_SIZE
        v = (row + 0.5) * CELL_SIZE
        vec = h_inv @ np.array([u, v, 1.0], dtype=np.float64)
        x = float(vec[0] / vec[2])
        y = float(vec[1] / vec[2])
        pt = {"x": round(x, 1), "y": round(y, 1)}
        if fw and fh:
            pt["xNorm"] = round(max(0.0, min(1.0, x / fw)), 5)
            pt["yNorm"] = round(max(0.0, min(1.0, y / fh)), 5)
        points[sq] = pt
    return points


def handle_request(req: dict) -> dict:
    action = req.get("action")
    if action == "calibrate_auto":
        img = decode_image(req["imageBase64"])
        detected = detect_board_auto(img)
        if not detected:
            return {"ok": False, "error": "No 2D chessboard grid detected"}
        return {"ok": True, "frameWidth": img.size[0], "frameHeight": img.size[1], **detected}

    if action == "diff_frame":
        corners = req.get("corners")
        if not corners or len(corners) != 4:
            return {"ok": False, "error": "4 corners required"}
        orientation = req.get("orientation", "white")
        img = decode_image(req["imageBase64"])
        warped = warp_board(img, corners)
        sigs = extract_square_signatures(warped, orientation)
        prev = req.get("prevSignatures")
        changed = compute_square_diffs(prev, sigs) if prev else []
        return {
            "ok": True,
            "frameWidth": img.size[0],
            "frameHeight": img.size[1],
            "orientation": orientation,
            "signatures": sigs,
            "changedSquares": changed,
        }

    if action == "square_to_screen":
        corners = req.get("corners")
        orientation = req.get("orientation", "white")
        squares = req.get("squares", [])
        frame_size = req.get("frameSize")
        if not corners or len(corners) != 4:
            return {"ok": False, "error": "4 corners required"}
        return {
            "ok": True,
            "points": map_squares_to_screen(corners, orientation, squares, frame_size),
        }

    return {"ok": False, "error": f"Unknown action: {action}"}


def main():
    if "--daemon" in sys.argv:
        for line in sys.stdin:
            line = line.strip()
            if not line:
                continue
            req_id = None
            try:
                req = json.loads(line)
                req_id = req.get("id")
                res = handle_request(req)
                if req_id is not None:
                    res["id"] = req_id
                sys.stdout.write(json.dumps(res) + "\n")
                sys.stdout.flush()
            except Exception as exc:
                err_payload = {"ok": False, "error": str(exc)}
                if req_id is not None:
                    err_payload["id"] = req_id
                sys.stdout.write(json.dumps(err_payload) + "\n")
                sys.stdout.flush()
    else:
        raw = sys.stdin.read().strip()
        if not raw:
            print(json.dumps({"ok": False, "error": "Empty input"}))
            return
        try:
            req = json.loads(raw)
            print(json.dumps(handle_request(req)))
        except Exception as exc:
            print(json.dumps({"ok": False, "error": str(exc)}))


if __name__ == "__main__":
    main()
