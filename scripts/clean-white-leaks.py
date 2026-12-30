#!/usr/bin/env python3
"""
Standalone Pixel-Art White-Leak Cleaner CLI (`clean-white-leaks.py`)
Cleans leftover white background holes, 1px white JPEG fringes (erase or neighbor-recolor defringe),
and tiny detached pixel dust from any transparent PNG sprite or entire folder of PNG sprites!

Usage:
  python3 scripts/clean-white-leaks.py public/assets/cutter/parts --in-place
  python3 scripts/clean-white-leaks.py sprite.png -o sprite-clean.png --lum 205 --sat 32 --recolor
"""
import argparse
from collections import deque
from pathlib import Path
from PIL import Image


def is_whitish(r, g, b, lum_min, sat_max):
    lum = (2 * r + 4 * g + 3 * b) / 9.0
    sat = max(r, g, b) - min(r, g, b)
    return lum >= lum_min and sat <= sat_max


def clean_image(img: Image.Image, lum_min=205, sat_max=32, protect_tiny=4, recolor_fringe=False, max_dust=6):
    im = img.convert("RGBA").copy()
    w, h = im.size
    px = im.load()

    # 1. Enclosed & exterior missed pure-white holes (strict pure-white guard protects pastel blossoms/white coats!)
    hole_lum = max(lum_min, 232)
    hole_sat = min(sat_max, 16)
    vis = [[False] * w for _ in range(h)]
    holes_removed = 0
    for y in range(h):
        for x in range(w):
            if vis[y][x] or px[x, y][3] == 0:
                continue
            r, g, b, _ = px[x, y]
            if not is_whitish(r, g, b, hole_lum, hole_sat):
                continue
            q = deque([(x, y)])
            vis[y][x] = True
            comp = [(x, y)]
            touches_trans = False
            while q:
                cx, cy = q.popleft()
                for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                    nx, ny = cx + dx, cy + dy
                    if nx < 0 or ny < 0 or nx >= w or ny >= h or px[nx, ny][3] == 0:
                        touches_trans = True
                        continue
                    if not vis[ny][nx]:
                        nr, ng, nb, _ = px[nx, ny]
                        if is_whitish(nr, ng, nb, hole_lum, hole_sat):
                            vis[ny][nx] = True
                            q.append((nx, ny))
                            comp.append((nx, ny))
            if touches_trans or len(comp) > protect_tiny:
                for cx, cy in comp:
                    px[cx, cy] = (0, 0, 0, 0)
                    holes_removed += 1

    # 2. Outer 1px white JPEG fringe cleanup (erase or defringe recolor)
    fringe_fixed = 0
    edge_lum = max(150, lum_min - 12)
    edge_sat = min(80, sat_max + 8)
    snap = im.copy().load()
    for y in range(h):
        for x in range(w):
            r, g, b, a = snap[x, y]
            if a == 0:
                continue
            touches = any(
                nx < 0 or ny < 0 or nx >= w or ny >= h or snap[nx, ny][3] == 0
                for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1))
            )
            if not touches or not is_whitish(r, g, b, edge_lum, edge_sat):
                continue
            if not recolor_fringe:
                px[x, y] = (0, 0, 0, 0)
                fringe_fixed += 1
            else:
                best = None
                best_l = 999.0
                for dy in (-1, 0, 1):
                    for dx in (-1, 0, 1):
                        if dx == 0 and dy == 0:
                            continue
                        nx, ny = x + dx, y + dy
                        if 0 <= nx < w and 0 <= ny < h and snap[nx, ny][3] > 0:
                            nr, ng, nb, _ = snap[nx, ny]
                            if not is_whitish(nr, ng, nb, edge_lum, edge_sat):
                                nl = (2 * nr + 4 * ng + 3 * nb) / 9.0
                                if nl < best_l:
                                    best_l = nl
                                    best = (nr, ng, nb)
                if best:
                    px[x, y] = (int(best[0] * 0.84), int(best[1] * 0.84), int(best[2] * 0.84), 255)
                else:
                    px[x, y] = (0, 0, 0, 0)
                fringe_fixed += 1

    # 3. Detached stray dust specks (<= max_dust pixels)
    dust_removed = 0
    vis2 = [[False] * w for _ in range(h)]
    comps = []
    for y in range(h):
        for x in range(w):
            if vis2[y][x] or px[x, y][3] == 0:
                continue
            q = deque([(x, y)])
            vis2[y][x] = True
            comp = [(x, y)]
            while q:
                cx, cy = q.popleft()
                for dy in (-1, 0, 1):
                    for dx in (-1, 0, 1):
                        if dx == 0 and dy == 0:
                            continue
                        nx, ny = cx + dx, cy + dy
                        if 0 <= nx < w and 0 <= ny < h and not vis2[ny][nx] and px[nx, ny][3] > 0:
                            vis2[ny][nx] = True
                            q.append((nx, ny))
                            comp.append((nx, ny))
            comps.append(comp)
    if len(comps) > 1:
        comps.sort(key=len, reverse=True)
        for comp in comps[1:]:
            if len(comp) <= max_dust:
                for cx, cy in comp:
                    px[cx, cy] = (0, 0, 0, 0)
                    dust_removed += 1

    return im, {"holes": holes_removed, "fringe": fringe_fixed, "dust": dust_removed}


def main():
    ap = argparse.ArgumentParser(description="Clean white cutout leaks, fringes, and stray dust from pixel-art PNGs.")
    ap.add_argument("target", help="PNG file or directory of PNG files")
    ap.add_argument("-o", "--output", help="Output PNG path (single-file mode)")
    ap.add_argument("--in-place", action="store_true", help="Overwrite input files in place")
    ap.add_argument("--lum", type=int, default=216, help="White luminance min (default 216)")
    ap.add_argument("--sat", type=int, default=24, help="White chroma/saturation max (default 24)")
    ap.add_argument("--protect-tiny", type=int, default=4, help="Protect enclosed white highlights <= N px (default 4)")
    ap.add_argument("--recolor", action="store_true", help="Defringe by recoloring halo with dark neighbor instead of erasing")
    ap.add_argument("--max-dust", type=int, default=6, help="Remove detached specks <= N px (default 6)")
    args = ap.parse_args()

    p = Path(args.target)
    files = sorted(p.glob("*.png")) if p.is_dir() else [p]
    total_px = 0
    for f in files:
        im = Image.open(f)
        cleaned, stats = clean_image(im, args.lum, args.sat, args.protect_tiny, args.recolor, args.max_dust)
        s = stats["holes"] + stats["fringe"] + stats["dust"]
        total_px += s
        out_path = f if args.in_place else (Path(args.output) if args.output and not p.is_dir() else f.with_stem(f.stem + "-clean"))
        cleaned.save(out_path)
        print(f"  {f.name}: holes={stats['holes']}, fringe={stats['fringe']}, dust={stats['dust']} -> {out_path.name}")
    print(f"Done! Cleaned {total_px} leftover white/halo/dust pixels across {len(files)} file(s).")


if __name__ == "__main__":
    main()
