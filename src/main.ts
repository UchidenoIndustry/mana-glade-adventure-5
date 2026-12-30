import './style.css';
import { PinnaclePixelRenderer } from './renderer';
import type { RenderOptions, TrackMode } from './types';
import { GladeWorld, LAYOUT } from './world';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;
ctx.imageSmoothingEnabled = false;

const appEl = document.getElementById('app')!;
const stageWrap = document.getElementById('stage-wrap')!;
const splitOverlay = document.getElementById('split-overlay')!;
const splitSlider = document.getElementById('split-slider') as HTMLInputElement;
const splitLabelLeft = document.getElementById('split-label-left')!;
const splitLabelRight = document.getElementById('split-label-right')!;
const pureHint = document.getElementById('pure-hint')!;
const statusReadout = document.getElementById('status-readout')!;
const toggleBarBtn = document.getElementById('toggle-bar-btn')!;
const trackBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('.track-btn'));

const optShadows = document.getElementById('opt-shadows') as HTMLInputElement;
const optWater = document.getElementById('opt-water') as HTMLInputElement;
const optAtmo = document.getElementById('opt-atmo') as HTMLInputElement;
const optLife = document.getElementById('opt-life') as HTMLInputElement;
const optHud = document.getElementById('opt-hud') as HTMLInputElement;

const world = new GladeWorld();
const renderer = new PinnaclePixelRenderer();

let trackMode: TrackMode = 'hybrid25';
let splitPct = 50;
let pureMode = false;

const opts: RenderOptions = {
  shadows: true,
  water: true,
  atmosphere: true,
  wildlife: true,
  hud: true,
};

function syncCanvasScale(): void {
  const rect = stageWrap.getBoundingClientRect();
  const availW = Math.max(480, rect.width);
  const availH = Math.max(270, rect.height);
  // Prefer crisp integer scale when space allows; fall back to exact 16:9 aspect fill with nearest-neighbor
  const intScale = Math.floor(Math.min(availW / LAYOUT.width, availH / LAYOUT.height));
  let dispW: number;
  let dispH: number;
  if (intScale >= 2) {
    dispW = LAYOUT.width * intScale;
    dispH = LAYOUT.height * intScale;
  } else {
    const s = Math.min(availW / LAYOUT.width, availH / LAYOUT.height);
    dispW = Math.floor(LAYOUT.width * s);
    dispH = Math.floor(LAYOUT.height * s);
  }
  canvas.style.width = `${dispW}px`;
  canvas.style.height = `${dispH}px`;
  splitOverlay.style.width = `${dispW}px`;
  splitOverlay.style.height = `${dispH}px`;
}

function setTrack(mode: TrackMode): void {
  trackMode = mode;
  for (const btn of trackBtns) {
    btn.classList.toggle('active', btn.dataset.track === mode);
  }
  const isSplit = mode === 'split-2-25' || mode === 'split-25-3';
  splitOverlay.classList.toggle('hidden', !isSplit);
  if (mode === 'split-2-25') {
    splitLabelLeft.textContent = '← ② ハイブリッド（コード地形）';
    splitLabelRight.textContent = '②.5 描き込み背景+動的（プレイ可） →';
  } else if (mode === 'split-25-3') {
    splitLabelLeft.textContent = '← ②.5 描き込み背景+動的（プレイ可）';
    splitLabelRight.textContent = '③ AI理論上限（静止画） →';
  }
}

function togglePureMode(): void {
  pureMode = !pureMode;
  appEl.classList.toggle('pure-mode', pureMode);
  pureHint.classList.toggle('hidden', !pureMode);
  syncCanvasScale();
}

for (const btn of trackBtns) {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.track as TrackMode;
    setTrack(mode);
  });
}

toggleBarBtn.addEventListener('click', togglePureMode);
splitSlider.addEventListener('input', () => {
  splitPct = Number(splitSlider.value);
});

const syncOpts = () => {
  opts.shadows = optShadows.checked;
  opts.water = optWater.checked;
  opts.atmosphere = optAtmo.checked;
  opts.wildlife = optLife.checked;
  opts.hud = optHud.checked;
};
for (const cb of [optShadows, optWater, optAtmo, optLife, optHud]) {
  cb.addEventListener('change', syncOpts);
}

// Keyboard & Pointer controls
const keys = new Set<string>();
window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) {
    e.preventDefault();
  }
  keys.add(k);

  if (k === ' ' || k === 'j') world.triggerSlash();
  else if (k === '1') setTrack('code');
  else if (k === '2') setTrack('hybrid');
  else if (k === '3') setTrack('hybrid25');
  else if (k === '4') setTrack('ref');
  else if (k === '5') setTrack('split-2-25');
  else if (k === '6') setTrack('split-25-3');
  else if (k === 'h') togglePureMode();
  else if (k === 'l') { optShadows.checked = !optShadows.checked; syncOpts(); }
  else if (k === 'r') { optWater.checked = !optWater.checked; syncOpts(); }
  else if (k === 'g') { optAtmo.checked = !optAtmo.checked; syncOpts(); }
  else if (k === 'e') { optLife.checked = !optLife.checked; syncOpts(); }
  else if (k === 'u') { optHud.checked = !optHud.checked; syncOpts(); }
});

window.addEventListener('keyup', (e) => {
  keys.delete(e.key.toLowerCase());
});

canvas.addEventListener('pointerdown', () => {
  world.triggerSlash();
});

window.addEventListener('resize', syncCanvasScale);
setTrack('hybrid25');
syncCanvasScale();

// Expose tiny debug hook for automated visual inspection!
(window as unknown as Record<string, unknown>).__ADV5__ = {
  setTrack,
  setSplit: (v: number) => {
    splitPct = v;
    splitSlider.value = String(v);
  },
  setOpts: (partial: Partial<RenderOptions>) => {
    Object.assign(opts, partial);
    optShadows.checked = opts.shadows;
    optWater.checked = opts.water;
    optAtmo.checked = opts.atmosphere;
    optLife.checked = opts.wildlife;
    optHud.checked = opts.hud;
  },
  moveHeroTo: (x: number, y: number, elev: 0 | 1 = 0) => {
    world.hero.x = x;
    world.hero.y = y;
    world.hero.elev = elev;
  },
  slash: () => world.triggerSlash(),
  togglePureMode,
};

let lastTs = performance.now();
function loop(ts: number): void {
  const dt = (ts - lastTs) / 1000;
  lastTs = ts;

  let dx = 0;
  let dy = 0;
  if (keys.has('a') || keys.has('arrowleft')) dx -= 1;
  if (keys.has('d') || keys.has('arrowright')) dx += 1;
  if (keys.has('w') || keys.has('arrowup')) dy -= 1;
  if (keys.has('s') || keys.has('arrowdown')) dy += 1;
  const sprint = keys.has('shift');

  world.update(dt, { dx, dy, sprint }, (x, y) => renderer.sampleShade(x, y));
  renderer.render(ctx, world, trackMode, splitPct, opts);

  const shadeStr = world.hero.inShadeAmount > 0.35 ? '木陰（環境減光中）' : '日向';
  statusReadout.textContent = `${shadeStr} / ${world.getLocationLabel()}`;

  requestAnimationFrame(loop);
}

requestAnimationFrame(loop);
