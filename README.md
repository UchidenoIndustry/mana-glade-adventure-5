# 冒険5 ベンチマーク縦切り — 陽だまりのマナ渓谷 (480×270)

最高峰のドット絵アクションRPG（『Sea of Stars』『聖剣伝説3』『Eastward』『ゼルダの伝説 ふしぎのぼうし』等）に並ぶための要素検証・限界値見極め・コスト対効果の最適解を実機で検証するためのプレイアブル縦切りプロトタイプです。

## 起動方法 & 4つの検証画面

```bash
cd ~/Work/Pixel8Way/game5
npm run dev
```

ブラウザで以下を開きます：
- **3エリア連結プレイアブルステージ（冒険5 本編）**: `http://localhost:5177/stage.html`
- **ベンチマーク比較ラボ（Track ①/②/②.5/③）**: `http://localhost:5177/`
- **パーツ切り出し＆白漏れ掃除スタジオ**: `http://localhost:5177/cutter.html`
- **可逆PNG 品質比較＆8×ピクセル顕微鏡ラボ**: `http://localhost:5177/rd-compare.html`

## 操作・検証機能

- **移動 / ダッシュ / 斬撃**: `WASD` または `↑↓←→` / `Shift` / `Space` またはクリック
- **トラック切替**:
  - `1`: **Track ① コード極限**（全アセット純コード生成＋極限レンダラー）
  - `2`: **Track ② ハイブリッド**（コード地形＋看板6種 AI 抽出＋動的演出）
  - `3`: **Track ②.5 描き込み背景+動的（最高峰ベスト）**（空地形ベース AI 清書＋小物8種 AI 抽出＋看板6種 AI 抽出＋水辺マスク自動追従＋動的演出）
  - `4`: **Track ③ AI 理論上限（静止画参照）**
  - `5`: **スプリット比較（② vs ②.5）**（スライダーでリアルタイム比較）
  - `6`: **スプリット比較（②.5 vs ③）**
- **要素別 ON/OFF 検証**:
  - `L`: 樹冠の落ち影・木漏れ日・影内キャラ環境減光
  - `R`: 水面反転反射・川流れ・流れる花びら
  - `G`: 斜め光条・石灯籠の暖色光・前景葉フレーム
  - `E`: 生きた環境（踏むと揺れ斬れる草花・蝶・トンボ・近づくと飛び立つ小鳥）
  - `U`: ドット絵HUD＆状況連動32×32顔ポートレート
  - `H`: 純粋鑑賞モード（検証バー非表示）

## アセット再生成

```bash
node scripts/build-code-world.cjs        # Track ① 地形・構造物・プロップ
node scripts/build-code-actors.cjs       # Track ① 多パーツ守護者・主人公・ポートレート
python3 scripts/extract-hybrid-assets.py # Track ② AI原画 → 1:1ドット抽出・パレット統合・ボス自動パーツ分割
python3 scripts/build-stage-areas.py     # 冒険5 3エリアステージ（白漏れ＆枝すき間自動掃除・水面/滝マスク）
npm run build                            # TypeScript 型チェック & 本番ビルド
```

## 可逆 PNG 生成ベンチマーク（いつでも再開用）

API キーは `game5/.env.local`（`.gitignore` 対象）に保存済みです。課金枠・クレジットを有効化したあと、**`~/Work/Pixel8Way`** から以下を実行して `http://localhost:5177/rd-compare.html` の **`↻ 結果を再読込`** を押すだけで 1:1 比較できます。

### 1. Google Gemini API（可逆 `image/png` 直接出力）
※Google AI Studio 側で請求先アカウントを紐づけ後に実行（無料枠は画像生成 `limit: 0`）。
```bash
cd ~/Work/Pixel8Way
python3 game5/scripts/png-benchmark.py --provider gemini --preset area3-bg
python3 game5/scripts/png-benchmark.py --provider gemini --preset parts
# 次世代モデルで比較する場合:
python3 game5/scripts/png-benchmark.py --provider gemini --preset area3-bg --model gemini-3.1-flash-image-preview
```

### 2. Retro Diffusion API v2（480×270 原寸PNG＋ネイティブ透過PNG）
※Retro Diffusion 側でクレジットをチャージ後に実行。
```bash
cd ~/Work/Pixel8Way
# 事前コスト見積（無料）
python3 game5/scripts/rd-benchmark.py --check-cost --preset all --model rd_core --use-style-ref
# 暗所480×270背景1枚＋透過パーツ3点（rd_core 約$0.40 / rd_pro 約$0.80）
python3 game5/scripts/rd-benchmark.py --preset all --model rd_core --use-style-ref
```

### 3. PixelLab API（無料枠あり・透過PNGパーツ生成済み）
```bash
cd ~/Work/Pixel8Way
python3 game5/scripts/png-benchmark.py --provider pixellab --check-balance
python3 game5/scripts/png-benchmark.py --provider pixellab --preset parts
```
