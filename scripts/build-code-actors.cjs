#!/usr/bin/env node
/**
 * Adventure 5 Benchmark — Track 1 (Pure Code Extreme): Multi-Part Boss, 48x48 Hero, Expressive 32x32 Portrait
 * Features:
 *  - Sculpted angular multi-part Ancient Guardian Boss (torso, floating crystal-leaf wings L/R, lower crystal tail)
 *  - 48x48 Playable Hero "Leon" (36px tall, complementary ivory + slate-blue + vivid coral-crimson scarf)
 *    with 4 directions x 6 frames (idle, idle-blink, 4 walk frames) + 4-dir curved pixel slash smear sheet!
 *  - 2x2 Expressive 32x32 RPG Face Portrait Sheet (Normal, Battle, Smile, Surprised)
 *  - Strict chromatic outlines (#181d30 plum-indigo + bright lit Sel-Out)
 */
const fs = require('node:fs');
const path = require('node:path');
const { encodePng, makeCanvas, setPx } = require('./imagelib.cjs');

const ROOT = path.resolve(__dirname, '..');
const PAL = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/palette.json'), 'utf8')).ramps;
const OUT = path.join(ROOT, 'public/assets/code');
fs.mkdirSync(OUT, { recursive: true });

function fillPoly(img, pts, col) {
  let minY = Infinity, maxY = -Infinity, minX = Infinity, maxX = -Infinity;
  for (const [x, y] of pts) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  for (let y = Math.floor(minY); y <= Math.ceil(maxY); y++) {
    for (let x = Math.floor(minX); x <= Math.ceil(maxX); x++) {
      let inside = false;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const xi = pts[i][0], yi = pts[i][1];
        const xj = pts[j][0], yj = pts[j][1];
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-9) + xi) {
          inside = !inside;
        }
      }
      if (inside) setPx(img, x, y, col);
    }
  }
}

function fillEllipse(img, cx, cy, rx, ry, col) {
  for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
    for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
      const d = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
      if (d <= 1.0) setPx(img, x, y, col);
    }
  }
}

function fillRect(img, x0, y0, w, h, col) {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) setPx(img, x, y, col);
  }
}

function drawLine(img, x0, y0, x1, y1, col, thick = 1) {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1) * 2;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = Math.round(x0 + (x1 - x0) * t);
    const y = Math.round(y0 + (y1 - y0) * t);
    for (let dy = 0; dy < thick; dy++) {
      for (let dx = 0; dx < thick; dx++) setPx(img, x + dx, y + dy, col);
    }
  }
}

function addChromaticOutline(img, darkCol, litCol = null) {
  const copy = new Uint8Array(img.px);
  const has = (x, y) => x >= 0 && y >= 0 && x < img.w && y < img.h && copy[(y * img.w + x) * 4 + 3] > 0;
  for (let y = 0; y < img.h; y++) {
    for (let x = 0; x < img.w; x++) {
      if (has(x, y)) continue;
      let nx = 0, ny = 0, cnt = 0;
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        if (has(x + dx, y + dy)) {
          nx -= dx;
          ny -= dy;
          cnt++;
        }
      }
      if (cnt === 0) continue;
      const lit = litCol && nx + ny < -0.5;
      setPx(img, x, y, lit ? litCol : darkCol);
    }
  }
}

// ============================================================================
// 1. MULTI-PART ANCIENT GUARDIAN BOSS (Track 1 Pure Code)
// ============================================================================
function buildGuardianParts() {
  // Part A: Torso + Mask Head + Mossy Shoulder Mantle + Glowing Diamond Core (64x84)
  const torso = makeCanvas(64, 84);
  const cx = 32, cy = 44;

  // Sculpted angular stone torso (left lit facet, center mid, right cool shadow)
  fillPoly(torso, [[cx - 19, cy - 12], [cx + 19, cy - 12], [cx + 15, cy + 16], [cx, cy + 28], [cx - 15, cy + 16]], PAL.stone[2]);
  fillPoly(torso, [[cx - 19, cy - 12], [cx, cy - 12], [cx - 2, cy + 26], [cx - 15, cy + 16]], PAL.stone[3]);
  fillPoly(torso, [[cx - 18, cy - 12], [cx - 8, cy - 12], [cx - 11, cy + 14], [cx - 15, cy + 16]], PAL.stone[4]);
  fillPoly(torso, [[cx + 6, cy - 10], [cx + 19, cy - 12], [cx + 15, cy + 16], [cx + 2, cy + 26]], PAL.stone[1]);

  // Carved rune grooves on stone chest
  drawLine(torso, cx - 13, cy - 4, cx - 8, cy + 12, PAL.stone[0], 1);
  drawLine(torso, cx + 13, cy - 4, cx + 8, cy + 12, PAL.stone[0], 1);
  drawLine(torso, cx - 12, cy - 4, cx - 7, cy + 12, PAL.mana[1], 1);

  // Armored angular pauldrons
  fillPoly(torso, [[cx - 26, cy - 16], [cx - 11, cy - 20], [cx - 13, cy - 2], [cx - 24, cy - 4]], PAL.stone[4]);
  fillPoly(torso, [[cx - 24, cy - 8], [cx - 13, cy - 8], [cx - 13, cy - 2], [cx - 24, cy - 4]], PAL.stone[2]);
  fillPoly(torso, [[cx + 26, cy - 16], [cx + 11, cy - 20], [cx + 13, cy - 2], [cx + 24, cy - 4]], PAL.stone[2]);
  fillPoly(torso, [[cx + 24, cy - 8], [cx + 13, cy - 8], [cx + 13, cy - 2], [cx + 24, cy - 4]], PAL.stone[1]);

  // Draped mossy forest mantle over shoulders
  fillPoly(torso, [[cx - 23, cy - 18], [cx - 8, cy - 21], [cx + 8, cy - 21], [cx + 23, cy - 18], [cx + 18, cy - 8], [cx + 8, cy - 11], [cx, cy - 7], [cx - 9, cy - 11], [cx - 18, cy - 8]], PAL.foliage[3]);
  fillPoly(torso, [[cx - 22, cy - 18], [cx - 8, cy - 21], [cx + 2, cy - 20], [cx - 4, cy - 12], [cx - 18, cy - 13]], PAL.foliage[5]);
  fillPoly(torso, [[cx + 4, cy - 15], [cx + 22, cy - 17], [cx + 18, cy - 8], [cx + 6, cy - 10]], PAL.foliage[1]);

  // Carved ancient mask head
  fillPoly(torso, [[cx - 11, cy - 33], [cx + 11, cy - 33], [cx + 13, cy - 19], [cx, cy - 12], [cx - 13, cy - 19]], PAL.stone[3]);
  fillPoly(torso, [[cx - 11, cy - 33], [cx, cy - 33], [cx - 1, cy - 13], [cx - 13, cy - 19]], PAL.stone[4]);
  fillPoly(torso, [[cx - 10, cy - 33], [cx - 4, cy - 33], [cx - 8, cy - 20], [cx - 12, cy - 20]], PAL.stone[5]);
  fillPoly(torso, [[cx + 4, cy - 32], [cx + 11, cy - 33], [cx + 13, cy - 19], [cx + 2, cy - 14]], PAL.stone[1]);

  // Faceted cyan crystal antler horns
  fillPoly(torso, [[cx - 9, cy - 32], [cx - 20, cy - 42], [cx - 11, cy - 39], [cx - 4, cy - 33]], PAL.mana[3]);
  fillPoly(torso, [[cx - 9, cy - 32], [cx - 18, cy - 40], [cx - 6, cy - 33]], PAL.mana[4]);
  fillPoly(torso, [[cx + 9, cy - 32], [cx + 20, cy - 42], [cx + 11, cy - 39], [cx + 4, cy - 33]], PAL.mana[2]);
  fillPoly(torso, [[cx + 9, cy - 32], [cx + 14, cy - 38], [cx + 6, cy - 33]], PAL.mana[3]);

  // Recessed golden rune eyes
  fillRect(torso, cx - 9, cy - 27, 6, 4, PAL.stone[0]);
  fillRect(torso, cx + 3, cy - 27, 6, 4, PAL.stone[0]);
  fillRect(torso, cx - 8, cy - 26, 4, 2, PAL.gold[3]);
  fillRect(torso, cx - 7, cy - 26, 2, 1, PAL.gold[4]);
  fillRect(torso, cx + 4, cy - 26, 4, 2, PAL.gold[3]);
  fillRect(torso, cx + 5, cy - 26, 2, 1, PAL.gold[4]);

  // Luminous faceted diamond mana core in chest
  fillPoly(torso, [[cx, cy - 7], [cx + 9, cy + 4], [cx, cy + 15], [cx - 9, cy + 4]], PAL.mana[1]);
  fillPoly(torso, [[cx, cy - 5], [cx + 7, cy + 4], [cx, cy + 13], [cx - 7, cy + 4]], PAL.mana[2]);
  fillPoly(torso, [[cx, cy - 3], [cx + 4, cy + 4], [cx, cy + 10], [cx - 4, cy + 4]], PAL.mana[3]);
  fillPoly(torso, [[cx - 1, cy - 1], [cx + 2, cy + 3], [cx - 1, cy + 6], [cx - 3, cy + 3]], PAL.mana[4]);

  addChromaticOutline(torso, PAL.ink[0], PAL.stone[1]);
  fs.writeFileSync(path.join(OUT, 'guardian-torso.png'), encodePng(torso));

  // Part B: Floating Faceted Crystal-Leaf Wing (Left & Right)
  for (const side of ['l', 'r']) {
    const wing = makeCanvas(44, 60);
    const flip = side === 'r' ? -1 : 1;
    const tx = (x) => (side === 'r' ? 43 - x : x);
    // Upper faceted crystal pinion
    fillPoly(wing, [[tx(38), 18], [tx(6), 4], [tx(12), 28], [tx(34), 32]], side === 'l' ? PAL.mana[2] : PAL.mana[1]);
    fillPoly(wing, [[tx(36), 19], [tx(8), 6], [tx(22), 20], [tx(34), 24]], side === 'l' ? PAL.mana[3] : PAL.mana[2]);
    fillPoly(wing, [[tx(26), 14], [tx(10), 7], [tx(18), 17]], side === 'l' ? PAL.mana[4] : PAL.mana[3]);
    // Lower crystal-stone feather blade
    fillPoly(wing, [[tx(36), 34], [tx(14), 32], [tx(20), 52], [tx(36), 46]], side === 'l' ? PAL.mana[1] : PAL.mana[0]);
    fillPoly(wing, [[tx(34), 35], [tx(17), 34], [tx(24), 46]], side === 'l' ? PAL.mana[2] : PAL.mana[1]);
    // Ancient stone gold bracket connecting wing segments
    fillRect(wing, Math.min(tx(32), tx(38)), 22, 6, 8, PAL.stone[3]);
    fillRect(wing, Math.min(tx(33), tx(36)), 24, 3, 4, PAL.gold[3]);
    addChromaticOutline(wing, PAL.mana[0]);
    fs.writeFileSync(path.join(OUT, `guardian-wing-${side}.png`), encodePng(wing));
  }

  // Part C: Floating Lower Stone-Crystal Tail (28x24)
  const tail = makeCanvas(28, 24);
  fillPoly(tail, [[6, 4], [22, 4], [14, 20]], PAL.stone[2]);
  fillPoly(tail, [[6, 4], [14, 4], [14, 20]], PAL.stone[3]);
  fillPoly(tail, [[11, 7], [17, 7], [14, 15]], PAL.mana[3]);
  addChromaticOutline(tail, PAL.ink[0]);
  fs.writeFileSync(path.join(OUT, 'guardian-tail.png'), encodePng(tail));
}

// ============================================================================
// 2. 48x48 PLAYABLE HERO "LEON" (4 dirs x 6 frames + 4 dirs x 3 slash frames!)
//    Row 0: S, Row 1: E, Row 2: N, Row 3: W
//    Cols: 0=idle, 1=idle-blink, 2..5=walk cycle
// ============================================================================
function drawHeroCell(img, ox, oy, dir, frame, slashFrame = -1) {
  // Cell is 48x48, foot baseline at oy + 42, head top around oy + 7 (~35px tall!)
  const cell = makeCanvas(48, 48);
  const cx = 24;
  const foot = 42;

  const isWalk = frame >= 2 && slashFrame < 0;
  const phase = isWalk ? frame - 2 : 0; // 0,1,2,3
  const bob = isWalk ? (phase === 1 || phase === 3 ? -1 : 0) : frame === 1 ? 0 : 0;
  const stride = isWalk ? [3, 0, -3, 0][phase] : 0;
  const armSwing = isWalk ? [-2, 0, 2, 0][phase] : 0;
  const scarfFlutter = isWalk ? (phase % 2 === 0 ? -1 : 1) : frame === 1 ? 1 : 0;
  const blink = frame === 1 && slashFrame < 0;

  const flipX = dir === 'W';
  const bx = (x) => (flipX ? 47 - x : x);
  const drawR = (x0, y0, w, h, c) => {
    for (let y = y0; y < y0 + h; y++) {
      for (let x = x0; x < x0 + w; x++) setPx(cell, bx(x), y, c);
    }
  };
  const drawE = (ecx, ecy, rx, ry, c) => {
    for (let y = Math.floor(ecy - ry); y <= Math.ceil(ecy + ry); y++) {
      for (let x = Math.floor(ecx - rx); x <= Math.ceil(ecx + rx); x++) {
        if (((x - ecx) / rx) ** 2 + ((y - ecy) / ry) ** 2 <= 1.0) setPx(cell, bx(x), y, c);
      }
    }
  };
  const drawP = (pts, c) => fillPoly(cell, pts.map(([x, y]) => [bx(x), y]), c);

  const by = foot + bob;
  const effDir = dir === 'W' ? 'E' : dir;

  // 1. Boots & Legs
  if (effDir === 'S' || effDir === 'N') {
    const lOff = isWalk ? [2, 0, -2, 0][phase] : 0;
    const rOff = -lOff;
    // Slate trousers
    drawR(cx - 5, by - 13, 4, 7 + Math.min(0, lOff), PAL.heroCloth[1]);
    drawR(cx + 1, by - 13, 4, 7 + Math.min(0, rOff), PAL.heroCloth[0]);
    // Leather boots
    drawR(cx - 6, by - 6 + Math.min(0, lOff), 5, 6, PAL.bark[2]);
    drawR(cx - 5, by - 6 + Math.min(0, lOff), 3, 2, PAL.bark[3]);
    drawR(cx + 1, by - 6 + Math.min(0, rOff), 5, 6, PAL.bark[1]);
    drawR(cx + 2, by - 6 + Math.min(0, rOff), 3, 2, PAL.bark[2]);
  } else {
    // Side stride (E / W)
    const backX = cx - 2 - stride;
    const frontX = cx - 1 + stride;
    const lunge = slashFrame === 1 ? 3 : slashFrame === 2 ? 1 : 0;
    drawR(backX - 2, by - 13, 4, 8, PAL.heroCloth[0]);
    drawR(backX - 2, by - 6, 5, 6, PAL.bark[1]);
    drawR(frontX - 1 + lunge, by - 13, 5, 8, PAL.heroCloth[1]);
    drawR(frontX - 1 + lunge, by - 6, 6, 6, PAL.bark[2]);
    drawR(frontX + lunge, by - 5, 3, 2, PAL.bark[4]);
  }

  // 2. Tunic (warm ivory skirt + slate-blue adventurer vest + brown leather belt w/ gold buckle)
  const torsoW = effDir === 'E' ? 10 : 12;
  const tx0 = cx - Math.floor(torsoW / 2);
  // Ivory tunic skirt & sleeves
  drawR(tx0, by - 23, torsoW, 11, PAL.heroCloth[4]);
  drawR(tx0 + Math.floor(torsoW * 0.6), by - 23, Math.ceil(torsoW * 0.4), 11, PAL.heroCloth[3]);
  // Slate-blue vest over torso
  drawR(tx0 + 1, by - 23, torsoW - 2, 8, PAL.heroCloth[2]);
  drawR(tx0 + 1, by - 23, 3, 8, PAL.heroCloth[2]);
  drawR(tx0 + torsoW - 4, by - 23, 3, 8, PAL.heroCloth[1]);
  // Leather belt & gold buckle
  drawR(tx0, by - 15, torsoW, 2, PAL.bark[1]);
  if (effDir !== 'N') drawR(cx - 1, by - 15, 2, 2, PAL.gold[3]);

  // 3. Arms & Steel Sword
  if (effDir === 'S') {
    // Left arm
    drawR(cx - 8, by - 22 + armSwing, 3, 7, PAL.heroCloth[4]);
    drawR(cx - 8, by - 16 + armSwing, 3, 3, PAL.skin[2]);
    // Right arm + sword
    drawR(cx + 5, by - 22 - armSwing, 3, 7, PAL.heroCloth[3]);
    drawR(cx + 5, by - 16 - armSwing, 3, 3, PAL.skin[1]);
    if (slashFrame < 0) {
      drawLine(cell, bx(cx + 7), by - 14 - armSwing, bx(cx + 12), by - 7 - armSwing, PAL.stone[5], 2);
      setPx(cell, bx(cx + 7), by - 15 - armSwing, PAL.gold[3]);
    }
  } else if (effDir === 'N') {
    drawR(cx - 8, by - 22 - armSwing, 3, 7, PAL.heroCloth[3]);
    drawR(cx + 5, by - 22 + armSwing, 3, 7, PAL.heroCloth[4]);
    if (slashFrame < 0) {
      drawLine(cell, bx(cx + 7), by - 16 + armSwing, bx(cx + 12), by - 24 + armSwing, PAL.stone[5], 2);
    }
  } else {
    // E / W side arm
    const ax = cx + (slashFrame === 1 ? 5 : armSwing);
    drawR(ax - 1, by - 21, 4, 6, PAL.heroCloth[4]);
    drawR(ax + 1, by - 16, 3, 3, PAL.skin[2]);
    if (slashFrame < 0) {
      drawLine(cell, bx(ax + 3), by - 15, bx(ax + 13), by - 12, PAL.stone[5], 2);
      drawLine(cell, bx(ax + 3), by - 14, bx(ax + 12), by - 11, PAL.stone[3], 1);
      setPx(cell, bx(ax + 2), by - 16, PAL.gold[3]);
    }
  }

  // 4. Vivid Flowing Coral-Crimson Scarf (key focal silhouette & secondary motion!)
  drawR(tx0 - 1, by - 25, torsoW + 2, 4, PAL.crimson[2]);
  drawR(tx0, by - 25, Math.floor(torsoW * 0.6), 2, PAL.crimson[3]);
  drawR(tx0, by - 22, torsoW, 1, PAL.crimson[1]);
  if (effDir === 'E') {
    // Fluttering scarf tail streaming behind hero!
    drawP(
      [
        [cx - 4, by - 24],
        [cx - 14, by - 21 + scarfFlutter],
        [cx - 12, by - 16 + scarfFlutter],
        [cx - 4, by - 20],
      ],
      PAL.crimson[2]
    );
    drawLine(cell, bx(cx - 5), by - 23, bx(cx - 13), by - 20 + scarfFlutter, PAL.crimson[3], 1);
  } else if (effDir === 'N') {
    drawP(
      [
        [cx - 2, by - 23],
        [cx + 4, by - 23],
        [cx + 6 + scarfFlutter, by - 11],
        [cx - 1 + scarfFlutter, by - 12],
      ],
      PAL.crimson[2]
    );
    drawLine(cell, bx(cx), by - 22, bx(cx + 1 + scarfFlutter), by - 13, PAL.crimson[3], 1);
  } else {
    // Slight scarf tail peek on side
    drawR(cx - 7, by - 23, 3, 6 + scarfFlutter, PAL.crimson[2]);
    setPx(cell, bx(cx - 7), by - 22, PAL.crimson[3]);
  }

  // 5. Head, Expressive Eyes (with idle blink!), & Golden-Chestnut Windswept Hair
  if (effDir === 'N') {
    drawE(cx, by - 31, 6.5, 6.5, PAL.bark[3]);
    drawE(cx - 1, by - 33, 5.5, 4.5, PAL.bark[4]);
    drawE(cx - 2, by - 35, 3.5, 2.2, PAL.bark[5]);
  } else {
    // Face
    drawE(cx, by - 30, 5.8, 5.8, PAL.skin[2]);
    drawE(cx - 1, by - 31, 4.2, 4.0, PAL.skin[3]);
    // Eyes
    if (effDir === 'S') {
      if (blink) {
        drawR(cx - 4, by - 29, 3, 1, PAL.bark[0]);
        drawR(cx + 1, by - 29, 3, 1, PAL.bark[0]);
      } else {
        drawR(cx - 4, by - 30, 2, 3, PAL.ink[0]);
        drawR(cx + 2, by - 30, 2, 3, PAL.ink[0]);
        setPx(cell, bx(cx - 4), by - 30, PAL.mana[4]); // eye catchlight
        setPx(cell, bx(cx + 2), by - 30, PAL.mana[4]);
      }
    } else {
      // Side eye
      if (blink) {
        drawR(cx + 2, by - 29, 3, 1, PAL.bark[0]);
      } else {
        drawR(cx + 2, by - 30, 2, 3, PAL.ink[0]);
        setPx(cell, bx(cx + 2), by - 30, PAL.mana[4]);
      }
    }
    // Windswept golden-chestnut hair crown + bangs + side locks
    drawE(cx, by - 34, 7.0, 4.5, PAL.bark[3]);
    drawE(cx - 1, by - 35, 5.8, 3.4, PAL.bark[4]);
    drawE(cx - 2, by - 36, 3.6, 1.8, PAL.bark[5]);
    // Hair tufts / ahoge
    drawP([[cx - 6, by - 33], [cx + 6, by - 33], [cx + 4, by - 29], [cx + 1, by - 31], [cx - 3, by - 29]], PAL.bark[4]);
    drawP([[cx - 8, by - 33], [cx - 5, by - 37], [cx - 4, by - 31]], PAL.bark[3]);
    if (effDir === 'E') {
      // Back hair tail
      drawP([[cx - 5, by - 34], [cx - 10, by - 29], [cx - 6, by - 26], [cx - 2, by - 30]], PAL.bark[2]);
    }
  }

  // Chromatic dark outline on hero BEFORE adding luminous slash smear!
  addChromaticOutline(cell, PAL.ink[0], PAL.bark[1]);

  // 6. Bold Curved Pixel-Art Slash Smear Arc! (slashFrame 0=anticipation, 1=impact smear, 2=follow-through)
  if (slashFrame >= 0) {
    const drawArc = (acx, acy, rInner, rOuter, a0, a1) => {
      for (let y = 0; y < 48; y++) {
        for (let x = 0; x < 48; x++) {
          const dx = x - acx;
          const dy = y - acy;
          const r = Math.hypot(dx, dy);
          if (r < rInner || r > rOuter) continue;
          let ang = Math.atan2(dy, dx);
          while (ang < a0 - Math.PI) ang += Math.PI * 2;
          while (ang > a0 + Math.PI) ang -= Math.PI * 2;
          if (ang >= a0 && ang <= a1) {
            const prog = (ang - a0) / (a1 - a0 + 1e-6);
            const c = r > rOuter - 2.2 ? PAL.mana[4] : prog > 0.55 ? PAL.mana[3] : prog > 0.25 ? PAL.mana[2] : PAL.mana[1];
            setPx(cell, bx(x), y, c);
          }
        }
      }
    };
    if (slashFrame === 0) {
      // Anticipation glint
      setPx(cell, bx(cx + 8), by - 26, PAL.gold[4]);
      setPx(cell, bx(cx + 7), by - 26, PAL.gold[3]);
      setPx(cell, bx(cx + 9), by - 26, PAL.gold[3]);
      setPx(cell, bx(cx + 8), by - 27, PAL.gold[3]);
      setPx(cell, bx(cx + 8), by - 25, PAL.gold[3]);
    } else if (slashFrame === 1) {
      if (effDir === 'E') drawArc(cx + 4, by - 18, 10, 19, -1.25, 0.95);
      else if (effDir === 'S') drawArc(cx, by - 14, 9, 18, 0.15, 2.95);
      else drawArc(cx, by - 24, 9, 18, -2.95, -0.15);
    } else {
      if (effDir === 'E') drawArc(cx + 4, by - 18, 13, 18, -0.2, 1.1);
      else if (effDir === 'S') drawArc(cx, by - 14, 12, 17, 1.4, 2.95);
      else drawArc(cx, by - 24, 12, 17, -1.6, -0.15);
    }
  }

  // Blit cell into sheet
  for (let y = 0; y < 48; y++) {
    for (let x = 0; x < 48; x++) {
      const si = (y * 48 + x) * 4;
      if (cell.px[si + 3] === 0) continue;
      const di = ((oy + y) * img.w + (ox + x)) * 4;
      img.px[di] = cell.px[si];
      img.px[di + 1] = cell.px[si + 1];
      img.px[di + 2] = cell.px[si + 2];
      img.px[di + 3] = 255;
    }
  }
}

function buildHeroSheets() {
  const dirs = ['S', 'E', 'N', 'W'];
  const sheet = makeCanvas(48 * 6, 48 * 4);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 6; c++) {
      drawHeroCell(sheet, c * 48, r * 48, dirs[r], c, -1);
    }
  }
  fs.writeFileSync(path.join(OUT, 'hero-sheet.png'), encodePng(sheet));

  const slash = makeCanvas(48 * 3, 48 * 4);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 3; c++) {
      drawHeroCell(slash, c * 48, r * 48, dirs[r], 0, c);
    }
  }
  fs.writeFileSync(path.join(OUT, 'hero-slash.png'), encodePng(slash));
}

// ============================================================================
// 3. EXPRESSIVE 2x2 32x32 RPG PORTRAIT SHEET (Normal, Battle, Smile, Surprised)
// ============================================================================
function buildPortraitSheet() {
  const sheet = makeCanvas(64, 64);
  const exprs = [
    [0, 0, 'normal'],
    [32, 0, 'battle'],
    [0, 32, 'smile'],
    [32, 32, 'wow'],
  ];
  for (const [ox, oy, e] of exprs) {
    const cell = makeCanvas(32, 32);
    const cx = 16, cy = 17;
    // Bust shoulders & slate vest
    fillEllipse(cell, cx, cy + 12, 12, 7, PAL.heroCloth[2]);
    fillEllipse(cell, cx + 3, cy + 13, 9, 6, PAL.heroCloth[1]);
    // Vivid coral-crimson scarf wrapped warmly around neck
    fillRect(cell, cx - 9, cy + 5, 18, 6, PAL.crimson[2]);
    fillRect(cell, cx - 8, cy + 5, 11, 2, PAL.crimson[3]);
    fillRect(cell, cx - 8, cy + 9, 16, 2, PAL.crimson[1]);
    // Face
    fillEllipse(cell, cx, cy - 1, 7.5, 7.8, PAL.skin[2]);
    fillEllipse(cell, cx - 1, cy - 2, 5.5, 5.8, PAL.skin[3]);
    // Warm blush dots
    setPx(cell, cx - 5, cy + 1, PAL.crimson[3]);
    setPx(cell, cx + 5, cy + 1, PAL.crimson[3]);
    // Windswept golden-chestnut hair
    fillEllipse(cell, cx, cy - 7, 9.5, 5.5, PAL.bark[3]);
    fillEllipse(cell, cx - 1, cy - 8, 7.8, 4.2, PAL.bark[4]);
    fillEllipse(cell, cx - 2, cy - 9, 5.0, 2.2, PAL.bark[5]);
    // Side locks & bangs
    fillPoly(cell, [[cx - 9, cy - 6], [cx - 6, cy - 6], [cx - 7, cy + 3], [cx - 9, cy + 1]], PAL.bark[3]);
    fillPoly(cell, [[cx + 6, cy - 6], [cx + 9, cy - 6], [cx + 9, cy + 2], [cx + 7, cy + 3]], PAL.bark[2]);
    fillPoly(cell, [[cx - 7, cy - 6], [cx + 7, cy - 6], [cx + 4, cy - 2], [cx + 1, cy - 5], [cx - 2, cy - 2], [cx - 5, cy - 4]], PAL.bark[4]);

    // Eyes & expression
    if (e === 'smile') {
      // Happy curved eyes
      drawLine(cell, cx - 5, cy - 1, cx - 3, cy - 2, PAL.ink[0], 1);
      setPx(cell, cx - 2, cy - 1, PAL.ink[0]);
      drawLine(cell, cx + 2, cy - 1, cx + 4, cy - 2, PAL.ink[0], 1);
      setPx(cell, cx + 5, cy - 1, PAL.ink[0]);
      // Open warm smile
      fillRect(cell, cx - 2, cy + 2, 5, 2, PAL.crimson[2]);
      setPx(cell, cx - 1, cy + 2, PAL.heroCloth[4]);
      setPx(cell, cx, cy + 2, PAL.heroCloth[4]);
      setPx(cell, cx + 1, cy + 2, PAL.heroCloth[4]);
    } else {
      const eyeH = e === 'wow' ? 4 : 3;
      fillRect(cell, cx - 5, cy - 2, 3, eyeH, PAL.ink[0]);
      fillRect(cell, cx + 2, cy - 2, 3, eyeH, PAL.ink[0]);
      setPx(cell, cx - 5, cy - 2, PAL.mana[4]);
      setPx(cell, cx + 2, cy - 2, PAL.mana[4]);
      setPx(cell, cx - 3, cy, PAL.heroCloth[2]);
      setPx(cell, cx + 4, cy, PAL.heroCloth[2]);
      if (e === 'battle') {
        // Furrowed determined brows + grit mouth
        drawLine(cell, cx - 6, cy - 4, cx - 2, cy - 3, PAL.bark[0], 1);
        drawLine(cell, cx + 5, cy - 4, cx + 2, cy - 3, PAL.bark[0], 1);
        fillRect(cell, cx - 2, cy + 3, 5, 1, PAL.crimson[1]);
      } else if (e === 'wow') {
        // Raised brows + open 'o' mouth
        drawLine(cell, cx - 5, cy - 5, cx - 3, cy - 5, PAL.bark[1], 1);
        drawLine(cell, cx + 2, cy - 5, cx + 4, cy - 5, PAL.bark[1], 1);
        fillRect(cell, cx - 1, cy + 2, 3, 3, PAL.crimson[1]);
        setPx(cell, cx, cy + 3, PAL.crimson[3]);
      } else {
        // Serene confident half-smile
        drawLine(cell, cx - 2, cy + 3, cx + 1, cy + 3, PAL.skin[0], 1);
        setPx(cell, cx + 2, cy + 2, PAL.skin[0]);
      }
    }

    addChromaticOutline(cell, PAL.ink[0], PAL.bark[1]);
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        const si = (y * 32 + x) * 4;
        if (cell.px[si + 3] === 0) continue;
        const di = ((oy + y) * 64 + (ox + x)) * 4;
        sheet.px[di] = cell.px[si];
        sheet.px[di + 1] = cell.px[si + 1];
        sheet.px[di + 2] = cell.px[si + 2];
        sheet.px[di + 3] = 255;
      }
    }
  }
  fs.writeFileSync(path.join(OUT, 'portrait-sheet.png'), encodePng(sheet));
}

buildGuardianParts();
buildHeroSheets();
buildPortraitSheet();
console.log('Track 1 (Code Extreme) actor & portrait assets built in', OUT);
