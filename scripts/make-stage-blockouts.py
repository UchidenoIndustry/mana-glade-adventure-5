#!/usr/bin/env python3
"""
Generates exact-geometry 480x270 (2x = 960x540) layout blockouts for:
  - Area 2: Whispering Waterfall Glade (古木と滝の回廊) — dense emerald canopy, north cliff waterfall & plunge pool, mossy footbridge, ancient forest shrine!
  - Area 3: Azure Crystal Sanctum (蒼晶の聖域) — twilight/dark ancient stone ruin sanctuary, glowing cyan/amethyst crystal clusters, reflective subterranean mana pool, carved central altar!
Entrances align directly with Area 1's East trail (y~224) and North archway portal (x~240)!
"""
import json
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
PAL = json.loads((ROOT / "scripts" / "palette.json").read_text())["ramps"]
OUT = ROOT / "work" / "stage-blockouts"
OUT.mkdir(parents=True, exist_ok=True)

col = lambda r, i: tuple(PAL[r][i])


def make_area2_waterfall_blockout():
    """Area 2: Ancient Forest & Waterfall Shrine (enters from West y=224 -> crosses mossy stone bridge -> reaches shrine / north cliff waterfall!)"""
    w, h = 480, 270
    img = Image.new("RGB", (w, h), col("meadow", 2))
    d = ImageDraw.Draw(img)

    # Shaded deep forest ambient gradient (richer deeper emerald than Area 1)
    for y in range(h):
        for x in range(w):
            v = (x / w) * 0.35 + (y / h) * 0.45
            if v < 0.28:
                img.putpixel((x, y), col("meadow", 3))
            elif v > 0.72:
                img.putpixel((x, y), col("meadow", 1))

    # North high mossy rocky cliff ridge across top (y=0..82) with central waterfall gorge!
    d.rectangle((0, 0, w, 52), fill=col("meadow", 3))
    # Layered rocky cliff face y=42..96
    d.polygon([(0, 42), (188, 42), (188, 98), (0, 94)], fill=col("stone", 1))
    d.polygon([(274, 42), (480, 42), (480, 96), (274, 98)], fill=col("stone", 1))
    # Top overhanging grass rim on cliff
    d.rectangle((0, 38, 188, 48), fill=col("foliage", 4))
    d.rectangle((274, 38, 480, 48), fill=col("foliage", 4))

    # Central dramatic waterfall chute (x=192..270, y=28..108) pouring into a luminous turquoise plunge pool!
    d.rectangle((188, 28, 274, 108), fill=col("water", 3))
    d.rectangle((200, 28, 262, 108), fill=col("water", 4))
    for sx in (212, 230, 248):
        d.line([(sx, 28), (sx, 108)], fill=col("water", 6), width=3)
    # Plunge pool + winding river flowing south-east!
    d.ellipse((150, 96, 314, 174), fill=col("earth", 1))
    d.ellipse((154, 100, 310, 170), fill=col("water", 2))
    d.ellipse((184, 108, 282, 152), fill=col("water", 1))
    # Splash foam at waterfall base
    d.ellipse((188, 98, 274, 118), fill=col("water", 6))
    # Outflow stream heading east-southeast (y~165..220)
    d.polygon([(270, 146), (480, 176), (480, 214), (256, 174)], fill=col("earth", 1))
    d.polygon([(270, 150), (480, 180), (480, 210), (256, 170)], fill=col("water", 2))

    # Dirt trail entering from West edge (x=0, y=224 — connects directly to Area 1 East exit!)
    # curving up-right to a mossy stone bridge over the outflow stream, and also north-west to a stone shrine clearing!
    d.line([(0, 224), (110, 218), (220, 212), (336, 188), (370, 142)], fill=col("earth", 3), width=22)
    d.line([(110, 218), (96, 162), (118, 128)], fill=col("earth", 3), width=18)
    for px, py in [(0, 224), (110, 218), (220, 212), (336, 188), (370, 142), (96, 162), (118, 128)]:
        d.ellipse((px - 11, py - 11, px + 11, py + 11), fill=col("earth", 3))

    # Mossy arched stone bridge crossing the outflow stream (x=312..362, y=156..202)
    d.rectangle((314, 158, 360, 202), fill=col("stone", 4), outline=col("stone", 1))
    for py in range(164, 200, 6):
        d.line([(316, py), (358, py)], fill=col("stone", 2))

    # Ancient Forest Mana Shrine Clearing on upper-right bank (x=378, y=132)
    d.ellipse((342, 114, 418, 154), fill=col("stone", 3), outline=col("stone", 1))
    d.ellipse((358, 122, 402, 146), outline=col("mana", 3))
    # Carved stone forest shrine / monolith standing at (380, 122)
    d.rectangle((366, 78, 394, 126), fill=col("stone", 4), outline=col("stone", 0))
    d.polygon([(380, 88), (387, 98), (380, 108), (373, 98)], fill=col("mana", 3))

    # Huge Ancient Giant Forest Trees framing the glade!
    # Tree 1 (NW giant oak beside cliff, x=64, y=138)
    d.ellipse((14, 44, 122, 118), fill=col("foliage", 3))
    d.ellipse((24, 34, 100, 92), fill=col("foliage", 5))
    d.polygon([(46, 140), (54, 104), (74, 104), (84, 140)], fill=col("bark", 2))
    # Tree 2 (SW foreground giant canopy tree framing west entrance, x=56, y=262)
    d.ellipse((8, 186, 106, 244), fill=col("foliage", 2))
    d.ellipse((18, 178, 86, 224), fill=col("foliage", 4))
    d.rectangle((46, 236, 66, 266), fill=col("bark", 2))
    # Tree 3 (NE ancient weeping emerald tree framing shrine, x=438, y=144)
    d.ellipse((394, 52, 478, 122), fill=col("foliage", 2))
    d.ellipse((404, 42, 470, 96), fill=col("foliage", 4))
    d.rectangle((428, 114, 448, 148), fill=col("bark", 2))

    # Mossy standing stones, hollow stump & wooden lantern
    d.ellipse((134, 148, 166, 174), fill=col("stone", 3))
    d.ellipse((138, 146, 162, 160), fill=col("foliage", 4))
    d.rounded_rectangle((202, 226, 254, 246), radius=5, fill=col("bark", 3))
    d.rectangle((302, 198, 314, 220), fill=col("stone", 3))
    d.rectangle((304, 202, 312, 208), fill=col("gold", 3))
    d.ellipse((392, 218, 434, 250), fill=col("stone", 3))
    d.ellipse((398, 214, 428, 232), fill=col("foliage", 4))

    img.save(OUT / "area2-blockout-480x270.png")
    img.resize((w * 2, h * 2), Image.Resampling.NEAREST).save(OUT / "area2-blockout-960x540.png")


def make_area3_crystal_sanctum_blockout():
    """Area 3: Azure Crystal Sanctum (dark twilight ancient stone ruins + glowing cyan/violet crystals + subterranean mana pool — ultimate dark-bg defringe test!)"""
    w, h = 480, 270
    # Deep cool twilight slate-indigo cavern stone floor!
    floor_dark = (28, 34, 54)
    floor_mid = (42, 50, 76)
    floor_lit = (62, 72, 102)
    wall_dark = (18, 22, 38)
    wall_mid = (36, 44, 68)
    amethyst_dark = (86, 44, 128)
    amethyst_lit = (178, 112, 232)

    img = Image.new("RGB", (w, h), wall_dark)
    d = ImageDraw.Draw(img)

    # Cavern stone walls framing top, left, right
    d.polygon([(36, 46), (444, 46), (456, 246), (24, 246)], fill=floor_dark)
    # Recessed chiseled stone floor courtyard
    d.polygon([(52, 62), (428, 62), (438, 236), (42, 236)], fill=floor_mid, outline=col("stone", 1))
    # Flagstone grid hints
    for y in range(74, 236, 18):
        d.line([(48, y), (432, y)], fill=floor_dark, width=1)
    for x in range(66, 428, 26):
        d.line([(x, 62), (x, 236)], fill=floor_dark, width=1)

    # South entrance stone corridor (x=212..268, y=220..270 — connects directly to Area 1 North Archway!)
    d.rectangle((210, 224, 270, 270), fill=floor_lit, outline=col("stone", 2))

    # Subterranean Luminous Mana Pool wrapping around central sanctuary island (crescent/moat!)
    d.ellipse((114, 96, 366, 214), fill=col("water", 0), outline=col("stone", 0))
    d.ellipse((122, 102, 358, 208), fill=col("water", 1))
    # Central Sacred Floating/Bridged Flagstone Island (x=176..304, y=110..192)
    d.ellipse((174, 112, 306, 192), fill=col("stone", 2), outline=col("stone", 0))
    d.ellipse((182, 118, 298, 184), fill=col("stone", 3))
    d.ellipse((202, 128, 278, 174), outline=col("mana", 3), width=2)
    # South carved stone bridge connecting courtyard -> central crystal island!
    d.rectangle((222, 182, 258, 226), fill=col("stone", 3), outline=col("stone", 0))
    # Left & Right stone side bridges connecting outer walkways -> central island!
    d.rectangle((112, 144, 182, 166), fill=col("stone", 3), outline=col("stone", 0))
    d.rectangle((298, 144, 368, 166), fill=col("stone", 3), outline=col("stone", 0))

    # North Carved Wall Relief + Massive Glowing Grand Crystal Pedestal at top-center (x=240, y=94)
    d.rectangle((196, 16, 284, 64), fill=wall_mid, outline=col("stone", 1))
    # Central Grand Mana Crystal Spire on central island (x=240, y=150)
    d.polygon([(240, 102), (256, 134), (248, 158), (232, 158), (224, 134)], fill=col("mana", 3))
    d.polygon([(240, 108), (248, 134), (240, 154), (232, 134)], fill=col("mana", 4))
    d.polygon([(224, 124), (214, 148), (228, 156)], fill=col("mana", 2))
    d.polygon([(256, 124), (266, 148), (252, 156)], fill=col("mana", 1))

    # 4 Tall Carved Sanctum Stone Pillars with glowing cyan runes & mossy cracks
    for px, py in [(94, 106), (386, 106), (94, 214), (386, 214)]:
        d.rectangle((px - 14, py - 48, px + 14, py + 4), fill=col("stone", 2), outline=col("stone", 0))
        d.rectangle((px - 16, py - 52, px + 16, py - 44), fill=col("stone", 3), outline=col("stone", 0))
        d.rectangle((px - 2, py - 34, px + 2, py - 18), fill=col("mana", 3))

    # Giant Amethyst & Cyan Crystal Clusters hugging the cavern corners!
    for cx, cy, c1, c2 in [
        (56, 74, amethyst_dark, amethyst_lit),
        (422, 74, col("mana", 1), col("mana", 3)),
        (60, 232, col("mana", 1), col("mana", 3)),
        (418, 232, amethyst_dark, amethyst_lit),
        (164, 72, col("mana", 1), col("mana", 3)),
        (316, 72, amethyst_dark, amethyst_lit),
    ]:
        d.polygon([(cx, cy - 28), (cx + 12, cy), (cx - 12, cy)], fill=c2)
        d.polygon([(cx - 14, cy - 16), (cx - 4, cy + 4), (cx - 20, cy + 2)], fill=c1)
        d.polygon([(cx + 14, cy - 14), (cx + 20, cy + 4), (cx + 4, cy + 4)], fill=c1)

    # 2 Warm Golden Fire Braziers flanking the south bridge for warm-vs-cool lighting contrast!
    for bx, by in [(204, 208), (276, 208)]:
        d.rectangle((bx - 7, by - 16, bx + 7, by + 2), fill=col("stone", 2), outline=col("stone", 0))
        d.ellipse((bx - 6, by - 24, bx + 6, by - 12), fill=col("gold", 3))
        d.ellipse((bx - 3, by - 22, bx + 3, by - 16), fill=col("gold", 4))

    img.save(OUT / "area3-blockout-480x270.png")
    img.resize((w * 2, h * 2), Image.Resampling.NEAREST).save(OUT / "area3-blockout-960x540.png")


if __name__ == "__main__":
    make_area2_waterfall_blockout()
    make_area3_crystal_sanctum_blockout()
    print("Generated Area 2 & Area 3 blockouts in", OUT)
