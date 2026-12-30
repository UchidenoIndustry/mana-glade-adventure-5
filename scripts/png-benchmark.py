#!/usr/bin/env python3
"""
Adventure 5 — Unified Lossless PNG Pixel-Art Benchmark CLI (`png-benchmark.py`)

Tests FREE / Lossless-PNG image generation providers side-by-side against our
built-in Nano Banana (JPG-derived) baseline and feeds results straight into
`http://localhost:5177/rd-compare.html`!

Supported providers:
  1) --provider pixellab : PixelLab API (FREE tier: 40 fast gens + 5/day, no CC!)
     - Native 1:1 pixel grid + native transparent RGBA PNG (`no_background: true`)
     - Free-tier cap: up to 200x200 (fits all 3 foreground parts natively!)
  2) --provider gemini   : Google Gemini REST API (`generativelanguage.googleapis.com`)
     - Native `image/png` direct output via `gemini-2.5-flash-image` / `gemini-3.1-flash-image-preview`
     - Tests our exact 480x270 blockout repaint & isolated parts without JPEG compression!

Zero third-party HTTP dependencies (uses Python stdlib `urllib.request` + `Pillow`).

Quick Start:
  # Check PixelLab free balance (0 credits spent):
  python3 game5/scripts/png-benchmark.py --provider pixellab --check-balance

  # Generate 3 native transparent PNG parts via PixelLab free tier:
  python3 game5/scripts/png-benchmark.py --provider pixellab --preset parts

  # Generate lossless PNG background via Google Gemini API:
  python3 game5/scripts/png-benchmark.py --provider gemini --preset area3-bg
"""
import argparse
import base64
import io
import json
import os
import sys
import time
import urllib.error
import urllib.request
from collections import deque
from datetime import datetime, timezone
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
STAGE_DIR = ROOT / "public" / "assets" / "stage"
BLOCKOUT_DIR = ROOT / "work" / "stage-blockouts"
OUT_DIR = ROOT / "public" / "assets" / "rd-compare"

PIXELLAB_BASE = "https://api.pixellab.ai"
GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/models"

SLOTS_SPEC = [
    ("area3-bg", "background", "③ 蒼晶の聖域 — 480×270 空背景", "../stage/area3/clean-bg.png"),
    ("area2-bg", "background", "② 古木と滝の回廊 — 480×270 空背景", "../stage/area2/clean-bg.png"),
    ("part-tree-ne", "part", "古大樹（枝すき間透過）", "../stage/area2/parts/tree-ne.png"),
    ("part-grand-crystal", "part", "大マナ結晶尖塔（白ハイライト＋暗所縁）", "../stage/area3/parts/grand-crystal.png"),
    ("part-pillar", "part", "聖域の石柱（暗所石床フリンジ）", "../stage/area3/parts/pillar-nw.png"),
]

PROVIDER_SUFFIX = {
    "pixellab": "pixellab",
    "gemini": "gemini",
    "rd": "rd",
}


def load_env_value(key_name: str, placeholder_prefix: str = "YOUR_") -> str:
    val = os.environ.get(key_name, "").strip()
    if val:
        return val
    env_file = ROOT / ".env.local"
    if env_file.exists():
        for raw_line in env_file.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            if k.strip() == key_name:
                cleaned = v.strip().strip('"').strip("'")
                if cleaned and not cleaned.startswith(placeholder_prefix) and not cleaned.startswith("rdpk-YOUR_"):
                    return cleaned
    return ""


def http_json(method: str, url: str, headers: dict, body: dict | None = None, timeout: int = 90) -> dict:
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


def http_bytes(url: str, headers: dict | None = None, timeout: int = 60) -> bytes:
    req = urllib.request.Request(url, headers=headers or {}, method="GET")
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def encode_png_b64(path: Path, resize_to: tuple[int, int] | None = None) -> str:
    im = Image.open(path).convert("RGB")
    if resize_to and im.size != resize_to:
        im = im.resize(resize_to, Image.Resampling.NEAREST)
    buf = io.BytesIO()
    im.save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode("ascii")


def sample_medoid(pixels, w: int, h: int, cx: float, cy: float, rad: float):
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


def downsample_medoid_rgb(img: Image.Image, tw: int, th: int, rad: float = 0.75) -> Image.Image:
    rgb = img.convert("RGB")
    rw, rh = rgb.size
    src = rgb.load()
    out = Image.new("RGB", (tw, th))
    dst = out.load()
    for y in range(th):
        sy = (y + 0.5) * (rh / th)
        for x in range(tw):
            sx = (x + 0.5) * (rw / tw)
            dst[x, y] = sample_medoid(src, rw, rh, sx, sy, rad)
    return out


def extract_white_bg_clean_png(raw_img: Image.Image, max_w: int, max_h: int) -> Image.Image:
    """Clean lossless-PNG white background extraction (zero JPEG ringing!) + neighbor-lum enclosed hole cleaner."""
    rgb = raw_img.convert("RGB")
    w0, h0 = rgb.size
    px0 = rgb.load()

    def is_bg_w(r: int, g: int, b: int, thresh: int = 236, chroma: int = 18) -> bool:
        return r >= thresh and g >= thresh and b >= thresh and (max(r, g, b) - min(r, g, b)) <= chroma

    minx, miny, maxx, maxy = w0, h0, -1, -1
    for y in range(h0):
        for x in range(w0):
            if not is_bg_w(*px0[x, y]):
                if x < minx: minx = x
                if x > maxx: maxx = x
                if y < miny: miny = y
                if y > maxy: maxy = y
    crop = rgb.crop((minx, miny, maxx + 1, maxy + 1)) if maxx >= minx else rgb
    cw, ch = crop.size
    scale = min(max_w / cw, max_h / ch)
    ow = max(1, int(round(cw * scale)))
    oh = max(1, int(round(ch * scale)))
    small = downsample_medoid_rgb(crop, ow, oh, max(0.55, min(1.6, (cw / ow) * 0.22))).convert("RGBA")
    opx = small.load()

    # Exterior flood-fill white background
    vis = [[False] * ow for _ in range(oh)]
    for y in range(oh):
        for x in range(ow):
            if vis[y][x] or not is_bg_w(*opx[x, y][:3], 232, 22):
                continue
            q = deque([(x, y)])
            vis[y][x] = True
            comp = [(x, y)]
            border = (x == 0 or y == 0 or x == ow - 1 or y == oh - 1)
            while q:
                cx, cy = q.popleft()
                for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                    nx, ny = cx + dx, cy + dy
                    if 0 <= nx < ow and 0 <= ny < oh and not vis[ny][nx] and is_bg_w(*opx[nx, ny][:3], 232, 22):
                        vis[ny][nx] = True
                        q.append((nx, ny))
                        comp.append((nx, ny))
                        if nx == 0 or ny == 0 or nx == ow - 1 or ny == oh - 1:
                            border = True
            if border:
                for cx, cy in comp:
                    opx[cx, cy] = (0, 0, 0, 0)

    # Dark-framed enclosed white pocket cleanup (protects bright crystal highlights!)
    vis2 = [[False] * ow for _ in range(oh)]
    for y in range(oh):
        for x in range(ow):
            r, g, b, a = opx[x, y]
            lum = (2 * r + 4 * g + 3 * b) / 9.0
            sat = max(r, g, b) - min(r, g, b)
            if a == 0 or vis2[y][x] or lum < 215 or sat > 24:
                continue
            q = deque([(x, y)])
            vis2[y][x] = True
            comp = [(x, y)]
            while q:
                cx, cy = q.popleft()
                for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                    nx, ny = cx + dx, cy + dy
                    if 0 <= nx < ow and 0 <= ny < oh and not vis2[ny][nx] and opx[nx, ny][3] > 0:
                        nr, ng, nb, _ = opx[nx, ny]
                        nl = (2 * nr + 4 * ng + 3 * nb) / 9.0
                        ns = max(nr, ng, nb) - min(nr, ng, nb)
                        if nl >= 215 and ns <= 24:
                            vis2[ny][nx] = True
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
            if n_lums and (sum(n_lums) / len(n_lums)) < 152:
                for cx, cy in comp:
                    opx[cx, cy] = (0, 0, 0, 0)

    bb = small.getbbox()
    return small.crop(bb) if bb else small


def analyze_pixel_art(path: Path) -> dict | None:
    if not path.exists():
        return None
    im = Image.open(path).convert("RGBA")
    w, h = im.size
    px = im.load()

    opaque_colors = set()
    opaque_count = 0
    edge_white_fringe = 0
    flat_or_crisp_pairs = 0
    total_pairs = 0

    def is_whitish(r: int, g: int, b: int, lum_min: float, sat_max: int) -> bool:
        lum = (2 * r + 4 * g + 3 * b) / 9.0
        sat = max(r, g, b) - min(r, g, b)
        return lum >= lum_min and sat <= sat_max

    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a <= 20:
                continue
            opaque_count += 1
            opaque_colors.add((r, g, b))

            touches_alpha = any(
                nx < 0 or ny < 0 or nx >= w or ny >= h or px[nx, ny][3] <= 20
                for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1))
            )
            if touches_alpha and is_whitish(r, g, b, 210, 24):
                n_lums = []
                for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                    nx, ny = x + dx, y + dy
                    if 0 <= nx < w and 0 <= ny < h and px[nx, ny][3] > 20:
                        nr, ng, nb, _ = px[nx, ny]
                        n_lums.append((2 * nr + 4 * ng + 3 * nb) / 9.0)
                if not n_lums or (sum(n_lums) / len(n_lums)) < 175:
                    edge_white_fringe += 1

            if x + 1 < w and px[x + 1, y][3] > 20:
                nr, ng, nb, _ = px[x + 1, y]
                diff = abs(r - nr) + abs(g - ng) + abs(b - nb)
                total_pairs += 1
                if diff == 0 or diff >= 24:
                    flat_or_crisp_pairs += 1

    vis = [[False] * w for _ in range(h)]
    enclosed_white_leaks = 0
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a <= 20 or vis[y][x] or not is_whitish(r, g, b, 215, 24):
                continue
            q = deque([(x, y)])
            vis[y][x] = True
            comp = [(x, y)]
            while q:
                cx, cy = q.popleft()
                for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                    nx, ny = cx + dx, cy + dy
                    if 0 <= nx < w and 0 <= ny < h and not vis[ny][nx] and px[nx, ny][3] > 20:
                        nr, ng, nb, _ = px[nx, ny]
                        if is_whitish(nr, ng, nb, 215, 24):
                            vis[ny][nx] = True
                            q.append((nx, ny))
                            comp.append((nx, ny))
            comp_set = set(comp)
            n_lums = []
            for cx, cy in comp:
                for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                    nx, ny = cx + dx, cy + dy
                    if 0 <= nx < w and 0 <= ny < h and (nx, ny) not in comp_set and px[nx, ny][3] > 20:
                        nr, ng, nb, _ = px[nx, ny]
                        n_lums.append((2 * nr + 4 * ng + 3 * nb) / 9.0)
            avg_n = (sum(n_lums) / len(n_lums)) if n_lums else 255.0
            if avg_n < 152:
                enclosed_white_leaks += len(comp)

    return {
        "width": w,
        "height": h,
        "fileBytes": path.stat().st_size,
        "opaquePx": opaque_count,
        "uniqueColors": len(opaque_colors),
        "edgeWhiteFringePx": edge_white_fringe,
        "enclosedWhiteLeakPx": enclosed_white_leaks,
        "latticeCrispnessPct": round((flat_or_crisp_pairs / total_pairs) * 100, 1) if total_pairs else 100.0,
    }


def extract_pixellab_image_bytes(res: dict, headers: dict) -> bytes:
    # Handle async background job response
    job_id = res.get("background_job_id") or res.get("job_id")
    if job_id:
        print(f"    -> PixelLab async job ({job_id}), polling...", flush=True)
        deadline = time.time() + 180
        while time.time() < deadline:
            time.sleep(2.0)
            st = http_json("GET", f"{PIXELLAB_BASE}/v2/background-jobs/{job_id}", headers=headers)
            status = st.get("status")
            if status in ("completed", "succeeded"):
                res = st.get("result") or st.get("last_response") or st
                break
            if status in ("failed", "error", "cancelled"):
                raise RuntimeError(f"PixelLab job {job_id} failed: {st}")
        else:
            raise RuntimeError(f"PixelLab job {job_id} timed out")

    # Direct base64 payload (v1/v2)
    img_obj = res.get("image") if isinstance(res.get("image"), dict) else {}
    b64_str = img_obj.get("base64") or res.get("base64") or res.get("image_base64")
    if isinstance(b64_str, str) and b64_str:
        if "," in b64_str:
            b64_str = b64_str.split(",", 1)[1]
        return base64.b64decode(b64_str)

    # URL download payload
    url = res.get("image_url") or img_obj.get("url") or (res.get("result") or {}).get("image_url")
    if isinstance(url, str) and url.startswith("http"):
        return http_bytes(url)

    raise RuntimeError(f"Could not extract PNG from PixelLab response: {list(res.keys())}")


def run_pixellab_job(token: str, payload: dict) -> bytes:
    headers = {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
    }
    endpoints = [
        f"{PIXELLAB_BASE}/v2/create-image-pixflux",
        f"{PIXELLAB_BASE}/v1/generate-image-pixflux",
    ]
    last_err: Exception | None = None
    for ep in endpoints:
        try:
            res = http_json("POST", ep, headers=headers, body=payload)
            return extract_pixellab_image_bytes(res, headers)
        except RuntimeError as exc:
            last_err = exc
            if "HTTP 404" in str(exc) or "HTTP 405" in str(exc):
                continue
            raise
    raise RuntimeError(f"PixelLab endpoints failed: {last_err}")


def run_gemini_job(api_key: str, model: str, prompt: str, ref_paths: list[Path], aspect_ratio: str) -> tuple[bytes, str]:
    parts: list[dict] = [{"text": prompt}]
    for rp in ref_paths:
        if rp.exists():
            parts.append({
                "inlineData": {
                    "mimeType": "image/png",
                    "data": encode_png_b64(rp),
                }
            })

    payload = {
        "contents": [{"role": "user", "parts": parts}],
        "generationConfig": {
            "responseModalities": ["TEXT", "IMAGE"],
            "imageConfig": {
                "aspectRatio": aspect_ratio,
            },
        },
    }
    # Both legacy AIza... and new Google AI Studio AQ.... keys use generativelanguage.googleapis.com!
    url = f"{GEMINI_BASE}/{model}:generateContent"
    headers = {
        "Content-Type": "application/json",
        "x-goog-api-key": api_key,
    }
    res = http_json("POST", url, headers=headers, body=payload, timeout=120)

    candidates = res.get("candidates") or []
    for cand in candidates:
        for part in (cand.get("content") or {}).get("parts") or []:
            inline = part.get("inlineData") or part.get("inline_data")
            if inline and inline.get("data"):
                mime = inline.get("mimeType") or inline.get("mime_type") or "image/png"
                return base64.b64decode(inline["data"]), mime

    raise RuntimeError(f"Gemini API returned no inline image data: {json.dumps(res)[:500]}")


def build_pixellab_jobs(preset: str, seed: int) -> list[dict]:
    jobs: list[dict] = []
    if preset in ("parts", "all"):
        part_specs = [
            (
                "part-tree-ne",
                96,
                112,
                "gnarled ancient fantasy oak tree sprite, top-down 3/4 RPG game prop, layered emerald leaves, dark brown forked branches and moss roots, crisp 1px dark indigo outline, warm upper-left sunlight, no ground shadow",
            ),
            (
                "part-grand-crystal",
                64,
                64,
                "tall faceted glowing cyan mana crystal spire cluster with two side crystals, top-down 3/4 RPG pixel art game prop, icy white highlights, deep teal and violet inner facets, crisp dark slate 1px outline, no hazy aura",
            ),
            (
                "part-pillar",
                48,
                72,
                "weathered dark slate carved stone temple pillar with stepped capital, green moss accents, vertical glowing cyan rune slit, top-down 3/4 RPG pixel art game prop, crisp dark outline, no shadow",
            ),
        ]
        for i, (slot_id, w, h, desc) in enumerate(part_specs):
            jobs.append({
                "slotId": slot_id,
                "kind": "part",
                "outFile": f"{slot_id}-pixellab.png",
                "payload": {
                    "description": desc,
                    "image_size": {"width": w, "height": h},
                    "no_background": True,
                    "outline": "single color black outline",
                    "shading": "detailed shading",
                    "detail": "highly detailed",
                    "view": "high top-down",
                    "seed": seed + i,
                },
            })

    if preset in ("area3-bg", "all"):
        # Free-tier PixelLab cap is 200x200 -> 200x112 preserves exact 16:9 ratio!
        jobs.append({
            "slotId": "area3-bg",
            "kind": "background",
            "outFile": "area3-bg-pixellab.png",
            "payload": {
                "description": (
                    "top-down 3/4 16-bit JRPG pixel art dark twilight stone dungeon sanctum, "
                    "glowing turquoise oval water moat crossed by three stone bridges around central circular stone island, "
                    "purple and cyan wall crystal clusters, empty floor, no characters, Sea of Stars style"
                ),
                "image_size": {"width": 200, "height": 112},
                "no_background": False,
                "shading": "detailed shading",
                "detail": "highly detailed",
                "view": "high top-down",
                "seed": seed + 100,
            },
        })

    return jobs


def build_gemini_jobs(preset: str) -> list[dict]:
    jobs: list[dict] = []
    if preset in ("area3-bg", "all"):
        jobs.append({
            "slotId": "area3-bg",
            "kind": "background",
            "outFile": "area3-bg-gemini.png",
            "rawFile": "area3-bg-gemini-raw.png",
            "aspectRatio": "16:9",
            "targetSize": (480, 270),
            "refPaths": [BLOCKOUT_DIR / "area3-blockout-960x540.png", STAGE_DIR / "area3" / "clean-bg.png"],
            "prompt": (
                "Repaint the exact 16:9 layout of the first blockout image into a crisp modern 16-bit JRPG pixel art "
                "empty background matching the dark-slate palette and lighting of the second reference image. "
                "Keep dark blue-slate carved stone flagstones, cavern walls, subterranean glowing turquoise oval moat, "
                "three carved stone bridges (south, west, east), central circular rune island, and the six glowing amethyst/cyan "
                "wall-hugging crystal clusters with floor bounce light. Keep interior floor completely EMPTY (no freestanding pillars, "
                "no central crystal spire, no braziers, no characters, no UI). Ultra-clean hard pixel clusters."
            ),
        })
    if preset == "area2-bg":
        jobs.append({
            "slotId": "area2-bg",
            "kind": "background",
            "outFile": "area2-bg-gemini.png",
            "rawFile": "area2-bg-gemini-raw.png",
            "aspectRatio": "16:9",
            "targetSize": (480, 270),
            "refPaths": [BLOCKOUT_DIR / "area2-blockout-960x540.png", STAGE_DIR / "area2" / "clean-bg.png"],
            "prompt": (
                "Repaint the exact 16:9 layout of the first blockout image into a crisp modern 16-bit JRPG pixel art "
                "empty forest waterfall background matching the palette and warm-sun/cool-indigo lighting of the second reference. "
                "Keep mossy cliff, roaring turquoise waterfall, plunge pool, stone arch bridge, dirt trails, and stone shrine circle. "
                "Keep terrain completely EMPTY of foreground trees, monolith, log, lantern, boulders, characters, or UI."
            ),
        })
    if preset in ("parts", "all"):
        part_defs = [
            (
                "part-tree-ne",
                (96, 112),
                STAGE_DIR / "area2" / "parts" / "tree-ne.png",
                "Generate ONE isolated top-down 3/4 16-bit JRPG pixel art ancient oak tree matching the reference style, on a PURE FLAT SOLID #FFFFFF WHITE BACKGROUND ONLY. Crisp dark-indigo 1px outline, layered emerald canopy, forked bark trunk, NO shadow, NO ground, NO border, NO text.",
            ),
            (
                "part-grand-crystal",
                (64, 64),
                STAGE_DIR / "area3" / "parts" / "grand-crystal.png",
                "Generate ONE isolated top-down 3/4 16-bit JRPG pixel art glowing faceted cyan mana crystal spire cluster matching the reference style, on a PURE FLAT SOLID #FFFFFF WHITE BACKGROUND ONLY. Hard crisp dark-slate pixel outline, NO hazy outer glow aura, NO floor, NO text.",
            ),
            (
                "part-pillar",
                (48, 72),
                STAGE_DIR / "area3" / "parts" / "pillar-nw.png",
                "Generate ONE isolated top-down 3/4 16-bit JRPG pixel art weathered dark-slate carved stone temple pillar with vertical glowing cyan rune slit matching the reference style, on a PURE FLAT SOLID #FFFFFF WHITE BACKGROUND ONLY. Hard crisp dark outline, NO shadow, NO floor, NO text.",
            ),
        ]
        for slot_id, tsize, ref_p, prompt in part_defs:
            jobs.append({
                "slotId": slot_id,
                "kind": "part",
                "outFile": f"{slot_id}-gemini.png",
                "rawFile": f"{slot_id}-gemini-raw.png",
                "aspectRatio": "1:1",
                "targetSize": tsize,
                "refPaths": [ref_p],
                "prompt": prompt,
            })
    return jobs


def refresh_manifest(provider_note: dict | None = None) -> dict:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    manifest_path = OUT_DIR / "rd-manifest.json"
    existing = {}
    if manifest_path.exists():
        try:
            existing = json.loads(manifest_path.read_text(encoding="utf-8"))
        except Exception:
            existing = {}

    provider_meta = existing.get("providerMeta") or {}
    if provider_note:
        provider_meta[provider_note["provider"]] = provider_note

    items = []
    for eid, kind, label, base_rel in SLOTS_SPEC:
        base_abs = (OUT_DIR / base_rel).resolve()
        providers_out = {}
        for pkey, suffix in PROVIDER_SUFFIX.items():
            cand = OUT_DIR / f"{eid}-{suffix}.png"
            if cand.exists():
                providers_out[pkey] = {
                    "url": cand.name,
                    "metrics": analyze_pixel_art(cand),
                }
            else:
                providers_out[pkey] = None

        # Backwards-compatible `rdUrl` / `rdMetrics` field points to RD if present
        rd_entry = providers_out.get("rd")
        items.append({
            "id": eid,
            "kind": kind,
            "label": label,
            "baselineUrl": base_rel,
            "baselineMetrics": analyze_pixel_art(base_abs),
            "rdUrl": rd_entry["url"] if rd_entry else None,
            "rdMetrics": rd_entry["metrics"] if rd_entry else None,
            "providers": providers_out,
        })

    manifest = {
        "updatedAt": datetime.now(timezone.utc).isoformat(),
        "model": existing.get("model") or "rd_core",
        "lastRunCostUsd": existing.get("lastRunCostUsd"),
        "remainingBalanceUsd": existing.get("remainingBalanceUsd"),
        "providerMeta": provider_meta,
        "items": items,
    }
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    return manifest


def main() -> int:
    parser = argparse.ArgumentParser(description="Adventure 5 — PixelLab (Free) & Google Gemini (PNG) Benchmark CLI")
    parser.add_argument("--provider", choices=["pixellab", "gemini"], required=True)
    parser.add_argument("--preset", choices=["parts", "area3-bg", "area2-bg", "all"], default="parts")
    parser.add_argument("--model", default="gemini-2.5-flash-image",
                        help="Gemini model ID (e.g. gemini-2.5-flash-image or gemini-3.1-flash-image-preview)")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--check-balance", action="store_true", help="PixelLab only: check free-tier remaining balance")
    parser.add_argument("--dry-run", action="store_true", help="Validate payloads & refresh manifest offline without API calls")
    args = parser.parse_args()

    OUT_DIR.mkdir(parents=True, exist_ok=True)

    if args.provider == "pixellab":
        if args.check_balance and not args.dry_run:
            token = load_env_value("PIXELLAB_API_TOKEN")
            if not token:
                print("ERROR: PIXELLAB_API_TOKEN is not set in environment or game5/.env.local", file=sys.stderr)
                return 2
            bal = http_json("GET", f"{PIXELLAB_BASE}/v2/balance", headers={"Authorization": f"Bearer {token}"})
            print("=== PixelLab Account Balance ===")
            print(json.dumps(bal, indent=2, ensure_ascii=False))
            return 0

        jobs = build_pixellab_jobs(args.preset, args.seed)
        if args.dry_run:
            print(f"[dry-run] PixelLab jobs ({len(jobs)}):")
            for j in jobs:
                sz = j["payload"]["image_size"]
                print(f"  - {j['slotId']:18s} {sz['width']:3d}x{sz['height']:3d} no_background={j['payload']['no_background']} -> {j['outFile']}")
            refresh_manifest()
            return 0

        token = load_env_value("PIXELLAB_API_TOKEN")
        if not token:
            print("ERROR: PIXELLAB_API_TOKEN is not set in environment or game5/.env.local", file=sys.stderr)
            print("  Get a free API token (no credit card, 40 fast gens) at https://www.pixellab.ai/", file=sys.stderr)
            return 2

        print(f"=== PixelLab PNG Benchmark ({len(jobs)} jobs) ===")
        for j in jobs:
            sz = j["payload"]["image_size"]
            print(f"  [{j['slotId']}] {sz['width']}x{sz['height']} no_background={j['payload']['no_background']}...", flush=True)
            png_bytes = run_pixellab_job(token, j["payload"])
            out_path = OUT_DIR / j["outFile"]
            out_path.write_bytes(png_bytes)
            m = analyze_pixel_art(out_path)
            print(
                f"    -> Saved {out_path.name} ({m['width']}x{m['height']}, colors={m['uniqueColors']}, "
                f"edgeWhite={m['edgeWhiteFringePx']}, enclosedWhite={m['enclosedWhiteLeakPx']}, crisp={m['latticeCrispnessPct']}%)"
            )

        refresh_manifest({"provider": "pixellab", "model": "pixflux", "updatedAt": datetime.now(timezone.utc).isoformat()})
        print("Done! Reload http://localhost:5177/rd-compare.html and select 'PixelLab PNG'!")
        return 0

    # Google Gemini REST API PNG provider
    jobs = build_gemini_jobs(args.preset)
    if args.dry_run:
        print(f"[dry-run] Google Gemini API PNG jobs (model={args.model}, count={len(jobs)}):")
        for j in jobs:
            refs = [p.name for p in j["refPaths"] if p.exists()]
            print(f"  - {j['slotId']:18s} ratio={j['aspectRatio']:4s} target={j['targetSize']} refs={refs} -> {j['outFile']}")
        refresh_manifest()
        return 0

    api_key = load_env_value("GEMINI_API_KEY")
    if not api_key:
        print("ERROR: GEMINI_API_KEY is not set in environment or game5/.env.local", file=sys.stderr)
        print("  Get a Gemini API key at https://aistudio.google.com/apikey", file=sys.stderr)
        return 2

    print(f"=== Google Gemini REST API PNG Benchmark (model={args.model}, jobs={len(jobs)}) ===")
    last_mime = "image/png"
    for j in jobs:
        print(f"  [{j['slotId']}] aspect={j['aspectRatio']} target={j['targetSize']}...", flush=True)
        img_bytes, mime = run_gemini_job(api_key, args.model, j["prompt"], j["refPaths"], j["aspectRatio"])
        last_mime = mime
        raw_path = OUT_DIR / j["rawFile"]
        raw_path.write_bytes(img_bytes)
        raw_im = Image.open(io.BytesIO(img_bytes))
        tw, th = j["targetSize"]

        if j["kind"] == "background":
            final_im = downsample_medoid_rgb(raw_im, tw, th, 0.75)
        else:
            final_im = extract_white_bg_clean_png(raw_im, tw, th)

        out_path = OUT_DIR / j["outFile"]
        final_im.save(out_path, format="PNG")
        m = analyze_pixel_art(out_path)
        print(
            f"    -> Raw mime={mime} ({raw_im.width}x{raw_im.height}) -> Saved {out_path.name} "
            f"({m['width']}x{m['height']}, colors={m['uniqueColors']}, edgeWhite={m['edgeWhiteFringePx']}, "
            f"enclosedWhite={m['enclosedWhiteLeakPx']}, crisp={m['latticeCrispnessPct']}%)"
        )

    refresh_manifest({
        "provider": "gemini",
        "model": args.model,
        "rawMimeType": last_mime,
        "updatedAt": datetime.now(timezone.utc).isoformat(),
    })
    print("Done! Reload http://localhost:5177/rd-compare.html and select 'Google Gemini PNG'!")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
