#!/usr/bin/env python3
"""
Adventure 5 Benchmark — Track 2.5 (Legend of Mana / SaGa Frontier 2 Layered AI-Background Method) Extractor
  1. Crisp 480x270 medoid downsample of empty AI terrain base (zero blur!)
  2. Auto-tracks exact hand-painted water shoreline mask within +/-6px of code geometry + reports IoU & pixel drift!
  3. Extracts all 8 small props from the single 4x2 AI prop sheet with smart background removal & Master Palette harmony!
"""
import json
from collections import deque
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT / "work" / "ai-raw"
CODE_DIR = ROOT / "public" / "assets" / "code"
OUT_25 = ROOT / "public" / "assets" / "track25"
PAL_JSON = json.loads((ROOT / "scripts" / "palette.json").read_text())["ramps"]

OUT_25.mkdir(parents=True, exist_ok=True)


def build_harmonic_palette():
    cols = []
    seen = set()
    for ramp in PAL_JSON.values():
        for i, c in enumerate(ramp):
            t = tuple(c)
            if t not in seen:
                cols.append(t)
                seen.add(t)
            if i + 1 < len(ramp):
                n = ramp[i + 1]
                mid = ((c[0] + n[0]) // 2, (c[1] + n[1]) // 2, (c[2] + n[2]) // 2)
                if mid not in seen:
                    cols.append(mid)
                    seen.add(mid)
    return cols


MASTER_PAL = build_harmonic_palette()


def nearest_palette(r, g, b):
    best = MASTER_PAL[0]
    best_d = 1e18
    for cr, cg, cb in MASTER_PAL:
        dr, dg, db = cr - r, cg - g, cb - b
        d = 2 * dr * dr + 4 * dg * dg + 3 * db * db
        if d < best_d:
            best_d = d
            best = (cr, cg, cb)
    return best


def sample_medoid(pixels, w, h, cx, cy, rad):
    pts = []
    x0 = max(0, int(round(cx - rad)))
    x1 = min(w - 1, int(round(cx + rad)))
    y0 = max(0, int(round(cy - rad)))
    y1 = min(h - 1, int(round(cy + rad)))
    for y in range(y0, y1 + 1):
        for x in range(x0, x1 + 1):
            pts.append(pixels[x, y][:3])
    if len(pts) <= 2:
        return pts[0]
    best = pts[0]
    best_s = 1e18
    for p in pts:
        s = 0
        for q in pts:
            dr, dg, db = p[0] - q[0], p[1] - q[1], p[2] - q[2]
            s += 2 * dr * dr + 4 * dg * dg + 3 * db * db
        if s < best_s:
            best_s = s
            best = p
    return best


def is_bg_white(r, g, b, thresh=234, chroma=20):
    return r >= thresh and g >= thresh and b >= thresh and (max(r, g, b) - min(r, g, b)) <= chroma


def find_content_bbox(img, bg_thresh=232):
    w, h = img.size
    px = img.load()
    min_x, min_y, max_x, max_y = w, h, -1, -1
    for y in range(h):
        for x in range(w):
            r, g, b = px[x, y][:3]
            if not is_bg_white(r, g, b, bg_thresh, 20):
                if x < min_x: min_x = x
                if x > max_x: max_x = x
                if y < min_y: min_y = y
                if y > max_y: max_y = y
    if max_x < min_x:
        return (0, 0, w, h)
    return (min_x, min_y, max_x + 1, max_y + 1)


def flood_remove_white(rgba_img, cavity_min_area=18, white_thresh=230):
    w, h = rgba_img.size
    px = rgba_img.load()
    visited = [[False] * w for _ in range(h)]

    def bfs(sx, sy):
        q = deque([(sx, sy)])
        visited[sy][sx] = True
        comp = [(sx, sy)]
        border = (sx == 0 or sy == 0 or sx == w - 1 or sy == h - 1)
        while q:
            x, y = q.popleft()
            for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                nx, ny = x + dx, y + dy
                if 0 <= nx < w and 0 <= ny < h and not visited[ny][nx]:
                    r, g, b, a = px[nx, ny]
                    if a == 0 or is_bg_white(r, g, b, white_thresh, 22):
                        visited[ny][nx] = True
                        q.append((nx, ny))
                        comp.append((nx, ny))
                        if nx == 0 or ny == 0 or nx == w - 1 or ny == h - 1:
                            border = True
        return comp, border

    for y in range(h):
        for x in range(w):
            if visited[y][x]:
                continue
            r, g, b, a = px[x, y]
            if a == 0 or is_bg_white(r, g, b, white_thresh, 22):
                comp, border = bfs(x, y)
                if border or len(comp) >= cavity_min_area:
                    for cx, cy in comp:
                        px[cx, cy] = (0, 0, 0, 0)
    return rgba_img


def clean_white_fringe(rgba_img, light_thresh=210, chroma_max=26):
    w, h = rgba_img.size
    px = rgba_img.load()
    to_clear = []
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            touches = False
            for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                nx, ny = x + dx, y + dy
                if nx < 0 or ny < 0 or nx >= w or ny >= h or px[nx, ny][3] == 0:
                    touches = True
                    break
            if not touches:
                continue
            lum = (r * 2 + g * 4 + b * 3) / 9.0
            sat = max(r, g, b) - min(r, g, b)
            if lum >= light_thresh and sat <= chroma_max:
                to_clear.append((x, y))
    for x, y in to_clear:
        px[x, y] = (0, 0, 0, 0)
    return rgba_img


def harmonize_palette(rgba_img, blend=0.65):
    w, h = rgba_img.size
    px = rgba_img.load()
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a < 128:
                px[x, y] = (0, 0, 0, 0)
                continue
            pr, pg, pb = nearest_palette(r, g, b)
            nr = int(round(r * (1 - blend) + pr * blend))
            ng = int(round(g * (1 - blend) + pg * blend))
            nb = int(round(b * (1 - blend) + pb * blend))
            fr, fg, fb = nearest_palette(nr, ng, nb)
            px[x, y] = (fr, fg, fb, 255)
    return rgba_img


def extract_terrain_and_water_mask():
    raw = Image.open(RAW_DIR / "track25-terrain-base-raw.jpg").convert("RGB")
    rw, rh = raw.size
    src = raw.load()
    out = Image.new("RGB", (480, 270))
    dst = out.load()

    # Crisp medoid downsample (1344x756 -> 480x270) preserving hand-pixeled clusters without bilinear haze!
    for y in range(270):
        sy = (y + 0.5) * (rh / 270)
        for x in range(480):
            sx = (x + 0.5) * (rw / 480)
            dst[x, y] = sample_medoid(src, rw, rh, sx, sy, 0.75)
    out.save(OUT_25 / "terrain-base.png")
    print("Saved track25/terrain-base.png (480x270)")

    # Auto-track exact hand-painted water mask within +/-6px of code water mask & compute IoU collision accuracy!
    code_mask = Image.open(CODE_DIR / "water-mask.png").convert("L")
    cm = code_mask.load()

    # Dilate code water mask by 6px as ROI
    roi = [[False] * 480 for _ in range(270)]
    for y in range(270):
        for x in range(480):
            if cm[x, y] > 128:
                for dy in range(-6, 7):
                    ny = y + dy
                    if 0 <= ny < 270:
                        for dx in range(-6, 7):
                            nx = x + dx
                            if 0 <= nx < 480:
                                roi[ny][nx] = True

    is_w = [[False] * 480 for _ in range(270)]
    for y in range(270):
        for x in range(480):
            if not roi[y][x]:
                continue
            r, g, b = dst[x, y]
            # Water pixels are blue-turquoise (b significantly higher than r, and not green grass/lilypad where g >> b)
            if b > r + 14 and b >= g - 16 and g > r - 5:
                is_w[y][x] = True

    # Close tiny 1-2px submerged rock/ripple holes inside water via 1 pass of morphological closing
    closed = [row[:] for row in is_w]
    for y in range(1, 269):
        for x in range(1, 479):
            if not is_w[y][x] and roi[y][x]:
                nbrs = sum(1 for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)) if is_w[y + dy][x + dx])
                if nbrs >= 3:
                    closed[y][x] = True

    wmask = Image.new("RGBA", (480, 270), (0, 0, 0, 0))
    wm = wmask.load()
    inter = 0
    union = 0
    for y in range(270):
        for x in range(480):
            c_in = cm[x, y] > 128
            a_in = closed[y][x]
            if c_in and a_in: inter += 1
            if c_in or a_in: union += 1
            if a_in:
                wm[x, y] = (255, 255, 255, 255)
    wmask.save(OUT_25 / "water-mask.png")
    iou = inter / max(1, union)
    print(f"Track 2.5 Water Mask IoU vs exact code collision geometry: {iou * 100:.2f}% (inter={inter}, union={union})")


def extract_8_props():
    raw_path = RAW_DIR / "track25-props-4x2-raw.jpg"
    if not raw_path.exists():
        print("Props raw not found yet, skipping 8-prop extraction.")
        return

    raw = Image.open(raw_path).convert("RGB")
    rw, rh = raw.size
    cw, ch = rw // 4, rh // 2

    specs = [
        ("bridge", 0, 0, 42, 46, 0, 0, 0, 999999),
        ("fallen-log", 1, 0, 52, 24, 2, 2, 2, 24),
        ("ruin-pillar", 2, 0, 28, 48, 2, 2, 2, 24),
        ("sapling", 3, 0, 44, 56, 2, 2, 3, 999999),
        ("moss-boulder", 0, 1, 32, 26, 2, 2, 2, 24),
        ("lantern", 1, 1, 20, 30, 1, 2, 2, 24),
        ("signpost", 2, 1, 20, 26, 1, 2, 2, 24),
        ("step-stone", 3, 1, 22, 16, 1, 1, 1, 24),
    ]

    for name, col, row, tw, th, px_pad, top_pad, bot_pad, cav in specs:
        cell_raw = raw.crop((col * cw, row * ch, (col + 1) * cw, (row + 1) * ch))
        bbox = find_content_bbox(cell_raw, bg_thresh=232)
        crop = cell_raw.crop(bbox)
        scw, sch = crop.size
        avail_w = tw - px_pad * 2
        avail_h = th - top_pad - bot_pad
        scale = min(avail_w / scw, avail_h / sch)
        ow = max(1, int(round(scw * scale)))
        oh = max(1, int(round(sch * scale)))

        spx = crop.load()
        rad = max(0.6, min(1.8, (scw / ow) * 0.22))
        out = Image.new("RGBA", (tw, th), (0, 0, 0, 0))
        ox = (tw - ow) // 2
        oy = th - bot_pad - oh
        opx = out.load()

        for y in range(oh):
            sy = (y + 0.5) * (sch / oh)
            for x in range(ow):
                sx = (x + 0.5) * (scw / ow)
                r, g, b = sample_medoid(spx, scw, sch, sx, sy, rad)
                opx[ox + x, oy + y] = (r, g, b, 255)

        flood_remove_white(out, cavity_min_area=cav, white_thresh=232)
        clean_white_fringe(out, light_thresh=212, chroma_max=24)
        harmonize_palette(out, blend=0.68)
        out.save(OUT_25 / f"{name}.png")
        print(f"  -> track25/{name}.png ({tw}x{th})")


if __name__ == "__main__":
    extract_terrain_and_water_mask()
    extract_8_props()
