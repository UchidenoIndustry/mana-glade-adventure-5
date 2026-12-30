import layoutJson from '../shared/scene-layout.json';
import type {
  BirdState,
  ButterflyState,
  Dir4,
  DragonflyState,
  GrassTuftState,
  GuardianState,
  HeroState,
  MoteParticle,
  SceneLayout,
  StreamPetal,
} from './types';

export const LAYOUT = layoutJson as unknown as SceneLayout;

function catmullRom(pts: [number, number][], steps = 24, closed = false): [number, number][] {
  const out: [number, number][] = [];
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

function pointInPoly(x: number, y: number, pts: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0];
    const yi = pts[i][1];
    const xj = pts[j][0];
    const yj = pts[j][1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-9) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function distToPoly(x: number, y: number, pts: [number, number][]): number {
  let minD = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const ax = pts[i][0];
    const ay = pts[i][1];
    const bx = pts[i + 1][0];
    const by = pts[i + 1][1];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy + 1e-9;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2));
    const d = Math.hypot(x - (ax + dx * t), y - (ay + dy * t));
    if (d < minD) minD = d;
  }
  return minD;
}

export class GladeWorld {
  public readonly streamSpline: [number, number][];
  public readonly terracePoly: [number, number][];
  public readonly hero: HeroState;
  public readonly guardian: GuardianState;
  public readonly grassTufts: GrassTuftState[];
  public readonly birds: BirdState[];
  public readonly butterflies: ButterflyState[];
  public readonly dragonflies: DragonflyState[];
  public readonly streamPetals: StreamPetal[];
  public readonly particles: MoteParticle[] = [];
  public readonly pollen: { x: number; y: number; vx: number; vy: number; phase: number; size: number }[] = [];
  public timeSec = 0;
  public shakeTime = 0;

  constructor() {
    this.streamSpline = catmullRom(LAYOUT.stream.points, 24, false);
    this.terracePoly = catmullRom(LAYOUT.terrace.points, 8, true);

    this.hero = {
      x: LAYOUT.heroSpawn.x,
      y: LAYOUT.heroSpawn.y,
      elev: 0,
      dir: 'S',
      moving: false,
      sprinting: false,
      walkTimer: 0,
      idleTimer: 0,
      blinkTimer: 2.6,
      isBlinking: false,
      slashTimer: 0,
      slashDuration: 0.24,
      slashCooldown: 0,
      stepDustTimer: 0,
      inShadeAmount: 0,
      mood: 'normal',
      moodHoldTimer: 0,
      hp: 6,
      maxHp: 6,
      mp: 100,
      maxMp: 100,
    };

    this.guardian = {
      x: LAYOUT.guardian.x,
      y: LAYOUT.guardian.y,
      elev: 1,
      pulse: 0,
      awakeAmount: 0,
    };

    this.grassTufts = LAYOUT.grassTufts.map((g, idx) => ({
      x: g.x,
      y: g.y,
      kind: g.kind,
      bend: 0,
      bendVel: 0,
      cut: false,
      regrowTimer: 0,
      seed: idx * 1.37 + 0.5,
    }));

    this.birds = LAYOUT.birds.map((b, idx) => ({
      homeX: b.x,
      homeY: b.y,
      x: b.x,
      y: b.y,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      flying: false,
      hopTimer: 1.5 + idx * 1.1,
      hopZ: 0,
      facing: idx % 2 === 0 ? 1 : -1,
      wingPhase: idx * 2,
    }));

    this.butterflies = LAYOUT.butterflies.map((b, idx) => ({
      homeX: b.x,
      homeY: b.y,
      x: b.x,
      y: b.y,
      phase: idx * 2.1,
      speed: 1.1 + idx * 0.22,
      color: b.color,
    }));

    this.dragonflies = LAYOUT.dragonflies.map((d, idx) => ({
      homeX: d.x,
      homeY: d.y,
      x: d.x,
      y: d.y,
      tx: d.x,
      ty: d.y,
      pauseTimer: 0.6 + idx * 0.8,
      phase: idx * 3.1,
    }));

    this.streamPetals = Array.from({ length: 14 }, (_, i) => ({
      t: i / 14,
      laneOffset: ((i * 37) % 15) - 7,
      speed: 0.022 + (i % 4) * 0.004,
      color: i % 4 === 0 ? '#fff0eb' : i % 3 === 0 ? '#f9bcc2' : '#e2849a',
      size: i % 3 === 0 ? 2 : 1,
      phase: i * 1.9,
    }));

    for (let i = 0; i < 24; i++) {
      this.pollen.push({
        x: (i * 53) % LAYOUT.width,
        y: (i * 37) % LAYOUT.height,
        vx: 4 + (i % 5) * 1.4,
        vy: 1.5 + (i % 3) * 0.8,
        phase: i * 1.1,
        size: i % 4 === 0 ? 2 : 1,
      });
    }
  }

  public sampleStreamAt(t: number): { x: number; y: number } {
    const clamped = Math.max(0, Math.min(0.9999, t));
    const f = clamped * (this.streamSpline.length - 1);
    const i = Math.floor(f);
    const frac = f - i;
    const a = this.streamSpline[i];
    const b = this.streamSpline[Math.min(this.streamSpline.length - 1, i + 1)];
    return { x: a[0] + (b[0] - a[0]) * frac, y: a[1] + (b[1] - a[1]) * frac };
  }

  public isOnBridge(x: number, y: number): boolean {
    const br = LAYOUT.bridge;
    return (
      Math.abs(x - br.cx) <= br.width * 0.44 &&
      Math.abs(y - br.cy) <= br.height * 0.56
    );
  }

  public isOnStairs(x: number, y: number): boolean {
    const st = LAYOUT.terrace.stairs;
    return (
      Math.abs(x - st.x) <= st.width * 0.44 &&
      y >= st.yTop - 4 &&
      y <= st.yBottom + 4
    );
  }

  public isInWater(x: number, y: number): boolean {
    if (this.isOnBridge(x, y)) return false;
    const pd = LAYOUT.pond;
    if (Math.hypot((x - pd.cx) / (pd.rx + 2), (y - pd.cy) / (pd.ry + 2)) < 1.0) return true;
    return distToPoly(x, y, this.streamSpline) < LAYOUT.stream.halfWidth + 2;
  }

  public isInsideTerraceTop(x: number, y: number): boolean {
    return pointInPoly(x, y, this.terracePoly);
  }

  public isBlockedByCliffWall(x: number, y: number): boolean {
    if (this.isOnStairs(x, y)) return false;
    // Cliff face occupies the band directly below the terrace top
    return (
      this.isInsideTerraceTop(x, y) ||
      this.isInsideTerraceTop(x, y - LAYOUT.terrace.cliffHeight)
    );
  }

  public canWalkAt(x: number, y: number, elev: 0 | 1): boolean {
    if (x < 14 || x > LAYOUT.width - 14 || y < 26 || y > LAYOUT.height - 8) return false;
    const onStairs = this.isOnStairs(x, y);

    if (elev === 1) {
      if (!this.isInsideTerraceTop(x, y) && !onStairs) return false;
      // Guardian sanctuary body
      if (Math.hypot(x - this.guardian.x, (y - this.guardian.y) * 1.4) < 17) return false;
    } else {
      if (this.isInWater(x, y)) return false;
      if (!onStairs && this.isBlockedByCliffWall(x, y)) return false;
    }

    // Solid props on same elevation
    for (const p of LAYOUT.props) {
      if (p.elev !== elev) continue;
      if (p.kind === 'ruin-arch') {
        // Only the two pillars are solid, center archway is open!
        const hitL = Math.hypot(x - (p.x - 33), (y - p.y) * 1.3) < 11;
        const hitR = Math.hypot(x - (p.x + 33), (y - p.y) * 1.3) < 11;
        if (hitL || hitR) return true ? false : true;
        continue;
      }
      if (Math.hypot(x - p.x, (y - p.y) * 1.35) < p.radius) return false;
    }
    return true;
  }

  public triggerSlash(): void {
    const h = this.hero;
    if (h.slashCooldown > 0) return;
    h.slashTimer = h.slashDuration;
    h.slashCooldown = 0.32;
    h.mood = 'battle';
    h.moodHoldTimer = 0.85;
    this.shakeTime = 0.08;

    const dirVec: Record<Dir4, [number, number]> = {
      S: [0, 1],
      E: [1, 0],
      N: [0, -1],
      W: [-1, 0],
    };
    const [dx, dy] = dirVec[h.dir];
    const hitX = h.x + dx * 16;
    const hitY = h.y - 6 + dy * 14;

    // Slash sparks
    for (let i = 0; i < 6; i++) {
      const a = Math.atan2(dy, dx) + (Math.random() - 0.5) * 1.4;
      const spd = 28 + Math.random() * 34;
      this.particles.push({
        x: hitX,
        y: hitY,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 8,
        life: 0,
        maxLife: 0.24 + Math.random() * 0.14,
        color: i % 2 === 0 ? '#bdfcf0' : '#65e2de',
        size: i % 3 === 0 ? 2 : 1,
        kind: 'spark',
      });
    }

    // Cut nearby grass & flowers!
    for (const g of this.grassTufts) {
      if (g.cut) continue;
      if (Math.hypot(g.x - hitX, g.y - hitY) < 22) {
        g.cut = true;
        g.regrowTimer = 7.0;
        const leafCols =
          g.kind === 'flower-pink'
            ? ['#f9bcc2', '#e2849a', '#72b462']
            : g.kind === 'flower-gold'
              ? ['#fce68a', '#f2be4e', '#72b462']
              : ['#a4d16c', '#72b462', '#4c905e'];
        for (let k = 0; k < 5; k++) {
          this.particles.push({
            x: g.x + (Math.random() - 0.5) * 4,
            y: g.y - 4,
            vx: (Math.random() - 0.5) * 34 + dx * 12,
            vy: -18 - Math.random() * 20,
            life: 0,
            maxLife: 0.5 + Math.random() * 0.25,
            color: leafCols[k % leafCols.length],
            size: k % 2 === 0 ? 2 : 1,
            kind: 'leaf',
          });
        }
      }
    }

    // Resonate with Guardian if slashing on the sanctuary terrace!
    if (h.elev === 1 && Math.hypot(h.x - this.guardian.x, h.y - this.guardian.y) < 62) {
      this.guardian.pulse = 1.0;
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        this.particles.push({
          x: this.guardian.x,
          y: this.guardian.y - 24,
          vx: Math.cos(a) * 32,
          vy: Math.sin(a) * 24 - 10,
          life: 0,
          maxLife: 0.65,
          color: i % 2 === 0 ? '#bdfcf0' : '#fce68a',
          size: 2,
          kind: 'spark',
        });
      }
    }
  }

  public getLocationLabel(): string {
    const h = this.hero;
    if (h.elev === 1) return '聖域の段丘（守護者前）';
    if (this.isOnBridge(h.x, h.y)) return '渓流の木橋';
    if (Math.hypot(h.x - LAYOUT.plaza.cx, h.y - LAYOUT.plaza.cy) < 42) return '陽だまりの石畳広場';
    if (Math.hypot(h.x - LAYOUT.pond.cx, h.y - LAYOUT.pond.cy) < 64) return '睡蓮のほとり';
    if (h.x < 155 && h.y < 155) return '古大樹の木陰';
    if (h.x > 335 && h.y < 155) return '桜樹のほとり';
    return 'マナの草原';
  }

  public update(dt: number, input: { dx: number; dy: number; sprint: boolean }, sampleShade: (x: number, y: number) => number): void {
    const clampedDt = Math.min(0.05, dt);
    this.timeSec += clampedDt;
    if (this.shakeTime > 0) this.shakeTime = Math.max(0, this.shakeTime - clampedDt);

    const h = this.hero;
    if (h.slashTimer > 0) h.slashTimer = Math.max(0, h.slashTimer - clampedDt);
    if (h.slashCooldown > 0) h.slashCooldown = Math.max(0, h.slashCooldown - clampedDt);
    if (h.moodHoldTimer > 0) h.moodHoldTimer = Math.max(0, h.moodHoldTimer - clampedDt);

    // Hero movement & smooth collision sliding
    const len = Math.hypot(input.dx, input.dy);
    const speed = (input.sprint ? 78 : 54) * (h.slashTimer > 0 ? 0.35 : 1.0);
    h.sprinting = input.sprint && len > 0.05;
    h.moving = len > 0.05;

    if (h.moving) {
      const nx = input.dx / len;
      const ny = input.dy / len;
      if (Math.abs(nx) >= Math.abs(ny)) h.dir = nx > 0 ? 'E' : 'W';
      else h.dir = ny > 0 ? 'S' : 'N';

      const nextX = h.x + nx * speed * clampedDt;
      const nextY = h.y + ny * speed * clampedDt;

      // Handle elevation transition smoothly along the stone staircase
      let targetElev = h.elev;
      if (this.isOnStairs(nextX, nextY)) {
        const midY = (LAYOUT.terrace.stairs.yTop + LAYOUT.terrace.stairs.yBottom) * 0.5;
        targetElev = nextY < midY ? 1 : 0;
      }

      if (this.canWalkAt(nextX, nextY, targetElev)) {
        h.x = nextX;
        h.y = nextY;
        h.elev = targetElev;
      } else if (this.canWalkAt(nextX, h.y, h.elev)) {
        h.x = nextX;
      } else if (this.canWalkAt(h.x, nextY, h.elev)) {
        h.y = nextY;
      }

      h.walkTimer += clampedDt * (h.sprinting ? 10.5 : 7.4);
      h.idleTimer = 0;
      h.isBlinking = false;

      // Subtle footstep dust
      h.stepDustTimer -= clampedDt;
      if (h.stepDustTimer <= 0) {
        h.stepDustTimer = h.sprinting ? 0.16 : 0.28;
        this.particles.push({
          x: h.x + (Math.random() - 0.5) * 4,
          y: h.y - 1,
          vx: -nx * 8 + (Math.random() - 0.5) * 4,
          vy: -4 - Math.random() * 4,
          life: 0,
          maxLife: 0.28,
          color: '#e3c99b',
          size: 1,
          kind: 'dust',
        });
      }
    } else {
      h.idleTimer += clampedDt;
      h.blinkTimer -= clampedDt;
      if (h.blinkTimer <= 0) {
        h.isBlinking = !h.isBlinking;
        h.blinkTimer = h.isBlinking ? 0.13 : 2.2 + Math.random() * 2.5;
      }
    }

    // Dynamic shadow-mask ambient tinting (smooth lerp when stepping into/out of tree/cliff shadow!)
    const rawShade = sampleShade(h.x, h.y);
    h.inShadeAmount += (rawShade - h.inShadeAmount) * Math.min(1, clampedDt * 9);

    // Guardian awareness & pulse
    const distToGuardian = Math.hypot(h.x - this.guardian.x, h.y - this.guardian.y);
    const targetAwake = h.elev === 1 && distToGuardian < 75 ? 1 : 0;
    this.guardian.awakeAmount += (targetAwake - this.guardian.awakeAmount) * Math.min(1, clampedDt * 3.5);
    this.guardian.pulse = Math.max(0, this.guardian.pulse - clampedDt * 1.4);

    // Contextual portrait mood!
    if (h.moodHoldTimer <= 0) {
      if (h.elev === 1 && distToGuardian < 68) {
        h.mood = 'wow';
      } else if (this.grassTufts.some((g) => !g.cut && g.kind.startsWith('flower') && Math.hypot(g.x - h.x, g.y - h.y) < 20)) {
        h.mood = 'smile';
      } else {
        h.mood = 'normal';
      }
    }

    // Interactive grass rustle physics
    for (const g of this.grassTufts) {
      if (g.cut) {
        g.regrowTimer -= clampedDt;
        if (g.regrowTimer <= 0) g.cut = false;
        continue;
      }
      const dist = Math.hypot(h.x - g.x, h.y - g.y);
      if (dist < 13 && h.moving) {
        const pushDir = h.x < g.x ? 1 : -1;
        g.bendVel += pushDir * 22 * clampedDt;
      }
      // Spring back toward gentle wind sway
      const target = Math.sin(this.timeSec * 2.2 + g.seed) * 0.55;
      g.bendVel += (target - g.bend) * 28 * clampedDt;
      g.bendVel *= Math.pow(0.08, clampedDt);
      g.bend = Math.max(-2.6, Math.min(2.6, g.bend + g.bendVel * clampedDt));
    }

    // Birds: hop peacefully, startle & take flight when hero gets close!
    for (const b of this.birds) {
      if (!b.flying) {
        b.hopTimer -= clampedDt;
        if (b.hopTimer <= 0) {
          b.hopTimer = 1.4 + Math.random() * 2.4;
          b.facing = Math.random() < 0.5 ? -1 : 1;
          b.hopZ = 3.2;
        }
        b.hopZ = Math.max(0, b.hopZ - 14 * clampedDt);
        if (Math.hypot(h.x - b.x, h.y - b.y) < 34) {
          b.flying = true;
          b.vx = (b.x >= h.x ? 1 : -1) * (46 + Math.random() * 18);
          b.vy = -22 - Math.random() * 14;
          b.vz = 26;
          h.mood = 'wow';
          h.moodHoldTimer = 0.65;
        }
      } else {
        b.wingPhase += clampedDt * 22;
        b.x += b.vx * clampedDt;
        b.y += b.vy * clampedDt;
        b.z += b.vz * clampedDt;
        b.vz = Math.min(35, b.vz + 8 * clampedDt);
        // Respawn gently offscreen back to perch after flying away
        if (b.x < -30 || b.x > LAYOUT.width + 30 || b.y < -40) {
          if (Math.hypot(h.x - b.homeX, h.y - b.homeY) > 70) {
            b.flying = false;
            b.x = b.homeX;
            b.y = b.homeY;
            b.z = 0;
          }
        }
      }
    }

    // Butterflies
    for (const bf of this.butterflies) {
      bf.phase += clampedDt * bf.speed;
      bf.x = bf.homeX + Math.sin(bf.phase * 1.1) * 18 + Math.cos(bf.phase * 2.3) * 6;
      bf.y = bf.homeY + Math.cos(bf.phase * 1.4) * 10 - 6;
    }

    // Dragonflies darting & hovering over water
    for (const df of this.dragonflies) {
      df.phase += clampedDt * 18;
      if (df.pauseTimer > 0) {
        df.pauseTimer -= clampedDt;
        if (df.pauseTimer <= 0) {
          df.tx = df.homeX + (Math.random() - 0.5) * 44;
          df.ty = df.homeY + (Math.random() - 0.5) * 18;
        }
      } else {
        const dx = df.tx - df.x;
        const dy = df.ty - df.y;
        const d = Math.hypot(dx, dy);
        if (d < 2.5) {
          df.pauseTimer = 0.7 + Math.random() * 1.4;
        } else {
          df.x += (dx / d) * 64 * clampedDt;
          df.y += (dy / d) * 64 * clampedDt;
        }
      }
    }

    // Floating cherry petals drifting along stream spline
    for (const sp of this.streamPetals) {
      sp.t = (sp.t + sp.speed * clampedDt) % 1.0;
    }

    // Drifting golden sunbeam pollen motes
    for (const pm of this.pollen) {
      pm.x = (pm.x + pm.vx * clampedDt) % LAYOUT.width;
      pm.y = (pm.y + (pm.vy + Math.sin(this.timeSec * 1.2 + pm.phase) * 2.5) * clampedDt + LAYOUT.height) % LAYOUT.height;
    }

    // Particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += clampedDt;
      if (p.life >= p.maxLife) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * clampedDt;
      p.y += p.vy * clampedDt;
      if (p.kind === 'leaf') {
        p.vy += 42 * clampedDt;
        p.vx *= 0.96;
      } else if (p.kind === 'spark') {
        p.vx *= 0.92;
        p.vy *= 0.92;
      }
    }
  }
}
