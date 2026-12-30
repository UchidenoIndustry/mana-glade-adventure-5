export type TrackMode = 'code' | 'hybrid' | 'hybrid25' | 'ref' | 'split-2-25' | 'split-25-3';
export type Dir4 = 'S' | 'E' | 'N' | 'W';
export type PortraitMood = 'normal' | 'battle' | 'smile' | 'wow';

export interface RenderOptions {
  shadows: boolean;
  water: boolean;
  atmosphere: boolean;
  wildlife: boolean;
  hud: boolean;
}

export interface PropSpec {
  id: string;
  kind:
    | 'ancient-tree'
    | 'blossom-tree'
    | 'sapling'
    | 'ruin-arch'
    | 'ruin-pillar'
    | 'fallen-log'
    | 'moss-boulder'
    | 'lantern'
    | 'signpost';
  x: number;
  y: number;
  elev: 0 | 1;
  radius: number;
  canopyRx?: number;
  canopyRy?: number;
  canopyOffY?: number;
  lightRadius?: number;
  lightColor?: string;
  reflect?: boolean;
}

export interface GrassTuftState {
  x: number;
  y: number;
  kind: 'tall-grass' | 'reed' | 'flower-white' | 'flower-pink' | 'flower-gold';
  bend: number;
  bendVel: number;
  cut: boolean;
  regrowTimer: number;
  seed: number;
}

export interface BirdState {
  homeX: number;
  homeY: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  flying: boolean;
  hopTimer: number;
  hopZ: number;
  facing: number;
  wingPhase: number;
}

export interface ButterflyState {
  homeX: number;
  homeY: number;
  x: number;
  y: number;
  phase: number;
  speed: number;
  color: string;
}

export interface DragonflyState {
  homeX: number;
  homeY: number;
  x: number;
  y: number;
  tx: number;
  ty: number;
  pauseTimer: number;
  phase: number;
}

export interface StreamPetal {
  t: number;
  laneOffset: number;
  speed: number;
  color: string;
  size: number;
  phase: number;
}

export interface MoteParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: string;
  size: number;
  kind: 'leaf' | 'spark' | 'dust' | 'petal' | 'pollen' | 'ripple';
}

export interface HeroState {
  x: number;
  y: number;
  elev: 0 | 1;
  dir: Dir4;
  moving: boolean;
  sprinting: boolean;
  walkTimer: number;
  idleTimer: number;
  blinkTimer: number;
  isBlinking: boolean;
  slashTimer: number;
  slashDuration: number;
  slashCooldown: number;
  stepDustTimer: number;
  inShadeAmount: number;
  mood: PortraitMood;
  moodHoldTimer: number;
  hp: number;
  maxHp: number;
  mp: number;
  maxMp: number;
}

export interface GuardianState {
  x: number;
  y: number;
  elev: 1;
  pulse: number;
  awakeAmount: number;
}

export interface GuardianMeta {
  fullW: number;
  fullH: number;
  parts: Record<
    'torso' | 'wing-l' | 'wing-r' | 'tail',
    { file: string; ox: number; oy: number; w: number; h: number }
  >;
}

export interface SceneLayout {
  width: number;
  height: number;
  sunDir: { x: number; y: number };
  terrace: {
    cliffHeight: number;
    topY: number;
    bottomY: number;
    leftX: number;
    rightX: number;
    points: [number, number][];
    stairs: { x: number; yTop: number; yBottom: number; width: number };
    altar: { cx: number; cy: number; rx: number; ry: number };
  };
  stream: {
    halfWidth: number;
    bankHeight: number;
    points: [number, number][];
  };
  pond: { cx: number; cy: number; rx: number; ry: number };
  bridge: { cx: number; cy: number; width: number; height: number };
  plaza: { cx: number; cy: number; rx: number; ry: number };
  paths: [number, number][][];
  stepStones: { x: number; y: number }[];
  props: PropSpec[];
  guardian: { x: number; y: number; elev: 1 };
  heroSpawn: { x: number; y: number; elev: 0 };
  grassTufts: { x: number; y: number; kind: GrassTuftState['kind'] }[];
  birds: { x: number; y: number }[];
  butterflies: { x: number; y: number; color: string }[];
  dragonflies: { x: number; y: number }[];
}
