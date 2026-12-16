// 使い方: node tools/render-preview.js [出力フォルダ] [場面名の一部]   代表的な場面の絵を PNG に書き出す
// 幅と高さは環境変数 W・H で変えられる（既定 1920×1080）。壁紙のスクリプトがページに渡す ar・hz は AR・HZ で与えられる
const path = require('path'), fs = require('fs');
const { createCanvas } = require('@napi-rs/canvas');
const core = require('../src/core.js');
const P = require('../src/paint.js');

const out = process.argv[2] || path.join(__dirname, '..', 'dist', 'preview'), only = process.argv[3] || '';
fs.mkdirSync(out, { recursive: true });
// ridge0.js はページにそのまま埋め込む形なので、node では JSON の部分だけを読む
const rsrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'ridge0.js'), 'utf8');
const RIDGE0 = JSON.parse(rsrc.slice(rsrc.indexOf('{'), rsrc.lastIndexOf('}') + 1));
const W = +process.env.W || 1920, H = +process.env.H || 1080, eye = 100, view = core.VIEWS.B;
const profile = core.ridgeFromSamples(RIDGE0, eye);
const marks = {}; for (const m of core.MARKS) marks[m.key] = core.inverse(view, m);
const base = { azL: Math.floor(marks.moiwa.az - 5), azR: 309 }, AR = +process.env.AR || W / H, HZ = +process.env.HZ || 0.6;
const scenes = [
  { name: 'winter-dusk-clear', date: [2026, 12, 13], min: 15 * 60 + 45, cloud: 0.1, precip: 0, kind: 'none', snowCover: true },
  { name: 'winter-bluehour', date: [2026, 12, 13], min: 16 * 60 + 25, cloud: 0.25, precip: 0, kind: 'none', snowCover: true },
  { name: 'winter-night-snow', date: [2026, 12, 13], min: 21 * 60, cloud: 0.95, precip: 0.5, kind: 'snow', snowCover: true },
  { name: 'winter-noon-cloudy', date: [2026, 12, 13], min: 12 * 60, cloud: 0.8, precip: 0, kind: 'none', snowCover: true },
  { name: 'summer-sunset', date: [2027, 6, 21], min: 19 * 60, cloud: 0.2, precip: 0, kind: 'none', snowCover: false },
  { name: 'summer-night', date: [2027, 7, 20], min: 22 * 60, cloud: 0.1, precip: 0, kind: 'none', snowCover: false },
  { name: 'winter-afternoon', date: [2026, 12, 13], min: 14 * 60 + 20, cloud: 0.2, precip: 0, kind: 'none', snowCover: true },
  { name: 'autumn-morning', date: [2026, 10, 20], min: 7 * 60 + 30, cloud: 0.3, precip: 0, kind: 'none', snowCover: false },
  { name: 'summer-day', date: [2027, 7, 20], min: 14 * 60, cloud: 0.3, precip: 0, kind: 'none', snowCover: false },
];
for (const sc of scenes) {
  if (only && !sc.name.includes(only)) continue;
  const sun = core.sunPos(core.jst(...sc.date, sc.min), view.lat, view.lon);
  const pal = P.skyPalette(sun.el, sc.cloud);
  const { azL, azR } = core.viewSpan(base, AR, core.sunset(...sc.date, view).az), ppd = W / (azR - azL);
  const s = { W, H, y0: H * HZ, ppd, ex: 1.5, azL, azR, eye, sun, pal, cloud: sc.cloud, precip: sc.precip, kind: sc.kind,
    snowCover: sc.snowCover, haze: Math.min(1, sc.precip * 0.85 + sc.cloud * 0.12), profile, marks, seed: 11, month: sc.date[1], date: sc.date,
    minute: sc.min };
  const c = createCanvas(W, H), ctx = c.getContext('2d');
  const t0 = Date.now();
  P.paintSky(ctx, W, H, s); const t1 = Date.now(); P.paintBackground(ctx, W, H, s); const t2 = Date.now();
  fs.writeFileSync(path.join(out, sc.name + '.png'), c.toBuffer('image/png'));
  console.log(sc.name, 'sky ms', t1 - t0, 'bg ms', t2 - t1);
}
