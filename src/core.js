// 地理・太陽・稜線の計算。DOM に触らないので node でも試せる。
const R_EARTH = 6371000;
const REFRACT_K = 0.13; // 地上の光の屈折係数。遠くの山がわずかに持ち上がって見える分

const VIEWS = {
  B: { key: 'B', name: '創成川イースト', lat: 43.0610, lon: 141.3650 },
};
const MARKS = [
  { key: 'moiwa', name: '藻岩山', lat: 43.0224, lon: 141.3223 },
  { key: 'teine', name: '手稲山', lat: 43.0766, lon: 141.1932 },
  { key: 'odori', name: '都心（大通）', lat: 43.0601, lon: 141.3480 },
];

const rad = d => d * Math.PI / 180, deg = r => r * 180 / Math.PI;

function inverse(a, b) {
  const la1 = rad(a.lat), la2 = rad(b.lat), dl = rad(b.lon - a.lon);
  const y = Math.sin(dl) * Math.cos(la2);
  const x = Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(dl);
  const az = (deg(Math.atan2(y, x)) + 360) % 360;
  const h = Math.sin((la2 - la1) / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dl / 2) ** 2;
  return { az, d: 2 * R_EARTH * Math.asin(Math.sqrt(h)) };
}

function destination(p, az, d) {
  const la1 = rad(p.lat), lo1 = rad(p.lon), t = rad(az), s = d / R_EARTH;
  const la2 = Math.asin(Math.sin(la1) * Math.cos(s) + Math.cos(la1) * Math.sin(s) * Math.cos(t));
  const lo2 = lo1 + Math.atan2(Math.sin(t) * Math.sin(s) * Math.cos(la1), Math.cos(s) - Math.sin(la1) * Math.sin(la2));
  return { lat: deg(la2), lon: deg(lo2) };
}

// ---- 太陽（NOAA の式）----
// ms: UTC ミリ秒。返す el は大気差を足した見かけの高度
function sunPos(ms, lat, lon) {
  const jd = ms / 86400000 + 2440587.5;
  const T = (jd - 2451545) / 36525;
  const L0 = (280.46646 + T * (36000.76983 + T * 0.0003032)) % 360;
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  const Mr = rad(M);
  const C = Math.sin(Mr) * (1.914602 - T * (0.004817 + 0.000014 * T)) + Math.sin(2 * Mr) * (0.019993 - 0.000101 * T) + Math.sin(3 * Mr) * 0.000289;
  const om = 125.04 - 1934.136 * T;
  const lam = L0 + C - 0.00569 - 0.00478 * Math.sin(rad(om));
  const eps0 = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
  const eps = eps0 + 0.00256 * Math.cos(rad(om));
  const dec = Math.asin(Math.sin(rad(eps)) * Math.sin(rad(lam)));
  const yv = Math.tan(rad(eps / 2)) ** 2, L0r = rad(L0);
  const eot = 4 * deg(yv * Math.sin(2 * L0r) - 2 * e * Math.sin(Mr) + 4 * e * yv * Math.sin(Mr) * Math.cos(2 * L0r) - 0.5 * yv * yv * Math.sin(4 * L0r) - 1.25 * e * e * Math.sin(2 * Mr));
  const utcMin = ((ms / 60000) % 1440 + 1440) % 1440;
  const tst = ((utcMin + eot + 4 * lon) % 1440 + 1440) % 1440;
  const ha = rad(tst / 4 - 180), la = rad(lat);
  const cz = Math.min(1, Math.max(-1, Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(ha)));
  const el = 90 - deg(Math.acos(cz));
  const az = (deg(Math.atan2(Math.sin(ha), Math.cos(ha) * Math.sin(la) - Math.tan(dec) * Math.cos(la))) + 180 + 360) % 360;
  // 大気差（Bennett の近似）
  const refr = el > -2 ? 1.02 / Math.tan(rad(el + 10.3 / (el + 5.11))) / 60 : 0;
  return { az, el: el + refr, trueEl: el };
}

// 日本時間の年月日・分 → UTC ミリ秒
const jst = (y, m, d, min = 0) => Date.UTC(y, m - 1, d) - 9 * 3600000 + min * 60000;
const fmtMin = m => `${Math.floor(m / 60)}:${String(Math.round(m % 60)).padStart(2, '0')}`;

function todayJst() {
  const t = new Date(Date.now() + 9 * 3600000);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), min: t.getUTCHours() * 60 + t.getUTCMinutes() };
}

// 暦の日の入り（太陽の上端が水平線に）
function sunset(y, m, d, p) {
  for (let min = 13 * 60; min < 21 * 60; min++) {
    const s = sunPos(jst(y, m, d, min), p.lat, p.lon);
    if (s.trueEl < -0.833) return { min, az: s.az };
  }
  return null;
}

// 太陽が稜線に隠れる時刻（太陽の中心が稜線の高さを下回る時）
function sunHide(y, m, d, p, hz) {
  for (let min = 12 * 60 * 2; min < 21 * 60 * 2; min++) {
    const s = sunPos(jst(y, m, d, min / 2), p.lat, p.lon);
    if (s.az < 180) continue;
    const h = hz ? hz.at(s.az) : -0.1;
    if (s.el < h) {
      const set = sunset(y, m, d, p);
      // 稜線が水平線より低い方角では、暦の日の入りのほうが先に来る
      return set && set.min < min / 2 ? { min: set.min, az: set.az, ang: Math.min(h, 0) } : { min: min / 2, az: s.az, ang: h };
    }
  }
  return null;
}

// ---- 標高タイル（国土地理院 dem_png）----
const lonToX = (lon, z) => (lon + 180) / 360 * 2 ** z;
const latToY = (lat, z) => { const s = Math.sin(rad(lat)); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 2 ** z; };

// RGBA 配列 → 標高（m）。2^23 は欠測、海は NaN
function decodeDemPng(px) {
  const out = new Float32Array(256 * 256);
  for (let i = 0; i < out.length; i++) {
    const v = px[i * 4] * 65536 + px[i * 4 + 1] * 256 + px[i * 4 + 2];
    out[i] = v === 8388608 ? NaN : (v < 8388608 ? v : v - 16777216) * 0.01;
  }
  return out;
}

function tilesFor(views, z, azMin, azMax, dMax) {
  let la0 = 90, la1 = -90, lo0 = 180, lo1 = -180;
  for (const v of views) for (let az = azMin; az <= azMax; az += 5) for (const d of [0, dMax * 0.5, dMax]) {
    const q = destination(v, az, d);
    la0 = Math.min(la0, q.lat); la1 = Math.max(la1, q.lat); lo0 = Math.min(lo0, q.lon); lo1 = Math.max(lo1, q.lon);
  }
  const x0 = Math.floor(lonToX(lo0, z)), x1 = Math.floor(lonToX(lo1, z));
  const y0 = Math.floor(latToY(la1, z)), y1 = Math.floor(latToY(la0, z));
  const list = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) list.push({ z, x, y });
  return list;
}

// tiles: Map "x/y" → Float32Array
function makeDem(z, tiles) {
  const px = (x, y) => {
    const tx = Math.floor(x / 256), ty = Math.floor(y / 256);
    const t = tiles.get(tx + '/' + ty);
    if (!t) return NaN;
    return t[(y - ty * 256) * 256 + (x - tx * 256)];
  };
  return {
    get(lat, lon) {
      const fx = lonToX(lon, z) * 256 - 0.5, fy = latToY(lat, z) * 256 - 0.5;
      const x = Math.floor(fx), y = Math.floor(fy), u = fx - x, v = fy - y;
      const a = [px(x, y), px(x + 1, y), px(x, y + 1), px(x + 1, y + 1)].map(h => Number.isNaN(h) ? 0 : h);
      return (a[0] * (1 - u) + a[1] * u) * (1 - v) + (a[2] * (1 - u) + a[3] * u) * v;
    },
  };
}

// 視点から各方位の稜線の見かけの高さ（度）を出す。建物は入らない（地表の標高だけ）
function horizon(dem, view, eyeAboveGround, opt = {}) {
  const { azMin = 200, azMax = 316, step = 0.25, dMax = 30000 } = opt;
  const ground = dem.get(view.lat, view.lon);
  const eye = ground + eyeAboveGround;
  const az = [], ang = [], dist = [], elev = [];
  for (let a = azMin; a <= azMax + 1e-9; a += step) {
    let best = -90, bd = 0, bh = 0;
    for (let d = 300; d <= dMax; d += d < 3000 ? 25 : d < 10000 ? 40 : 80) {
      const q = destination(view, a, d);
      const h = dem.get(q.lat, q.lon);
      const drop = d * d / (2 * R_EARTH) * (1 - REFRACT_K);
      const t = deg(Math.atan2(h - drop - eye, d));
      if (t > best) { best = t; bd = d; bh = h; }
    }
    az.push(a); ang.push(best); dist.push(bd); elev.push(bh);
  }
  return profileOf(az, ang, dist, elev, step, azMin, ground, eye);
}
function profileOf(az, ang, dist, elev, step, azMin, ground, eye) {
  return {
    ground, eye, az, ang, dist, elev, step, azMin,
    at(a) {
      const f = (a - azMin) / step, i = Math.floor(f);
      if (i < 0) return ang[0];
      if (i >= ang.length - 1) return ang[ang.length - 1];
      return ang[i] + (ang[i + 1] - ang[i]) * (f - i);
    },
    distAt(a) { const i = Math.round((a - azMin) / step); return dist[Math.max(0, Math.min(dist.length - 1, i))]; },
  };
}
// 稜線の点（標高と距離）を保存しておき、目の高さが変わったら角度だけ計算し直す。
// 最も高く見える点は目の高さで少し入れ替わるが、数十 m の違いでは無視できる
function ridgeFromSamples(r, eyeAboveGround) {
  const eye = r.ground + eyeAboveGround, az = [], ang = [];
  for (let i = 0; i < r.elev.length; i++) {
    const d = r.dist[i], drop = d * d / (2 * R_EARTH) * (1 - REFRACT_K);
    az.push(r.azMin + i * r.step); ang.push(deg(Math.atan2(r.elev[i] - drop - eye, d)));
  }
  return profileOf(az, ang, r.dist, r.elev, r.step, r.azMin, r.ground, eye);
}

// 絵の横幅に入れる方角の範囲。base は 16:9 の一画面で見せる範囲、ar は絵の幅を高さ（壁紙では基準の画面の高さ）で割った値、
// sunsetAz はその日の日の入りの方角
function viewSpan(base, ar, sunsetAz) {
  const w = base.azR - base.azL, r = ar / (16 / 9);
  // 16:9 より横長なら、縮尺を一画面に近く保ったまま左（南の山並み）へ広げる。
  // 右端は夏至の夕日の少し先で止める。そこから北は石狩平野で、平らな地平線しかない
  if (r >= 0.98) { const A = r <= 1.02 ? w : Math.min(175, w + (r - 1) * 65); return { azL: base.azR - A, azR: base.azR }; }
  // 幅の狭い画面（縦置き・4:3 など）は、縦に見える角度を一画面と同じにして、一画面の範囲からその日の夕日の方角を真ん中に含むところを切り出す
  const A = w * r, azR = Math.min(base.azR, Math.max(base.azL + A, sunsetAz + A / 2));
  return { azL: azR - A, azR };
}

// 季節の目印の日
const SEASONS = [
  { key: 'winter', name: '冬至', y: 2026, m: 12, d: 22 },
  { key: 'equinox', name: '春分', y: 2027, m: 3, d: 21 },
  { key: 'summer', name: '夏至', y: 2027, m: 6, d: 21 },
];

if (typeof module !== 'undefined') module.exports = { ridgeFromSamples, profileOf, viewSpan, VIEWS, MARKS, inverse, destination, sunPos, jst, sunset, sunHide, decodeDemPng, tilesFor, makeDem, horizon, SEASONS, fmtMin, lonToX, latToY };
