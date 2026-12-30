import './stage.css';

const W = 480;
const H = 270;

type Dir4 = 'S' | 'E' | 'N' | 'W';
type PortraitMood = 'normal' | 'battle' | 'smile' | 'wow';
type AreaTheme = 'sunlit-meadow' | 'waterfall-forest' | 'crystal-sanctum';

interface PartDef {
  id: string;
  label: string;
  file: string;
  x: number;
  y: number;
  w: number;
  h: number;
  anchorX: number;
  anchorY: number;
  layer: 'prop' | 'bridge' | 'guardian';
  colliderRadius: number;
  castShadow: boolean;
  reflect: boolean;
  shrineId: string | null;
}

interface PortalDef {
  id: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  targetArea: string;
  spawnX: number;
  spawnY: number;
  spawnDir: Dir4;
  requiresInteract?: boolean;
}

interface LightDef {
  x: number;
  y: number;
  radius: number;
  color: string;
}

interface AreaDef {
  id: string;
  name: string;
  subtitle: string;
  theme: AreaTheme;
  cleanBg: string;
  waterMask: string;
  waterfallMask: string | null;
  parts: PartDef[];
  defaultSpawn: { x: number; y: number };
  portals: PortalDef[];
  lights: LightDef[];
}

interface StageManifest {
  width: number;
  height: number;
  startArea: string;
  areas: AreaDef[];
}

interface LoadedPart extends PartDef {
  img: HTMLImageElement;
}

interface LoadedArea extends AreaDef {
  cleanBgImg: HTMLImageElement;
  waterMaskImg: HTMLImageElement;
  waterfallMaskImg: HTMLImageElement | null;
  waterAlpha: Uint8Array;
  waterReady: boolean;
  loadedParts: LoadedPart[];
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: string;
  size: number;
}

interface Shockwave {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  life: number;
  maxLife: number;
  color: string;
}

interface AmbientParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  phase: number;
  color: string;
  size: number;
  kind: 'pollen' | 'petal' | 'butterfly' | 'mist' | 'ember' | 'firefly';
}

const DIR_ROW: Record<Dir4, number> = { S: 0, E: 1, N: 2, W: 3 };
const MOOD_POS: Record<PortraitMood, [number, number]> = {
  normal: [0, 0],
  battle: [32, 0],
  smile: [0, 32],
  wow: [32, 32],
};

// Baked wall-hugging crystal cluster colliders in Area 3 (intentionally baked in Clean-BG to preserve colored bounce light!)
const AREA3_WALL_CRYSTALS: [number, number, number][] = [
  [56, 70, 15],
  [164, 68, 14],
  [316, 68, 14],
  [424, 70, 15],
  [58, 224, 15],
  [422, 224, 15],
];

function loadImg(url: string): HTMLImageElement {
  const img = new Image();
  img.src = url;
  return img;
}

function isReady(img: HTMLImageElement | null | undefined): img is HTMLImageElement {
  return Boolean(img && img.complete && img.naturalWidth > 0);
}

function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 0.0001) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function makeBuf(w: number, h: number): { c: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = false;
  return { c, ctx };
}

function drawPixelOval(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  color: string
): void {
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

class Stage5App {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private appEl: HTMLElement;
  private viewportEl: HTMLElement;
  private pureHintEl: HTMLElement;
  private promptEl: HTMLElement;
  private shrineCountEl: HTMLElement;
  private chkFx: HTMLInputElement;
  private chkDebug: HTMLInputElement;
  private areaButtons: HTMLButtonElement[];

  // Shared hero assets
  private heroSheet = loadImg('./assets/hybrid/hero-sheet.png');
  private heroSlash = loadImg('./assets/hybrid/hero-slash.png');
  private portraitSheet = loadImg('./assets/hybrid/portrait-sheet.png');

  // Offscreen render buffers
  private reflectBuf = makeBuf(W, H);
  private waterfallBuf = makeBuf(W, H);
  private shadowBuf = makeBuf(W, H);
  private actorTintBuf = makeBuf(48, 48);
  private shadowAlpha = new Uint8Array(W * H);

  private areas = new Map<string, LoadedArea>();
  private currentAreaId = 'area1';
  private awakenedShrines = new Set<string>();

  private hero = {
    x: 240,
    y: 216,
    dir: 'S' as Dir4,
    moving: false,
    walkTimer: 0,
    blinkTimer: 2.2,
    isBlinking: false,
    slashTimer: 0,
    slashDuration: 0.28,
    mood: 'normal' as PortraitMood,
    moodTimer: 0,
    shadeAmount: 0,
    hp: 6,
    maxHp: 6,
    mp: 100,
    maxMp: 100,
  };

  private keys = new Set<string>();
  private fxEnabled = true;
  private debugEnabled = false;
  private pureMode = false;

  private timeSec = 0;
  private shakeTime = 0;
  private portalCooldown = 0;
  private bannerTitle = '';
  private bannerSub = '';
  private bannerTimer = 0;

  private transition: {
    active: boolean;
    phase: 'out' | 'in';
    progress: number;
    duration: number;
    targetArea: string;
    spawnX: number;
    spawnY: number;
    spawnDir: Dir4;
  } = {
    active: false,
    phase: 'out',
    progress: 0,
    duration: 0.18,
    targetArea: 'area1',
    spawnX: 240,
    spawnY: 216,
    spawnDir: 'S',
  };

  private sparks: Spark[] = [];
  private shockwaves: Shockwave[] = [];
  private ambients: AmbientParticle[] = [];
  private lastTs = performance.now();

  constructor() {
    this.canvas = document.getElementById('stage-canvas') as HTMLCanvasElement;
    this.ctx = this.canvas.getContext('2d')!;
    this.ctx.imageSmoothingEnabled = false;

    this.appEl = document.getElementById('stage-app')!;
    this.viewportEl = document.getElementById('st-viewport')!;
    this.pureHintEl = document.getElementById('st-pure-hint')!;
    this.promptEl = document.getElementById('st-prompt')!;
    this.shrineCountEl = document.getElementById('st-shrine-count')!;
    this.chkFx = document.getElementById('st-chk-fx') as HTMLInputElement;
    this.chkDebug = document.getElementById('st-chk-debug') as HTMLInputElement;
    this.areaButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.st-pill'));

    this.bindUI();
    this.syncCanvasScale();
    this.exposeDebugAPI();
    void this.init();
  }

  private bindUI(): void {
    window.addEventListener('resize', () => this.syncCanvasScale());

    for (const btn of this.areaButtons) {
      btn.addEventListener('click', () => {
        const target = btn.dataset.area;
        if (target && target !== this.currentAreaId) {
          this.quickJump(target);
        }
      });
    }

    document.getElementById('st-pure-btn')?.addEventListener('click', () => this.togglePure());

    this.chkFx.addEventListener('change', () => {
      this.fxEnabled = this.chkFx.checked;
    });
    this.chkDebug.addEventListener('change', () => {
      this.debugEnabled = this.chkDebug.checked;
    });

    window.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) {
        e.preventDefault();
      }
      this.keys.add(k);

      if (k === ' ' || k === 'e' || k === 'j') {
        this.triggerInteractOrSlash(k === 'e');
      } else if (k === '1') {
        this.quickJump('area1');
      } else if (k === '2') {
        this.quickJump('area2');
      } else if (k === '3') {
        this.quickJump('area3');
      } else if (k === 'h') {
        this.togglePure();
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.key.toLowerCase());
    });

    this.canvas.addEventListener('pointerdown', () => {
      this.triggerInteractOrSlash(false);
    });
  }

  private syncCanvasScale(): void {
    const rect = this.viewportEl.getBoundingClientRect();
    const availW = Math.max(480, rect.width);
    const availH = Math.max(270, rect.height);
    const intScale = Math.floor(Math.min(availW / W, availH / H));
    let dispW: number;
    let dispH: number;
    if (intScale >= 2) {
      dispW = W * intScale;
      dispH = H * intScale;
    } else {
      const s = Math.min(availW / W, availH / H);
      dispW = Math.floor(W * s);
      dispH = Math.floor(H * s);
    }
    this.canvas.style.width = `${dispW}px`;
    this.canvas.style.height = `${dispH}px`;
  }

  private togglePure(): void {
    this.pureMode = !this.pureMode;
    this.appEl.classList.toggle('pure-mode', this.pureMode);
    this.pureHintEl.classList.toggle('hidden', !this.pureMode);
    this.syncCanvasScale();
  }

  private async init(): Promise<void> {
    const resp = await fetch('./assets/stage/stage-manifest.json');
    const manifest = (await resp.json()) as StageManifest;

    for (const rawArea of manifest.areas) {
      // Fine-tune portal hitboxes and return spawns for butter-smooth traversal
      const area: AreaDef = {
        ...rawArea,
        portals: rawArea.portals.map((p) => {
          if (rawArea.id === 'area1' && p.id === 'to-area3') {
            return { ...p, x: 242, y: 38, w: 60, h: 24, spawnX: 240, spawnY: 244, spawnDir: 'N' };
          }
          if (rawArea.id === 'area1' && p.id === 'to-area2') {
            return { ...p, x: 456, y: 214, w: 24, h: 52, spawnX: 30, spawnY: 212, spawnDir: 'E' };
          }
          if (rawArea.id === 'area2' && p.id === 'to-area1') {
            return { ...p, x: 0, y: 188, w: 20, h: 50, spawnX: 440, spawnY: 238, spawnDir: 'W' };
          }
          if (rawArea.id === 'area3' && p.id === 'to-area1') {
            return { ...p, x: 208, y: 252, w: 64, h: 18, spawnX: 240, spawnY: 86, spawnDir: 'S' };
          }
          return p;
        }),
      };

      const cleanBgImg = loadImg(`./assets/stage/${area.cleanBg}`);
      const waterMaskImg = loadImg(`./assets/stage/${area.waterMask}`);
      const waterfallMaskImg = area.waterfallMask ? loadImg(`./assets/stage/${area.waterfallMask}`) : null;
      const loadedParts: LoadedPart[] = area.parts.map((pt) => ({
        ...pt,
        img: loadImg(`./assets/stage/${pt.file}`),
      }));

      const loaded: LoadedArea = {
        ...area,
        cleanBgImg,
        waterMaskImg,
        waterfallMaskImg,
        waterAlpha: new Uint8Array(W * H),
        waterReady: false,
        loadedParts,
      };

      waterMaskImg.addEventListener('load', () => {
        const tmp = makeBuf(W, H);
        tmp.ctx.drawImage(waterMaskImg, 0, 0, W, H);
        const data = tmp.ctx.getImageData(0, 0, W, H).data;
        for (let i = 0; i < W * H; i++) {
          loaded.waterAlpha[i] = data[i * 4 + 3];
        }
        loaded.waterReady = true;
      });

      this.areas.set(area.id, loaded);
    }

    this.enterAreaImmediate(manifest.startArea, 240, 216, 'S');
    this.lastTs = performance.now();
    requestAnimationFrame((ts) => this.loop(ts));
  }

  private enterAreaImmediate(areaId: string, x: number, y: number, dir: Dir4): void {
    const area = this.areas.get(areaId);
    if (!area) return;
    this.currentAreaId = areaId;
    this.hero.x = x;
    this.hero.y = y;
    this.hero.dir = dir;
    this.portalCooldown = 0.65;
    this.sparks = [];
    this.shockwaves = [];
    this.seedAmbientParticles(area.theme);

    this.bannerTitle = area.name;
    this.bannerSub = area.subtitle;
    this.bannerTimer = 2.6;

    for (const btn of this.areaButtons) {
      btn.classList.toggle('active', btn.dataset.area === areaId);
    }
    this.updatePromptHint();
  }

  private quickJump(areaId: string): void {
    const area = this.areas.get(areaId);
    if (!area) return;
    const sp = area.defaultSpawn;
    const dir: Dir4 = areaId === 'area2' ? 'E' : areaId === 'area3' ? 'N' : 'S';
    this.startTransition(areaId, sp.x, sp.y, dir);
  }

  private startTransition(targetArea: string, spawnX: number, spawnY: number, spawnDir: Dir4): void {
    if (this.transition.active) return;
    this.transition = {
      active: true,
      phase: 'out',
      progress: 0,
      duration: 0.17,
      targetArea,
      spawnX,
      spawnY,
      spawnDir,
    };
  }

  private seedAmbientParticles(theme: AreaTheme): void {
    this.ambients = [];
    if (theme === 'sunlit-meadow') {
      for (let i = 0; i < 18; i++) {
        this.ambients.push({
          x: Math.random() * W,
          y: Math.random() * H,
          vx: 3 + Math.random() * 5,
          vy: -2 + Math.random() * 4,
          phase: Math.random() * Math.PI * 2,
          color: '#fff6cc',
          size: Math.random() > 0.7 ? 2 : 1,
          kind: 'pollen',
        });
      }
      for (let i = 0; i < 4; i++) {
        this.ambients.push({
          x: 60 + Math.random() * 360,
          y: 60 + Math.random() * 170,
          vx: 8 + Math.random() * 8,
          vy: 0,
          phase: Math.random() * Math.PI * 2,
          color: i % 2 === 0 ? '#fce68a' : '#f7b2c4',
          size: 2,
          kind: 'butterfly',
        });
      }
      for (let i = 0; i < 10; i++) {
        this.ambients.push({
          x: Math.random() * W,
          y: 136 + Math.random() * 36,
          vx: 10 + Math.random() * 9,
          vy: 0,
          phase: Math.random() * Math.PI * 2,
          color: i % 2 === 0 ? '#ffd0dd' : '#f59ab4',
          size: 2,
          kind: 'petal',
        });
      }
    } else if (theme === 'waterfall-forest') {
      for (let i = 0; i < 18; i++) {
        this.ambients.push({
          x: 185 + Math.random() * 94,
          y: 94 + Math.random() * 24,
          vx: (Math.random() - 0.5) * 14,
          vy: -10 - Math.random() * 12,
          phase: Math.random() * Math.PI * 2,
          color: '#e6fdff',
          size: Math.random() > 0.45 ? 2 : 1,
          kind: 'mist',
        });
      }
      for (let i = 0; i < 16; i++) {
        this.ambients.push({
          x: Math.random() * W,
          y: Math.random() * H,
          vx: 2 + Math.random() * 4,
          vy: -2 + Math.random() * 3,
          phase: Math.random() * Math.PI * 2,
          color: '#d9fce8',
          size: 1,
          kind: 'pollen',
        });
      }
      for (let i = 0; i < 3; i++) {
        this.ambients.push({
          x: 70 + Math.random() * 300,
          y: 120 + Math.random() * 120,
          vx: 7 + Math.random() * 7,
          vy: 0,
          phase: Math.random() * Math.PI * 2,
          color: '#8cf2ea',
          size: 2,
          kind: 'butterfly',
        });
      }
    } else {
      // crystal-sanctum: twin brazier rising embers + drifting cyan/violet bioluminescent fireflies
      for (let i = 0; i < 20; i++) {
        const bx = i % 2 === 0 ? 203 : 275;
        this.ambients.push({
          x: bx + (Math.random() - 0.5) * 8,
          y: 182 + Math.random() * 12,
          vx: (Math.random() - 0.5) * 6,
          vy: -14 - Math.random() * 14,
          phase: Math.random() * Math.PI * 2,
          color: Math.random() > 0.4 ? '#ffcf6b' : '#ff8c42',
          size: 1,
          kind: 'ember',
        });
      }
      for (let i = 0; i < 24; i++) {
        this.ambients.push({
          x: 42 + Math.random() * 396,
          y: 54 + Math.random() * 188,
          vx: (Math.random() - 0.5) * 8,
          vy: (Math.random() - 0.5) * 6,
          phase: Math.random() * Math.PI * 2,
          color: i % 3 === 0 ? '#d89eff' : '#7ef9f5',
          size: Math.random() > 0.65 ? 2 : 1,
          kind: 'firefly',
        });
      }
    }
  }

  private isOnWalkableBridge(areaId: string, x: number, y: number): boolean {
    if (areaId === 'area1') {
      // Wooden stream bridge & stone terrace stairs
      if (x >= 213 && x <= 246 && y >= 120 && y <= 185) return true;
      if (x >= 195 && x <= 232 && y >= 72 && y <= 126) return true;
      return false;
    }
    if (areaId === 'area2') {
      // Diagonal arched cobblestone bridge leading to monolith shrine (matches RD rd_pro bridge deck)
      if (distToSegment(x, y, 276, 204, 370, 152) <= 22) return true;
      if (x >= 294 && x <= 376 && y >= 148 && y <= 202) return true;
      return false;
    }
    if (areaId === 'area3') {
      // 3 carved stone bridges over subterranean oval moat
      if (x >= 220 && x <= 260 && y >= 176 && y <= 234) return true; // South bridge
      if (x >= 104 && x <= 188 && y >= 142 && y <= 168) return true; // West bridge
      if (x >= 292 && x <= 376 && y >= 142 && y <= 168) return true; // East bridge
      return false;
    }
    return false;
  }

  private isBlockedByWater(area: LoadedArea, x: number, y: number): boolean {
    if (!area.waterReady) return false;
    if (this.isOnWalkableBridge(area.id, x, y)) return false;
    const samples: [number, number][] = [
      [0, 0],
      [-3, 0],
      [3, 0],
      [0, -2],
      [0, 2],
    ];
    for (const [ox, oy] of samples) {
      const ix = Math.max(0, Math.min(W - 1, Math.round(x + ox)));
      const iy = Math.max(0, Math.min(H - 1, Math.round(y + oy)));
      if (area.waterAlpha[iy * W + ix] > 128) return true;
    }
    return false;
  }

  private isWalkable(area: LoadedArea, x: number, y: number): boolean {
    // Allow slightly closer to edges inside portals
    let inPortal = false;
    for (const p of area.portals) {
      if (!p.requiresInteract && x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h) {
        inPortal = true;
        break;
      }
    }

    if (!inPortal) {
      if (x < 10 || x > W - 10 || y < 28 || y > H - 8) return false;
    } else {
      if (x < 2 || x > W - 2 || y < 24 || y > H - 2) return false;
    }

    if (area.id === 'area1') {
      // North edge limit (except archway corridor)
      if (y < 40 && !(x >= 242 && x <= 302)) return false;
      // Stone terrace cliff facade (keep stairs 195..232 open!)
      if (x >= 166 && x <= 194 && y >= 82 && y <= 116) return false;
      if (x >= 233 && x <= 366 && y >= 88 && y <= 122) return false;
    } else if (area.id === 'area2') {
      // North lush cliff face
      if (x < 180 && y < 98) return false;
      if (x >= 180 && x <= 304 && y < 100) return false;
      if (x > 304 && y < 102) return false;
    } else if (area.id === 'area3') {
      // Cavern stone walls
      if (y < 66) return false;
      if (x < 38 || x > W - 38) return false;
      if (y > 238 && !(x >= 210 && x <= 270)) return false;
      // 6 baked glowing wall crystal clusters
      for (const [cx, cy, cr] of AREA3_WALL_CRYSTALS) {
        if (Math.hypot(x - cx, y - cy) < cr) return false;
      }
    }

    // Water mask pixel collision (auto-derived from each area's water-mask.png!)
    if (this.isBlockedByWater(area, x, y)) return false;

    // Foreground part base trunk/pedestal colliders
    for (const pt of area.loadedParts) {
      if (pt.colliderRadius <= 0) continue;
      let r = Math.max(4, pt.colliderRadius - 1);
      if (pt.id === 'guardian') r = 11;
      else if (pt.id === 'tree-sw') r = 12;
      else if (pt.id === 'grand-crystal') r = 14;
      const dist = Math.hypot(x - pt.anchorX, (y - pt.anchorY) * 1.25);
      if (dist < r) return false;
    }

    return true;
  }

  private getEffectiveRadius(pt: PartDef): number {
    if (pt.colliderRadius <= 0) return 0;
    if (pt.id === 'guardian') return 11;
    if (pt.id === 'tree-sw') return 12;
    if (pt.id === 'grand-crystal') return 14;
    return Math.max(4, pt.colliderRadius - 1);
  }

  private triggerInteractOrSlash(preferInteract: boolean): void {
    const area = this.areas.get(this.currentAreaId);
    if (!area || this.transition.active) return;

    // Check nearby shrine part
    const shrinePart = area.loadedParts.find(
      (p) => p.shrineId && Math.hypot(this.hero.x - p.anchorX, this.hero.y - p.anchorY) < 58
    );

    if (shrinePart && shrinePart.shrineId) {
      const alreadyAwake = this.awakenedShrines.has(shrinePart.shrineId);

      // Area 2 monolith warp if already awakened (or pressing E right next to it)
      if (alreadyAwake && area.id === 'area2') {
        const warp = area.portals.find((p) => p.requiresInteract);
        if (warp) {
          this.spawnResonanceBurst(shrinePart.anchorX, shrinePart.anchorY - 22, '#65e2de', '#ffffff');
          this.startTransition(warp.targetArea, warp.spawnX, warp.spawnY, warp.spawnDir);
          return;
        }
      }

      if (!alreadyAwake) {
        this.awakenedShrines.add(shrinePart.shrineId);
        this.shakeTime = 0.22;
        this.hero.mood = 'wow';
        this.hero.moodTimer = 2.0;
        this.hero.mp = this.hero.maxMp;
        this.spawnResonanceBurst(shrinePart.anchorX, shrinePart.anchorY - 22, '#65e2de', '#fce68a');
        this.updateShrineCounter();
        this.updatePromptHint();

        if (this.awakenedShrines.size === 3) {
          this.bannerTitle = '✦ 三聖域すべてが共鳴した！ ✦';
          this.bannerSub = 'マナ渓谷・滝の回廊・蒼晶の聖域がひとつに結ばれた';
          this.bannerTimer = 3.6;
        } else {
          this.bannerTitle = `✦ 聖石共鳴 (${this.awakenedShrines.size} / 3)`;
          this.bannerSub = `${shrinePart.label} のマナが呼び覚まされた！`;
          this.bannerTimer = 2.2;
        }
        return;
      }
    }

    // Also allow Area 2 monolith warp if standing inside interact portal box with E
    if (preferInteract) {
      for (const p of area.portals) {
        if (
          p.requiresInteract &&
          this.hero.x >= p.x - 10 &&
          this.hero.x <= p.x + p.w + 10 &&
          this.hero.y >= p.y - 10 &&
          this.hero.y <= p.y + p.h + 10
        ) {
          this.startTransition(p.targetArea, p.spawnX, p.spawnY, p.spawnDir);
          return;
        }
      }
    }

    // Sword slash!
    if (this.hero.slashTimer <= 0) {
      this.hero.slashTimer = this.hero.slashDuration;
      this.hero.mood = 'battle';
      this.hero.moodTimer = 0.65;
      this.shakeTime = 0.08;
      this.hero.mp = Math.max(25, this.hero.mp - 8);
      const offX = this.hero.dir === 'E' ? 18 : this.hero.dir === 'W' ? -18 : 0;
      const offY = this.hero.dir === 'S' ? 14 : this.hero.dir === 'N' ? -16 : -6;
      for (let i = 0; i < 8; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 22 + Math.random() * 40;
        this.sparks.push({
          x: this.hero.x + offX,
          y: this.hero.y + offY,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 10,
          life: 0.25 + Math.random() * 0.2,
          maxLife: 0.45,
          color: i % 2 === 0 ? '#bdfcf0' : '#fce68a',
          size: i % 3 === 0 ? 2 : 1,
        });
      }
    }
  }

  private spawnResonanceBurst(cx: number, cy: number, colorA: string, colorB: string): void {
    this.shockwaves.push({
      x: cx,
      y: cy,
      radius: 4,
      maxRadius: 58,
      life: 0.55,
      maxLife: 0.55,
      color: colorA,
    });
    this.shockwaves.push({
      x: cx,
      y: cy,
      radius: 2,
      maxRadius: 38,
      life: 0.42,
      maxLife: 0.42,
      color: colorB,
    });
    for (let i = 0; i < 28; i++) {
      const ang = (i / 28) * Math.PI * 2 + Math.random() * 0.2;
      const spd = 24 + Math.random() * 52;
      this.sparks.push({
        x: cx,
        y: cy,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 18,
        life: 0.55 + Math.random() * 0.45,
        maxLife: 1.0,
        color: i % 2 === 0 ? colorA : colorB,
        size: i % 3 === 0 ? 2 : 1,
      });
    }
  }

  private updateShrineCounter(): void {
    const count = this.awakenedShrines.size;
    this.shrineCountEl.textContent = count >= 3 ? `✦ 聖石 ${count} / 3 COMPLETE` : `✦ 聖石 ${count} / 3`;
    if (count >= 3) {
      this.shrineCountEl.style.color = '#fce68a';
      this.shrineCountEl.style.borderColor = 'rgba(252, 230, 138, 0.7)';
      this.shrineCountEl.style.background = 'rgba(252, 230, 138, 0.18)';
    }
  }

  private updatePromptHint(): void {
    const area = this.areas.get(this.currentAreaId);
    if (!area) return;

    const shrinePart = area.loadedParts.find(
      (p) => p.shrineId && Math.hypot(this.hero.x - p.anchorX, this.hero.y - p.anchorY) < 62
    );
    if (shrinePart && shrinePart.shrineId) {
      if (!this.awakenedShrines.has(shrinePart.shrineId)) {
        this.promptEl.textContent = `✦ [${shrinePart.label}] の近くです — E / Space / Click で聖石を共鳴させる！`;
        return;
      } else if (area.id === 'area2') {
        this.promptEl.textContent = `✦ 滝の聖域石碑が共鳴中 — E / Space で「蒼晶の聖域」へ転移！`;
        return;
      } else {
        this.promptEl.textContent = `✦ [${shrinePart.label}] はすでに蒼く輝いています`;
        return;
      }
    }

    if (area.id === 'area1') {
      this.promptEl.textContent = '東の砂道から「② 古木と滝の回廊」へ、北の段丘アーチから「③ 蒼晶の聖域」へ進めます';
    } else if (area.id === 'area2') {
      this.promptEl.textContent = '前衛の大樹の陰を潜り抜け、石のアーチ橋を渡って滝の聖域石碑へ（西の道で①へ帰還）';
    } else {
      this.promptEl.textContent = '3本の石橋から中央の大マナ結晶尖塔へ — 石柱や結晶の背後にも回り込めます（南出口で①へ帰還）';
    }
  }

  private update(dt: number): void {
    const clampedDt = Math.min(0.05, dt);
    this.timeSec += clampedDt;
    if (this.shakeTime > 0) this.shakeTime = Math.max(0, this.shakeTime - clampedDt);
    if (this.portalCooldown > 0) this.portalCooldown = Math.max(0, this.portalCooldown - clampedDt);
    if (this.bannerTimer > 0) this.bannerTimer = Math.max(0, this.bannerTimer - clampedDt);

    // Handle area fade transition
    if (this.transition.active) {
      this.transition.progress += clampedDt / this.transition.duration;
      if (this.transition.phase === 'out' && this.transition.progress >= 1) {
        this.enterAreaImmediate(
          this.transition.targetArea,
          this.transition.spawnX,
          this.transition.spawnY,
          this.transition.spawnDir
        );
        this.transition.phase = 'in';
        this.transition.progress = 0;
      } else if (this.transition.phase === 'in' && this.transition.progress >= 1) {
        this.transition.active = false;
      }
    }

    const area = this.areas.get(this.currentAreaId);
    if (!area) return;

    // Hero timers
    this.hero.mp = Math.min(this.hero.maxMp, this.hero.mp + clampedDt * 18);
    if (this.hero.slashTimer > 0) {
      this.hero.slashTimer = Math.max(0, this.hero.slashTimer - clampedDt);
    }
    if (this.hero.moodTimer > 0) {
      this.hero.moodTimer = Math.max(0, this.hero.moodTimer - clampedDt);
      if (this.hero.moodTimer <= 0) {
        this.hero.mood = this.awakenedShrines.size === 3 ? 'smile' : 'normal';
      }
    }

    this.hero.blinkTimer -= clampedDt;
    if (this.hero.blinkTimer <= 0) {
      if (this.hero.isBlinking) {
        this.hero.isBlinking = false;
        this.hero.blinkTimer = 2.4 + Math.random() * 2.8;
      } else {
        this.hero.isBlinking = true;
        this.hero.blinkTimer = 0.13;
      }
    }

    // Movement
    let dx = 0;
    let dy = 0;
    if (!this.transition.active) {
      if (this.keys.has('a') || this.keys.has('arrowleft')) dx -= 1;
      if (this.keys.has('d') || this.keys.has('arrowright')) dx += 1;
      if (this.keys.has('w') || this.keys.has('arrowup')) dy -= 1;
      if (this.keys.has('s') || this.keys.has('arrowdown')) dy += 1;
    }

    if (dx !== 0 || dy !== 0) {
      const len = Math.hypot(dx, dy);
      dx /= len;
      dy /= len;
      if (Math.abs(dx) >= Math.abs(dy)) {
        this.hero.dir = dx > 0 ? 'E' : 'W';
      } else {
        this.hero.dir = dy > 0 ? 'S' : 'N';
      }

      const speed = this.keys.has('shift') ? 108 : 74;
      const stepX = dx * speed * clampedDt;
      const stepY = dy * speed * clampedDt;

      if (this.isWalkable(area, this.hero.x + stepX, this.hero.y)) {
        this.hero.x += stepX;
      }
      if (this.isWalkable(area, this.hero.x, this.hero.y + stepY)) {
        this.hero.y += stepY;
      }

      this.hero.moving = true;
      this.hero.walkTimer += clampedDt * (this.keys.has('shift') ? 10.5 : 7.5);
      this.updatePromptHint();
    } else {
      this.hero.moving = false;
      this.hero.walkTimer = 0;
    }

    // Sample shadow mask alpha smoothly
    const ix = Math.max(0, Math.min(W - 1, Math.round(this.hero.x)));
    const iy = Math.max(0, Math.min(H - 1, Math.round(this.hero.y)));
    const targetShade = this.fxEnabled ? this.shadowAlpha[iy * W + ix] / 255 : 0;
    this.hero.shadeAmount += (targetShade - this.hero.shadeAmount) * Math.min(1, clampedDt * 12);

    // Check auto-trigger portals
    if (!this.transition.active && this.portalCooldown <= 0) {
      for (const p of area.portals) {
        if (p.requiresInteract) continue;
        if (
          this.hero.x >= p.x &&
          this.hero.x <= p.x + p.w &&
          this.hero.y >= p.y &&
          this.hero.y <= p.y + p.h
        ) {
          this.startTransition(p.targetArea, p.spawnX, p.spawnY, p.spawnDir);
          break;
        }
      }
    }

    // Update ambient particles
    for (const ap of this.ambients) {
      if (ap.kind === 'pollen') {
        ap.x += ap.vx * clampedDt;
        ap.y += (ap.vy + Math.sin(this.timeSec * 1.5 + ap.phase) * 4) * clampedDt;
        if (ap.x > W + 4) ap.x = -4;
        if (ap.y < -4) ap.y = H + 4;
        if (ap.y > H + 4) ap.y = -4;
      } else if (ap.kind === 'petal') {
        ap.x += ap.vx * clampedDt;
        ap.y += Math.sin(this.timeSec * 2.4 + ap.phase) * 5 * clampedDt;
        if (ap.x > W + 4) {
          ap.x = -4;
          ap.y = 138 + Math.random() * 34;
        }
      } else if (ap.kind === 'butterfly') {
        ap.x += Math.cos(this.timeSec * 0.9 + ap.phase) * ap.vx * clampedDt;
        ap.y += Math.sin(this.timeSec * 1.7 + ap.phase) * 14 * clampedDt;
        if (ap.x < 18) ap.x = 18;
        if (ap.x > W - 18) ap.x = W - 18;
        if (ap.y < 36) ap.y = 36;
        if (ap.y > H - 24) ap.y = H - 24;
      } else if (ap.kind === 'mist') {
        ap.x += ap.vx * clampedDt;
        ap.y += ap.vy * clampedDt;
        if (ap.y < 76 || ap.x < 175 || ap.x > 290) {
          ap.x = 188 + Math.random() * 88;
          ap.y = 104 + Math.random() * 14;
        }
      } else if (ap.kind === 'ember') {
        ap.x += (ap.vx + Math.sin(this.timeSec * 5 + ap.phase) * 8) * clampedDt;
        ap.y += ap.vy * clampedDt;
        if (ap.y < 146) {
          const left = Math.random() < 0.5;
          ap.x = (left ? 203 : 275) + (Math.random() - 0.5) * 7;
          ap.y = 186 + Math.random() * 6;
        }
      } else if (ap.kind === 'firefly') {
        ap.x += (ap.vx + Math.sin(this.timeSec * 1.2 + ap.phase) * 6) * clampedDt;
        ap.y += (ap.vy + Math.cos(this.timeSec * 1.4 + ap.phase) * 5) * clampedDt;
        if (ap.x < 36) ap.x = W - 40;
        if (ap.x > W - 36) ap.x = 40;
        if (ap.y < 48) ap.y = H - 36;
        if (ap.y > H - 32) ap.y = 52;
      }
    }

    // Update sparks & shockwaves
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.life -= clampedDt;
      s.x += s.vx * clampedDt;
      s.y += s.vy * clampedDt;
      s.vy += 28 * clampedDt;
      if (s.life <= 0) this.sparks.splice(i, 1);
    }
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.life -= clampedDt;
      const p = 1 - sw.life / sw.maxLife;
      sw.radius = sw.maxRadius * (1 - (1 - p) * (1 - p));
      if (sw.life <= 0) this.shockwaves.splice(i, 1);
    }
  }

  private rebuildShadowMask(area: LoadedArea): void {
    const sctx = this.shadowBuf.ctx;
    sctx.clearRect(0, 0, W, H);
    if (!this.fxEnabled) {
      this.shadowAlpha.fill(0);
      return;
    }

    const isDark = area.theme === 'crystal-sanctum';
    const shColor = isDark ? 'rgba(8, 10, 24, 0.55)' : 'rgba(20, 34, 62, 0.85)';

    for (const pt of area.loadedParts) {
      if (!pt.castShadow) continue;
      if (pt.w >= 76) {
        // Large canopy tree shadow shifted down-right along unified upper-left sunlight!
        const cx = pt.anchorX + 26;
        const cy = pt.anchorY + 4;
        drawPixelOval(sctx, cx, cy, Math.round(pt.w * 0.4), Math.round(pt.w * 0.18), shColor);
        drawPixelOval(sctx, cx - 14, cy + 6, Math.round(pt.w * 0.24), Math.round(pt.w * 0.11), shColor);
      } else if (pt.h >= 54) {
        // Tall pillar / monolith / crystal spire
        const rx = Math.max(10, Math.round(pt.w * 0.42));
        drawPixelOval(sctx, pt.anchorX + (isDark ? 6 : 12), pt.anchorY + 2, rx, Math.round(rx * 0.45), shColor);
      } else {
        const rx = Math.max(7, Math.round(pt.w * 0.36));
        drawPixelOval(sctx, pt.anchorX + 6, pt.anchorY + 2, rx, Math.max(3, Math.round(rx * 0.42)), shColor);
      }
    }

    // Animated dappled komorebi leaf-gap cutouts for sunlit/forest canopies
    if (!isDark) {
      sctx.globalCompositeOperation = 'destination-out';
      const swX = Math.round(Math.sin(this.timeSec * 0.9) * 2);
      const swY = Math.round(Math.cos(this.timeSec * 0.7) * 1);
      for (const pt of area.loadedParts) {
        if (!pt.castShadow || pt.w < 76) continue;
        drawPixelOval(sctx, pt.anchorX + 22 + swX, pt.anchorY + 2 + swY, 5, 2, 'rgba(0,0,0,0.75)');
        drawPixelOval(sctx, pt.anchorX + 38 - swX, pt.anchorY + 7 + swY, 4, 2, 'rgba(0,0,0,0.75)');
        drawPixelOval(sctx, pt.anchorX + 12 + swX, pt.anchorY + 9 - swY, 4, 2, 'rgba(0,0,0,0.75)');
      }
      sctx.globalCompositeOperation = 'source-over';
    }

    const data = sctx.getImageData(0, 0, W, H).data;
    for (let i = 0; i < W * H; i++) {
      this.shadowAlpha[i] = data[i * 4 + 3];
    }
  }

  private drawWaterLayer(ctx: CanvasRenderingContext2D, area: LoadedArea): void {
    if (!this.fxEnabled || !isReady(area.waterMaskImg)) return;
    const rctx = this.reflectBuf.ctx;
    rctx.clearRect(0, 0, W, H);
    const t = this.timeSec;

    // 1. Inverted Wavy Pixel Reflections of flagged foreground parts
    const drawInvertedReflect = (img: HTMLImageElement, cx: number, footY: number, alpha = 0.32, maxReachPx = 44) => {
      if (!isReady(img)) return;
      const rw = img.naturalWidth;
      const rh = img.naturalHeight;
      const maxRows = Math.min(rh, Math.floor(maxReachPx / 0.65));
      rctx.save();
      for (let row = 0; row < maxRows; row += 2) {
        const sy = rh - 1 - row;
        const fade = 1 - row / maxRows;
        rctx.globalAlpha = alpha * fade * fade;
        const wave = Math.round(Math.sin(t * 2.8 + row * 0.34 + cx * 0.05) * 1.2);
        rctx.drawImage(
          img,
          0,
          Math.max(0, sy - 1),
          rw,
          2,
          Math.round(cx - rw / 2) + wave,
          Math.round(footY) + Math.floor(row * 0.65),
          rw,
          2
        );
      }
      rctx.restore();
    };

    for (const pt of area.loadedParts) {
      if (!pt.reflect) continue;
      const alpha = area.theme === 'crystal-sanctum' ? 0.36 : 0.32;
      const reach = pt.w >= 76 ? 48 : 34;
      drawInvertedReflect(pt.img, pt.anchorX, pt.anchorY + 2, alpha, reach);
    }

    // 2. Hero live wavy reflection whenever near water!
    if (isReady(this.heroSheet)) {
      const row = DIR_ROW[this.hero.dir];
      const col = this.hero.moving ? 2 + (Math.floor(this.hero.walkTimer) % 4) : 0;
      rctx.save();
      rctx.globalAlpha = area.theme === 'crystal-sanctum' ? 0.32 : 0.36;
      const refY = Math.round(this.hero.y + 2);
      for (let slice = 0; slice < 36; slice += 2) {
        const sy = row * 48 + (42 - slice);
        const wave = Math.round(Math.sin(t * 3.4 + slice * 0.4) * 1.1);
        rctx.drawImage(
          this.heroSheet,
          col * 48,
          sy,
          48,
          2,
          Math.round(this.hero.x - 24) + wave,
          refY + Math.floor(slice * 0.76),
          48,
          2
        );
      }
      rctx.restore();
    }

    // 3. Biome-specific animated water glints / ripples / petals
    if (area.theme === 'sunlit-meadow') {
      // Drifting stream caustics
      for (let i = 0; i < 24; i++) {
        const gx = Math.round(((i * 21 + t * 24) % (W + 16)) - 8);
        const gy = Math.round(140 + ((i * 19) % 34) + Math.sin(t * 2 + i) * 1.5);
        const wave = Math.sin(t * 3.0 + i * 1.7);
        if (wave > -0.15) {
          rctx.fillStyle = wave > 0.55 ? '#f2fffb' : '#c4f2e8';
          rctx.fillRect(gx, gy, wave > 0.55 ? 6 : 4, 1);
        }
      }
      // Drifting pink cherry petals on stream
      for (const ap of this.ambients) {
        if (ap.kind !== 'petal') continue;
        rctx.fillStyle = ap.color;
        rctx.fillRect(Math.round(ap.x), Math.round(ap.y), 2, 1);
        rctx.fillStyle = '#ffffff';
        rctx.fillRect(Math.round(ap.x), Math.round(ap.y), 1, 1);
      }
    } else if (area.theme === 'waterfall-forest') {
      // Expanding whitewater ripple rings in waterfall plunge pool!
      for (let i = 0; i < 4; i++) {
        const phase = (t * 0.72 + i * 0.25) % 1.0;
        const rx = Math.round(16 + phase * 62);
        const ry = Math.round(6 + phase * 24);
        const alpha = (1 - phase) * 0.55;
        rctx.strokeStyle = `rgba(232, 254, 255, ${alpha.toFixed(2)})`;
        rctx.lineWidth = 1;
        rctx.beginPath();
        rctx.ellipse(234, 114, rx, ry, 0, 0, Math.PI * 2);
        rctx.stroke();
      }
      // Eastward stream rapids flowing under stone arch bridge
      for (let i = 0; i < 18; i++) {
        const gx = Math.round(280 + ((i * 19 + t * 32) % 205));
        const gy = Math.round(158 + ((i * 13) % 44));
        const wave = Math.sin(t * 4.2 + i * 1.4);
        if (wave > -0.1) {
          rctx.fillStyle = wave > 0.5 ? '#ffffff' : '#bdfcf0';
          rctx.fillRect(gx, gy, wave > 0.5 ? 7 : 4, 1);
        }
      }
    } else {
      // Crystal sanctum subterranean shimmering mana ripples (cyan + amethyst glints)
      for (let i = 0; i < 26; i++) {
        const ang = (i / 26) * Math.PI * 2 + t * 0.08;
        const radScale = 0.78 + ((i * 7) % 10) * 0.025;
        const gx = Math.round(240 + Math.cos(ang) * 116 * radScale);
        const gy = Math.round(154 + Math.sin(ang) * 54 * radScale);
        const pulse = Math.sin(t * 2.5 + i * 1.8);
        if (pulse > 0.1) {
          rctx.fillStyle = i % 3 === 0 ? 'rgba(216, 158, 255, 0.7)' : 'rgba(130, 248, 244, 0.78)';
          rctx.fillRect(gx, gy, pulse > 0.6 ? 6 : 3, 1);
        }
      }
    }

    // Clip strictly to the area's pixel-exact water-mask.png!
    rctx.globalCompositeOperation = 'destination-in';
    rctx.drawImage(area.waterMaskImg, 0, 0, W, H);
    rctx.globalCompositeOperation = 'source-over';

    ctx.drawImage(this.reflectBuf.c, 0, 0);
  }

  private drawWaterfallCascade(ctx: CanvasRenderingContext2D, area: LoadedArea): void {
    if (!this.fxEnabled || !isReady(area.waterfallMaskImg)) return;
    const wctx = this.waterfallBuf.ctx;
    wctx.clearRect(0, 0, W, H);
    const t = this.timeSec;

    // Multi-layer vertical scrolling pixel foam streaks & highlights!
    for (let x = 186; x <= 282; x += 2) {
      const hash = Math.sin(x * 12.9898) * 43758.5453;
      const frac = hash - Math.floor(hash);
      const speed = 58 + frac * 44;
      const offset = (t * speed + frac * 110) % 116;

      // Translucent rushing cyan-white water ribbon
      wctx.fillStyle = frac > 0.55 ? 'rgba(232, 254, 255, 0.46)' : 'rgba(164, 238, 248, 0.32)';
      const streakH = 12 + Math.floor(frac * 18);
      wctx.fillRect(x, Math.round(offset) - 10, 1, streakH);
      wctx.fillRect(x, Math.round((offset + 58) % 116) - 10, 1, Math.max(6, streakH - 5));

      // Bright sparkling crest foam droplets
      const dropY = Math.round((t * (speed * 1.25) + frac * 80) % 114);
      wctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
      wctx.fillRect(x, dropY, 1, 3);
    }

    // Animated crest boil at lip (y ~ 22..34) & plunge splash at bottom (y ~ 96..114)
    for (let i = 0; i < 16; i++) {
      const fx = 192 + ((i * 17 + Math.floor(t * 22)) % 82);
      const fy = 98 + Math.round(Math.sin(t * 8 + i * 1.7) * 4);
      wctx.fillStyle = 'rgba(255, 255, 255, 0.68)';
      wctx.fillRect(fx, fy, 4 + (i % 3), 2);
    }

    // Clip strictly to waterfall-mask.png so animated water naturally parts around the jutting wet rocks!
    wctx.globalCompositeOperation = 'destination-in';
    wctx.drawImage(area.waterfallMaskImg, 0, 0, W, H);
    wctx.globalCompositeOperation = 'source-over';

    ctx.drawImage(this.waterfallBuf.c, 0, 0);

    // Rising translucent waterfall spray/mist droplets just over the plunge pool
    for (const ap of this.ambients) {
      if (ap.kind !== 'mist') continue;
      const alpha = Math.max(0, Math.min(0.62, (ap.y - 76) / 36));
      ctx.fillStyle = `rgba(236, 253, 255, ${alpha.toFixed(2)})`;
      ctx.fillRect(Math.round(ap.x), Math.round(ap.y), ap.size, ap.size);
    }
  }

  private drawHero(ctx: CanvasRenderingContext2D, area: LoadedArea): void {
    const hx = Math.round(this.hero.x);
    const hy = Math.round(this.hero.y);

    // Contact shadow beneath feet
    drawPixelOval(
      ctx,
      hx,
      hy + 1,
      9,
      4,
      area.theme === 'crystal-sanctum' ? 'rgba(6, 10, 22, 0.56)' : 'rgba(20, 34, 62, 0.42)'
    );

    const row = DIR_ROW[this.hero.dir];
    let srcImg: HTMLImageElement;
    let col = 0;

    if (this.hero.slashTimer > 0 && isReady(this.heroSlash)) {
      srcImg = this.heroSlash;
      const prog = 1 - this.hero.slashTimer / this.hero.slashDuration;
      col = prog < 0.2 ? 0 : prog < 0.72 ? 1 : 2;
    } else if (isReady(this.heroSheet)) {
      srcImg = this.heroSheet;
      if (this.hero.moving) col = 2 + (Math.floor(this.hero.walkTimer) % 4);
      else col = this.hero.isBlinking ? 1 : 0;
    } else {
      return;
    }

    const drawX = hx - 24;
    const drawY = hy - 42;

    // Environmental lighting tinting on Hero!
    let tintColor: string | null = null;
    if (this.fxEnabled) {
      if (area.theme === 'crystal-sanctum') {
        // Cool twilight sanctum ambient, dynamically warmed near the twin fire braziers or cyan near Grand Crystal!
        const dBrazier = Math.min(
          Math.hypot(this.hero.x - 203, this.hero.y - 210),
          Math.hypot(this.hero.x - 275, this.hero.y - 210)
        );
        const dCrystal = Math.hypot(this.hero.x - 239, this.hero.y - 150);
        if (dBrazier < 52) {
          const w = (1 - dBrazier / 52) * 0.22;
          tintColor = `rgba(255, 194, 96, ${w.toFixed(3)})`;
        } else if (dCrystal < 54) {
          const c = (1 - dCrystal / 54) * 0.18;
          tintColor = `rgba(110, 240, 240, ${c.toFixed(3)})`;
        } else {
          tintColor = 'rgba(24, 34, 68, 0.28)';
        }
      } else if (this.hero.shadeAmount > 0.06) {
        tintColor = `rgba(22, 48, 92, ${(this.hero.shadeAmount * 0.34).toFixed(3)})`;
      }
    }

    if (tintColor) {
      const actx = this.actorTintBuf.ctx;
      actx.clearRect(0, 0, 48, 48);
      actx.globalCompositeOperation = 'source-over';
      actx.drawImage(srcImg, col * 48, row * 48, 48, 48, 0, 0, 48, 48);
      actx.globalCompositeOperation = 'source-atop';
      actx.fillStyle = tintColor;
      actx.fillRect(0, 0, 48, 48);
      actx.globalCompositeOperation = 'source-over';
      ctx.drawImage(this.actorTintBuf.c, drawX, drawY);
    } else {
      ctx.drawImage(srcImg, col * 48, row * 48, 48, 48, drawX, drawY, 48, 48);
    }
  }

  private drawAtmosphere(ctx: CanvasRenderingContext2D, area: LoadedArea): void {
    if (!this.fxEnabled) return;
    const t = this.timeSec;

    // 1. Floating biome particles (butterflies, pollen, embers, fireflies)
    for (const ap of this.ambients) {
      if (ap.kind === 'petal' || ap.kind === 'mist') continue;
      const x = Math.round(ap.x);
      const y = Math.round(ap.y);
      if (ap.kind === 'butterfly') {
        const open = Math.sin(t * 14 + ap.phase) > 0;
        ctx.fillStyle = ap.color;
        if (open) {
          ctx.fillRect(x - 2, y - 1, 2, 2);
          ctx.fillRect(x + 1, y - 1, 2, 2);
        } else {
          ctx.fillRect(x, y - 2, 1, 3);
        }
        ctx.fillStyle = '#181d30';
        ctx.fillRect(x, y, 1, 1);
      } else if (ap.kind === 'ember') {
        const alpha = Math.max(0.15, Math.min(0.95, (y - 146) / 40));
        ctx.fillStyle = `rgba(255, 206, 102, ${alpha.toFixed(2)})`;
        ctx.fillRect(x, y, 1, 1);
      } else if (ap.kind === 'firefly') {
        const pulse = 0.35 + Math.sin(t * 3.1 + ap.phase) * 0.45;
        if (pulse > 0.15) {
          ctx.fillStyle = ap.color;
          ctx.globalAlpha = pulse;
          ctx.fillRect(x, y, ap.size, ap.size);
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(x, y, 1, 1);
          ctx.globalAlpha = 1;
        }
      } else {
        const pulse = 0.3 + Math.sin(t * 2.3 + ap.phase) * 0.35;
        ctx.fillStyle = `rgba(255, 248, 212, ${Math.max(0.1, pulse).toFixed(2)})`;
        ctx.fillRect(x, y, ap.size, ap.size);
      }
    }

    // 2. Additive Sunbeams & Glowing Lantern / Crystal / Brazier Light Halos
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    if (area.theme === 'sunlit-meadow' || area.theme === 'waterfall-forest') {
      const rays: [number, number, number][] =
        area.theme === 'sunlit-meadow'
          ? [
              [18, 34, 0.044],
              [86, 24, 0.038],
              [152, 26, 0.032],
              [332, 26, 0.026],
            ]
          : [
              [34, 30, 0.042],
              [118, 24, 0.036],
              [288, 26, 0.034],
            ];
      for (const [startX, bandW, baseA] of rays) {
        const shimmer = baseA * (0.85 + Math.sin(t * 1.1 + startX * 0.04) * 0.15);
        for (let y = 0; y < 210; y += 2) {
          const x = Math.round(startX + y * 0.7);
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
    }

    for (const light of area.lights) {
      const flick = Math.sin(t * 6.5 + light.x * 0.13) * 0.015 + Math.cos(t * 11.2 + light.y) * 0.008;
      const baseAlpha = area.theme === 'crystal-sanctum' ? 0.095 : 0.068;
      drawPixelOval(
        ctx,
        light.x,
        light.y,
        light.radius,
        Math.round(light.radius * 0.62),
        `rgba(${light.color}, ${(baseAlpha + flick).toFixed(3)})`
      );
      drawPixelOval(
        ctx,
        light.x,
        light.y,
        Math.round(light.radius * 0.45),
        Math.round(light.radius * 0.3),
        `rgba(${light.color}, ${(baseAlpha * 1.45 + flick).toFixed(3)})`
      );
    }

    // Awakened shrine extra radiant aura & orbiting rune motes!
    for (const pt of area.loadedParts) {
      if (!pt.shrineId || !this.awakenedShrines.has(pt.shrineId)) continue;
      const pulse = 0.16 + Math.sin(t * 3.8) * 0.05;
      drawPixelOval(ctx, pt.anchorX, pt.anchorY - 22, 34, 22, `rgba(101, 226, 222, ${pulse.toFixed(3)})`);
      for (let i = 0; i < 4; i++) {
        const ang = t * 1.8 + (i * Math.PI) / 2;
        const mx = Math.round(pt.anchorX + Math.cos(ang) * 26);
        const my = Math.round(pt.anchorY - 24 + Math.sin(ang) * 10);
        ctx.fillStyle = i % 2 === 0 ? '#bdfcf0' : '#fce68a';
        ctx.fillRect(mx, my, 2, 2);
      }
    }

    ctx.restore();

    // 3. Subtle diegetic portal arrows/glints so players always notice connected exits
    const bob = Math.round(Math.sin(t * 4.2) * 2);
    for (const p of area.portals) {
      if (p.requiresInteract) {
        // Floating rune diamond prompt above Area 2 monolith when player is nearby
        const dist = Math.hypot(this.hero.x - (p.x + p.w / 2), this.hero.y - (p.y + p.h / 2));
        if (dist < 76) {
          const cx = Math.round(p.x + p.w / 2);
          const cy = Math.round(p.y - 12 + bob);
          ctx.fillStyle = '#181d30';
          ctx.fillRect(cx - 4, cy - 1, 9, 3);
          ctx.fillStyle = this.awakenedShrines.has('shrine-waterfall') ? '#fce68a' : '#65e2de';
          ctx.fillRect(cx - 3, cy, 7, 1);
          ctx.fillRect(cx - 1, cy - 2, 3, 5);
        }
        continue;
      }

      const cx = Math.round(p.x + p.w / 2);
      const cy = Math.round(p.y + p.h / 2);
      ctx.fillStyle = 'rgba(252, 230, 138, 0.85)';
      if (p.x > W - 40) {
        // East arrow
        const ax = W - 10 + bob;
        ctx.fillRect(ax, cy - 3, 2, 7);
        ctx.fillRect(ax + 2, cy - 2, 2, 5);
        ctx.fillRect(ax + 4, cy - 1, 2, 3);
      } else if (p.x < 10) {
        // West arrow
        const ax = 8 - bob;
        ctx.fillRect(ax, cy - 3, 2, 7);
        ctx.fillRect(ax - 2, cy - 2, 2, 5);
        ctx.fillRect(ax - 4, cy - 1, 2, 3);
      } else if (p.y > H - 30) {
        // South arrow
        const ay = H - 10 + bob;
        ctx.fillRect(cx - 3, ay, 7, 2);
        ctx.fillRect(cx - 2, ay + 2, 5, 2);
        ctx.fillRect(cx - 1, ay + 4, 3, 2);
      } else {
        // North archway shimmer
        const ay = p.y + 4 - bob;
        ctx.fillStyle = 'rgba(138, 250, 246, 0.9)';
        ctx.fillRect(cx - 3, ay + 2, 7, 2);
        ctx.fillRect(cx - 2, ay, 5, 2);
        ctx.fillRect(cx - 1, ay - 2, 3, 2);
      }
    }
  }

  private drawSparksAndWaves(ctx: CanvasRenderingContext2D): void {
    for (const sw of this.shockwaves) {
      const alpha = Math.max(0, sw.life / sw.maxLife);
      ctx.strokeStyle = sw.color;
      ctx.globalAlpha = alpha * 0.85;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(Math.round(sw.x), Math.round(sw.y), Math.round(sw.radius), Math.round(sw.radius * 0.65), 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    for (const s of this.sparks) {
      const alpha = Math.max(0, s.life / s.maxLife);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = s.color;
      ctx.fillRect(Math.round(s.x), Math.round(s.y), s.size, s.size);
      ctx.globalAlpha = 1;
    }
  }

  private drawDebugOverlay(ctx: CanvasRenderingContext2D, area: LoadedArea): void {
    if (!this.debugEnabled) return;

    // 1. Water mask tint
    if (isReady(area.waterMaskImg)) {
      ctx.save();
      ctx.globalAlpha = 0.25;
      ctx.drawImage(area.waterMaskImg, 0, 0, W, H);
      ctx.restore();
    }

    // 2. Part collider circles & anchor crosshairs
    for (const pt of area.loadedParts) {
      const r = this.getEffectiveRadius(pt);
      if (r > 0) {
        ctx.strokeStyle = 'rgba(255, 86, 102, 0.9)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.ellipse(pt.anchorX, pt.anchorY, r, Math.round(r / 1.25), 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = '#fce68a';
      ctx.fillRect(pt.anchorX - 1, pt.anchorY - 1, 3, 3);
    }

    if (area.id === 'area3') {
      for (const [cx, cy, cr] of AREA3_WALL_CRYSTALS) {
        ctx.strokeStyle = 'rgba(255, 118, 222, 0.9)';
        ctx.beginPath();
        ctx.arc(cx, cy, cr, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // 3. Portal boxes
    for (const p of area.portals) {
      ctx.fillStyle = p.requiresInteract ? 'rgba(101, 226, 222, 0.22)' : 'rgba(252, 230, 138, 0.22)';
      ctx.fillRect(p.x, p.y, p.w, p.h);
      ctx.strokeStyle = p.requiresInteract ? '#65e2de' : '#fce68a';
      ctx.strokeRect(p.x + 0.5, p.y + 0.5, p.w - 1, p.h - 1);
    }

    // Hero foot point
    ctx.fillStyle = '#00ff88';
    ctx.fillRect(Math.round(this.hero.x) - 1, Math.round(this.hero.y) - 1, 3, 3);
  }

  private drawPixelHud(ctx: CanvasRenderingContext2D, area: LoadedArea): void {
    const fx = 6;
    const fy = 6;
    const fw = 38;
    const fh = 38;

    // Portrait frame shadow & brass border
    ctx.fillStyle = 'rgba(14, 18, 30, 0.58)';
    ctx.fillRect(fx + 2, fy + 2, fw, fh);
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

    for (const [rx, ry] of [
      [fx + 1, fy + 1],
      [fx + fw - 3, fy + 1],
      [fx + 1, fy + fh - 3],
      [fx + fw - 3, fy + fh - 3],
    ]) {
      ctx.fillStyle = '#fce68a';
      ctx.fillRect(rx, ry, 2, 2);
    }

    ctx.fillStyle = area.theme === 'crystal-sanctum' ? '#1c2642' : this.hero.shadeAmount > 0.35 ? '#263952' : '#32485c';
    ctx.fillRect(fx + 3, fy + 3, 32, 32);
    ctx.fillStyle = area.theme === 'crystal-sanctum' ? '#2c3d64' : this.hero.shadeAmount > 0.35 ? '#35506d' : '#4a6b7c';
    ctx.fillRect(fx + 4, fy + 4, 30, 14);

    if (isReady(this.portraitSheet)) {
      const [sx, sy] = MOOD_POS[this.hero.mood];
      ctx.drawImage(this.portraitSheet, sx, sy, 32, 32, fx + 3, fy + 3, 32, 32);
    }

    // Status plaque (HP + Mana + 3 Sanctuary Diamonds)
    const bx = fx + fw + 2;
    const by = fy + 4;
    ctx.fillStyle = 'rgba(18, 24, 40, 0.78)';
    ctx.fillRect(bx, by, 72, 29);
    ctx.fillStyle = '#4a3037';
    ctx.fillRect(bx, by, 72, 1);
    ctx.fillRect(bx, by + 28, 72, 1);
    ctx.fillRect(bx, by, 1, 29);
    ctx.fillRect(bx + 71, by, 1, 29);
    ctx.fillStyle = '#d68635';
    ctx.fillRect(bx + 1, by + 1, 70, 1);

    // 6 ruby hearts
    for (let i = 0; i < this.hero.maxHp; i++) {
      const hx = bx + 4 + i * 9;
      const hy = by + 4;
      ctx.fillStyle = '#181d30';
      ctx.fillRect(hx, hy + 1, 7, 3);
      ctx.fillRect(hx + 1, hy, 2, 5);
      ctx.fillRect(hx + 4, hy, 2, 5);
      ctx.fillRect(hx + 2, hy + 4, 3, 2);
      ctx.fillRect(hx + 3, hy + 5, 1, 2);
      ctx.fillStyle = '#d94848';
      ctx.fillRect(hx + 1, hy + 1, 2, 3);
      ctx.fillRect(hx + 4, hy + 1, 2, 3);
      ctx.fillRect(hx + 2, hy + 2, 3, 3);
      ctx.fillRect(hx + 3, hy + 5, 1, 1);
      ctx.fillStyle = '#f57e64';
      ctx.fillRect(hx + 1, hy + 1, 1, 1);
    }

    // Mana bar
    const mx = bx + 4;
    const my = by + 13;
    ctx.fillStyle = '#181d30';
    ctx.fillRect(mx, my, 46, 5);
    ctx.fillStyle = '#1d5a78';
    ctx.fillRect(mx + 1, my + 1, 44, 3);
    const manaW = Math.round((this.hero.mp / this.hero.maxMp) * 44);
    ctx.fillStyle = '#2da1b8';
    ctx.fillRect(mx + 1, my + 1, manaW, 3);
    ctx.fillStyle = '#65e2de';
    ctx.fillRect(mx + 1, my + 1, manaW, 1);

    // 3 Sanctuary Crystal Gems (bottom row of plaque)
    const shrineIds = ['shrine-glade', 'shrine-waterfall', 'shrine-crystal'];
    for (let i = 0; i < 3; i++) {
      const gx = bx + 8 + i * 11;
      const gy = by + 21;
      const lit = this.awakenedShrines.has(shrineIds[i]);
      ctx.fillStyle = '#181d30';
      ctx.fillRect(gx - 1, gy, 5, 5);
      ctx.fillStyle = lit ? '#65e2de' : '#3a4663';
      ctx.fillRect(gx, gy + 1, 3, 3);
      ctx.fillRect(gx + 1, gy, 1, 5);
      if (lit) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(gx + 1, gy + 1, 1, 1);
      }
    }

    // Compact Area Badge (top-right)
    const badgeW = 92;
    const badgeX = W - badgeW - 6;
    const badgeY = 6;
    ctx.fillStyle = 'rgba(15, 21, 36, 0.78)';
    ctx.fillRect(badgeX, badgeY, badgeW, 16);
    ctx.strokeStyle = 'rgba(101, 226, 222, 0.45)';
    ctx.lineWidth = 1;
    ctx.strokeRect(badgeX + 0.5, badgeY + 0.5, badgeW - 1, 15);
    ctx.fillStyle = '#e8f6ff';
    ctx.font = 'bold 8px "Noto Sans JP", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(area.name, badgeX + badgeW / 2, badgeY + 8.5);

    // Area Entry Title Banner
    if (this.bannerTimer > 0) {
      const alpha = Math.min(1, this.bannerTimer * 1.4);
      ctx.save();
      ctx.globalAlpha = alpha;
      const bw = 236;
      const bh = 32;
      const bxx = Math.round((W - bw) / 2);
      const byy = 22;
      ctx.fillStyle = 'rgba(12, 18, 32, 0.84)';
      ctx.fillRect(bxx, byy, bw, bh);
      ctx.fillStyle = '#fce68a';
      ctx.fillRect(bxx + 2, byy + 2, bw - 4, 1);
      ctx.fillRect(bxx + 2, byy + bh - 3, bw - 4, 1);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 11px "Noto Sans JP", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(this.bannerTitle, W / 2, byy + 12);
      ctx.fillStyle = '#9dd8e6';
      ctx.font = '7px "Noto Sans JP", sans-serif';
      ctx.fillText(this.bannerSub, W / 2, byy + 23);
      ctx.restore();
    }
  }

  private render(): void {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, W, H);
    const area = this.areas.get(this.currentAreaId);
    if (!area) return;

    this.rebuildShadowMask(area);

    const shakeX = this.shakeTime > 0 ? Math.round((Math.random() - 0.5) * 3) : 0;
    const shakeY = this.shakeTime > 0 ? Math.round((Math.random() - 0.5) * 3) : 0;

    ctx.save();
    ctx.translate(shakeX, shakeY);

    // 1. Track ③ Clean-BG terrain layer
    if (isReady(area.cleanBgImg)) {
      ctx.drawImage(area.cleanBgImg, 0, 0, W, H);
    }

    // 2. Real-time clipped water reflections, caustics, ripples & petals
    this.drawWaterLayer(ctx, area);

    // 3. Real-time clipped animated waterfall cascade (Area 2)
    if (area.waterfallMaskImg) {
      this.drawWaterfallCascade(ctx, area);
    }

    // 4. Bridge parts (drawn underneath actors/props)
    for (const pt of area.loadedParts) {
      if (pt.layer === 'bridge' && isReady(pt.img)) {
        ctx.drawImage(pt.img, pt.x, pt.y, pt.w, pt.h);
      }
    }

    // 5. Dynamic canopy & column cast shadows (with animated komorebi cutouts!)
    if (this.fxEnabled) {
      ctx.save();
      ctx.globalAlpha = area.theme === 'crystal-sanctum' ? 0.42 : 0.34;
      ctx.drawImage(this.shadowBuf.c, 0, 0);
      ctx.restore();
    }

    // 6. Strict Y-Sorted Foreground Parts + Hero!
    type DrawItem = { sortY: number; draw: () => void };
    const items: DrawItem[] = [];

    for (const pt of area.loadedParts) {
      if (pt.layer === 'bridge') continue;
      items.push({
        sortY: pt.anchorY,
        draw: () => {
          if (!isReady(pt.img)) return;
          let bobY = 0;
          if (pt.layer === 'guardian') {
            bobY = Math.round(Math.sin(this.timeSec * 2.2) * 2.2);
            // Soft hovering shadow underneath Guardian Orb
            drawPixelOval(ctx, pt.anchorX, pt.anchorY + 1, 18 - Math.round(bobY * 0.5), 6, 'rgba(20, 34, 62, 0.38)');
          }
          ctx.drawImage(pt.img, pt.x, pt.y + bobY, pt.w, pt.h);
        },
      });
    }

    items.push({
      sortY: this.hero.y,
      draw: () => this.drawHero(ctx, area),
    });

    items.sort((a, b) => a.sortY - b.sortY);
    for (const it of items) {
      it.draw();
    }

    // 7. Sparks, shockwaves & atmospheric lighting/particles
    this.drawSparksAndWaves(ctx);
    this.drawAtmosphere(ctx, area);

    // 8. Optional collision & portal debug overlay
    this.drawDebugOverlay(ctx, area);

    ctx.restore();

    // 9. Native 480x270 Pixel HUD (hidden only if user toggles future HUD option, visible cleanly in pure mode too!)
    this.drawPixelHud(ctx, area);

    // 10. Crisp room transition fade curtain
    if (this.transition.active) {
      const a =
        this.transition.phase === 'out'
          ? Math.min(1, this.transition.progress)
          : Math.max(0, 1 - this.transition.progress);
      ctx.fillStyle = `rgba(10, 14, 24, ${a.toFixed(3)})`;
      ctx.fillRect(0, 0, W, H);
    }
  }

  private loop(ts: number): void {
    const dt = (ts - this.lastTs) / 1000;
    this.lastTs = ts;
    this.update(dt);
    this.render();
    requestAnimationFrame((nextTs) => this.loop(nextTs));
  }

  private exposeDebugAPI(): void {
    (window as unknown as Record<string, unknown>).__STAGE5__ = {
      goToArea: (areaId: string, x?: number, y?: number, dir?: Dir4) => {
        const area = this.areas.get(areaId);
        if (!area) return false;
        this.enterAreaImmediate(
          areaId,
          x ?? area.defaultSpawn.x,
          y ?? area.defaultSpawn.y,
          dir ?? (areaId === 'area2' ? 'E' : areaId === 'area3' ? 'N' : 'S')
        );
        this.bannerTimer = 1.6;
        return true;
      },
      moveHero: (x: number, y: number, dir?: Dir4) => {
        this.hero.x = x;
        this.hero.y = y;
        if (dir) this.hero.dir = dir;
        this.updatePromptHint();
      },
      interact: () => this.triggerInteractOrSlash(true),
      setFx: (v: boolean) => {
        this.fxEnabled = v;
        this.chkFx.checked = v;
      },
      setDebug: (v: boolean) => {
        this.debugEnabled = v;
        this.chkDebug.checked = v;
      },
      togglePure: () => this.togglePure(),
      getState: () => ({
        area: this.currentAreaId,
        hero: { x: Math.round(this.hero.x), y: Math.round(this.hero.y), dir: this.hero.dir },
        shrines: Array.from(this.awakenedShrines),
        loadedAreas: Array.from(this.areas.keys()),
      }),
    };
  }
}

new Stage5App();
