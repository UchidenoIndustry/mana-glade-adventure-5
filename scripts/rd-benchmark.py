#!/usr/bin/env python3
"""
Adventure 5 — Retro Diffusion v2 Lossless PNG Benchmark Runner (`rd-benchmark.py`)

Calls Retro Diffusion API v2 (`https://api.retrodiffusion.ai/v2/inferences`) to generate
true 1:1 native pixel-grid PNG backgrounds (480x270) and native transparent RGBA parts
(`remove_bg: true`), then computes objective pixel-art metrics vs our Nano Banana JPG-derived
baseline and writes `public/assets/rd-compare/rd-manifest.json` for `rd-compare.html`!

Zero third-party HTTP dependencies (uses Python stdlib `urllib.request` + `Pillow`).

Quick Start:
  1. cp game5/.env.local.example game5/.env.local  # and set RD_API_KEY=rdpk-...
  2. python3 game5/scripts/rd-benchmark.py --check-cost --preset all --model rd_core
  3. python3 game5/scripts/rd-benchmark.py --preset all --model rd_core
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
import uuid
from collections import deque
from datetime import datetime, timezone
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
STAGE_DIR = ROOT / "public" / "assets" / "stage"
BLOCKOUT_DIR = ROOT / "work" / "stage-blockouts"
OUT_DIR = ROOT / "public" / "assets" / "rd-compare"
API_BASE = "https://api.retrodiffusion.ai/v2"

MODEL_STYLES = {
    "rd_core": "rd_core__topdown",
    "rd_pro": "rd_pro__topdown",
    "rd_lite": "rd_lite__default",
}


def load_api_key() -> str:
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
                if val and val != "rdpk-YOUR_API_KEY_HERE":
                    return val
    return ""


def encode_image_rgb_b64(path: Path, resize_to: tuple[int, int] | None = None) -> str:
    im = Image.open(path).convert("RGB")
    if resize_to and im.size != resize_to:
        im = im.resize(resize_to, Image.Resampling.NEAREST)
    buf = io.BytesIO()
    im.save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode("ascii")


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


def run_rd_inference(api_key: str, payload: dict, poll_interval: float = 2.0, max_wait: int = 240) -> dict:
    headers = {
        "X-RD-Token": api_key,
        "Content-Type": "application/json",
    }
    if not payload.get("check_cost"):
        headers["Idempotency-Key"] = str(uuid.uuid4())
    res = http_json("POST", f"{API_BASE}/inferences", headers=headers, body=payload)

    # Dry-run cost check returns immediately
    if payload.get("check_cost"):
        return res

    # Synchronous response fallback (if API returns images right away)
    if res.get("base64_images"):
        return res

    # Standard v2 asynchronous task polling
    if res.get("status") == "accepted" and res.get("task_id"):
        task_id = res["task_id"]
        print(f"    -> Task accepted ({task_id}), polling...", flush=True)
        deadline = time.time() + max_wait
        poll_headers = {"X-RD-Token": api_key}
        while time.time() < deadline:
            time.sleep(poll_interval)
            td = http_json("GET", f"{API_BASE}/inferences/tasks/{task_id}", headers=poll_headers)
            st = td.get("status")
            if st == "succeeded":
                return td.get("result", td)
            if st in ("failed", "canceled", "cancelled"):
                err = td.get("error", {})
                raise RuntimeError(f"Task {task_id} failed: {err}")
        raise RuntimeError(f"Task {task_id} timed out after {max_wait}s")

    raise RuntimeError(f"Unexpected response from Retro Diffusion API: {res}")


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

            # Check white halo along outer/inner alpha boundary
            touches_alpha = any(
                nx < 0 or ny < 0 or nx >= w or ny >= h or px[nx, ny][3] <= 20
                for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1))
            )
            if touches_alpha and is_whitish(r, g, b, 210, 24):
                # Exclude bright glowing cores surrounded by bright neighbors
                n_lums = []
                for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                    nx, ny = x + dx, y + dy
                    if 0 <= nx < w and 0 <= ny < h and px[nx, ny][3] > 20:
                        nr, ng, nb, _ = px[nx, ny]
                        n_lums.append((2 * nr + 4 * ng + 3 * nb) / 9.0)
                if not n_lums or (sum(n_lums) / len(n_lums)) < 175:
                    edge_white_fringe += 1

            # Horizontal pixel-lattice crispness proxy (exact match or clean contrast step vs blurry micro-gradient)
            if x + 1 < w and px[x + 1, y][3] > 20:
                nr, ng, nb, _ = px[x + 1, y]
                diff = abs(r - nr) + abs(g - ng) + abs(b - nb)
                total_pairs += 1
                if diff == 0 or diff >= 24:
                    flat_or_crisp_pairs += 1

    # Detect enclosed pure-white background leaks framed by dark pixels (same metric as Stage 5 cleaner)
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


def build_jobs(preset: str, model: str, strength: float, seed: int, use_style_ref: bool, include_area2: bool) -> list[dict]:
    style = MODEL_STYLES[model]
    jobs: list[dict] = []

    want_area3_bg = preset in ("area3-bg", "all")
    want_area2_bg = preset == "area2-bg" or (preset == "all" and include_area2)
    want_parts = preset in ("parts", "all")

    if want_area3_bg:
        blockout = BLOCKOUT_DIR / "area3-blockout-960x540.png"
        style_ref = STAGE_DIR / "area3" / "clean-bg.png"
        payload = {
            "prompt": (
                "Top-down 3/4 oblique 16-bit JRPG pixel art dungeon floor and cavern walls, "
                "dark twilight blue-slate stone flagstones, subterranean glowing turquoise oval water moat "
                "crossed by three carved stone bridges (south, west, east) leading to a central circular stone rune island, "
                "six glowing amethyst and cyan crystal clusters embedded along the outer cavern walls casting colored light on stone, "
                "EMPTY walkable interior floor with NO freestanding pillars, NO central spire, NO braziers, NO characters, NO UI, "
                "crisp 1-pixel clusters, Sea of Stars / Seiken Densetsu 3 quality"
            ),
            "prompt_style": style,
            "width": 480,
            "height": 270,
            "num_images": 1,
            "seed": seed,
            "input_image": encode_image_rgb_b64(blockout, resize_to=(480, 270)),
            "strength": strength,
        }
        if use_style_ref and model in ("rd_core", "rd_pro") and style_ref.exists():
            payload["reference_images"] = [encode_image_rgb_b64(style_ref)]
        jobs.append({
            "id": "area3-bg",
            "kind": "background",
            "label": "③ 蒼晶の聖域 — 480×270 空背景 (暗所ダンジョン)",
            "outFile": "area3-bg-rd.png",
            "baselineFile": "../stage/area3/clean-bg.png",
            "payload": payload,
        })

    if want_area2_bg:
        blockout = BLOCKOUT_DIR / "area2-blockout-960x540.png"
        style_ref = STAGE_DIR / "area2" / "clean-bg.png"
        payload = {
            "prompt": (
                "Top-down 3/4 oblique 16-bit JRPG pixel art lush emerald forest clearing, "
                "mossy rocky north cliff wall with roaring turquoise-and-white waterfall pouring into a clear plunge pool, "
                "curved cobblestone stone arch bridge crossing the outflow stream to a glowing circular stone shrine pad, "
                "warm organic tan dirt trails winding across shaded emerald grass, "
                "EMPTY terrain with NO foreground trees, NO monolith, NO fallen log, NO lantern, NO characters, NO UI, "
                "crisp 1-pixel clusters, Sea of Stars / Minish Cap quality"
            ),
            "prompt_style": style,
            "width": 480,
            "height": 270,
            "num_images": 1,
            "seed": seed + 1,
            "input_image": encode_image_rgb_b64(blockout, resize_to=(480, 270)),
            "strength": strength,
        }
        if use_style_ref and model in ("rd_core", "rd_pro") and style_ref.exists():
            payload["reference_images"] = [encode_image_rgb_b64(style_ref)]
        jobs.append({
            "id": "area2-bg",
            "kind": "background",
            "label": "② 古木と滝の回廊 — 480×270 空背景 (密林＋滝)",
            "outFile": "area2-bg-rd.png",
            "baselineFile": "../stage/area2/clean-bg.png",
            "payload": payload,
        })

    if want_parts:
        part_defs = [
            (
                "part-tree-ne",
                "古大樹（枝すき間・透過テスト）",
                "part-tree-ne-rd.png",
                "../stage/area2/parts/tree-ne.png",
                96,
                112,
                (
                    "Single gnarled ancient fantasy oak tree sprite, top-down 3/4 RPG game prop, "
                    "layered sunlit emerald foliage canopy, dark brown forked branches and moss roots, "
                    "crisp dark-indigo 1px outline, warm upper-left lighting, NO ground shadow, isolated game asset"
                ),
                STAGE_DIR / "area2" / "parts" / "tree-ne.png",
            ),
            (
                "part-grand-crystal",
                "大マナ結晶尖塔（白ハイライト保護＆暗所エッジテスト）",
                "part-grand-crystal-rd.png",
                "../stage/area3/parts/grand-crystal.png",
                64,
                64,
                (
                    "Single tall faceted glowing cyan mana crystal spire cluster with two smaller side crystals, "
                    "top-down 3/4 RPG pixel art game prop, crisp icy-white specular edges, deep teal and violet inner facets, "
                    "hard dark-slate pixel outline, NO hazy outer glow aura, NO floor, isolated game asset"
                ),
                STAGE_DIR / "area3" / "parts" / "grand-crystal.png",
            ),
            (
                "part-pillar",
                "聖域の石柱（暗所石床 白縁ゼロテスト）",
                "part-pillar-rd.png",
                "../stage/area3/parts/pillar-nw.png",
                48,
                72,
                (
                    "Single weathered dark-slate carved stone temple pillar with stepped square capital, green moss accents, "
                    "and centered glowing vertical cyan rune slit, top-down 3/4 RPG pixel art game prop, "
                    "crisp dark chromatic outline, NO floor shadow, isolated game asset"
                ),
                STAGE_DIR / "area3" / "parts" / "pillar-nw.png",
            ),
        ]
        for idx, (jid, label, out_file, base_rel, w, h, prompt, ref_path) in enumerate(part_defs):
            payload = {
                "prompt": prompt,
                "prompt_style": style,
                "width": w,
                "height": h,
                "num_images": 1,
                "seed": seed + 10 + idx,
                "remove_bg": True,
            }
            if use_style_ref and model in ("rd_core", "rd_pro") and ref_path.exists():
                payload["reference_images"] = [encode_image_rgb_b64(ref_path)]
            jobs.append({
                "id": jid,
                "kind": "part",
                "label": label,
                "outFile": out_file,
                "baselineFile": base_rel,
                "payload": payload,
            })

    return jobs


def refresh_manifest(model: str | None = None, last_cost: float | None = None, remaining_balance: float | None = None) -> dict:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    manifest_path = OUT_DIR / "rd-manifest.json"
    existing = {}
    if manifest_path.exists():
        try:
            existing = json.loads(manifest_path.read_text(encoding="utf-8"))
        except Exception:
            existing = {}

    entries_spec = [
        ("area3-bg", "background", "③ 蒼晶の聖域 — 480×270 空背景", "../stage/area3/clean-bg.png", "area3-bg-rd.png"),
        ("area2-bg", "background", "② 古木と滝の回廊 — 480×270 空背景", "../stage/area2/clean-bg.png", "area2-bg-rd.png"),
        ("part-tree-ne", "part", "古大樹（枝すき間透過）", "../stage/area2/parts/tree-ne.png", "part-tree-ne-rd.png"),
        ("part-grand-crystal", "part", "大マナ結晶尖塔（白ハイライト＋暗所縁）", "../stage/area3/parts/grand-crystal.png", "part-grand-crystal-rd.png"),
        ("part-pillar", "part", "聖域の石柱（暗所石床フリンジ）", "../stage/area3/parts/pillar-nw.png", "part-pillar-rd.png"),
    ]

    provider_meta = existing.get("providerMeta") or {}
    provider_meta["rd"] = {
        "provider": "rd",
        "model": model or existing.get("model") or "rd_core",
        "rawMimeType": "image/png",
        "updatedAt": datetime.now(timezone.utc).isoformat(),
    }

    items = []
    for eid, kind, label, base_rel, rd_file in entries_spec:
        base_abs = (OUT_DIR / base_rel).resolve()
        providers_out = {}
        for pkey, suffix in (("pixellab", "pixellab"), ("gemini", "gemini"), ("rd", "rd")):
            cand = OUT_DIR / f"{eid}-{suffix}.png"
            if cand.exists():
                providers_out[pkey] = {
                    "url": cand.name,
                    "metrics": analyze_pixel_art(cand),
                }
            else:
                providers_out[pkey] = None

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
        "model": model or existing.get("model") or "rd_core",
        "lastRunCostUsd": last_cost if last_cost is not None else existing.get("lastRunCostUsd"),
        "remainingBalanceUsd": remaining_balance if remaining_balance is not None else existing.get("remainingBalanceUsd"),
        "providerMeta": provider_meta,
        "items": items,
    }
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    return manifest


def main() -> int:
    parser = argparse.ArgumentParser(description="Adventure 5 — Retro Diffusion v2 Lossless PNG Benchmark")
    parser.add_argument("--preset", choices=["all", "area3-bg", "area2-bg", "parts"], default="all")
    parser.add_argument("--model", choices=list(MODEL_STYLES.keys()), default="rd_core",
                        help="rd_core (~$0.10/img), rd_pro (~$0.18-$0.26/img), rd_lite (~$0.05/img)")
    parser.add_argument("--strength", type=float, default=0.78, help="Img2Img strength for blockout repaint (0.0-1.0)")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--use-style-ref", action="store_true",
                        help="Pass our current Adventure 5 assets as `reference_images` for style alignment")
    parser.add_argument("--include-area2", action="store_true",
                        help="When using --preset all, also generate area2-bg (adds 1 image)")
    parser.add_argument("--check-cost", action="store_true",
                        help="Query exact API cost for free (`check_cost: true`) without generating or billing")
    parser.add_argument("--dry-run", action="store_true",
                        help="Offline validation: build payloads & refresh baseline metrics without calling API")
    parser.add_argument("--analyze-only", action="store_true",
                        help="Only re-analyze existing PNG files and rebuild rd-manifest.json")
    args = parser.parse_args()

    OUT_DIR.mkdir(parents=True, exist_ok=True)

    if args.analyze_only:
        manifest = refresh_manifest(model=args.model)
        print(f"[analyze-only] Updated {OUT_DIR / 'rd-manifest.json'} ({len(manifest['items'])} comparison slots)")
        return 0

    jobs = build_jobs(
        preset=args.preset,
        model=args.model,
        strength=args.strength,
        seed=args.seed,
        use_style_ref=args.use_style_ref,
        include_area2=args.include_area2,
    )

    if args.dry_run:
        print(f"[dry-run] Prepared {len(jobs)} Retro Diffusion v2 jobs (model={args.model}, style={MODEL_STYLES[args.model]}):")
        for j in jobs:
            p = j["payload"]
            b64_len = len(p.get("input_image", ""))
            refs = len(p.get("reference_images", []))
            print(
                f"  - {j['id']:18s} {p['width']:3d}x{p['height']:3d} "
                f"remove_bg={str(p.get('remove_bg', False)):5s} "
                f"input_b64={b64_len:6d} refs={refs} -> {j['outFile']}"
            )
        manifest = refresh_manifest(model=args.model)
        print(f"[dry-run] Baseline metrics written to {OUT_DIR / 'rd-manifest.json'}")
        return 0

    api_key = load_api_key()
    if not api_key:
        print("ERROR: RD_API_KEY is not set.", file=sys.stderr)
        print("  1) Copy game5/.env.local.example -> game5/.env.local and paste your rdpk-... key", file=sys.stderr)
        print("  2) Or export RD_API_KEY='rdpk-...' in your shell", file=sys.stderr)
        return 2

    total_cost = 0.0
    last_balance = None

    mode_tag = "CHECK-COST (FREE)" if args.check_cost else "GENERATE PNG"
    print(f"=== Retro Diffusion v2 [{mode_tag}] model={args.model} ({MODEL_STYLES[args.model]}) jobs={len(jobs)} ===")

    for j in jobs:
        payload = dict(j["payload"])
        payload["check_cost"] = bool(args.check_cost)
        print(f"  [{j['id']}] {payload['width']}x{payload['height']} remove_bg={payload.get('remove_bg', False)}...", flush=True)
        res = run_rd_inference(api_key, payload)

        cost = float(res.get("balance_cost", res.get("credit_cost", 0.0)) or 0.0)
        rem = res.get("remaining_balance", res.get("remaining_credits"))
        total_cost += cost
        if rem is not None:
            last_balance = float(rem)

        if args.check_cost:
            print(f"    -> Estimated cost: ${cost:.4f} (remaining balance: {rem})")
            continue

        b64_imgs = res.get("base64_images", [])
        if not b64_imgs:
            raise RuntimeError(f"Job {j['id']} returned no base64_images: {res}")

        out_path = OUT_DIR / j["outFile"]
        out_path.write_bytes(base64.b64decode(b64_imgs[0]))
        metrics = analyze_pixel_art(out_path)
        print(
            f"    -> Saved {out_path.name} "
            f"({metrics['width']}x{metrics['height']}, colors={metrics['uniqueColors']}, "
            f"edgeWhite={metrics['edgeWhiteFringePx']}, enclosedWhite={metrics['enclosedWhiteLeakPx']}, "
            f"crisp={metrics['latticeCrispnessPct']}%, cost=${cost:.4f})"
        )

    print(f"=== Total {'estimated ' if args.check_cost else ''}cost: ${total_cost:.4f} | Remaining balance: {last_balance} ===")

    if not args.check_cost:
        refresh_manifest(model=args.model, last_cost=total_cost, remaining_balance=last_balance)
        print(f"Updated comparison manifest -> {OUT_DIR / 'rd-manifest.json'}")
        print("Open http://localhost:5177/rd-compare.html to inspect 1:1 pixel wipe & transparent PNG audit!")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
