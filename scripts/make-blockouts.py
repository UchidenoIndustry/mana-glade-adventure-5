#!/usr/bin/env python3
"""
Generates clean, exact-geometry color-blockout guides for:
  - Track 3: Full 480x270 scene layout blockout (scaled 2x -> 960x540)
  - Track 2: Individual landmark / boss / hero / portrait blockout sheets on pure #FFFFFF
All positions read directly from shared/scene-layout.json and scripts/palette.json.
"""
import json
import math
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
LAYOUT = json.loads((ROOT / "shared" / "scene-layout.json").read_text())
PAL = json.loads((ROOT / "scripts" / "palette.json").read_text())["ramps"]
OUT = ROOT / "work" / "blockouts"
OUT.mkdir(parents=True, exist_ok=True)


def col(ramp, idx):
    return tuple(PAL[ramp][idx])


def catmull_rom(pts, steps=36):
    out = []
    n = len(pts)
    for i in range(n - 1):
        p0 = pts[max(0, i - 1)]
        p1 = pts[i]
        p2 = pts[i + 1]
        p3 = pts[min(n - 1, i + 2)]
        for s in range(steps):
            t = s / steps
            t2 = t * t
            t3 = t2 * t
            x = 0.5 * (
                (2 * p1[0])
                + (-p0[0] + p2[0]) * t
                + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2
                + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3
            )
            y = 0.5 * (
                (2 * p1[1])
                + (-p0[1] + p2[1]) * t
                + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2
                + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3
            )
            out.append((x, y))
    out.append(tuple(pts[-1]))
    return out


def make_scene_blockout():
    w, h = LAYOUT["width"], LAYOUT["height"]
    img = Image.new("RGB", (w, h), col("meadow", 3))
    d = ImageDraw.Draw(img)

    # Subtle sunlight gradient band (top-left sunlit, lower edges deeper)
    for y in range(h):
        for x in range(w):
            v = (x / w) * 0.4 + (y / h) * 0.6
            if v > 0.78:
                img.putpixel((x, y), col("meadow", 2))
            elif v < 0.25:
                img.putpixel((x, y), col("meadow", 4))

    # Dirt paths
    for path_pts in LAYOUT["paths"]:
        curve = catmull_rom(path_pts, 18)
        for i in range(len(curve) - 1):
            d.line([curve[i], curve[i + 1]], fill=col("earth", 3), width=18)
        for x, y in curve:
            d.ellipse((x - 9, y - 9, x + 9, y + 9), fill=col("earth", 3))

    # Plaza flagstone circle
    pl = LAYOUT["plaza"]
    d.ellipse(
        (pl["cx"] - pl["rx"], pl["cy"] - pl["ry"], pl["cx"] + pl["rx"], pl["cy"] + pl["ry"]),
        fill=col("stone", 3),
        outline=col("stone", 2),
    )
    d.ellipse(
        (pl["cx"] - 18, pl["cy"] - 10, pl["cx"] + 18, pl["cy"] + 10),
        outline=col("mana", 2),
    )

    # Stream + North Bank
    stream = catmull_rom(LAYOUT["stream"]["points"], 24)
    hw = LAYOUT["stream"]["halfWidth"]
    bh = LAYOUT["stream"]["bankHeight"]
    for x, y in stream:
        d.ellipse((x - hw - 1, y - hw - bh, x + hw + 1, y + hw + 1), fill=col("earth", 1))
    for x, y in stream:
        d.ellipse((x - hw, y - hw, x + hw, y + hw), fill=col("water", 2))
    for x, y in stream:
        d.ellipse((x - hw + 5, y - hw + 5, x + hw - 5, y + hw - 5), fill=col("water", 1))

    # Pond cove
    pd = LAYOUT["pond"]
    d.ellipse(
        (pd["cx"] - pd["rx"] - 2, pd["cy"] - pd["ry"] - 5, pd["cx"] + pd["rx"] + 2, pd["cy"] + pd["ry"] + 2),
        fill=col("earth", 1),
    )
    d.ellipse(
        (pd["cx"] - pd["rx"], pd["cy"] - pd["ry"], pd["cx"] + pd["rx"], pd["cy"] + pd["ry"]),
        fill=col("water", 2),
    )
    d.ellipse(
        (pd["cx"] - pd["rx"] + 10, pd["cy"] - pd["ry"] + 6, pd["cx"] + pd["rx"] - 10, pd["cy"] + pd["ry"] - 6),
        fill=col("water", 0),
    )

    # Wooden bridge
    br = LAYOUT["bridge"]
    bx0, by0 = br["cx"] - br["width"] // 2, br["cy"] - br["height"] // 2
    bx1, by1 = br["cx"] + br["width"] // 2, br["cy"] + br["height"] // 2
    d.rectangle((bx0 + 3, by0 + 3, bx1 + 5, by1 + 4), fill=col("water", 0))
    d.rectangle((bx0, by0, bx1, by1), fill=col("bark", 4), outline=col("bark", 1))
    for py in range(by0 + 3, by1, 4):
        d.line([(bx0 + 1, py), (bx1 - 1, py)], fill=col("bark", 2))

    # North Terrace Cliff + Top
    ter = LAYOUT["terrace"]
    ch = ter["cliffHeight"]
    top_pts = [tuple(p) for p in ter["points"]]
    bot_pts = [(p[0], p[1] + ch) for p in top_pts]
    # Cliff drop shadow
    d.polygon([(p[0] + 6, p[1] + 5) for p in bot_pts], fill=col("meadow", 0))
    # Cliff face
    cliff_poly = [top_pts[0]] + bot_pts[6:12] + [bot_pts[0]]
    d.polygon(bot_pts, fill=col("stone", 1))
    d.polygon([(p[0], p[1] + ch // 2) for p in top_pts], fill=col("earth", 1))
    d.polygon(top_pts, fill=col("meadow", 4), outline=col("foliage", 2))

    # Terrace altar
    al = ter["altar"]
    d.ellipse(
        (al["cx"] - al["rx"], al["cy"] - al["ry"], al["cx"] + al["rx"], al["cy"] + al["ry"]),
        fill=col("stone", 4),
        outline=col("stone", 2),
    )
    d.ellipse(
        (al["cx"] - al["rx"] + 8, al["cy"] - al["ry"] + 4, al["cx"] + al["rx"] - 8, al["cy"] + al["ry"] - 4),
        outline=col("mana", 3),
    )

    # Stairs
    st = ter["stairs"]
    sx0 = st["x"] - st["width"] // 2
    sx1 = st["x"] + st["width"] // 2
    d.rectangle((sx0, st["yTop"], sx1, st["yBottom"]), fill=col("stone", 3), outline=col("stone", 1))
    for sy in range(st["yTop"] + 4, st["yBottom"], 5):
        d.line([(sx0 + 1, sy), (sx1 - 1, sy)], fill=col("stone", 2))

    # Props rough silhouettes (sorted by y)
    for p in sorted(LAYOUT["props"], key=lambda o: o["y"]):
        x, y, k = p["x"], p["y"], p["kind"]
        if k == "ancient-tree":
            # Cast shadow
            d.ellipse((x + 6, y - 14, x + 98, y + 32), fill=col("meadow", 0))
            # Trunk & roots
            d.polygon([(x - 20, y + 2), (x - 10, y - 34), (x + 12, y - 34), (x + 22, y + 2)], fill=col("bark", 2))
            # Multi-cluster canopy
            for cx, cy, rx, ry, ci in [
                (x - 28, y - 48, 28, 22, 2),
                (x + 24, y - 46, 30, 22, 1),
                (x - 14, y - 72, 30, 24, 4),
                (x + 14, y - 68, 26, 22, 3),
                (x - 4, y - 84, 24, 18, 5),
            ]:
                d.ellipse((cx - rx, cy - ry, cx + rx, cy + ry), fill=col("foliage", ci))
        elif k == "blossom-tree":
            d.ellipse((x + 6, y - 10, x + 76, y + 24), fill=col("meadow", 0))
            d.rectangle((x - 8, y - 30, x + 8, y + 2), fill=col("bark", 2))
            for cx, cy, rx, ry, ci in [
                (x - 18, y - 44, 22, 18, 2),
                (x + 16, y - 42, 22, 18, 1),
                (x - 4, y - 60, 24, 18, 3),
            ]:
                d.ellipse((cx - rx, cy - ry, cx + rx, cy + ry), fill=col("blossom", ci))
        elif k == "sapling":
            d.rectangle((x - 3, y - 16, x + 3, y + 1), fill=col("bark", 2))
            d.ellipse((x - 16, y - 38, x + 16, y - 12), fill=col("foliage", 4))
        elif k == "ruin-arch":
            d.rectangle((x - 36, y - 42, x - 22, y + 2), fill=col("stone", 3))
            d.rectangle((x + 22, y - 42, x + 36, y + 2), fill=col("stone", 3))
            d.rectangle((x - 40, y - 50, x + 40, y - 36), fill=col("stone", 4))
            d.rectangle((x - 5, y - 48, x + 5, y - 38), fill=col("mana", 3))
        elif k == "ruin-pillar":
            d.rectangle((x - 9, y - 34, x + 9, y + 2), fill=col("stone", 3), outline=col("stone", 1))
            d.ellipse((x - 10, y - 38, x + 8, y - 28), fill=col("foliage", 4))
        elif k == "fallen-log":
            d.rounded_rectangle((x - 22, y - 8, x + 22, y + 4), radius=4, fill=col("bark", 3))
            d.ellipse((x - 10, y - 10, x + 8, y - 2), fill=col("foliage", 4))
        elif k == "moss-boulder":
            d.ellipse((x - 12, y - 12, x + 12, y + 4), fill=col("stone", 3))
            d.ellipse((x - 9, y - 13, x + 7, y - 4), fill=col("foliage", 4))
        elif k == "lantern":
            d.rectangle((x - 4, y - 18, x + 4, y + 1), fill=col("stone", 3))
            d.rectangle((x - 3, y - 14, x + 3, y - 8), fill=col("gold", 3))

    # Guardian Boss on terrace
    g = LAYOUT["guardian"]
    gx, gy = g["x"], g["y"]
    d.ellipse((gx - 22, gy - 4, gx + 22, gy + 8), fill=col("stone", 1))
    # Floating crystal-leaf wings
    d.polygon([(gx - 16, gy - 26), (gx - 42, gy - 40), (gx - 34, gy - 14)], fill=col("mana", 2))
    d.polygon([(gx + 16, gy - 26), (gx + 42, gy - 40), (gx + 34, gy - 14)], fill=col("mana", 2))
    # Armored mossy torso + head
    d.ellipse((gx - 18, gy - 38, gx + 18, gy - 8), fill=col("stone", 4), outline=col("stone", 1))
    d.ellipse((gx - 14, gy - 42, gx + 14, gy - 28), fill=col("foliage", 4))
    d.ellipse((gx - 6, gy - 26, gx + 6, gy - 14), fill=col("mana", 3))

    # Hero in sunlit plaza
    hx, hy = LAYOUT["heroSpawn"]["x"], LAYOUT["heroSpawn"]["y"]
    d.ellipse((hx - 8, hy - 2, hx + 8, hy + 4), fill=col("stone", 1))
    d.rectangle((hx - 6, hy - 22, hx + 6, hy - 4), fill=col("heroCloth", 4))
    d.rectangle((hx - 7, hy - 24, hx + 8, hy - 18), fill=col("crimson", 2))
    d.ellipse((hx - 6, hy - 34, hx + 6, hy - 22), fill=col("skin", 2))
    d.arc((hx - 7, hy - 36, hx + 7, hy - 24), 180, 360, fill=col("bark", 4), width=4)

    img.save(OUT / "scene-blockout-480x270.png")
    img.resize((w * 2, h * 2), Image.Resampling.NEAREST).save(OUT / "scene-blockout-960x540.png")


def make_ancient_tree_blockout():
    # Logical 128x136 -> 4x = 512x544 on pure white
    w, h = 128, 136
    img = Image.new("RGB", (w, h), (255, 255, 255))
    d = ImageDraw.Draw(img)
    cx, base = 64, 128
    # Gnarled roots & twisting trunk
    d.polygon(
        [
            (cx - 28, base),
            (cx - 18, base - 10),
            (cx - 13, base - 42),
            (cx + 12, base - 44),
            (cx + 18, base - 12),
            (cx + 30, base - 2),
            (cx + 16, base + 2),
            (cx + 4, base - 6),
            (cx - 8, base + 2),
        ],
        fill=col("bark", 2),
    )
    d.polygon([(cx - 14, base - 4), (cx - 11, base - 42), (cx - 2, base - 42), (cx - 4, base - 8)], fill=col("bark", 4))
    # Visible thick branches into canopy
    d.line([(cx - 6, base - 38), (cx - 26, base - 58)], fill=col("bark", 1), width=6)
    d.line([(cx + 6, base - 40), (cx + 26, base - 56)], fill=col("bark", 1), width=5)
    # Asymmetric multi-tier leaf clusters (lit upper-left, shaded lower-right)
    clusters = [
        (cx - 32, base - 64, 28, 22, 1),
        (cx + 28, base - 62, 30, 22, 0),
        (cx + 2, base - 58, 26, 20, 1),
        (cx - 24, base - 84, 30, 24, 3),
        (cx + 22, base - 80, 28, 22, 2),
        (cx - 4, base - 94, 32, 24, 4),
        (cx - 18, base - 102, 22, 16, 5),
        (cx + 8, base - 106, 20, 14, 5),
        (cx - 14, base - 110, 14, 10, 6),
    ]
    for x, y, rx, ry, ci in clusters:
        d.ellipse((x - rx, y - ry, x + rx, y + ry), fill=col("foliage", ci))
    img.resize((w * 4, h * 4), Image.Resampling.NEAREST).save(OUT / "ancient-tree-blockout.png")


def make_ruin_arch_blockout():
    # Logical 112x72 -> 4x = 448x288
    w, h = 112, 72
    img = Image.new("RGB", (w, h), (255, 255, 255))
    d = ImageDraw.Draw(img)
    # Left & right weathered stone pillars
    d.rectangle((14, 20, 32, 66), fill=col("stone", 3), outline=col("stone", 1))
    d.rectangle((10, 60, 36, 68), fill=col("stone", 2), outline=col("stone", 0))
    d.rectangle((80, 20, 98, 66), fill=col("stone", 2), outline=col("stone", 0))
    d.rectangle((76, 60, 102, 68), fill=col("stone", 2), outline=col("stone", 0))
    # Carved lintel & broken arch
    d.rectangle((8, 10, 104, 24), fill=col("stone", 4), outline=col("stone", 1))
    d.polygon([(20, 10), (48, 4), (66, 6), (92, 10)], fill=col("stone", 5))
    # Glowing cyan mana rune keystone
    d.polygon([(56, 8), (64, 16), (56, 24), (48, 16)], fill=col("mana", 2))
    d.ellipse((53, 13, 59, 19), fill=col("mana", 4))
    # Draped moss & hanging vines
    d.ellipse((14, 6, 44, 18), fill=col("foliage", 4))
    d.ellipse((74, 8, 98, 20), fill=col("foliage", 3))
    for vx, vy, vl in [(26, 18, 22), (34, 20, 14), (82, 18, 20), (90, 20, 12)]:
        d.line([(vx, vy), (vx, vy + vl)], fill=col("foliage", 2), width=3)
    img.resize((w * 4, h * 4), Image.Resampling.NEAREST).save(OUT / "ruin-arch-blockout.png")


def make_guardian_blockout():
    # Logical 128x112 sculpted ancient forest-crystal sentinel (angular stone armor + crystal-leaf wings, NO pillow spheres!)
    w, h = 128, 112
    img = Image.new("RGB", (w, h), (255, 255, 255))
    d = ImageDraw.Draw(img)
    cx, cy = 64, 58
    # Detached floating faceted crystal-leaf wings (left & right)
    d.polygon([(cx - 26, cy - 14), (cx - 58, cy - 34), (cx - 52, cy - 4), (cx - 32, cy + 4)], fill=col("mana", 3))
    d.polygon([(cx - 28, cy + 2), (cx - 50, cy + 0), (cx - 42, cy + 22), (cx - 26, cy + 16)], fill=col("mana", 1))
    d.polygon([(cx + 26, cy - 14), (cx + 58, cy - 34), (cx + 52, cy - 4), (cx + 32, cy + 4)], fill=col("mana", 2))
    d.polygon([(cx + 28, cy + 2), (cx + 50, cy + 0), (cx + 42, cy + 22), (cx + 26, cy + 16)], fill=col("mana", 0))
    # Sculpted hexagonal armored stone torso & pauldrons
    d.polygon([(cx - 22, cy - 14), (cx + 22, cy - 14), (cx + 18, cy + 16), (cx, cy + 32), (cx - 18, cy + 16)], fill=col("stone", 3), outline=col("stone", 0))
    d.polygon([(cx - 28, cy - 18), (cx - 12, cy - 22), (cx - 14, cy - 4), (cx - 26, cy - 6)], fill=col("stone", 4), outline=col("stone", 1))
    d.polygon([(cx + 28, cy - 18), (cx + 12, cy - 22), (cx + 14, cy - 4), (cx + 26, cy - 6)], fill=col("stone", 2), outline=col("stone", 0))
    # Mossy forest cape/mantle draped over shoulders
    d.polygon([(cx - 26, cy - 20), (cx - 8, cy - 24), (cx + 8, cy - 24), (cx + 26, cy - 20), (cx + 18, cy - 8), (cx - 18, cy - 8)], fill=col("foliage", 4))
    # Carved angular mask-head + golden eyes + crystal antler crown
    d.polygon([(cx - 12, cy - 36), (cx + 12, cy - 36), (cx + 14, cy - 22), (cx, cy - 15), (cx - 14, cy - 22)], fill=col("stone", 4), outline=col("stone", 1))
    d.polygon([(cx - 10, cy - 34), (cx - 22, cy - 52), (cx - 12, cy - 46), (cx - 4, cy - 36)], fill=col("mana", 3))
    d.polygon([(cx + 10, cy - 34), (cx + 22, cy - 52), (cx + 12, cy - 46), (cx + 4, cy - 36)], fill=col("mana", 2))
    d.rectangle((cx - 8, cy - 29, cx - 3, cy - 25), fill=col("gold", 3))
    d.rectangle((cx + 3, cy - 29, cx + 8, cy - 25), fill=col("gold", 3))
    # Faceted glowing mana diamond core
    d.polygon([(cx, cy - 8), (cx + 10, cy + 4), (cx, cy + 16), (cx - 10, cy + 4)], fill=col("mana", 3))
    d.polygon([(cx, cy - 3), (cx + 5, cy + 4), (cx, cy + 11), (cx - 5, cy + 4)], fill=col("mana", 4))
    # Floating lower rune crystal tail
    d.polygon([(cx - 9, cy + 34), (cx + 9, cy + 34), (cx, cy + 48)], fill=col("stone", 2), outline=col("stone", 0))
    img.resize((w * 4, h * 4), Image.Resampling.NEAREST).save(OUT / "guardian-blockout.png")


def make_hero_sheet_blockout():
    # 4 cols x 1 row of 48x48 hero idle/walk directions (S, E, N, W-or-Slash) -> 4x = 768x192 (or 2x2 384x384 -> 512x512!)
    # 2x2 grid of 48x48 cells = 96x96 logical -> 6x = 576x576! Super clean square sheet for AI!
    # Cells: (0,0)=Front(S) idle, (1,0)=Right(E) walk stride, (0,1)=Back(N) idle, (1,1)=Right(E) sword slash pose!
    cell = 48
    img = Image.new("RGB", (cell * 2, cell * 2), (255, 255, 255))
    d = ImageDraw.Draw(img)

    def draw_hero_pose(ox, oy, mode):
        cx, foot = ox + 24, oy + 42
        # Boots
        if mode == "S":
            d.rectangle((cx - 7, foot - 6, cx - 2, foot), fill=col("bark", 1))
            d.rectangle((cx + 2, foot - 6, cx + 7, foot), fill=col("bark", 1))
        elif mode == "N":
            d.rectangle((cx - 7, foot - 6, cx - 2, foot), fill=col("bark", 1))
            d.rectangle((cx + 2, foot - 6, cx + 7, foot), fill=col("bark", 1))
        elif mode == "E_walk":
            d.rectangle((cx - 9, foot - 6, cx - 3, foot), fill=col("bark", 1))
            d.rectangle((cx + 3, foot - 5, cx + 9, foot), fill=col("bark", 2))
        elif mode == "E_slash":
            d.rectangle((cx - 10, foot - 6, cx - 4, foot), fill=col("bark", 1))
            d.rectangle((cx + 4, foot - 6, cx + 10, foot), fill=col("bark", 2))

        # Slate pants + ivory tunic + slate vest
        d.rectangle((cx - 6, foot - 14, cx + 6, foot - 6), fill=col("heroCloth", 1))
        d.rectangle((cx - 7, foot - 24, cx + 7, foot - 12), fill=col("heroCloth", 4))
        d.rectangle((cx - 6, foot - 24, cx + 6, foot - 15), fill=col("heroCloth", 2))
        d.line([(cx - 6, foot - 14), (cx + 6, foot - 14)], fill=col("bark", 2), width=2)

        # Flowing coral-crimson scarf
        d.rectangle((cx - 7, foot - 26, cx + 7, foot - 22), fill=col("crimson", 2))
        if mode in ("E_walk", "E_slash"):
            d.polygon([(cx - 6, foot - 24), (cx - 16, foot - 20), (cx - 14, foot - 15), (cx - 5, foot - 21)], fill=col("crimson", 2))
        elif mode == "N":
            d.polygon([(cx - 3, foot - 23), (cx + 4, foot - 23), (cx + 6, foot - 12), (cx - 1, foot - 12)], fill=col("crimson", 2))

        # Head & golden-chestnut hair
        if mode == "N":
            d.ellipse((cx - 7, foot - 38, cx + 7, foot - 24), fill=col("bark", 4))
        else:
            d.ellipse((cx - 6, foot - 36, cx + 6, foot - 24), fill=col("skin", 2))
            d.chord((cx - 8, foot - 40, cx + 8, foot - 26), 170, 370, fill=col("bark", 4))
            # Hair bangs
            d.polygon([(cx - 6, foot - 34), (cx + 6, foot - 34), (cx + 3, foot - 30), (cx - 4, foot - 31)], fill=col("bark", 4))

        # Sword
        if mode == "S":
            d.line([(cx + 8, foot - 18), (cx + 12, foot - 8)], fill=col("stone", 5), width=2)
        elif mode == "E_walk":
            d.line([(cx + 4, foot - 17), (cx + 15, foot - 13)], fill=col("stone", 5), width=2)
        elif mode == "E_slash":
            d.line([(cx + 6, foot - 22), (cx + 20, foot - 30)], fill=col("mana", 4), width=3)

    draw_hero_pose(0, 0, "S")
    draw_hero_pose(cell, 0, "E_walk")
    draw_hero_pose(0, cell, "N")
    draw_hero_pose(cell, cell, "E_slash")
    img.resize((cell * 2 * 6, cell * 2 * 6), Image.Resampling.NEAREST).save(OUT / "hero-2x2-blockout.png")


def make_portrait_blockout():
    # 2x2 grid of 32x32 RPG face portraits (Normal, Determined, Smile, Surprised) -> 8x = 512x512
    cell = 32
    img = Image.new("RGB", (cell * 2, cell * 2), (255, 255, 255))
    d = ImageDraw.Draw(img)
    exprs = [(0, 0, "normal"), (cell, 0, "battle"), (0, cell, "smile"), (cell, cell, "wow")]
    for ox, oy, e in exprs:
        cx, cy = ox + 16, oy + 17
        # Background warm parchment inside circular-ish portrait bust
        d.rectangle((ox + 2, oy + 2, ox + 29, oy + 29), fill=(255, 255, 255))
        # Shoulders & crimson scarf
        d.ellipse((cx - 12, cy + 6, cx + 12, cy + 16), fill=col("heroCloth", 2))
        d.rectangle((cx - 10, cy + 5, cx + 10, cy + 10), fill=col("crimson", 2))
        # Face
        d.ellipse((cx - 8, cy - 9, cx + 8, cy + 7), fill=col("skin", 2))
        # Hair
        d.chord((cx - 11, cy - 13, cx + 11, cy + 3), 165, 375, fill=col("bark", 4))
        # Eyes
        d.rectangle((cx - 5, cy - 2, cx - 3, cy + 1), fill=col("ink", 0))
        d.rectangle((cx + 3, cy - 2, cx + 5, cy + 1), fill=col("ink", 0))
        if e == "battle":
            d.line([(cx - 6, cy - 4), (cx - 2, cy - 2)], fill=col("bark", 1), width=1)
            d.line([(cx + 6, cy - 4), (cx + 2, cy - 2)], fill=col("bark", 1), width=1)
            d.line([(cx - 2, cy + 3), (cx + 2, cy + 3)], fill=col("crimson", 1), width=1)
        elif e == "smile":
            d.arc((cx - 3, cy + 1, cx + 3, cy + 5), 10, 170, fill=col("crimson", 1))
        elif e == "wow":
            d.ellipse((cx - 2, cy + 2, cx + 2, cy + 5), fill=col("crimson", 1))
        else:
            d.line([(cx - 2, cy + 3), (cx + 2, cy + 3)], fill=col("skin", 0), width=1)
    img.resize((cell * 2 * 8, cell * 2 * 8), Image.Resampling.NEAREST).save(OUT / "portrait-2x2-blockout.png")


if __name__ == "__main__":
    make_scene_blockout()
    make_ancient_tree_blockout()
    make_ruin_arch_blockout()
    make_guardian_blockout()
    make_hero_sheet_blockout()
    make_portrait_blockout()
    print("Generated all blockout guides in", OUT)
