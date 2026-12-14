// 地形タイル（AWS Terrain Tiles、Terrarium 形式）から視点Bの稜線を計算し、src/ridge0.js を書き直す。
// 使い方: node tools/ridge-from-terrain.js   （タイルは tools/.cache/terrain/ に保存して使い回す）
const path = require('path'), fs = require('fs');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const core = require('../src/core.js');

const ROOT = path.join(__dirname, '..');
const CACHE = path.join(__dirname, '.cache', 'terrain');
const Z = 12, EYE = 100, STEP = 0.25, D_MAX = 40000;
// 計算は広めに取り、ページが使う方位だけを書き出す。南東の山並みから北の石狩平野まで
const CALC = [120, 420], KEEP = [128, 332];

(async () => {
  fs.mkdirSync(CACHE, { recursive: true });
  const list = core.tilesFor([core.VIEWS.B], Z, CALC[0], CALC[1], D_MAX), tiles = new Map();
  for (const t of list) {
    const f = path.join(CACHE, `${t.x}_${t.y}.png`);
    if (!fs.existsSync(f)) {
      const res = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${Z}/${t.x}/${t.y}.png`);
      if (!res.ok) throw new Error(`tile ${t.x}/${t.y}: HTTP ${res.status}`);
      fs.writeFileSync(f, Buffer.from(await res.arrayBuffer()));
    }
    const img = await loadImage(fs.readFileSync(f));
    const c = createCanvas(256, 256), x = c.getContext('2d'); x.drawImage(img, 0, 0);
    const d = x.getImageData(0, 0, 256, 256).data, a = new Float32Array(65536);
    // Terrarium の標高 = R*256 + G + B/256 - 32768 (m)。海面下は 0 に揃える
    for (let i = 0; i < 65536; i++) a[i] = Math.max(0, d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768);
    tiles.set(t.x + '/' + t.y, a);
  }
  const dem = core.makeDem(Z, tiles);
  const h = core.horizon(dem, core.VIEWS.B, EYE, { azMin: CALC[0], azMax: CALC[1], step: STEP, dMax: D_MAX });
  const i0 = Math.round((KEEP[0] - h.azMin) / h.step), i1 = Math.round((KEEP[1] - h.azMin) / h.step) + 1;
  const r = { azMin: KEEP[0], step: h.step, ground: +h.ground.toFixed(1),
    elev: Array.from(h.elev.slice(i0, i1), v => Math.round(v)), dist: Array.from(h.dist.slice(i0, i1), v => Math.round(v)) };
  const out = path.join(ROOT, 'src', 'ridge0.js');
  fs.writeFileSync(out, '// 視点B・目の高さ 100 m の稜線（南東の山並みから北の石狩平野まで）。AWS Terrain Tiles（Terrarium 形式、ズーム12）の標高から計算した点\n'
    + 'const RIDGE0 = ' + JSON.stringify(r) + ';\n');
  console.log('tiles', list.length, 'ground', r.ground, 'samples', r.elev.length, '->', out);
})();
