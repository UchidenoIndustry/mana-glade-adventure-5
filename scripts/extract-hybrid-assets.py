#!/usr/bin/env python3
"""
Adventure 5 Benchmark — Track 2 Precision Pixel-Grid Extractor & Palette Harmonizer
Converts AI raw overpaints (.jpg) into crisp 1:1 logical RPG pixel art (.png):
  1. Bounding-box normalization + center-block medoid sampling (eliminates JPEG ringing & blur)
  2. Smart exterior + large-cavity flood-fill white removal (preserves white highlights/eyes/ivory!)
  3. 1px perimeter anti-halo cleanup (removes bright JPEG boundary fringes)
  4. Curated "Sunlit Mana" harmonic palette snapping (unifies warm-sun / cool-indigo color harmony)
  5. Automatic connected-component articulation for the Multi-Part Guardian Boss
  6. Foot-baseline locking + crisp 48x48 Hero playable sheet & 32x32 2x2 Portrait extraction
"""
import json
import math
from collections import deque
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT / "work" / "ai-raw"
OUT_HYBRID = ROOT / "public" / "assets" / "hybrid"
OUT_REF = ROOT / "public" / "assets" / "ref"
PAL_JSON = json.loads((ROOT / "scripts" / "palette.json").read_text())["ramps"]

OUT_HYBRID.mkdir(parents=True, exist_ok=True)
OUT_REF.mkdir(parents=True, exist_ok=True)


def build_harmonic_palette():
    """Expand the 56-color Master Palette with 1 midpoint between adjacent ramp steps for smooth yet hue-locked pixel art."""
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


def nearest_palette(r, g, b, pal=MASTER_PAL):
    best = pal[0]
    best_d = 1e18
    for cr, cg, cb in pal:
        dr = cr - r
        dg = cg - g
        db = cb - b
        d = 2 * dr * dr + 4 * dg * dg + 3 * db * db
        if d < best_d:
            best_d = d
            best = (cr, cg, cb)
    return best


def is_bg_white(r, g, b, thresh=236, chroma=18):
    return r >= thresh and g >= thresh and b >= thresh and (max(r, g, b) - min(r, g, b)) <= chroma


def sample_medoid(pixels, w, h, cx, cy, rad):
    """Take perceptual medoid of a small neighborhood around (cx, cy) to crush JPEG ringing."""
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
    best_sum = 1e18
    for p in pts:
        s = 0
        for q in pts:
            dr = p[0] - q[0]
            dg = p[1] - q[1]
            db = p[2] - q[2]
            s += 2 * dr * dr + 4 * dg * dg + 3 * db * db
        if s < best_sum:
            best_sum = s
            best = p
    return best


def find_content_bbox(img, bg_thresh=234):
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


def flood_remove_white(rgba_img, cavity_min_area=18, white_thresh=232):
    """Remove exterior white background AND large enclosed white cavities (e.g. under arch, between legs/wings), preserving white eyes/highlights!"""
    w, h = rgba_img.size
    px = rgba_img.load()
    visited = [[False] * w for _ in range(h)]

    def bfs(sx, sy):
        q = deque([(sx, sy)])
        visited[sy][sx] = True
        comp = [(sx, sy)]
        touches_border = (sx == 0 or sy == 0 or sx == w - 1 or sy == h - 1)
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
                            touches_border = True
        return comp, touches_border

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


def clean_white_fringe(rgba_img, light_thresh=208, chroma_max=26):
    """Strip 1px bright grayish-white JPEG halo pixels bordering transparent background."""
    w, h = rgba_img.size
    px = rgba_img.load()
    to_clear = []
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            touches_trans = False
            for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                nx, ny = x + dx, y + dy
                if nx < 0 or ny < 0 or nx >= w or ny >= h or px[nx, ny][3] == 0:
                    touches_trans = True
                    break
            if not touches_trans:
                continue
            lum = (r * 2 + g * 4 + b * 3) / 9.0
            sat = max(r, g, b) - min(r, g, b)
            if lum >= light_thresh and sat <= chroma_max:
                to_clear.append((x, y))
    for x, y in to_clear:
        px[x, y] = (0, 0, 0, 0)
    return rgba_img


def harmonize_palette(rgba_img, blend_strength=0.72):
    """Snap/blend opaque pixels toward our curated Sunlit Mana harmonic palette so AI sprites share exact color temperature with code terrain!"""
    w, h = rgba_img.size
    px = rgba_img.load()
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a < 128:
                px[x, y] = (0, 0, 0, 0)
                continue
            pr, pg, pb = nearest_palette(r, g, b)
            if blend_strength >= 0.99:
                px[x, y] = (pr, pg, pb, 255)
            else:
                nr = int(round(r * (1 - blend_strength) + pr * blend_strength))
                ng = int(round(g * (1 - blend_strength) + pg * blend_strength))
                nb = int(round(b * (1 - blend_strength) + pb * blend_strength))
                # Snap final to nearest harmonic palette to enforce crisp limited color count!
                fr, fg, fb = nearest_palette(nr, ng, nb)
                px[x, y] = (fr, fg, fb, 255)
    return rgba_img


def extract_single_sprite(raw_path, target_w, target_h, pad_x=2, pad_top=2, pad_bot=4, cavity_min=16, harmonize=True):
    """Extract a single sprite centered horizontally and bottom-aligned inside (target_w, target_h)."""
    raw = Image.open(raw_path).convert("RGB")
    bbox = find_content_bbox(raw)
    crop = raw.crop(bbox)
    cw, ch = crop.size
    avail_w = target_w - pad_x * 2
    avail_h = target_h - pad_top - pad_bot
    scale = min(avail_w / cw, avail_h / ch)
    out_w = max(1, int(round(cw * scale)))
    out_h = max(1, int(round(ch * scale)))

    src_px = crop.load()
    step = cw / out_w
    rad = max(0.6, min(2.0, step * 0.24))

    out = Image.new("RGBA", (target_w, target_h), (0, 0, 0, 0))
    ox = (target_w - out_w) // 2
    oy = target_h - pad_bot - out_h
    out_px = out.load()

    for y in range(out_h):
        sy = (y + 0.5) * (ch / out_h)
        for x in range(out_w):
            sx = (x + 0.5) * (cw / out_w)
            r, g, b = sample_medoid(src_px, cw, ch, sx, sy, rad)
            out_px[ox + x, oy + y] = (r, g, b, 255)

    flood_remove_white(out, cavity_min_area=cavity_min, white_thresh=232)
    clean_white_fringe(out, light_thresh=210, chroma_max=26)
    if harmonize:
        harmonize_palette(out, blend_strength=0.85)
    return out


def extract_guardian_multipart(raw_path):
    """Extract the majestic 96x84 Guardian (fits cleanly inside 480x270 sanctuary!) AND auto-split connected components into articulated animated parts!"""
    full = extract_single_sprite(raw_path, 96, 84, pad_x=2, pad_top=2, pad_bot=2, cavity_min=10, harmonize=True)
    full.save(OUT_HYBRID / "guardian-full.png")

    # Split Guardian cleanly into 4 articulated parts using 4-connected components on cyan/stone separation!
    w, h = full.size
    px = full.load()
    parts_pts = {"torso": [], "wing-l": [], "wing-r": [], "tail": []}

    # Find horizontal empty gap above floating tail (y in 62..76)
    best_y = 68
    for y in range(62, 76):
        if sum(1 for x in range(32, 64) if px[x, y][3] > 0) == 0:
            best_y = y
            break

    is_wing_l = [[False] * w for _ in range(h)]
    is_wing_r = [[False] * w for _ in range(h)]
    def flood_wing(mask, side):
        q = deque()
        for y in range(h):
            for x in range(w):
                if px[x, y][3] == 0:
                    continue
                if (side == "l" and x < 23) or (side == "r" and x > 73):
                    mask[y][x] = True
                    q.append((x, y))
        while q:
            cx, cy = q.popleft()
            for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                nx, ny = cx + dx, cy + dy
                if 0 <= nx < w and 0 <= ny < h and not mask[ny][nx] and px[nx, ny][3] > 0:
                    r, g, b, _ = px[nx, ny]
                    in_body_x = (27 <= nx <= 68)
                    is_cyan_or_dark_teal = (b >= r + 14) or (b >= r + 6 and g > r + 4)
                    if (not in_body_x) or (is_cyan_or_dark_teal and (nx <= 29 or nx >= 66)):
                        mask[ny][nx] = True
                        q.append((nx, ny))

    flood_wing(is_wing_l, "l")
    flood_wing(is_wing_r, "r")

    for y in range(h):
        for x in range(w):
            if px[x, y][3] == 0:
                continue
            if is_wing_l[y][x]:
                parts_pts["wing-l"].append((x, y))
            elif is_wing_r[y][x]:
                parts_pts["wing-r"].append((x, y))
            elif y >= best_y:
                parts_pts["tail"].append((x, y))
            else:
                parts_pts["torso"].append((x, y))

    meta = {"fullW": w, "fullH": h, "parts": {}}
    for name, all_pts in parts_pts.items():
        if not all_pts:
            continue
        # Remove tiny detached <20px outline flecks on separated wings
        if name in ("wing-l", "wing-r"):
            pset = set(all_pts)
            seen_w = set()
            kept = []
            for pt in all_pts:
                if pt in seen_w:
                    continue
                q = deque([pt])
                seen_w.add(pt)
                comp = [pt]
                while q:
                    cx, cy = q.popleft()
                    for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                        np = (cx + dx, cy + dy)
                        if np in pset and np not in seen_w:
                            seen_w.add(np)
                            q.append(np)
                            comp.append(np)
                if len(comp) >= 24:
                    kept.extend(comp)
            all_pts = kept
        minx = min(p[0] for p in all_pts)
        maxx = max(p[0] for p in all_pts)
        miny = min(p[1] for p in all_pts)
        maxy = max(p[1] for p in all_pts)
        pw = maxx - minx + 3
        ph = maxy - miny + 3
        pimg = Image.new("RGBA", (pw, ph), (0, 0, 0, 0))
        ppx = pimg.load()
        for x, y in all_pts:
            ppx[x - minx + 1, y - miny + 1] = px[x, y]
        pimg.save(OUT_HYBRID / f"guardian-{name}.png")
        meta["parts"][name] = {
            "file": f"guardian-{name}.png",
            "ox": minx - 1 - w // 2,
            "oy": miny - 1 - h // 2,
            "w": pw,
            "h": ph,
            "pixels": len(all_pts),
        }
    (OUT_HYBRID / "guardian-meta.json").write_text(json.dumps(meta, indent=2))
    print("Guardian multi-part split:", {k: v["pixels"] for k, v in meta["parts"].items()}, f"(tail y={best_y})")


def extract_grid_cell(raw_crop, cell_w, cell_h, target_char_h, foot_y, cavity_min=10):
    bbox = find_content_bbox(raw_crop, bg_thresh=232)
    crop = raw_crop.crop(bbox)
    cw, ch = crop.size
    scale = min((cell_w - 4) / cw, target_char_h / ch)
    out_w = max(1, int(round(cw * scale)))
    out_h = max(1, int(round(ch * scale)))

    src_px = crop.load()
    step = cw / out_w
    rad = max(0.6, min(2.0, step * 0.22))

    out = Image.new("RGBA", (cell_w, cell_h), (0, 0, 0, 0))
    ox = (cell_w - out_w) // 2
    oy = foot_y - out_h
    out_px = out.load()

    for y in range(out_h):
        sy = (y + 0.5) * (ch / out_h)
        for x in range(out_w):
            sx = (x + 0.5) * (cw / out_w)
            r, g, b = sample_medoid(src_px, cw, ch, sx, sy, rad)
            out_px[ox + x, oy + y] = (r, g, b, 255)

    flood_remove_white(out, cavity_min_area=cavity_min, white_thresh=232)
    clean_white_fringe(out, light_thresh=214, chroma_max=22)
    harmonize_palette(out, blend_strength=0.82)
    return out


def make_blink_variant(cell):
    """Subtle 1-frame eye blink on the AI-extracted 48x48 hero for living idle secondary motion!"""
    out = cell.copy()
    px = out.load()
    w, h = out.size
    # Detect dark eye pixels inside head band (y=15..22, x=17..31) and soften upper eye row to skin/lid!
    skin = tuple(PAL_JSON["skin"][1])
    lid = tuple(PAL_JSON["bark"][0])
    for y in range(15, 22):
        for x in range(17, 32):
            r, g, b, a = px[x, y]
            if a == 255 and r < 65 and g < 60 and b < 75:
                # Check if neighbor below is also dark/white eye -> replace top row with eyelid!
                if y + 1 < h and px[x, y + 1][3] == 255:
                    nr, ng, nb, _ = px[x, y + 1]
                    if nr > 190 and ng > 180 and nb > 170:
                        px[x, y] = (*skin, 255)
                        px[x, y + 1] = (*lid, 255)
    return out


def make_walk_step_variant(cell, mode, phase):
    """Synthesize seamless, tear-free classic 16-bit JRPG walk stride frames from crisp AI master poses."""
    w, h = cell.size
    out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    src = cell.load()
    dst = out.load()

    # Phase 0: left foot lift / stride A, Phase 1: neutral bounce up, Phase 2: right foot lift / stride B, Phase 3: neutral bounce up
    bob = -1 if phase in (1, 3) else 0
    scarf_dy = -1 if phase == 0 else (1 if phase == 2 else 0)

    # First draw solid continuous torso/head/hips (rows 0..34) shifted by bob, filling hip seam if bob == -1
    for y in range(h):
        for x in range(w):
            c = src[x, y]
            if c[3] == 0:
                continue
            # Trailing crimson scarf tail flutter (left side of E sprite)
            is_scarf_tail = (mode == "E" and x <= 17 and 20 <= y <= 31 and c[0] > c[1] + 35)
            if y < 34:
                ny = y + bob + (scarf_dy if is_scarf_tail else 0)
                if 0 <= ny < h:
                    dst[x, ny] = c
                # Prevent 1px horizontal seam at waist when bob == -1
                if bob == -1 and y == 33 and not is_scarf_tail:
                    dst[x, 33] = c
            else:
                # Legs/boots (y >= 34)
                nx, ny = x, y
                if mode in ("S", "N"):
                    if phase == 0 and x < w // 2:
                        ny = max(34, y - 2)
                    elif phase == 2 and x >= w // 2:
                        ny = max(34, y - 2)
                else:
                    # East side walk: compress/swap stride subtly with zero gaps
                    if phase == 1 or phase == 3:
                        # Passing frame: bring boots slightly closer to center x=24
                        nx = int(round(24 + (x - 24) * 0.55))
                        ny = y if y < 41 else y
                    elif phase == 2:
                        # Opposite leg forward: subtle lean & foot lift
                        nx = int(round(24 + (x - 24) * 0.85))
                        if x > 24:
                            ny = max(34, y - 1)
                if 0 <= nx < w and 0 <= ny < h:
                    dst[nx, ny] = c
    return out


def add_slash_arc(cell, dir_name, stage):
    """Overlay crisp 1:1 pixel crescent slash smear onto AI hero slash pose."""
    out = cell.copy()
    px = out.load()
    w, h = out.size
    cx, cy = 24, 26
    if stage == 0:
        # Anticipation sword glint
        gx, gy = (32, 22) if dir_name == "E" else (16, 22) if dir_name == "W" else (28, 30) if dir_name == "S" else (28, 16)
        for dx, dy in [(0, 0), (-1, 0), (1, 0), (0, -1), (0, 1)]:
            if 0 <= gx + dx < w and 0 <= gy + dy < h:
                px[gx + dx, gy + dy] = (*PAL_JSON["gold"][4 if dx == 0 and dy == 0 else 3], 255)
        return out

    if dir_name == "E":
        acx, acy = 27, 25
        a0, a1 = (-1.25, 0.95) if stage == 1 else (-0.15, 1.15)
        r_in, r_out = (11, 20) if stage == 1 else (14, 19)
    elif dir_name == "W":
        acx, acy = 21, 25
        a0, a1 = (2.15, 4.35) if stage == 1 else (1.95, 3.25)
        r_in, r_out = (11, 20) if stage == 1 else (14, 19)
    elif dir_name == "S":
        acx, acy = 24, 28
        a0, a1 = (0.15, 2.95) if stage == 1 else (1.45, 2.95)
        r_in, r_out = (10, 19) if stage == 1 else (13, 18)
    else:
        acx, acy = 24, 20
        a0, a1 = (-2.95, -0.15) if stage == 1 else (-1.65, -0.15)
        r_in, r_out = (10, 19) if stage == 1 else (13, 18)

    for y in range(h):
        for x in range(w):
            dx, dy = x - acx, y - acy
            r = math.hypot(dx, dy)
            if r < r_in or r > r_out:
                continue
            ang = math.atan2(dy, dx)
            while ang < a0 - math.pi: ang += math.tau
            while ang > a0 + math.pi: ang -= math.tau
            if a0 <= ang <= a1:
                prog = (ang - a0) / (a1 - a0 + 1e-6)
                c = PAL_JSON["mana"][4] if r > r_out - 2.0 else PAL_JSON["mana"][3] if prog > 0.55 else PAL_JSON["mana"][2] if prog > 0.25 else PAL_JSON["mana"][1]
                px[x, y] = (*c, 255)
    return out


def extract_hero_assets():
    raw_2x2 = Image.open(RAW_DIR / "hybrid-hero-raw.jpg").convert("RGB")
    rw, rh = raw_2x2.size
    hw, hh = rw // 2, rh // 2

    s_idle = extract_grid_cell(raw_2x2.crop((0, 0, hw, hh)), 48, 48, 36, 43)
    e_walk_pose = extract_grid_cell(raw_2x2.crop((hw, 0, rw, hh)), 48, 48, 36, 43)
    n_idle = extract_grid_cell(raw_2x2.crop((0, hh, hw, rh)), 48, 48, 36, 43)
    e_slash_pose = extract_grid_cell(raw_2x2.crop((hw, hh, rw, rh)), 48, 48, 36, 43)

    # Check if full 4x3 AI walk cycle sheet exists!
    walk_4x3_path = RAW_DIR / "hybrid-hero-walk-4x3-raw.jpg"
    walk_frames = None
    if walk_4x3_path.exists():
        wraw = Image.open(walk_4x3_path).convert("RGB")
        cw, ch = wraw.size[0] // 4, wraw.size[1] // 3
        walk_frames = {"S": [], "E": [], "N": [], "W": []}
        for r_idx, dname in enumerate(["S", "E", "N"]):
            for c_idx in range(4):
                cell = extract_grid_cell(
                    wraw.crop((c_idx * cw, r_idx * ch, (c_idx + 1) * cw, (r_idx + 1) * ch)),
                    48, 48, 36, 43
                )
                walk_frames[dname].append(cell)
        walk_frames["W"] = [im.transpose(Image.Transpose.FLIP_LEFT_RIGHT) for im in walk_frames["E"]]
        print("Extracted 12-frame AI Hero Walk Cycle (4x3)!")
    else:
        walk_frames = {
            "S": [make_walk_step_variant(s_idle, "S", p) for p in range(4)],
            "E": [make_walk_step_variant(e_walk_pose, "E", p) for p in range(4)],
            "N": [make_walk_step_variant(n_idle, "N", p) for p in range(4)],
        }
        walk_frames["W"] = [im.transpose(Image.Transpose.FLIP_LEFT_RIGHT) for im in walk_frames["E"]]
        print("Synthesized walk frames from AI 2x2 Hero Master poses (fallback).")

    idles = {
        "S": s_idle,
        "E": e_walk_pose,
        "N": n_idle,
        "W": e_walk_pose.transpose(Image.Transpose.FLIP_LEFT_RIGHT),
    }

    # Assemble 48*6 x 48*4 hero-sheet.png (cols: idle, idle-blink, walk0..3)
    sheet = Image.new("RGBA", (48 * 6, 48 * 4), (0, 0, 0, 0))
    slash_sheet = Image.new("RGBA", (48 * 3, 48 * 4), (0, 0, 0, 0))
    slash_bases = {
        "S": s_idle,
        "E": e_slash_pose,
        "N": n_idle,
        "W": e_slash_pose.transpose(Image.Transpose.FLIP_LEFT_RIGHT),
    }
    for r, dname in enumerate(["S", "E", "N", "W"]):
        idle_im = idles[dname]
        blink_im = make_blink_variant(idle_im) if dname != "N" else idle_im
        sheet.paste(idle_im, (0, r * 48))
        sheet.paste(blink_im, (48, r * 48))
        for c in range(4):
            sheet.paste(walk_frames[dname][c], ((c + 2) * 48, r * 48))
        for s in range(3):
            sl = add_slash_arc(slash_bases[dname], dname, s)
            slash_sheet.paste(sl, (s * 48, r * 48))

    sheet.save(OUT_HYBRID / "hero-sheet.png")
    slash_sheet.save(OUT_HYBRID / "hero-slash.png")


def extract_portrait_sheet():
    raw = Image.open(RAW_DIR / "hybrid-portrait-raw.jpg").convert("RGB")
    rw, rh = raw.size
    hw, hh = rw // 2, rh // 2
    out = Image.new("RGBA", (64, 64), (0, 0, 0, 0))
    quads = [(0, 0, 0, 0), (hw, 0, 32, 0), (0, hh, 0, 32), (hw, hh, 32, 32)]
    for sx, sy, dx, dy in quads:
        cell = extract_grid_cell(raw.crop((sx, sy, sx + hw, sy + hh)), 32, 32, 30, 32, cavity_min=20)
        out.paste(cell, (dx, dy))
    out.save(OUT_HYBRID / "portrait-sheet.png")


def extract_track3_ref():
    raw = Image.open(RAW_DIR / "track3-scene-ref.jpg").convert("RGB")
    # Exact 480x270 crisp medoid downsample so Track 3 can be toggled pixel-for-pixel inside the 480x270 viewport!
    w, h = raw.size
    src = raw.load()
    out = Image.new("RGB", (480, 270))
    dst = out.load()
    for y in range(270):
        sy = (y + 0.5) * (h / 270)
        for x in range(480):
            sx = (x + 0.5) * (w / 480)
            dst[x, y] = sample_medoid(src, w, h, sx, sy, 0.8)
    out.save(OUT_REF / "track3-scene-ref-480x270.png")


def main():
    print("Extracting Track 2 Hybrid Pixel Art Assets...")
    tree = extract_single_sprite(RAW_DIR / "hybrid-ancient-tree-raw.jpg", 118, 124, pad_x=2, pad_top=2, pad_bot=4, cavity_min=16)
    tree.save(OUT_HYBRID / "ancient-tree.png")
    print("  -> ancient-tree.png", tree.size)

    blossom_raw = RAW_DIR / "hybrid-blossom-tree-raw.jpg"
    if blossom_raw.exists():
        # Preserve sunlit crown petal texture by subtly enriching highlights before palette snap
        raw_b = Image.open(blossom_raw).convert("RGB")
        # Gentle contrast pull on very bright near-white pinks inside the blossom crown (not background!)
        bbox = find_content_bbox(raw_b)
        crop = raw_b.crop(bbox)
        cw, ch = crop.size
        cpx = crop.load()
        for y in range(ch):
            for x in range(cw):
                r, g, b = cpx[x, y]
                # If slightly pinkish bright pixel (not pure white outer bg), give gentle rose saturation so crown petals stay crisp!
                if r > 228 and g > 205 and b > 205 and (r - g) >= 4:
                    cpx[x, y] = (min(255, r), max(172, int(g * 0.90)), max(184, int(b * 0.92)))
        tmp_b = RAW_DIR / "_blossom_toned.png"
        crop.save(tmp_b)
        btree = extract_single_sprite(tmp_b, 96, 104, pad_x=2, pad_top=2, pad_bot=4, cavity_min=999999)
        btree.save(OUT_HYBRID / "blossom-tree.png")
        print("  -> blossom-tree.png", btree.size)

    arch = extract_single_sprite(RAW_DIR / "hybrid-ruin-arch-raw.jpg", 96, 58, pad_x=2, pad_top=2, pad_bot=2, cavity_min=20)
    arch.save(OUT_HYBRID / "ruin-arch.png")
    print("  -> ruin-arch.png", arch.size)

    extract_guardian_multipart(RAW_DIR / "hybrid-guardian-raw.jpg")
    extract_hero_assets()
    extract_portrait_sheet()
    extract_track3_ref()
    print("Done! All extracted hybrid & reference assets saved.")


if __name__ == "__main__":
    main()
