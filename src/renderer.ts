import type {
  Dir4,
  GuardianMeta,
  PortraitMood,
  PropSpec,
  RenderOptions,
  TrackMode,
} from './types';
import { GladeWorld, LAYOUT } from './world';

const W = LAYOUT.width;
const H = LAYOUT.height;

interface AssetPack {
  ancientTree: HTMLImageElement;
  blossomTree: HTMLImageElement;
  ruinArch: HTMLImageElement;
  guardianTorso: HTMLImageElement;
  guardianWingL: HTMLImageElement;
  guardianWingR: HTMLImageElement;
  guardianTail: HTMLImageElement;
  guardianMeta?: GuardianMeta;
  heroSheet: HTMLImageElement;
  heroSlash: HTMLImageElement;
  portraitSheet: HTMLImageElement;
}

interface WorldLayerPack {
  groundBase: HTMLImageElement;
  terraceOverlay: HTMLImageElement | null;
  waterMask: HTMLImageElement;
  bridge: HTMLImageElement;
  stepStone: HTMLImageElement;
  sapling: HTMLImageElement;
  ruinPillar: HTMLImageElement;
  fallenLog: HTMLImageElement;
  mossBoulder: HTMLImageElement;
  lantern: HTMLImageElement;
  signpost: HTMLImageElement;
}

interface SharedAssets {
  codeWorld: WorldLayerPack;
  layered25World: WorldLayerPack;
  track3Ref: HTMLImageElement;
}

function loadImg(url: string): HTMLImageElement {
  const img = new Image();
  img.src = url;
  return img;
}

function isReady(img: HTMLImageElement | undefined): img is HTMLImageElement {
  return Boolean(img && img.complete && img.naturalWidth > 0);
}

const DIR_ROW: Record<Dir4, number> = { S: 0, E: 1, N: 2, W: 3 };
const MOOD_POS: Record<PortraitMood, [number, number]> = {
  normal: [0, 0],
  battle: [32, 0],
  smile: [0, 32],
  wow: [32, 32],
};

export class PinnaclePixelRenderer {
  private shared: SharedAssets;
  private codePack: AssetPack;
  private hybridPack: AssetPack;

  // Offscreen crisp 480x270 buffers
  private bufA: HTMLCanvasElement;
  private ctxA: CanvasRenderingContext2D;
  private bufB: HTMLCanvasElement;
  private ctxB: CanvasRenderingContext2D;
  private reflectCanvas: HTMLCanvasElement;
  private reflectCtx: CanvasRenderingContext2D;
  private shadowCanvas: HTMLCanvasElement;
  private shadowCtx: CanvasRenderingContext2D;
  private actorTintCanvas: HTMLCanvasElement;
  private actorTintCtx: CanvasRenderingContext2D;

  private shadowMaskAlpha: Uint8Array = new Uint8Array(W * H);

  constructor() {
    this.shared = {
      codeWorld: {
        groundBase: loadImg('./assets/code/ground-base.png'),
        terraceOverlay: loadImg('./assets/code/terrace-overlay.png'),
        waterMask: loadImg('./assets/code/water-mask.png'),
        bridge: loadImg('./assets/code/bridge.png'),
        stepStone: loadImg('./assets/code/step-stone.png'),
        sapling: loadImg('./assets/code/sapling.png'),
        ruinPillar: loadImg('./assets/code/ruin-pillar.png'),
        fallenLog: loadImg('./assets/code/fallen-log.png'),
        mossBoulder: loadImg('./assets/code/moss-boulder.png'),
        lantern: loadImg('./assets/code/lantern.png'),
        signpost: loadImg('./assets/code/signpost.png'),
      },
      layered25World: {
        groundBase: loadImg('./assets/track25/terrain-base.png'),
        terraceOverlay: null,
        waterMask: loadImg('./assets/track25/water-mask.png'),
        bridge: loadImg('./assets/track25/bridge.png'),
        stepStone: loadImg('./assets/track25/step-stone.png'),
        sapling: loadImg('./assets/track25/sapling.png'),
        ruinPillar: loadImg('./assets/track25/ruin-pillar.png'),
        fallenLog: loadImg('./assets/track25/fallen-log.png'),
        mossBoulder: loadImg('./assets/track25/moss-boulder.png'),
        lantern: loadImg('./assets/track25/lantern.png'),
        signpost: loadImg('./assets/track25/signpost.png'),
      },
      track3Ref: loadImg('./assets/ref/track3-scene-ref-480x270.png'),
    };

    this.codePack = {
      ancientTree: loadImg('./assets/code/ancient-tree.png'),
      blossomTree: loadImg('./assets/code/blossom-tree.png'),
      ruinArch: loadImg('./assets/code/ruin-arch.png'),
      guardianTorso: loadImg('./assets/code/guardian-torso.png'),
      guardianWingL: loadImg('./assets/code/guardian-wing-l.png'),
      guardianWingR: loadImg('./assets/code/guardian-wing-r.png'),
      guardianTail: loadImg('./assets/code/guardian-tail.png'),
      heroSheet: loadImg('./assets/code/hero-sheet.png'),
      heroSlash: loadImg('./assets/code/hero-slash.png'),
      portraitSheet: loadImg('./assets/code/portrait-sheet.png'),
    };

    this.hybridPack = {
      ancientTree: loadImg('./assets/hybrid/ancient-tree.png'),
      blossomTree: loadImg('./assets/hybrid/blossom-tree.png'),
      ruinArch: loadImg('./assets/hybrid/ruin-arch.png'),
      guardianTorso: loadImg('./assets/hybrid/guardian-torso.png'),
      guardianWingL: loadImg('./assets/hybrid/guardian-wing-l.png'),
      guardianWingR: loadImg('./assets/hybrid/guardian-wing-r.png'),
      guardianTail: loadImg('./assets/hybrid/guardian-tail.png'),
      heroSheet: loadImg('./assets/hybrid/hero-sheet.png'),
      heroSlash: loadImg('./assets/hybrid/hero-slash.png'),
      portraitSheet: loadImg('./assets/hybrid/portrait-sheet.png'),
    };

    fetch('./assets/hybrid/guardian-meta.json')
      .then((r) => r.json())
      .then((meta: GuardianMeta) => {
        this.hybridPack.guardianMeta = meta;
      })
      .catch(() => {});

    const makeBuf = (w: number, h: number) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d', { willReadFrequently: true })!;
      ctx.imageSmoothingEnabled = false;
      return { c, ctx };
    };

    ({ c: this.bufA, ctx: this.ctxA } = makeBuf(W, H));
    ({ c: this.bufB, ctx: this.ctxB } = makeBuf(W, H));
    ({ c: this.reflectCanvas, ctx: this.reflectCtx } = makeBuf(W, H));
    ({ c: this.shadowCanvas, ctx: this.shadowCtx } = makeBuf(W, H));
    ({ c: this.actorTintCanvas, ctx: this.actorTintCtx } = makeBuf(48, 48));
  }

  public sampleShade(x: number, y: number): number {
    const ix = Math.max(0, Math.min(W - 1, Math.round(x)));
    const iy = Math.max(0, Math.min(H - 1, Math.round(y)));
    return this.shadowMaskAlpha[iy * W + ix] / 255;
  }

  private drawPixelOval(ctx: CanvasRenderingContext2D, cx: number, cy: number, rx: number, ry: number, color: string): void {
    ctx.fillStyle = color;
    const rxi = Math.round(rx);
    const ryi = Math.round(ry);
    const cxi = Math.round(cx);
    const cyi = Math.round(cy);
    for (let dy = -ryi; dy <= ryi; dy++) {
      const span = Math.round(rxi * Math.sqrt(Math.max(0, 1 - (dy * dy) / (ryi * ryi + 0.001))));
      if (span > 0) ctx.fillRect(cxi - span, cyi + dy, span * 2, 1);
    }
  }

  private getPropImage(kind: PropSpec['kind'], pack: AssetPack, worldPack: WorldLayerPack): HTMLImageElement {
    switch (kind) {
      case 'ancient-tree': return pack.ancientTree;
      case 'blossom-tree': return pack.blossomTree;
      case 'ruin-arch': return pack.ruinArch;
      case 'sapling': return worldPack.sapling;
      case 'ruin-pillar': return worldPack.ruinPillar;
      case 'fallen-log': return worldPack.fallenLog;
      case 'moss-boulder': return worldPack.mossBoulder;
      case 'lantern': return worldPack.lantern;
      case 'signpost': return worldPack.signpost;
    }
  }

  private rebuildShadowMask(timeSec: number, enabled: boolean): void {
    const ctx = this.shadowCtx;
    ctx.clearRect(0, 0, W, H);
    if (!enabled) {
      this.shadowMaskAlpha.fill(0);
      return;
    }

    const sx = LAYOUT.sunDir.x;
    const sy = LAYOUT.sunDir.y;

    // 1. Cast shadows for every canopy/structure shifted down-right along unified upper-left sunlight!
    for (const p of LAYOUT.props) {
      if (p.kind === 'ancient-tree') {
        // Huge dappled ancient tree canopy cast shadow spilling onto dirt path & stream bank!
        const cx = p.x + 34;
        const cy = p.y + 8;
        this.drawPixelOval(ctx, cx, cy, 48, 22, 'rgba(20, 34, 62, 0.92)');
        this.drawPixelOval(ctx, cx - 18, cy + 8, 28, 13, 'rgba(20, 34, 62, 0.92)');
        this.drawPixelOval(ctx, cx + 22, cy - 6, 26, 12, 'rgba(20, 34, 62, 0.92)');
      } else if (p.kind === 'blossom-tree') {
        const cx = p.x + 24;
        const cy = p.y + 7;
        this.drawPixelOval(ctx, cx, cy, 36, 17, 'rgba(24, 28, 58, 0.88)');
        this.drawPixelOval(ctx, cx - 12, cy + 7, 22, 11, 'rgba(24, 28, 58, 0.88)');
      } else if (p.kind === 'sapling') {
        this.drawPixelOval(ctx, p.x + 12, p.y + 3, 16, 8, 'rgba(20, 34, 62, 0.82)');
      } else if (p.kind === 'ruin-pillar') {
        this.drawPixelOval(ctx, p.x + 12, p.y + 3, 14, 6, 'rgba(20, 34, 62, 0.80)');
      } else if (p.kind === 'moss-boulder') {
        this.drawPixelOval(ctx, p.x + 7, p.y + 2, 12, 5, 'rgba(20, 34, 62, 0.72)');
      } else if (p.kind === 'fallen-log') {
        this.drawPixelOval(ctx, p.x + 5, p.y + 4, 21, 5, 'rgba(20, 34, 62, 0.72)');
      } else if (p.kind === 'lantern' || p.kind === 'signpost') {
        this.drawPixelOval(ctx, p.x + 6, p.y + 2, 7, 3, 'rgba(20, 34, 62, 0.65)');
      }
    }

    // 2. Cliff angled east-south cast shadow onto lower meadow
    this.drawPixelOval(ctx, 278 + sx * 12, 118 + sy * 8, 92, 12, 'rgba(20, 34, 62, 0.72)');

    // 3. Animated Dappled Sunlight (Komorebi / 木漏れ日) leaf-gap cutouts gently drifting inside tree shadows!
    ctx.globalCompositeOperation = 'destination-out';
    const swayX = Math.round(Math.sin(timeSec * 0.9) * 2);
    const swayY = Math.round(Math.cos(timeSec * 0.7) * 1);
    const dapples: [number, number, number, number][] = [
      [96 + swayX, 126 + swayY, 6, 3],
      [118 - swayX, 134 + swayY, 5, 2],
      [88 + swayX, 142 - swayY, 4, 2],
      [130 + swayX, 128 + swayY, 4, 2],
      [438 + swayX, 122 + swayY, 5, 2],
      [452 - swayX, 130 - swayY, 4, 2],
    ];
    for (const [dx, dy, rx, ry] of dapples) {
      this.drawPixelOval(ctx, dx, dy, rx, ry, 'rgba(0,0,0,0.75)');
    }
    ctx.globalCompositeOperation = 'source-over';

    // Update fast O(1) alpha lookup table for real-time hero shade tinting!
    const data = ctx.getImageData(0, 0, W, H).data;
    for (let i = 0; i < W * H; i++) {
      this.shadowMaskAlpha[i] = data[i * 4 + 3];
    }
  }

  private drawWaterLayer(
    ctx: CanvasRenderingContext2D,
    world: GladeWorld,
    pack: AssetPack,
    worldPack: WorldLayerPack,
    opts: RenderOptions
  ): void {
    if (!opts.water || !isReady(worldPack.waterMask)) return;
    const t = world.timeSec;
    const rctx = this.reflectCtx;
    rctx.clearRect(0, 0, W, H);

    // A. Inverted Wavy Pixel Reflections of nearby Trees, Ruin Pillar, Lantern, Bridge, and Hero!
    // Uses soft vertical distance fade & max reach so stream-side trees reflect richly in the stream WITHOUT leaking into the distant pond!
    const drawInvertedReflect = (img: HTMLImageElement, dx: number, footY: number, alpha = 0.32, maxReachPx = 46) => {
      if (!isReady(img)) return;
      const rw = img.naturalWidth;
      const rh = img.naturalHeight;
      const refTopY = Math.round(footY);
      const maxRows = Math.min(rh, Math.floor(maxReachPx / 0.65));
      rctx.save();
      for (let row = 0; row < maxRows; row += 2) {
        const sy = rh - 1 - row;
        const fade = 1 - row / maxRows;
        rctx.globalAlpha = alpha * fade * fade;
        const wave = Math.round(Math.sin(t * 2.8 + row * 0.34 + dx * 0.05) * 1.15);
        rctx.drawImage(img, 0, sy - 1, rw, 2, Math.round(dx - rw / 2) + wave, refTopY + Math.floor(row * 0.65), rw, 2);
      }
      rctx.restore();
    };

    for (const p of LAYOUT.props) {
      if (!p.reflect) continue;
      if (p.kind === 'ancient-tree') drawInvertedReflect(pack.ancientTree, p.x, p.y + 8, 0.34, 48);
      else if (p.kind === 'blossom-tree') drawInvertedReflect(pack.blossomTree, p.x, p.y + 8, 0.34, 48);
      else if (p.kind === 'ruin-pillar') drawInvertedReflect(worldPack.ruinPillar, p.x, p.y - 34, 0.28, 30);
      else if (p.kind === 'lantern') drawInvertedReflect(worldPack.lantern, p.x, p.y - 26, 0.28, 24);
      else if (p.kind === 'moss-boulder') drawInvertedReflect(worldPack.mossBoulder, p.x, p.y + 2, 0.28, 22);
    }

    // Hero live water reflection when standing near north bank of stream or pond!
    const h = world.hero;
    if (h.elev === 0 && h.y < 215 && isReady(pack.heroSheet)) {
      const row = DIR_ROW[h.dir];
      const col = h.moving ? 2 + (Math.floor(h.walkTimer) % 4) : 0;
      rctx.save();
      rctx.globalAlpha = 0.36;
      const refY = Math.round(h.y + 2);
      for (let slice = 0; slice < 36; slice += 2) {
        const sy = row * 48 + (42 - slice);
        const wave = Math.round(Math.sin(t * 3.4 + slice * 0.4) * 1.1);
        rctx.drawImage(pack.heroSheet, col * 48, sy, 48, 2, Math.round(h.x - 24) + wave, refY + Math.floor(slice * 0.78), 48, 2);
      }
      rctx.restore();
    }

    // Bridge dark reflection right under planks
    const br = LAYOUT.bridge;
    rctx.fillStyle = 'rgba(18, 46, 72, 0.44)';
    rctx.fillRect(Math.round(br.cx - br.width / 2 + 4), Math.round(br.cy - br.height / 2 + 4), br.width + 2, br.height);

    // B. Animated Crisp Pixel Caustic Glints flowing eastward along stream spline
    for (let i = 0; i < 24; i++) {
      const frac = ((i / 24) + t * 0.045) % 1.0;
      const pt = world.sampleStreamAt(frac);
      const lane = ((i * 23) % 17) - 8;
      const wave = Math.sin(t * 3.0 + i * 1.7);
      if (wave > -0.25) {
        const gx = Math.round(pt.x);
        const gy = Math.round(pt.y + lane);
        const len = wave > 0.55 ? 6 : 4;
        rctx.fillStyle = wave > 0.6 ? '#f2fffb' : '#c4f2e8';
        rctx.fillRect(gx, gy, len, 1);
      }
    }

    // Pond subtle water shimmer lines
    const pd = LAYOUT.pond;
    for (let i = 0; i < 7; i++) {
      const ang = (i / 7) * Math.PI * 2 + 0.5;
      const gx = Math.round(pd.cx + Math.cos(ang) * pd.rx * 0.55 + Math.sin(t * 1.3 + i) * 2);
      const gy = Math.round(pd.cy + Math.sin(ang) * pd.ry * 0.48);
      if (Math.sin(t * 2.2 + i * 2.1) > 0.1) {
        rctx.fillStyle = '#c4f2e8';
        rctx.fillRect(gx, gy, 4, 1);
      }
    }

    // C. Drifting Cherry Petals riding the exact stream current!
    for (const sp of world.streamPetals) {
      const pt = world.sampleStreamAt(sp.t);
      const px = Math.round(pt.x);
      const py = Math.round(pt.y + sp.laneOffset + Math.sin(t * 2.5 + sp.phase) * 1.5);
      rctx.fillStyle = 'rgba(26, 68, 102, 0.55)';
      rctx.fillRect(px, py + 1, sp.size, 1);
      rctx.fillStyle = sp.color;
      rctx.fillRect(px, py, sp.size, 1);
    }

    // Clip strictly to exact 1:1 water-mask!
    rctx.globalCompositeOperation = 'destination-in';
    rctx.drawImage(worldPack.waterMask, 0, 0);
    rctx.globalCompositeOperation = 'source-over';

    ctx.drawImage(this.reflectCanvas, 0, 0);
  }

  private drawInteractiveGrass(ctx: CanvasRenderingContext2D, world: GladeWorld, elev: 0 | 1, opts: RenderOptions): void {
    const t = world.timeSec;
    for (const g of world.grassTufts) {
      const gElev: 0 | 1 = g.y < 92 && g.x > 170 && g.x < 365 ? 1 : 0;
      if (gElev !== elev) continue;
      const gx = Math.round(g.x);
      const gy = Math.round(g.y);
      const bend = opts.wildlife ? Math.round(g.bend) : 0;

      if (g.cut) {
        ctx.fillStyle = '#3b6956';
        ctx.fillRect(gx - 2, gy - 1, 5, 2);
        ctx.fillStyle = '#6ea862';
        ctx.fillRect(gx - 1, gy - 1, 3, 1);
        continue;
      }

      // Soft base shadow
      ctx.fillStyle = 'rgba(24, 48, 52, 0.35)';
      ctx.fillRect(gx - 3, gy, 7, 2);

      if (g.kind === 'reed') {
        // Tall swaying lakeside reeds
        ctx.fillStyle = '#244d52';
        ctx.fillRect(gx - 2, gy - 5, 1, 6);
        ctx.fillRect(gx + 1, gy - 4, 1, 5);
        ctx.fillStyle = '#5f9a5c';
        ctx.fillRect(gx - 2 + bend, gy - 9, 1, 5);
        ctx.fillRect(gx + bend, gy - 10, 1, 7);
        ctx.fillRect(gx + 2 + bend, gy - 7, 1, 4);
        ctx.fillStyle = '#a4d16c';
        ctx.fillRect(gx + bend, gy - 11, 1, 2);
        ctx.fillStyle = '#94634c';
        ctx.fillRect(gx - 2 + bend, gy - 10, 1, 2); // cattail tip!
      } else {
        // Lush interactive grass clump
        ctx.fillStyle = '#244d52';
        ctx.fillRect(gx - 3, gy - 2, 7, 3);
        ctx.fillStyle = '#4c8f5e';
        ctx.fillRect(gx - 3 + Math.round(bend * 0.5), gy - 5, 2, 4);
        ctx.fillRect(gx + Math.round(bend * 0.5), gy - 6, 2, 5);
        ctx.fillRect(gx + 2 + Math.round(bend * 0.5), gy - 4, 2, 3);
        ctx.fillStyle = '#9dcc6f';
        ctx.fillRect(gx - 2 + bend, gy - 6, 1, 2);
        ctx.fillRect(gx + bend, gy - 7, 2, 2);
        ctx.fillRect(gx + 2 + bend, gy - 5, 1, 2);

        if (g.kind.startsWith('flower')) {
          const petal =
            g.kind === 'flower-pink' ? '#f9bcc2' : g.kind === 'flower-gold' ? '#fce68a' : '#fff9d6';
          const shade =
            g.kind === 'flower-pink' ? '#e2849a' : g.kind === 'flower-gold' ? '#f2be4e' : '#dcdcd4';
          const fx = gx + bend + Math.round(Math.sin(t * 2 + g.seed) * 0.4);
          ctx.fillStyle = shade;
          ctx.fillRect(fx - 2, gy - 7, 3, 2);
          ctx.fillStyle = petal;
          ctx.fillRect(fx - 1, gy - 8, 2, 2);
          ctx.fillRect(fx + 2, gy - 6, 2, 2);
        }
      }
    }
  }

  private drawGuardian(ctx: CanvasRenderingContext2D, world: GladeWorld, pack: AssetPack, isHybrid: boolean): void {
    const g = world.guardian;
    const t = world.timeSec;
    const hover = Math.round(Math.sin(t * 2.1) * 2.5);
    const wingBobL = Math.round(Math.sin(t * 2.1 - 0.85) * 3.0);
    const wingBobR = Math.round(Math.sin(t * 2.1 - 1.15) * 3.0);
    const wingSpread = Math.round(Math.sin(t * 1.4) * 1.5 + g.awakeAmount * 2.5 + g.pulse * 4);
    const tailBob = Math.round(Math.sin(t * 2.6 + 1.0) * 2.0);

    // Floating ground shadow on altar (shrinks slightly as guardian hovers higher!)
    const shRx = 20 - Math.round(hover * 0.6);
    this.drawPixelOval(ctx, g.x, g.y + 3, shRx, 8, 'rgba(20, 34, 62, 0.42)');

    // Soft sanctuary mana halo beneath guardian
    const glowAlpha = 0.16 + Math.sin(t * 3.2) * 0.05 + g.awakeAmount * 0.14 + g.pulse * 0.25;
    this.drawPixelOval(ctx, g.x, g.y + 1, 24, 10, `rgba(101, 226, 222, ${glowAlpha.toFixed(2)})`);

    const anchorX = Math.round(g.x);
    const anchorY = Math.round(g.y - 28 + hover);

    if (isHybrid && pack.guardianMeta) {
      const m = pack.guardianMeta.parts;
      const drawPart = (img: HTMLImageElement, key: keyof GuardianMeta['parts'], ox: number, oy: number) => {
        if (!isReady(img) || !m[key]) return;
        const p = m[key];
        ctx.drawImage(img, anchorX + p.ox + ox, anchorY + p.oy + oy);
      };
      drawPart(pack.guardianTail, 'tail', 0, tailBob);
      drawPart(pack.guardianWingL, 'wing-l', -wingSpread, wingBobL);
      drawPart(pack.guardianWingR, 'wing-r', wingSpread, wingBobR);
      drawPart(pack.guardianTorso, 'torso', 0, 0);
    } else {
      // Track 1 Pure Code Multi-Part Guardian (scaled cleanly to match 96px landmark boss frame!)
      if (isReady(pack.guardianTail)) {
        ctx.drawImage(pack.guardianTail, anchorX - 11, anchorY + 20 + tailBob, 22, 18);
      }
      if (isReady(pack.guardianWingL)) {
        ctx.drawImage(pack.guardianWingL, anchorX - 46 - wingSpread, anchorY - 22 + wingBobL, 34, 46);
      }
      if (isReady(pack.guardianWingR)) {
        ctx.drawImage(pack.guardianWingR, anchorX + 12 + wingSpread, anchorY - 22 + wingBobR, 34, 46);
      }
      if (isReady(pack.guardianTorso)) {
        ctx.drawImage(pack.guardianTorso, anchorX - 24, anchorY - 32, 48, 62);
      }
    }

    // Orbiting 1px mana rune motes around the Guardian!
    for (let i = 0; i < 4; i++) {
      const ang = t * 1.45 + (i * Math.PI) / 2;
      const mx = Math.round(g.x + Math.cos(ang) * 34);
      const my = Math.round(anchorY + Math.sin(ang) * 12);
      ctx.fillStyle = i % 2 === 0 ? '#bdfcf0' : '#fce68a';
      ctx.fillRect(mx, my, 2, 2);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(mx, my, 1, 1);
    }
  }

  private drawHero(ctx: CanvasRenderingContext2D, world: GladeWorld, pack: AssetPack, opts: RenderOptions): void {
    const h = world.hero;
    const hx = Math.round(h.x);
    const hy = Math.round(h.y);

    // Crisp contact shadow beneath feet
    this.drawPixelOval(ctx, hx, hy + 1, 9, 4, 'rgba(20, 34, 62, 0.42)');

    const row = DIR_ROW[h.dir];
    let srcImg: HTMLImageElement;
    let col = 0;

    if (h.slashTimer > 0 && isReady(pack.heroSlash)) {
      srcImg = pack.heroSlash;
      const prog = 1 - h.slashTimer / h.slashDuration;
      col = prog < 0.2 ? 0 : prog < 0.72 ? 1 : 2;
    } else if (isReady(pack.heroSheet)) {
      srcImg = pack.heroSheet;
      if (h.moving) col = 2 + (Math.floor(h.walkTimer) % 4);
      else col = h.isBlinking ? 1 : 0;
    } else {
      return;
    }

    const drawX = hx - 24;
    const drawY = hy - 42;

    // REAL-TIME SHADOW-MASK ENVIRONMENTAL TINTING (Sea of Stars / Eastward signature detail!)
    if (opts.shadows && h.inShadeAmount > 0.06) {
      const actx = this.actorTintCtx;
      actx.clearRect(0, 0, 48, 48);
      actx.globalCompositeOperation = 'source-over';
      actx.drawImage(srcImg, col * 48, row * 48, 48, 48, 0, 0, 48, 48);
      actx.globalCompositeOperation = 'source-atop';
      actx.fillStyle = `rgba(22, 48, 92, ${(h.inShadeAmount * 0.34).toFixed(3)})`;
      actx.fillRect(0, 0, 48, 48);
      actx.globalCompositeOperation = 'source-over';
      ctx.drawImage(this.actorTintCanvas, drawX, drawY);
    } else {
      ctx.drawImage(srcImg, col * 48, row * 48, 48, 48, drawX, drawY, 48, 48);
    }
  }

  private drawWildlife(ctx: CanvasRenderingContext2D, world: GladeWorld, opts: RenderOptions): void {
    if (!opts.wildlife) return;
    const t = world.timeSec;

    // Perched & flying forest songbirds
    for (const b of world.birds) {
      const bx = Math.round(b.x);
      const by = Math.round(b.y - b.z - b.hopZ);
      // Shadow on ground
      if (b.z < 45) {
        ctx.fillStyle = 'rgba(20, 34, 62, 0.35)';
        ctx.fillRect(bx - 2, Math.round(b.y), 4, 1);
      }
      if (b.flying) {
        const up = Math.sin(b.wingPhase) > 0;
        ctx.fillStyle = '#445578';
        ctx.fillRect(bx - 2, by, 5, 2);
        ctx.fillStyle = '#f5f0df';
        ctx.fillRect(bx - 1, by + 1, 3, 1);
        ctx.fillStyle = '#7086ab';
        if (up) {
          ctx.fillRect(bx - 4, by - 2, 3, 2);
          ctx.fillRect(bx + 2, by - 2, 3, 2);
        } else {
          ctx.fillRect(bx - 4, by + 1, 3, 2);
          ctx.fillRect(bx + 2, by + 1, 3, 2);
        }
      } else {
        const f = b.facing;
        ctx.fillStyle = '#181d30';
        ctx.fillRect(bx - 1, by + 1, 1, 2);
        ctx.fillRect(bx + 1, by + 1, 1, 2);
        ctx.fillStyle = '#445578';
        ctx.fillRect(bx - 2, by - 2, 5, 3);
        ctx.fillStyle = '#d94848'; // tiny robin breast!
        ctx.fillRect(f > 0 ? bx : bx - 1, by - 1, 2, 2);
        ctx.fillStyle = '#fce68a'; // beak
        ctx.fillRect(f > 0 ? bx + 3 : bx - 3, by - 2, 1, 1);
      }
    }

    // Butterflies
    for (const bf of world.butterflies) {
      const x = Math.round(bf.x);
      const y = Math.round(bf.y);
      const open = Math.sin(t * 14 + bf.phase) > 0;
      ctx.fillStyle = 'rgba(20, 34, 62, 0.25)';
      ctx.fillRect(x, y + 7, 2, 1);
      ctx.fillStyle = bf.color;
      if (open) {
        ctx.fillRect(x - 2, y - 1, 2, 2);
        ctx.fillRect(x + 1, y - 1, 2, 2);
      } else {
        ctx.fillRect(x, y - 2, 1, 3);
      }
      ctx.fillStyle = '#181d30';
      ctx.fillRect(x, y, 1, 1);
    }

    // Skimming pond/stream dragonflies
    for (const df of world.dragonflies) {
      const x = Math.round(df.x);
      const y = Math.round(df.y);
      ctx.fillStyle = '#2da1b8';
      ctx.fillRect(x - 2, y, 5, 1);
      ctx.fillStyle = '#bdfcf0';
      const wOff = Math.sin(df.phase) > 0 ? -1 : 1;
      ctx.fillRect(x - 1, y + wOff, 3, 1);
    }

    // Drifting golden sunbeam pollen motes
    for (const pm of world.pollen) {
      const px = Math.round(pm.x);
      const py = Math.round(pm.y);
      const pulse = 0.35 + Math.sin(t * 2.4 + pm.phase) * 0.35;
      // Brighter when passing through diagonal upper-left sunbeams!
      const inBeam = px < 260 && py < 190 && Math.abs((px * 0.65 - py) + 10) < 65;
      const alpha = Math.min(0.95, pulse + (inBeam ? 0.4 : 0));
      ctx.fillStyle = inBeam ? `rgba(255, 249, 214, ${alpha.toFixed(2)})` : `rgba(252, 230, 138, ${(alpha * 0.6).toFixed(2)})`;
      ctx.fillRect(px, py, pm.size, pm.size);
    }
  }

  private drawAtmosphere(ctx: CanvasRenderingContext2D, world: GladeWorld, opts: RenderOptions): void {
    if (!opts.atmosphere) return;
    const t = world.timeSec;

    // 1. Diagonal Warm Golden Sunbeams (soft 2-step feathered pixel bands from upper-left!)
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const rays: [number, number, number][] = [
      [18, 36, 0.048],
      [82, 24, 0.042],
      [146, 28, 0.036],
      [332, 26, 0.028],
    ];
    for (const [startX, bandW, baseA] of rays) {
      const shimmer = baseA * (0.85 + Math.sin(t * 1.1 + startX * 0.04) * 0.15);
      for (let y = 0; y < 210; y += 2) {
        const x = Math.round(startX + y * 0.72);
        const outerW = Math.round(bandW * (1 - y / 270));
        const innerW = Math.round(outerW * 0.5);
        if (outerW > 2) {
          ctx.fillStyle = `rgba(255, 244, 186, ${(shimmer * 0.65).toFixed(3)})`;
          ctx.fillRect(x, y, outerW, 2);
          ctx.fillStyle = `rgba(255, 248, 206, ${shimmer.toFixed(3)})`;
          ctx.fillRect(x + Math.floor((outerW - innerW) / 2), y, innerW, 2);
        }
      }
    }

    // 2. Subtle Warm Amber Stone Lantern Glow (never bleaches crisp lantern stone pixels!)
    for (const p of LAYOUT.props) {
      if (p.kind !== 'lantern') continue;
      const flick = Math.sin(t * 7.5 + p.x) * 0.014 + Math.cos(t * 13 + p.y) * 0.008;
      const lx = p.x;
      const ly = p.y - 13;
      this.drawPixelOval(ctx, lx, ly + 8, 22, 11, `rgba(255, 204, 96, ${(0.055 + flick).toFixed(3)})`);
      this.drawPixelOval(ctx, lx, ly, 12, 8, `rgba(255, 218, 120, ${(0.085 + flick).toFixed(3)})`);
      this.drawPixelOval(ctx, lx, ly, 4, 3, `rgba(255, 246, 198, ${(0.14 + flick).toFixed(3)})`);
    }
    ctx.restore();

    // 3. Subtle Foreground Parallax Canopy Leaf Silhouettes tucked in bottom-left / bottom-right corners!
    const sway = Math.round(Math.sin(t * 1.4) * 1.2);
    const drawCornerCluster = (cx: number, cy: number, rx: number, ry: number) => {
      this.drawPixelOval(ctx, cx + sway, cy, rx, ry, 'rgba(18, 36, 48, 0.68)');
      this.drawPixelOval(ctx, cx + sway - 2, cy - 2, Math.max(4, rx - 4), Math.max(3, ry - 3), 'rgba(28, 62, 66, 0.55)');
    };
    drawCornerCluster(8, 268, 22, 11);
    drawCornerCluster(28, 272, 16, 8);
    drawCornerCluster(472, 268, 24, 12);
    drawCornerCluster(450, 273, 16, 8);
    drawCornerCluster(476, 6, 18, 10);
  }

  private drawPixelHud(ctx: CanvasRenderingContext2D, world: GladeWorld, pack: AssetPack, opts: RenderOptions): void {
    if (!opts.hud) return;
    const h = world.hero;

    // Hand-pixeled RPG Portrait Frame + HP Hearts + MP Mana Gem Bar (100% 1:1 native 480x270 pixel art!)
    const fx = 6;
    const fy = 6;
    const fw = 38;
    const fh = 38;

    // Drop shadow
    ctx.fillStyle = 'rgba(14, 18, 30, 0.55)';
    ctx.fillRect(fx + 2, fy + 2, fw, fh);

    // Ornate wood & brass pixel border
    ctx.fillStyle = '#181d30';
    ctx.fillRect(fx, fy, fw, fh);
    ctx.fillStyle = '#94634c';
    ctx.fillRect(fx + 1, fy + 1, fw - 2, fh - 2);
    ctx.fillStyle = '#f2be4e';
    ctx.fillRect(fx + 1, fy + 1, fw - 2, 1);
    ctx.fillRect(fx + 1, fy + 1, 1, fh - 2);
    ctx.fillStyle = '#4a3037';
    ctx.fillRect(fx + 1, fy + fh - 2, fw - 2, 1);
    ctx.fillRect(fx + fw - 2, fy + 1, 1, fh - 2);

    // Brass corner rivets
    for (const [rx, ry] of [[fx + 1, fy + 1], [fx + fw - 3, fy + 1], [fx + 1, fy + fh - 3], [fx + fw - 3, fy + fh - 3]]) {
      ctx.fillStyle = '#fce68a';
      ctx.fillRect(rx, ry, 2, 2);
    }

    // Inner warm parchment-slate portrait backdrop
    ctx.fillStyle = h.inShadeAmount > 0.35 ? '#263952' : '#32485c';
    ctx.fillRect(fx + 3, fy + 3, 32, 32);
    ctx.fillStyle = h.inShadeAmount > 0.35 ? '#35506d' : '#4a6b7c';
    ctx.fillRect(fx + 4, fy + 4, 30, 14);

    // Live reactive 32x32 Hero Face Portrait!
    if (isReady(pack.portraitSheet)) {
      const [sx, sy] = MOOD_POS[h.mood];
      ctx.drawImage(pack.portraitSheet, sx, sy, 32, 32, fx + 3, fy + 3, 32, 32);
    }

    // Status plaque to the right of portrait (compact sleek JRPG bar!)
    const bx = fx + fw + 2;
    const by = fy + 6;
    ctx.fillStyle = 'rgba(18, 24, 40, 0.76)';
    ctx.fillRect(bx, by, 66, 25);
    ctx.fillStyle = '#4a3037';
    ctx.fillRect(bx, by, 66, 1);
    ctx.fillRect(bx, by + 24, 66, 1);
    ctx.fillRect(bx, by, 1, 25);
    ctx.fillRect(bx + 65, by, 1, 25);
    ctx.fillStyle = '#d68635';
    ctx.fillRect(bx + 1, by + 1, 64, 1);

    // Pixel Hearts (6 crisp ruby hearts)
    for (let i = 0; i < h.maxHp; i++) {
      const hx = bx + 4 + i * 9;
      const hy = by + 5;
      const filled = i < h.hp;
      ctx.fillStyle = '#181d30';
      ctx.fillRect(hx, hy + 1, 7, 3);
      ctx.fillRect(hx + 1, hy, 2, 5);
      ctx.fillRect(hx + 4, hy, 2, 5);
      ctx.fillRect(hx + 2, hy + 4, 3, 2);
      ctx.fillRect(hx + 3, hy + 5, 1, 2);

      ctx.fillStyle = filled ? '#d94848' : '#3c445c';
      ctx.fillRect(hx + 1, hy + 1, 2, 3);
      ctx.fillRect(hx + 4, hy + 1, 2, 3);
      ctx.fillRect(hx + 2, hy + 2, 3, 3);
      ctx.fillRect(hx + 3, hy + 5, 1, 1);
      if (filled) {
        ctx.fillStyle = '#f57e64';
        ctx.fillRect(hx + 1, hy + 1, 1, 1);
      }
    }

    // Glowing Mana Bar (crisp pixel segments)
    const mx = bx + 4;
    const my = by + 15;
    ctx.fillStyle = '#181d30';
    ctx.fillRect(mx, my, 56, 6);
    ctx.fillStyle = '#1d5a78';
    ctx.fillRect(mx + 1, my + 1, 54, 4);
    const manaW = Math.round((h.mp / h.maxMp) * 54);
    ctx.fillStyle = '#2da1b8';
    ctx.fillRect(mx + 1, my + 1, manaW, 4);
    ctx.fillStyle = '#65e2de';
    ctx.fillRect(mx + 1, my + 1, manaW, 2);
    ctx.fillStyle = '#bdfcf0';
    ctx.fillRect(mx + 1, my + 1, Math.max(0, manaW - 2), 1);
  }

  private renderSceneInto(
    ctx: CanvasRenderingContext2D,
    world: GladeWorld,
    pack: AssetPack,
    worldPack: WorldLayerPack,
    isHybrid: boolean,
    isLayered25: boolean,
    opts: RenderOptions
  ): void {
    ctx.clearRect(0, 0, W, H);

    // Subtle pixel-snapped screen shake on sword slash
    const shakeX = world.shakeTime > 0 ? Math.round((Math.random() - 0.5) * 2) : 0;
    const shakeY = world.shakeTime > 0 ? Math.round((Math.random() - 0.5) * 2) : 0;
    ctx.save();
    ctx.translate(shakeX, shakeY);

    // 1. Ground Base (Track 1/2: procedural ground-base | Track 2.5: hand-pixeled AI empty terrain base!)
    if (isReady(worldPack.groundBase)) {
      ctx.drawImage(worldPack.groundBase, 0, 0);
    }

    // 2. Real-Time Water Reflections, Caustics & Drifting Stream Petals (clipped strictly to matching water-mask!)
    this.drawWaterLayer(ctx, world, pack, worldPack, opts);

    // 3. Stepping Stones & 1:1 Pixel Wooden Bridge
    if (isReady(worldPack.stepStone)) {
      for (const st of LAYOUT.stepStones) {
        ctx.drawImage(worldPack.stepStone, Math.round(st.x - 11), Math.round(st.y - 8));
      }
    }
    if (isReady(worldPack.bridge)) {
      const br = LAYOUT.bridge;
      ctx.drawImage(worldPack.bridge, Math.round(br.cx - worldPack.bridge.naturalWidth / 2), Math.round(br.cy - worldPack.bridge.naturalHeight / 2));
    }

    // 4. Unified Upper-Left Sunlight Cast Canopy & Cliff Shadows + Komorebi Dapples!
    if (opts.shadows) {
      ctx.save();
      ctx.globalAlpha = isLayered25 ? 0.30 : 0.34;
      ctx.drawImage(this.shadowCanvas, 0, 0);
      ctx.restore();
    }

    // 5. Elevated Sanctuary Terrace Overlay (for Track 1/2; Track 2.5 integrates terrace seamlessly into terrain-base!)
    if (worldPack.terraceOverlay && isReady(worldPack.terraceOverlay)) {
      ctx.drawImage(worldPack.terraceOverlay, 0, 0);
    }

    // 6. Interactive Grass/Flowers (elev 0 & elev 1)
    this.drawInteractiveGrass(ctx, world, 0, opts);
    this.drawInteractiveGrass(ctx, world, 1, opts);

    // 7. Depth-Sorted Props, Articulated Guardian Boss & Playable Hero!
    type DrawItem = { sortY: number; draw: () => void };
    const items: DrawItem[] = [];

    for (const p of LAYOUT.props) {
      const img = this.getPropImage(p.kind, pack, worldPack);
      items.push({
        sortY: p.y + (p.elev === 1 ? -120 : 0),
        draw: () => {
          if (!isReady(img)) return;
          const sway =
            p.kind === 'ancient-tree' || p.kind === 'blossom-tree' || p.kind === 'sapling'
              ? Math.round(Math.sin(world.timeSec * 1.5 + p.x * 0.05) * 0.5)
              : 0;
          // Grounded contact shadow right under trunk/base
          if (p.kind !== 'ruin-arch') {
            this.drawPixelOval(ctx, p.x, p.y + 1, p.radius * 1.15, p.radius * 0.45, 'rgba(18, 34, 52, 0.35)');
          }
          const footPad = p.kind === 'ancient-tree' || p.kind === 'blossom-tree' ? 5 : 3;
          ctx.drawImage(img, Math.round(p.x - img.naturalWidth / 2) + sway, Math.round(p.y - img.naturalHeight + footPad));
        },
      });
    }

    // Guardian Boss (elev 1, drawn right in front of ruin-arch)
    items.push({
      sortY: world.guardian.y - 120 + 2,
      draw: () => this.drawGuardian(ctx, world, pack, isHybrid),
    });

    // Playable Hero
    items.push({
      sortY: world.hero.y + (world.hero.elev === 1 ? -120 : 0),
      draw: () => this.drawHero(ctx, world, pack, opts),
    });

    items.sort((a, b) => a.sortY - b.sortY);
    for (const it of items) it.draw();

    // 8. World Particles (leaf bursts, slash sparks, footstep dust)
    for (const pt of world.particles) {
      const alpha = 1 - pt.life / pt.maxLife;
      ctx.fillStyle = pt.color;
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.fillRect(Math.round(pt.x), Math.round(pt.y), pt.size, pt.size);
    }
    ctx.globalAlpha = 1;

    // 9. Living Ambient Wildlife (birds, butterflies, dragonflies, golden pollen)
    this.drawWildlife(ctx, world, opts);

    // 10. Diagonal Warm Golden Sunbeams + Lantern Light Pools + Foreground Framing Leaves
    this.drawAtmosphere(ctx, world, opts);

    ctx.restore();

    // 11. Cohesive 100% Pixel-Art HUD (unshaken!)
    this.drawPixelHud(ctx, world, pack, opts);
  }

  public render(
    targetCtx: CanvasRenderingContext2D,
    world: GladeWorld,
    track: TrackMode,
    splitPct: number,
    opts: RenderOptions
  ): void {
    this.rebuildShadowMask(world.timeSec, opts.shadows);
    targetCtx.imageSmoothingEnabled = false;

    if (track === 'code') {
      this.renderSceneInto(targetCtx, world, this.codePack, this.shared.codeWorld, false, false, opts);
      return;
    }

    if (track === 'hybrid') {
      this.renderSceneInto(targetCtx, world, this.hybridPack, this.shared.codeWorld, true, false, opts);
      return;
    }

    if (track === 'hybrid25') {
      this.renderSceneInto(targetCtx, world, this.hybridPack, this.shared.layered25World, true, true, opts);
      return;
    }

    if (track === 'ref') {
      targetCtx.clearRect(0, 0, W, H);
      if (isReady(this.shared.track3Ref)) {
        targetCtx.drawImage(this.shared.track3Ref, 0, 0, W, H);
      }
      return;
    }

    // Live Pixel-Aligned Split-Screen Comparison!
    const splitX = Math.max(0, Math.min(W, Math.round((splitPct / 100) * W)));
    if (track === 'split-2-25') {
      this.renderSceneInto(this.ctxA, world, this.hybridPack, this.shared.codeWorld, true, false, opts);
      this.renderSceneInto(this.ctxB, world, this.hybridPack, this.shared.layered25World, true, true, opts);
    } else {
      // split-25-3: Left = Track 2.5 Layered AI Playable, Right = Track 3 AI Static Target Reference
      this.renderSceneInto(this.ctxA, world, this.hybridPack, this.shared.layered25World, true, true, opts);
      this.ctxB.clearRect(0, 0, W, H);
      if (isReady(this.shared.track3Ref)) {
        this.ctxB.drawImage(this.shared.track3Ref, 0, 0, W, H);
      }
    }

    targetCtx.clearRect(0, 0, W, H);
    if (splitX > 0) {
      targetCtx.drawImage(this.bufA, 0, 0, splitX, H, 0, 0, splitX, H);
    }
    if (splitX < W) {
      targetCtx.drawImage(this.bufB, splitX, 0, W - splitX, H, splitX, 0, W - splitX, H);
    }

    // Crisp 1px split divider line with diamond handle
    targetCtx.fillStyle = '#181d30';
    targetCtx.fillRect(splitX - 1, 0, 3, H);
    targetCtx.fillStyle = '#65e2de';
    targetCtx.fillRect(splitX, 0, 1, H);
    targetCtx.fillStyle = '#ffffff';
    targetCtx.fillRect(splitX - 1, Math.floor(H / 2) - 4, 3, 9);
  }
}
