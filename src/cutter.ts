import './cutter.css';

type ViewMode = 'cut' | 'sheet' | 'clean' | 'play';
type ToolMode = 'diff-box' | 'smart-box' | 'wand' | 'brush' | 'eraser' | 'anchor';
type CleanToolMode = 'white-wand' | 'erase-px' | 'restore-px';
type CleanBgMode = 'grass' | 'magenta' | 'navy' | 'checker';
type PartLayer = 'prop' | 'bridge' | 'guardian';

interface CutPart {
  id: string;
  label: string;
  source: 'nb-sheet' | 'diff-cut' | 'manual' | 'sheet-split';
  x: number;
  y: number;
  w: number;
  h: number;
  anchorX: number;
  anchorY: number;
  layer: PartLayer;
  canvas: HTMLCanvasElement;
  originalCanvas: HTMLCanvasElement;
  undoStack: ImageData[];
  thumbUrl: string;
}

interface ManifestJson {
  width: number;
  height: number;
  sceneImage: string;
  cleanBgImage: string;
  waterMaskImage: string;
  partsSheetPreview: string;
  parts: {
    id: string;
    label: string;
    source: CutPart['source'];
    file: string;
    x: number;
    y: number;
    w: number;
    h: number;
    anchorX: number;
    anchorY: number;
    layer: PartLayer;
  }[];
}

// DOM Elements
const canvas = document.getElementById('cutter-canvas') as HTMLCanvasElement;
const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
ctx.imageSmoothingEnabled = false;

const previewCanvas = document.getElementById('part-preview-canvas') as HTMLCanvasElement;
const previewCtx = previewCanvas.getContext('2d')!;
previewCtx.imageSmoothingEnabled = false;

const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>('.ct-tab'));
const toolBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('.ct-tool'));
const cleanToolBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('.ct-clean-tool'));
const swatchBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('.ct-swatch'));
const panelCut = document.getElementById('panel-cut-tools')!;
const panelSheet = document.getElementById('panel-sheet-tools')!;
const panelClean = document.getElementById('panel-clean-tools')!;
const panelPlay = document.getElementById('panel-play-tools')!;

const sliderCleanLum = document.getElementById('slider-clean-lum') as HTMLInputElement;
const sliderCleanSat = document.getElementById('slider-clean-sat') as HTMLInputElement;
const sliderCleanZoom = document.getElementById('slider-clean-zoom') as HTMLInputElement;
const valCleanLum = document.getElementById('val-clean-lum')!;
const valCleanSat = document.getElementById('val-clean-sat')!;
const valCleanZoom = document.getElementById('val-clean-zoom')!;
const chkProtectHighlights = document.getElementById('chk-protect-highlights') as HTMLInputElement;
const chkDefringeRecolor = document.getElementById('chk-defringe-recolor') as HTMLInputElement;
const btnCleanAuto = document.getElementById('btn-clean-auto') as HTMLButtonElement;
const btnCleanFringe = document.getElementById('btn-clean-fringe') as HTMLButtonElement;
const btnCleanHoles = document.getElementById('btn-clean-holes') as HTMLButtonElement;
const btnCleanDust = document.getElementById('btn-clean-dust') as HTMLButtonElement;
const btnCleanAllParts = document.getElementById('btn-clean-all-parts') as HTMLButtonElement;
const btnCleanUndo = document.getElementById('btn-clean-undo') as HTMLButtonElement;
const cleanResultInfo = document.getElementById('clean-result-info')!;

const fileScene = document.getElementById('file-scene') as HTMLInputElement;
const fileBg = document.getElementById('file-bg') as HTMLInputElement;
const fileSheet = document.getElementById('file-sheet') as HTMLInputElement;
const btnLoadSample = document.getElementById('btn-load-sample') as HTMLButtonElement;

const sliderTol = document.getElementById('slider-tol') as HTMLInputElement;
const sliderBrush = document.getElementById('slider-brush') as HTMLInputElement;
const sliderZoom = document.getElementById('slider-zoom') as HTMLInputElement;
const sliderWhite = document.getElementById('slider-white') as HTMLInputElement;
const sliderSheetScale = document.getElementById('slider-sheet-scale') as HTMLInputElement;

const valTol = document.getElementById('val-tol')!;
const valBrush = document.getElementById('val-brush')!;
const valZoom = document.getElementById('val-zoom')!;
const valWhite = document.getElementById('val-white')!;
const valSheetScale = document.getElementById('val-sheet-scale')!;

const chkFillHoles = document.getElementById('chk-fill-holes') as HTMLInputElement;
const chkDropShadow = document.getElementById('chk-drop-shadow') as HTMLInputElement;
const chkShowDiff = document.getElementById('chk-show-diff') as HTMLInputElement;
const chkPlayFx = document.getElementById('chk-play-fx') as HTMLInputElement;
const chkPlayAnchors = document.getElementById('chk-play-anchors') as HTMLInputElement;

const btnCommitPart = document.getElementById('btn-commit-part') as HTMLButtonElement;
const btnInpaintBg = document.getElementById('btn-inpaint-bg') as HTMLButtonElement;
const btnClearSel = document.getElementById('btn-clear-sel') as HTMLButtonElement;
const btnAutoSplitSheet = document.getElementById('btn-auto-split-sheet') as HTMLButtonElement;
const sheetResultInfo = document.getElementById('sheet-result-info')!;

const partsListEl = document.getElementById('parts-list')!;
const partsCountEl = document.getElementById('parts-count')!;
const statusMsg = document.getElementById('status-msg')!;
const cursorCoords = document.getElementById('cursor-coords')!;

const propName = document.getElementById('prop-name') as HTMLInputElement;
const propX = document.getElementById('prop-x') as HTMLInputElement;
const propY = document.getElementById('prop-y') as HTMLInputElement;
const propAy = document.getElementById('prop-ay') as HTMLInputElement;
const propLayer = document.getElementById('prop-layer') as HTMLSelectElement;
const btnDlPart = document.getElementById('btn-dl-part') as HTMLButtonElement;
const btnDelPart = document.getElementById('btn-del-part') as HTMLButtonElement;
const btnDlBg = document.getElementById('btn-dl-bg') as HTMLButtonElement;
const btnDlManifest = document.getElementById('btn-dl-manifest') as HTMLButtonElement;
const btnDlSheet = document.getElementById('btn-dl-sheet') as HTMLButtonElement;

// State
let viewMode: ViewMode = 'cut';
let toolMode: ToolMode = 'diff-box';
let cleanToolMode: CleanToolMode = 'white-wand';
let cleanBgMode: CleanBgMode = 'grass';
let cleanZoom = 0; // 0 = auto-fit selected part!
let imgW = 480;
let imgH = 270;
let zoom = 0; // 0 = auto-fit stage width/height cleanly!
const canvasScrollEl = document.getElementById('canvas-scroll')!;

const sceneBuf = document.createElement('canvas');
const sceneCtx = sceneBuf.getContext('2d', { willReadFrequently: true })!;
const bgBuf = document.createElement('canvas');
const bgCtx = bgBuf.getContext('2d', { willReadFrequently: true })!;
const waterMaskBuf = document.createElement('canvas');
const waterMaskCtx = waterMaskBuf.getContext('2d', { willReadFrequently: true })!;
const sheetBuf = document.createElement('canvas');
const sheetCtx = sheetBuf.getContext('2d', { willReadFrequently: true })!;
const reflectBuf = document.createElement('canvas');
const reflectCtx = reflectBuf.getContext('2d')!;

let hasCleanBg = false;
let hasWaterMask = false;
let hasSheet = false;

let selMask = new Uint8Array(imgW * imgH);
let parts: CutPart[] = [];
let selectedPartId: string | null = null;
let partCounter = 1;

// Drag interaction state
let dragging = false;
let dragStartX = 0;
let dragStartY = 0;
let dragCurX = 0;
let dragCurY = 0;

// Playable Y-sort test hero state
const heroSheet = new Image();
heroSheet.src = './assets/hybrid/hero-sheet.png';
const heroSlash = new Image();
heroSlash.src = './assets/hybrid/hero-slash.png';
const keys = new Set<string>();
const hero = {
  x: 240,
  y: 214,
  dir: 'S' as 'S' | 'E' | 'N' | 'W',
  moving: false,
  walkTimer: 0,
  slashTimer: 0,
};
const DIR_ROW: Record<'S' | 'E' | 'N' | 'W', number> = { S: 0, E: 1, N: 2, W: 3 };

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = reject;
    im.src = url;
  });
}

function setStatus(msg: string): void {
  statusMsg.textContent = msg;
}

function resizeLogical(w: number, h: number): void {
  imgW = w;
  imgH = h;
  sceneBuf.width = w;
  sceneBuf.height = h;
  bgBuf.width = w;
  bgBuf.height = h;
  waterMaskBuf.width = w;
  waterMaskBuf.height = h;
  reflectBuf.width = w;
  reflectBuf.height = h;
  selMask = new Uint8Array(w * h);
  syncCanvasDisplay();
}

function cloneCanvas(src: HTMLCanvasElement): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = src.width;
  c.height = src.height;
  c.getContext('2d')!.drawImage(src, 0, 0);
  return c;
}

function getSelectedPart(): CutPart | null {
  return parts.find((x) => x.id === selectedPartId) ?? parts[0] ?? null;
}

function syncCanvasDisplay(): void {
  const rect = canvasScrollEl.getBoundingClientRect();
  const availW = Math.max(320, rect.width - 28);
  const availH = Math.max(220, rect.height - 28);

  if (viewMode === 'sheet' && hasSheet) {
    canvas.width = sheetBuf.width;
    canvas.height = sheetBuf.height;
    const s = zoom === 0 ? Math.min(availW / sheetBuf.width, availH / sheetBuf.height) : zoom * 0.55;
    canvas.style.width = `${Math.max(120, Math.round(sheetBuf.width * s))}px`;
    canvas.style.height = `${Math.max(80, Math.round(sheetBuf.height * s))}px`;
  } else if (viewMode === 'clean') {
    const p = getSelectedPart();
    const pw = p ? p.w : 64;
    const ph = p ? p.h : 64;
    canvas.width = pw;
    canvas.height = ph;
    const autoS = Math.max(2, Math.floor(Math.min(availW / pw, availH / ph)));
    const s = cleanZoom === 0 ? Math.min(10, autoS) : cleanZoom;
    canvas.style.width = `${Math.max(96, Math.round(pw * s))}px`;
    canvas.style.height = `${Math.max(96, Math.round(ph * s))}px`;
  } else {
    canvas.width = imgW;
    canvas.height = imgH;
    const s = zoom === 0 ? Math.min(availW / imgW, availH / imgH) : zoom;
    canvas.style.width = `${Math.max(160, Math.round(imgW * s))}px`;
    canvas.style.height = `${Math.max(90, Math.round(imgH * s))}px`;
  }
}

function setView(mode: ViewMode): void {
  viewMode = mode;
  for (const t of tabs) t.classList.toggle('active', t.dataset.view === mode);
  panelCut.classList.toggle('hidden', mode !== 'cut');
  panelSheet.classList.toggle('hidden', mode !== 'sheet');
  panelClean.classList.toggle('hidden', mode !== 'clean');
  panelPlay.classList.toggle('hidden', mode !== 'play');
  if (mode === 'clean' && !selectedPartId && parts.length > 0) {
    selectPart(parts[0].id);
  }
  syncCanvasDisplay();
  if (mode === 'play') {
    setStatus('▶ ライブ歩行テスト中：WASD / 矢印キーで古大樹の前後や木橋・広場を歩いて Yソートと切り出し品質を確認できます！');
  } else if (mode === 'sheet') {
    setStatus('🧩 純白背景シート自動分離モード：「全パーツを自動検出＆透過抽出」で連結成分から一括切り出しできます。');
  } else if (mode === 'clean') {
    setStatus('🧼 白漏れ掃除モード：右の一覧からパーツを選び、「⚡ おまかせ白掃除」や「🪄 白ワンド透過」で白フチ・白穴を一掃できます（Ctrl+Z対応）。');
  } else {
    setStatus('✂ 切り出しモード：画像上をドラッグして差分枠抜き／スマート枠抜き、またはクリックでワンド／1px編集できます。');
  }
}

function setTool(t: ToolMode): void {
  toolMode = t;
  for (const b of toolBtns) b.classList.toggle('active', b.dataset.tool === t);
}

// ============================================================================
// CORE CUTTING ALGORITHMS (Diff Box, Smart Border Box, Magic Wand, Brush, Inpaint, Sheet Split)
// ============================================================================
function fillMaskHoles(mask: Uint8Array, x0: number, y0: number, x1: number, y1: number): void {
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  const ext = new Uint8Array(bw * bh);
  const qx: number[] = [];
  const qy: number[] = [];

  const push = (lx: number, ly: number) => {
    const li = ly * bw + lx;
    if (ext[li]) return;
    if (mask[(y0 + ly) * imgW + (x0 + lx)]) return;
    ext[li] = 1;
    qx.push(lx);
    qy.push(ly);
  };

  for (let lx = 0; lx < bw; lx++) {
    push(lx, 0);
    push(lx, bh - 1);
  }
  for (let ly = 0; ly < bh; ly++) {
    push(0, ly);
    push(bw - 1, ly);
  }

  let head = 0;
  while (head < qx.length) {
    const cx = qx[head];
    const cy = qy[head];
    head++;
    if (cx > 0) push(cx - 1, cy);
    if (cx + 1 < bw) push(cx + 1, cy);
    if (cy > 0) push(cx, cy - 1);
    if (cy + 1 < bh) push(cx, cy + 1);
  }

  for (let ly = 0; ly < bh; ly++) {
    for (let lx = 0; lx < bw; lx++) {
      if (!ext[ly * bw + lx]) {
        mask[(y0 + ly) * imgW + (x0 + lx)] = 1;
      }
    }
  }
}

function runDiffBoxCut(x0: number, y0: number, x1: number, y1: number, addMode: boolean): void {
  if (!hasCleanBg) {
    setStatus('⚠ 空背景が未読込のため「📦 スマート枠抜き」へ自動切替しました！');
    runSmartBoxCut(x0, y0, x1, y1, addMode);
    return;
  }
  if (!addMode) selMask.fill(0);
  const sData = sceneCtx.getImageData(0, 0, imgW, imgH).data;
  const bData = bgCtx.getImageData(0, 0, imgW, imgH).data;
  const tol = Number(sliderTol.value);
  const dropShadow = chkDropShadow.checked;

  let count = 0;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = (y * imgW + x) * 4;
      const sr = sData[i], sg = sData[i + 1], sb = sData[i + 2];
      const br = bData[i], bg = bData[i + 1], bb = bData[i + 2];
      const d = Math.abs(sr - br) + Math.abs(sg - bg) + Math.abs(sb - bb);
      const isCastShadow =
        dropShadow &&
        sr < br &&
        sg < bg &&
        sb < bb &&
        Math.abs((sr - br) - (sg - bg)) < 16 &&
        bg - br > 14 &&
        sg - sr > 10 &&
        d < 98;
      if (d >= tol && !isCastShadow) {
        selMask[y * imgW + x] = 1;
        count++;
      }
    }
  }
  if (chkFillHoles.checked) fillMaskHoles(selMask, x0, y0, x1, y1);
  setStatus(`⚡ 差分枠抜き完了 (${x1 - x0 + 1}×${y1 - y0 + 1}px 枠 / ${count}px 検出)。ブラシ調整後「＋ 選択マスクをパーツ登録」を押してください。`);
}

function runSmartBoxCut(x0: number, y0: number, x1: number, y1: number, addMode: boolean): void {
  // Works with ONLY a single Track 3 image (zero Clean-BG required!):
  // Samples border ring colors around box and runs border-seeded similarity flood-fill to remove background!
  if (!addMode) selMask.fill(0);
  const sData = sceneCtx.getImageData(0, 0, imgW, imgH).data;
  const tol = Number(sliderTol.value);
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;

  // Collect quantized border ring palette (sample every pixel along box perimeter)
  const bgSamples: [number, number, number][] = [];
  const addSample = (x: number, y: number) => {
    const i = (y * imgW + x) * 4;
    const r = sData[i], g = sData[i + 1], b = sData[i + 2];
    for (const s of bgSamples) {
      if (Math.abs(s[0] - r) + Math.abs(s[1] - g) + Math.abs(s[2] - b) < 18) return;
    }
    bgSamples.push([r, g, b]);
  };
  for (let x = x0; x <= x1; x++) {
    addSample(x, y0);
    addSample(x, y1);
  }
  for (let y = y0; y <= y1; y++) {
    addSample(x0, y);
    addSample(x1, y);
  }

  const isLikeBg = (r: number, g: number, b: number) => {
    for (const s of bgSamples) {
      if (Math.abs(s[0] - r) + Math.abs(s[1] - g) + Math.abs(s[2] - b) <= tol) return true;
    }
    return false;
  };

  // Flood-fill background strictly from the box perimeter inward!
  const bgVis = new Uint8Array(bw * bh);
  const qx: number[] = [];
  const qy: number[] = [];
  const tryPush = (lx: number, ly: number) => {
    const li = ly * bw + lx;
    if (bgVis[li]) return;
    const i = ((y0 + ly) * imgW + (x0 + lx)) * 4;
    if (!isLikeBg(sData[i], sData[i + 1], sData[i + 2])) return;
    bgVis[li] = 1;
    qx.push(lx);
    qy.push(ly);
  };
  for (let lx = 0; lx < bw; lx++) {
    tryPush(lx, 0);
    tryPush(lx, bh - 1);
  }
  for (let ly = 0; ly < bh; ly++) {
    tryPush(0, ly);
    tryPush(bw - 1, ly);
  }

  let head = 0;
  while (head < qx.length) {
    const cx = qx[head];
    const cy = qy[head];
    head++;
    if (cx > 0) tryPush(cx - 1, cy);
    if (cx + 1 < bw) tryPush(cx + 1, cy);
    if (cy > 0) tryPush(cx, cy - 1);
    if (cy + 1 < bh) tryPush(cx, cy + 1);
  }

  let count = 0;
  for (let ly = 0; ly < bh; ly++) {
    for (let lx = 0; lx < bw; lx++) {
      if (!bgVis[ly * bw + lx]) {
        selMask[(y0 + ly) * imgW + (x0 + lx)] = 1;
        count++;
      }
    }
  }
  setStatus(`📦 スマート枠抜き完了（空背景なし・外周色学習 ${bgSamples.length}色 / ${count}px 抽出）。しきい値スライダーで精度調整できます。`);
}

function runMagicWand(sx: number, sy: number, mode: 'replace' | 'add' | 'sub'): void {
  const sData = sceneCtx.getImageData(0, 0, imgW, imgH).data;
  const tol = Number(sliderTol.value);
  const si = (sy * imgW + sx) * 4;
  const tr = sData[si], tg = sData[si + 1], tb = sData[si + 2];

  if (mode === 'replace') selMask.fill(0);
  const vis = new Uint8Array(imgW * imgH);
  const qx: number[] = [sx];
  const qy: number[] = [sy];
  vis[sy * imgW + sx] = 1;

  let head = 0;
  let count = 0;
  while (head < qx.length) {
    const cx = qx[head];
    const cy = qy[head];
    head++;
    const idx = cy * imgW + cx;
    selMask[idx] = mode === 'sub' ? 0 : 1;
    count++;
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= imgW || ny >= imgH) continue;
      const ni = ny * imgW + nx;
      if (vis[ni]) continue;
      const pi = ni * 4;
      const d = Math.abs(sData[pi] - tr) + Math.abs(sData[pi + 1] - tg) + Math.abs(sData[pi + 2] - tb);
      if (d <= tol) {
        vis[ni] = 1;
        qx.push(nx);
        qy.push(ny);
      }
    }
  }
  setStatus(`🪄 ワンド選択完了 (${count}px ${mode === 'sub' ? '除外' : '選択'})`);
}

function paintBrush(px: number, py: number, erase: boolean): void {
  const r = Math.max(0, Number(sliderBrush.value) - 1);
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      const nx = px + dx;
      const ny = py + dy;
      if (nx >= 0 && ny >= 0 && nx < imgW && ny < imgH) {
        selMask[ny * imgW + nx] = erase ? 0 : 1;
      }
    }
  }
}

function commitSelectionAsPart(): void {
  let minx = imgW, miny = imgH, maxx = -1, maxy = -1;
  for (let y = 0; y < imgH; y++) {
    for (let x = 0; x < imgW; x++) {
      if (selMask[y * imgW + x]) {
        if (x < minx) minx = x;
        if (x > maxx) maxx = x;
        if (y < miny) miny = y;
        if (y > maxy) maxy = y;
      }
    }
  }
  if (maxx < minx) {
    setStatus('⚠ 選択マスクが空です。先に画像上で枠抜きまたはワンド選択してください。');
    return;
  }

  const pw = maxx - minx + 1;
  const ph = maxy - miny + 1;
  const pc = document.createElement('canvas');
  pc.width = pw;
  pc.height = ph;
  const pctx = pc.getContext('2d')!;
  const outImg = pctx.createImageData(pw, ph);
  const sData = sceneCtx.getImageData(0, 0, imgW, imgH).data;

  for (let y = 0; y < ph; y++) {
    for (let x = 0; x < pw; x++) {
      const si = (miny + y) * imgW + (minx + x);
      if (!selMask[si]) continue;
      const di = (y * pw + x) * 4;
      outImg.data[di] = sData[si * 4];
      outImg.data[di + 1] = sData[si * 4 + 1];
      outImg.data[di + 2] = sData[si * 4 + 2];
      outImg.data[di + 3] = 255;
    }
  }
  pctx.putImageData(outImg, 0, 0);

  const id = `cut-part-${partCounter++}`;
  const part: CutPart = {
    id,
    label: `切り出しパーツ #${partCounter - 1}`,
    source: toolMode === 'diff-box' ? 'diff-cut' : 'manual',
    x: minx,
    y: miny,
    w: pw,
    h: ph,
    anchorX: minx + Math.floor(pw / 2),
    anchorY: miny + Math.round(ph * 0.92),
    layer: 'prop',
    canvas: pc,
    originalCanvas: cloneCanvas(pc),
    undoStack: [],
    thumbUrl: pc.toDataURL('image/png'),
  };
  parts.push(part);
  selectedPartId = id;
  selMask.fill(0);
  renderPartsList();
  selectPart(id);
  setStatus(`✅ 新規パーツ「${part.label}」(${pw}×${ph}) を登録しました！「▶ ライブ歩行テスト」ですぐ動作確認できます。`);
}

function inpaintSelectedRegionOnBg(): void {
  // Multi-pass boundary inward pixel-patch synthesis (keeps crisp pixel grain — zero blur!)
  if (!hasCleanBg) {
    bgCtx.drawImage(sceneBuf, 0, 0);
    hasCleanBg = true;
  }
  const imgData = bgCtx.getImageData(0, 0, imgW, imgH);
  const d = imgData.data;
  const todo = new Uint8Array(selMask);
  let remaining = 0;
  for (let i = 0; i < todo.length; i++) if (todo[i]) remaining++;
  if (remaining === 0) {
    setStatus('⚠ 背景修復する領域が選択されていません。');
    return;
  }

  let passes = 0;
  while (remaining > 0 && passes < 160) {
    passes++;
    const nextTodo = new Uint8Array(todo);
    let filledThisPass = 0;
    for (let y = 0; y < imgH; y++) {
      for (let x = 0; x < imgW; x++) {
        const idx = y * imgW + x;
        if (!todo[idx]) continue;
        // Sample valid neighbors in a 3x3 ring (pick pseudo-random valid neighbor to preserve crisp pixel texture!)
        const valid: number[] = [];
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = x + dx;
            const ny = y + dy;
            if (nx >= 0 && ny >= 0 && nx < imgW && ny < imgH && !todo[ny * imgW + nx]) {
              valid.push((ny * imgW + nx) * 4);
            }
          }
        }
        if (valid.length > 0) {
          const pick = valid[((x * 31 + y * 17 + passes * 7) >>> 0) % valid.length];
          const di = idx * 4;
          d[di] = d[pick];
          d[di + 1] = d[pick + 1];
          d[di + 2] = d[pick + 2];
          d[di + 3] = 255;
          nextTodo[idx] = 0;
          remaining--;
          filledThisPass++;
        }
      }
    }
    todo.set(nextTodo);
    if (filledThisPass === 0) break;
  }
  bgCtx.putImageData(imgData, 0, 0);
  setStatus(`🩹 選択領域をピクセルテクスチャ修復しました（${passes} パス）。空背景PNGとして保存可能です！`);
}

function autoSplitWhiteSheet(): void {
  if (!hasSheet) {
    setStatus('⚠ 純白パーツシートが未読込です。');
    return;
  }
  const sw = sheetBuf.width;
  const sh = sheetBuf.height;
  const sData = sheetCtx.getImageData(0, 0, sw, sh).data;
  const wThresh = Number(sliderWhite.value);
  const outScale = Number(sliderSheetScale.value) / 100;

  const isBg = (i: number) => {
    const r = sData[i], g = sData[i + 1], b = sData[i + 2];
    return r >= wThresh && g >= wThresh && b >= wThresh && Math.max(r, g, b) - Math.min(r, g, b) <= 22;
  };

  // Connected-component labeling with small 8px merge dilation so floating wing pieces stay grouped with their guardian!
  const fg = new Uint8Array(sw * sh);
  for (let i = 0; i < sw * sh; i++) {
    if (!isBg(i * 4)) fg[i] = 1;
  }

  const vis = new Uint8Array(sw * sh);
  const rawBoxes: { minx: number; miny: number; maxx: number; maxy: number; area: number }[] = [];

  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const idx = y * sw + x;
      if (!fg[idx] || vis[idx]) continue;
      const qx: number[] = [x];
      const qy: number[] = [y];
      vis[idx] = 1;
      let minx = x, maxx = x, miny = y, maxy = y, area = 0;
      let head = 0;
      while (head < qx.length) {
        const cx = qx[head];
        const cy = qy[head];
        head++;
        area++;
        if (cx < minx) minx = cx;
        if (cx > maxx) maxx = cx;
        if (cy < miny) miny = cy;
        if (cy > maxy) maxy = cy;
        for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= sw || ny >= sh) continue;
          const ni = ny * sw + nx;
          if (fg[ni] && !vis[ni]) {
            vis[ni] = 1;
            qx.push(nx);
            qy.push(ny);
          }
        }
      }
      if (area >= 45) rawBoxes.push({ minx, miny, maxx, maxy, area });
    }
  }

  // Merge closely neighboring boxes (<= 14px gap, e.g. detached floating guardian wings!)
  const merged: typeof rawBoxes = [];
  for (const b of rawBoxes) {
    let joined = false;
    for (const m of merged) {
      const gapX = Math.max(0, Math.max(m.minx - b.maxx, b.minx - m.maxx));
      const gapY = Math.max(0, Math.max(m.miny - b.maxy, b.miny - m.maxy));
      if (gapX <= 14 && gapY <= 14) {
        m.minx = Math.min(m.minx, b.minx);
        m.miny = Math.min(m.miny, b.miny);
        m.maxx = Math.max(m.maxx, b.maxx);
        m.maxy = Math.max(m.maxy, b.maxy);
        m.area += b.area;
        joined = true;
        break;
      }
    }
    if (!joined) merged.push({ ...b });
  }

  let added = 0;
  for (const b of merged) {
    const bw = b.maxx - b.minx + 1;
    const bh = b.maxy - b.miny + 1;
    const ow = Math.max(4, Math.round(bw * outScale));
    const oh = Math.max(4, Math.round(bh * outScale));

    const pc = document.createElement('canvas');
    pc.width = ow;
    pc.height = oh;
    const pctx = pc.getContext('2d')!;
    const outImg = pctx.createImageData(ow, oh);

    // Center-pixel sampling + white flood-fill transparency!
    for (let y = 0; y < oh; y++) {
      const sy = Math.min(sh - 1, b.miny + Math.floor(((y + 0.5) * bh) / oh));
      for (let x = 0; x < ow; x++) {
        const sx = Math.min(sw - 1, b.minx + Math.floor(((x + 0.5) * bw) / ow));
        const si = (sy * sw + sx) * 4;
        const di = (y * ow + x) * 4;
        outImg.data[di] = sData[si];
        outImg.data[di + 1] = sData[si + 1];
        outImg.data[di + 2] = sData[si + 2];
        outImg.data[di + 3] = 255;
      }
    }

    // Flood-fill white exterior & enclosed cavities (>=10px)
    const oVis = new Uint8Array(ow * oh);
    const isOutWhite = (idx: number) => {
      const di = idx * 4;
      const r = outImg.data[di], g = outImg.data[di + 1], bl = outImg.data[di + 2];
      return r >= wThresh && g >= wThresh && bl >= wThresh && Math.max(r, g, bl) - Math.min(r, g, bl) <= 22;
    };
    for (let y = 0; y < oh; y++) {
      for (let x = 0; x < ow; x++) {
        const i = y * ow + x;
        if (oVis[i] || !isOutWhite(i)) continue;
        const q: number[] = [i];
        oVis[i] = 1;
        let border = x === 0 || y === 0 || x === ow - 1 || y === oh - 1;
        let head = 0;
        while (head < q.length) {
          const ci = q[head++];
          const cx = ci % ow;
          const cy = Math.floor(ci / ow);
          for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
            const nx = cx + dx;
            const ny = cy + dy;
            if (nx < 0 || ny < 0 || nx >= ow || ny >= oh) continue;
            const ni = ny * ow + nx;
            if (!oVis[ni] && isOutWhite(ni)) {
              oVis[ni] = 1;
              q.push(ni);
              if (nx === 0 || ny === 0 || nx === ow - 1 || ny === oh - 1) border = true;
            }
          }
        }
        if (border || q.length >= 10) {
          for (const ci of q) outImg.data[ci * 4 + 3] = 0;
        }
      }
    }
    pctx.putImageData(outImg, 0, 0);

    const id = `sheet-part-${partCounter++}`;
    parts.push({
      id,
      label: `シート自動抽出 #${added + 1}`,
      source: 'sheet-split',
      x: 24 + (added % 5) * 86,
      y: 28 + Math.floor(added / 5) * 95,
      w: ow,
      h: oh,
      anchorX: 24 + (added % 5) * 86 + Math.floor(ow / 2),
      anchorY: 28 + Math.floor(added / 5) * 95 + Math.round(oh * 0.92),
      layer: 'prop',
      canvas: pc,
      originalCanvas: cloneCanvas(pc),
      undoStack: [],
      thumbUrl: pc.toDataURL('image/png'),
    });
    added++;
  }

  renderPartsList();
  sheetResultInfo.textContent = `✅ ${added} 個の独立パーツを自動検出・透過抽出し、右のパーツ一覧に追加しました！`;
  setStatus(`✨ 純白シートから ${added} パーツを自動抽出しました！`);
}

// ============================================================================
// UI LIST & INSPECTOR SYNC
// ============================================================================
function renderPartsList(): void {
  partsCountEl.textContent = String(parts.length);
  partsListEl.innerHTML = '';
  for (const p of parts) {
    const item = document.createElement('div');
    item.className = `ct-part-item${p.id === selectedPartId ? ' active' : ''}`;
    item.innerHTML = `
      <img class="ct-part-thumb" src="${p.thumbUrl}" alt="" />
      <div class="ct-part-meta">
        <span class="ct-part-name">${p.label}</span>
        <span class="ct-part-sub">${p.w}×${p.h} @ (${p.x},${p.y}) Y=${p.anchorY}</span>
      </div>
    `;
    item.addEventListener('click', () => selectPart(p.id));
    partsListEl.appendChild(item);
  }
}

function selectPart(id: string | null): void {
  selectedPartId = id;
  renderPartsList();
  const p = parts.find((x) => x.id === id);
  previewCtx.clearRect(0, 0, 96, 96);
  if (!p) {
    propName.value = '';
    propX.value = '';
    propY.value = '';
    propAy.value = '';
    return;
  }
  const s = Math.min(90 / p.w, 90 / p.h);
  const dw = Math.max(1, Math.round(p.w * s));
  const dh = Math.max(1, Math.round(p.h * s));
  previewCtx.imageSmoothingEnabled = false;
  previewCtx.drawImage(p.canvas, Math.floor((96 - dw) / 2), Math.floor((96 - dh) / 2), dw, dh);

  propName.value = p.label;
  propX.value = String(p.x);
  propY.value = String(p.y);
  propAy.value = String(p.anchorY);
  propLayer.value = p.layer;
  if (viewMode === 'clean') syncCanvasDisplay();
}

// ============================================================================
// WHITE-LEAK CLEANUP ENGINE (Fringe Removal / Defringe / Enclosed White Holes / Stray Dust / Wand / Restore / Undo)
// ============================================================================
function refreshPartVisuals(part: CutPart): void {
  part.thumbUrl = part.canvas.toDataURL('image/png');
  renderPartsList();
  if (part.id === selectedPartId) selectPart(part.id);
}

function pushUndo(part: CutPart): void {
  const pctx = part.canvas.getContext('2d', { willReadFrequently: true })!;
  part.undoStack.push(pctx.getImageData(0, 0, part.w, part.h));
  if (part.undoStack.length > 25) part.undoStack.shift();
}

function undoPartClean(part: CutPart): boolean {
  const prev = part.undoStack.pop();
  if (!prev) return false;
  const pctx = part.canvas.getContext('2d', { willReadFrequently: true })!;
  pctx.putImageData(prev, 0, 0);
  refreshPartVisuals(part);
  return true;
}

function isWhitishPixel(r: number, g: number, b: number, lumMin: number, satMax: number): boolean {
  const lum = (2 * r + 4 * g + 3 * b) / 9;
  const sat = Math.max(r, g, b) - Math.min(r, g, b);
  return lum >= lumMin && sat <= satMax;
}

function cleanPartWhiteHoles(part: CutPart, lumMin: number, satMax: number, protectTiny: boolean): number {
  const pctx = part.canvas.getContext('2d', { willReadFrequently: true })!;
  const img = pctx.getImageData(0, 0, part.w, part.h);
  const d = img.data;
  const w = part.w, h = part.h;
  const vis = new Uint8Array(w * h);
  // Protect pastel highlights (sakura petals, cream coats, glowing cores): interior holes must be near-pure white!
  const holeLum = Math.max(lumMin, 232);
  const holeSat = Math.min(satMax, 16);
  let removed = 0;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (vis[i] || d[i * 4 + 3] === 0) continue;
      const p = i * 4;
      if (!isWhitishPixel(d[p], d[p + 1], d[p + 2], holeLum, holeSat)) continue;

      const q: number[] = [i];
      vis[i] = 1;
      let touchesTrans = false;
      let head = 0;
      while (head < q.length) {
        const ci = q[head++];
        const cx = ci % w;
        const cy = Math.floor(ci / w);
        for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
          const nx = cx + dx, ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) {
            touchesTrans = true;
            continue;
          }
          const ni = ny * w + nx;
          if (d[ni * 4 + 3] === 0) {
            touchesTrans = true;
            continue;
          }
          if (!vis[ni]) {
            const np = ni * 4;
            if (isWhitishPixel(d[np], d[np + 1], d[np + 2], holeLum, holeSat)) {
              vis[ni] = 1;
              q.push(ni);
            }
          }
        }
      }

      // Remove trapped pure-white holes (or exterior missed white blocks), protecting tiny <=4px interior eye catchlights if enabled!
      if (touchesTrans || !protectTiny || q.length > 4) {
        for (const ci of q) {
          d[ci * 4 + 3] = 0;
          removed++;
        }
      }
    }
  }
  if (removed > 0) pctx.putImageData(img, 0, 0);
  return removed;
}

function cleanPartWhiteFringe(part: CutPart, lumMin: number, satMax: number, recolor: boolean): number {
  const pctx = part.canvas.getContext('2d', { willReadFrequently: true })!;
  const img = pctx.getImageData(0, 0, part.w, part.h);
  const d = img.data;
  const orig = new Uint8ClampedArray(d);
  const w = part.w, h = part.h;
  // Outer 1px perimeter white JPEG halo detection (safe against tinted highlights!)
  const edgeLum = Math.max(150, lumMin - 12);
  const edgeSat = Math.min(80, satMax + 8);
  let fixed = 0;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      if (orig[idx + 3] === 0) continue;

      let touchesTrans = false;
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h || orig[(ny * w + nx) * 4 + 3] === 0) {
          touchesTrans = true;
          break;
        }
      }
      if (!touchesTrans) continue;
      if (!isWhitishPixel(orig[idx], orig[idx + 1], orig[idx + 2], edgeLum, edgeSat)) continue;

      if (!recolor) {
        d[idx + 3] = 0;
        fixed++;
      } else {
        // Defringe recolor: replace pale halo with slightly darkened nearest non-whitish interior neighbor!
        let bestR = 0, bestG = 0, bestB = 0, bestLum = 999, found = false;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
            const ni = (ny * w + nx) * 4;
            if (orig[ni + 3] === 0) continue;
            if (isWhitishPixel(orig[ni], orig[ni + 1], orig[ni + 2], edgeLum, edgeSat)) continue;
            const nl = (2 * orig[ni] + 4 * orig[ni + 1] + 3 * orig[ni + 2]) / 9;
            if (nl < bestLum) {
              bestLum = nl;
              bestR = orig[ni];
              bestG = orig[ni + 1];
              bestB = orig[ni + 2];
              found = true;
            }
          }
        }
        if (found) {
          d[idx] = Math.round(bestR * 0.84);
          d[idx + 1] = Math.round(bestG * 0.84);
          d[idx + 2] = Math.round(bestB * 0.84);
          fixed++;
        } else {
          d[idx + 3] = 0;
          fixed++;
        }
      }
    }
  }
  if (fixed > 0) pctx.putImageData(img, 0, 0);
  return fixed;
}

function cleanPartStrayDust(part: CutPart, maxSpeckArea = 6): number {
  const pctx = part.canvas.getContext('2d', { willReadFrequently: true })!;
  const img = pctx.getImageData(0, 0, part.w, part.h);
  const d = img.data;
  const w = part.w, h = part.h;
  const vis = new Uint8Array(w * h);
  const comps: number[][] = [];

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (vis[i] || d[i * 4 + 3] === 0) continue;
      const q: number[] = [i];
      vis[i] = 1;
      let head = 0;
      while (head < q.length) {
        const ci = q[head++];
        const cx = ci % w, cy = Math.floor(ci / w);
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = cx + dx, ny = cy + dy;
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
            const ni = ny * w + nx;
            if (!vis[ni] && d[ni * 4 + 3] > 0) {
              vis[ni] = 1;
              q.push(ni);
            }
          }
        }
      }
      comps.push(q);
    }
  }
  if (comps.length <= 1) return 0;
  comps.sort((a, b) => b.length - a.length);
  let removed = 0;
  for (let k = 1; k < comps.length; k++) {
    if (comps[k].length <= maxSpeckArea) {
      for (const ci of comps[k]) {
        d[ci * 4 + 3] = 0;
        removed++;
      }
    }
  }
  if (removed > 0) pctx.putImageData(img, 0, 0);
  return removed;
}

function runWhiteWandOnPart(part: CutPart, sx: number, sy: number, globalSimilar: boolean): number {
  const pctx = part.canvas.getContext('2d', { willReadFrequently: true })!;
  const img = pctx.getImageData(0, 0, part.w, part.h);
  const d = img.data;
  const w = part.w, h = part.h;
  const si = (sy * w + sx) * 4;
  if (d[si + 3] === 0) return 0;

  pushUndo(part);
  const tr = d[si], tg = d[si + 1], tb = d[si + 2];
  const tol = Math.max(24, Number(sliderCleanSat.value) * 2 + 12);
  let removed = 0;

  if (globalSimilar) {
    for (let i = 0; i < w * h; i++) {
      const p = i * 4;
      if (d[p + 3] === 0) continue;
      if (Math.abs(d[p] - tr) + Math.abs(d[p + 1] - tg) + Math.abs(d[p + 2] - tb) <= tol) {
        d[p + 3] = 0;
        removed++;
      }
    }
  } else {
    const vis = new Uint8Array(w * h);
    const q: number[] = [sy * w + sx];
    vis[sy * w + sx] = 1;
    let head = 0;
    while (head < q.length) {
      const ci = q[head++];
      const cx = ci % w, cy = Math.floor(ci / w);
      d[ci * 4 + 3] = 0;
      removed++;
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const ni = ny * w + nx;
        if (vis[ni] || d[ni * 4 + 3] === 0) continue;
        const p = ni * 4;
        if (Math.abs(d[p] - tr) + Math.abs(d[p + 1] - tg) + Math.abs(d[p + 2] - tb) <= tol) {
          vis[ni] = 1;
          q.push(ni);
        }
      }
    }
  }
  pctx.putImageData(img, 0, 0);
  refreshPartVisuals(part);
  return removed;
}

function editPartPixel(part: CutPart, px: number, py: number, restore: boolean): void {
  const pctx = part.canvas.getContext('2d', { willReadFrequently: true })!;
  if (!restore) {
    pctx.clearRect(px, py, 1, 1);
  } else {
    const octx = part.originalCanvas.getContext('2d', { willReadFrequently: true })!;
    const origPx = octx.getImageData(px, py, 1, 1);
    pctx.putImageData(origPx, px, py);
  }
}

function drawCleanEditor(): void {
  const p = getSelectedPart();
  const w = canvas.width, h = canvas.height;
  // Inspection backdrop that makes white leaks pop unmistakably!
  if (cleanBgMode === 'grass') {
    ctx.fillStyle = '#3b6956';
    ctx.fillRect(0, 0, w, h);
  } else if (cleanBgMode === 'magenta') {
    ctx.fillStyle = '#c8287c';
    ctx.fillRect(0, 0, w, h);
  } else if (cleanBgMode === 'navy') {
    ctx.fillStyle = '#141d2e';
    ctx.fillRect(0, 0, w, h);
  } else {
    for (let y = 0; y < h; y += 2) {
      for (let x = 0; x < w; x += 2) {
        ctx.fillStyle = ((x >> 1) + (y >> 1)) % 2 === 0 ? '#2b364c' : '#1f2838';
        ctx.fillRect(x, y, 2, 2);
      }
    }
  }
  if (p) ctx.drawImage(p.canvas, 0, 0);
}

function downloadBlob(url: string, filename: string): void {
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
}

// ============================================================================
// LOADING TRACK 3 PRE-DECOMPOSED SAMPLE
// ============================================================================
async function loadTrack3Sample(): Promise<void> {
  try {
    const res = await fetch('./assets/cutter/manifest.json');
    const manifest: ManifestJson = await res.json();
    const [sceneIm, bgIm, wmIm, sheetIm] = await Promise.all([
      loadImage(`./assets/cutter/${manifest.sceneImage}`),
      loadImage(`./assets/cutter/${manifest.cleanBgImage}`),
      loadImage(`./assets/cutter/${manifest.waterMaskImage}`),
      loadImage(`./assets/cutter/${manifest.partsSheetPreview}`),
    ]);

    resizeLogical(manifest.width, manifest.height);
    sceneCtx.drawImage(sceneIm, 0, 0, imgW, imgH);
    bgCtx.drawImage(bgIm, 0, 0, imgW, imgH);
    waterMaskCtx.drawImage(wmIm, 0, 0, imgW, imgH);
    hasCleanBg = true;
    hasWaterMask = true;

    sheetBuf.width = sheetIm.naturalWidth;
    sheetBuf.height = sheetIm.naturalHeight;
    sheetCtx.drawImage(sheetIm, 0, 0);
    hasSheet = true;

    parts = [];
    for (const mp of manifest.parts) {
      const pim = await loadImage(`./assets/cutter/${mp.file}`);
      const pc = document.createElement('canvas');
      pc.width = pim.naturalWidth;
      pc.height = pim.naturalHeight;
      pc.getContext('2d')!.drawImage(pim, 0, 0);
      parts.push({
        id: mp.id,
        label: mp.label,
        source: mp.source,
        x: mp.x,
        y: mp.y,
        w: pc.width,
        h: pc.height,
        anchorX: mp.anchorX,
        anchorY: mp.anchorY,
        layer: mp.layer,
        canvas: pc,
        originalCanvas: cloneCanvas(pc),
        undoStack: [],
        thumbUrl: pc.toDataURL('image/png'),
      });
    }
    renderPartsList();
    if (parts.length > 0) selectPart(parts[0].id);
    syncCanvasDisplay();
    setStatus(`✅ Track ③ の空背景＋分解済み ${parts.length} パーツを読み込みました！「▶ 分解結果でライブ歩行テスト」で動かして確認できます。`);
  } catch (err) {
    setStatus(`読込エラー: ${String(err)}`);
  }
}

// ============================================================================
// RENDER LOOP (Cut Mode / Sheet Mode / Live Playable Y-Sort Mode!)
// ============================================================================
let lastTs = performance.now();
let timeSec = 0;

function drawPlayableScene(dt: number): void {
  timeSec += dt;
  // Hero controls
  let dx = 0, dy = 0;
  if (keys.has('a') || keys.has('arrowleft')) dx -= 1;
  if (keys.has('d') || keys.has('arrowright')) dx += 1;
  if (keys.has('w') || keys.has('arrowup')) dy -= 1;
  if (keys.has('s') || keys.has('arrowdown')) dy += 1;
  if (hero.slashTimer > 0) hero.slashTimer = Math.max(0, hero.slashTimer - dt);

  const len = Math.hypot(dx, dy);
  hero.moving = len > 0.05;
  if (hero.moving) {
    const nx = dx / len;
    const ny = dy / len;
    if (Math.abs(nx) >= Math.abs(ny)) hero.dir = nx > 0 ? 'E' : 'W';
    else hero.dir = ny > 0 ? 'S' : 'N';
    hero.x = Math.max(14, Math.min(imgW - 14, hero.x + nx * 62 * dt));
    hero.y = Math.max(36, Math.min(imgH - 8, hero.y + ny * 62 * dt));
    hero.walkTimer += dt * 8.2;
  }

  ctx.clearRect(0, 0, imgW, imgH);
  // 1. Clean Empty Background from Track 3!
  ctx.drawImage(hasCleanBg ? bgBuf : sceneBuf, 0, 0);

  const fx = chkPlayFx.checked;
  // 2. Dynamic Wavy Reflections inside Water Mask!
  if (fx && hasWaterMask) {
    reflectCtx.clearRect(0, 0, imgW, imgH);
    for (const p of parts) {
      if (p.id === 'ancient-tree' || p.id === 'blossom-tree' || p.id === 'ruin-pillar') {
        const rh = p.canvas.height;
        const maxRows = Math.min(rh, 56);
        reflectCtx.save();
        for (let row = 0; row < maxRows; row += 2) {
          const sy = rh - 1 - row;
          const fade = 1 - row / maxRows;
          reflectCtx.globalAlpha = 0.30 * fade * fade;
          const wave = Math.round(Math.sin(timeSec * 2.8 + row * 0.35 + p.x * 0.05) * 1.1);
          reflectCtx.drawImage(p.canvas, 0, sy - 1, p.canvas.width, 2, p.x + wave, p.anchorY + 6 + Math.floor(row * 0.65), p.canvas.width, 2);
        }
        reflectCtx.restore();
      }
    }
    // Live moving Hero reflection!
    if (heroSheet.complete && heroSheet.naturalWidth > 0 && hero.y < 215) {
      const row = DIR_ROW[hero.dir];
      const col = hero.moving ? 2 + (Math.floor(hero.walkTimer) % 4) : 0;
      reflectCtx.save();
      reflectCtx.globalAlpha = 0.36;
      for (let s = 0; s < 34; s += 2) {
        const wave = Math.round(Math.sin(timeSec * 3.4 + s * 0.4) * 1.1);
        reflectCtx.drawImage(heroSheet, col * 48, row * 48 + (42 - s), 48, 2, Math.round(hero.x - 24) + wave, Math.round(hero.y + 2 + s * 0.75), 48, 2);
      }
      reflectCtx.restore();
    }
    reflectCtx.globalCompositeOperation = 'destination-in';
    reflectCtx.drawImage(waterMaskBuf, 0, 0);
    reflectCtx.globalCompositeOperation = 'source-over';
    ctx.drawImage(reflectBuf, 0, 0);
  }

  // 3. Bridge layer (drawn before actors so hero walks ON TOP of the cut-out wooden bridge!)
  for (const p of parts) {
    if (p.layer === 'bridge') {
      if (fx) {
        ctx.fillStyle = 'rgba(18, 42, 68, 0.38)';
        ctx.fillRect(p.x + 3, p.y + 4, p.w + 2, p.h - 2);
      }
      ctx.drawImage(p.canvas, p.x, p.y);
    }
  }

  // 4. Dynamic Ground Cast Shadows for cut-out trees & props
  if (fx) {
    ctx.fillStyle = 'rgba(18, 34, 58, 0.28)';
    for (const p of parts) {
      if (p.layer === 'bridge' || p.id === 'ruin-arch') continue;
      const rx = Math.round(p.w * 0.42);
      const ry = Math.max(4, Math.round(p.w * 0.16));
      const sx = p.anchorX + Math.round(p.w * 0.18);
      const sy = p.anchorY + 2;
      for (let dy = -ry; dy <= ry; dy++) {
        const span = Math.round(rx * Math.sqrt(Math.max(0, 1 - (dy * dy) / (ry * ry + 0.01))));
        ctx.fillRect(sx - span, sy + dy, span * 2, 1);
      }
    }
  }

  // 5. Real-Time Y-Sorted Rendering of ALL Decomposed Parts + Animated Playable Hero!
  const drawables: { sortY: number; draw: () => void }[] = [];
  for (const p of parts) {
    if (p.layer === 'bridge') continue;
    drawables.push({
      sortY: p.anchorY,
      draw: () => {
        const hover = p.layer === 'guardian' ? Math.round(Math.sin(timeSec * 2.4) * 2.5) : 0;
        ctx.drawImage(p.canvas, p.x, p.y + hover);
        if (chkPlayAnchors.checked) {
          ctx.strokeStyle = p.id === selectedPartId ? '#fce68a' : 'rgba(101, 226, 222, 0.7)';
          ctx.lineWidth = 1;
          ctx.strokeRect(p.x + 0.5, p.y + 0.5, p.w - 1, p.h - 1);
          ctx.fillStyle = '#f57e64';
          ctx.fillRect(p.x, p.anchorY, p.w, 1);
        }
      },
    });
  }

  // Playable Hero Leon!
  drawables.push({
    sortY: hero.y,
    draw: () => {
      ctx.fillStyle = 'rgba(18, 34, 58, 0.42)';
      ctx.fillRect(Math.round(hero.x - 7), Math.round(hero.y - 1), 14, 3);
      const row = DIR_ROW[hero.dir];
      if (hero.slashTimer > 0 && heroSlash.complete && heroSlash.naturalWidth > 0) {
        const col = hero.slashTimer > 0.17 ? 0 : hero.slashTimer > 0.06 ? 1 : 2;
        ctx.drawImage(heroSlash, col * 48, row * 48, 48, 48, Math.round(hero.x - 24), Math.round(hero.y - 42), 48, 48);
      } else if (heroSheet.complete && heroSheet.naturalWidth > 0) {
        const col = hero.moving ? 2 + (Math.floor(hero.walkTimer) % 4) : 0;
        ctx.drawImage(heroSheet, col * 48, row * 48, 48, 48, Math.round(hero.x - 24), Math.round(hero.y - 42), 48, 48);
      }
    },
  });

  drawables.sort((a, b) => a.sortY - b.sortY);
  for (const d of drawables) d.draw();

  // 6. Subtle Diagonal Golden Sunbeams
  if (fx) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const [sx, bw, a] of [[20, 34, 0.045], [84, 24, 0.038], [148, 28, 0.032]] as [number, number, number][]) {
      ctx.fillStyle = `rgba(255, 245, 190, ${a})`;
      for (let y = 0; y < 200; y += 2) {
        const x = Math.round(sx + y * 0.72);
        const w = Math.round(bw * (1 - y / 260));
        if (w > 1) ctx.fillRect(x, y, w, 2);
      }
    }
    ctx.restore();
  }
}

function drawCutEditor(): void {
  ctx.clearRect(0, 0, imgW, imgH);
  ctx.drawImage(sceneBuf, 0, 0);

  // Optional diff heatmap overlay
  if (chkShowDiff.checked && hasCleanBg) {
    const sData = sceneCtx.getImageData(0, 0, imgW, imgH).data;
    const bData = bgCtx.getImageData(0, 0, imgW, imgH).data;
    const ov = ctx.createImageData(imgW, imgH);
    const tol = Number(sliderTol.value);
    for (let i = 0; i < imgW * imgH; i++) {
      const p = i * 4;
      const d = Math.abs(sData[p] - bData[p]) + Math.abs(sData[p + 1] - bData[p + 1]) + Math.abs(sData[p + 2] - bData[p + 2]);
      if (d >= tol) {
        ov.data[p] = 255;
        ov.data[p + 1] = 220;
        ov.data[p + 2] = 60;
        ov.data[p + 3] = 150;
      }
    }
    const tmp = document.createElement('canvas');
    tmp.width = imgW;
    tmp.height = imgH;
    tmp.getContext('2d')!.putImageData(ov, 0, 0);
    ctx.drawImage(tmp, 0, 0);
  }

  // Existing parts outlines + foot anchor line
  for (const p of parts) {
    const active = p.id === selectedPartId;
    ctx.strokeStyle = active ? '#fce68a' : 'rgba(101, 226, 222, 0.45)';
    ctx.lineWidth = 1;
    ctx.strokeRect(p.x + 0.5, p.y + 0.5, p.w - 1, p.h - 1);
    if (active) {
      ctx.fillStyle = '#f57e64';
      ctx.fillRect(p.x, p.anchorY, p.w, 1);
      ctx.fillRect(p.anchorX - 2, p.anchorY - 2, 5, 5);
    }
  }

  // Current selection mask highlight (vivid cyan-magenta tint)
  let anySel = false;
  for (let i = 0; i < selMask.length; i++) {
    if (selMask[i]) { anySel = true; break; }
  }
  if (anySel) {
    ctx.fillStyle = 'rgba(101, 226, 222, 0.45)';
    for (let y = 0; y < imgH; y++) {
      for (let x = 0; x < imgW; x++) {
        if (selMask[y * imgW + x]) ctx.fillRect(x, y, 1, 1);
      }
    }
  }

  // Active drag selection rectangle
  if (dragging && (toolMode === 'diff-box' || toolMode === 'smart-box')) {
    const x0 = Math.min(dragStartX, dragCurX);
    const y0 = Math.min(dragStartY, dragCurY);
    const rw = Math.abs(dragCurX - dragStartX) + 1;
    const rh = Math.abs(dragCurY - dragStartY) + 1;
    ctx.fillStyle = 'rgba(101, 226, 222, 0.16)';
    ctx.fillRect(x0, y0, rw, rh);
    ctx.strokeStyle = '#65e2de';
    ctx.lineWidth = 1;
    ctx.strokeRect(x0 + 0.5, y0 + 0.5, rw - 1, rh - 1);
  }
}

function renderLoop(ts: number): void {
  const dt = Math.min(0.05, (ts - lastTs) / 1000);
  lastTs = ts;

  if (viewMode === 'play') {
    drawPlayableScene(dt);
  } else if (viewMode === 'sheet') {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (hasSheet) ctx.drawImage(sheetBuf, 0, 0);
  } else if (viewMode === 'clean') {
    drawCleanEditor();
  } else {
    drawCutEditor();
  }
  requestAnimationFrame(renderLoop);
}

// ============================================================================
// EVENTS & BINDINGS
// ============================================================================
function clientToCanvasPx(e: PointerEvent): [number, number] {
  const rect = canvas.getBoundingClientRect();
  const x = Math.floor(((e.clientX - rect.left) / rect.width) * canvas.width);
  const y = Math.floor(((e.clientY - rect.top) / rect.height) * canvas.height);
  return [Math.max(0, Math.min(canvas.width - 1, x)), Math.max(0, Math.min(canvas.height - 1, y))];
}

canvas.addEventListener('pointerdown', (e) => {
  if (viewMode === 'clean') {
    const p = getSelectedPart();
    if (!p) return;
    const [px, py] = clientToCanvasPx(e);
    dragging = true;
    canvas.setPointerCapture(e.pointerId);
    if (cleanToolMode === 'white-wand') {
      const n = runWhiteWandOnPart(p, px, py, e.shiftKey);
      const msg = n > 0 ? `🪄 白ワンドで ${n}px を透過しました${e.shiftKey ? '（同色全体）' : ''}。` : '透過済み領域をクリックしました。';
      cleanResultInfo.textContent = msg;
      setStatus(msg);
      dragging = false;
    } else {
      pushUndo(p);
      editPartPixel(p, px, py, cleanToolMode === 'restore-px');
    }
    return;
  }
  if (viewMode !== 'cut') {
    if (viewMode === 'play') hero.slashTimer = 0.24;
    return;
  }
  const [px, py] = clientToCanvasPx(e);
  dragging = true;
  dragStartX = px;
  dragStartY = py;
  dragCurX = px;
  dragCurY = py;
  canvas.setPointerCapture(e.pointerId);

  if (toolMode === 'wand') {
    const mode = e.altKey ? 'sub' : e.shiftKey ? 'add' : 'replace';
    runMagicWand(px, py, mode);
  } else if (toolMode === 'brush' || toolMode === 'eraser') {
    paintBrush(px, py, toolMode === 'eraser');
  } else if (toolMode === 'anchor') {
    const p = parts.find((x) => x.id === selectedPartId);
    if (p) {
      p.anchorX = px;
      p.anchorY = py;
      propAy.value = String(py);
      renderPartsList();
      setStatus(`📍 「${p.label}」の足元Yソート基準を (${px}, ${py}) へ設定しました。`);
    }
  }
});

canvas.addEventListener('pointermove', (e) => {
  const [px, py] = clientToCanvasPx(e);
  cursorCoords.textContent = `X: ${px}, Y: ${py}`;
  if (!dragging) return;
  if (viewMode === 'clean') {
    const p = getSelectedPart();
    if (p && (cleanToolMode === 'erase-px' || cleanToolMode === 'restore-px')) {
      editPartPixel(p, px, py, cleanToolMode === 'restore-px');
    }
    return;
  }
  if (viewMode !== 'cut') return;
  dragCurX = px;
  dragCurY = py;
  if (toolMode === 'brush' || toolMode === 'eraser') {
    paintBrush(px, py, toolMode === 'eraser');
  }
});

canvas.addEventListener('pointerup', (e) => {
  if (!dragging) return;
  if (viewMode === 'clean') {
    dragging = false;
    const p = getSelectedPart();
    if (p) refreshPartVisuals(p);
    return;
  }
  if (viewMode !== 'cut') return;
  dragging = false;
  const [px, py] = clientToCanvasPx(e);
  dragCurX = px;
  dragCurY = py;
  if (toolMode === 'diff-box' || toolMode === 'smart-box') {
    const x0 = Math.min(dragStartX, dragCurX);
    const y0 = Math.min(dragStartY, dragCurY);
    const x1 = Math.max(dragStartX, dragCurX);
    const y1 = Math.max(dragStartY, dragCurY);
    if (x1 - x0 >= 3 && y1 - y0 >= 3) {
      if (toolMode === 'diff-box') runDiffBoxCut(x0, y0, x1, y1, e.shiftKey);
      else runSmartBoxCut(x0, y0, x1, y1, e.shiftKey);
    }
  }
});

for (const t of tabs) t.addEventListener('click', () => setView(t.dataset.view as ViewMode));
for (const b of toolBtns) b.addEventListener('click', () => setTool(b.dataset.tool as ToolMode));
for (const b of cleanToolBtns) {
  b.addEventListener('click', () => {
    cleanToolMode = b.dataset.ctool as CleanToolMode;
    for (const o of cleanToolBtns) o.classList.toggle('active', o === b);
  });
}
for (const b of swatchBtns) {
  b.addEventListener('click', () => {
    cleanBgMode = b.dataset.bg as CleanBgMode;
    for (const o of swatchBtns) o.classList.toggle('active', o === b);
  });
}

sliderCleanLum.addEventListener('input', () => { valCleanLum.textContent = sliderCleanLum.value; });
sliderCleanSat.addEventListener('input', () => { valCleanSat.textContent = sliderCleanSat.value; });
sliderCleanZoom.addEventListener('input', () => {
  cleanZoom = Number(sliderCleanZoom.value);
  valCleanZoom.textContent = cleanZoom === 0 ? '自動フィット' : `${cleanZoom}×`;
  syncCanvasDisplay();
});

btnCleanFringe.addEventListener('click', () => {
  const p = getSelectedPart();
  if (!p) return;
  pushUndo(p);
  const n = cleanPartWhiteFringe(p, Number(sliderCleanLum.value), Number(sliderCleanSat.value), chkDefringeRecolor.checked);
  refreshPartVisuals(p);
  const msg = `✨ 「${p.label}」の外周白フチ ${n}px を${chkDefringeRecolor.checked ? '近傍色でなじませました' : '透過除去しました'}。`;
  cleanResultInfo.textContent = msg;
  setStatus(msg);
});

btnCleanHoles.addEventListener('click', () => {
  const p = getSelectedPart();
  if (!p) return;
  pushUndo(p);
  const n = cleanPartWhiteHoles(p, Number(sliderCleanLum.value), Number(sliderCleanSat.value), chkProtectHighlights.checked);
  refreshPartVisuals(p);
  const msg = `🕳 「${p.label}」の内側白穴 ${n}px を透過掃除しました。`;
  cleanResultInfo.textContent = msg;
  setStatus(msg);
});

btnCleanDust.addEventListener('click', () => {
  const p = getSelectedPart();
  if (!p) return;
  pushUndo(p);
  const n = cleanPartStrayDust(p, 6);
  refreshPartVisuals(p);
  const msg = `🧹 「${p.label}」の孤立ゴミ ${n}px を除去しました。`;
  cleanResultInfo.textContent = msg;
  setStatus(msg);
});

const runAutoCleanForPart = (p: CutPart): number => {
  const lum = Number(sliderCleanLum.value);
  const sat = Number(sliderCleanSat.value);
  pushUndo(p);
  const h = cleanPartWhiteHoles(p, lum, sat, chkProtectHighlights.checked);
  const f1 = cleanPartWhiteFringe(p, lum, sat, chkDefringeRecolor.checked);
  const f2 = f1 > 0 && !chkDefringeRecolor.checked ? cleanPartWhiteFringe(p, lum + 10, sat, false) : 0;
  const d = cleanPartStrayDust(p, 6);
  return h + f1 + f2 + d;
};

btnCleanAuto.addEventListener('click', () => {
  const p = getSelectedPart();
  if (!p) return;
  const total = runAutoCleanForPart(p);
  refreshPartVisuals(p);
  const msg = `⚡ 「${p.label}」のおまかせ白掃除完了：計 ${total}px をクリーンアップしました！`;
  cleanResultInfo.textContent = msg;
  setStatus(msg);
});

btnCleanAllParts.addEventListener('click', () => {
  if (parts.length === 0) return;
  let total = 0;
  let touched = 0;
  for (const p of parts) {
    const n = runAutoCleanForPart(p);
    if (n > 0) {
      total += n;
      touched++;
      p.thumbUrl = p.canvas.toDataURL('image/png');
    }
  }
  renderPartsList();
  if (selectedPartId) selectPart(selectedPartId);
  const msg = `🌐 全 ${parts.length} パーツを一括掃除完了（${touched} パーツから計 ${total}px の白漏れ・フチ・ゴミを除去）！`;
  cleanResultInfo.textContent = msg;
  setStatus(msg);
});

btnCleanUndo.addEventListener('click', () => {
  const p = getSelectedPart();
  if (!p) return;
  const ok = undoPartClean(p);
  const msg = ok ? `↩ 「${p.label}」の直前の白掃除を取り消しました。` : 'これ以上戻せる履歴がありません。';
  cleanResultInfo.textContent = msg;
  setStatus(msg);
});

sliderTol.addEventListener('input', () => { valTol.textContent = sliderTol.value; });
sliderBrush.addEventListener('input', () => { valBrush.textContent = `${sliderBrush.value}px`; });
sliderZoom.addEventListener('input', () => {
  zoom = Number(sliderZoom.value);
  valZoom.textContent = zoom === 0 ? '自動フィット' : `${zoom}×`;
  syncCanvasDisplay();
});
window.addEventListener('resize', syncCanvasDisplay);
sliderWhite.addEventListener('input', () => { valWhite.textContent = sliderWhite.value; });
sliderSheetScale.addEventListener('input', () => { valSheetScale.textContent = `${(Number(sliderSheetScale.value) / 100).toFixed(2)}×`; });

btnCommitPart.addEventListener('click', commitSelectionAsPart);
btnInpaintBg.addEventListener('click', inpaintSelectedRegionOnBg);
btnClearSel.addEventListener('click', () => { selMask.fill(0); setStatus('選択マスクをクリアしました。'); });
btnAutoSplitSheet.addEventListener('click', autoSplitWhiteSheet);
btnLoadSample.addEventListener('click', () => { void loadTrack3Sample(); });

// Upload custom images
const readUploadedImage = (input: HTMLInputElement, cb: (im: HTMLImageElement) => void) => {
  input.addEventListener('change', () => {
    const f = input.files?.[0];
    if (!f) return;
    const url = URL.createObjectURL(f);
    void loadImage(url).then((im) => {
      cb(im);
      URL.revokeObjectURL(url);
    });
  });
};
readUploadedImage(fileScene, (im) => {
  // Fit into 480x270 (or native if small <= 640)
  const tw = im.naturalWidth > 640 ? 480 : im.naturalWidth;
  const th = im.naturalWidth > 640 ? Math.round((im.naturalHeight * 480) / im.naturalWidth) : im.naturalHeight;
  resizeLogical(tw, th);
  sceneCtx.imageSmoothingEnabled = false;
  sceneCtx.drawImage(im, 0, 0, tw, th);
  hasCleanBg = false;
  parts = [];
  selectedPartId = null;
  renderPartsList();
  setStatus(`📂 元シーン画像を読み込みました (${tw}×${th})。「📦 スマート枠抜き」でそのままパーツ抽出できます。`);
});
readUploadedImage(fileBg, (im) => {
  bgCtx.imageSmoothingEnabled = false;
  bgCtx.drawImage(im, 0, 0, imgW, imgH);
  hasCleanBg = true;
  setStatus('📂 空背景画像を読み込みました！「⚡ 差分枠抜き」が有効になりました。');
});
readUploadedImage(fileSheet, (im) => {
  sheetBuf.width = im.naturalWidth;
  sheetBuf.height = im.naturalHeight;
  sheetCtx.drawImage(im, 0, 0);
  hasSheet = true;
  setView('sheet');
  setStatus(`📂 純白シート (${im.naturalWidth}×${im.naturalHeight}) を読み込みました。「✨ 全パーツを自動検出＆透過抽出」を押してください。`);
});

// Inspector property edits
const updateSelectedProps = () => {
  const p = parts.find((x) => x.id === selectedPartId);
  if (!p) return;
  p.label = propName.value || p.id;
  p.x = Number(propX.value) || 0;
  p.y = Number(propY.value) || 0;
  p.anchorY = Number(propAy.value) || 0;
  p.anchorX = p.x + Math.floor(p.w / 2);
  p.layer = propLayer.value as PartLayer;
  renderPartsList();
};
for (const el of [propName, propX, propY, propAy, propLayer]) {
  el.addEventListener('change', updateSelectedProps);
}

btnDlPart.addEventListener('click', () => {
  const p = parts.find((x) => x.id === selectedPartId);
  if (!p) return;
  downloadBlob(p.canvas.toDataURL('image/png'), `${p.id}.png`);
});
btnDelPart.addEventListener('click', () => {
  if (!selectedPartId) return;
  parts = parts.filter((x) => x.id !== selectedPartId);
  selectedPartId = parts[0]?.id ?? null;
  renderPartsList();
  selectPart(selectedPartId);
});
btnDlBg.addEventListener('click', () => {
  downloadBlob((hasCleanBg ? bgBuf : sceneBuf).toDataURL('image/png'), 'clean-bg.png');
});
btnDlManifest.addEventListener('click', () => {
  const data = {
    width: imgW,
    height: imgH,
    parts: parts.map((p) => ({
      id: p.id,
      label: p.label,
      source: p.source,
      file: `${p.id}.png`,
      x: p.x,
      y: p.y,
      w: p.w,
      h: p.h,
      anchorX: p.anchorX,
      anchorY: p.anchorY,
      layer: p.layer,
    })),
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  downloadBlob(url, 'scene-manifest.json');
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
btnDlSheet.addEventListener('click', () => {
  if (parts.length === 0) return;
  const pad = 6;
  const cols = Math.min(4, parts.length);
  const cellW = Math.max(...parts.map((p) => p.w)) + pad * 2;
  const cellH = Math.max(...parts.map((p) => p.h)) + pad * 2;
  const rows = Math.ceil(parts.length / cols);
  const atlas = document.createElement('canvas');
  atlas.width = cols * cellW;
  atlas.height = rows * cellH;
  const actx = atlas.getContext('2d')!;
  parts.forEach((p, i) => {
    const cx = (i % cols) * cellW + Math.floor((cellW - p.w) / 2);
    const cy = Math.floor(i / cols) * cellH + Math.floor((cellH - p.h) / 2);
    actx.drawImage(p.canvas, cx, cy);
  });
  downloadBlob(atlas.toDataURL('image/png'), 'extracted-parts-atlas.png');
});

window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (viewMode === 'clean' && (e.ctrlKey || e.metaKey) && k === 'z') {
    e.preventDefault();
    const p = getSelectedPart();
    if (p && undoPartClean(p)) {
      cleanResultInfo.textContent = `↩ Ctrl+Z で「${p.label}」を元に戻しました。`;
    }
    return;
  }
  if (viewMode === 'play' && ['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) {
    e.preventDefault();
  }
  keys.add(k);
  if (viewMode === 'play' && k === ' ') hero.slashTimer = 0.24;
});
window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));

// Init
void loadTrack3Sample();
requestAnimationFrame(renderLoop);
