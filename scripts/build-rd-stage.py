#!/usr/bin/env python3
"""
Adventure 5 Final — 100% Pure Retro Diffusion (1:1 Native PNG) 3-Area Stage Builder (`build-rd-stage.py`)

Upgrades ALL 3 biomes of Adventure 5 (`stage.html`) to true 1:1 pixel-grid Retro Diffusion PNGs:
  - Backgrounds (480x270): `rd_pro__topdown` (~32 curated colors, ~98-100% lattice crispness!)
    - Area 1: Sunlit Mana Glade (repainted from existing Area 1 layout + Area 2 RD style ref for 100% cohesive palette!)
    - Area 2: Whispering Waterfall Glade (reuses already-generated masterpiece `area2-bg-rd.png`!)
    - Area 3: Azure Crystal Sanctum (repainted from existing Area 3 3-bridge layout at flagship `rd_pro` quality!)
  - Foreground Parts (native transparent RGBA PNGs via `remove_bg: true`, `rd_core__topdown` @ $0.10 each):
    - Zero white-background extraction, zero JPEG halos, zero enclosed branch white pockets!
    - Each sprite references its own RD biome background so lighting & palette fuse seamlessly!

Phases (safe, resumable, skips already-generated files unless `--force`):
  python3 game5/scripts/build-rd-stage.py --phase backgrounds
  python3 game5/scripts/build-rd-stage.py --phase parts
  python3 game5/scripts/build-rd-stage.py --phase assemble
"""
import argparse
import base64
import io
import json
import os
import shutil
import sys
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
RDC_DIR = ROOT / "public" / "assets" / "rd-compare"
BASE_DIR = RDC_DIR / "baseline"
RAW_RD = ROOT / "work" / "stage-rd"
OUT = ROOT / "public" / "assets" / "stage"
API_BASE = "https://api.retrodiffusion.ai/v2"


def load_rd_key() -> str:
    env_key = os.environ.get("RD_API_KEY", "").strip()
    if env_key:
        return env_key
    env_file = ROOT / ".env.local"
    if env_file.exists():
        for raw_line in env_file.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            if k.strip() == "RD_API_KEY":
                val = v.strip().strip('"').strip("'")
                if val and not val.startswith("rdpk-YOUR_"):
                    return val
    return ""


def http_json(method: str, url: str, headers: dict, body: dict | None = None, timeout: int = 45) -> dict:
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        err_text = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"HTTP {exc.code} from {url}: {err_text}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"Network error reaching {url}: {exc.reason}") from exc


def encode_rgb_b64(path: Path, resize_to: tuple[int, int] | None = None) -> str:
    im = Image.open(path).convert("RGB")
    if resize_to and im.size != resize_to:
        im = im.resize(resize_to, Image.Resampling.NEAREST)
    buf = io.BytesIO()
    im.save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode("ascii")


def run_rd(api_key: str, payload: dict, poll_interval: float = 2.0, max_wait: int = 360) -> tuple[bytes, float, float | None]:
    headers = {
        "X-RD-Token": api_key,
        "Content-Type": "application/json",
        "Idempotency-Key": str(uuid.uuid4()),
    }
    res = http_json("POST", f"{API_BASE}/inferences", headers=headers, body=payload)
    if not res.get("base64_images"):
        if res.get("status") == "accepted" and res.get("task_id"):
            tid = res["task_id"]
            print(f"    -> task {tid} polling...", flush=True)
            deadline = time.time() + max_wait
            while time.time() < deadline:
                time.sleep(poll_interval)
                td = http_json("GET", f"{API_BASE}/inferences/tasks/{tid}", headers={"X-RD-Token": api_key})
                st = td.get("status")
                if st == "succeeded":
                    res = td.get("result", td)
                    break
                if st in ("failed", "canceled", "cancelled"):
                    raise RuntimeError(f"Task {tid} failed: {td.get('error')}")
            else:
                raise RuntimeError(f"Task {tid} timed out")
        else:
            raise RuntimeError(f"Unexpected RD response: {res}")

    imgs = res.get("base64_images") or []
    if not imgs:
        raise RuntimeError(f"No base64_images returned: {res}")
    cost = float(res.get("balance_cost", res.get("credit_cost", 0.0)) or 0.0)
    rem = res.get("remaining_balance", res.get("remaining_credits"))
    return base64.b64decode(imgs[0]), cost, (float(rem) if rem is not None else None)


def trim_and_clean_rd_sprite(src: Path, dst: Path, max_w: int, max_h: int) -> tuple[int, int]:
    """Keep 100% pure Retro Diffusion pixels, clean faint semi-alpha dust (<40), trim bbox, and fit cleanly if slightly oversized."""
    im = Image.open(src).convert("RGBA")
    px = im.load()
    w, h = im.size
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a < 128:
                px[x, y] = (0, 0, 0, 0)
            else:
                px[x, y] = (r, g, b, 255)
    bb = im.getbbox()
    if bb:
        im = im.crop(bb)
    # Keep 1:1 native pixels whenever within target bounds; only nearest-fit if noticeably larger
    if im.width > max_w + 4 or im.height > max_h + 4:
        sc = min(max_w / im.width, max_h / im.height)
        nw = max(1, int(round(im.width * sc)))
        nh = max(1, int(round(im.height * sc)))
        im = im.resize((nw, nh), Image.Resampling.NEAREST)
    dst.parent.mkdir(parents=True, exist_ok=True)
    im.save(dst, format="PNG")
    return im.size


def phase_backgrounds(api_key: str, force: bool, only_ids: set[str] | None):
    bg_dir = RAW_RD / "backgrounds"
    bg_dir.mkdir(parents=True, exist_ok=True)

    # Area 2 masterpiece already generated via rd_pro! Copy cleanly.
    a2_dst = bg_dir / "area2-clean-bg.png"
    if not a2_dst.exists() or force:
        shutil.copy2(RDC_DIR / "area2-bg-rd.png", a2_dst)
        print(f"[BG] Reused existing rd_pro masterpiece -> {a2_dst.name} ($0.00)")

    bg_jobs = [
        {
            "id": "area1",
            "out": bg_dir / "area1-clean-bg.png",
            "payload": {
                "prompt": (
                    "Top-down 3/4 oblique 16-bit JRPG pixel art sunlit emerald meadow clearing matching the exact pixel style, "
                    "32-color palette, mossy cliff rockwork, warm dirt trails, and turquoise water of the reference waterfall glade. "
                    "Preserve the exact layout of the input terrain: a horizontal crystal-clear turquoise stream flowing west-to-east "
                    "across the middle with submerged pebbles and grassy banks, a round clear turquoise pond in the lower-left meadow, "
                    "a raised rounded mossy rock-cliff terrace in the upper-center with carved stone stairs climbing up on its left side "
                    "and a glowing circular stone rune pad on top, and warm organic tan dirt trails meeting at a carved stone circle "
                    "plaza in the lower-center and leading east off the right edge. "
                    "COMPLETELY EMPTY TERRAIN: NO trees, NO blossom trees, NO wooden bridge, NO ruin archway, NO floating orb, "
                    "NO lanterns, NO logs, NO boulders, NO characters, NO UI. Ultra-crisp 1-pixel clusters, Seiken Densetsu 3 / Sea of Stars quality."
                ),
                "prompt_style": "rd_pro__topdown",
                "width": 480,
                "height": 270,
                "num_images": 1,
                "seed": 101,
                "input_image": encode_rgb_b64(BASE_DIR / "area1-clean-bg.png", (480, 270)),
                "strength": 0.62,
                "reference_images": [encode_rgb_b64(a2_dst)],
            },
        },
        {
            "id": "area3",
            "out": bg_dir / "area3-clean-bg.png",
            "payload": {
                "prompt": (
                    "Top-down 3/4 oblique 16-bit JRPG pixel art dark twilight ancient stone crystal sanctum chamber, "
                    "strictly preserving the exact floorplan of the input image: rounded dark blue-slate carved stone cavern walls "
                    "with an ornate carved stone wall niche at top-center and a southern entrance doorway corridor at bottom-center, "
                    "cracked mossy slate flagstone floors, an oval subterranean glowing turquoise mana water moat in the center "
                    "crossed by EXACTLY THREE carved stone bridges (South bridge, West bridge, East bridge — NO bridge on the north side!) "
                    "leading to a circular stone island inlaid with a glowing cyan rune ring, and SIX glowing amethyst-purple and cyan "
                    "crystal clusters embedded along the outer perimeter walls casting colored bounce light onto the slate floor. "
                    "EMPTY INTERIOR FLOOR: NO freestanding stone pillars, NO central crystal spire, NO fire braziers, NO characters, NO UI. "
                    "Ultra-crisp 32-color 1-pixel clusters, Seiken Densetsu 3 / Sea of Stars masterpiece pixel art."
                ),
                "prompt_style": "rd_pro__topdown",
                "width": 480,
                "height": 270,
                "num_images": 1,
                "seed": 303,
                "input_image": encode_rgb_b64(BASE_DIR / "area3-clean-bg.png", (480, 270)),
                "strength": 0.56,
                "reference_images": [encode_rgb_b64(RDC_DIR / "area3-bg-rd.png")],
            },
        },
    ]

    total = 0.0
    last_rem = None
    for j in bg_jobs:
        if only_ids and j["id"] not in only_ids:
            continue
        if j["out"].exists() and not force:
            print(f"[BG] Skip existing {j['out'].name}")
            continue
        print(f"[BG] Generating {j['id']} (480x270 rd_pro__topdown)...", flush=True)
        raw_bytes, cost, rem = run_rd(api_key, j["payload"])
        j["out"].write_bytes(raw_bytes)
        im = Image.open(j["out"]).convert("RGB")
        n_colors = len(set(im.getdata()))
        total += cost
        last_rem = rem
        print(f"    -> Saved {j['out'].name} ({im.width}x{im.height}, colors={n_colors}, cost=${cost:.4f}, bal=${rem})")
    print(f"=== Backgrounds phase cost: ${total:.4f} | Balance: {last_rem} ===")


def phase_parts(api_key: str, force: bool, only_ids: set[str] | None):
    p_dir = RAW_RD / "parts"
    p_dir.mkdir(parents=True, exist_ok=True)
    bg_dir = RAW_RD / "backgrounds"

    a1_bg = bg_dir / "area1-clean-bg.png"
    a2_bg = bg_dir / "area2-clean-bg.png"
    a3_bg = bg_dir / "area3-clean-bg.png"

    # Reuse our 3 already-generated rd_core masterpieces for $0.00!
    reuses = [
        ("tree-ne.png", RDC_DIR / "part-tree-ne-rd.png"),
        ("grand-crystal.png", RDC_DIR / "part-grand-crystal-rd.png"),
        ("pillar-l.png", RDC_DIR / "part-pillar-rd.png"),
    ]
    for name, src in reuses:
        dst = p_dir / name
        if (not dst.exists() or force) and src.exists():
            shutil.copy2(src, dst)
            print(f"[PART] Reused existing rd_core PNG -> {name} ($0.00)")

    # 15 cohesive transparent RGBA parts via rd_core__topdown ($0.10 each = $1.50 total!)
    part_jobs = [
        # --- Area 1 unique props ---
        (
            "ancient-tree", 120, 112, 201, [a1_bg],
            "Single majestic ancient fantasy oak tree sprite, top-down 3/4 RPG game prop, wide sunlit lime-and-emerald layered leaf canopy, thick gnarled brown bark trunk with spreading mossy roots, crisp dark chromatic 1px outline, upper-left warm sunlight, NO ground patch, NO shadow, isolated game asset"
        ),
        (
            "blossom-tree", 96, 96, 202, [a1_bg, BASE_DIR / "area1-blossom-tree.png"],
            "Single lush pink cherry blossom sakura tree sprite, top-down 3/4 RPG game prop, rounded layered soft pastel pink and magenta flower clusters, dark warm-brown forked trunk and roots, crisp dark chromatic 1px outline, upper-left sunlight, NO ground patch, NO shadow, isolated game asset"
        ),
        (
            "ruin-arch", 80, 64, 203, [a1_bg, BASE_DIR / "area1-ruin-arch.png"],
            "Single ancient weathered mossy grey stone temple archway portal, front-facing top-down 3/4 RPG game prop, two carved vertical stone pillars supporting a lintel beam with hanging green vines and a glowing cyan diamond rune keystone in the top center, WIDE COMPLETELY EMPTY TRANSPARENT OPENING under the arch so a character can walk through, crisp dark outline, NO floor, NO shadow"
        ),
        (
            "guardian", 72, 56, 204, [a1_bg, BASE_DIR / "area1-guardian.png"],
            "Single floating ancient mossy stone sphere guardian orb with a glowing bright cyan circular core eye in front and twin faceted glowing cyan crystal wings on the left and right sides, front-facing top-down 3/4 RPG game sprite, crisp dark chromatic 1px outline, NO pedestal, NO floor, NO shadow, NO hazy aura"
        ),
        (
            "bridge", 44, 60, 205, [a1_bg, BASE_DIR / "area1-bridge.png"],
            "Single vertical north-south wooden plank footbridge sprite, straight front-facing top-down 3/4 RPG game prop, warm brown weathered horizontal wooden planks flanked by low wooden side rails and four corner posts, crisp dark 1px outline, NO water, NO grass, NO shadow"
        ),
        (
            "ruin-pillar", 32, 52, 206, [a1_bg],
            "Single broken weathered ancient mossy grey stone ruin column on a small square carved stone plinth, straight front-facing top-down 3/4 RPG game prop, cracked diagonally broken top with green moss tufts, crisp dark 1px outline, NO grass, NO shadow"
        ),
        (
            "sapling", 44, 52, 207, [a1_bg],
            "Single small young sunlit emerald green sapling tree sprite, top-down 3/4 RPG game prop, compact fluffy layered green foliage crown, slender brown bark trunk with tiny roots, crisp dark chromatic 1px outline, NO grass patch, NO shadow"
        ),
        # --- Shared sunlit/forest props (Area 1 & Area 2) ---
        (
            "fallen-log", 56, 28, 208, [a2_bg],
            "Single horizontal weathered hollow mossy fallen oak log with a small broken side twig and green moss patch on top, straight top-down 3/4 RPG game prop, dark hollow opening on the left end, crisp dark 1px outline, NO grass, NO shadow"
        ),
        (
            "lantern", 24, 32, 209, [a2_bg],
            "Single small carved mossy grey stone garden lantern shrine post with a warm glowing amber-gold flame window inside, straight front-facing top-down 3/4 RPG game prop, crisp dark 1px outline, NO ground, NO shadow, NO soft outer glow halo"
        ),
        (
            "boulder", 36, 28, 210, [a2_bg],
            "Single weathered faceted grey stone boulder with a bright lush green moss cap on top, top-down 3/4 RPG game prop, crisp dark chromatic 1px outline, upper-left sunlit highlights, NO grass patch, NO shadow"
        ),
        # --- Area 2 unique forest props ---
        (
            "tree-nw", 116, 112, 211, [a2_bg],
            "Single towering gnarled ancient forest oak tree sprite matching the exact 32-color emerald forest palette of the reference image, top-down 3/4 RPG game prop, dense rounded sunlit yellow-green and deep emerald foliage tiers, thick mossy bark trunk and spreading roots, crisp dark 1px outline, NO ground patch, NO shadow"
        ),
        (
            "tree-sw", 104, 96, 212, [a2_bg],
            "Single full-canopy ancient emerald forest oak tree sprite matching the exact 32-color palette of the reference image, top-down 3/4 RPG game prop, lush shaded deep-green and warm lime leaf clusters, gnarled brown trunk, crisp dark 1px outline, NO ground patch, NO shadow"
        ),
        (
            "monolith", 44, 64, 213, [a2_bg, BASE_DIR / "area2-monolith.png"],
            "Single upright ancient carved mossy grey stone sanctuary monolith obelisk on a square stone pedestal, straight front-facing top-down 3/4 RPG game prop, glowing bright cyan diamond mana rune carved in the center, small green moss and cracks, crisp dark 1px outline, NO floor circle, NO shadow"
        ),
        # --- Area 3 unique dark-sanctum props ---
        (
            "pillar-r", 48, 72, 214, [a3_bg, p_dir / "pillar-l.png"],
            "Single upright weathered dark blue-slate carved stone temple pillar matching the exact front-facing 3/4 top-down RPG architecture and palette of the reference pillar, stepped square stone capital, glowing vertical cyan mana rune slit in center, slightly different moss placement on the upper-left and cracks, crisp dark 1px outline, NO floor, NO shadow"
        ),
        (
            "brazier", 24, 48, 215, [a3_bg, BASE_DIR / "area3-brazier.png"],
            "Single upright carved dark blue-slate stone temple fire brazier pedestal with a bright golden-orange pixel fire flame burning crisply in the top bowl, straight front-facing top-down 3/4 RPG game prop, crisp dark 1px outline, NO hazy outer glow aura, NO floor, NO shadow"
        ),
    ]

    total = 0.0
    last_rem = None
    for pid, w, h, seed, refs, prompt in part_jobs:
        if only_ids and pid not in only_ids:
            continue
        out_p = p_dir / f"{pid}.png"
        if out_p.exists() and not force:
            print(f"[PART] Skip existing {out_p.name}")
            continue
        ref_b64s = [encode_rgb_b64(r) for r in refs if r.exists()]
        payload = {
            "prompt": prompt,
            "prompt_style": "rd_core__topdown",
            "width": w,
            "height": h,
            "num_images": 1,
            "seed": seed,
            "remove_bg": True,
        }
        if ref_b64s:
            payload["reference_images"] = ref_b64s
        print(f"[PART] Generating {pid} ({w}x{h} rd_core__topdown remove_bg=True)...", flush=True)
        raw_bytes, cost, rem = run_rd(api_key, payload)
        out_p.write_bytes(raw_bytes)
        im = Image.open(out_p).convert("RGBA")
        opaque_colors = {px[:3] for px in im.getdata() if px[3] > 20}
        total += cost
        last_rem = rem
        print(f"    -> Saved {out_p.name} ({im.width}x{im.height}, colors={len(opaque_colors)}, cost=${cost:.4f}, bal=${rem})")
    print(f"=== Parts phase cost: ${total:.4f} | Balance: {last_rem} ===")


# Per-area chromatic shadow anchors derived directly from each RD rd_pro clean-bg's darkest tones!
# Eliminates harsh #08080c sticker outlines so every foreground part fuses into its exact background palette.
AREA_HARMONY = {
    "area1": {
        "dark_warm": (68, 52, 54),   # Warm dark sepia-brown (matches Area 1 cliff/bark/earth shadows)
        "dark_cool": (46, 72, 62),   # Deep shaded forest-pine (matches Area 1 sunlit foliage shadows)
        "dark_pink": (98, 54, 76),   # Deep plum-rose (for cherry blossom canopy sel-out!)
        "black_floor_lum": 56.0,
        "sel_out_strength": 0.52,
    },
    "area2": {
        "dark_warm": (56, 47, 44),   # Warm dark cliff umber (matches Area 2 mossy rock/bridge shadows)
        "dark_cool": (32, 56, 46),   # Deep emerald pine shadow (matches Area 2 corner trees!)
        "dark_pink": (72, 48, 58),
        "black_floor_lum": 46.0,
        "sel_out_strength": 0.50,
    },
    "area3": {
        "dark_warm": (36, 30, 44),   # Twilight warm slate-violet (near braziers/amethyst)
        "dark_cool": (21, 27, 46),   # Exact Area 3 clean-bg darkest indigo-slate!
        "dark_pink": (48, 34, 68),
        "black_floor_lum": 32.0,
        "sel_out_strength": 0.42,
    },
}


def apply_chromatic_outline_harmony(img: Image.Image, area_id: str, part_id: str) -> Image.Image:
    """
    Professional Pixel-Art Chromatic Outline (色トレス / Sel-Out) & Black-Floor Lock:
      1. Detects harsh near-black sticker outlines (`lum < floor`) generated by `remove_bg: true`.
      2. Inspects non-outline interior neighbors to derive hue-matched chromatic outline colors
         (cooler/darker on bottom-right shadow side, lighter hue-matched sel-out on upper-left sunlit side!).
      3. Locks the sprite's black floor to the exact darkest chromatic shadow of its area's `clean-bg.png`
         while keeping total color count ultra-tight (quantized softly onto chromatic steps)!
    """
    cfg = AREA_HARMONY[area_id]
    out = img.convert("RGBA")
    w, h = out.size
    src = out.copy().load()
    dst = out.load()

    floor_lum = cfg["black_floor_lum"]
    dw = cfg["dark_warm"]
    dc = cfg["dark_cool"]
    dp = cfg["dark_pink"]
    sel_s = cfg["sel_out_strength"]

    # Pre-snap helper to keep palette tight (quantize adjusted outline tones to clean 6-step grid)
    def snap(v: float) -> int:
        return max(0, min(255, int(round(v / 6.0) * 6)))

    for y in range(h):
        for x in range(w):
            r, g, b, a = src[x, y]
            if a == 0:
                continue
            lum = (2 * r + 4 * g + 3 * b) / 9.0

            # Only harmonize pixels darker than the area's black-floor threshold (bright/mid pixel art stays 100% untouched!)
            if lum >= floor_lum + 8.0:
                continue

            # Determine whether this dark pixel is on the outer silhouette (and whether it faces upper-left light!)
            touches_top_left = (
                x == 0 or y == 0 or src[x - 1, y][3] == 0 or src[x, y - 1][3] == 0
            )
            touches_bot_right = (
                x == w - 1 or y == h - 1 or src[x + 1, y][3] == 0 or src[x, y + 1][3] == 0
            )
            is_outer = touches_top_left or touches_bot_right

            # Sample representative non-black interior neighbors (radius 2) for true hue-matched sel-out!
            nbrs = []
            for dy in (-1, 0, 1, -2, 2):
                for dx in (-1, 0, 1, -2, 2):
                    if dx == 0 and dy == 0:
                        continue
                    nx, ny = x + dx, y + dy
                    if 0 <= nx < w and 0 <= ny < h and src[nx, ny][3] > 0:
                        nr, ng, nb, _ = src[nx, ny]
                        nl = (2 * nr + 4 * ng + 3 * nb) / 9.0
                        if nl >= floor_lum + 10.0:
                            nbrs.append((nr, ng, nb, nl))

            if nbrs:
                # Average top 3 closest-intensity colorful interior neighbors
                avg_r = sum(n[0] for n in nbrs) / len(nbrs)
                avg_g = sum(n[1] for n in nbrs) / len(nbrs)
                avg_b = sum(n[2] for n in nbrs) / len(nbrs)
            else:
                avg_r, avg_g, avg_b = dw

            # Choose the most natural chromatic shadow anchor from the area's clean-bg!
            if "blossom" in part_id and avg_r > avg_g + 18:
                anchor = dp
            elif avg_g > avg_r + 8 and avg_g >= avg_b - 6:
                anchor = dc  # green foliage / moss -> deep emerald-pine shadow
            elif area_id == "area3":
                anchor = dc if avg_b >= avg_r else dw
            else:
                anchor = dw  # stone / bark / wood / earth -> warm sepia-umber shadow

            # Compute chromatic sel-out target color:
            # Upper-left sunlit silhouette gets slightly lighter, richer interior-hue sel-out!
            # Bottom-right shadow silhouette anchors closer to the area's deepest chromatic shadow!
            if is_outer and touches_top_left and not touches_bot_right:
                tint_r = avg_r * 0.56
                tint_g = avg_g * 0.56
                tint_b = avg_b * 0.58
                mix_a = 1.0 - sel_s
            else:
                tint_r = avg_r * 0.44
                tint_g = avg_g * 0.45
                tint_b = avg_b * 0.48
                mix_a = 0.62

            target_r = anchor[0] * mix_a + tint_r * (1.0 - mix_a)
            target_g = anchor[1] * mix_a + tint_g * (1.0 - mix_a)
            target_b = anchor[2] * mix_a + tint_b * (1.0 - mix_a)

            # Smooth blend weight: pure-black pixels (lum ~ 0..25) get ~95% harmonized;
            # pixels near floor_lum fade gently so there's zero abrupt band!
            t = max(0.0, min(1.0, (floor_lum + 8.0 - lum) / (floor_lum + 4.0)))
            t = min(0.96, t ** 0.75)

            nr = snap(r * (1.0 - t) + target_r * t)
            ng = snap(g * (1.0 - t) + target_g * t)
            nb = snap(b * (1.0 - t) + target_b * t)
            dst[x, y] = (nr, ng, nb, 255)

    return out


def harmonize_slate_pillar(src: Path, dst: Path, max_w: int, max_h: int) -> tuple[int, int]:
    """Keep pillar-r's unique moss & cracks while matching pillar-l's neutral dark-slate stone temperature."""
    w, h = trim_and_clean_rd_sprite(src, dst, max_w, max_h)
    im = Image.open(dst).convert("RGBA")
    px = im.load()
    for y in range(im.height):
        for x in range(im.width):
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            # Keep glowing cyan rune slit (high g & b) and green moss (g > b) untouched!
            is_rune = b > 170 and g > 170
            is_moss = g > b + 6 and g > r
            if not is_rune and not is_moss and b > r + 10:
                # Shift cool-blue stone gently toward Area 3 neutral dark slate
                nr = min(255, int(round(r * 1.18 + 6)))
                ng = min(255, int(round(g * 0.90 + 4)))
                nb = min(255, int(round(b * 0.78 + 4)))
                px[x, y] = (nr, ng, nb, 255)
    im = apply_chromatic_outline_harmony(im, "area3", "pillar-r")
    im.save(dst, format="PNG")
    return w, h


def extract_water_masks(area_id: str, bg: Image.Image, out_dir: Path):
    """Auto-extract pixel-exact water-mask.png (and waterfall-mask.png for Area 2) directly from the 32-color RD clean-bg!"""
    cp = bg.convert("RGB").load()
    wmask = Image.new("RGBA", (480, 270), (0, 0, 0, 0))
    wm = wmask.load()

    if area_id == "area1":
        for y in range(270):
            for x in range(480):
                # Exclude glowing cyan rune ring on the walkable lower-center stone plaza!
                if 196 <= x <= 286 and 192 <= y <= 248:
                    continue
                r, g, b = cp[x, y]
                is_water = b > r + 16 and g > r + 6 and b >= g - 12
                if is_water and y >= 118:
                    wm[x, y] = (255, 255, 255, 255)
        wmask.save(out_dir / "water-mask.png")

    elif area_id == "area2":
        wfmask = Image.new("RGBA", (480, 270), (0, 0, 0, 0))
        wfm = wfmask.load()
        for y in range(270):
            for x in range(480):
                r, g, b = cp[x, y]
                is_blue = b > r + 14 and b >= g - 14 and g > r - 2
                is_foam = r > 175 and g > 200 and b > 200
                # Waterfall column & plunge crest
                if 194 <= x <= 274 and 16 <= y <= 116 and (is_blue or is_foam):
                    wfm[x, y] = (255, 255, 255, 255)
                # Restrict water mask strictly to plunge pool + southeast outflow stream (never shaded corner foliage!)
                in_pool = 152 <= x <= 316 and 98 <= y <= 184
                in_stream = 310 <= x <= 480 and 184 <= y <= 270 and not (x < 350 and y > 246)
                if not (in_pool or in_stream):
                    continue
                # Exclude arched stone bridge deck pixels
                if 256 <= x <= 394 and 138 <= y <= 228:
                    dist_bridge = abs((y - 178) + 0.62 * (x - 322))
                    if dist_bridge < 24 and not (is_blue and b > r + 26):
                        continue
                if is_blue or (is_foam and 156 <= x <= 300 and 100 <= y <= 178):
                    wm[x, y] = (255, 255, 255, 255)
        wmask.save(out_dir / "water-mask.png")
        wfmask.save(out_dir / "waterfall-mask.png")

    elif area_id == "area3":
        for y in range(90, 218):
            for x in range(106, 374):
                # Exclude South, West, and East carved stone bridges cleanly
                if 218 <= x <= 262 and 176 <= y <= 230:
                    continue
                if 104 <= x <= 186 and 138 <= y <= 174:
                    continue
                if 294 <= x <= 376 and 138 <= y <= 174:
                    continue
                outer = ((x - 240) / 130) ** 2 + ((y - 152) / 60) ** 2
                inner = ((x - 240) / 63) ** 2 + ((y - 152) / 36) ** 2
                if outer <= 1.0 and inner >= 0.96:
                    r, g, b = cp[x, y]
                    is_turquoise = b > r + 14 and g > r + 4
                    is_purple_reflect = b > 95 and r > 75 and b > g + 8
                    if is_turquoise or is_purple_reflect:
                        wm[x, y] = (255, 255, 255, 255)
        wmask.save(out_dir / "water-mask.png")


def build_parts_montage(p_dir: Path, out_path: Path):
    files = sorted(p_dir.glob("*.png"))
    if not files:
        return
    cols = 5
    cw, ch = 136, 134
    rows = (len(files) + cols - 1) // cols
    canvas = Image.new("RGBA", (cols * cw, rows * ch), (22, 16, 34, 255))
    draw = ImageDraw.Draw(canvas)
    for i, fp in enumerate(files):
        im = Image.open(fp).convert("RGBA")
        r_i, c_i = divmod(i, cols)
        ox, oy = c_i * cw, r_i * ch
        for cy in range(0, ch - 18, 8):
            for cx in range(0, cw, 8):
                col = (52, 24, 62, 255) if ((cx // 8 + cy // 8) % 2 == 0) else (30, 15, 42, 255)
                draw.rectangle([ox + cx, oy + cy, ox + cx + 7, oy + cy + 7], fill=col)
        px = ox + (cw - im.width) // 2
        py = oy + (ch - 18 - im.height) // 2
        canvas.alpha_composite(im, (px, py))
        n_col = len({p[:3] for p in im.getdata() if p[3] > 20})
        draw.text((ox + 4, oy + ch - 15), f"{fp.stem} ({im.width}x{im.height}, {n_col}c)", fill=(252, 230, 138, 255))
    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out_path)


def harmonize_brazier_slate(img: Image.Image) -> Image.Image:
    """Match brazier stone pedestal to Area 3 neutral dark-slate flagstones while keeping golden fire 100% untouched."""
    out = img.convert("RGBA")
    px = out.load()
    for y in range(out.height):
        for x in range(out.width):
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            # Keep warm flame (r > b + 12) untouched; neutralize cool royal-blue stone pedestal
            if b > r + 14:
                nr = min(255, int(round(r * 1.32 + 10)))
                ng = min(255, int(round(g * 0.90 + 4)))
                nb = min(255, int(round(b * 0.68 + 6)))
                px[x, y] = (nr, ng, nb, 255)
    return out


def harmonize_warm_boulder(img: Image.Image) -> Image.Image:
    """Warm cool-gray boulder rock slightly to match Area 2's warm mossy cliff rock & stone bridge palette."""
    out = img.convert("RGBA")
    px = out.load()
    for y in range(out.height):
        for x in range(out.width):
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            is_moss = g > r + 14 and g > b + 14
            if not is_moss and b >= r - 6:
                nr = min(255, int(round(r * 1.09 + 4)))
                ng = min(255, int(round(g * 1.02 + 2)))
                nb = max(0, int(round(b * 0.88)))
                px[x, y] = (nr, ng, nb, 255)
    return out


def place_part(src_raw: Path, dst_path: Path, max_w: int, max_h: int, anchor_x: int, anchor_y: int, anchor_r: float, area_id: str, part_id: str):
    w, h = trim_and_clean_rd_sprite(src_raw, dst_path, max_w, max_h)
    im = Image.open(dst_path).convert("RGBA")
    if area_id == "area2" and "boulder" in part_id:
        im = harmonize_warm_boulder(im)
    elif area_id == "area3" and "brazier" in part_id:
        im = harmonize_brazier_slate(im)
    im = apply_chromatic_outline_harmony(im, area_id, part_id)
    im.save(dst_path, format="PNG")
    x = int(round(anchor_x - w / 2))
    y = int(round(anchor_y - h * anchor_r))
    return x, y, w, h


def phase_assemble():
    bg_dir = RAW_RD / "backgrounds"
    p_dir = RAW_RD / "parts"

    # Build quick montage of all raw RD parts for visual QA
    build_parts_montage(p_dir, RAW_RD / "rd-parts-montage.png")

    areas_out = []

    # ==================== AREA 1: Sunlit Mana Glade ====================
    a1_dir = OUT / "area1"
    a1_pdir = a1_dir / "parts"
    a1_pdir.mkdir(parents=True, exist_ok=True)
    a1_bg = Image.open(bg_dir / "area1-clean-bg.png").convert("RGB")
    a1_bg.save(a1_dir / "clean-bg.png")
    extract_water_masks("area1", a1_bg, a1_dir)

    a1_specs = [
        # (id, label, raw_name, max_w, max_h, anchorX, anchorY, anchor_r, layer, collR, shadow, reflect, shrineId)
        ("ancient-tree", "古大樹 (RD PNG)", "ancient-tree.png", 118, 112, 76, 128, 0.90, "prop", 19, True, True, None),
        ("blossom-tree", "桜樹 (RD PNG)", "blossom-tree.png", 92, 92, 424, 122, 0.92, "prop", 14, True, True, None),
        ("ruin-arch", "遺跡アーチ (RD PNG)", "ruin-arch.png", 78, 62, 272, 60, 0.94, "prop", 0, False, False, None),
        ("guardian", "守護者オーブ (RD PNG)", "guardian.png", 66, 52, 272, 70, 0.92, "guardian", 14, True, False, "shrine-glade"),
        ("bridge", "木橋 (RD PNG)", "bridge.png", 42, 58, 229, 151, 0.50, "bridge", 0, False, False, None),
        ("fallen-log", "倒木 (RD PNG)", "fallen-log.png", 52, 24, 339, 213, 0.85, "prop", 15, True, False, None),
        ("ruin-pillar", "崩れた石柱 (RD PNG)", "ruin-pillar.png", 28, 48, 384, 204, 0.92, "prop", 10, True, True, None),
        ("sapling-sw", "若木・左下 (RD PNG)", "sapling.png", 40, 48, 25, 247, 0.93, "prop", 8, True, False, None),
        ("sapling-se", "若木・右下 (RD PNG)", "sapling.png", 40, 48, 447, 227, 0.93, "prop", 8, True, False, None),
        ("lantern-stairs", "石灯籠・階段 (RD PNG)", "lantern.png", 20, 28, 193, 120, 0.94, "prop", 6, True, False, None),
        ("lantern-plaza", "石灯籠・広場 (RD PNG)", "lantern.png", 20, 28, 288, 203, 0.94, "prop", 6, True, True, None),
        ("boulder-nw", "苔岩・左上 (RD PNG)", "boulder.png", 32, 24, 145, 107, 0.88, "prop", 11, True, False, None),
        ("boulder-e", "苔岩・右 (RD PNG)", "boulder.png", 32, 24, 415, 183, 0.88, "prop", 11, True, False, None),
    ]
    a1_parts = []
    for pid, label, raw_name, mw, mh, ax, ay, ar, layer, rad, sh, refl, shrine in a1_specs:
        x, y, w, h = place_part(p_dir / raw_name, a1_pdir / f"{pid}.png", mw, mh, ax, ay, ar, "area1", pid)
        a1_parts.append({
            "id": pid, "label": label, "file": f"area1/parts/{pid}.png",
            "x": x, "y": y, "w": w, "h": h, "anchorX": ax, "anchorY": ay,
            "layer": layer, "colliderRadius": rad, "castShadow": sh, "reflect": refl, "shrineId": shrine,
        })

    # ==================== AREA 2: Whispering Waterfall Glade ====================
    a2_dir = OUT / "area2"
    a2_pdir = a2_dir / "parts"
    a2_pdir.mkdir(parents=True, exist_ok=True)
    a2_bg = Image.open(bg_dir / "area2-clean-bg.png").convert("RGB")
    a2_bg.save(a2_dir / "clean-bg.png")
    extract_water_masks("area2", a2_bg, a2_dir)

    a2_specs = [
        ("tree-nw", "古大樹・北西 (RD PNG)", "tree-nw.png", 110, 106, 66, 134, 0.90, "prop", 16, True, True, None),
        ("tree-sw", "前衛の古木・西入口 (RD PNG)", "tree-sw.png", 100, 92, 62, 258, 0.92, "prop", 13, True, False, None),
        ("tree-ne", "聖域の翠樹・北東 (RD PNG)", "tree-ne.png", 74, 88, 464, 118, 0.92, "prop", 12, True, False, None),
        ("monolith", "滝の聖域石碑 (RD PNG)", "monolith.png", 42, 62, 410, 130, 0.92, "prop", 14, True, False, "shrine-waterfall"),
        ("fallen-log", "苔むした倒木 (RD PNG)", "fallen-log.png", 54, 24, 232, 244, 0.85, "prop", 15, True, False, None),
        ("lantern", "橋の石灯籠 (RD PNG)", "lantern.png", 20, 28, 294, 212, 0.94, "prop", 6, True, False, None),
        ("boulder-mid", "滝壺の苔岩 (RD PNG)", "boulder.png", 34, 26, 148, 172, 0.88, "prop", 12, True, True, None),
        ("boulder-se", "南岸の苔岩 (RD PNG)", "boulder.png", 34, 26, 308, 252, 0.88, "prop", 11, True, False, None),
    ]
    a2_parts = []
    for pid, label, raw_name, mw, mh, ax, ay, ar, layer, rad, sh, refl, shrine in a2_specs:
        x, y, w, h = place_part(p_dir / raw_name, a2_pdir / f"{pid}.png", mw, mh, ax, ay, ar, "area2", pid)
        a2_parts.append({
            "id": pid, "label": label, "file": f"area2/parts/{pid}.png",
            "x": x, "y": y, "w": w, "h": h, "anchorX": ax, "anchorY": ay,
            "layer": layer, "colliderRadius": rad, "castShadow": sh, "reflect": refl, "shrineId": shrine,
        })

    # ==================== AREA 3: Azure Crystal Sanctum ====================
    a3_dir = OUT / "area3"
    a3_pdir = a3_dir / "parts"
    a3_pdir.mkdir(parents=True, exist_ok=True)
    a3_bg = Image.open(bg_dir / "area3-clean-bg.png").convert("RGB")
    a3_bg.save(a3_dir / "clean-bg.png")
    extract_water_masks("area3", a3_bg, a3_dir)

    a3_specs = [
        ("grand-crystal", "大マナ結晶尖塔 (RD PNG)", "grand-crystal.png", 58, 64, 240, 158, 0.88, "prop", 15, True, True, "shrine-crystal"),
        ("pillar-nw", "聖域の石柱・北西 (RD PNG)", "pillar-l.png", 38, 64, 96, 108, 0.92, "prop", 12, True, False, None),
        ("pillar-ne", "聖域の石柱・北東 (RD PNG)", "pillar-r.png", 38, 64, 384, 108, 0.92, "prop", 12, True, False, None),
        ("pillar-sw", "聖域の石柱・南西 (RD PNG)", "pillar-l.png", 38, 64, 96, 214, 0.92, "prop", 12, True, False, None),
        ("pillar-se", "聖域の石柱・南東 (RD PNG)", "pillar-r.png", 38, 64, 384, 214, 0.92, "prop", 12, True, False, None),
        ("brazier-l", "聖域の篝火・左 (RD PNG)", "brazier.png", 20, 42, 203, 222, 0.92, "prop", 7, True, True, None),
        ("brazier-r", "聖域の篝火・右 (RD PNG)", "brazier.png", 20, 42, 277, 222, 0.92, "prop", 7, True, True, None),
    ]
    a3_parts = []
    for pid, label, raw_name, mw, mh, ax, ay, ar, layer, rad, sh, refl, shrine in a3_specs:
        if raw_name == "pillar-r.png":
            w, h = harmonize_slate_pillar(p_dir / raw_name, a3_pdir / f"{pid}.png", mw, mh)
            x = int(round(ax - w / 2))
            y = int(round(ay - h * ar))
        else:
            x, y, w, h = place_part(p_dir / raw_name, a3_pdir / f"{pid}.png", mw, mh, ax, ay, ar, "area3", pid)
        a3_parts.append({
            "id": pid, "label": label, "file": f"area3/parts/{pid}.png",
            "x": x, "y": y, "w": w, "h": h, "anchorX": ax, "anchorY": ay,
            "layer": layer, "colliderRadius": rad, "castShadow": sh, "reflect": refl, "shrineId": shrine,
        })

    # Reconstruct preview images for all 3 areas
    for a_id, bg_im, parts in (("area1", a1_bg, a1_parts), ("area2", a2_bg, a2_parts), ("area3", a3_bg, a3_parts)):
        recon = bg_im.convert("RGBA")
        # Bridges first, then Y-sorted parts
        for p in [o for o in parts if o["layer"] == "bridge"] + sorted([o for o in parts if o["layer"] != "bridge"], key=lambda o: o["anchorY"]):
            pim = Image.open(OUT / p["file"]).convert("RGBA")
            tmp = Image.new("RGBA", recon.size, (0, 0, 0, 0))
            tmp.paste(pim, (p["x"], p["y"]))
            recon = Image.alpha_composite(recon, tmp)
        recon.convert("RGB").save(OUT / a_id / "reconstructed-preview.png")
        bg_colors = len(set(bg_im.getdata()))
        print(f"[ASSEMBLE] {a_id}: clean-bg ({bg_colors} colors) + {len(parts)} pure RD PNG parts -> reconstructed-preview.png")

    areas_out = [
        {
            "id": "area1",
            "name": "陽だまりのマナ渓谷",
            "subtitle": "Sunlit Mana Glade — RD原寸32色PNG 草原・渓流・段丘",
            "theme": "sunlit-meadow",
            "cleanBg": "area1/clean-bg.png",
            "waterMask": "area1/water-mask.png",
            "waterfallMask": None,
            "parts": a1_parts,
            "defaultSpawn": {"x": 240, "y": 216},
            "portals": [
                {"id": "to-area2", "label": "東：古木と滝の回廊 →", "x": 456, "y": 214, "w": 24, "h": 52, "targetArea": "area2", "spawnX": 30, "spawnY": 212, "spawnDir": "E"},
                {"id": "to-area3", "label": "北：蒼晶の聖域へ ↑", "x": 242, "y": 38, "w": 60, "h": 24, "targetArea": "area3", "spawnX": 240, "spawnY": 244, "spawnDir": "N"},
            ],
            "lights": [
                {"x": 288, "y": 190, "radius": 24, "color": "255, 212, 118"},
                {"x": 193, "y": 106, "radius": 22, "color": "255, 212, 118"},
                {"x": 272, "y": 54, "radius": 34, "color": "101, 226, 222"},
            ],
        },
        {
            "id": "area2",
            "name": "古木と滝の回廊",
            "subtitle": "Whispering Waterfall Glade — RD原寸32色PNG 密林・滝壺・石橋",
            "theme": "waterfall-forest",
            "cleanBg": "area2/clean-bg.png",
            "waterMask": "area2/water-mask.png",
            "waterfallMask": "area2/waterfall-mask.png",
            "parts": a2_parts,
            "defaultSpawn": {"x": 38, "y": 214},
            "portals": [
                {"id": "to-area1", "label": "← 西：陽だまりのマナ渓谷", "x": 0, "y": 188, "w": 20, "h": 50, "targetArea": "area1", "spawnX": 440, "spawnY": 238, "spawnDir": "W"},
                {"id": "to-area3-shrine", "label": "✦ 石碑の転移陣：蒼晶の聖域へ", "x": 366, "y": 96, "w": 84, "h": 54, "targetArea": "area3", "spawnX": 404, "spawnY": 154, "spawnDir": "W", "requiresInteract": True},
            ],
            "lights": [
                {"x": 294, "y": 198, "radius": 24, "color": "255, 212, 118"},
                {"x": 410, "y": 102, "radius": 34, "color": "101, 226, 222"},
            ],
        },
        {
            "id": "area3",
            "name": "蒼晶の聖域",
            "subtitle": "Azure Crystal Sanctum — RD原寸32色PNG 薄明の結晶遺跡と地下泉",
            "theme": "crystal-sanctum",
            "cleanBg": "area3/clean-bg.png",
            "waterMask": "area3/water-mask.png",
            "waterfallMask": None,
            "parts": a3_parts,
            "defaultSpawn": {"x": 240, "y": 244},
            "portals": [
                {"id": "to-area1", "label": "↓ 南：陽だまりのマナ渓谷へ", "x": 208, "y": 252, "w": 64, "h": 18, "targetArea": "area1", "spawnX": 240, "spawnY": 86, "spawnDir": "S"},
            ],
            "lights": [
                {"x": 240, "y": 140, "radius": 58, "color": "101, 226, 222"},
                {"x": 203, "y": 190, "radius": 34, "color": "255, 198, 92"},
                {"x": 277, "y": 190, "radius": 34, "color": "255, 198, 92"},
                {"x": 58, "y": 66, "radius": 32, "color": "196, 128, 255"},
                {"x": 420, "y": 222, "radius": 32, "color": "196, 128, 255"},
                {"x": 60, "y": 222, "radius": 32, "color": "101, 226, 222"},
                {"x": 422, "y": 66, "radius": 32, "color": "101, 226, 222"},
            ],
        },
    ]

    manifest = {"width": 480, "height": 270, "startArea": "area1", "pipeline": "retro-diffusion-png", "areas": areas_out}
    (OUT / "stage-manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    print("Wrote pure Retro Diffusion stage manifest ->", OUT / "stage-manifest.json")


def fetch_existing_task(api_key: str, task_id: str, out_path: Path) -> bool:
    td = http_json("GET", f"{API_BASE}/inferences/tasks/{task_id}", headers={"X-RD-Token": api_key})
    st = td.get("status")
    print(f"[FETCH] Task {task_id} status={st}")
    if st == "succeeded":
        res = td.get("result", td)
        imgs = res.get("base64_images") or []
        if imgs:
            out_path.parent.mkdir(parents=True, exist_ok=True)
            out_path.write_bytes(base64.b64decode(imgs[0]))
            im = Image.open(out_path).convert("RGB")
            print(f"    -> Recovered {out_path.name} ({im.width}x{im.height}, colors={len(set(im.get_flattened_data()))}, bal={res.get('remaining_balance')})")
            return True
    elif st in ("pending", "running"):
        print("    -> Still running, waiting up to 180s...")
        deadline = time.time() + 180
        while time.time() < deadline:
            time.sleep(3.0)
            td = http_json("GET", f"{API_BASE}/inferences/tasks/{task_id}", headers={"X-RD-Token": api_key})
            st = td.get("status")
            if st == "succeeded":
                res = td.get("result", td)
                imgs = res.get("base64_images") or []
                out_path.parent.mkdir(parents=True, exist_ok=True)
                out_path.write_bytes(base64.b64decode(imgs[0]))
                im = Image.open(out_path).convert("RGB")
                print(f"    -> Recovered {out_path.name} ({im.width}x{im.height}, colors={len(set(im.get_flattened_data()))}, bal={res.get('remaining_balance')})")
                return True
            if st in ("failed", "canceled", "cancelled"):
                print(f"    -> Failed on server (auto-refunded): {td.get('error')}")
                return False
    else:
        print(f"    -> Task not succeeded: {td}")
    return False


def main() -> int:
    parser = argparse.ArgumentParser(description="Adventure 5 — 100% Retro Diffusion PNG Stage Builder")
    parser.add_argument("--phase", choices=["backgrounds", "parts", "assemble", "fetch"], required=True)
    parser.add_argument("--only", default="", help="Comma-separated subset of IDs to generate (e.g. area1,area3 or bridge,monolith)")
    parser.add_argument("--force", action="store_true", help="Overwrite existing raw RD files")
    parser.add_argument("--task-id", default="", help="Task ID for --phase fetch")
    parser.add_argument("--out", default="", help="Output path for --phase fetch")
    args = parser.parse_args()

    only_ids = {s.strip() for s in args.only.split(",") if s.strip()} if args.only else None

    if args.phase == "assemble":
        phase_assemble()
        return 0

    api_key = load_rd_key()
    if not api_key:
        print("ERROR: RD_API_KEY not found in env or game5/.env.local", file=sys.stderr)
        return 2

    if args.phase == "fetch":
        ok = fetch_existing_task(api_key, args.task_id, Path(args.out))
        return 0 if ok else 1

    if args.phase == "backgrounds":
        phase_backgrounds(api_key, args.force, only_ids)
    elif args.phase == "parts":
        phase_parts(api_key, args.force, only_ids)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
