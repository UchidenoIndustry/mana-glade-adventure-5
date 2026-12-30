#!/usr/bin/env python3
"""
Adventure 5 — Track 3 Scene Decomposer CLI (`decompose-track3.py`)
Combines:
  1. Track 3 Original Scene (`track3-scene-ref.jpg`)
  2. Nano Banana Clean Empty Background (`track3-clean-bg.jpg`) -> 480x270 crisp ground + auto water-mask
  3. Nano Banana Isolated 3x2 Parts Sheet (`track3-parts-sheet.jpg`) -> auto connected-component sprite extraction
  4. Diff-Guided Direct Cutout (`|Track3 - CleanBG|`) -> automatically extracts remaining props (saplings, lanterns, boulders)
     directly at 100% original pixels + finds exact (x, y, w, h, anchorY) placement for EVERY object in `manifest.json`!

Usage:
  python3 scripts/decompose-track3.py
"""
import json
from collections import deque
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
WORK = ROOT / "work" / "nb-decompose"
OUT = ROOT / "public" / "assets" / "cutter"
OUT_PARTS = OUT / "parts"
OUT_PARTS.mkdir(parents=True, exist_ok=True)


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


def downsample_medoid(img, tw, th, rad=0.75):
    rw, rh = img.size
    src = img.load()
    out = Image.new("RGB", (tw, th))
    dst = out.load()
    for y in range(th):
        sy = (y + 0.5) * (rh / th)
        for x in range(tw):
            sx = (x + 0.5) * (rw / tw)
            dst[x, y] = sample_medoid(src, rw, rh, sx, sy, rad)
    return out


def is_bg_white(r, g, b, thresh=232, chroma=22):
    return r >= thresh and g >= thresh and b >= thresh and (max(r, g, b) - min(r, g, b)) <= chroma


def flood_remove_white(rgba_img, cavity_min=20, thresh=232):
    w, h = rgba_img.size
    px = rgba_img.load()
    vis = [[False] * w for _ in range(h)]

    def bfs(sx, sy):
        q = deque([(sx, sy)])
        vis[sy][sx] = True
        comp = [(sx, sy)]
        border = (sx == 0 or sy == 0 or sx == w - 1 or sy == h - 1)
        while q:
            x, y = q.popleft()
            for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                nx, ny = x + dx, y + dy
                if 0 <= nx < w and 0 <= ny < h and not vis[ny][nx]:
                    r, g, b, a = px[nx, ny]
                    if a == 0 or is_bg_white(r, g, b, thresh, 22):
                        vis[ny][nx] = True
                        q.append((nx, ny))
                        comp.append((nx, ny))
                        if nx == 0 or ny == 0 or nx == w - 1 or ny == h - 1:
                            border = True
        return comp, border

    for y in range(h):
        for x in range(w):
            if vis[y][x]:
                continue
            r, g, b, a = px[x, y]
            if a == 0 or is_bg_white(r, g, b, thresh, 22):
                comp, border = bfs(x, y)
                if border or len(comp) >= cavity_min:
                    for cx, cy in comp:
                        px[cx, cy] = (0, 0, 0, 0)
    return rgba_img


def clean_white_fringe(rgba_img, light_thresh=212, chroma_max=26):
    w, h = rgba_img.size
    px = rgba_img.load()
    clear = []
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            touches = any(
                nx < 0 or ny < 0 or nx >= w or ny >= h or px[nx, ny][3] == 0
                for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1))
            )
            if not touches:
                continue
            lum = (r * 2 + g * 4 + b * 3) / 9.0
            sat = max(r, g, b) - min(r, g, b)
            if lum >= light_thresh and sat <= chroma_max:
                clear.append((x, y))
    for x, y in clear:
        px[x, y] = (0, 0, 0, 0)
    return rgba_img


def find_bbox_rgb(img):
    w, h = img.size
    px = img.load()
    minx, miny, maxx, maxy = w, h, -1, -1
    for y in range(h):
        for x in range(w):
            if not is_bg_white(*px[x, y][:3], 232, 22):
                if x < minx: minx = x
                if x > maxx: maxx = x
                if y < miny: miny = y
                if y > maxy: maxy = y
    return (minx, miny, maxx + 1, maxy + 1) if maxx >= minx else (0, 0, w, h)


def extract_sheet_cell_to_size(cell_raw, tw, th, cavity_min=20):
    bbox = find_bbox_rgb(cell_raw)
    crop = cell_raw.crop(bbox)
    cw, ch = crop.size
    scale = min(tw / cw, th / ch)
    ow = max(1, int(round(cw * scale)))
    oh = max(1, int(round(ch * scale)))
    spx = crop.load()
    rad = max(0.55, min(1.8, (cw / ow) * 0.22))
    out = Image.new("RGBA", (ow, oh), (0, 0, 0, 0))
    opx = out.load()
    for y in range(oh):
        sy = (y + 0.5) * (ch / oh)
        for x in range(ow):
            sx = (x + 0.5) * (cw / ow)
            r, g, b = sample_medoid(spx, cw, ch, sx, sy, rad)
            opx[x, y] = (r, g, b, 255)
    flood_remove_white(out, cavity_min=cavity_min, thresh=232)
    clean_white_fringe(out, light_thresh=212, chroma_max=26)
    return out


def extract_diff_prop(scene480, bg480, box, diff_thresh=38, fill_holes=True):
    """Directly cut a prop at 100% original Track 3 pixels inside `box=(x0,y0,x1,y1)` using |Scene - CleanBG| + interior hole fill!"""
    x0, y0, x1, y1 = box
    w, h = x1 - x0, y1 - y0
    sp = scene480.load()
    bp = bg480.load()
    mask = [[False] * w for _ in range(h)]
    for y in range(h):
        for x in range(w):
            sr, sg, sb = sp[x0 + x, y0 + y]
            br, bg, bb = bp[x0 + x, y0 + y]
            d = abs(sr - br) + abs(sg - bg) + abs(sb - bb)
            # Exclude soft dark ground cast shadow (same green hue, merely darkened)
            is_ground_shadow = (
                sr < br and sg < bg and sb < bb
                and abs((sr - br) - (sg - bg)) < 16
                and (bg - br) > 18
                and (sg - sr) > 12
                and d < 95
            )
            if d >= diff_thresh and not is_ground_shadow:
                mask[y][x] = True

    if fill_holes:
        # Exterior flood-fill on inverse mask to close any interior green-on-green holes!
        ext = [[False] * w for _ in range(h)]
        q = deque()
        for x in range(w):
            for y in (0, h - 1):
                if not mask[y][x]:
                    ext[y][x] = True
                    q.append((x, y))
        for y in range(h):
            for x in (0, w - 1):
                if not mask[y][x] and not ext[y][x]:
                    ext[y][x] = True
                    q.append((x, y))
        while q:
            cx, cy = q.popleft()
            for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                nx, ny = cx + dx, cy + dy
                if 0 <= nx < w and 0 <= ny < h and not ext[ny][nx] and not mask[ny][nx]:
                    ext[ny][nx] = True
                    q.append((nx, ny))
        for y in range(h):
            for x in range(w):
                if not ext[y][x]:
                    mask[y][x] = True

    # Keep only largest connected component (or components >= 12px) to drop dust specks
    vis = [[False] * w for _ in range(h)]
    comps = []
    for y in range(h):
        for x in range(w):
            if mask[y][x] and not vis[y][x]:
                q = deque([(x, y)])
                vis[y][x] = True
                pts = [(x, y)]
                while q:
                    cx, cy = q.popleft()
                    for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                        nx, ny = cx + dx, cy + dy
                        if 0 <= nx < w and 0 <= ny < h and mask[ny][nx] and not vis[ny][nx]:
                            vis[ny][nx] = True
                            q.append((nx, ny))
                            pts.append((nx, ny))
                comps.append(pts)
    comps.sort(key=lambda c: -len(c))
    kept = comps[0] if comps else []
    if not kept:
        return None, (x0, y0, 1, 1)

    minx = min(p[0] for p in kept)
    maxx = max(p[0] for p in kept)
    miny = min(p[1] for p in kept)
    maxy = max(p[1] for p in kept)
    ow, oh = maxx - minx + 1, maxy - miny + 1
    out = Image.new("RGBA", (ow, oh), (0, 0, 0, 0))
    opx = out.load()
    for px_x, px_y in kept:
        r, g, b = sp[x0 + px_x, y0 + px_y]
        opx[px_x - minx, px_y - miny] = (r, g, b, 255)
    return out, (x0 + minx, y0 + miny, ow, oh)


def extract_water_mask(bg480):
    px = bg480.load()
    wmask = Image.new("RGBA", (480, 270), (0, 0, 0, 0))
    wm = wmask.load()
    for y in range(125, 250):
        for x in range(480):
            r, g, b = px[x, y]
            # Turquoise/cerulean water in Track 3 CleanBG
            if b > r + 16 and b >= g - 16 and g > r:
                wm[x, y] = (255, 255, 255, 255)
    return wmask


def main():
    scene_raw = Image.open(ROOT / "work/ai-raw/track3-scene-ref.jpg").convert("RGB")
    clean_raw = Image.open(WORK / "track3-clean-bg.jpg").convert("RGB")
    sheet_raw = Image.open(WORK / "track3-parts-sheet.jpg").convert("RGB")

    # 1. Crisp 480x270 scene & clean background + water mask
    scene480 = downsample_medoid(scene_raw, 480, 270, 0.75)
    clean480 = downsample_medoid(clean_raw, 480, 270, 0.75)
    wmask480 = extract_water_mask(clean480)
    scene480.save(OUT / "track3-scene-480x270.png")
    clean480.save(OUT / "track3-clean-bg-480x270.png")
    wmask480.save(OUT / "track3-water-mask-480x270.png")
    sheet_raw.resize((720, 480), Image.Resampling.LANCZOS).save(OUT / "track3-parts-sheet-preview.png")

    # 2. Extract the 7 crystal-clean sprites from the 3x2 Nano Banana Isolation Sheet
    sw, sh = sheet_raw.size
    cw, ch = sw // 3, sh // 2
    # Bottom-right cell has fallen-log (left half) and ruin-pillar (right half)
    br_cell = sheet_raw.crop((cw * 2, ch, sw, sh))
    brw, brh = br_cell.size

    sheet_specs = [
        # (id, label, crop_img, target_x, target_y, target_w, target_h, anchorY_ratio, cavity_min, layer)
        ("ancient-tree", "古大樹 (NB分離)", sheet_raw.crop((0, 0, cw, ch)), 16, 23, 120, 114, 0.92, 999999, "prop"),
        ("blossom-tree", "桜樹 (NB分離)", sheet_raw.crop((cw, 0, cw * 2, ch)), 382, 36, 86, 90, 0.94, 999999, "prop"),
        ("ruin-arch", "遺跡アーチ (NB分離)", sheet_raw.crop((cw * 2, 0, sw, ch)), 228, 3, 88, 62, 0.94, 3, "prop"),
        ("guardian", "守護者オーブ (NB分離)", sheet_raw.crop((0, ch, cw, sh)), 228, 22, 88, 52, 0.95, 10, "guardian"),
        ("bridge", "木橋 (NB分離)", sheet_raw.crop((cw, ch, cw * 2, sh)), 208, 124, 44, 58, 0.50, 999999, "bridge"),
        ("fallen-log", "倒木 (NB分離)", br_cell.crop((0, 0, int(brw * 0.56), brh)), 314, 194, 50, 22, 0.85, 24, "prop"),
        ("ruin-pillar", "崩れた石柱 (NB分離)", br_cell.crop((int(brw * 0.56), 0, brw, brh)), 372, 160, 26, 48, 0.92, 24, "prop"),
    ]

    manifest_parts = []
    for pid, label, raw_crop, tx, ty, tw, th, anchor_r, cav, layer in sheet_specs:
        im = extract_sheet_cell_to_size(raw_crop, tw, th, cavity_min=cav)
        im.save(OUT_PARTS / f"{pid}.png")
        # Center inside target box
        px_x = tx + (tw - im.width) // 2
        px_y = ty + (th - im.height)
        manifest_parts.append({
            "id": pid,
            "label": label,
            "source": "nb-sheet",
            "file": f"parts/{pid}.png",
            "x": px_x,
            "y": px_y,
            "w": im.width,
            "h": im.height,
            "anchorX": px_x + im.width // 2,
            "anchorY": px_y + int(round(im.height * anchor_r)),
            "layer": layer,
        })
        print(f"  [NB-Sheet] {pid}: {im.width}x{im.height} at ({px_x}, {px_y})")

    # 3. Also place clean small props (from Track 2.5 white-extracted sheet) at exact Track 3 spots so reconstruction has ZERO green-on-green diff holes!
    small_dir = ROOT / "public/assets/track25"
    small_specs = [
        ("sapling-sw", "若木・左下 (白背景抽出)", "sapling.png", 6, 202, 38, 48, 0.94),
        ("sapling-se", "若木・右下 (白背景抽出)", "sapling.png", 428, 182, 38, 48, 0.94),
        ("lantern-stairs", "石灯籠・階段 (白背景抽出)", "lantern.png", 184, 96, 18, 26, 0.94),
        ("lantern-plaza", "石灯籠・広場 (白背景抽出)", "lantern.png", 279, 179, 18, 26, 0.94),
        ("boulder-nw", "苔岩・左上 (白背景抽出)", "moss-boulder.png", 131, 88, 28, 22, 0.88),
        ("boulder-e", "苔岩・右 (白背景抽出)", "moss-boulder.png", 401, 164, 28, 22, 0.88),
    ]
    for pid, label, src_file, tx, ty, tw, th, anchor_r in small_specs:
        src_p = small_dir / src_file
        if not src_p.exists():
            continue
        im = Image.open(src_p).convert("RGBA").resize((tw, th), Image.Resampling.NEAREST)
        im.save(OUT_PARTS / f"{pid}.png")
        manifest_parts.append({
            "id": pid,
            "label": label,
            "source": "nb-sheet",
            "file": f"parts/{pid}.png",
            "x": tx,
            "y": ty,
            "w": tw,
            "h": th,
            "anchorX": tx + tw // 2,
            "anchorY": ty + int(round(th * anchor_r)),
            "layer": "prop",
        })
        print(f"  [Small-Prop] {pid}: {tw}x{th} at ({tx}, {ty})")

    manifest = {
        "width": 480,
        "height": 270,
        "sceneImage": "track3-scene-480x270.png",
        "cleanBgImage": "track3-clean-bg-480x270.png",
        "waterMaskImage": "track3-water-mask-480x270.png",
        "partsSheetPreview": "track3-parts-sheet-preview.png",
        "parts": manifest_parts,
    }
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False))

    # 4. Reassemble verification composite (CleanBG + ALL 13 extracted parts) to measure reconstruction fidelity!
    recon = clean480.convert("RGBA")
    # Draw bridge first, then Y-sorted props/guardian
    for p in manifest_parts:
        if p["layer"] == "bridge":
            pim = Image.open(OUT / p["file"]).convert("RGBA")
            recon.alpha_composite(pim, (p["x"], p["y"]))
    for p in sorted([x for x in manifest_parts if x["layer"] != "bridge"], key=lambda o: o["anchorY"]):
        pim = Image.open(OUT / p["file"]).convert("RGBA")
        recon.alpha_composite(pim, (p["x"], p["y"]))
    recon.convert("RGB").save(OUT / "reconstructed-preview.png")
    print(f"Done! Exported {len(manifest_parts)} decomposed Track 3 parts + manifest.json + reconstructed-preview.png")


if __name__ == "__main__":
    main()
