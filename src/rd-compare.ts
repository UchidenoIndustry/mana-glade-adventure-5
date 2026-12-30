import './rd-compare.css';

const W = 480;
const H = 270;

interface PixelMetrics {
  width: number;
  height: number;
  fileBytes: number;
  opaquePx: number;
  uniqueColors: number;
  edgeWhiteFringePx: number;
  enclosedWhiteLeakPx: number;
  latticeCrispnessPct: number;
}

type ProviderKey = 'pixellab' | 'gemini' | 'rd';

interface ProviderAsset {
  url: string;
  metrics: PixelMetrics | null;
}

interface CompareSlot {
  id: string;
  kind: 'background' | 'part';
  label: string;
  baselineUrl: string;
  baselineMetrics: PixelMetrics | null;
  rdUrl: string | null;
  rdMetrics: PixelMetrics | null;
  providers?: Partial<Record<ProviderKey, ProviderAsset | null>>;
}

interface RdManifest {
  updatedAt: string;
  model: string;
  lastRunCostUsd: number | null;
  remainingBalanceUsd: number | null;
  providerMeta?: Record<string, { provider: string; model?: string; rawMimeType?: string; updatedAt?: string }>;
  items: CompareSlot[];
}

const PROVIDER_LABELS: Record<ProviderKey, string> = {
  pixellab: 'PixelLab 無料PNG',
  gemini: 'Google Gemini PNG',
  rd: 'Retro Diffusion PNG',
};

const PROVIDER_COMMANDS: Record<ProviderKey, { title: string; cmd: string }[]> = {
  pixellab: [
    {
      title: '① 無料残高確認（pixellab.ai のトークンを .env.local へ）',
      cmd: 'python3 game5/scripts/png-benchmark.py --provider pixellab --check-balance',
    },
    {
      title: '② 透過PNGパーツ3点生成（古大樹・結晶・石柱 / 無料枠内）',
      cmd: 'python3 game5/scripts/png-benchmark.py --provider pixellab --preset parts',
    },
    {
      title: '③ 暗所背景プレビューも試す（200×112・16:9 / 無料枠内）',
      cmd: 'python3 game5/scripts/png-benchmark.py --provider pixellab --preset area3-bg',
    },
  ],
  gemini: [
    {
      title: '① エリア3 暗所480×270空背景を PNG で直接生成',
      cmd: 'python3 game5/scripts/png-benchmark.py --provider gemini --preset area3-bg',
    },
    {
      title: '② 透過パーツ3点を PNG 原本から抽出テスト',
      cmd: 'python3 game5/scripts/png-benchmark.py --provider gemini --preset parts',
    },
    {
      title: '③ 次世代モデルで試す場合（モデル指定）',
      cmd: 'python3 game5/scripts/png-benchmark.py --provider gemini --preset area3-bg --model gemini-3.1-flash-image-preview',
    },
  ],
  rd: [
    {
      title: '① 無料コスト見積（課金なし）',
      cmd: 'python3 game5/scripts/rd-benchmark.py --check-cost --preset all --model rd_core --use-style-ref',
    },
    {
      title: '② 背景1＋透過パーツ3点 生成（約$0.40）',
      cmd: 'python3 game5/scripts/rd-benchmark.py --preset all --model rd_core --use-style-ref',
    },
  ],
};

type BackdropMode = 'dark-slate' | 'checker' | 'meadow' | 'black' | 'white';

function makeBuf(w: number, h: number): { c: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = false;
  return { c, ctx };
}

function loadImgAsync(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load ${url}`));
    img.src = url;
  });
}

function analyzeImageInBrowser(img: HTMLImageElement, fileBytes: number): PixelMetrics {
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const buf = makeBuf(w, h);
  buf.ctx.drawImage(img, 0, 0);
  const data = buf.ctx.getImageData(0, 0, w, h).data;

  const colors = new Set<number>();
  let opaquePx = 0;
  let edgeWhiteFringePx = 0;
  let flatOrCrisp = 0;
  let totalPairs = 0;

  const isWhitish = (r: number, g: number, b: number, lumMin: number, satMax: number) => {
    const lum = (2 * r + 4 * g + 3 * b) / 9;
    const sat = Math.max(r, g, b) - Math.min(r, g, b);
    return lum >= lumMin && sat <= satMax;
  };

  const alphaAt = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return 0;
    return data[(y * w + x) * 4 + 3];
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const a = data[idx + 3];
      if (a <= 20) continue;
      opaquePx++;
      colors.add((r << 16) | (g << 8) | b);

      const touchesAlpha =
        alphaAt(x - 1, y) <= 20 ||
        alphaAt(x + 1, y) <= 20 ||
        alphaAt(x, y - 1) <= 20 ||
        alphaAt(x, y + 1) <= 20;

      if (touchesAlpha && isWhitish(r, g, b, 210, 24)) {
        let sumLum = 0;
        let cnt = 0;
        for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
          const nx = x + dx;
          const ny = y + dy;
          if (alphaAt(nx, ny) > 20) {
            const ni = (ny * w + nx) * 4;
            sumLum += (2 * data[ni] + 4 * data[ni + 1] + 3 * data[ni + 2]) / 9;
            cnt++;
          }
        }
        if (cnt === 0 || sumLum / cnt < 175) {
          edgeWhiteFringePx++;
        }
      }

      if (x + 1 < w && alphaAt(x + 1, y) > 20) {
        const ni = (y * w + (x + 1)) * 4;
        const diff = Math.abs(r - data[ni]) + Math.abs(g - data[ni + 1]) + Math.abs(b - data[ni + 2]);
        totalPairs++;
        if (diff === 0 || diff >= 24) flatOrCrisp++;
      }
    }
  }

  // Enclosed dark-framed white hole check
  const vis = new Uint8Array(w * h);
  let enclosedWhiteLeakPx = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const pos = y * w + x;
      if (vis[pos]) continue;
      const idx = pos * 4;
      if (data[idx + 3] <= 20 || !isWhitish(data[idx], data[idx + 1], data[idx + 2], 215, 24)) continue;

      const q: number[] = [pos];
      vis[pos] = 1;
      const comp: number[] = [pos];
      const compSet = new Set<number>([pos]);
      while (q.length) {
        const cur = q.shift()!;
        const cx = cur % w;
        const cy = (cur - cx) / w;
        for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const np = ny * w + nx;
          if (vis[np]) continue;
          const ni = np * 4;
          if (data[ni + 3] > 20 && isWhitish(data[ni], data[ni + 1], data[ni + 2], 215, 24)) {
            vis[np] = 1;
            q.push(np);
            comp.push(np);
            compSet.add(np);
          }
        }
      }

      let sumN = 0;
      let cntN = 0;
      for (const p of comp) {
        const cx = p % w;
        const cy = (p - cx) / w;
        for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const np = ny * w + nx;
          if (compSet.has(np)) continue;
          const ni = np * 4;
          if (data[ni + 3] > 20) {
            sumN += (2 * data[ni] + 4 * data[ni + 1] + 3 * data[ni + 2]) / 9;
            cntN++;
          }
        }
      }
      const avgN = cntN ? sumN / cntN : 255;
      if (avgN < 152) enclosedWhiteLeakPx += comp.length;
    }
  }

  return {
    width: w,
    height: h,
    fileBytes,
    opaquePx,
    uniqueColors: colors.size,
    edgeWhiteFringePx,
    enclosedWhiteLeakPx,
    latticeCrispnessPct: totalPairs ? Math.round((flatOrCrisp / totalPairs) * 1000) / 10 : 100,
  };
}

class RdCompareApp {
  private mainCanvas = document.getElementById('rd-main-canvas') as HTMLCanvasElement;
  private mainCtx = this.mainCanvas.getContext('2d')!;
  private loupeLCanvas = document.getElementById('rd-loupe-left') as HTMLCanvasElement;
  private loupeLCtx = this.loupeLCanvas.getContext('2d')!;
  private loupeRCanvas = document.getElementById('rd-loupe-right') as HTMLCanvasElement;
  private loupeRCtx = this.loupeRCanvas.getContext('2d')!;

  private stageWrap = document.getElementById('rd-stage-wrap')!;
  private dropBanner = document.getElementById('rd-drop-banner')!;
  private slotListEl = document.getElementById('rd-slot-list')!;
  private cmdContainerEl = document.getElementById('rd-cmd-container')!;
  private metricsBoxEl = document.getElementById('rd-metrics-box')!;
  private metaStatusEl = document.getElementById('rd-meta-status')!;
  private rightTagEl = document.getElementById('rd-right-tag')!;
  private cursorInfoEl = document.getElementById('rd-cursor-info')!;
  private rgbLeftEl = document.getElementById('rd-rgb-left')!;
  private rgbRightEl = document.getElementById('rd-rgb-right')!;
  private wipeSlider = document.getElementById('rd-wipe-slider') as HTMLInputElement;
  private wipeValEl = document.getElementById('rd-wipe-val')!;
  private loupeZoomSel = document.getElementById('rd-loupe-zoom') as HTMLSelectElement;
  private chkGrid = document.getElementById('rd-chk-grid') as HTMLInputElement;
  private fileInput = document.getElementById('rd-file-input') as HTMLInputElement;
  private clearLocalBtn = document.getElementById('rd-clear-local-btn') as HTMLButtonElement;

  private leftBuf = makeBuf(W, H);
  private rightBuf = makeBuf(W, H);

  private manifest: RdManifest | null = null;
  private activeProvider: ProviderKey = 'pixellab';
  private activeSlotId = 'part-tree-ne';
  private backdrop: BackdropMode = 'checker';
  private wipePct = 50;
  private loupeZoom = 8;
  private showGrid = true;

  private cursorX = 240;
  private cursorY = 135;
  private cursorLocked = false;

  private leftImg: HTMLImageElement | null = null;
  private rightImg: HTMLImageElement | null = null;
  private localOverride: { name: string; img: HTMLImageElement; metrics: PixelMetrics } | null = null;

  private darkSlateBg: HTMLImageElement | null = null;
  private meadowBg: HTMLImageElement | null = null;

  constructor() {
    this.mainCtx.imageSmoothingEnabled = false;
    this.loupeLCtx.imageSmoothingEnabled = false;
    this.loupeRCtx.imageSmoothingEnabled = false;
    this.bindEvents();
    void this.preloadBackdrops();
    void this.loadManifest();
  }

  private async preloadBackdrops(): Promise<void> {
    try {
      this.darkSlateBg = await loadImgAsync('./assets/stage/area3/clean-bg.png');
      this.meadowBg = await loadImgAsync('./assets/stage/area1/clean-bg.png');
      this.redraw();
    } catch {
      // Ignore if optional backdrop missing
    }
  }

  private bindEvents(): void {
    window.addEventListener('resize', () => this.syncCanvasScale());

    document.getElementById('rd-reload-btn')?.addEventListener('click', () => {
      void this.loadManifest();
    });

    for (const chip of Array.from(document.querySelectorAll<HTMLButtonElement>('.rd-prov-chip'))) {
      chip.addEventListener('click', () => {
        this.activeProvider = chip.dataset.provider as ProviderKey;
        for (const c of Array.from(document.querySelectorAll<HTMLButtonElement>('.rd-prov-chip'))) {
          c.classList.toggle('active', c === chip);
        }
        this.localOverride = null;
        this.clearLocalBtn.classList.add('hidden');
        this.renderCommands();
        this.renderSlotList();
        this.updateMetaStatus();
        void this.selectSlot(this.activeSlotId);
      });
    }

    for (const chip of Array.from(document.querySelectorAll<HTMLButtonElement>('.rd-bg-chip'))) {
      chip.addEventListener('click', () => {
        this.backdrop = chip.dataset.bg as BackdropMode;
        for (const c of Array.from(document.querySelectorAll<HTMLButtonElement>('.rd-bg-chip'))) {
          c.classList.toggle('active', c === chip);
        }
        this.redraw();
      });
    }
    // Sync initial checker backdrop highlight
    for (const c of Array.from(document.querySelectorAll<HTMLButtonElement>('.rd-bg-chip'))) {
      c.classList.toggle('active', c.dataset.bg === this.backdrop);
    }

    this.wipeSlider.addEventListener('input', () => {
      this.wipePct = Number(this.wipeSlider.value);
      this.wipeValEl.textContent = `${this.wipePct}%`;
      this.redrawCompositeOnly();
    });

    this.loupeZoomSel.addEventListener('change', () => {
      this.loupeZoom = Number(this.loupeZoomSel.value);
      this.redrawLoupes();
    });

    this.chkGrid.addEventListener('change', () => {
      this.showGrid = this.chkGrid.checked;
      this.redrawLoupes();
    });

    this.renderCommands();

    // Hover & click microscope lock on canvas
    const toPixelCoords = (ev: MouseEvent) => {
      const rect = this.mainCanvas.getBoundingClientRect();
      const px = Math.max(0, Math.min(W - 1, Math.floor(((ev.clientX - rect.left) / rect.width) * W)));
      const py = Math.max(0, Math.min(H - 1, Math.floor(((ev.clientY - rect.top) / rect.height) * H)));
      return { px, py };
    };

    this.mainCanvas.addEventListener('mousemove', (ev) => {
      if (this.cursorLocked) return;
      const { px, py } = toPixelCoords(ev);
      this.cursorX = px;
      this.cursorY = py;
      this.redrawCompositeOnly();
      this.redrawLoupes();
    });

    this.mainCanvas.addEventListener('click', (ev) => {
      const { px, py } = toPixelCoords(ev);
      this.cursorX = px;
      this.cursorY = py;
      this.cursorLocked = !this.cursorLocked;
      this.redrawCompositeOnly();
      this.redrawLoupes();
    });

    // Local PNG file upload & Drag-and-Drop
    this.fileInput.addEventListener('change', () => {
      const f = this.fileInput.files?.[0];
      if (f) void this.loadLocalFile(f);
      this.fileInput.value = '';
    });

    this.clearLocalBtn.addEventListener('click', () => {
      this.localOverride = null;
      this.clearLocalBtn.classList.add('hidden');
      void this.selectSlot(this.activeSlotId);
    });

    this.stageWrap.addEventListener('dragover', (e) => {
      e.preventDefault();
      this.stageWrap.classList.add('dragover');
      this.dropBanner.classList.remove('hidden');
    });
    this.stageWrap.addEventListener('dragleave', () => {
      this.stageWrap.classList.remove('dragover');
      this.dropBanner.classList.add('hidden');
    });
    this.stageWrap.addEventListener('drop', (e) => {
      e.preventDefault();
      this.stageWrap.classList.remove('dragover');
      this.dropBanner.classList.add('hidden');
      const f = e.dataTransfer?.files?.[0];
      if (f) void this.loadLocalFile(f);
    });
  }

  private async loadLocalFile(file: File): Promise<void> {
    const url = URL.createObjectURL(file);
    try {
      const img = await loadImgAsync(url);
      const metrics = analyzeImageInBrowser(img, file.size);
      this.localOverride = { name: file.name, img, metrics };
      this.rightImg = img;
      this.clearLocalBtn.classList.remove('hidden');
      this.rightTagEl.textContent = `ローカル読込: ${file.name} (${metrics.width}×${metrics.height}) →`;
      this.renderMetrics();
      this.redraw();
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  private syncCanvasScale(): void {
    const rect = this.stageWrap.getBoundingClientRect();
    const availW = Math.max(320, rect.width - 20);
    const availH = Math.max(180, rect.height - 34);
    const s = Math.min(availW / W, availH / H);
    const dispW = Math.max(320, Math.floor(W * s));
    const dispH = Math.max(180, Math.floor(H * s));
    this.mainCanvas.style.width = `${dispW}px`;
    this.mainCanvas.style.height = `${dispH}px`;
  }

  private renderCommands(): void {
    const cmds = PROVIDER_COMMANDS[this.activeProvider];
    this.cmdContainerEl.innerHTML = cmds
      .map(
        (c) => `
        <div class="rd-cmd-block">
          <div class="rd-cmd-head"><span>${c.title}</span><button class="rd-copy" data-copy="${c.cmd.replace(/"/g, '&quot;')}">コピー</button></div>
          <code>${c.cmd}</code>
        </div>
      `
      )
      .join('');
    for (const btn of Array.from(this.cmdContainerEl.querySelectorAll<HTMLButtonElement>('.rd-copy'))) {
      btn.addEventListener('click', () => {
        const text = btn.dataset.copy ?? '';
        void navigator.clipboard?.writeText(text);
        const orig = btn.textContent;
        btn.textContent = 'コピー済 ✓';
        setTimeout(() => {
          btn.textContent = orig;
        }, 1200);
      });
    }
  }

  private getProviderAsset(slot: CompareSlot): ProviderAsset | null {
    const p = slot.providers?.[this.activeProvider];
    if (p) return p;
    if (this.activeProvider === 'rd' && slot.rdUrl) {
      return { url: slot.rdUrl, metrics: slot.rdMetrics };
    }
    return null;
  }

  private updateMetaStatus(): void {
    if (!this.manifest) return;
    const pm = this.manifest.providerMeta?.[this.activeProvider];
    if (pm) {
      const mime = pm.rawMimeType ? ` | Raw MIME: ${pm.rawMimeType}` : '';
      this.metaStatusEl.textContent = `${PROVIDER_LABELS[this.activeProvider]} (${pm.model ?? '-'})${mime}`;
    } else if (this.activeProvider === 'pixellab') {
      this.metaStatusEl.textContent = 'PixelLab 未実行（.env.local に PIXELLAB_API_TOKEN を入れて実行）';
    } else if (this.activeProvider === 'gemini') {
      this.metaStatusEl.textContent = 'Google Gemini API 未実行（.env.local に GEMINI_API_KEY を入れて実行）';
    } else {
      this.metaStatusEl.textContent = 'Retro Diffusion 未実行（後回し中・任意PNGドロップ可）';
    }
  }

  private async loadManifest(): Promise<void> {
    const resp = await fetch(`./assets/rd-compare/rd-manifest.json?ts=${Date.now()}`);
    this.manifest = (await resp.json()) as RdManifest;
    this.renderSlotList();
    this.updateMetaStatus();
    await this.selectSlot(this.activeSlotId);
    this.syncCanvasScale();
  }

  private renderSlotList(): void {
    if (!this.manifest) return;
    this.slotListEl.innerHTML = '';
    for (const item of this.manifest.items) {
      const btn = document.createElement('button');
      btn.className = `rd-slot-item ${item.id === this.activeSlotId ? 'active' : ''}`;
      const asset = this.getProviderAsset(item);
      const ready = Boolean(asset);
      const baseColors = item.baselineMetrics ? `${item.baselineMetrics.uniqueColors.toLocaleString()}色` : '-';
      const rdColors = asset?.metrics ? `→ ${asset.metrics.uniqueColors.toLocaleString()}色` : '';
      btn.innerHTML = `
        <div class="rd-slot-title">${item.label}</div>
        <div class="rd-slot-sub">
          <span>JPG基準 ${baseColors} ${rdColors}</span>
          <span class="rd-pill-state ${ready ? 'ready' : 'pending'}">${ready ? 'PNG生成済' : '未生成'}</span>
        </div>
      `;
      btn.addEventListener('click', () => {
        this.localOverride = null;
        this.clearLocalBtn.classList.add('hidden');
        void this.selectSlot(item.id);
      });
      this.slotListEl.appendChild(btn);
    }
  }

  private getActiveSlot(): CompareSlot | undefined {
    return this.manifest?.items.find((it) => it.id === this.activeSlotId);
  }

  private async selectSlot(slotId: string): Promise<void> {
    this.activeSlotId = slotId;
    this.renderSlotList();
    const slot = this.getActiveSlot();
    if (!slot) return;

    const pAsset = this.getProviderAsset(slot);
    this.leftImg = await loadImgAsync(`./assets/rd-compare/${slot.baselineUrl}?ts=${Date.now()}`);
    if (this.localOverride) {
      this.rightImg = this.localOverride.img;
      this.rightTagEl.textContent = `ローカル読込: ${this.localOverride.name} →`;
    } else if (pAsset) {
      this.rightImg = await loadImgAsync(`./assets/rd-compare/${pAsset.url}?ts=${Date.now()}`);
      this.rightTagEl.textContent = `比較対象: ${PROVIDER_LABELS[this.activeProvider]} →`;
    } else {
      this.rightImg = null;
      this.rightTagEl.textContent = `比較対象: ${PROVIDER_LABELS[this.activeProvider]} 未生成（ドロップで即時テスト可） →`;
    }

    // Center microscope on an interesting point
    this.cursorX = Math.floor(W / 2);
    this.cursorY = Math.floor(H / 2);
    this.renderMetrics();
    this.redraw();
  }

  private drawBackdrop(ctx: CanvasRenderingContext2D): void {
    if (this.backdrop === 'black') {
      ctx.fillStyle = '#05070c';
      ctx.fillRect(0, 0, W, H);
    } else if (this.backdrop === 'white') {
      ctx.fillStyle = '#f5f7fb';
      ctx.fillRect(0, 0, W, H);
    } else if (this.backdrop === 'dark-slate' && this.darkSlateBg) {
      ctx.drawImage(this.darkSlateBg, 0, 0, W, H);
    } else if (this.backdrop === 'meadow' && this.meadowBg) {
      ctx.drawImage(this.meadowBg, 0, 0, W, H);
    } else {
      for (let y = 0; y < H; y += 8) {
        for (let x = 0; x < W; x += 8) {
          ctx.fillStyle = ((x / 8 + y / 8) & 1) === 0 ? '#32173c' : '#20102a';
          ctx.fillRect(x, y, 8, 8);
        }
      }
    }
  }

  private drawItemIntoBuf(ctx: CanvasRenderingContext2D, img: HTMLImageElement | null, slot: CompareSlot, isRight: boolean): void {
    ctx.clearRect(0, 0, W, H);
    this.drawBackdrop(ctx);

    if (!img) {
      if (isRight) {
        ctx.fillStyle = 'rgba(11, 16, 26, 0.82)';
        ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = '#65e2de';
        ctx.font = 'bold 11px "Noto Sans JP", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`${PROVIDER_LABELS[this.activeProvider]} 未生成`, W * 0.75, H / 2 - 14);
        ctx.fillStyle = '#9db2d2';
        ctx.font = '9px "Noto Sans JP", sans-serif';
        ctx.fillText('左のCLIを実行して「↻ 結果を再読込」', W * 0.75, H / 2 + 4);
        ctx.fillText('または任意のPNGをここへドロップ', W * 0.75, H / 2 + 18);
      }
      return;
    }

    if (slot.kind === 'background') {
      ctx.drawImage(img, 0, 0, W, H);
    } else {
      // Scale part cleanly 2x centered so both full silhouette and transparency edges shine!
      const scale = Math.min(3, Math.max(1, Math.floor(Math.min((W - 40) / img.naturalWidth, (H - 36) / img.naturalHeight))));
      const dw = img.naturalWidth * scale;
      const dh = img.naturalHeight * scale;
      const dx = Math.round((W - dw) / 2);
      const dy = Math.round((H - dh) / 2);
      ctx.drawImage(img, dx, dy, dw, dh);
    }
  }

  private redraw(): void {
    const slot = this.getActiveSlot();
    if (!slot) return;
    this.drawItemIntoBuf(this.leftBuf.ctx, this.leftImg, slot, false);
    this.drawItemIntoBuf(this.rightBuf.ctx, this.rightImg, slot, true);
    this.redrawCompositeOnly();
    this.redrawLoupes();
  }

  private redrawCompositeOnly(): void {
    const ctx = this.mainCtx;
    const splitX = Math.round((this.wipePct / 100) * W);
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(this.leftBuf.c, 0, 0, splitX, H, 0, 0, splitX, H);
    ctx.drawImage(this.rightBuf.c, splitX, 0, W - splitX, H, splitX, 0, W - splitX, H);

    // Crisp wipe line
    ctx.fillStyle = '#65e2de';
    ctx.fillRect(splitX, 0, 1, H);
    ctx.fillStyle = 'rgba(10, 14, 24, 0.75)';
    ctx.fillRect(splitX - 1, 0, 1, H);

    // Microscope reticle box on main canvas
    const patch = Math.max(8, Math.floor(192 / this.loupeZoom));
    const half = Math.floor(patch / 2);
    ctx.strokeStyle = this.cursorLocked ? '#fce68a' : 'rgba(255, 255, 255, 0.85)';
    ctx.lineWidth = 1;
    ctx.strokeRect(this.cursorX - half + 0.5, this.cursorY - half + 0.5, patch, patch);
  }

  private drawSingleLoupe(
    dstCtx: CanvasRenderingContext2D,
    srcBuf: { c: HTMLCanvasElement; ctx: CanvasRenderingContext2D },
    rgbEl: HTMLElement
  ): void {
    const size = 192;
    const patch = Math.max(8, Math.floor(size / this.loupeZoom));
    const half = Math.floor(patch / 2);
    const sx = Math.max(0, Math.min(W - patch, this.cursorX - half));
    const sy = Math.max(0, Math.min(H - patch, this.cursorY - half));

    dstCtx.clearRect(0, 0, size, size);
    dstCtx.imageSmoothingEnabled = false;
    dstCtx.drawImage(srcBuf.c, sx, sy, patch, patch, 0, 0, patch * this.loupeZoom, patch * this.loupeZoom);

    if (this.showGrid) {
      dstCtx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
      dstCtx.lineWidth = 1;
      for (let i = 0; i <= patch; i++) {
        const p = i * this.loupeZoom + 0.5;
        dstCtx.beginPath();
        dstCtx.moveTo(p, 0);
        dstCtx.lineTo(p, patch * this.loupeZoom);
        dstCtx.stroke();
        dstCtx.beginPath();
        dstCtx.moveTo(0, p);
        dstCtx.lineTo(patch * this.loupeZoom, p);
        dstCtx.stroke();
      }
    }

    // Highlight exact center pixel
    const cx = (this.cursorX - sx) * this.loupeZoom;
    const cy = (this.cursorY - sy) * this.loupeZoom;
    dstCtx.strokeStyle = '#fce68a';
    dstCtx.lineWidth = 1.5;
    dstCtx.strokeRect(cx + 0.5, cy + 0.5, this.loupeZoom - 1, this.loupeZoom - 1);

    const px = srcBuf.ctx.getImageData(this.cursorX, this.cursorY, 1, 1).data;
    const hex = `#${[px[0], px[1], px[2]].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
    rgbEl.textContent = `${hex} (${px[0]},${px[1]},${px[2]})`;
  }

  private redrawLoupes(): void {
    this.cursorInfoEl.textContent = `座標 (${this.cursorX}, ${this.cursorY}) ${this.cursorLocked ? '🔒固定中（クリックで解除）' : 'ホバー追従中'}`;
    this.drawSingleLoupe(this.loupeLCtx, this.leftBuf, this.rgbLeftEl);
    this.drawSingleLoupe(this.loupeRCtx, this.rightBuf, this.rgbRightEl);
  }

  private renderMetrics(): void {
    const slot = this.getActiveSlot();
    if (!slot) return;
    const bm = slot.baselineMetrics;
    const pAsset = this.getProviderAsset(slot);
    const rm = this.localOverride ? this.localOverride.metrics : (pAsset?.metrics ?? null);
    const rightHeader = this.localOverride ? 'ローカルPNG' : PROVIDER_LABELS[this.activeProvider];

    const card = (
      title: string,
      leftVal: string,
      rightVal: string,
      leftCls = '',
      rightCls = ''
    ) => `
      <div class="rd-metric-card">
        <div class="rd-metric-name">${title}</div>
        <div class="rd-metric-vals">
          <div class="rd-mcol ${leftCls}"><small>Nano Banana (JPG由来)</small><strong>${leftVal}</strong></div>
          <div class="rd-mcol ${rightCls}"><small>${rightHeader}</small><strong>${rightVal}</strong></div>
        </div>
      </div>
    `;

    const colorCls = (m: PixelMetrics | null) => (!m ? '' : m.uniqueColors <= 256 ? 'good' : m.uniqueColors <= 1024 ? 'warn' : 'bad');
    const crispCls = (m: PixelMetrics | null) => (!m ? '' : m.latticeCrispnessPct >= 72 ? 'good' : m.latticeCrispnessPct >= 52 ? 'warn' : 'bad');
    const leakCls = (v: number | undefined) => (v == null ? '' : v === 0 ? 'good' : v <= 4 ? 'warn' : 'bad');

    this.metricsBoxEl.innerHTML = [
      card(
        'ユニーク色数（少ないほど純粋なドット絵パレット）',
        bm ? `${bm.uniqueColors.toLocaleString()} 色` : '-',
        rm ? `${rm.uniqueColors.toLocaleString()} 色` : '未生成',
        colorCls(bm),
        colorCls(rm)
      ),
      card(
        'ドット格子シャープ度（高いほど滲みなし）',
        bm ? `${bm.latticeCrispnessPct.toFixed(1)}%` : '-',
        rm ? `${rm.latticeCrispnessPct.toFixed(1)}%` : '未生成',
        crispCls(bm),
        crispCls(rm)
      ),
      card(
        '透過外周の白フリンジ検出（0pxが理想）',
        bm ? `${bm.edgeWhiteFringePx} px` : '-',
        rm ? `${rm.edgeWhiteFringePx} px` : '未生成',
        leakCls(bm?.edgeWhiteFringePx),
        leakCls(rm?.edgeWhiteFringePx)
      ),
      card(
        '内部の閉じ込め白背景漏れ（枝すき間など）',
        bm ? `${bm.enclosedWhiteLeakPx} px` : '-',
        rm ? `${rm.enclosedWhiteLeakPx} px` : '未生成',
        leakCls(bm?.enclosedWhiteLeakPx),
        leakCls(rm?.enclosedWhiteLeakPx)
      ),
      card(
        '実ピクセル解像度 / ファイル容量',
        bm ? `${bm.width}×${bm.height} (${(bm.fileBytes / 1024).toFixed(1)}KB)` : '-',
        rm ? `${rm.width}×${rm.height} (${(rm.fileBytes / 1024).toFixed(1)}KB)` : '未生成'
      ),
    ].join('');
  }
}

new RdCompareApp();
