#!/usr/bin/env node
/**
 * Adventure 5 Benchmark — Track 1 (Pure Code Extreme v2): Terrain & Landmark Props
 * Refined directly against Track 3 (AI Pinnacle Reference) empirical breakdown:
 *  - Smooth Catmull-Rom rounded sanctuary terrace with stacked warm rocky-earth cliff boulders, hanging lush grass curtains & mossy vines
 *  - Calm 60-30-10 emerald meadow with subtle low-contrast sun-dappled bands + rhythmic clover/tuft clusters
 *  - Sculpted scalloped dirt paths with soft warm sandy core & natural grass overhang (zero pepper noise!)
 *  - Brighter translucent turquoise-cerulean crystal stream & pond with submerged smooth stones, dark north bank cast shadow, roots, & lilypads
 *  - Strict Sel-Out + 1:1 pixel timber bridge + landmark props
 */
const fs = require('node:fs');
const path = require('node:path');
const { encodePng, makeCanvas, setPx } = require('./imagelib.cjs');

const ROOT = path.resolve(__dirname, '..');
const LAYOUT = JSON.parse(fs.readFileSync(path.join(ROOT, 'shared/scene-layout.json'), 'utf8'));
const PAL = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/palette.json'), 'utf8')).ramps;
const OUT = path.join(ROOT, 'public/assets/code');
fs.mkdirSync(OUT, { recursive: true });

const W = LAYOUT.width;
const H = LAYOUT.height;

function pxHash(x, y, seed = 0) {
  let h = Math.imul((x | 0) + seed * 37, 374761393) ^ Math.imul((y | 0) - seed * 17, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function vNoise(x, y, seed = 0) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = pxHash(ix, iy, seed);
  const b = pxHash(ix + 1, iy, seed);
  const c = pxHash(ix, iy + 1, seed);
  const d = pxHash(ix + 1, iy + 1, seed);
  return a + (b - a) * ux + (c + (d - c) * ux - (a + (b - a) * ux)) * uy;
}

function blendPx(img, x, y, rgb, alpha) {
  if (x < 0 || y < 0 || x >= img.w || y >= img.h) return;
  const i = (y * img.w + x) * 4;
  const sa = alpha;
  const da = img.px[i + 3] / 255;
  const oa = sa + da * (1 - sa);
  if (oa <= 0) return;
  img.px[i] = Math.round((rgb[0] * sa + img.px[i] * da * (1 - sa)) / oa);
  img.px[i + 1] = Math.round((rgb[1] * sa + img.px[i + 1] * da * (1 - sa)) / oa);
  img.px[i + 2] = Math.round((rgb[2] * sa + img.px[i + 2] * da * (1 - sa)) / oa);
  img.px[i + 3] = Math.round(oa * 255);
}

function catmullRom(pts, steps = 28, closed = false) {
  const out = [];
  const n = pts.length;
  const count = closed ? n : n - 1;
  for (let i = 0; i < count; i++) {
    const p0 = closed ? pts[(i - 1 + n) % n] : pts[Math.max(0, i - 1)];
    const p1 = pts[i % n];
    const p2 = pts[(i + 1) % n];
    const p3 = closed ? pts[(i + 2) % n] : pts[Math.min(n - 1, i + 2)];
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const t2 = t * t;
      const t3 = t2 * t;
      const x =
        0.5 *
        (2 * p1[0] +
          (-p0[0] + p2[0]) * t +
          (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
          (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
      const y =
        0.5 *
        (2 * p1[1] +
          (-p0[1] + p2[1]) * t +
          (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
          (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
      out.push([x, y]);
    }
  }
  if (!closed) out.push(pts[n - 1]);
  return out;
}

function distToPolyline(x, y, poly) {
  let minD = Infinity;
  let closestT = 0;
  let bestYDiff = 0;
  for (let i = 0; i < poly.length - 1; i++) {
    const ax = poly[i][0], ay = poly[i][1];
    const bx = poly[i + 1][0], by = poly[i + 1][1];
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy + 1e-9;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2));
    const px = ax + dx * t;
    const py = ay + dy * t;
    const d = Math.hypot(x - px, y - py);
    if (d < minD) {
      minD = d;
      closestT = (i + t) / (poly.length - 1);
      bestYDiff = y - py;
    }
  }
  return { dist: minD, t: closestT, dy: bestYDiff };
}

function pointInPoly(x, y, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0], yi = pts[i][1];
    const xj = pts[j][0], yj = pts[j][1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-9) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function applySelOut(img, litOutline, shadowOutline, lightDir = [-0.7, -0.7]) {
  const copy = new Uint8Array(img.px);
  const has = (x, y) => x >= 0 && y >= 0 && x < img.w && y < img.h && copy[(y * img.w + x) * 4 + 3] > 0;
  for (let y = 0; y < img.h; y++) {
    for (let x = 0; x < img.w; x++) {
      if (has(x, y)) continue;
      let nx = 0, ny = 0, count = 0;
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        if (has(x + dx, y + dy)) {
          nx -= dx;
          ny -= dy;
          count++;
        }
      }
      if (count === 0) continue;
      const dot = nx * lightDir[0] + ny * lightDir[1];
      if (dot > 0.35 && litOutline === null) continue;
      setPx(img, x, y, dot > 0.2 ? (litOutline || shadowOutline) : shadowOutline);
    }
  }
}

function drawGrassTuft(img, x, y, shadeIdx = 1, litIdx = 4) {
  setPx(img, x, y, PAL.meadow[shadeIdx]);
  setPx(img, x + 1, y, PAL.meadow[shadeIdx]);
  setPx(img, x - 1, y - 1, PAL.meadow[litIdx]);
  setPx(img, x + 1, y - 1, PAL.meadow[litIdx]);
  setPx(img, x + 2, y - 1, PAL.meadow[shadeIdx + 1]);
  setPx(img, x, y - 2, PAL.meadow[litIdx]);
}

function drawCloverPatch(img, x, y) {
  setPx(img, x, y, PAL.meadow[1]);
  setPx(img, x - 1, y, PAL.meadow[2]);
  setPx(img, x - 1, y - 1, PAL.meadow[4]);
  setPx(img, x + 1, y - 1, PAL.meadow[5]);
  setPx(img, x + 1, y, PAL.meadow[1]);
  setPx(img, x, y + 1, PAL.meadow[4]);
}

function drawTinyFlower(img, x, y, petalRgb) {
  setPx(img, x, y + 1, PAL.meadow[1]);
  setPx(img, x - 1, y + 1, PAL.meadow[2]);
  setPx(img, x + 1, y + 1, PAL.meadow[2]);
  setPx(img, x, y, petalRgb);
  setPx(img, x - 1, y, petalRgb);
  setPx(img, x, y - 1, petalRgb);
}

// ============================================================================
// 1. GROUND BASE (480x270) + WATER MASK (480x270)
// ============================================================================
function buildGroundAndWater() {
  const ground = makeCanvas(W, H);
  const waterMask = makeCanvas(W, H);

  const streamPoly = catmullRom(LAYOUT.stream.points, 24, false);
  const pathPolys = LAYOUT.paths.map((p) => catmullRom(p, 16, false));
  const hw = LAYOUT.stream.halfWidth;
  const bh = LAYOUT.stream.bankHeight;
  const pd = LAYOUT.pond;
  const pl = LAYOUT.plaza;

  const streamDist = new Float32Array(W * H);
  const pondNorm = new Float32Array(W * H);
  const isWater = new Uint8Array(W * H);

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const idx = y * W + x;
      const st = distToPolyline(x, y, streamPoly);
      const wobble = (vNoise(x * 0.075, y * 0.075, 3) - 0.5) * 2.6;
      const sEff = st.dist + wobble;
      streamDist[idx] = sEff;

      const pdx = (x - pd.cx) / pd.rx;
      const pdy = (y - pd.cy) / pd.ry;
      const pWobble = (vNoise(x * 0.08, y * 0.08, 11) - 0.5) * 0.10;
      const pn = Math.hypot(pdx, pdy) + pWobble;
      pondNorm[idx] = pn;

      if (sEff < hw || pn < 1.0) isWater[idx] = 1;
    }
  }

  // Pass A: Calm 60-30-10 Meadow Base — smooth soft broad bands (NO distracting dither checkerboard!)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const nBig = vNoise(x * 0.022, y * 0.022, 1);
      const nMed = vNoise(x * 0.055, y * 0.055, 5);
      const sunGrad = 1 - (x / W) * 0.36 - (y / H) * 0.44;
      const val = sunGrad * 0.48 + nBig * 0.38 + nMed * 0.14;
      let col;
      if (val > 0.66) col = PAL.meadow[4];
      else if (val > 0.39) col = PAL.meadow[3];
      else col = PAL.meadow[2];
      setPx(ground, x, y, col);
    }
  }

  // Pass B: Rhythmic Meadow Clovers, Grass Tufts & Sparse Tiny Wildflowers (exact Track 3 rhythm!)
  for (let gy = 8; gy < H - 5; gy += 12) {
    for (let gx = 8; gx < W - 5; gx += 14) {
      const h1 = pxHash(gx, gy, 21);
      const ox = gx + Math.floor((pxHash(gx, gy, 22) - 0.5) * 8);
      const oy = gy + Math.floor((pxHash(gx, gy, 23) - 0.5) * 7);
      if (ox < 3 || oy < 3 || ox >= W - 4 || oy >= H - 4) continue;
      if (isWater[oy * W + ox]) continue;
      if (h1 < 0.28) drawGrassTuft(ground, ox, oy, 1, 4);
      else if (h1 < 0.42) drawCloverPatch(ground, ox, oy);
      else if (h1 < 0.48) {
        const flowerCols = [PAL.gold[4], PAL.blossom[3], PAL.heroCloth[4]];
        drawTinyFlower(ground, ox, oy, flowerCols[Math.floor(pxHash(gx, gy, 29) * 3)]);
      }
    }
  }

  // Fallen blossom petals scattered gently beneath the east sakura tree!
  for (let i = 0; i < 24; i++) {
    const px = 382 + Math.floor(pxHash(i, 1, 31) * 84);
    const py = 104 + Math.floor(pxHash(i, 2, 32) * 38);
    if (px < W - 2 && py < H - 2 && !isWater[py * W + px]) {
      setPx(ground, px, py, i % 3 === 0 ? PAL.blossom[4] : PAL.blossom[3]);
      if (i % 2 === 0) setPx(ground, px + 1, py, PAL.blossom[2]);
    }
  }

  // Pass C: Organic Scalloped Dirt Paths (clean warm sandy core, soft earthy lip, scalloped grass overhang — ZERO speckle noise!)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (isWater[y * W + x]) continue;
      let minPD = Infinity;
      for (const poly of pathPolys) {
        const res = distToPolyline(x, y, poly);
        if (res.dist < minPD) minPD = res.dist;
      }
      // Smooth organic scalloped width modulation
      const scallop = (vNoise(x * 0.14, y * 0.14, 41) - 0.5) * 4.4 + Math.sin(x * 0.25 + y * 0.2) * 0.8;
      const d = minPD + scallop;
      if (d < 10.2) {
        const tex = vNoise(x * 0.16, y * 0.16, 47);
        if (d < 5.6) {
          setPx(ground, x, y, tex > 0.58 ? PAL.earth[4] : PAL.earth[3]);
        } else if (d < 8.6) {
          setPx(ground, x, y, tex > 0.45 ? PAL.earth[3] : PAL.earth[2]);
        } else {
          // Clean subtle darker earth edge (recessed slightly below meadow lip)
          setPx(ground, x, y, PAL.earth[1]);
        }
      }
    }
  }
  // Overhanging grass blades lapping naturally onto path border
  for (let y = 8; y < H - 5; y += 7) {
    for (let x = 8; x < W - 5; x += 8) {
      if (isWater[y * W + x]) continue;
      let minPD = Infinity;
      for (const poly of pathPolys) {
        const r = distToPolyline(x, y, poly);
        if (r.dist < minPD) minPD = r.dist;
      }
      if (minPD >= 8.2 && minPD <= 11.8 && pxHash(x, y, 59) < 0.46) {
        drawGrassTuft(ground, x, y, 1, 4);
      }
    }
  }

  // Pass D: Sunlit Ancient Flagstone Plaza
  for (let y = pl.cy - pl.ry - 3; y <= pl.cy + pl.ry + 3; y++) {
    for (let x = pl.cx - pl.rx - 3; x <= pl.cx + pl.rx + 3; x++) {
      const dx = (x - pl.cx) / pl.rx;
      const dy = (y - pl.cy) / pl.ry;
      const r = Math.hypot(dx, dy) + (vNoise(x * 0.20, y * 0.20, 61) - 0.5) * 0.05;
      if (r > 1.03) continue;
      if (r > 0.94) {
        setPx(ground, x, y, dx + dy < 0 ? PAL.stone[3] : PAL.stone[1]);
        continue;
      }
      const ang = Math.atan2(dy, dx);
      const ring = r < 0.44 ? 0 : r < 0.72 ? 1 : 2;
      const segs = ring === 0 ? 6 : ring === 1 ? 12 : 18;
      const segAngle = ((ang + Math.PI) / (Math.PI * 2)) * segs + ring * 0.5;
      const segIdx = Math.floor(segAngle);
      const segFrac = segAngle - segIdx;
      const ringDist = ring === 0 ? r / 0.44 : ring === 1 ? (r - 0.44) / 0.28 : (r - 0.72) / 0.23;

      if (r > 0.43 && r < 0.51) {
        setPx(ground, x, y, Math.abs(r - 0.47) < 0.022 ? PAL.mana[3] : PAL.mana[2]);
        continue;
      }
      const isSeam = segFrac < 0.075 || ringDist < 0.085;
      if (isSeam) {
        setPx(ground, x, y, vNoise(x * 0.18, y * 0.18, 67) > 0.68 && r > 0.56 ? PAL.meadow[2] : PAL.stone[1]);
      } else {
        const tileHash = pxHash(segIdx + ring * 31, ring, 71);
        if (ringDist < 0.19 && dy < 0.35) setPx(ground, x, y, PAL.stone[5]);
        else if (ringDist > 0.89 && dy > -0.3) setPx(ground, x, y, PAL.stone[2]);
        else setPx(ground, x, y, tileHash > 0.56 ? PAL.stone[4] : PAL.stone[3]);
      }
    }
  }

  // Pass E: Crystal Stream & Pond Cove (Sculpted North Bank + Exposed Roots + Clear Turquoise Water + Submerged River Stones!)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const idx = y * W + x;
      if (isWater[idx]) continue;
      let distToWaterSouth = 0;
      for (let d = 1; d <= bh + 2; d++) {
        if (y + d < H && isWater[(y + d) * W + x]) {
          distToWaterSouth = d;
          break;
        }
      }
      if (distToWaterSouth > 0 && distToWaterSouth <= bh + 1) {
        const overhang = 1 + Math.floor(vNoise(x * 0.35, 0, 87) * 2.2);
        const h = pxHash(x, y, 83);
        const streak = vNoise(x * 0.28, y * 0.22, 85);
        if (distToWaterSouth > bh + 1 - overhang) {
          // Lush overhanging grass fringe curving over north edge!
          setPx(ground, x, y, distToWaterSouth === bh + 1 ? PAL.meadow[5] : PAL.meadow[2]);
        } else if (distToWaterSouth === 1) {
          setPx(ground, x, y, PAL.bark[0]); // wet waterline
        } else {
          // Sculpted earth bank with small roots & stones
          if (h > 0.87) setPx(ground, x, y, PAL.stone[3]);
          else setPx(ground, x, y, streak > 0.52 ? PAL.earth[1] : PAL.bark[1]);
        }
      }
    }
  }

  // Bright, translucent turquoise-cerulean water surface (inspired directly by Track 3!)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const idx = y * W + x;
      if (!isWater[idx]) continue;
      setPx(waterMask, x, y, [255, 255, 255]);

      let northDist = 99;
      for (let d = 1; d <= 7; d++) {
        if (y - d >= 0 && !isWater[(y - d) * W + x]) { northDist = d; break; }
      }
      let southDist = 99;
      for (let d = 1; d <= 5; d++) {
        if (y + d < H && !isWater[(y + d) * W + x]) { southDist = d; break; }
      }

      const sDepth = Math.max(0, (hw - streamDist[idx]) / hw);
      const pDepth = Math.max(0, 1.0 - pondNorm[idx]);
      const depth = Math.max(sDepth, pDepth * 1.08);

      // Keep stream luminous & clear (#4eb1bd -> #328aa1 -> #246685), only deepest pond core goes water[0]
      let col;
      if (pDepth > 0.52) col = PAL.water[0];
      else if (depth > 0.58) col = PAL.water[1];
      else if (depth > 0.22) col = PAL.water[2];
      else col = PAL.water[3];

      // North-bank cast shadow onto water
      if (northDist === 1) col = PAL.water[0];
      else if (northDist === 2) col = PAL.water[0];
      else if (northDist === 3) col = PAL.water[1];

      // Crisp shoreline foam catching gently along north edge
      if (northDist === 2 && vNoise(x * 0.22, y * 0.2, 101) > 0.68) col = PAL.water[5];

      // South overhanging grass tuft blades
      if (southDist <= 2) {
        const tuft = vNoise(x * 0.36, 0, 105);
        if (southDist === 1 && tuft > 0.35) col = PAL.meadow[1];
        else if (southDist === 2 && tuft > 0.72) col = PAL.meadow[2];
        else col = PAL.water[4];
      }
      setPx(ground, x, y, col);
    }
  }

  // Smooth submerged river & pond pebbles (2-tone blue-tinted ellipses, exact Track 3 charm!)
  const submergedStones = [
    // Stream
    [28, 160, 4, 2], [68, 158, 3, 2], [136, 174, 5, 3], [164, 168, 4, 2],
    [182, 162, 3, 2], [292, 152, 4, 2], [322, 158, 5, 3], [356, 160, 3, 2],
    [418, 160, 4, 2], [452, 154, 3, 2],
    // Pond
    [66, 212, 5, 3], [78, 224, 6, 3], [96, 226, 5, 3], [88, 214, 4, 2],
    [60, 226, 4, 2], [104, 218, 4, 2],
  ];
  for (const [sx, sy, rx, ry] of submergedStones) {
    for (let dy = -ry; dy <= ry; dy++) {
      for (let dx = -rx; dx <= rx; dx++) {
        if ((dx * dx) / (rx * rx) + (dy * dy) / (ry * ry) <= 1.0) {
          const px = sx + dx, py = sy + dy;
          if (px >= 0 && px < W && py >= 0 && py < H && isWater[py * W + px]) {
            setPx(ground, px, py, dy < 0 ? PAL.water[3] : PAL.water[1]);
          }
        }
      }
    }
  }

  // Water lilies in quiet pond
  for (const [lx, ly, hasFlower] of [[54, 226, true], [64, 233, false], [104, 212, true], [112, 223, false]]) {
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        if ((dx * dx) / 16 + (dy * dy) / 7 <= 1.0 && !(dx > 1 && Math.abs(dy) <= 1)) {
          setPx(ground, lx + dx, ly + dy + 1, PAL.water[0]);
          setPx(ground, lx + dx, ly + dy, dy < 0 ? PAL.foliage[4] : PAL.foliage[2]);
        }
      }
    }
    if (hasFlower) {
      setPx(ground, lx - 1, ly - 1, PAL.blossom[3]);
      setPx(ground, lx + 1, ly - 1, PAL.blossom[3]);
      setPx(ground, lx, ly - 2, PAL.blossom[4]);
      setPx(ground, lx, ly - 1, PAL.gold[3]);
    }
  }

  fs.writeFileSync(path.join(OUT, 'ground-base.png'), encodePng(ground));
  fs.writeFileSync(path.join(OUT, 'water-mask.png'), encodePng(waterMask));
}

// ============================================================================
// 2. TERRACE OVERLAY (480x270) — Smooth Rounded Hill + Warm Stacked Earthen Cliff Boulders + Lush Grass Lip + Ivy
// ============================================================================
function buildTerraceOverlay() {
  const img = makeCanvas(W, H);
  const ter = LAYOUT.terrace;
  const smoothPts = catmullRom(ter.points, 8, true);
  const ch = ter.cliffHeight;
  const st = ter.stairs;
  const al = ter.altar;

  const isTop = new Uint8Array(W * H);
  const botEdgeY = new Int16Array(W).fill(-1);

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (pointInPoly(x, y, smoothPts)) {
        isTop[y * W + x] = 1;
        botEdgeY[x] = y;
      }
    }
  }

  // A. Sculpted Rounded Stacked-Boulder Cliff Wall (warm ochre-clay rocks on sunlit left -> cool umber-slate on right!)
  // Pre-seed organic boulder centers along the cliff belt!
  const boulders = [];
  for (let bx = 172; bx <= 364; bx += 9) {
    const by = botEdgeY[bx];
    if (by < 0) continue;
    for (let row = 0; row < 3; row++) {
      const rx = 5.0 + pxHash(bx, row, 121) * 3.0;
      const ry = 4.0 + pxHash(bx, row, 122) * 2.2;
      const cx = bx + (row % 2) * 4 + (pxHash(bx, row, 123) - 0.5) * 3;
      const cy = by + 5 + row * 6.5 + (pxHash(bx, row, 124) - 0.5) * 2;
      boulders.push({ cx, cy, rx, ry, seed: bx * 7 + row });
    }
  }

  // Base cliff fill + cast shadow under foot
  for (let x = 0; x < W; x++) {
    const by = botEdgeY[x];
    if (by < 0) continue;
    for (let s = 1; s <= 6; s++) {
      if (by + ch + s < H) blendPx(img, x + 3, by + ch + s, PAL.ink[0], (7 - s) * 0.065);
    }
    for (let dy = 0; dy <= ch; dy++) {
      const y = by + dy;
      if (y < H) setPx(img, x, y, PAL.bark[0]);
    }
  }

  // Paint rounded faceted warm earthen-stone cliff boulders!
  for (const b of boulders) {
    const rightShade = (b.cx - 268) / 96;
    for (let y = Math.floor(b.cy - b.ry); y <= Math.ceil(b.cy + b.ry); y++) {
      for (let x = Math.floor(b.cx - b.rx); x <= Math.ceil(b.cx + b.rx); x++) {
        if (x < 0 || x >= W || y < 0 || y >= H) continue;
        const by = botEdgeY[x];
        if (by < 0 || y < by + 1 || y > by + ch) continue;
        const dx = (x - b.cx) / b.rx;
        const dy = (y - b.cy) / b.ry;
        const d = Math.hypot(dx, dy);
        if (d > 0.96) continue;
        const lit = -dx * 0.45 - dy * 0.72 - rightShade * 0.45;
        let col;
        if (d > 0.84) col = PAL.bark[0];
        else if (lit > 0.48) col = PAL.earth[3];
        else if (lit > 0.12) col = PAL.earth[2];
        else if (lit > -0.24) col = PAL.bark[2];
        else col = PAL.bark[1];
        setPx(img, x, y, col);
      }
    }
  }

  // Lush overhanging grass fringe curtain + mossy cliff vines!
  for (let x = 0; x < W; x++) {
    const by = botEdgeY[x];
    if (by < 0) continue;
    const rightShade = (x - 268) / 96;
    const hangLen = 3 + Math.round((Math.sin(x * 0.35) * 0.5 + 0.5) * 3 + vNoise(x * 0.25, 0, 129) * 2);
    for (let dy = 0; dy < hangLen; dy++) {
      const y = by + dy;
      if (dy === 0) setPx(img, x, y, rightShade < 0.3 ? PAL.meadow[5] : PAL.meadow[3]);
      else if (dy === hangLen - 1) setPx(img, x, y, PAL.foliage[0]);
      else if (dy === hangLen - 2) setPx(img, x, y, PAL.foliage[2]);
      else setPx(img, x, y, rightShade < 0.25 ? PAL.meadow[4] : PAL.foliage[3]);
    }
    if (x > 246 && x < 344 && x % 19 === 0) {
      const vineLen = 9 + Math.floor(pxHash(x, 0, 131) * 10);
      for (let vy = 2; vy < vineLen; vy++) {
        const vx = x + Math.round(Math.sin(vy * 0.6 + x) * 1.4);
        setPx(img, vx, by + vy, vy % 3 === 0 ? PAL.foliage[5] : PAL.foliage[3]);
        if (vy % 2 === 0) setPx(img, vx + 1, by + vy, PAL.foliage[1]);
      }
    }
  }

  // B. Elevated Terrace Meadow Top (warm sunlit grass + Sel-Out edge + dirt path from top of stairs to altar!)
  const terracePath = catmullRom([[st.x, st.yTop + 2], [st.x + 6, 76], [238, 68]], 14, false);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!isTop[y * W + x]) continue;
      const n = vNoise(x * 0.045, y * 0.045, 137);
      const isNorthRim = y > 0 && !isTop[(y - 1) * W + x];
      const isLeftRim = x > 0 && !isTop[y * W + (x - 1)];
      const isRightRim = x < W - 1 && !isTop[y * W + (x + 1)];
      const pd = distToPolyline(x, y, terracePath).dist + (vNoise(x * 0.2, y * 0.2, 138) - 0.5) * 3.0;
      if (isNorthRim || isLeftRim) {
        setPx(img, x, y, PAL.meadow[5]);
      } else if (isRightRim) {
        setPx(img, x, y, PAL.foliage[2]);
      } else if (pd < 9.5) {
        setPx(img, x, y, pd < 5.5 ? PAL.earth[4] : pd < 8.2 ? PAL.earth[3] : PAL.earth[2]);
      } else {
        setPx(img, x, y, n > 0.52 ? PAL.meadow[4] : PAL.meadow[3]);
      }
    }
  }

  for (let gy = 40; gy < 90; gy += 11) {
    for (let gx = 182; gx < 354; gx += 14) {
      if (isTop[gy * W + gx] && pxHash(gx, gy, 139) < 0.36) drawGrassTuft(img, gx, gy, 2, 5);
    }
  }

  // C. Ancient Sanctuary Altar Circle
  for (let y = al.cy - al.ry - 2; y <= al.cy + al.ry + 2; y++) {
    for (let x = al.cx - al.rx - 2; x <= al.cx + al.rx + 2; x++) {
      const dx = (x - al.cx) / al.rx;
      const dy = (y - al.cy) / al.ry;
      const r = Math.hypot(dx, dy);
      if (r > 1.04) continue;
      if (r > 0.94) { setPx(img, x, y, dy < 0 ? PAL.stone[5] : PAL.stone[1]); continue; }
      if (r > 0.66 && r < 0.78) {
        setPx(img, x, y, Math.abs(r - 0.72) < 0.03 ? PAL.mana[3] : PAL.mana[1]);
        continue;
      }
      const ang = Math.atan2(dy, dx);
      const seam = Math.abs(((ang + Math.PI) / (Math.PI * 2)) * 12 % 1) < 0.09 || Math.abs(r - 0.42) < 0.04;
      setPx(img, x, y, seam ? PAL.stone[1] : dy < 0.1 ? PAL.stone[4] : PAL.stone[3]);
    }
  }

  // D. Beveled Carved Stone Staircase
  const sx0 = Math.round(st.x - st.width / 2);
  const sx1 = Math.round(st.x + st.width / 2);
  const stepsCount = 6;
  const stepH = (st.yBottom - st.yTop) / stepsCount;
  for (let y = st.yTop - 2; y <= st.yBottom; y++) {
    for (let dx = -3; dx <= 0; dx++) setPx(img, sx0 + dx, y, dx === -3 ? PAL.stone[1] : dx === -2 ? PAL.stone[4] : PAL.stone[3]);
    for (let dx = 0; dx <= 3; dx++) setPx(img, sx1 + dx, y, dx === 3 ? PAL.stone[0] : dx === 2 ? PAL.stone[1] : PAL.stone[2]);
  }
  for (let y = st.yTop; y <= st.yBottom; y++) {
    const localY = (y - st.yTop) % stepH;
    const stepIdx = Math.floor((y - st.yTop) / stepH);
    for (let x = sx0 + 1; x <= sx1 - 1; x++) {
      const crack = (x + stepIdx * 7) % 13 === 0;
      if (localY < 1.2) setPx(img, x, y, PAL.stone[5]);
      else if (localY > stepH - 1.4) setPx(img, x, y, PAL.stone[1]);
      else if (crack) setPx(img, x, y, pxHash(x, y, 149) > 0.5 ? PAL.meadow[2] : PAL.stone[1]);
      else setPx(img, x, y, Math.abs(x - st.x) < 7 ? PAL.stone[4] : PAL.stone[3]);
    }
  }

  fs.writeFileSync(path.join(OUT, 'terrace-overlay.png'), encodePng(img));
}

// ============================================================================
// 3. LANDMARK & PROP SPRITES (Pure Code Extreme)
// ============================================================================
function drawLeafCluster(img, cx, cy, rx, ry, ramp, tierBias, seed) {
  for (let y = Math.floor(cy - ry - 3); y <= Math.ceil(cy + ry + 3); y++) {
    for (let x = Math.floor(cx - rx - 3); x <= Math.ceil(cx + rx + 3); x++) {
      const dx = (x - cx) / rx;
      const dy = (y - cy) / ry;
      const ang = Math.atan2(dy, dx);
      const scallop = Math.sin(ang * 7 + seed) * 0.11 + Math.cos(ang * 11 - seed * 1.7) * 0.07;
      const d = Math.hypot(dx, dy) + scallop;
      if (d > 1.0) continue;

      const light = (-dx * 0.58 - dy * 0.72) * 0.55 + tierBias;
      const leafTex = vNoise(x * 0.36, y * 0.36, seed) * 0.44;
      const val = light + leafTex;
      let idx;
      if (dy > 0.64 && d > 0.68) idx = Math.max(0, Math.min(2, Math.floor((tierBias + 0.5) * 2)));
      else if (val > 0.86) idx = ramp.length - 1;
      else if (val > 0.66) idx = ramp.length - 2;
      else if (val > 0.44) idx = ramp.length - 3;
      else if (val > 0.22) idx = Math.max(0, ramp.length - 4);
      else if (val > 0.02) idx = Math.max(0, ramp.length - 5);
      else idx = 0;

      setPx(img, x, y, ramp[Math.min(ramp.length - 1, Math.max(0, idx))]);
    }
  }
}

function buildAncientTree() {
  const w = 128, h = 136;
  const img = makeCanvas(w, h);
  const cx = 64, base = 128;

  for (let y = base - 58; y <= base + 3; y++) {
    const t = (y - (base - 58)) / 61;
    const flare = t > 0.65 ? Math.pow((t - 0.65) / 0.35, 1.7) * 19 : 0;
    const halfW = 10 + t * 4 + flare;
    const sway = Math.sin(t * 3.1) * 2.2;
    for (let x = Math.floor(cx - halfW - 4); x <= Math.ceil(cx + halfW + 4); x++) {
      const dx = x - (cx + sway);
      if (t > 0.84 && Math.cos((dx / halfW) * Math.PI * 2.4) < -0.35 && t > 0.9) continue;
      if (Math.abs(dx) > halfW) continue;
      const nx = dx / (halfW + 1e-6);
      const groove = Math.sin(dx * 0.78 + Math.sin(y * 0.14) * 1.4);
      const lit = -nx * 0.65 + groove * 0.25;
      let bi = lit > 0.55 ? 4 : lit > 0.2 ? 3 : lit > -0.18 ? 2 : lit > -0.52 ? 1 : 0;
      if (t < 0.28) bi = Math.max(0, bi - 2);
      else if (t < 0.42) bi = Math.max(0, bi - 1);
      setPx(img, x, y, PAL.bark[bi]);
      if (t > 0.68 && nx < -0.15 && vNoise(x * 0.3, y * 0.3, 201) > 0.6) {
        setPx(img, x, y, nx < -0.45 ? PAL.foliage[5] : PAL.foliage[3]);
      }
    }
  }

  const clusters = [
    [cx - 34, base - 58, 25, 19, -0.28, 11],
    [cx + 30, base - 56, 26, 19, -0.38, 13],
    [cx + 2, base - 54, 24, 17, -0.30, 17],
    [cx - 38, base - 74, 22, 18, 0.05, 19],
    [cx + 32, base - 72, 23, 18, -0.08, 23],
    [cx - 12, base - 68, 26, 20, 0.12, 29],
    [cx + 16, base - 68, 24, 19, -0.02, 31],
    [cx - 26, base - 90, 24, 18, 0.30, 37],
    [cx + 14, base - 88, 24, 18, 0.16, 41],
    [cx - 4, base - 96, 26, 19, 0.38, 43],
    [cx - 18, base - 106, 19, 14, 0.52, 47],
    [cx + 8, base - 106, 17, 13, 0.38, 53],
    [cx - 10, base - 114, 13, 9, 0.62, 59],
  ];
  for (const [x, y, rx, ry, bias, seed] of clusters) {
    drawLeafCluster(img, x, y, rx, ry, PAL.foliage, bias, seed);
  }
  applySelOut(img, null, PAL.foliage[0]);
  fs.writeFileSync(path.join(OUT, 'ancient-tree.png'), encodePng(img));
}

function buildBlossomTree() {
  const w = 104, h = 112;
  const img = makeCanvas(w, h);
  const cx = 52, base = 104;
  for (let y = base - 44; y <= base + 2; y++) {
    const t = (y - (base - 44)) / 46;
    const lean = (1 - t) * -4;
    const hw = 6 + t * 4 + (t > 0.78 ? (t - 0.78) * 24 : 0);
    for (let x = Math.floor(cx + lean - hw); x <= Math.ceil(cx + lean + hw); x++) {
      const nx = (x - (cx + lean)) / (hw + 0.01);
      setPx(img, x, y, PAL.bark[t < 0.25 ? 0 : nx < -0.25 ? 3 : nx < 0.25 ? 2 : 1]);
    }
  }
  const blossomRamp = PAL.blossom;
  for (const [x, y, rx, ry, bias, seed] of [
    [cx - 24, base - 50, 20, 15, -0.22, 61],
    [cx + 22, base - 48, 20, 15, -0.34, 67],
    [cx, base - 48, 20, 14, -0.18, 71],
    [cx - 18, base - 66, 21, 16, 0.14, 73],
    [cx + 16, base - 64, 20, 16, 0.02, 79],
    [cx - 2, base - 76, 22, 16, 0.34, 83],
    [cx - 10, base - 84, 14, 10, 0.56, 89],
  ]) {
    drawLeafCluster(img, x, y, rx, ry, blossomRamp, bias, seed);
  }
  applySelOut(img, null, PAL.blossom[0]);
  fs.writeFileSync(path.join(OUT, 'blossom-tree.png'), encodePng(img));
}

function buildSapling() {
  const w = 44, h = 56;
  const img = makeCanvas(w, h);
  const cx = 22, base = 50;
  for (let y = base - 22; y <= base; y++) {
    const t = (y - (base - 22)) / 22;
    const hw = 2 + t * 2;
    for (let x = Math.floor(cx - hw); x <= Math.ceil(cx + hw); x++) setPx(img, x, y, x < cx ? PAL.bark[3] : PAL.bark[1]);
  }
  drawLeafCluster(img, cx - 7, base - 26, 10, 8, PAL.foliage, -0.12, 91);
  drawLeafCluster(img, cx + 7, base - 25, 10, 8, PAL.foliage, -0.22, 93);
  drawLeafCluster(img, cx - 1, base - 35, 12, 9, PAL.foliage, 0.28, 95);
  applySelOut(img, null, PAL.foliage[0]);
  fs.writeFileSync(path.join(OUT, 'sapling.png'), encodePng(img));
}

function buildRuinArch() {
  const w = 96, h = 58;
  const img = makeCanvas(w, h);
  const drawCarvedBlock = (x0, y0, bw, bh, seed) => {
    for (let y = y0; y < y0 + bh; y++) {
      for (let x = x0; x < x0 + bw; x++) {
        const isTop = y === y0, isLeft = x === x0, isBot = y === y0 + bh - 1, isRight = x === x0 + bw - 1;
        if ((isTop || isBot) && (isLeft || isRight) && pxHash(x, y, seed) > 0.45) continue;
        let col = PAL.stone[3];
        if (isTop || isLeft) col = PAL.stone[5];
        else if (isBot || isRight) col = PAL.stone[1];
        else if (vNoise(x * 0.3, y * 0.3, seed) > 0.65) col = PAL.stone[4];
        else if (vNoise(x * 0.3, y * 0.3, seed + 5) < 0.28) col = PAL.stone[2];
        setPx(img, x, y, col);
      }
    }
  };
  for (let i = 0; i < 4; i++) {
    drawCarvedBlock(12, 18 + i * 8, 16, 8, 300 + i);
    drawCarvedBlock(68, 18 + i * 8, 16, 8, 310 + i);
  }
  drawCarvedBlock(8, 49, 24, 7, 320);
  drawCarvedBlock(64, 49, 24, 7, 321);
  drawCarvedBlock(6, 9, 28, 10, 322);
  drawCarvedBlock(34, 8, 28, 11, 323);
  drawCarvedBlock(62, 9, 28, 10, 324);
  drawCarvedBlock(18, 4, 24, 6, 325);
  drawCarvedBlock(54, 5, 22, 5, 326);
  for (let dy = -5; dy <= 5; dy++) {
    for (let dx = -5; dx <= 5; dx++) {
      const m = Math.abs(dx) + Math.abs(dy);
      if (m <= 5) setPx(img, 48 + dx, 14 + dy, m <= 1 ? PAL.mana[4] : m <= 2 ? PAL.mana[3] : m <= 4 ? PAL.mana[2] : PAL.mana[0]);
    }
  }
  drawLeafCluster(img, 20, 8, 11, 4, PAL.foliage, 0.25, 330);
  drawLeafCluster(img, 74, 9, 10, 4, PAL.foliage, 0.10, 331);
  for (const [vx, vy, vl] of [[18, 12, 18], [24, 12, 12], [72, 13, 17], [78, 12, 11]]) {
    for (let i = 0; i < vl; i++) {
      const x = vx + Math.round(Math.sin(i * 0.55) * 1.1);
      setPx(img, x, vy + i, i % 3 === 0 ? PAL.foliage[5] : PAL.foliage[3]);
      if (i % 2 === 1) setPx(img, x + 1, vy + i, PAL.foliage[1]);
    }
  }
  applySelOut(img, PAL.stone[2], PAL.stone[0]);
  fs.writeFileSync(path.join(OUT, 'ruin-arch.png'), encodePng(img));
}

function buildRuinPillar() {
  const w = 28, h = 48;
  const img = makeCanvas(w, h);
  for (let y = 10; y < 44; y++) {
    for (let x = 6; x < 22; x++) {
      if (y < 14 && x > 14 + (y - 10) * 1.5) continue;
      const flute = x === 9 || x === 14 || x === 18;
      setPx(img, x, y, y === 43 ? PAL.stone[0] : flute ? PAL.stone[1] : x < 12 ? PAL.stone[4] : PAL.stone[2]);
    }
  }
  for (let y = 39; y <= 44; y++) for (let x = 4; x < 24; x++) setPx(img, x, y, y === 39 ? PAL.stone[5] : x < 12 ? PAL.stone[3] : PAL.stone[1]);
  for (let y = 22; y <= 28; y++) {
    setPx(img, 13, y, PAL.mana[2]);
    setPx(img, 14, y, y > 23 && y < 27 ? PAL.mana[4] : PAL.mana[3]);
  }
  drawLeafCluster(img, 11, 11, 7, 4, PAL.foliage, 0.3, 340);
  applySelOut(img, null, PAL.stone[0]);
  fs.writeFileSync(path.join(OUT, 'ruin-pillar.png'), encodePng(img));
}

function buildFallenLog() {
  const w = 52, h = 24;
  const img = makeCanvas(w, h);
  for (let y = 8; y <= 19; y++) {
    for (let x = 4; x <= 46; x++) {
      const dy = (y - 13.5) / 5.5;
      if (Math.abs(dy) > 0.92 + Math.sin(x * 0.25) * 0.08) continue;
      if (x > 42 && Math.hypot((x - 43) / 3.5, dy) > 1.0) continue;
      if (x < 8 && Math.hypot((x - 7) / 3.5, dy) > 1.0) continue;
      if (x >= 41) {
        const r = Math.hypot((x - 43) / 3.2, dy);
        setPx(img, x, y, r < 0.45 ? PAL.bark[0] : r < 0.78 ? PAL.bark[4] : PAL.bark[2]);
      } else {
        const ridge = Math.sin(y * 1.4 + Math.sin(x * 0.2) * 1.2);
        const bi = dy < -0.35 ? 4 : dy < 0.15 ? (ridge > 0 ? 3 : 2) : dy < 0.6 ? 1 : 0;
        setPx(img, x, y, PAL.bark[bi]);
      }
    }
  }
  drawLeafCluster(img, 18, 9, 9, 3, PAL.foliage, 0.32, 350);
  setPx(img, 29, 8, PAL.earth[4]); setPx(img, 29, 7, PAL.crimson[2]); setPx(img, 28, 7, PAL.crimson[3]); setPx(img, 30, 7, PAL.crimson[1]);
  setPx(img, 33, 9, PAL.earth[4]); setPx(img, 33, 8, PAL.gold[3]); setPx(img, 32, 8, PAL.gold[4]);
  applySelOut(img, null, PAL.bark[0]);
  fs.writeFileSync(path.join(OUT, 'fallen-log.png'), encodePng(img));
}

function buildMossBoulder() {
  const w = 32, h = 26;
  const img = makeCanvas(w, h);
  const poly = [[5, 21], [3, 14], [9, 7], [19, 5], [27, 11], [29, 19], [23, 22], [11, 23]];
  for (let y = 4; y < 24; y++) {
    for (let x = 2; x < 30; x++) {
      if (!pointInPoly(x, y, poly)) continue;
      const col = y < 12 ? (x < 18 ? PAL.stone[5] : PAL.stone[4]) : x < 16 && y < 19 ? PAL.stone[3] : y > 17 ? PAL.stone[1] : PAL.stone[2];
      setPx(img, x, y, col);
    }
  }
  drawLeafCluster(img, 14, 8, 8, 3, PAL.foliage, 0.34, 360);
  applySelOut(img, null, PAL.stone[0]);
  fs.writeFileSync(path.join(OUT, 'moss-boulder.png'), encodePng(img));
}

function buildLantern() {
  const w = 20, h = 30;
  const img = makeCanvas(w, h);
  for (let y = 23; y <= 27; y++) for (let x = 5; x <= 14; x++) setPx(img, x, y, x < 10 ? PAL.stone[3] : PAL.stone[1]);
  for (let y = 16; y <= 22; y++) for (let x = 8; x <= 11; x++) setPx(img, x, y, x < 10 ? PAL.stone[4] : PAL.stone[2]);
  for (let y = 9; y <= 15; y++) {
    for (let x = 6; x <= 13; x++) {
      const frame = x === 6 || x === 13 || y === 9 || y === 15;
      setPx(img, x, y, frame ? (x < 10 ? PAL.stone[4] : PAL.stone[1]) : Math.abs(x - 9.5) < 1.8 && y > 10 && y < 14 ? PAL.gold[4] : PAL.gold[2]);
    }
  }
  for (let x = 4; x <= 15; x++) setPx(img, x, 8, x < 10 ? PAL.stone[4] : PAL.stone[2]);
  for (let x = 6; x <= 13; x++) setPx(img, x, 7, x < 10 ? PAL.stone[5] : PAL.stone[3]);
  for (let x = 8; x <= 11; x++) setPx(img, x, 6, PAL.stone[4]);
  setPx(img, 9, 5, PAL.stone[5]); setPx(img, 10, 5, PAL.stone[3]);
  applySelOut(img, null, PAL.stone[0]);
  fs.writeFileSync(path.join(OUT, 'lantern.png'), encodePng(img));
}

function buildSignpost() {
  const w = 20, h = 26;
  const img = makeCanvas(w, h);
  for (let y = 13; y <= 23; y++) { setPx(img, 9, y, PAL.bark[3]); setPx(img, 10, y, PAL.bark[1]); }
  for (let y = 5; y <= 13; y++) {
    for (let x = 3; x <= 16; x++) setPx(img, x, y, y === 5 ? PAL.bark[5] : y === 13 ? PAL.bark[1] : y === 8 || y === 11 ? PAL.bark[2] : PAL.bark[4]);
  }
  setPx(img, 5, 7, PAL.bark[1]); setPx(img, 6, 7, PAL.bark[1]); setPx(img, 8, 7, PAL.bark[1]); setPx(img, 11, 7, PAL.bark[1]);
  setPx(img, 5, 10, PAL.bark[1]); setPx(img, 7, 10, PAL.bark[1]); setPx(img, 10, 10, PAL.bark[1]); setPx(img, 13, 10, PAL.bark[1]);
  applySelOut(img, null, PAL.bark[0]);
  fs.writeFileSync(path.join(OUT, 'signpost.png'), encodePng(img));
}

function buildBridge() {
  const w = 42, h = 46;
  const img = makeCanvas(w, h);
  const x0 = 4, x1 = 37, y0 = 2, y1 = 43;
  for (let py = y0; py <= y1; py++) {
    const plankIdx = Math.floor((py - y0) / 4);
    const localY = (py - y0) % 4;
    const wobbleL = Math.round((pxHash(plankIdx, 1, 401) - 0.5) * 1.5);
    const wobbleR = Math.round((pxHash(plankIdx, 2, 402) - 0.5) * 1.5);
    for (let px = x0 + wobbleL; px <= x1 + wobbleR; px++) {
      if (localY === 3) setPx(img, px, py, PAL.bark[0]);
      else {
        const grain = vNoise(px * 0.25, plankIdx * 1.7, 403);
        let bi = localY === 0 ? 4 : localY === 1 ? 3 : 2;
        if (px < x0 + 5 && localY === 0) bi = 5;
        if (px > x1 - 5) bi = Math.max(1, bi - 1);
        if (grain > 0.72) bi = Math.min(5, bi + 1);
        else if (grain < 0.22) bi = Math.max(1, bi - 1);
        setPx(img, px, py, PAL.bark[bi]);
      }
    }
    if (localY === 1) { setPx(img, x0 + 3, py, PAL.stone[1]); setPx(img, x1 - 3, py, PAL.stone[1]); }
  }
  for (let py = y0; py <= y1; py++) {
    setPx(img, x0 - 1, py, PAL.bark[4]); setPx(img, x0, py, PAL.bark[2]);
    setPx(img, x1, py, PAL.bark[2]); setPx(img, x1 + 1, py, PAL.bark[0]);
  }
  for (const postY of [y0 + 1, Math.floor((y0 + y1) / 2), y1 - 3]) {
    for (let dy = -3; dy <= 2; dy++) {
      for (const sideX of [x0 - 2, x1 - 1]) {
        setPx(img, sideX, postY + dy, dy === -3 ? PAL.bark[5] : PAL.bark[3]);
        setPx(img, sideX + 1, postY + dy, dy === -3 ? PAL.bark[4] : PAL.bark[2]);
        setPx(img, sideX + 2, postY + dy, PAL.bark[0]);
      }
    }
  }
  fs.writeFileSync(path.join(OUT, 'bridge.png'), encodePng(img));
}

function buildStepStone() {
  const w = 22, h = 16;
  const img = makeCanvas(w, h);
  for (let y = 2; y < 14; y++) {
    for (let x = 2; x < 20; x++) {
      const dx = (x - 11) / 8.5, dy = (y - 8) / 5.2;
      if (Math.hypot(dx, dy) + (vNoise(x * 0.4, y * 0.4, 411) - 0.5) * 0.16 > 1.0) continue;
      setPx(img, x, y, dy > 0.55 ? PAL.stone[1] : dy < -0.35 && dx < 0.3 ? PAL.stone[5] : PAL.stone[3]);
    }
  }
  setPx(img, 8, 5, PAL.foliage[4]); setPx(img, 9, 5, PAL.foliage[3]);
  applySelOut(img, null, PAL.water[0]);
  fs.writeFileSync(path.join(OUT, 'step-stone.png'), encodePng(img));
}

buildGroundAndWater();
buildTerraceOverlay();
buildAncientTree();
buildBlossomTree();
buildSapling();
buildRuinArch();
buildRuinPillar();
buildFallenLog();
buildMossBoulder();
buildLantern();
buildSignpost();
buildBridge();
buildStepStone();
console.log('Track 1 v2 (Code Extreme) world & prop assets built in', OUT);
