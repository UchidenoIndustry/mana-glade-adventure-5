#!/usr/bin/env python3
"""
Adventure 5 — 3-Area Interconnected Stage Asset Builder (`build-stage-areas.py`)
Builds all 3 theoretical-ceiling areas into `public/assets/stage/`:
  - Area 1: Sunlit Mana Glade (陽だまりのマナ渓谷) — from decomposed Track 3
  - Area 2: Whispering Waterfall Glade (古木と滝の回廊) — from Area 2 Track 3 + 2-Pass NB decomposition
  - Area 3: Azure Crystal Sanctum (蒼晶の聖域) — dark twilight biome stress test with neighbor-recolor defringing!
Also auto-aligns part coordinates against |Scene - CleanBG|, extracts water & waterfall masks,
cleans white fringes/holes safely, and saves `reconstructed-preview.png` for each area!
"""
import json
import shutil
from collections import deque
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "work" / "stage-raw"
CUTTER_DIR = ROOT / "public" / "assets" / "cutter"
OUT = ROOT / "public" / "assets" / "stage"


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


def downsample_medoid(img: Image.Image, tw: int, th: int, rad=0.75) -> Image.Image:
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


def is_whitish(r, g, b, lum_min, sat_max):
    lum = (2 * r + 4 * g + 3 * b) / 9.0
    sat = max(r, g, b) - min(r, g, b)
    return lum >= lum_min and sat <= sat_max


def find_bbox_rgb(img: Image.Image):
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


def clean_enclosed_white_cavities(img: Image.Image, lum_min=215, sat_max=24, max_neighbor_lum=152, recolor_fringe=True) -> Image.Image:
    """
    Remove enclosed pure-white background pockets (e.g., trapped between tree branches/roots)
    WITHOUT touching bright highlights on cherry blossoms, guardian orbs, or glowing crystals!
    Distinguishes background leaks from highlights via immediate-neighbor luminance:
      - Enclosed white background pockets are framed by dark outlines/bark (avg_neighbor_lum < 152)
      - Specular highlights / glowing cores sit inside bright regions (avg_neighbor_lum > 185)
    """
    out = img.convert("RGBA")
    ow, oh = out.size
    opx = out.load()
    vis = [[False] * ow for _ in range(oh)]
    removed_any = False

    for y in range(oh):
        for x in range(ow):
            r, g, b, a = opx[x, y]
            if a == 0 or vis[y][x]:
                continue
            if not is_whitish(r, g, b, lum_min, sat_max):
                continue
            q = deque([(x, y)])
            vis[y][x] = True
            comp = [(x, y)]
            touches_alpha0 = False
            while q:
                cx, cy = q.popleft()
                for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                    nx, ny = cx + dx, cy + dy
                    if nx < 0 or ny < 0 or nx >= ow or ny >= oh or opx[nx, ny][3] == 0:
                        touches_alpha0 = True
                    elif not vis[ny][nx]:
                        nr, ng, nb, na = opx[nx, ny]
                        if na > 0 and is_whitish(nr, ng, nb, lum_min, sat_max):
                            vis[ny][nx] = True
                            q.append((nx, ny))
                            comp.append((nx, ny))

            comp_set = set(comp)
            n_lums = []
            for cx, cy in comp:
                for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                    nx, ny = cx + dx, cy + dy
                    if 0 <= nx < ow and 0 <= ny < oh and (nx, ny) not in comp_set and opx[nx, ny][3] > 0:
                        nr, ng, nb, _ = opx[nx, ny]
                        n_lums.append((2 * nr + 4 * ng + 3 * nb) / 9.0)
            avg_n = (sum(n_lums) / len(n_lums)) if n_lums else 255.0

            # Remove enclosed pocket (or tiny edge white crumb) strictly when framed by dark outline pixels!
            if avg_n < max_neighbor_lum and (not touches_alpha0 or len(comp) <= 4):
                removed_any = True
                for cx, cy in comp:
                    opx[cx, cy] = (0, 0, 0, 0)

    # Also clean 1px pale JPEG ringing left along newly opened cavity edges
    if removed_any:
        snap = out.copy().load()
        for y in range(oh):
            for x in range(ow):
                r, g, b, a = snap[x, y]
                if a == 0 or not is_whitish(r, g, b, 192, 28):
                    continue
                touches = any(
                    nx < 0 or ny < 0 or nx >= ow or ny >= oh or snap[nx, ny][3] == 0
                    for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1))
                )
                if not touches:
                    continue
                if recolor_fringe:
                    best = None
                    best_l = 999.0
                    for dy in (-1, 0, 1):
                        for dx in (-1, 0, 1):
                            if dx == 0 and dy == 0:
                                continue
                            nx, ny = x + dx, y + dy
                            if 0 <= nx < ow and 0 <= ny < oh and snap[nx, ny][3] > 0:
                                nr, ng, nb, _ = snap[nx, ny]
                                if not is_whitish(nr, ng, nb, 192, 28):
                                    nl = (2 * nr + 4 * ng + 3 * nb) / 9.0
                                    if nl < best_l:
                                        best_l = nl
                                        best = (nr, ng, nb)
                    if best and best_l < max_neighbor_lum:
                        opx[x, y] = (int(best[0] * 0.88), int(best[1] * 0.88), int(best[2] * 0.88), 255)
                    elif best_l < max_neighbor_lum:
                        opx[x, y] = (0, 0, 0, 0)
                else:
                    opx[x, y] = (0, 0, 0, 0)

    return out


def extract_white_sprite(cell_raw: Image.Image, tw: int, th: int, recolor_fringe=False, cavity_min=999999):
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

    # 1. Exterior flood-fill white background removal (protects interior white crystal tips & fire cores!)
    vis = [[False] * ow for _ in range(oh)]
    for y in range(oh):
        for x in range(ow):
            if vis[y][x] or not is_bg_white(*opx[x, y][:3], 230, 24):
                continue
            q = deque([(x, y)])
            vis[y][x] = True
            comp = [(x, y)]
            border = (x == 0 or y == 0 or x == ow - 1 or y == oh - 1)
            while q:
                cx, cy = q.popleft()
                for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                    nx, ny = cx + dx, cy + dy
                    if 0 <= nx < ow and 0 <= ny < oh and not vis[ny][nx]:
                        if is_bg_white(*opx[nx, ny][:3], 230, 24):
                            vis[ny][nx] = True
                            q.append((nx, ny))
                            comp.append((nx, ny))
                            if nx == 0 or ny == 0 or nx == ow - 1 or ny == oh - 1:
                                border = True
            if border or len(comp) >= cavity_min:
                for cx, cy in comp:
                    opx[cx, cy] = (0, 0, 0, 0)

    # 2. Outer 1px white JPEG halo cleanup (dark-bg recolor defringe OR crisp erase!)
    for pass_i in range(2 if recolor_fringe else 1):
        snap = out.copy().load()
        edge_lum = 196 if (recolor_fringe and pass_i == 0) else 212
        edge_sat = 32 if (recolor_fringe and pass_i == 0) else 24
        for y in range(oh):
            for x in range(ow):
                r, g, b, a = snap[x, y]
                if a == 0:
                    continue
                touches = any(
                    nx < 0 or ny < 0 or nx >= ow or ny >= oh or snap[nx, ny][3] == 0
                    for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1))
                )
                if not touches or not is_whitish(r, g, b, edge_lum, edge_sat):
                    continue
                if not recolor_fringe or pass_i == 1:
                    opx[x, y] = (0, 0, 0, 0)
                else:
                    # Find darkest non-whitish interior neighbor -> preserves dark-slate outline on dark dungeon floor!
                    best = None
                    best_l = 999.0
                    for dy in (-1, 0, 1):
                        for dx in (-1, 0, 1):
                            if dx == 0 and dy == 0: continue
                            nx, ny = x + dx, y + dy
                            if 0 <= nx < ow and 0 <= ny < oh and snap[nx, ny][3] > 0:
                                nr, ng, nb, _ = snap[nx, ny]
                                if not is_whitish(nr, ng, nb, edge_lum, edge_sat):
                                    nl = (2 * nr + 4 * ng + 3 * nb) / 9.0
                                    if nl < best_l:
                                        best_l = nl
                                        best = (nr, ng, nb)
                    if best:
                        opx[x, y] = (int(best[0] * 0.85), int(best[1] * 0.85), int(best[2] * 0.85), 255)
                    else:
                        opx[x, y] = (0, 0, 0, 0)

    # 3. Clean enclosed pure-white background cavities (framed by dark bark/outlines, never touching bright highlights!)
    out = clean_enclosed_white_cavities(out, lum_min=215, sat_max=24, max_neighbor_lum=152, recolor_fringe=True)

    # 4. Trim transparent border cleanly
    bb = out.getbbox()
    return out.crop(bb) if bb else out


def find_diff_bbox(scene480: Image.Image, clean480: Image.Image, roi, thresh=44):
    """Locate exact object bounding box inside search ROI using |Scene - CleanBG| (excluding soft ground shadows)."""
    x0, y0, x1, y1 = roi
    sp, bp = scene480.load(), clean480.load()
    minx, miny, maxx, maxy = x1, y1, x0, y0
    hits = 0
    for y in range(max(0, y0), min(270, y1)):
        for x in range(max(0, x0), min(480, x1)):
            sr, sg, sb = sp[x, y]
            br, bg, bb = bp[x, y]
            d = abs(sr - br) + abs(sg - bg) + abs(sb - bb)
            # Exclude darkened grass cast shadow
            is_shadow = sr < br and sg < bg and sb < bb and abs((sr - br) - (sg - bg)) < 16 and d < 88
            if d >= thresh and not is_shadow:
                hits += 1
                if x < minx: minx = x
                if x > maxx: maxx = x
                if y < miny: miny = y
                if y > maxy: maxy = y
    if hits < 10 or maxx <= minx or maxy <= miny:
        return (x0, y0, x1 - x0, y1 - y0)
    return (minx, miny, maxx - minx + 1, maxy - miny + 1)


def build_area1():
    a_dir = OUT / "area1"
    p_dir = a_dir / "parts"
    p_dir.mkdir(parents=True, exist_ok=True)
    shutil.copy2(CUTTER_DIR / "track3-clean-bg-480x270.png", a_dir / "clean-bg.png")
    shutil.copy2(CUTTER_DIR / "track3-scene-480x270.png", a_dir / "scene-orig.png")
    shutil.copy2(CUTTER_DIR / "track3-water-mask-480x270.png", a_dir / "water-mask.png")
    shutil.copy2(CUTTER_DIR / "reconstructed-preview.png", a_dir / "reconstructed-preview.png")

    cm = json.loads((CUTTER_DIR / "manifest.json").read_text())
    parts_out = []
    # Map solid collider radius & interactivity per Area 1 part
    coll_map = {
        "ancient-tree": (20, 0.90),
        "blossom-tree": (14, 0.93),
        "ruin-arch": (0, 0.94),  # portal archway (walk-through!)
        "guardian": (16, 0.92),
        "bridge": (0, 0.50),
        "fallen-log": (16, 0.85),
        "ruin-pillar": (10, 0.92),
        "sapling-sw": (8, 0.94),
        "sapling-se": (8, 0.94),
        "lantern-stairs": (6, 0.94),
        "lantern-plaza": (6, 0.94),
        "boulder-nw": (11, 0.88),
        "boulder-e": (11, 0.88),
    }
    for mp in cm["parts"]:
        pid = mp["id"]
        src_im = Image.open(CUTTER_DIR / mp["file"]).convert("RGBA")
        cleaned_im = clean_enclosed_white_cavities(src_im, lum_min=215, sat_max=24, max_neighbor_lum=152, recolor_fringe=True)
        cleaned_im.save(p_dir / f"{pid}.png")
        rad, _ = coll_map.get(pid, (8, 0.9))
        parts_out.append({
            "id": pid,
            "label": mp["label"],
            "file": f"area1/parts/{pid}.png",
            "x": mp["x"],
            "y": mp["y"],
            "w": mp["w"],
            "h": mp["h"],
            "anchorX": mp["anchorX"],
            "anchorY": mp["anchorY"],
            "layer": mp["layer"],
            "colliderRadius": rad,
            "castShadow": mp["layer"] != "bridge" and pid != "ruin-arch",
            "reflect": pid in ("ancient-tree", "blossom-tree", "ruin-pillar", "lantern-plaza"),
            "shrineId": "shrine-glade" if pid == "guardian" else None,
        })
    print(f"[Area 1] Ready ({len(parts_out)} parts)")
    return {
        "id": "area1",
        "name": "陽だまりのマナ渓谷",
        "subtitle": "Sunlit Mana Glade — 草原・渓流・段丘の聖域",
        "theme": "sunlit-meadow",
        "cleanBg": "area1/clean-bg.png",
        "waterMask": "area1/water-mask.png",
        "waterfallMask": None,
        "parts": parts_out,
        "defaultSpawn": {"x": 240, "y": 216},
        "portals": [
            {
                "id": "to-area2",
                "label": "東：古木と滝の回廊 →",
                "x": 456, "y": 208, "w": 24, "h": 54,
                "targetArea": "area2",
                "spawnX": 24, "spawnY": 214,
                "spawnDir": "E",
            },
            {
                "id": "to-area3",
                "label": "北：蒼晶の聖域へ ↑",
                "x": 252, "y": 50, "w": 40, "h": 24,
                "targetArea": "area3",
                "spawnX": 240, "spawnY": 244,
                "spawnDir": "N",
            },
        ],
        "lights": [
            {"x": 288, "y": 190, "radius": 24, "color": "255, 212, 118"},
            {"x": 193, "y": 106, "radius": 22, "color": "255, 212, 118"},
            {"x": 272, "y": 54, "radius": 34, "color": "101, 226, 222"},
        ],
    }


def build_area2():
    a_dir = OUT / "area2"
    p_dir = a_dir / "parts"
    p_dir.mkdir(parents=True, exist_ok=True)

    scene_raw = Image.open(RAW / "area2-scene.jpg").convert("RGB")
    clean_raw = Image.open(RAW / "area2-clean-bg.jpg").convert("RGB")
    sheet_raw = Image.open(RAW / "area2-parts-sheet.jpg").convert("RGB")

    scene480 = downsample_medoid(scene_raw, 480, 270, 0.75)
    clean480 = downsample_medoid(clean_raw, 480, 270, 0.75)
    scene480.save(a_dir / "scene-orig.png")
    clean480.save(a_dir / "clean-bg.png")

    # Auto-extract water mask (plunge pool + outflow stream, excluding waterfall & stone bridge) and waterfall mask!
    cp = clean480.load()
    wmask = Image.new("RGBA", (480, 270), (0, 0, 0, 0))
    wm = wmask.load()
    wfmask = Image.new("RGBA", (480, 270), (0, 0, 0, 0))
    wfm = wfmask.load()
    for y in range(270):
        for x in range(480):
            r, g, b = cp[x, y]
            is_blue = b > r + 15 and b >= g - 16 and g > r - 4
            is_foam = r > 185 and g > 210 and b > 220
            if 182 <= x <= 284 and 18 <= y <= 116 and (is_blue or is_foam):
                wfm[x, y] = (255, 255, 255, 255)
            elif y >= 100 and is_blue:
                # Exclude arched stone bridge zone (x in 304..368, y in 154..198 where stone is gray!)
                wm[x, y] = (255, 255, 255, 255)
    wmask.save(a_dir / "water-mask.png")
    wfmask.save(a_dir / "waterfall-mask.png")

    # Slice 3x2 sheet (bottom-right has lantern on left, moss-boulder on right)
    sw, sh = sheet_raw.size
    cw, ch = sw // 3, sh // 2
    br = sheet_raw.crop((cw * 2, ch, sw, sh))
    brw, brh = br.size

    # Auto-locate exact target boxes from |scene480 - clean480|!
    specs = [
        ("tree-nw", "古大樹・北西", sheet_raw.crop((0, 0, cw, ch)), (2, 26, 126, 146), 116, 114, 0.90, 17, True, True, None),
        ("tree-sw", "前衛の古木・西入口", sheet_raw.crop((cw, 0, cw * 2, ch)), (2, 170, 118, 270), 108, 100, 0.92, 15, True, False, None),
        ("tree-ne", "聖域の翠樹・北東", sheet_raw.crop((cw * 2, 0, sw, ch)), (392, 34, 480, 154), 86, 112, 0.93, 13, True, False, None),
        ("monolith", "滝の聖域石碑", sheet_raw.crop((0, ch, cw, sh)), (354, 72, 408, 144), 40, 62, 0.92, 14, True, False, "shrine-waterfall"),
        ("fallen-log", "苔むした倒木", sheet_raw.crop((cw, ch, cw * 2, sh)), (196, 218, 266, 254), 56, 24, 0.85, 16, True, False, None),
        ("lantern", "橋の石灯籠", br.crop((0, 0, int(brw * 0.44), brh)), (296, 192, 322, 226), 16, 26, 0.94, 6, True, False, None),
        ("boulder-mid", "滝壺の苔岩", br.crop((int(brw * 0.44), 0, brw, brh)), (128, 144, 172, 178), 34, 26, 0.88, 12, True, True, None),
        ("boulder-se", "南東の苔岩", br.crop((int(brw * 0.44), 0, brw, brh)), (386, 212, 438, 254), 40, 30, 0.88, 14, True, False, None),
    ]

    parts_out = []
    for pid, label, raw_crop, roi, max_w, max_h, anchor_r, rad, cast_sh, refl, shrine_id in specs:
        bx, by, bw, bh = find_diff_bbox(scene480, clean480, roi, thresh=44)
        # Extract cleanly to match the exact diff bounding size (bounded by max_w/max_h)
        tw = min(max_w, max(14, bw))
        th = min(max_h, max(16, bh))
        im = extract_white_sprite(raw_crop, tw, th, recolor_fringe=False, cavity_min=999999)
        im.save(p_dir / f"{pid}.png")
        px_x = bx + (bw - im.width) // 2
        px_y = by + (bh - im.height)
        parts_out.append({
            "id": pid,
            "label": label,
            "file": f"area2/parts/{pid}.png",
            "x": px_x,
            "y": px_y,
            "w": im.width,
            "h": im.height,
            "anchorX": px_x + im.width // 2,
            "anchorY": px_y + int(round(im.height * anchor_r)),
            "layer": "prop",
            "colliderRadius": rad,
            "castShadow": cast_sh,
            "reflect": refl,
            "shrineId": shrine_id,
        })
        print(f"  [Area 2] {pid}: {im.width}x{im.height} at ({px_x}, {px_y}) [diff={bw}x{bh}]")

    # Reconstruct preview
    recon = clean480.convert("RGBA")
    for p in sorted(parts_out, key=lambda o: o["anchorY"]):
        pim = Image.open(OUT / p["file"]).convert("RGBA")
        tmp = Image.new("RGBA", recon.size, (0, 0, 0, 0))
        tmp.paste(pim, (p["x"], p["y"]))
        recon = Image.alpha_composite(recon, tmp)
    recon.convert("RGB").save(a_dir / "reconstructed-preview.png")

    return {
        "id": "area2",
        "name": "古木と滝の回廊",
        "subtitle": "Whispering Waterfall Glade — 密林・滝壺・石のアーチ橋",
        "theme": "waterfall-forest",
        "cleanBg": "area2/clean-bg.png",
        "waterMask": "area2/water-mask.png",
        "waterfallMask": "area2/waterfall-mask.png",
        "parts": parts_out,
        "defaultSpawn": {"x": 38, "y": 214},
        "portals": [
            {
                "id": "to-area1",
                "label": "← 西：陽だまりのマナ渓谷",
                "x": 0, "y": 196, "w": 22, "h": 46,
                "targetArea": "area1",
                "spawnX": 442, "spawnY": 236,
                "spawnDir": "W",
            },
            {
                "id": "to-area3-shrine",
                "label": "✦ 石碑の転移陣：蒼晶の聖域へ",
                "x": 344, "y": 116, "w": 72, "h": 38,
                "targetArea": "area3",
                "spawnX": 404, "spawnY": 154,
                "spawnDir": "W",
                "requiresInteract": True,
            },
        ],
        "lights": [
            {"x": 308, "y": 208, "radius": 24, "color": "255, 212, 118"},
            {"x": 380, "y": 108, "radius": 34, "color": "101, 226, 222"},
        ],
    }


def build_area3():
    a_dir = OUT / "area3"
    p_dir = a_dir / "parts"
    p_dir.mkdir(parents=True, exist_ok=True)

    scene_raw = Image.open(RAW / "area3-scene.jpg").convert("RGB")
    clean_raw = Image.open(RAW / "area3-clean-bg.jpg").convert("RGB")
    sheet_raw = Image.open(RAW / "area3-parts-sheet.jpg").convert("RGB")

    scene480 = downsample_medoid(scene_raw, 480, 270, 0.75)
    clean480 = downsample_medoid(clean_raw, 480, 270, 0.75)
    scene480.save(a_dir / "scene-orig.png")
    clean480.save(a_dir / "clean-bg.png")

    # Auto-extract subterranean mana moat water mask (strictly inside central oval moat, excluding all 3 stone bridges!)
    cp = clean480.load()
    wmask = Image.new("RGBA", (480, 270), (0, 0, 0, 0))
    wm = wmask.load()
    for y in range(90, 216):
        for x in range(108, 372):
            # Exclude South, West, and East carved stone bridges explicitly!
            if (218 <= x <= 262 and 178 <= y <= 228):
                continue
            if (106 <= x <= 186 and 138 <= y <= 174):
                continue
            if (294 <= x <= 374 and 138 <= y <= 174):
                continue
            outer = ((x - 240) / 128) ** 2 + ((y - 152) / 58) ** 2
            inner = ((x - 240) / 64) ** 2 + ((y - 152) / 36) ** 2
            if outer <= 1.0 and inner >= 0.98:
                r, g, b = cp[x, y]
                if b > r + 16 and g > r + 4:
                    wm[x, y] = (255, 255, 255, 255)
    wmask.save(a_dir / "water-mask.png")

    # Slice 2x2 sheet: (0,0)=grand-crystal, (1,0)=pillar-l, (0,1)=pillar-r, (1,1)=brazier
    sw, sh = sheet_raw.size
    hw, hh = sw // 2, sh // 2
    crop_crystal = sheet_raw.crop((0, 0, hw, hh))
    crop_pillar_l = sheet_raw.crop((hw, 0, sw, hh))
    crop_pillar_r = sheet_raw.crop((0, hh, hw, sh))
    crop_brazier = sheet_raw.crop((hw, hh, sw, sh))

    # Extract with recolor_fringe=True -> ULTIMATE DARK-BG DEFRINGE STRESS TEST!
    specs = [
        ("grand-crystal", "大マナ結晶尖塔", crop_crystal, (206, 94, 274, 168), 54, 64, 0.88, 16, "shrine-crystal"),
        ("pillar-nw", "聖域の石柱・北西", crop_pillar_l, (72, 38, 118, 116), 34, 68, 0.92, 12, None),
        ("pillar-ne", "聖域の石柱・北東", crop_pillar_r, (364, 38, 408, 116), 34, 68, 0.92, 12, None),
        ("pillar-sw", "聖域の石柱・南西", crop_pillar_l, (72, 146, 118, 224), 34, 68, 0.92, 12, None),
        ("pillar-se", "聖域の石柱・南東", crop_pillar_r, (364, 146, 408, 224), 34, 68, 0.92, 12, None),
        ("brazier-l", "聖域の篝火・左", crop_brazier, (190, 174, 218, 226), 20, 44, 0.92, 7, None),
        ("brazier-r", "聖域の篝火・右", crop_brazier, (262, 174, 290, 226), 20, 44, 0.92, 7, None),
    ]

    parts_out = []
    for pid, label, raw_crop, roi, max_w, max_h, anchor_r, rad, shrine_id in specs:
        bx, by, bw, bh = find_diff_bbox(scene480, clean480, roi, thresh=36)
        tw = min(max_w, max(16, bw))
        th = min(max_h, max(20, bh))
        im = extract_white_sprite(raw_crop, tw, th, recolor_fringe=True, cavity_min=999999)
        im.save(p_dir / f"{pid}.png")
        px_x = bx + (bw - im.width) // 2
        px_y = by + (bh - im.height)
        parts_out.append({
            "id": pid,
            "label": label,
            "file": f"area3/parts/{pid}.png",
            "x": px_x,
            "y": px_y,
            "w": im.width,
            "h": im.height,
            "anchorX": px_x + im.width // 2,
            "anchorY": px_y + int(round(im.height * anchor_r)),
            "layer": "prop",
            "colliderRadius": rad,
            "castShadow": True,
            "reflect": pid in ("grand-crystal", "brazier-l", "brazier-r"),
            "shrineId": shrine_id,
        })
        print(f"  [Area 3 Dark-Defringe] {pid}: {im.width}x{im.height} at ({px_x}, {px_y}) [diff={bw}x{bh}]")

    # Reconstruct preview on dark slate floor!
    recon = clean480.convert("RGBA")
    for p in sorted(parts_out, key=lambda o: o["anchorY"]):
        pim = Image.open(OUT / p["file"]).convert("RGBA")
        tmp = Image.new("RGBA", recon.size, (0, 0, 0, 0))
        tmp.paste(pim, (p["x"], p["y"]))
        recon = Image.alpha_composite(recon, tmp)
    recon.convert("RGB").save(a_dir / "reconstructed-preview.png")

    return {
        "id": "area3",
        "name": "蒼晶の聖域",
        "subtitle": "Azure Crystal Sanctum — 薄明の結晶遺跡と地下泉",
        "theme": "crystal-sanctum",
        "cleanBg": "area3/clean-bg.png",
        "waterMask": "area3/water-mask.png",
        "waterfallMask": None,
        "parts": parts_out,
        "defaultSpawn": {"x": 240, "y": 244},
        "portals": [
            {
                "id": "to-area1",
                "label": "↓ 南：陽だまりのマナ渓谷へ",
                "x": 212, "y": 252, "w": 56, "h": 18,
                "targetArea": "area1",
                "spawnX": 272, "spawnY": 78,
                "spawnDir": "S",
            },
        ],
        "lights": [
            {"x": 240, "y": 140, "radius": 58, "color": "101, 226, 222"},
            {"x": 204, "y": 190, "radius": 34, "color": "255, 198, 92"},
            {"x": 276, "y": 190, "radius": 34, "color": "255, 198, 92"},
            {"x": 58, "y": 66, "radius": 32, "color": "196, 128, 255"},
            {"x": 420, "y": 222, "radius": 32, "color": "196, 128, 255"},
            {"x": 60, "y": 222, "radius": 32, "color": "101, 226, 222"},
            {"x": 422, "y": 66, "radius": 32, "color": "101, 226, 222"},
        ],
    }


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    areas = [build_area1(), build_area2(), build_area3()]
    manifest = {"width": 480, "height": 270, "startArea": "area1", "areas": areas}
    (OUT / "stage-manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False))
    print("Built complete 3-area stage manifest at", OUT / "stage-manifest.json")


if __name__ == "__main__":
    main()
