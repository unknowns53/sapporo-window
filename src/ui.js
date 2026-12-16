// ---- 画面 ----
const GSI = 'https://cyberjapandata.gsi.go.jp/xyz/dem_png/';
const JMA = 'https://www.jma.go.jp/bosai/amedas/data/';
const STATION = '14163';
// 稜線を計算する方角の範囲。二画面の横長でも足りるように広めに取る
const HZ_A0 = 128, HZ_A1 = 332, HZ_D = 40000;
const DEM_Z = 12;
const $ = id => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const mix = (c1, c2, t) => c1.map((v, i) => lerp(v, c2[i], t));
const rgb = (c, a = 1) => `rgba(${c.map(v => Math.round(v)).join(',')},${a})`;
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const esc = s => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

const today = todayJst();
const state = {
  view: 'B', datePreset: 'today', date: { y: today.y, m: today.m, d: today.d }, min: today.min, follow: true,
  wx: 'amedas', snowDepth: null, animate: false, ex: 1.5, eye: 100, hzRatio: 0.6, guide: false,
};
// 標高タイルが読めるまでは、あらかじめ計算しておいた稜線で描く
const hz = { B: ridgeFromSamples(RIDGE0, 100) };
let ridgeRev = 0;
let dem = null, amedas = null;

// 視点ごとの幾何
const geo = {};
for (const k of ['B']) {
  const v = VIEWS[k], g = {};
  for (const m of MARKS) g[m.key] = inverse(v, m);
  g.azL = Math.floor(g.moiwa.az - 5);
  g.azR = 309;
  geo[k] = g;
}

// ---- 天気 ----
const PRESETS = {
  clear: { kind: 'none', precip: 0, cloud: 0.05, windX: 0.1 },
  cloudy: { kind: 'none', precip: 0, cloud: 0.85, windX: 0.1 },
  snow: { kind: 'snow', precip: 0.45, cloud: 0.95, windX: 0.15 },
  blizzard: { kind: 'snow', precip: 1, cloud: 1, windX: 0.9 },
  rain: { kind: 'rain', precip: 0.5, cloud: 0.95, windX: 0.2 },
};
// 積雪深が読めないときに使う、その月のふつうの深さ(cm)
const usualDepth = m => ({ 12: 20, 1: 55, 2: 75, 3: 40 })[m] ?? 0;
// アメダス札幌には雲量がないので、日照時間で代わりにする。1時間の値だけだと雲が通るたびに晴れと曇りが入れ替わるため、
// 重ならない直近3時間の平均をとる。太陽が低い時間は晴れていても日照が0になるので平均に入れず、入る時間がなければ null
function sunAverage(a) {
  const el = ms => sunPos(ms, VIEWS.B.lat, VIEWS.B.lon).el;
  const hrs = (a.sunHours || []).filter(h => h.v != null && el(h.ms - 3600000) > 3 && el(h.ms) > 3);
  return hrs.length ? hrs.reduce((t, h) => t + h.v, 0) / hrs.length : null;
}
function weather() {
  let w;
  if (state.wx === 'amedas' && amedas) {
    const p = amedas.precip1h ?? 0;
    const kind = p > 0 ? ((amedas.temp ?? 0) <= 1.5 ? 'snow' : 'rain') : 'none';
    const sun3 = sunAverage(amedas);
    let cloud = p > 0 ? 0.95 : 0.45;
    if (p === 0 && sun3 != null) cloud = clamp(1 - sun3, 0.05, 0.95);
    let windX = 0;
    if (amedas.wind != null && amedas.windDir) {
      const toward = amedas.windDir * 22.5 + 180;
      const g = geo[state.view], center = (g.azL + g.azR) / 2;
      windX = clamp(Math.sin(rad(toward - center)) * amedas.wind / 8, -1, 1);
    }
    w = { kind, precip: clamp(p / 4, 0.15, 1) * (p > 0), cloud, windX };
    w.snowDepth = amedas.snow ?? usualDepth(state.date.m); w.temp = amedas.temp;
  } else {
    w = { ...(PRESETS[state.wx] || PRESETS.clear) };
    w.snowDepth = usualDepth(state.date.m);
  }
  if (state.snowDepth !== null) w.snowDepth = state.snowDepth;
  w.snowCover = w.snowDepth > 0;
  w.haze = clamp(w.precip * 0.85 + w.cloud * 0.12, 0, 1);
  return w;
}

// ---- 窓の描画 ----
const layers = ['sky', 'mtn', 'veil', 'wx', 'guide'].map(id => $(id));
let W = 0, H = 0, DPR = 1;
function sizeLayers() {
  const box = $('win').getBoundingClientRect();
  DPR = Math.min(2, window.devicePixelRatio || 1);
  W = box.width; H = box.height;
  for (const c of layers) { c.width = Math.round(W * DPR); c.height = Math.round(H * DPR); c.getContext('2d').setTransform(DPR, 0, 0, DPR, 0, 0); }
}
// 見える範囲の決め方は core.js の viewSpan。壁紙で画面が何枚か並ぶときは、並び全体の幅を基準の画面の高さで割った値を PC 側から受け取る
let wallAR = 0, setKey = '', setAz = 0;
function frameGeom() {
  const g = geo[state.view], d = state.date, key = `${state.view}|${d.y}-${d.m}-${d.d}`;
  if (key !== setKey) { const st = sunset(d.y, d.m, d.d, VIEWS[state.view]); setAz = st ? st.az : 271; setKey = key; }
  const { azL, azR } = viewSpan(g, wallAR || W / H, setAz), ppd = W / (azR - azL);
  return { g, azL, azR, ppd, y0: H * state.hzRatio, x: az => (az - azL) * ppd };
}
function nowMs() { return jst(state.date.y, state.date.m, state.date.d, state.min); }

function rng(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

// 空は毎回描き、背景（山並み・街・地面）は入力が変わったときだけ描き直す。
// 筆の塗り直しで空は 0.5 秒、背景は 2 秒ほどかかるので、スライダーを動かしている間はまとめて後回しにする
const P = SapporoPaint;
let bgKey = '', bgTimer = 0;
function paintInput(sun, w, f) {
  const g = f.g, h = hz[state.view];
  return {
    W, H, y0: f.y0, ppd: f.ppd, ex: state.ex, azL: f.azL, azR: f.azR, eye: state.eye, sun, pal: P.skyPalette(sun.el, w.cloud),
    cloud: w.cloud, precip: w.precip, kind: w.kind, snowCover: w.snowCover, snowDepth: w.snowDepth, temp: w.temp, minute: state.min, haze: w.haze, profile: h,
    marks: { moiwa: g.moiwa, teine: g.teine, odori: g.odori }, seed: 11, month: state.date.m, date: [state.date.y, state.date.m, state.date.d],
  };
}
function paintSkyLayer(s) {
  const c = $('sky').getContext('2d'); c.clearRect(0, 0, W, H);
  P.paintSky(c, W, H, s);
}
function paintBgLayer(s) {
  // 光の当たり方は太陽の位置で変わるので、0.5°刻みで描き直す
  const key = [W, H, DPR, s.y0, s.ex, s.eye, ridgeRev, s.cloud.toFixed(2), s.precip.toFixed(2), s.kind, s.snowDepth, s.temp, s.month, s.date.join('-'),
    Math.round(s.sun.el * 2), Math.round(s.sun.az * 2)].join('|');
  if (key === bgKey) return;
  const c = $('mtn').getContext('2d'); c.clearRect(0, 0, W, H);
  P.paintBackground(c, W, H, s);
  bgKey = key;
}

function drawVeil(sc, w, f) {
  const c = $('veil').getContext('2d'); c.clearRect(0, 0, W, H);
  if (w.haze < 0.05) return;
  const col = mix(sc.bot, [200, 205, 215], 0.3 * sc.light);
  const gr = c.createLinearGradient(0, f.y0 - H * 0.25, 0, H);
  gr.addColorStop(0, rgb(col, 0)); gr.addColorStop(0.25, rgb(col, 0.75 * w.haze));
  gr.addColorStop(0.55, rgb(col, 0.35 * w.haze)); gr.addColorStop(1, rgb(col, 0.05 * w.haze));
  c.fillStyle = gr; c.fillRect(0, 0, W, H);
}

// 降るものは座標を画面の割合で持つので、窓の大きさが変わっても作り直さない
let parts = [], partKind = '', lastT = 0, curW = null, curSc = null;
function setParticles(w) {
  const n = w.kind === 'none' ? 0 : Math.round((w.kind === 'snow' ? 260 : 200) + w.precip * 900);
  if (partKind === w.kind && parts.length === n) return;
  const r = rng(5); partKind = w.kind;
  parts = Array.from({ length: n }, () => ({ x: r(), y: r(), z: 0.25 + r() * 0.75, ph: r() * 6.3 }));
}
function drawWx(t) {
  const c = $('wx').getContext('2d'); c.clearRect(0, 0, W, H);
  if (!curW || curW.kind === 'none') return;
  const dt = Math.min(0.05, (t - lastT) / 1000 || 0); lastT = t;
  const snow = curW.kind === 'snow', L = curSc.light;
  c.fillStyle = rgb(mix([150, 160, 185], [255, 255, 255], L), 0.85);
  c.strokeStyle = rgb(mix([120, 130, 160], [220, 228, 240], L), 0.55);
  c.lineWidth = 1;
  for (const p of parts) {
    if (state.animate) {
      const vy = snow ? (0.05 + 0.09 * p.z) : (0.9 + 0.8 * p.z);
      p.y += vy * dt; p.x += (curW.windX * (snow ? 0.12 : 0.25) * p.z + (snow ? Math.sin(t / 900 + p.ph) * 0.006 : 0)) * dt;
      if (p.y > 1) { p.y -= 1; p.x = Math.random(); }
      p.x = (p.x + 1) % 1;
    }
    const x = p.x * W, y = p.y * H;
    if (snow) { const s = 0.8 + 2.6 * p.z ** 2; c.fillRect(x, y, s, s); }
    else { c.beginPath(); c.moveTo(x, y); c.lineTo(x + curW.windX * 6 * p.z, y + 14 * p.z); c.stroke(); }
  }
}
function loop(t) { drawWx(t); if (state.animate) requestAnimationFrame(loop); }

function render(opt = {}) {
  if (!W) return;
  const f = frameGeom(), v = VIEWS[state.view];
  const sun = sunPos(nowMs(), v.lat, v.lon), w = weather();
  const s = paintInput(sun, w, f), sc = s.pal;
  clearTimeout(bgTimer);
  if (opt.quick) bgTimer = setTimeout(() => { paintSkyLayer(s); paintBgLayer(s); }, 180);
  else { paintSkyLayer(s); paintBgLayer(s); }
  drawVeil(sc, w, f);
  curW = w; curSc = sc; setParticles(w);
  if (!state.animate) drawWx(lastT);
  drawGuide(f);
  $('clock').textContent = `${state.date.m}月${state.date.d}日 ${fmtMin(state.min)}　太陽の高さ ${sun.el.toFixed(1)}°・方位 ${sun.az.toFixed(0)}°`;
  $('wxline').textContent = wxText(w);
}
// 構図の当たり：遠景（山と空）・中景（都心のビル群）・手前（足元の屋根）の境目
const ZONES = [{ d: 1500, name: '中景：都心のビル群（0.5〜1.5 km より先）' }, { d: 500, name: '手前：足元の屋根（0.5 km まで）' }];
function zoneY(f, d) { return f.y0 + deg(Math.atan(state.eye / d)) * f.ppd; }
function composition(f) {
  const h = hz[state.view];
  let ridge = 0;
  if (h) { let n = 0; for (let a = f.azL; a <= f.azR; a += 1) { ridge += h.at(a); n++; } ridge /= n; }
  const yR = f.y0 - ridge * f.ppd * state.ex, yFar = zoneY(f, 1500), yMid = zoneY(f, 500);
  const pc = (a, b) => Math.round(clamp((Math.min(b, H) - Math.max(a, 0)) / H, 0, 1) * 100);
  return { yR, yFar, yMid, sky: pc(0, yR), mtn: pc(yR, f.y0), far: pc(f.y0, yFar), mid: pc(yFar, yMid), near: pc(yMid, H) };
}
function drawGuide(f) {
  const c = $('guide').getContext('2d'); c.clearRect(0, 0, W, H);
  const cp = composition(f);
  $('compline').textContent = `空 ${cp.sky}%・山 ${cp.mtn}%・遠くの街 ${cp.far}%・中景 ${cp.mid}%・手前 ${cp.near}%（画面の高さに占める割合）`;
  if (!state.guide) return;
  c.font = '13px "Zen Kaku Gothic New",sans-serif'; c.lineWidth = 1;
  const line = (y, label, col) => {
    if (y < 0 || y > H) return;
    c.strokeStyle = col; c.setLineDash([6, 5]); c.beginPath(); c.moveTo(0, y); c.lineTo(W, y); c.stroke(); c.setLineDash([]);
    c.fillStyle = 'rgba(10,12,24,.6)'; const tw = c.measureText(label).width; c.fillRect(22, y - 19, tw + 12, 18);
    c.fillStyle = col; c.fillText(label, 28, y - 5);
  };
  line(f.y0, '地平線：ここから下が街', 'rgba(255,190,130,.95)');
  line(cp.yFar, '1.5 km：ここから下が中景', 'rgba(190,210,255,.9)');
  line(cp.yMid, '0.5 km：ここから下が手前', 'rgba(190,210,255,.9)');
  c.textAlign = 'center';
  for (const [a, lab] of [[f.g.moiwa.az, '藻岩山'], [f.g.odori.az, '都心'], [f.g.teine.az, '手稲山'], [238, '冬至の夕日'], [271, '春分の夕日'], [304, '夏至の夕日']]) {
    const x = f.x(a); c.strokeStyle = 'rgba(255,255,255,.35)'; c.beginPath(); c.moveTo(x, 18); c.lineTo(x, 30); c.stroke();
    c.fillStyle = 'rgba(255,255,255,.85)'; c.fillText(lab, x, 15);
  }
  c.textAlign = 'start';
}

function wxText(w) {
  if (state.wx === 'amedas') {
    if (!amedas) return 'アメダスはまだ読めていないので、晴れとして描いてるよ';
    const a = amedas, sun3 = sunAverage(a);
    const parts = [`アメダス札幌 ${a.label}`, a.temp != null ? `気温 ${a.temp}℃` : '', a.precip1h != null ? `降水 ${a.precip1h}mm/時` : '', a.sun1h != null ? `日照 ${a.sun1h}時間` : '', sun3 != null ? `日照の3時間平均 ${sun3.toFixed(2)}時間` : '', a.wind != null ? `風 ${a.wind}m/s` : '', a.snow != null ? `積雪 ${a.snow}cm` : ''];
    if (state.snowDepth !== null) parts.push(`雪は手動で ${w.snowDepth}cm`);
    else if (a.snow == null && w.snowDepth) parts.push(`積雪は読めないので ${w.snowDepth}cm とみて描いてるよ`);
    return parts.filter(Boolean).join('・');
  }
  return `手動：${({ clear: '晴れ', cloudy: 'くもり', snow: '雪', blizzard: '吹雪', rain: '雨' })[state.wx]}　積雪 ${w.snowDepth ? `${w.snowDepth}cm` : 'なし'}`;
}

// ---- 見比べのパノラマ ----
const PAN = { a0: 205, a1: 314, e0: -1.2, e1: 7 };
function sunTrack(s, v, h) {
  const set = sunset(s.y, s.m, s.d, v), hide = sunHide(s.y, s.m, s.d, v, h);
  const pts = [];
  for (let min = set.min - 75; min <= set.min + 2; min += 2) {
    const p = sunPos(jst(s.y, s.m, s.d, min), v.lat, v.lon);
    if (p.el <= PAN.e1 && p.el >= PAN.e0) pts.push(p);
  }
  return { set, hide, pts };
}
function drawPanorama(k) {
  const svg = $('pan' + k), wpx = svg.clientWidth || 600, hpx = 230, padB = 34, padT = 26;
  const v = VIEWS[k], g = geo[k], h = hz[k];
  const X = a => (a - PAN.a0) / (PAN.a1 - PAN.a0) * wpx;
  const Y = e => padT + (PAN.e1 - e) / (PAN.e1 - PAN.e0) * (hpx - padT - padB);
  let s = `<rect x="${X(g.azL)}" y="0" width="${X(g.azR) - X(g.azL)}" height="${hpx - padB + 4}" class="winr"/>`;
  s += `<line x1="0" x2="${wpx}" y1="${Y(0)}" y2="${Y(0)}" class="zero"/>`;
  if (h) {
    let d = `M0 ${Y(PAN.e0)}`;
    for (let i = 0; i < h.az.length; i++) if (h.az[i] >= PAN.a0 && h.az[i] <= PAN.a1) d += `L${X(h.az[i]).toFixed(1)} ${Y(h.ang[i]).toFixed(1)}`;
    d += `L${wpx} ${Y(PAN.e0)}Z`;
    s += `<path d="${d}" class="ridge"/>`;
  }
  for (let a = 210; a <= 310; a += 10) s += `<text x="${X(a)}" y="${hpx - 8}" class="tick">${a}°</text><line x1="${X(a)}" x2="${X(a)}" y1="${hpx - padB + 4}" y2="${hpx - padB + 10}" class="tk"/>`;
  for (const m of MARKS) {
    const a = g[m.key].az, top = h ? Y(h.at(a)) - 6 : Y(0) - 6;
    s += `<line x1="${X(a)}" x2="${X(a)}" y1="${top}" y2="${top - 10}" class="mk"/><text x="${X(a)}" y="${top - 14}" class="mkt">${esc(m.name.replace('（大通）', ''))}</text>`;
  }
  for (const se of SEASONS) {
    const tr = sunTrack(se, v, h);
    if (tr.pts.length > 1) s += `<polyline points="${tr.pts.map(p => `${X(p.az).toFixed(1)},${Y(p.el).toFixed(1)}`).join(' ')}" class="trk"/>`;
    if (tr.hide) {
      const hx = X(tr.hide.az), hy = Y(Math.max(tr.hide.ang, PAN.e0));
      s += `<circle cx="${hx}" cy="${hy}" r="5" class="sun"/><text x="${hx}" y="${Y(PAN.e1) - 8}" class="snt">${se.name} ${fmtMin(tr.hide.min)}</text>`;
    }
  }
  svg.setAttribute('viewBox', `0 0 ${wpx} ${hpx}`); svg.setAttribute('height', hpx);
  svg.innerHTML = s;
  const exg = ((hpx - padT - padB) / (PAN.e1 - PAN.e0)) / (wpx / (PAN.a1 - PAN.a0));
  $('exg').textContent = exg.toFixed(1);
}

function fillTable() {
  const rows = [];
  const cell = (k, fn) => { try { return fn(k); } catch (e) { return '—'; } };
  const pair = fn => ['B'].map(k => `<td>${cell(k, fn)}</td>`).join('');
  const ad = o => `${o.az.toFixed(1)}°・${(o.d / 1000).toFixed(1)} km`;
  rows.push(['藻岩山の方角・距離', pair(k => ad(geo[k].moiwa))]);
  rows.push(['手稲山の方角・距離', pair(k => ad(geo[k].teine))]);
  rows.push(['都心（大通）', pair(k => ad(geo[k].odori))]);
  rows.push(['藻岩山から夏至の夕日まで', pair(k => `${(304 - geo[k].moiwa.az).toFixed(0)}°`)]);
  for (const se of SEASONS) rows.push([`${se.name}：山に隠れる（暦の日の入り）`, pair(k => {
    const v = VIEWS[k], set = sunset(se.y, se.m, se.d, v), hd = hz[k] ? sunHide(se.y, se.m, se.d, v, hz[k]) : null;
    return hd ? `<b>${fmtMin(hd.min)}</b>（${fmtMin(set.min)}）` : `—（${fmtMin(set.min)}）`;
  })]);
  rows.push(['稜線の高さ 藻岩山／手稲山', pair(k => hz[k] ? `${hz[k].at(geo[k].moiwa.az).toFixed(1)}°／${hz[k].at(geo[k].teine.az).toFixed(1)}°` : '—')]);
  rows.push(['視点の地面の標高', pair(k => hz[k] ? `${hz[k].ground.toFixed(0)} m` : '—')]);
  rows.push(['近くの高い建物（未確認）', '<td>北6東2 に 30 階建て（2025 年完成の分譲）。高さ 100 m 前後と見て、目の高さの初期値を 100 m にしている</td>']);
  $('tbl').innerHTML = `<thead><tr><th></th><th>B 創成川イースト</th></tr></thead><tbody>${rows.map(([a, b]) => `<tr><td>${a}</td>${b}</tr>`).join('')}</tbody>`;
}

// ---- データの読み込み ----
async function loadTile(t) {
  const r = await fetch(`${GSI}${t.z}/${t.x}/${t.y}.png`);
  if (r.status === 404) return new Float32Array(65536);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const bm = await createImageBitmap(await r.blob());
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 256;
  const cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(bm, 0, 0);
  return decodeDemPng(cx.getImageData(0, 0, 256, 256).data);
}
async function loadDem() {
  const list = tilesFor([VIEWS.B], DEM_Z, HZ_A0, HZ_A1, HZ_D), tiles = new Map();
  let done = 0, fail = 0;
  const q = list.slice();
  const work = async () => { while (q.length) { const t = q.shift(); try { tiles.set(t.x + '/' + t.y, await loadTile(t)); } catch (e) { fail++; } done++; $('demst').textContent = `国土地理院の標高タイルを読み込み中 ${done}/${list.length}`; } };
  await Promise.all(Array.from({ length: 6 }, work));
  if (fail === list.length) throw new Error('all failed');
  dem = makeDem(DEM_Z, tiles);
  computeHorizons();
  $('demst').textContent = `稜線：国土地理院の標高タイル ${tiles.size} 枚（ズーム ${DEM_Z}）から計算${fail ? `、${fail} 枚は取れず` : ''}`;
}
function computeHorizons() {
  if (!dem) { hz.B = ridgeFromSamples(RIDGE0, state.eye); ridgeRev++; drawPanorama('B'); fillTable(); render(); return; }
  ridgeRev++;
  for (const k of ['B']) hz[k] = horizon(dem, VIEWS[k], state.eye, { azMin: HZ_A0, azMax: HZ_A1, step: 0.25, dMax: HZ_D });
  drawPanorama('B'); fillTable(); render();
}
// アメダスの時刻の見出し（YYYYMMDDHHMM…、日本時間）→ UTC ミリ秒
const keyMs = k => jst(+k.slice(0, 4), +k.slice(4, 6), +k.slice(6, 8), +k.slice(8, 10) * 60 + +k.slice(10, 12));
// 最新の時刻から1時間ずつさかのぼった3つの1時間日照
const sunHoursFrom = (lastMs, vals) => vals.map((v, i) => ({ ms: lastMs - i * 3600000, v }));
async function loadAmedas() {
  const lt = (await (await fetch(JMA + 'latest_time.txt')).text()).trim();
  const m = lt.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) throw new Error('time');
  // ファイルは3時間ごとに区切られていて、2時間前の日照は一つ前のファイルにあることがあるので、それも読む
  const p2 = n => String(n).padStart(2, '0');
  const blk = Date.UTC(+m[1], +m[2] - 1, +m[3], Math.floor(+m[4] / 3) * 3);
  const file = t => { const d = new Date(t); return `${JMA}point/${STATION}/${d.getUTCFullYear()}${p2(d.getUTCMonth() + 1)}${p2(d.getUTCDate())}_${p2(d.getUTCHours())}.json`; };
  const [prev, cur] = await Promise.all([
    fetch(file(blk - 3 * 3600000)).then(r => r.ok ? r.json() : {}).catch(() => ({})),
    fetch(file(blk)).then(r => r.json()),
  ]);
  const js = { ...prev, ...cur };
  const keys = Object.keys(js).sort(), key = keys[keys.length - 1], last = js[key];
  const val = (e, f) => (e && e[f] && typeof e[f][0] === 'number') ? e[f][0] : null;
  const byMs = new Map(keys.map(k => [keyMs(k), js[k]])), lastMs = keyMs(key);
  amedas = { label: `${+key.slice(4, 6)}/${+key.slice(6, 8)} ${key.slice(8, 10)}:${key.slice(10, 12)}`, temp: val(last, 'temp'), precip1h: val(last, 'precipitation1h'), sun1h: val(last, 'sun1h'), wind: val(last, 'wind'), windDir: val(last, 'windDirection'), snow: val(last, 'snow'),
    sunHours: sunHoursFrom(lastMs, [0, 1, 2].map(i => val(byMs.get(lastMs - i * 3600000), 'sun1h'))) };
  $('amst').textContent = `天気：アメダス札幌（${STATION}）${amedas.label} の値`;
  render();
}

// ---- 操作 ----
function seg(id, key, onSet) {
  const el = $(id);
  el.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    for (const x of el.querySelectorAll('button')) x.setAttribute('aria-pressed', x === b);
    onSet(b.dataset.v);
  });
}
seg('cSeg', 'comp', v => { state.hzRatio = +v / 100; $('hzr').value = v; render(); });
seg('dSeg', 'date', v => {
  state.datePreset = v;
  if (v === 'today') { const t = todayJst(); state.date = { y: t.y, m: t.m, d: t.d }; }
  else { const s = SEASONS.find(x => x.key === v); state.date = { y: s.y, m: s.m, d: s.d }; }
  if (v !== 'today') { state.follow = false; const st = sunset(state.date.y, state.date.m, state.date.d, VIEWS[state.view]); state.min = st.min - 30; $('tm').value = state.min; }
  render();
});
seg('wSeg', 'wx', v => { state.wx = v; render(); });
seg('sSeg', 'snow', v => { state.snowDepth = v === 'auto' ? null : +v; render(); });
$('tm').addEventListener('input', e => { state.min = +e.target.value; state.follow = false; render({ quick: true }); });
$('tm').addEventListener('change', () => render());
$('now').addEventListener('click', () => {
  const t = todayJst(); state.date = { y: t.y, m: t.m, d: t.d }; state.min = t.min; state.follow = true; $('tm').value = t.min;
  for (const x of $('dSeg').querySelectorAll('button')) x.setAttribute('aria-pressed', x.dataset.v === 'today');
  render();
});
$('anim').addEventListener('change', e => { state.animate = e.target.checked; if (state.animate) { lastT = performance.now(); requestAnimationFrame(loop); } else render(); });
$('gd').addEventListener('change', e => { state.guide = e.target.checked; render(); });
$('dual').addEventListener('change', e => $('win').classList.toggle('dual', e.target.checked));
$('ex').addEventListener('input', e => { state.ex = +e.target.value; $('exv').textContent = state.ex.toFixed(1); render({ quick: true }); });
$('hzr').addEventListener('input', e => { state.hzRatio = +e.target.value / 100; for (const x of $('cSeg').querySelectorAll('button')) x.setAttribute('aria-pressed', x.dataset.v === e.target.value); render({ quick: true }); });
let eyeT = 0;
$('eye').addEventListener('input', e => { state.eye = +e.target.value; $('eyev').textContent = state.eye; clearTimeout(eyeT); eyeT = setTimeout(computeHorizons, 250); render({ quick: true }); });

// 壁紙モード（?wall=1）：PC のスクリプトが画面写真を撮るためのもの。
// 撮影はページの読み込みが終わった瞬間なので、ネットに取りに行かず、天気はスクリプトが取ってきた値を URL で受け取り、読み込み中に描き切る
const QS = new URLSearchParams(location.search);
if (QS.has('wall')) {
  const num = k => { const v = QS.get(k); return v === null || v === '' || !isFinite(+v) ? null : +v; };
  if (QS.has('lb')) {
    const ot = QS.get('ot') || '';
    amedas = { label: QS.get('lb'), temp: num('t'), precip1h: num('p'), sun1h: num('s'), wind: num('w'), windDir: num('wd'), snow: num('sn'),
      sunHours: /^\d{12}$/.test(ot) ? sunHoursFrom(keyMs(ot), [num('s'), num('s2'), num('s3')]) : [] };
  }
  if (PRESETS[QS.get('wx')]) state.wx = QS.get('wx');
  const ar = num('ar'), hzq = num('hz');
  if (ar > 0.5 && ar < 10) wallAR = ar;
  if (hzq > 0.02 && hzq < 0.98) state.hzRatio = hzq;
  const at = (QS.get('at') || '').match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  if (at) { state.date = { y: +at[1], m: +at[2], d: +at[3] }; state.min = +at[4] * 60 + +at[5]; }
  state.animate = false;
  sizeLayers(); render();
} else {
  const ro = new ResizeObserver(() => { sizeLayers(); bgKey = ''; render({ quick: true }); drawPanorama('B'); });
  ro.observe($('win')); ro.observe($('panB'));

  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { state.animate = false; $('anim').checked = false; }
  $('tm').value = state.min;
  fillTable();
  sizeLayers(); render(); drawPanorama('B');
  if (state.animate) requestAnimationFrame(loop);
  setInterval(() => { if (state.follow) { const t = todayJst(); state.min = t.min; $('tm').value = t.min; render(); } }, 60000);
  loadDem().catch(() => { $('demst').textContent = '稜線：このページからは国土地理院の標高タイルに届かなかったので、AWS の地形タイルの標高から先に計算しておいた稜線で描いているよ。PC にダウンロードした HTML を開くと国土地理院のタイルで描き直す'; $('demst').classList.add('warn'); });
  const amLoad = () => loadAmedas().catch(() => { $('amst').textContent = '天気：このページからはアメダスに届かなかった。手動の天気で試してね'; $('amst').classList.add('warn'); });
  amLoad(); setInterval(amLoad, 15 * 60000);
}
