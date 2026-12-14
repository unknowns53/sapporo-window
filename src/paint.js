// 札幌の窓: 空と背景（山・街・地面）を Canvas 2D で下絵として描き、筆で塗り直して絵にする。
// Node(@napi-rs/canvas) とブラウザで同じ絵になるよう、塗り直しは画素の配列の上だけで行う
(function (root) {
  'use strict';
  const RAD = Math.PI / 180;
  const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
  const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const rgb = (c, a = 1) => `rgba(${clamp(Math.round(c[0]), 0, 255)},${clamp(Math.round(c[1]), 0, 255)},${clamp(Math.round(c[2]), 0, 255)},${a})`;
  function ramp(keys, x) {
    if (x <= keys[0][0]) return keys[0][1];
    for (let i = 1; i < keys.length; i++) if (x <= keys[i][0]) return mix(keys[i - 1][1], keys[i][1], (x - keys[i - 1][0]) / (keys[i][0] - keys[i - 1][0]));
    return keys[keys.length - 1][1];
  }
  function rng(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const hash = (i, j, seed) => { let h = Math.imul(i | 0, 374761393) ^ Math.imul(j | 0, 668265263) ^ Math.imul(seed | 0, 2246822519); h = Math.imul(h ^ (h >>> 13), 1274126177); return (h ^ (h >>> 16)) >>> 0; };

  // ---------- 空の色 ----------
  const SKY_TOP = [[-18, [5, 8, 24]], [-10, [10, 16, 48]], [-6, [20, 34, 88]], [-3, [40, 62, 130]], [0, [62, 96, 168]], [4, [74, 122, 194]], [12, [92, 142, 206]], [40, [82, 136, 208]]];
  const SKY_BOT = [[-18, [26, 26, 50]], [-10, [48, 50, 96]], [-6, [118, 106, 146]], [-3, [232, 142, 108]], [0, [252, 172, 100]], [4, [246, 208, 154]], [12, [204, 218, 230]], [40, [198, 216, 232]]];
  // 雪雲は夜でも街明かりを受けて赤みのある明るい灰色になる
  const OV_TOP = [[-18, [50, 44, 54]], [-6, [50, 52, 70]], [0, [92, 98, 112]], [10, [126, 134, 146]], [40, [140, 148, 160]]];
  const OV_BOT = [[-18, [114, 90, 82]], [-6, [86, 80, 96]], [0, [150, 146, 152]], [10, [190, 194, 200]], [40, [206, 211, 216]]];
  const overcast = cloud => smooth(0.2, 0.9, cloud);
  function skyPalette(sunEl, cloud) {
    const c = overcast(cloud || 0);
    return {
      top: mix(ramp(SKY_TOP, sunEl), ramp(OV_TOP, sunEl), c),
      bot: mix(ramp(SKY_BOT, sunEl), ramp(OV_BOT, sunEl), c),
      light: smooth(-7, 10, sunEl) * (1 - 0.3 * c),
    };
  }
  const glowAmt = s => smooth(-10, -2, s.sun.el) * (1 - smooth(5, 16, s.sun.el)) * (1 - 0.9 * overcast(s.cloud));
  const GLOW = [[-10, [226, 96, 80]], [-3, [255, 128, 70]], [1, [255, 168, 84]], [6, [255, 214, 150]]];
  // 地平線の空の色。背景の霞はここへ溶かすので、空と同じ式を使う
  function horizonColor(s, az) {
    const d = (az - s.sun.az) / 30, g = glowAmt(s) * Math.exp(-d * d);
    const c = mix(s.pal.bot, ramp(GLOW, s.sun.el), 0.6 * g);
    const tw = smooth(-9, -3, s.sun.el) * (1 - smooth(1, 7, s.sun.el)) * (1 - overcast(s.cloud));
    return mix(c, [104, 106, 158], 0.26 * tw * smooth(25, 70, Math.abs(az - s.sun.az)));
  }
  function ridgeAt(s, az) {
    const p = s.profile, f = clamp((az - p.azMin) / p.step, 0, p.az.length - 1), i = Math.min(p.az.length - 2, Math.floor(f)), t = f - i;
    return { ang: lerp(p.ang[i], p.ang[i + 1], t), dist: Math.min(p.dist[i], p.dist[i + 1]) };
  }
  function puff(ctx, x, y, rx, ry, col, a, hard = 0.55) {
    ctx.save(); ctx.translate(x, y); ctx.scale(1, ry / rx);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
    g.addColorStop(0, rgb(col, a)); g.addColorStop(hard, rgb(col, a * (hard > 0.6 ? 0.85 : 0.55))); g.addColorStop(1, rgb(col, 0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, rx, 0, 7); ctx.fill(); ctx.restore();
  }

  function baseSky(ctx, W, H, s) {
    const el = s.sun.el, c = overcast(s.cloud), y0 = s.y0, pal = s.pal;
    const xs = (s.sun.az - s.azL) * s.ppd, ys = y0 - el * s.ppd;
    const g = ctx.createLinearGradient(0, 0, 0, y0 + 10);
    g.addColorStop(0, rgb(pal.top)); g.addColorStop(0.45, rgb(mix(pal.top, pal.bot, 0.3)));
    g.addColorStop(0.8, rgb(mix(pal.top, pal.bot, 0.72))); g.addColorStop(1, rgb(pal.bot));
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

    const tw = smooth(-9, -3, el) * (1 - smooth(1, 7, el)) * (1 - c);
    if (tw > 0.01) { // 太陽と反対側は紫がかる
      const far = xs < W / 2 ? W : 0, gh = ctx.createLinearGradient(xs, 0, far, 0);
      gh.addColorStop(0, 'rgba(96,100,158,0)'); gh.addColorStop(0.35, 'rgba(96,100,158,0)'); gh.addColorStop(1, `rgba(96,100,158,${0.22 * tw})`);
      ctx.fillStyle = gh; ctx.fillRect(0, 0, W, y0 + 10);
    }
    const ga = glowAmt(s);
    if (ga > 0.01) {
      const gc = ramp(GLOW, el), gy = Math.min(ys, y0) + 4;
      puff(ctx, xs, gy, wu(s) * 0.75, y0 * 0.5, gc, 0.55 * ga);
      puff(ctx, xs, gy, wu(s) * 0.36, y0 * 0.22, mix(gc, [255, 226, 160], 0.5), 0.6 * ga);
      puff(ctx, xs, Math.min(ys, y0 + 6), wu(s) * 0.12, y0 * 0.12, [255, 240, 200], 0.6 * ga * smooth(-6, 0, el));
    }
    const dayK = smooth(4, 14, el) * (1 - c);
    if (dayK > 0.01) { // 昼の空: 地平に向かって白っぽく暖かい霞の帯、陽の側は明るく、反対側の高みだけ深い青
      const far = xs < W / 2 ? W : 0, gs = ctx.createLinearGradient(xs, 0, far, 0), deep = mix(pal.top, [40, 84, 170], 0.5);
      gs.addColorStop(0, rgb([255, 252, 244], 0.16 * dayK)); gs.addColorStop(0.5, rgb([255, 252, 244], 0)); gs.addColorStop(0.55, rgb(deep, 0)); gs.addColorStop(1, rgb(deep, 0.2 * dayK));
      ctx.fillStyle = gs; ctx.fillRect(0, 0, W, y0 + 10);
      const hc = mix(pal.bot, [238, 230, 216], 0.55), gh = ctx.createLinearGradient(0, y0 - 300, 0, y0 + 10);
      gh.addColorStop(0, rgb(hc, 0)); gh.addColorStop(0.5, rgb(hc, 0.14 * dayK)); gh.addColorStop(0.82, rgb(hc, 0.45 * dayK)); gh.addColorStop(1, rgb(hc, 0.62 * dayK));
      ctx.fillStyle = gh; ctx.fillRect(0, y0 - 300, W, 310);
    }
    if (el > 6 && c < 0.9) { puff(ctx, xs, ys, wu(s) * 0.5, wu(s) * 0.5, [255, 255, 255], 0.22 * (1 - c)); puff(ctx, xs, ys, wu(s) * 0.2, wu(s) * 0.2, [255, 250, 236], 0.2 * (1 - c)); }

    const starA = smooth(-5, -12, el) * (1 - c);
    if (starA > 0.02) {
      const r = rng(hash(7, 3, s.seed));
      for (let i = 0; i < 520; i++) {
        const x = r() * W, y = r() * r() * y0 * 0.95, m = r(), a = starA * (0.25 + 0.75 * m * m) * (1 - smooth(0.55, 1, y / y0)), z = m > 0.93 ? 1.8 : 1.1;
        ctx.fillStyle = rgb(mix([190, 205, 255], [255, 236, 214], r()), a); ctx.fillRect(x, y, z, z);
      }
    }
    paintClouds(ctx, W, s, xs);

    sunDisc(ctx, s, false);
  }

  // 太陽の円盤。soft のときは塗り直した空の上に、縁の溶けた光として置く（筆で崩れて消えるのを補う）
  function sunDisc(ctx, s, soft) {
    const el = s.sun.el, y0 = s.y0, W = s.W, xs = (s.sun.az - s.azL) * s.ppd, ys = y0 - el * s.ppd;
    const discA = smooth(-1.6, -0.6, el) * (1 - smooth(0.35, 0.75, s.cloud));
    if (!(discA > 0.01 && xs > -60 && xs < W + 60 && ys > -60)) return;
    // 稜線より下は山に隠れる。背景は別レイヤなので空の側で切っておく
    const p = s.profile;
    ctx.save(); ctx.beginPath(); ctx.moveTo(-10, -100);
    for (let i = 0; i < p.az.length; i++) ctx.lineTo((p.az[i] - s.azL) * s.ppd, y0 - Math.max(p.ang[i], 0) * s.ppd * s.ex);
    ctx.lineTo(W + 10, -100); ctx.closePath(); ctx.clip();
    const sc = ramp([[-1, [255, 120, 70]], [2, [255, 190, 110]], [8, [255, 244, 214]], [20, [255, 255, 246]]], el), r = 0.6 * s.ppd;
    if (soft) {
      puff(ctx, xs, ys, r * 3.2, r * 3.2, mix(sc, [255, 255, 255], 0.5), 0.4 * discA);
      puff(ctx, xs, ys, r * 1.25, r * 1.25, mix(sc, [255, 255, 255], 0.75), 0.8 * discA, 0.72);
    } else {
      puff(ctx, xs, ys, r * 4, r * 4, mix(sc, [255, 255, 255], 0.5), 0.85 * discA);
      ctx.fillStyle = rgb(mix(sc, [255, 255, 255], 0.75), discA); ctx.beginPath(); ctx.arc(xs, ys, r, 0, 7); ctx.fill();
    }
    ctx.restore();
  }

  const CLOUD_BODY = [[-18, [24, 26, 42]], [-6, [56, 60, 102]], [-2, [104, 84, 120]], [2, [158, 126, 146]], [8, [206, 202, 212]], [20, [232, 237, 244]]];
  // 一画面（16:9）の幅に当たる長さ。横長の二画面でも、光のにじみは同じ角度に広がる
  const wu = s => 95 * s.ppd;
  const CLOUD_LIT = [[-18, [62, 52, 58]], [-6, [156, 110, 138]], [-2, [255, 138, 104]], [2, [255, 190, 124]], [8, [255, 240, 216]], [20, [255, 255, 255]]];
  const CLOUD_SHADE = [[-18, [12, 14, 28]], [-6, [36, 40, 78]], [-2, [70, 62, 100]], [2, [112, 98, 128]], [8, [150, 160, 182]], [20, [168, 182, 204]]];
  function paintClouds(ctx, W, s, xs) {
    // 陽の低い空（夕焼けの帯の雲）と昼の空（遠近のある雲）は作り方が違う。境目で入れ替わらないよう、高さで重ねて移す
    const wD = smooth(5, 9, s.sun.el);
    if (wD < 0.999) { ctx.save(); ctx.globalAlpha = 1 - wD; paintCloudsLow(ctx, W, s, xs); ctx.restore(); }
    if (wD > 0.001) { ctx.save(); ctx.globalAlpha = wD; paintCloudsDay(ctx, W, s); ctx.restore(); }
  }

  // ---------- 昼の雲 ----------
  // 雲を地図の上（km）に置き、雲底の高さから見上げる角度に直して描く。遠い雲ほど小さく平たく、地平へ寄り集まるのはこの投影から自然に出る
  const dayKey = s => { const d = s.date; return hash(d ? d[0] * 512 + d[1] * 32 + d[2] : (s.month || 0), d ? 91 : 90, s.seed); };
  function skyRecipe(s) {
    const key = dayKey(s), q = n => (hash(key, n, 7) & 4095) / 4095, m = s.month || 6, winter = m === 12 || m <= 3, summer = m >= 6 && m <= 8;
    const rc = { key, winter, summer };
    if (winter) { rc.cu = 0.1 + 0.15 * q(1); rc.sc = 0.9 + 0.4 * q(2); rc.ci = q(3) < 0.5 ? 0.25 + 0.5 * q(4) : 0; rc.tw = 0; rc.wind = 285 + 40 * q(7); rc.vert = 0.6; rc.hb = 0.95; }
    else if (summer) { rc.cu = 0.8 + 0.4 * q(1); rc.sc = q(2) < 0.3 ? 0.4 * q(5) : 0; rc.ci = q(3) < 0.6 ? 0.3 + 0.6 * q(4) : 0; rc.tw = q(6) < 0.5 ? 1 : 0; rc.wind = 170 + 160 * q(7); rc.vert = 0.85 + 0.4 * q(8); rc.hb = 1.25; }
    else { rc.cu = 0.25 + 0.55 * q(1); rc.sc = q(2) < 0.6 ? 0.3 + 0.6 * q(5) : 0; rc.ci = q(3) < 0.8 ? 0.4 + 0.6 * q(4) : 0.15; rc.tw = 0; rc.wind = 200 + 130 * q(7); rc.vert = 0.6 + 0.4 * q(8); rc.hb = 1.3; }
    rc.ac = q(9) < 0.35; rc.ciDir = rc.wind + 40 * (q(10) - 0.5); rc.hSc = 1.7 + 0.5 * q(11);
    return rc;
  }
  const DMIN = 1.3, DMAX = 95, CROWS = 520, CURV = 14900; // km。CURV は地球の丸みで遠い雲が沈む分（2R、屈折込み）
  let cloudFields = null;
  function buildCloudFields(s, g, bw) {
    const rc = skyRecipe(s), cl = clamp(s.cloud || 0), key = [rc.key, cl.toFixed(2), s.azL, s.ppd, bw, g, s.month].join('|');
    if (cloudFields && cloudFields.key === key) return cloudFields;
    const rows = CROWS, dl = Math.log(DMAX / DMIN) / (rows - 1), D = new Float32Array(rows), sn = new Float32Array(bw), cs = new Float32Array(bw), sd = rc.key & 0xffff;
    for (let r = 0; r < rows; r++) D[r] = DMIN * Math.exp(r * dl);
    for (let c = 0; c < bw; c++) { const a = (s.azL + (c + 0.5) * g / s.ppd) * RAD; sn[c] = Math.sin(a); cs[c] = Math.cos(a); }
    const thick = smooth(0.5, 0.9, cl), cuCov = cl * rc.cu * (1 - 0.7 * thick), scCov = cl * Math.min(1, lerp(rc.sc, 1, thick)) * 0.95;
    const F = { key, rc, rows, dl, D, cu: null, sc: null, cuCov, scCov };
    const azA = s.azL - 6, azB = s.azL + bw * g / s.ppd + 6;
    if (cuCov > 0.01 || rc.tw) {
      // 積雲: 球のこぶを積んで作る。高さの場を掃く描き方では横に張り出すこぶが作れず、板か饅頭になる
      const L = [], hb = rc.hb, pk = s.ppd / RAD / g;
      const ball = (x, y, z, R, lv) => { if (Math.hypot(x, y, z) - R * 1.3 > 0.9) L.push(x, y, z, R, 0, L.length, lv, 0); };
      const bumps = (x, y, z, R, d, r, lv) => {
        if (pk * R / d < 4 || lv > 1) return; // 筆より細かいこぶは置かない
        for (let k = 5 + Math.floor(r() * 4); k > 0; k--) {
          const u = r() * 1.2 - 0.2, ph = r() * 6.283, h = Math.sqrt(Math.max(0, 1 - u * u)), Rb = R * (0.3 + 0.24 * r()), bx = x + h * Math.cos(ph) * R * 0.78, by = y + h * Math.sin(ph) * R * 0.78, bz = z + u * R * 0.78;
          if (bz < hb + Rb * 0.3) continue;
          ball(bx, by, bz, Rb, lv + 1); bumps(bx, by, bz, Rb, d, r, lv + 1);
        }
      };
      const close = (i0, d) => { let top = 0.05; for (let i = i0; i < L.length; i += 8) top = Math.max(top, L[i + 2] + L[i + 3] - hb); for (let i = i0; i < L.length; i += 8) { L[i + 4] = top; L[i + 7] = d; } };
      // 一つの雲は、雲底の楕円の足場を長軸に沿って球で埋めた一塊にする。隣の球とは必ず深く重ね、塔は足場の中ほどの球の真上からあまり外れない所にだけ載せる。
      // 球を好きな所へ撒くと、二つの塊が細い橋でつながった C 字や、空の穴のあいた輪ができる
      const G = 2.6, iMax = Math.ceil(DMAX / G), cand = [], tanTop = Math.tan(Math.min(60, s.y0 / s.ppd) * RAD);
      const sink = lerp(-0.5, -0.05, clamp((rc.vert - 0.5) / 0.7)); // 背の低い日は球を雲底の下へ沈めて平たい頭にする
      for (let ci = -iMax; ci <= iMax; ci++) for (let cj = -iMax; cj <= iMax; cj++) {
        const cx0 = (ci + 0.5) * G, cy0 = (cj + 0.5) * G, d0 = Math.hypot(cx0, cy0); if (d0 > DMAX || d0 < DMIN) continue;
        let az0 = Math.atan2(cx0, cy0) / RAD; if (az0 < 0) az0 += 360; if (az0 < azA - 20 || az0 > azB + 20) continue;
        const h0 = hash(ci, cj, sd), clus = fbm(ci * 0.2 + 3.3, cj * 0.2 + 1.7, sd + 3, 2);
        // 出る順番は日ごとに固定。雲量が変わっても並びは変わらず、増えるか減るかだけにする
        const u0 = (h0 & 1023) / 1023, lim = cuCov * (0.55 + 1.5 * smooth(0.3, 0.65, clus)) * (1 + 0.5 * Math.exp(-d0 / 7)); if (u0 >= lim) continue;
        const r = rng(h0 ^ 0x9e3779b9); let x = (ci + r()) * G, y = (cj + r()) * G, d = Math.hypot(x, y);
        const S0 = (0.3 + 1.0 * r() * r()) * (0.6 + 1.0 * clus) * 1.475, th = r() * 3.1416, A1 = 1.0 + 0.7 * r(), B1 = Math.min(A1 * 0.78, 0.62 + 0.25 * r());
        let S = S0 * (0.45 + 0.55 * smooth(2, 8, d));
        // 白いのは雲の頭で、手前の壁の下半分と底は陰になる。頭が画面の上端より上へ出る近さの雲は灰色の塊にしか見えないので、頭が画面に入る所まで奥へ送る（遠近はそのまま）
        const dn = (hb + 1.3 * B1 * S * (1 + sink + 0.75 * rc.vert)) / tanTop + 0.35 * A1 * S;
        if (d < dn) { x *= dn / d; y *= dn / d; d = dn; S = S0 * (0.45 + 0.55 * smooth(2, 8, d)); }
        cand.push({ pr: u0 / lim, x, y, d, S, th, A1, B1, r, id: cand.length });
      }
      // 隣の雲と足場が重なると、二つの塊が半端につながった形になる。先に出る雲を優先し、後の雲は空のすき間が残るまで縮め、縮めきれなければ置かない。
      // ここまでの大きさと位置は雲量によらない基準（中くらいの雲量）で決める。雲量で変えると、雲量が動くたびに残る雲が入れ替わる。基準より大きくなる分は足場の余白に収まる
      cand.sort((p, q) => p.pr - q.pr || p.id - q.id);
      // 地図の上で離れていても、見た目で重なって一つの変な雲に見える組がある。手前の小さな雲が奥の大きな雲の胴の中に収まると、陰の底だけが見えて雲にあいた穴になり、
      // 近い大きな雲の底のすぐ下に奥の小さな雲がのぞくと、茸の軸になる。どちらも後から出る雲を置かない
      const reach = (c, ux, uy) => { const co = ux * Math.cos(c.th) + uy * Math.sin(c.th), si = uy * Math.cos(c.th) - ux * Math.sin(c.th); return 1.25 * c.S * c.A1 * c.B1 / Math.hypot(c.B1 * co, c.A1 * si); };
      const hOf = c => c.B1 * c.S * (1 + sink + 0.75 * rc.vert), wOf = c => c.S * Math.sqrt(c.A1 * c.B1) / c.d;
      const BIG = 4.5 * RAD;
      const merges = (n, f) => {
        if (n.d > 20) return false;
        let da = Math.abs(Math.atan2(n.x, n.y) - Math.atan2(f.x, f.y)); if (da > 3.1416) da = 6.2832 - da;
        const wn = wOf(n), wf = wOf(f), fB = hb / f.d, fT = (hb + hOf(f)) / f.d;
        if (da + 0.6 * wn < wf) { const m = (hb + 0.3 * hOf(n)) / n.d; if (m > fB && m < fT * 1.15) return true; }
        if (n.d < 12 && da + 0.6 * wf < wn && fT > 0.9 * hb / (n.d + wn * n.d)) return true;
        // 画面で大きく見える雲どうしが一部だけ重なると、手前の底と奥の頭がつながって一つの曲がった雲に見える。奥がずっと遠くて小さく霞む組は前後に見えるので、手前の底が奥の頭に載る場合だけ除く
        const an = reach(n, n.y / n.d, -n.x / n.d) / n.d, af = reach(f, f.y / f.d, -f.x / f.d) / f.d, nL = hb / (n.d + reach(n, n.x / n.d, n.y / n.d));
        return an > BIG && af > BIG && da < an + af && nL < fT && (f.d < 1.6 * n.d ? fB < (hb + hOf(n)) / n.d : nL > fB + 0.12 * (fT - fB));
      };
      const placed = [];
      for (const c of cand) {
        let k = 1; const lim = (c.A1 * c.S + 4.5) * 1.3;
        for (const p of placed) {
          if (c.d < p.d ? merges(c, p) : merges(p, c)) { k = 0; break; }
          const dx = p.x - c.x, dy = p.y - c.y; if (Math.abs(dx) > lim || Math.abs(dy) > lim) continue;
          const dist = Math.hypot(dx, dy) || 1e-6, kk = (dist / 1.12 - reach(p, dx / dist, dy / dist)) / reach(c, dx / dist, dy / dist);
          if (kk < k) { k = kk; if (k < 0.5) break; }
        }
        if (k < 0.5) continue;
        c.S *= k; placed.push(c);
      }
      const kCov = (0.8 + 1.5 * cuCov) / 1.475;
      for (const c of placed) {
        const r = c.r, S = c.S * kCov, A = c.A1 * S, B = c.B1 * S, ct = Math.cos(c.th), st = Math.sin(c.th), d0 = c.d, i0 = L.length, lob = [];
        const prof = p => B * Math.pow(Math.max(0.02, 1 - p * p / (A * A)), 0.35); // 端まで太さを保つ。端を細らせると遠目に三角になる
        const put = (p, Rmin) => { const R = Math.max(Rmin, prof(p) * (0.82 + 0.26 * r())), w = (r() - 0.5) * 0.28 * B, pz = hb + R * (sink + (r() - 0.5) * 0.25); lob.push([p, c.x + ct * p - st * w, c.y + st * p + ct * w, pz, R]); return R; };
        const p0 = (r() - 0.5) * 0.26 * A, R0 = put(p0, 0);
        for (let sg = -1; sg <= 1; sg += 2) {
          let p = p0, Rp = R0;
          for (let q = 0; q < 6; q++) {
            // 隣とは小さいほうの半径より近く置く。これより離すと、つなぎ目がくびれて細い首になる
            let st2 = Rp * (0.62 + 0.22 * r()), pn = p + sg * st2; const far = A - 0.58 * prof(pn);
            if (Math.abs(pn) > far) { if (q) break; pn = sg * Math.max(Math.abs(p0) + 0.45 * Rp, Math.min(far, A * 0.8)); st2 = Math.abs(pn - p); }
            p = pn; Rp = put(p, st2 * 1.12);
          }
        }
        for (const [p, bx, by, bz, R] of lob) {
          ball(bx, by, bz, R, 0); bumps(bx, by, bz, R, d0, r, 0);
          let px = bx, py = by, pz = bz, pR = R; const ua = Math.abs(p) / A;
          for (let k = Math.floor((0.6 + 1.9 * r()) * rc.vert * (1 - 0.75 * ua) + 0.3); k > 0; k--) {
            // 上へ積む塔。一つを真ん中に載せると三角の天幕になるので、太いこぶを左右の肩に二つ載せ、その片方から先へ積む
            const ph = r() * 6.283, off = pR * (0.35 + 0.35 * r()), lift = pR * (0.3 + 0.3 * r()), R1 = pR * (0.68 + 0.24 * r()), R2 = pR * (0.6 + 0.3 * r());
            // 塔と肩は土台の球の上から外へ出さず、土台の縁を越えて張り出す分は細らせる。張り出すと、下に雲底のない庇や宙に浮いたこぶになる
            const keep = (x, y, Rq) => { let ox = x - bx, oy = y - by, om = Math.hypot(ox, oy); const mx = 0.42 * R; if (om > mx) { ox *= mx / om; oy *= mx / om; om = mx; } return [bx + ox, by + oy, Math.min(Rq, 1.27 * R - om)]; };
            const [qx, qy, Rq] = keep(px - Math.cos(ph + r() - 0.5) * off, py - Math.sin(ph + r() - 0.5) * off, R2), qz = pz + pR * (0.2 + 0.35 * r());
            ball(qx, qy, qz, Rq, 0); bumps(qx, qy, qz, Rq, d0, r, 0);
            [px, py, pR] = keep(px + Math.cos(ph) * off, py + Math.sin(ph) * off, R1); pz += lift;
            ball(px, py, pz, pR, 0); bumps(px, py, pz, pR, d0, r, 0);
          }
        }
        close(i0, d0);
      }
      if (rc.tw) { // 遠くに立つ雄大積雲。夏の日のいくつかだけ
        const r = rng(hash(sd, 5, 77));
        for (let k = 2 + Math.floor(r() * 3); k > 0; k--) {
          const az = (lerp(azA + 4, azB - 4, r())) * RAD, d = 46 + 38 * r(), x = d * Math.sin(az), y = d * Math.cos(az), S = 2.2 + 2.6 * r(), top = 3.2 + 3.6 * r(), i0 = L.length;
          for (let b = 0; b < 5; b++) {
            const t = ((b + r()) / 5 - 0.5) * 2, zt = hb + top * (1 - 0.6 * t * t) * (0.6 + 0.4 * r());
            let px = x + t * S * 1.1 * Math.cos(az), py = y - t * S * 1.1 * Math.sin(az) + (r() - 0.5) * S, pR = S * (0.5 + 0.35 * r()) * (1 - 0.3 * Math.abs(t)), pz = hb + pR * 0.2;
            for (let q = 0; q < 12; q++) { ball(px, py, pz, pR, 0); bumps(px, py, pz, pR, d, r, 0); if (pz + pR > zt) break; const nR = pR * (0.78 + 0.2 * r()); px += (r() - 0.5) * pR * 0.8; py += (r() - 0.5) * pR * 0.8; pz += pR * (0.55 + 0.3 * r()); pR = nR; }
          }
          close(i0, d);
        }
      }
      // 奥から手前へ塗り重ねる
      const n = L.length / 8, ord = new Array(n); for (let i = 0; i < n; i++) ord[i] = i;
      const key2 = i => L[i * 8] * L[i * 8] + L[i * 8 + 1] * L[i * 8 + 1] + L[i * 8 + 2] * L[i * 8 + 2];
      ord.sort((p, q) => key2(q) - key2(p) || p - q);
      const O = F.cu = new Float32Array(n * 8); for (let i = 0; i < n; i++) for (let k = 0; k < 8; k++) O[i * 8 + k] = L[ord[i] * 8 + k];
    }
    if (scCov > 0.02) { // 層積雲: 風に沿ってうねの並ぶ薄い層。半分の細かさで作って引き伸ばす
      const hw = (bw + 1) >> 1, hr = (rows + 1) >> 1, T = new Float32Array(hw * hr), wa = rc.wind * RAD, wx = Math.sin(wa), wy = Math.cos(wa);
      const aniso = rc.winter ? 0.16 : 0.38, thr = lerp(0.66, 0.33, scCov), nearSc = smooth(0.45, 0.75, scCov); // 切れ切れの層は真上近くでは厚い板に見えてしまうので、近くでは薄くする
      for (let r = 0; r < hr; r++) for (let c = 0; c < hw; c++) {
        const d = D[Math.min(rows - 1, r * 2)], c2 = Math.min(bw - 1, c * 2), px = d * sn[c2], py = d * cs[c2], u = px * wx + py * wy, v = px * wy - py * wx;
        const wv = (fbm(u * 0.09, v * 0.09, sd + 21, 2) - 0.5) * 5;
        let n = 0.5 * fbm(u * 0.3 * aniso, (v + wv) * 0.3, sd + 22, 3) + 0.22 * fbm(u * 0.5, v * 0.55, sd + 23, 2) + 0.13 * fbm(u * 1.7, v * 1.9, sd + 25, 2) + 0.15 * fbm(px * 0.05, py * 0.05, sd + 24, 2);
        if (rc.winter) { // 日本海側（北西）の遠くは雪雲の土手になる
          let az = Math.atan2(px, py) / RAD; if (az < 0) az += 360;
          n += 0.14 * smooth(262, 300, az) * smooth(14, 45, d) * (0.4 + 0.6 * scCov + 0.3);
        }
        T[r * hw + c] = smooth(thr, thr + 0.3, n) * (0.5 + 0.9 * n) * lerp(smooth(3.2, 7.5, d), 1, nearSc);
      }
      const H = F.sc = new Float32Array(bw * rows);
      for (let r = 0; r < rows; r++) { const fr = Math.min(hr - 1.001, r / 2), r0 = Math.floor(fr), tr = fr - r0; for (let c = 0; c < bw; c++) { const fc = Math.min(hw - 1.001, c / 2), c0 = Math.floor(fc), tc = fc - c0, i = r0 * hw + c0; H[r * bw + c] = (T[i] * (1 - tc) + T[i + 1] * tc) * (1 - tr) + (T[i + hw] * (1 - tc) + T[i + hw + 1] * tc) * tr; } }
    }
    return cloudFields = F;
  }
  function paintCloudsDay(ctx, W, s) {
    const el = s.sun.el, cl = clamp(s.cloud || 0), c = overcast(cl), y0 = s.y0, g = 3, bw = Math.ceil(W / g) + 2, bh = Math.ceil(y0 / g) + 10, ppd = s.ppd;
    const F = buildCloudFields(s, g, bw), rc = F.rc, rows = F.rows, D = F.D, dl = F.dl, sd = rc.key & 0xffff;
    const grey = mix(s.pal.top, s.pal.bot, 0.5);
    const body = mix(ramp(CLOUD_BODY, el), grey, 0.6 * c), lit = mix(mix(ramp(CLOUD_LIT, el), [255, 249, 236], 0.5), mix(grey, [255, 255, 255], 0.5), 0.6 * c), shade = mix(mix(ramp(CLOUD_SHADE, el), [150, 164, 190], 0.3 * (1 - c)), mix(grey, [40, 44, 56], 0.3), 0.75 * c);
    const buf = new Float32Array(bw * bh * 4), sa = s.sun.az * RAD, ce = Math.cos(el * RAD), Sx = Math.sin(sa) * ce, Sy = Math.cos(sa) * ce, Sz = Math.sin(el * RAD);
    const vis = 55 * Math.pow(1 - clamp(s.haze || 0), 1.5) + 12, daR = g / ppd * RAD;
    const hzC = new Float32Array(bw * 3), nearS = new Float32Array(bw);
    for (let x = 0; x < bw; x++) { const az = s.azL + (x + 0.5) * g / ppd, h = mix(horizonColor(s, az), mix(s.pal.top, s.pal.bot, 0.7), 0.35); hzC[x * 3] = h[0]; hzC[x * 3 + 1] = h[1]; hzC[x * 3 + 2] = h[2]; nearS[x] = Math.exp(-Math.pow((az - s.sun.az) / 28, 2)) * (1 - c); }

    if (rc.ci > 0.01 && c < 0.85) { // 高い空の巻雲・高積雲。厚みは見えないので一枚の面として置く
      const hc = rc.ac ? 5.5 : 9, da = rc.ciDir * RAD, wx = Math.sin(da), wy = Math.cos(da), amt = rc.ci * (0.45 + 0.9 * cl) * (1 - c), wc = mix(lit, [255, 255, 255], 0.3);
      for (let y = 0; y < bh; y++) {
        const e = (y0 - (y + 0.5) * g) / ppd; if (e < 0.4) break;
        const te = Math.tan(e * RAD); let d = hc / te; d = (hc - d * d / CURV) / te; if (d < 5) d = hc / te * 0.6; d = Math.min(d, 260);
        const hz = 1 - Math.exp(-d / (vis * 2.2)), sq = 1 / (1 + d * 0.012);
        for (let x = 0; x < bw; x++) {
          const az = (s.azL + (x + 0.5) * g / ppd) * RAD, px = d * Math.sin(az), py = d * Math.cos(az), u = px * wx + py * wy, v = px * wy - py * wx;
          const n0 = fbm(px * 0.012, py * 0.012, sd + 31, 2); let dn = smooth(0.5 - 0.3 * amt, 0.7 - 0.25 * amt, n0); if (dn <= 0.01) continue;
          if (rc.ac) { const w2 = (fbm(u * 0.15, v * 0.15, sd + 33, 2) - 0.5) * 2.4, cell = fbm((u + w2) * 1.5, v * 0.8, sd + 34, 2), band = fbm(u * 0.22, v * 0.1, sd + 36, 2); dn *= smooth(0.44, 0.6, cell) * smooth(0.36, 0.6, band) * 0.9; }
          else { const w2 = (fbm(u * 0.05, v * 0.07, sd + 33, 2) - 0.5) * 9, st = fbm(u * 0.075, (v + w2) * 0.3, sd + 34, 3), fi = fbm(u * 0.2, (v + w2) * 0.9, sd + 35, 2); dn *= smooth(0.46, 0.72, 0.6 * st + 0.4 * fi) * 0.8; }
          const a = dn * (1 - 0.75 * hz) * Math.min(0.62, 0.3 + amt); if (a < 0.01) continue;
          const k = 0.25 * dn, j = (y * bw + x) * 4, x3 = x * 3;
          const R = lerp(lerp(wc[0], body[0], k), hzC[x3], hz * 0.7), Gc = lerp(lerp(wc[1], body[1], k), hzC[x3 + 1], hz * 0.7), B = lerp(lerp(wc[2], body[2], k), hzC[x3 + 2], hz * 0.7);
          buf[j] = R * a; buf[j + 1] = Gc * a; buf[j + 2] = B * a; buf[j + 3] = a;
        }
      }
    }
    if (c > 0.3 && F.sc) { // 曇りの日は雲の切れ間のほうが明るい。層の奥に薄明るい幕を一枚置く
      const k = smooth(0.3, 0.8, c) * 0.8, gc = mix(lit, s.pal.bot, 0.35);
      for (let i = 0; i < bw * bh * 4; i += 4) { const ia = 1 - k; buf[i] = gc[0] * k + buf[i] * ia; buf[i + 1] = gc[1] * k + buf[i + 1] * ia; buf[i + 2] = gc[2] * k + buf[i + 2] * ia; buf[i + 3] = k + buf[i + 3] * ia; }
    }
    // 厚みのある層は、手前から奥へ列ごとに掃いて描く。雲底（見上げる面）と側面（陽の当たる面）が分かれ、手前の雲が奥を隠す
    const C = new Float32Array(bh * 3), A = new Float32Array(bh);
    const sweep = (H, P) => {
      const hb = P.hb, hS = P.hS, soft = P.soft;
      for (let x = 0; x < bw; x++) {
        C.fill(0); A.fill(0); let prevYB = 1e9, prevH = 0, any = false; const x3 = x * 3, snx = Math.sin((s.azL + (x + 0.5) * g / ppd) * RAD), csx = Math.cos((s.azL + (x + 0.5) * g / ppd) * RAD), tang = (s.azL + (x + 0.5) * g / ppd) * RAD;
        for (let r = 1; r < rows - 1; r++) {
          const i = r * bw + x, h0 = H[i]; if (h0 <= 0.004) { prevH = 0; continue; }
          const d = D[r], Hh = (h0 + (0.8 * vnoise(d * snx * 0.9, d * csx * 0.9, sd + 46) + vnoise(d * snx * 2.1, d * csx * 2.1, sd + 43) + 0.5 * vnoise(d * snx * 5.3, d * csx * 5.3, sd + 44) - 1.15) * P.er * Math.min(1, h0 * 4) * smooth(0.02, 0.2, hb / d)) * hS; if (Hh <= 0.004) { prevH = 0; continue; }
          const drop = d * d / CURV, yB = (y0 - Math.atan2(hb - drop, d) / RAD * ppd) / g, yT = (y0 - Math.atan2(hb + Hh - drop, d) / RAD * ppd) / g;
          if (yB <= 0 || yT >= bh) { prevH = Hh; prevYB = yB; continue; }
          const flatK = smooth(0.02, 0.2, hb / d), hz = 1 - Math.exp(-d / vis), aRow = smooth(0, soft, Hh) * P.alpha * (1 - 0.45 * hz * hz);
          const r3 = r > 3 && r < rows - 4 ? 3 : 1, xl = x > 3 ? 3 : x, xr = x < bw - 4 ? 3 : bw - 1 - x, gr = (H[i + bw * r3] - H[i - bw * r3]) * hS / (2 * r3 * dl * d), gt = (H[i + xr] - H[i - xl]) * hS / ((xl + xr) * daR * d), gx = gr * snx + gt * csx, gy = gr * csx - gt * snx;
          const ndl = (-gx * Sx - gy * Sy + Sz) / Math.sqrt(1 + gx * gx + gy * gy), thin = 1 - clamp(Hh / P.thick), rim = nearS[x] * thin;
          const fq = P.fq / (1 + d * 0.1), tq = tang * d * fq, ya = Math.max(0, Math.floor(yT)), yb = Math.min(bh - 1, Math.ceil(yB) - 1), span = Math.max(0.05, yB - yT);
          for (let y = ya; y <= yb; y++) {
            const free = 1 - A[y]; if (free < 0.02) continue;
            const cov = Math.min(y + 1, yB) - Math.max(y, yT); if (cov <= 0) continue;
            let w = cov * aRow; if (w > free) w = free;
            const f = clamp((yB - y - 0.5) / span), under = prevH > 0 && y + 1 > prevYB, nz = under ? (vnoise(d * snx * 0.4, d * csx * 0.4, sd + 41) + 0.5 * vnoise(d * snx * 1.1, d * csx * 1.1, sd + 42) - 0.75) * flatK : vnoise(tq, (hb + f * Hh) * fq * 1.6 + d * 0.21, sd + 41) + 0.6 * vnoise(tq * 2.3, (hb + f * Hh) * fq * 3.7 + d * 0.4, sd + 42) + 0.4 * vnoise(tq * 5.1, (hb + f * Hh) * fq * 8.3 + d * 0.9, sd + 45) - 1;
            let L = under ? P.u0 - P.uK * (1 - thin * P.uT) + P.uZ * nz + 0.6 * rim * P.uT : P.k0 + P.kN * ndl + P.kF * (f - 0.25 * (1 - thin) * (1 - smooth(0, 0.3, f))) + P.kZ * nz + 0.5 * rim;
            L = L < 0 ? 0 : L > 1 ? 1 : L;
            let R, Gc, B;
            if (L > 0.5) { const t = (L - 0.5) * 2; R = body[0] + (lit[0] - body[0]) * t; Gc = body[1] + (lit[1] - body[1]) * t; B = body[2] + (lit[2] - body[2]) * t; }
            else { const t = L * 2; R = shade[0] + (body[0] - shade[0]) * t; Gc = shade[1] + (body[1] - shade[1]) * t; B = shade[2] + (body[2] - shade[2]) * t; }
            const hk = hz * P.hzK; R += (hzC[x3] - R) * hk; Gc += (hzC[x3 + 1] - Gc) * hk; B += (hzC[x3 + 2] - B) * hk;
            const k = y * 3; C[k] += R * w; C[k + 1] += Gc * w; C[k + 2] += B * w; A[y] += w; any = true;
          }
          prevYB = yB; prevH = Hh;
        }
        if (!any) continue;
        for (let y = 0; y < bh; y++) { const a = A[y]; if (a <= 0) continue; const j = (y * bw + x) * 4, ia = 1 - a, k = y * 3; buf[j] = C[k] + buf[j] * ia; buf[j + 1] = C[k + 1] + buf[j + 1] * ia; buf[j + 2] = C[k + 2] + buf[j + 2] * ia; buf[j + 3] = a + buf[j + 3] * ia; }
      }
    };
    if (F.sc) sweep(F.sc, { hb: rc.hSc, hS: lerp(0.26, 0.4, c), soft: 0.1, alpha: 0.94, thick: 0.45, er: 0.42, uT: lerp(0.55, 1, c), uZ: 0.3, fq: 1.6, u0: 0.78 - 0.22 * c, uK: 0.7 + 0.1 * c, k0: 0.6, kN: 0.3, kF: 0.25, kZ: 0.35, hzK: 0.85 });
    if (F.cu) { // 積雲: 球を一つずつ、陽の当たる面と陰の面をつけて置く。雲底より下は平らに切り、切り口は暗い底になる
      const L = F.cu, n = L.length / 8, hb = rc.hb, sE = new Float32Array(bh), cE = new Float32Array(bh), sn = new Float32Array(bw), cs = new Float32Array(bw);
      for (let y = 0; y < bh; y++) { const e = (y0 - (y + 0.5) * g) / ppd * RAD; sE[y] = Math.sin(e); cE[y] = Math.cos(e); }
      for (let x = 0; x < bw; x++) { const a = (s.azL + (x + 0.5) * g / ppd) * RAD; sn[x] = Math.sin(a); cs[x] = Math.cos(a); }
      const yHor = Math.floor(y0 / g - 0.6), deep = mix(shade, [108, 117, 140], 0.8 * (1 - c));
      for (let i = 0; i < n; i++) {
        const o = i * 8, cx = L[o], cy = L[o + 1], R = L[o + 3], top = L[o + 4], sl = sd + 60 + (L[o + 5] % 977), d2 = cx * cx + cy * cy, d = Math.sqrt(d2), drop = d2 / CURV, cz = L[o + 2] - drop, hbL = hb - drop;
        const dc2 = d2 + cz * cz, dc = Math.sqrt(dc2); if (dc < R * 1.35) continue;
        const azc = Math.atan2(cx, cy) / RAD, da = ((azc - s.azL) % 360 + 540) % 360 - 180, elc = Math.atan2(cz, d) / RAD, rp = Math.asin(R / dc) / RAD * ppd / g, ext = rp * 1.22 + 1;
        const xc = da * ppd / g - 0.5, yc = (y0 - elc * ppd) / g - 0.5, ex = ext / Math.max(0.5, Math.cos(elc * RAD));
        const xa = Math.max(0, Math.floor(xc - ex)), xb = Math.min(bw - 1, Math.ceil(xc + ex)), ya = Math.max(0, Math.floor(yc - ext)), yb = Math.min(yHor, Math.ceil(yc + ext));
        if (xa > xb || ya > yb) continue;
        // 絵の光: 実際の太陽に、上からの空の明るさと手前からの照り返しを足す。逆光の日でも頭は白く、腹は陰る
        let Lx = Sx - 0.45 * cx / d, Ly = Sy - 0.45 * cy / d, Lz = Sz + 0.55; { const q = 1 / Math.hypot(Lx, Ly, Lz); Lx *= q; Ly *= q; Lz *= q; }
        const hz = 1 - Math.exp(-L[o + 7] / vis), aK = 0.97 * (1 - 0.45 * hz * hz), hk = hz * 0.9, fine = rp > 2.2, f = 1.7 / rp, iT = 1 / top, sMin = Math.min(0.9, 1.3 / rp), lv = L[o + 6];
        for (let x = xa; x <= xb; x++) {
          const x3 = x * 3, snx = sn[x], csx = cs[x], rim = nearS[x], hbP = hbL + (fine ? (vnoise(x * 0.23 + d * 3.1, d * 0.7, sd + 47) - 0.5) * 0.14 * R : 0);
          for (let y = ya; y <= yb; y++) {
            const j = (y * bw + x) * 4;
            const dz = sE[y], dx = snx * cE[y], dy = csx * cE[y], b = dx * cx + dy * cy + dz * cz, pp = dc2 - b * b;
            let nr = 0.5, Re = R;
            if (fine) { nr = 0.65 * vnoise((x - xc) * f + 9.1, (y - yc) * f + 3.3, sl) + 0.35 * vnoise((x - xc) * f * 2.6, (y - yc) * f * 2.6, sl + 1); Re = R * (0.8 + 0.4 * nr); }
            const Re2 = Re * Re; if (pp >= Re2) continue;
            const m = 1 - pp / Re2, t = b - Math.sqrt(Re2 - pp), pz = dz * t;
            let Lm, a;
            if (pz >= hbP) {
              const iR = 1 / Re, ndl = ((dx * t - cx) * Lx + (dy * t - cy) * Ly + (pz - cz) * Lz) * iR, w = 0.5 + 0.5 * ndl, hr = (pz - hbL) * iT;
// 雲の上のほうで下を向く面は、下の雲からの照り返しで明るい。底と同じ暗さにすると、塔の張り出しの陰が雲にあいた穴に見える
              const hq = hr > 1 ? 1 : hr; Lm = (lv ? 0.14 + 0.44 * w : 0.02 + 0.62 * w) + 0.42 * hq + 0.3 * hq * (1 - w) + 0.3 * (nr - 0.5) + 0.5 * rim * (1 - m) * (1 - m);
              const soft = lv ? 0.14 + 0.7 * (1 - w) : 0.1 + 0.34 * (1 - w); a = m / (soft > sMin ? soft : sMin);
            } else {
              if (dz < 0.003) continue;
              const tq = hbP / dz, qx = dx * tq - cx, qy = dy * tq - cy, qz = hbP - cz, q = 1 - (qx * qx + qy * qy + qz * qz) / Re2; if (q <= 0) continue;
              const bn = fine ? 0.55 * vnoise(dx * tq * 2.3, dy * tq * 2.3, sd + 41) + 0.45 * vnoise(dx * tq * 0.8 + 7.7, dy * tq * 0.8, sd + 42) : 0.5;
              Lm = -0.04 + 0.32 * bn + 0.08 * (1 - q) + 0.4 * rim * (1 - q);
              a = (q + (bn - 0.5) * 0.4 * (1 - q)) * 3; if (a <= 0) continue;
            }
            a = a >= 1 ? aK : a * a * (3 - 2 * a) * aK;
            Lm = Lm < 0 ? 0 : Lm > 1 ? 1 : Lm;
            let Rr, Gc, B;
            if (Lm > 0.55) { const u = (Lm - 0.55) / 0.45; Rr = body[0] + (lit[0] - body[0]) * u; Gc = body[1] + (lit[1] - body[1]) * u; B = body[2] + (lit[2] - body[2]) * u; }
            else if (Lm > 0.25) { const u = (Lm - 0.25) / 0.3; Rr = shade[0] + (body[0] - shade[0]) * u; Gc = shade[1] + (body[1] - shade[1]) * u; B = shade[2] + (body[2] - shade[2]) * u; }
            else { const u = Lm * 4; Rr = deep[0] + (shade[0] - deep[0]) * u; Gc = deep[1] + (shade[1] - deep[1]) * u; B = deep[2] + (shade[2] - deep[2]) * u; }
            Rr += (hzC[x3] - Rr) * hk; Gc += (hzC[x3 + 1] - Gc) * hk; B += (hzC[x3 + 2] - B) * hk;
            const ia = 1 - a; buf[j] = Rr * a + buf[j] * ia; buf[j + 1] = Gc * a + buf[j + 1] * ia; buf[j + 2] = B * a + buf[j + 2] * ia; buf[j + 3] = a + buf[j + 3] * ia;
          }
        }
      }
    }
    const cv = makeCanvas(bw, bh), cc = cv.getContext('2d'), im = cc.createImageData(bw, bh), dd = im.data;
    for (let i = 0; i < bw * bh * 4; i += 4) { const a = buf[i + 3]; if (a < 0.004) continue; dd[i] = buf[i] / a; dd[i + 1] = buf[i + 1] / a; dd[i + 2] = buf[i + 2] / a; dd[i + 3] = a * 255; }
    cc.putImageData(im, 0, 0);
    ctx.imageSmoothingEnabled = true; ctx.drawImage(cv, 0, 0, bw, bh, 0, 0, bw * g, bh * g);
  }
  function paintCloudsLow(ctx, W, s, xs) {
    const el = s.sun.el, cl = clamp(s.cloud), c = overcast(cl), y0 = s.y0, r = rng(hash(21, 5, s.seed));
    const grey = mix(s.pal.top, s.pal.bot, 0.5);
    const body = mix(ramp(CLOUD_BODY, el), grey, c * lerp(0.9, 0.55, smooth(-10, 0, el))), lit = mix(ramp(CLOUD_LIT, el), mix(grey, [255, 255, 255], 0.25), 0.7 * c), shade = mix(ramp(CLOUD_SHADE, el), mix(grey, [0, 0, 0], 0.22), 0.6 * c);
    if (c > 0.3) for (let i = 0; i < 46; i++) { // 曇天のむら
      const x = r() * W, y = r() * y0, rx = 260 + r() * 520, dark = r() < 0.5;
      puff(ctx, x, y, rx, rx * (0.16 + 0.14 * r()), dark ? mix(shade, grey, 0.4 * (1 - smooth(-8, 2, el))) : lit, (0.1 + 0.12 * r()) * c);
    }
    // 雲は濃さの場として作る。丸い斑を重ねただけだと輪郭が饅頭になるので、雑音で縁を削り、陽の側と裏側を濃さの差から決める
    const g = 3, bw = Math.ceil(W / g) + 2, bh = Math.ceil(y0 / g) + 10, buf = new Float32Array(bw * bh * 4);
    const ysun = y0 - el * s.ppd, high = smooth(4, 16, el);
    const n = Math.round(3 + cl * 26), low = el < 7 || c > 0.5;
    for (let k = 0; k < n; k++) {
      const hgt = Math.pow(r(), 1.5), cy = y0 * (0.93 - 0.82 * hgt), sc = 0.3 + 0.75 * hgt;
      const w = (170 + r() * 460) * sc * (1 + 0.6 * c) * (low ? 1.3 : 1), h = w * (low ? 0.028 + 0.035 * r() : 0.13 + 0.1 * r()), cx = r() * (W + w) - w / 2;
      const np = 16 + Math.floor(r() * 20), near = Math.exp(-Math.pow((cx - xs) / (wu(s) * 0.45), 2)), al = (0.22 + 0.25 * r()) * (1 - 0.35 * c) * lerp(0.55, 1, smooth(-12, -4, el));
      const pts = [], r2 = rng(hash(k, 77, s.seed));
      // 昼は底の平らな積雲、陽が低いときは横に流れる層
      for (let i = 0; i < np; i++) { const t = r() * 2 - 1, e = 1 - t * t, rx = w * (0.07 + 0.14 * r()) * (0.5 + 0.5 * e), ry = Math.min(rx, h * (0.5 + 0.8 * r()) * (0.3 + 0.7 * e)); pts.push([cx + t * w / 2, low ? cy + (r() - 0.5) * h * 0.6 : cy - ry * 0.6, rx, low ? ry * 1.5 : ry]); }
      if (low) { // 層の雲は幾筋かの帯に分かれ、端が細く流れる
        for (let i = 2 + Math.floor(r2() * 4); i > 0; i--) { const t = r2() * 1.6 - 0.8, rx = w * (0.18 + 0.22 * r2()); pts.push([cx + t * w / 2, cy + (r2() - 0.5) * h * 2.2, rx, Math.max(2.5, h * (0.25 + 0.3 * r2()))]); }
      } else { // 積雲は幾つかの頭が盛り上がる
        for (let i = 2 + Math.floor(r2() * 3); i > 0; i--) {
          const t = r2() * 1.3 - 0.65, top = h * (0.6 + 0.9 * r2()) * (1 - 0.5 * t * t), m = 2 + Math.floor(r2() * 3);
          for (let j = 0; j < m; j++) { const f = (j + 1) / m, rr = h * (0.66 - 0.22 * f) * (0.8 + 0.4 * r2()); pts.push([cx + t * w / 2 + (r2() - 0.5) * h * 0.5, cy - h * 0.2 - top * f * 0.7, rr * 1.7, rr]); }
        }
      }
      let x0 = 1e9, x1 = -1e9, yT = 1e9, yB = -1e9;
      for (const p of pts) { x0 = Math.min(x0, p[0] - p[2]); x1 = Math.max(x1, p[0] + p[2]); yT = Math.min(yT, p[1] - p[3]); yB = Math.max(yB, p[1] + p[3]); }
      // 画面の外へはみ出す分も計算しておく。端で切ると、ずらした輪郭に縦の段が出る
      const gx0 = Math.floor(x0 / g) - 2, gx1 = Math.ceil(x1 / g) + 2, gy0 = Math.floor(yT / g) - 2, gy1 = Math.ceil(yB / g) + 2;
      if (gx1 < 0 || gx0 >= bw || gy1 < 0 || gy0 >= bh) continue;
      const cw = gx1 - gx0 + 1, ch = gy1 - gy0 + 1, D = new Float32Array(cw * ch), Hf = new Float32Array(cw * ch);
      for (const [px, py, rx, ry] of pts) {
        const ax = Math.max(gx0, Math.floor((px - rx) / g)), bx = Math.min(gx1, Math.ceil((px + rx) / g)), ay = Math.max(gy0, Math.floor((py - ry) / g)), by = Math.min(gy1, Math.ceil((py + ry) / g));
        const hk = 0.5 + 0.5 * Math.min(1, ry / (h * 0.5)); // こぶ一つ一つの盛り上がり。陰影はこの高さから取る
        for (let y = ay; y <= by; y++) { const dy = (y * g - py) / ry, dy2 = dy * dy; for (let x = ax; x <= bx; x++) { const dx = (x * g - px) / rx, q = 1 - dx * dx - dy2; if (q > 0) { const i = (y - gy0) * cw + x - gx0, hq = Math.sqrt(q) * hk; D[i] += q; if (hq > Hf[i]) Hf[i] = hq; } } }
      }
      const sn = hash(k, 3, s.seed) & 1023, fB = 1 / (low ? 70 : Math.max(36, w * 0.2)), fS = 1 / (low ? 22 : 18), ax = low ? 0.25 : 1, baseY = cy + h * 0.1, V = new Float32Array(cw * ch), NS = new Float32Array(cw * ch);
      for (let iy = 0; iy < ch; iy++) for (let ix = 0; ix < cw; ix++) {
        const X = (gx0 + ix) * g, Y = (gy0 + iy) * g, nB = fbm(X * fB * ax, Y * fB, sn, 3), nS = fbm(X * fS * ax, Y * fS, sn + 9, 3), nW = fbm(X * fB * ax + 31.7, Y * fB + 11.3, sn + 5, 2);
        // 輪郭は雑音で場所をずらして崩す。丸を足しただけの縁は滑らかすぎる
        const jx = ix + Math.round((nB - 0.5) * (low ? w * 0.1 : h * 0.6) / g), jy = iy + Math.round((nW - 0.5) * (low ? h * 1.6 : h * 0.4) / g);
        const d0 = jx < 0 || jy < 0 || jx >= cw || jy >= ch ? 0 : D[jy * cw + jx];
        if (d0 <= 0) continue;
        let v = Math.min(d0, low ? 1.05 : 1.8) * (0.3 + 1.0 * nB) + (nS - 0.5) * (low ? 1.2 : 0.6) - 0.05;
        if (!low) v *= smooth(baseY + h * 0.16, baseY - h * 0.1, Y + (nS - 0.5) * h * 0.25); // 底は平らに切れる
        V[iy * cw + ix] = v > 0 ? v : 0; NS[iy * cw + ix] = low ? nS : Hf[jy * cw + jx] + (nS - 0.5) * 0.18;
      }
      let lx = xs - cx, ly = ysun - cy; { const m = Math.hypot(lx, ly) || 1; lx /= m; ly = ly / m - 0.8 * high; const m2 = Math.hypot(lx, ly) || 1; lx /= m2; ly /= m2; }
      const o1x = Math.round(lx * 3), o1y = Math.round(ly * 3), o2x = Math.round(lx * 9), o2y = Math.round(ly * 9);
      const at = (ix, iy) => { if (ix < 0 || iy < 0 || ix >= cw || iy >= ch) return 0; const v = V[iy * cw + ix]; return 2 * v / (1 + v); };
      const hAt = (ix, iy) => (ix < 0 || iy < 0 || ix >= cw || iy >= ch ? 0 : NS[iy * cw + ix]);
      const bodyK = low ? body : mix(body, shade, 0.22), shadeK = low ? shade : mix(shade, [116, 134, 170], 0.18 * (1 - c));
      const aMax = 1 - Math.pow(1 - al, low ? 4 : 6), litK = low ? (0.35 + 0.65 * near) * (1 - 0.75 * c) : 1, hz = 0.4 * Math.pow(1 - hgt, 2), hzC = s.pal.bot;
      const top = yT + h * 0.15, span = Math.max(6, baseY - top), hEff = Math.max(8, yB - yT);
      for (let iy = Math.max(0, -gy0); iy < ch && gy0 + iy < bh; iy++) for (let ix = Math.max(0, -gx0); ix < cw && gx0 + ix < bw; ix++) {
        const v0 = V[iy * cw + ix]; if (v0 <= 0.1) continue;
        const v = 2 * v0 / (1 + v0); let a = smooth(0.1, low ? 0.85 : 0.62, v0) * aMax; const X = (gx0 + ix) * g, Y = (gy0 + iy) * g;
        // 陽の側は濃さが落ちていく向き。細い縁取りにならないよう、雲全体にも陽の側から裏側への勾配を足す
        let L = (low ? 0.22 : 0.45) * (v - at(ix + o1x, iy + o1y)) + (low ? 0.4 : 0.7) * (v - at(ix + o2x, iy + o2y));
        if (L < 0) L *= smooth(0.1, 0.9, v0);
        if (low) L += 0.8 * ((Y - cy) / hEff * 2 * ly + (X - cx) / w * 2 * lx) + 0.1 + (NS[iy * cw + ix] - 0.5) * 1.5;
        else { const t = clamp((Y - top) / span); const hh = hAt(ix, iy); L = 0.5 * L + 1.8 * (hh - hAt(ix + o1x, iy + o1y)) + 1.0 * (hh - hAt(ix + o2x, iy + o2y)) + (0.45 - 1.15 * smooth(0.38, 1, t)) * (0.4 + 0.6 * high); } // 底は陰り、厚いところは灰色がかる
        if (L < 0 && !low) { const e = smooth(0.15, 1, v0); L *= 0.35 + 0.65 * e; a *= 0.55 + 0.45 * e; } // 陰の側の薄い縁は空に溶かす。灰色の輪郭線にしない
        let col = L > 0 ? mix(bodyK, lit, clamp(L * 1.4) * litK) : mix(bodyK, shadeK, clamp(-L * 1.4));
        if (hz > 0.01) col = mix(col, hzC, hz);
        const j = ((gy0 + iy) * bw + gx0 + ix) * 4, ia = 1 - a;
        buf[j] = col[0] * a + buf[j] * ia; buf[j + 1] = col[1] * a + buf[j + 1] * ia; buf[j + 2] = col[2] * a + buf[j + 2] * ia; buf[j + 3] = a + buf[j + 3] * ia;
      }
    }
    const cv = makeCanvas(bw, bh), cc = cv.getContext('2d'), im = cc.createImageData(bw, bh), d = im.data;
    for (let i = 0; i < bw * bh * 4; i += 4) { const a = buf[i + 3]; if (a < 0.004) continue; d[i] = buf[i] / a; d[i + 1] = buf[i + 1] / a; d[i + 2] = buf[i + 2] / a; d[i + 3] = a * 255; }
    cc.putImageData(im, 0, 0);
    ctx.imageSmoothingEnabled = true; ctx.drawImage(cv, 0, 0, bw, bh, 0, 0, bw * g, bh * g);
  }
  function vnoise(x, y, seed) {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const a = hash(xi, yi, seed) & 65535, b = hash(xi + 1, yi, seed) & 65535, c = hash(xi, yi + 1, seed) & 65535, e = hash(xi + 1, yi + 1, seed) & 65535;
    return (a + (b - a) * u + (c - a) * v + (a - b - c + e) * u * v) / 65535;
  }
  function fbm(x, y, seed, oct) { let sum = 0, a = 0.5, f = 1, tot = 0; for (let i = 0; i < oct; i++) { sum += a * vnoise(x * f, y * f, seed + i * 17); tot += a; a *= 0.5; f *= 2.03; } return sum / tot; }

  // ---------- 背景 ----------
  const BLD = [[218, 210, 196], [200, 192, 180], [230, 226, 218], [184, 178, 172], [186, 150, 128], [164, 170, 178], [136, 138, 146], [212, 196, 172], [190, 198, 204], [168, 136, 118], [236, 232, 226], [126, 136, 150]];
  const PITCH = 130, BLOCK = 110, NEAR = 1400;
  const ROOFS = [[150, 96, 84], [92, 124, 132], [84, 88, 98], [70, 98, 142], [98, 120, 92], [112, 86, 72], [136, 140, 148], [124, 64, 58]];
  const CARS = [[232, 232, 232], [198, 202, 206], [40, 42, 48], [84, 88, 98], [232, 232, 232], [44, 62, 110], [150, 46, 42], [212, 204, 184]];

  function baseBackground(ctx, W, H, s) {
    const y0 = s.y0, ppd = s.ppd, azL = s.azL, eye = s.eye, el = s.sun.el, c = overcast(s.cloud);
    const winter = s.month === 12 || s.month <= 3;
    // 積雪深(cm)。数がなければ「積雪あり」をほどほどの深さとみる。
    // 土や芝や屋根は数 cm でまだらに白くなり 20 cm ほどで覆われる。車道は融けて濡れた黒のままで、深くなると踏み固められて白っぽくなる
    const depth = s.snowDepth != null ? Math.max(0, s.snowDepth) : s.snowCover ? 40 : 0, snow = depth > 0;
    const cov = snow ? 0.5 + 0.5 * smooth(0, 18, depth) : 0, roadW = smooth(8, 50, depth), pile = smooth(10, 80, depth), roofF = smooth(0, 15, depth);
    const shadowC = mix([14, 18, 40], [44, 60, 112], cov);
    const PX = (u, v) => { let a = Math.atan2(-u, v) / RAD; if (a < 0) a += 360; return (a - azL) * ppd; };
    const PY = (d, h) => y0 - Math.atan((h - eye) / d) / RAD * ppd;
    const P = (u, v, h) => [PX(u, v), PY(Math.hypot(u, v), h)];

    // 光
    const dayA = smooth(-9, 4, el), sunK = smooth(-1.5, 3.5, el) * Math.pow(1 - c, 1.5), night = 1 - smooth(-5.5, 2.5, el);
    const sunC = ramp([[-2, [255, 118, 66]], [1, [255, 158, 88]], [5, [255, 204, 146]], [15, [255, 238, 212]], [40, [255, 250, 240]]], el);
    const norm = col => { const m = Math.max(col[0], col[1], col[2], 1); return col.map(v => v * 255 / m); };
    const high = smooth(2, 14, el);
    // 壁は天頂寄りの冷たい空、屋根は地平寄りの明るい空を受ける。夕方に壁が青く沈み屋根だけ色づく
    const wallTint = mix(norm(mix(s.pal.top, s.pal.bot, 0.3)), [255, 255, 255], lerp(0.2, 0.72, high));
    const roofTint = mix(norm(mix(s.pal.top, s.pal.bot, 0.7)), [255, 255, 255], lerp(0.3, 0.85, high));
    let nightAmb = mix([28, 32, 54], [56, 46, 48], c); nightAmb = nightAmb.map(v => v * (1 + 0.3 * cov));
    const ambLv = lerp(lerp(0.4, 0.53, high), 0.76, c), sunGain = lerp(0.7, 0.95, high);
    const amb = mix(nightAmb, wallTint.map(v => v * ambLv), dayA), ambR = mix(nightAmb.map(v => v * 1.25), roofTint.map(v => v * (ambLv + 0.16)), dayA);
    const ce = Math.cos(el * RAD), sa = Math.sin(s.sun.az * RAD), ca = Math.cos(s.sun.az * RAD), se = Math.max(0, Math.sin(el * RAD));
    const lamE = Math.max(0, sa * ce), lamS = Math.max(0, -ca * ce), lamN = Math.max(0, ca * ce);
    const lowSun = sunK * (1 - smooth(4, 18, el));
    const shadeA = (alb, lam, am, k = sunGain) => [alb[0] * (am[0] + sunC[0] * sunK * lam * k) / 255, alb[1] * (am[1] + sunC[1] * sunK * lam * k) / 255, alb[2] * (am[2] + sunC[2] * sunK * lam * k) / 255];
    const shadeC = (alb, lam) => shadeA(alb, lam, amb), shadeR = (alb, lam) => shadeA(alb, lam, ambR, 0.5);
    const bounce = night * (1 + 0.7 * cov); // 街灯が路面（とくに雪）を照らし返す分
    const fogL = 24000 * Math.pow(1 - clamp(s.haze), 2.5) * lerp(1, 0.6, lowSun) + 1400;
    const fogN = Math.ceil(s.azR - azL) + 16, fogTab = []; for (let a = 0; a <= fogN; a++) fogTab.push(horizonColor(s, azL - 6 + a));
    const fogC = az => fogTab[clamp(Math.round(az - azL + 6), 0, fogN)];
    const fogF = d => Math.min(0.97, 1 - Math.exp(-d / fogL));
    const hazed = (col, d, az) => mix(col, fogC(az), fogF(d));
    const azOf = (u, v) => { const a = Math.atan2(-u, v) / RAD; return a < 0 ? a + 360 : a; };
    // 逆光の照り返し: 太陽の方角にある屋根や雪面だけが光る
    const sheen = az => lowSun * Math.exp(-Math.pow((az - s.sun.az) / 24, 2));

    paintMountains();

    // 地面の下塗り。山裾を霞ませるため上端は透明から始める
    const groundAlb = mix([112, 114, 114], [226, 232, 242], cov), wetStreet = mix([88, 90, 98], [70, 74, 84], smooth(0, 4, depth)), streetAlb = mix(wetStreet, [206, 214, 228], roadW);
    const gLit = alb => shadeR(alb, se + 0.22 * lowSun).map((v, k) => v + bounce * [30, 21, 12][k]);
    const fogMid = fogC(266);
    {
      const g = ctx.createLinearGradient(0, y0 - 6, 0, H), span = H - y0 + 6, st = (y, col, a = 1) => g.addColorStop(clamp((y - y0 + 6) / span), rgb(col, a));
      const farC = mix(gLit(mix([84, 100, 92], [214, 222, 234], cov)), fogMid, fogF(9000));
      st(y0 - 6, farC, 0); st(y0 + 5, farC, 0.9); st(y0 + 11, farC, 1);
      for (const d of [6000, 3500, 2000, 1200, 700, 400, 250]) st(PY(d, 0), mix(gLit(streetAlb), fogMid, fogF(d)));
      ctx.fillStyle = g; ctx.fillRect(0, y0 - 6, W, H - y0 + 6);
    }

    // ---- 街のモデル（u=西へ m, v=北へ m。碁盤の目）----
    const colU = i => (i >= 0 ? 750 : 680) + PITCH * i, rowV = j => -150 + PITCH * j;
    const artC = i => ((i % 4) + 4) % 4 === 0, artR = j => ((j % 4) + 4) % 4 === 2;
    const items = [], blocks = [], shadows = [], decals = [];
    const sdU = sa * ce, sdV = -ca * ce; // 影の伸びる向き（太陽の反対）を u,v で
    const shLen = h => Math.min(h / Math.max(0.03, Math.tan(Math.max(el, 0.5) * RAD)), 300);
    const limit = az => Math.min(9500, ridgeAt(s, az).dist * 0.8);
    const iMax = Math.ceil(9500 / PITCH), iLo = azL < 190 ? -Math.ceil(9500 / PITCH) - 6 : -4, jLo = -Math.ceil(9500 / PITCH), jHi = Math.ceil(7600 / PITCH);
    for (let i = iLo; i <= iMax; i++) for (let j = jLo; j <= jHi; j++) {
      let u0 = colU(i), u1 = u0 + BLOCK, v0 = rowV(j), v1 = v0 + BLOCK;
      if (artC(i)) u0 += 9; if (artC(i + 1)) u1 -= 9; if (artR(j)) v0 += 9; if (artR(j + 1)) v1 -= 9;
      const uc = (u0 + u1) / 2, vc = (v0 + v1) / 2, d = Math.hypot(uc, vc), az = azOf(uc, vc);
      if (d < 210 || az < azL - 4 || az > s.azR + 4) continue;
      const lim = limit(az); if (d > lim) continue;
      const b = { i, j, u0, u1, v0, v1, uc, vc, d, az, r: rng(hash(i, j, s.seed)), edge: smooth(lim * 0.72, lim, d) };
      b.park = j === 0 && i >= 0 && i <= 11;
      b.station = j === 7 && i >= 2 && i <= 4;
      blocks.push(b);
    }

    const addBox = (u0, u1, v0, v1, h, o) => {
      const d = Math.hypot(u0, v0 < 0 && v1 > 0 ? 0 : Math.min(Math.abs(v0), Math.abs(v1)));
      items.push(Object.assign({ t: 0, d, u0, u1, v0, v1, h, z: 0 }, o));
      if (d < 2400) shadows.push([u0, u1, v0, v1, h + (o.pitch ? o.pitch.rh * 0.6 : 0)]);
      return d;
    };
    // ---- 手前（東側）の街: 敷地ごとに戸建て・小さなビル・駐車場・庭を混ぜる ----
    const cutsOf = (n, r, jit) => { const c = [0]; for (let k = 1; k < n; k++) c.push((k + (r() - 0.5) * jit) / n); c.push(1); return c; };
    const nearD = (u, v0, v1) => Math.hypot(u, v0 < 0 && v1 > 0 ? 0 : Math.min(Math.abs(v0), Math.abs(v1)));
    function car(r, u, v, alongU, parked) {
      const L = 4.2 + r() * 0.5, wd = 1.75, col = CARS[Math.floor(r() * r() * CARS.length)], h = r() < 0.2 ? 1.9 : 1.45;
      const o = alongU ? { u0: u, u1: u + L, v0: v, v1: v + wd } : { u0: u, u1: u + wd, v0: v, v1: v + L };
      items.push(Object.assign({ t: 0, d: nearD(o.u0, o.v0, o.v1), h, z: 0, alb: col, style: 3, rs: 0, car: 1, ra: (r() < 0.5 && snow && parked) ? null : mix(col, [150, 156, 166], 0.35) }, o));
      return o;
    }
    function equip(r, u0, u1, v0, v1, h, d0, alb, calm) {
      const wu = u1 - u0, wv = v1 - v0; if (wu < 9 || wv < 7) return;
      const top = (pu, pv, w, l, hh, al) => items.push({ t: 0, d: d0 - 0.4 - 0.3 * (1 - (pu - u0) / wu), u0: pu, u1: pu + w, v0: pv, v1: pv + l, h: h + hh, z: h, alb: al, style: 3, rs: 0.5, calm });
      if (r() < 0.62) { const w = 3.5 + r() * 4, l = 3.5 + r() * 4; top(lerp(u0 + 1.5, u1 - w - 1.5, r()), lerp(v0 + 1.5, v1 - l - 1.5, r()), w, l, 2.6 + r() * 1.4, mix(alb, [150, 150, 150], 0.4)); } // 塔屋
      if (r() < 0.6) { // 室外機の列
        const n = 2 + Math.floor(r() * 5), al = r() < 0.5, pu = lerp(u0 + 1.5, u1 - (al ? n * 1.9 : 1.3) - 1.5, r()), pv = lerp(v0 + 1.5, v1 - (al ? 2.2 : n * 2.9) - 1.5, r());
        if (pu > u0 + 1 && pv > v0 + 1) for (let k = 0; k < n; k++) top(pu + (al ? k * 1.9 : 0), pv + (al ? 0 : k * 2.9), al ? 1.2 : 1.1, al ? 2.1 : 2.2, 1.3, [188, 190, 192]);
      }
      if (r() < 0.22 && wu > 14) { const pu = lerp(u0 + 2, u1 - 5, r()), pv = lerp(v0 + 2, v1 - 5, r()); top(pu, pv, 2.8, 2.8, 2.6, [208, 212, 216]); } // 受水槽
    }
    // 鉄板屋根の色は日に焼けて褪せている。原色のままだと模型に見える
    const roofPick = r => mix(ROOFS[Math.floor(r() * ROOFS.length)], [132, 130, 130], 0.25 + 0.35 * r());
    function carLight(u, v, tail) { if (night > 0.05) items.push({ t: 1, d: Math.hypot(u, v) - 3, u, v, car: 1, tail }); }
    function nearBlock(b, sightline) {
      const r = rng(hash(b.i, b.j, s.seed + 77)), { u0, u1, v0, v1 } = b, cap = sightline ? 18 : 30;
      const uc = cutsOf(r() < 0.4 ? 3 : 2, r, 0.4);
      for (let a = 0; a + 1 < uc.length; a++) {
        const vc = cutsOf(2 + Math.floor(r() * 3.4), r, 0.6);
        for (let k = 0; k + 1 < vc.length; k++) lot(r, lerp(u0, u1, uc[a]) + (a ? 1.2 : 0), lerp(u0, u1, uc[a + 1]) - 1.2, lerp(v0, v1, vc[k]) + (k ? 1 : 0), lerp(v0, v1, vc[k + 1]) - 1, cap);
      }
    }
    function trees(r, a0, a1, c0, c1, n) {
      for (let k = 0; k < n; k++) { const u = lerp(a0 + 2, a1 - 2, r()), v = lerp(c0 + 2, c1 - 2, r()); items.push({ t: 2, d: Math.hypot(u, v), u, v, rad: 2.6 + r() * 2.6, con: r() < 0.35, q: r() }); }
    }
    function lot(r, a0, a1, c0, c1, cap) {
      const t = r(), wu = a1 - a0, wv = c1 - c0;
      if (wu < 8 || wv < 6) return;
      if (t < 0.13) { // 月極駐車場
        decals.push({ k: 0, a0, a1, c0, c1, q: r() });
        for (let u = a0 + 1.5, row = 0; u + 5 < a1; u += row % 2 ? 5.4 : 10.8, row++) for (let v = c0 + 1.2; v + 2 < c1 - 0.8; v += 2.6) if (r() < 0.5) car(r, u, v, true, true);
        return;
      }
      if (t < 0.19) { decals.push({ k: 1, a0, a1, c0, c1, q: r() }); trees(r, a0, a1, c0, c1, 1 + Math.floor(r() * 4)); return; }
      if (t < 0.5) { // 戸建て。札幌に多い陸屋根（無落雪）と三角屋根を混ぜる
        decals.push({ k: 1, a0, a1, c0, c1, q: r() });
        const nu = Math.max(1, Math.round(wu / 15)), nv = Math.max(1, Math.round(wv / 13));
        for (let iu = 0; iu < nu; iu++) for (let iv = 0; iv < nv; iv++) {
          const x0 = lerp(a0, a1, iu / nu), x1 = lerp(a0, a1, (iu + 1) / nu), y0c = lerp(c0, c1, iv / nv), y1c = lerp(c0, c1, (iv + 1) / nv);
          if (r() < 0.12) { if (r() < 0.6) trees(r, x0, x1, y0c, y1c, 1); continue; }
          const w = Math.min(x1 - x0 - 3, 7.5 + r() * 4), l = Math.min(y1c - y0c - 2.5, 6.5 + r() * 4.5); if (w < 5 || l < 5) continue;
          const pu = lerp(x0 + 1, x1 - w - 1, r()), pv = lerp(y0c + 1, y1c - l - 1, r()), h = r() < 0.15 ? 3.6 : 5.6 + r() * 2.4;
          const flat = r() < 0.42, pitch = flat ? null : { rh: 1.5 + r() * 2, ax: r() < 0.5 ? 0 : 1 };
          addBox(pu, pu + w, pv, pv + l, h, { alb: BLD[Math.floor(r() * BLD.length)], style: 5, rs: r(), pitch, ra: roofPick(r), scv: 0.5 + 0.5 * r() });
          if (r() < 0.3 && pu - x0 > 3) car(r, x0 + 0.6, pv + r() * (l - 2), false, true);
          if (r() < 0.22) trees(r, x0, x1, y0c, y1c, 1);
        }
        return;
      }
      const q2 = r(), q3 = r(), q4 = r(), alb = BLD[Math.floor(q2 * BLD.length) % BLD.length];
      if (t < 0.6) { // 倉庫・店舗: 低く広い鉄板屋根
        const m = 1.5 + r() * 3, h = 5 + r() * 4;
        addBox(a0 + m, a1 - m - r() * 6, c0 + m, c1 - m, h, { alb, style: 5, rs: r(), pitch: { rh: 1.2 + r() * 1.6, ax: wu > wv ? 0 : 1 }, ra: roofPick(r), scv: 0.7 + 0.3 * r() });
        return;
      }
      const m = 1.5 + r() * 3.5, front = r() < 0.32 ? 5.5 + r() * 7 : 0;
      const bu0 = a0 + m * 0.6 + front, bu1 = a1 - m * 0.6 - r() * r() * 10, bv0 = c0 + m, bv1 = c1 - m - (r() < 0.25 ? r() * 8 : 0);
      if (bu1 - bu0 < 8 || bv1 - bv0 < 6) { decals.push({ k: 1, a0, a1, c0, c1, q: r() }); return; }
      const h = Math.min(cap, 11 * (0.5 + 1.7 * q3 * q3 + 0.45 * q4)), q5 = r();
      const style = h > 11 && q5 < 0.4 ? 4 : q5 < 0.55 ? 2 : q5 < 0.8 ? 1 : 0;
      const bd = addBox(bu0, bu1, bv0, bv1, h, { alb, style, rs: r(), det: 1 });
      if (front) { decals.push({ k: 2, a0, a1: bu0 - 0.5, c0, c1, q: r() }); for (let v = c0 + 1.5; v + 2 < c1 - 1; v += 2.7) if (r() < 0.45) car(r, a0 + 0.8, v, true, true); }
      if (r() < 0.24 && h + 7 <= cap && bu1 - bu0 > 16 && bv1 - bv0 > 12) { // 上の階が一段引っ込む
        const f0 = r() < 0.5 ? 0 : 0.3 + r() * 0.2, g0 = r() < 0.5 ? 0 : 0.25 + r() * 0.2, uu0 = lerp(bu0, bu1, f0), uu1 = f0 ? bu1 : lerp(bu0, bu1, 0.55 + r() * 0.2), vv0 = lerp(bv0, bv1, g0), vv1 = g0 ? bv1 : lerp(bv0, bv1, 0.6 + r() * 0.25);
        items.push({ t: 0, d: bd - 0.2, u0: uu0, u1: uu1, v0: vv0, v1: vv1, h: h + 3.7 * (1 + Math.floor(r() * 2.4)), z: h, alb, style, rs: r(), up: 1 });
      } else equip(r, bu0, bu1, bv0, bv1, h, bd, alb, false);
    }
    for (const b of blocks) {
      const r = b.r, { u0, u1, v0, v1, d, uc, vc } = b;
      if (b.park) { addParkTrees(b); addLights(b); continue; }
      if (b.station) {
        addBox(u0 - 10, u1 + 10, v0 + 8, v1 - 6, 46, { alb: [198, 194, 190], style: 1, rs: r() });
        if (b.i === 3) addBox(u0 + 16, u0 + 62, v0 + 26, v0 + 84, 173, { alb: [176, 186, 198], style: 2, rs: r(), tower: 1 });
        addLights(b); continue;
      }
      const cbd = Math.exp(-Math.pow((uc - 1350) / 520, 2) - Math.pow((vc - 100) / 720, 2)), inner = Math.exp(-Math.pow(d / 2600, 2));
      let mean = 7.5 + 17 * inner + 36 * cbd;
      const east = b.i < 0, sightline = east && (b.j === 0 || b.j === 1);
      if (east) mean = 11;
      if (east && d < NEAR) { nearBlock(b, sightline); addLights(b); continue; }
      const far = d > 2600, vfar = d > 5200;
      const nu = far ? 1 : 2, nv = vfar ? 1 + Math.floor(r() * 2) : far ? 2 + Math.floor(r() * 2) : d < 800 ? 3 + Math.floor(r() * 3) : 2 + Math.floor(r() * 2.6);
      const cuts = [0]; for (let k = 1; k < nv; k++) cuts.push((k + (r() - 0.5) * 0.5) / nv); cuts.push(1);
      for (let a = 0; a < nu; a++) for (let k = 0; k < nv; k++) {
        const q = r(), q2 = r(), q3 = r(), q4 = r(), q5 = r();
        if (q < 0.1 + 0.5 * b.edge + (vfar ? 0.2 : 0)) continue; // 空き地・駐車場
        const m = 2 + q2 * 4;
        let bu0 = lerp(u0, u1, a / nu) + (a ? 3 : 0) + (far ? q3 * 30 : m * 0.6), bu1 = lerp(u0, u1, (a + 1) / nu) - (a < nu - 1 ? 3 : 0) - (far ? q4 * 30 : m * 0.6 + q4 * q4 * 16);
        let bv0 = lerp(v0, v1, cuts[k]) + m, bv1 = lerp(v0, v1, cuts[k + 1]) - m;
        if (bu1 - bu0 < 8 || bv1 - bv0 < 6) continue;
        let h = mean * (0.42 + 1.25 * q3 * q3 + 0.3 * q4), tower = 0;
        if (!east && d > 620 && q5 < 0.035 + 0.11 * cbd + 0.03 * inner) { h = 62 + 70 * q4 * (0.5 + 0.5 * cbd + 0.3 * inner); tower = 1; const sx = (bu1 - bu0) * 0.14, sy = (bv1 - bv0) * 0.12; bu0 += sx; bu1 -= sx; bv0 += sy; bv1 -= sy; }
        if (east) h = Math.min(h, sightline ? 18 : 30);
        if (vfar) h = Math.min(h, 34);
        const alb = BLD[Math.floor(q2 * BLD.length) % BLD.length];
        // 中層の集合住宅はバルコニーの帯にする。乱数の列を変えると遠景の塔の並びが変わるので、ここは既存の値から決める
        const style = q5 > 0.8 ? 2 : !tower && h > 14 && q2 > 0.62 ? 4 : q4 > 0.5 ? 1 : 0;
        const bd = addBox(bu0, bu1, bv0, bv1, h, { alb, style, rs: q, tower, calm: d < 520 });
        if (!far && h < eye) equip(rng(hash(Math.round(bu0), Math.round(bv0), s.seed + 31)), bu0, bu1, bv0, bv1, h, bd, alb, d < 520);
      }
      addLights(b);
      if (!snow && !far && r() < 0.25) items.push({ t: 2, d: d - 20, u: u0 - 4, v: lerp(v0, v1, r()), rad: 4 + r() * 3 });
    }
    function addLights(b) {
      if (night < 0.03) return;
      const { u0, u1, v0, v1, d, i, j } = b;
      if (d < 3400) {
        const st = d < 1600 ? 27 : 36;
        for (let u = u0 + 6; u < u1; u += st) items.push({ t: 1, d: Math.hypot(u, v0 - 10), u, v: v0 - (artR(j) ? 16 : 8), art: artR(j) });
        for (let v = v0 + 6; v < v1; v += st) items.push({ t: 1, d: Math.hypot(u0 - 10, v), u: u0 - (artC(i) ? 16 : 8), v, art: artC(i) });
      } else {
        const q = b.r();
        // 遠くは幹線だけを光の線にする。建物に隠れるはずの分も、絵として少し見せる
        if (artR(j)) for (let u = u0; u < u0 + PITCH; u += 40) items.push({ t: 1, d: Math.hypot(u, v0) - 150, u, v: v0 - 16, art: 1, far: 1 });
        if (artC(i)) for (let v = v0; v < v0 + PITCH; v += 40) items.push({ t: 1, d: Math.hypot(u0, v) - 150, u: u0 - 16, v, art: 1, far: 1 });
        else if (q < 0.5 * (1 - b.edge)) items.push({ t: 1, d: d - 60, u: u0 + q * 200, v: v0 + q * 173 % 110, far: 1 });
      }
    }
    function addParkTrees(b) {
      // 大通公園: 南北の縁に並木、内側に木立の塊。真ん中は芝と園路を見せるために空けておく
      const r = b.r, T = (u, v, rad, ht, con) => items.push({ t: 2, d: Math.hypot(u, v), u, v, rad, ht, con, park: 1 });
      for (const sg of [0, 1]) for (let u = b.u0 + 3 + r() * 5; u < b.u1 - 2; u += 7 + r() * 7) {
        if (r() < 0.14) { u += 6 + r() * 10; continue; }
        const v = sg ? b.v1 - 4 - r() * 6 : b.v0 + 4 + r() * 6; T(u, v, 4.2 + r() * 4, 2.5 + r() * 3.5, r() < 0.07);
      }
      for (let k = 1 + Math.floor(r() * 2.4); k > 0; k--) {
        const cu = lerp(b.u0 + 12, b.u1 - 12, r()), sg = r() < 0.5 ? -1 : 1, cv = b.vc + sg * (20 + r() * 16), big = 5 + r() * 4;
        for (let m = 2 + Math.floor(r() * 3); m > 0; m--) T(cu + (r() - 0.5) * 22, cv + (r() - 0.5) * 9, big * (0.55 + 0.5 * r()), 2.5 + r() * 3.5, r() < 0.12);
      }
      b.feat = b.i % 2 === 0 && b.i >= 2 && b.i <= 6 ? 1 : r() < 0.6 ? 2 : 0; // 1: 噴水の広場 2: 花壇
    }
    { // 創成川沿いの並木
      const r = rng(hash(3, 9, s.seed));
      // 等間隔の同じ丸にならないよう、二三本ずつの塊と切れ目を作る
      for (const u of [689, 725]) for (let v = -1500; v < 1100;) {
        const m = 1 + Math.floor(r() * 3.2), big = 3.2 + r() * 3.6;
        for (let k = 0; k < m; k++) { items.push({ t: 2, d: Math.hypot(u, v), u: u + (r() - 0.5) * 5, v, rad: big * (0.7 + 0.45 * r()), ht: 1.5 + r() * 3 }); v += 5 + r() * 5; }
        v += 4 + r() * r() * 34;
      }
    }

    // ---- 地表: 街区・公園・川 ----
    const groundPoly = pts => {
      ctx.beginPath();
      for (let k = 0; k < pts.length; k++) {
        const a = pts[k], b = pts[(k + 1) % pts.length], n = Math.max(1, Math.ceil(Math.abs(PX(a[0], a[1]) - PX(b[0], b[1])) / 36));
        for (let t = 0; t < n; t++) { const u = lerp(a[0], b[0], t / n), v = lerp(a[1], b[1], t / n), x = PX(u, v), y = PY(Math.hypot(u, v), 0); if (!k && !t) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
      }
      ctx.closePath();
    };
    const rect = (u0, u1, v0, v1) => [[u0, v0], [u0, v1], [u1, v1], [u1, v0]];
    const parkAlb = mix(s.month >= 10 && s.month <= 11 ? [128, 120, 80] : winter ? [118, 112, 92] : [88, 122, 80], [236, 241, 248], cov);
    for (const b of blocks) {
      if (b.d > 3000) continue;
      const alb = b.park ? parkAlb : mix(groundAlb, [120, 114, 104], cov > 0.999 ? 0 : b.r() * 0.5 * (1 - cov));
      const col = shadeR(alb, se + 0.22 * lowSun).map((v, k) => v + bounce * (b.park ? 0.4 : 0.7) * [30, 21, 12][k]);
      ctx.fillStyle = rgb(hazed(col, b.d, b.az)); groundPoly(rect(b.u0, b.u1, b.v0, b.v1)); ctx.fill();
      if (b.park && !snow && b.d < 2400) { // 芝のむら、園路、花壇、噴水。奥行きは強く縮むので、どれも東西に長い大きな面で置く
        const pr = rng(hash(b.i, 5, s.seed + 23)), gp = (alb, a0, a1, c0, c1, al) => { ctx.fillStyle = rgb(hazed(shadeR(alb, se + 0.22 * lowSun), b.d, b.az), al); groundPoly(rect(a0, a1, c0, c1)); ctx.fill(); };
        for (let k = 0; k < 8; k++) { const du = 16 + pr() * 44, dv = 7 + pr() * 20, u = lerp(b.u0, b.u1 - du, pr()), v = lerp(b.v0 + 3, b.v1 - 3 - dv, pr()), t = pr(); gp(t < 0.45 ? mix(parkAlb, [156, 172, 98], 0.55) : t < 0.8 ? mix(parkAlb, [50, 82, 58], 0.5) : mix(parkAlb, [150, 140, 100], 0.45), u, u + du, v, v + dv, 0.3 + 0.3 * pr()); }
        const pathC = [198, 190, 172];
        gp(pathC, b.u0 + 6, b.u1 - 6, b.vc - 4, b.vc + 4, 0.8); gp(pathC, b.uc - 2.5, b.uc + 2.5, b.v0 + 4, b.v1 - 4, 0.6);
        if (b.feat === 1) {
          gp(mix(pathC, [214, 208, 196], 0.5), b.uc - 24, b.uc + 24, b.vc - 17, b.vc + 17, 0.85);
          gp(mix(mix(s.pal.top, s.pal.bot, 0.5), [120, 150, 170], 0.5), b.uc - 11, b.uc + 11, b.vc - 9, b.vc + 9, 0.9);
          items.push({ t: 3, d: Math.hypot(b.uc, b.vc), u: b.uc, v: b.vc, hh: 6 + pr() * 3 });
        } else if (b.feat === 2) {
          const FL = [[196, 92, 100], [216, 176, 84], [204, 150, 184], [228, 224, 212], [176, 96, 150]];
          for (let k = 2 + Math.floor(pr() * 3); k > 0; k--) { const du = 12 + pr() * 16, u = lerp(b.u0 + 10, b.u1 - 10 - du, pr()), sg = pr() < 0.5 ? -1 : 1, v = b.vc + sg * (6 + pr() * 5); gp(mix(FL[Math.floor(pr() * FL.length)], parkAlb, 0.3), u, u + du, Math.min(v, v + sg * (4 + pr() * 3)), Math.max(v, v + sg * (4 + pr() * 3)), 0.8); }
        }
      }
    }
    {
      const bank = mix(winter ? [112, 108, 92] : [78, 122, 76], [232, 238, 246], cov);
      ctx.fillStyle = rgb(hazed(shadeR(bank, se + 0.2 * lowSun), 800, 270)); groundPoly(rect(684, 730, -1900, 1300)); ctx.fill();
      const water = mix(mix(s.pal.top, s.pal.bot, 0.45), [20, 30, 44], 0.45);
      ctx.fillStyle = rgb(hazed(water, 800, 270)); groundPoly(rect(701, 713, -1900, 1300)); ctx.fill();
    }

    // 敷地ごとの地面: 庭の雪は踏まれず白く、駐車場は踏み固められて灰色がかる
    const litG = (alb, d, az, k) => hazed(shadeR(alb, se + 0.22 * lowSun).map((v, i) => v + bounce * k * [30, 21, 12][i]), d, az);
    const strip = (u0, u1, v0, v1, col, a) => { ctx.fillStyle = rgb(col, a); groundPoly(rect(u0, u1, v0, v1)); ctx.fill(); };
    for (const dc of decals) {
      const uc = (dc.a0 + dc.a1) / 2, vc = (dc.c0 + dc.c1) / 2, d = Math.hypot(uc, vc), az = azOf(uc, vc), q = dc.q, r = rng(hash(Math.round(dc.a0 * 5), Math.round(dc.c0 * 5), s.seed + 13));
      const alb = dc.k === 1 ? mix(mix(mix(parkAlb, [122, 122, 106], 0.45), [138, 126, 106], q * 0.8), mix([240, 244, 251], [224, 231, 243], q), cov) : mix(mix([82, 84, 90], [106, 106, 108], q), mix([200, 207, 222], [182, 189, 204], q), snow ? 0.3 * cov + 0.7 * roadW : 0);
      strip(dc.a0, dc.a1, dc.c0, dc.c1, litG(alb, d, az, 0.7), 1);
      if (dc.k !== 0) continue;
      if (depth >= 5) { // 除雪するほど積もってから。寄せた雪山は深いほど大きい
        for (let u = dc.a0 + 6.5; u + 3 < dc.a1; u += 10.8) strip(u, u + 3.2, dc.c0 + 1, dc.c1 - 1, litG(mix([70, 74, 84], [158, 165, 184], roadW), d, az, 0.7), 0.5); // 通路のわだち
        const ps = 2.5 + 4 * pile, cu = r() < 0.5 ? dc.a0 : dc.a1 - ps, cv = r() < 0.5 ? dc.c0 : dc.c1 - ps * 1.2; strip(cu, cu + ps, cv, cv + ps * 1.2, litG([246, 249, 253], d, az, 0.5), 0.9); // 隅に寄せた雪
      } else for (let v = dc.c0 + 1; v < dc.c1 - 0.5; v += 2.6) for (let u = dc.a0 + 1.2, row = 0; u + 5 < dc.a1; u += row % 2 ? 5.4 : 10.8, row++) strip(u, u + 4.8, v - 0.15, v + 0.15, litG([210, 210, 204], d, az, 0.7), 0.22 * (1 - cov));
    }
    // 手前の通り: 夏は車線と歩道、冬はわだちと路肩の雪山。遠くでは見えないので近い街区だけ
    for (const b of blocks) {
      if (b.d > 1700) continue;
      const r = rng(hash(b.i, b.j, s.seed + 19)), fade = 1 - smooth(900, 1700, b.d), aR = artR(b.j), aC = artC(b.i), vC = rowV(b.j) - 10, uC = colU(b.i) - 10;
      const ua = colU(b.i) - 20, ub = colU(b.i) + BLOCK, va = rowV(b.j), vb = rowV(b.j) + BLOCK, d = b.d, az = b.az;
      const walk = litG(mix([150, 148, 142], [232, 237, 246], cov), d, az, 0.7), paint = litG([222, 222, 214], d, az, 0.7), rut = litG(mix([60, 64, 74], [160, 166, 184], roadW), d, az, 0.8), bank = litG([247, 249, 253], d, az, 0.5), bk = 0.55 + 0.8 * pile, pa = 1 - 0.7 * cov;
      // 東西の通りは奥へ伸びる線になる
      const hw = aR ? 19 : 10;
      if (depth >= 5) {
        for (const o of aR ? [-12, -8.5, -3.5, 3.5, 8.5, 12] : [-2.7, 2.7]) for (let u = ua; u < ub;) { const L = 20 + r() * 50, w2 = 0.8 + r() * 0.6; if (r() < 0.85) strip(u, Math.min(ub, u + L), vC + o - w2, vC + o + w2, rut, (0.3 + 0.3 * r()) * fade); u += L; }
        for (const sg of [-1, 1]) for (let u = ua + 20; u < ub;) { const L = 5 + r() * 14, w2 = (0.7 + r() * 1.1) * bk; if (r() < 0.75) strip(u, Math.min(ub, u + L), vC + sg * (hw - 1.4) - w2, vC + sg * (hw - 1.4) + w2, bank, (0.5 + 0.4 * r()) * fade * Math.min(1, bk)); u += L + r() * 3; }
      } else {
        strip(ua + 20, ub, vC - hw, vC - hw + 3.2, walk, 0.75 * fade); strip(ua + 20, ub, vC + hw - 3.2, vC + hw, walk, 0.75 * fade);
        if (aR) strip(ua, ub, vC - 0.3, vC + 0.3, paint, 0.3 * fade * pa);
        for (const o of aR ? [-10.5, -7, -3.5, 3.5, 7, 10.5] : [0]) for (let u = ua + r() * 6; u < ub; u += 14) strip(u, u + 6, vC + o - 0.22, vC + o + 0.22, paint, (Math.abs(o) === 7 ? 0.24 : 0.1) * fade * pa);
        if (b.d < 900) for (const u of [ua + 2, ua + 15]) for (let k = -3; k <= 3; k++) strip(u, u + 3, vC + k * 1.3 - 0.35, vC + k * 1.3 + 0.35, paint, 0.22 * fade * pa); // 横断歩道
      }
      for (let k = Math.floor(r() * (aR ? 5 : 2.4)); k > 0; k--) { const west = r() < 0.5, u = lerp(ua, ub - 5, r()), v = vC + (west ? -1 : 1) * (aR ? 2 + 3.4 * Math.floor(r() * 3) : 1.7) - 0.9; car(r, u, v, true, false); carLight(u, v + 0.9, west); }
      // 南北の通りは横に寝た帯
      if (b.i !== 0) {
        const hc = aC ? 19 : 10;
        if (depth >= 5) {
          for (const o of aC ? [-10, -4, 4, 10] : [-2.7, 2.7]) for (let v = va - 20; v < vb;) { const L = 20 + r() * 50; if (r() < 0.85) strip(uC + o - 1.3, uC + o + 1.3, v, Math.min(vb, v + L), rut, (0.3 + 0.3 * r()) * fade); v += L; }
          for (let v = va; v < vb;) { const L = 5 + r() * 14; if (r() < 0.75) strip(uC - hc + 0.3, uC - hc + 0.3 + (2.3 + r() * 1.5) * bk, v, Math.min(vb, v + L), bank, (0.5 + 0.4 * r()) * fade * Math.min(1, bk)); v += L + r() * 3; }
        } else {
          strip(uC - hc, uC - hc + 3.2, va, vb, walk, 0.75 * fade); strip(uC + hc - 3.2, uC + hc, va, vb, walk, 0.75 * fade);
          for (const o of aC ? [-7, 0, 7] : [0]) for (let v = va - 20 + r() * 6; v < vb; v += 14) strip(uC + o - 0.3, uC + o + 0.3, v, v + 6, paint, (o ? 0.1 : 0.24) * fade * pa);
        }
        for (let k = Math.floor(r() * (aC ? 4 : 2)); k > 0; k--) { const nb = r() < 0.5, v = lerp(va - 20, vb - 5, r()), u = uC + (nb ? -1 : 1) * (aC ? 2 + 3.4 * Math.floor(r() * 3) : 1.7) - 0.9; car(r, u, v, false, false); carLight(u + 0.9, v + (nb ? 4.4 : 0), !nb); }
      }
    }

    // 影は一つのパスにまとめて一度で塗る（重なりで濃くならないように）
    const quadPath = (a, b, c2, d2) => { // 向きを揃える。nonzero で塗るので、逆回りが重なると穴になる
      const ar = (b[0] - a[0]) * (c2[1] - a[1]) - (c2[0] - a[0]) * (b[1] - a[1]) + (c2[0] - a[0]) * (d2[1] - a[1]) - (d2[0] - a[0]) * (c2[1] - a[1]);
      const q = ar < 0 ? [a, d2, c2, b] : [a, b, c2, d2];
      ctx.moveTo(q[0][0], q[0][1]); ctx.lineTo(q[1][0], q[1][1]); ctx.lineTo(q[2][0], q[2][1]); ctx.lineTo(q[3][0], q[3][1]); ctx.closePath();
    };
    const shA = sunK * smooth(0.3, 3, el) * lerp(0.42, lerp(0.54, 0.46, cov), high);
    const roofSh = shA * smooth(5, 9, el), shGrid = new Map();
    if (roofSh > 0.03) for (const sh of shadows) { const key = Math.floor((sh[0] + sh[1]) / 260) * 4096 + Math.floor((sh[2] + sh[3]) / 260), a = shGrid.get(key); if (a) a.push(sh); else shGrid.set(key, [sh]); }
    if (shA > 0.02) {
      ctx.beginPath();
      const quad = quadPath;
      for (const [u0, u1, v0, v1, h] of shadows) {
        const L = shLen(h), du = sdU * L, dv = sdV * L;
        const cs = [[u0, v0], [u0, v1], [u1, v1], [u1, v0]].map(p => [P(p[0], p[1], 0), P(Math.max(120, p[0] + du), p[1] + dv, 0)]);
        for (let k = 0; k < 4; k++) quad(cs[k][0], cs[(k + 1) % 4][0], cs[(k + 1) % 4][1], cs[k][1]);
      }
      ctx.fillStyle = rgb(shadowC, shA); ctx.fill('nonzero');
    }

    // ---- 遠い順に描く ----
    items.sort((a, b) => b.d - a.d);
    const winWarm = [255, 208, 140], winCool = [226, 236, 255], lampC = [255, 178, 96];
    const lightsAdd = [];
    const veil = (dNear, a) => { // ここまで描いた遠景に霞を一枚かける
      ctx.save(); ctx.globalCompositeOperation = 'source-atop';
      const yb = PY(dNear, 0), g = ctx.createLinearGradient(0, y0 - 40, 0, yb);
      g.addColorStop(0, rgb(fogMid, a)); g.addColorStop(0.7, rgb(fogMid, a * 0.7)); g.addColorStop(1, rgb(fogMid, 0));
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, yb);
      const ga = glowAmt(s);
      if (ga > 0.02) {
        const xs = (s.sun.az - azL) * ppd, gg = ctx.createRadialGradient(xs, y0, 0, xs, y0, wu(s) * 0.3), gc = ramp(GLOW, el);
        gg.addColorStop(0, rgb(gc, Math.min(0.8, 2 * ga * a))); gg.addColorStop(1, rgb(gc, 0)); ctx.fillStyle = gg; ctx.fillRect(0, 0, W, yb);
      }
      ctx.restore();
    };
    const veils = [[1500, 0.1 + 0.12 * lowSun + 0.1 * s.haze], [520, 0.05 + 0.05 * s.haze]];
    let vi = 0;
    for (const it of items) {
      while (vi < veils.length && it.d < veils[vi][0]) { veil(veils[vi][0], veils[vi][1]); vi++; }
      if (it.t === 0) drawBox(it); else if (it.t === 1) drawLamp(it); else if (it.t === 2) drawTree(it); else drawJet(it);
    }

    function drawTree(it) {
      const d = it.d, az = azOf(it.u, it.v), x = PX(it.u, it.v), r = Math.max(1.2, it.rad / d / RAD * ppd), y = PY(d, it.rad + 2), yb = PY(d, 0);
      if (x < -20 || x > W + 20) return;
      const hq = hash(Math.round(it.u * 3), Math.round(it.v * 3), 9), q = (hq & 255) / 255, q2 = (hq >>> 8 & 255) / 255;
      const bare = snow || winter, fz = col => hazed(col, d, az);
      if (it.con) { // 針葉樹は冬も暗い緑のまま立つ
        const hgt = (yb - y) * 1.5 + r;
        ctx.fillStyle = rgb(fz(shadeC(mix([36, 60, 48], [52, 78, 56], q), 0.35 + 0.3 * se))); ctx.beginPath(); ctx.moveTo(x, yb - hgt); ctx.lineTo(x + r * 0.62, yb - hgt * 0.18); ctx.lineTo(x, yb); ctx.lineTo(x - r * 0.62, yb - hgt * 0.18); ctx.closePath(); ctx.fill();
        if (snow && r > 2) { ctx.fillStyle = rgb(fz(shadeR([236, 240, 248], se + 0.3)), 0.6 * cov); ctx.beginPath(); ctx.moveTo(x, yb - hgt); ctx.lineTo(x + r * 0.2, yb - hgt * 0.55); ctx.lineTo(x - r * 0.45, yb - hgt * 0.4); ctx.closePath(); ctx.fill(); }
        return;
      }
      if (bare) { // 葉の落ちた木: 遠くは細い影、近くは幹と枝の線
        const col = fz(shadeC(mix([70, 62, 66], [92, 80, 74], q), 0.2 + 0.3 * sunK));
        if (r < 2.6) { ctx.fillStyle = rgb(col, 0.4 + 0.25 * q); ctx.beginPath(); ctx.ellipse(x, y + r * 0.3, r * (0.3 + 0.2 * q2), r * 0.7, 0, 0, 7); ctx.fill(); return; }
        ctx.fillStyle = rgb(col, 0.16); ctx.beginPath(); ctx.ellipse(x, y, r * 0.8, r * 0.75, 0, 0, 7); ctx.fill();
        ctx.strokeStyle = rgb(col, 0.75); ctx.lineCap = 'round'; ctx.lineWidth = Math.max(0.9, r * 0.13);
        ctx.beginPath(); ctx.moveTo(x, yb); ctx.lineTo(x + (q - 0.5) * r * 0.2, y + r * 0.2); ctx.stroke();
        ctx.lineWidth = Math.max(0.6, r * 0.07); ctx.beginPath();
        for (let k = 0; k < 6; k++) { const a = -1.57 + (k - 2.5) * 0.42 + (((hq >>> (k * 3)) & 7) / 7 - 0.5) * 0.3, t0 = 0.25 + 0.1 * (k % 3); ctx.moveTo(x, lerp(yb, y, t0 + 0.5)); ctx.lineTo(x + Math.cos(a) * r * 0.85, y + Math.sin(a) * r * 0.8); }
        ctx.stroke(); ctx.lineCap = 'butt';
        return;
      }
      // 葉のある木: 樹冠をいくつかの房に分け、陰の側・地の色・陽の当たる房を重ねる。丸一つだと緑の点に見える
      const fall = s.month >= 10 && s.month <= 11, q3 = (hq >>> 16 & 255) / 255, q4 = (hq >>> 24 & 255) / 255;
      let leaf = mix(mix([40, 70, 46], [66, 88, 50], q), [36, 62, 56], q3 > 0.8 ? 0.6 : 0), hi = mix([84, 112, 64], [112, 124, 70], q2);
      if (fall && q > 0.4) { const t = clamp((q - 0.4) / 0.6 * q2 * 1.4); leaf = mix([126, 108, 60], [132, 82, 54], t); hi = mix([178, 150, 84], [172, 108, 68], t); }
      const sx = Math.sign(Math.sin((s.sun.az - az) * RAD)) || 1, hc = (it.ht != null ? it.ht : 2) + it.rad * 0.9, yc = PY(d, hc), ry = r * (it.ht != null ? 0.95 + 0.2 * q4 : 0.8), E = (ex, ey, rx2, ry2) => ctx.ellipse(ex, ey, Math.max(0.6, rx2), Math.max(0.6, ry2), 0, 0, 7);
      const dkC = fz(shadeC(mix(leaf, [20, 34, 40], 0.5), 0.1)), midC = fz(shadeC(leaf, 0.3 + 0.25 * se)), hiC = fz(shadeC(hi, 0.4 + 0.35 * sunK));
      if (shA > 0.03 && d < 2400) { // 地面に落ちる木の影
        const L = Math.min(hc / Math.max(0.12, Math.tan(Math.max(el, 1) * RAD)), 60), ps = P(Math.max(120, it.u + sdU * L * 0.6), it.v + sdV * L * 0.6, 0), rr = r * (1 + 0.25 * L / Math.max(4, it.rad));
        ctx.fillStyle = rgb(shadowC, shA * 0.85); ctx.beginPath(); E(ps[0], ps[1], rr, rr * clamp(eye / d * 1.3 + 0.1 * Math.abs(sdU) * L / Math.max(4, it.rad), 0.1, 0.6)); ctx.fill();
      }
      if (r > 3.2 && it.ht != null) { ctx.strokeStyle = rgb(fz(shadeC([60, 50, 44], 0.2)), 0.8); ctx.lineWidth = Math.max(0.8, r * 0.1); ctx.beginPath(); ctx.moveTo(x, yb); ctx.lineTo(x + (q - 0.5) * r * 0.2, yc + ry * 0.4); ctx.stroke(); }
      ctx.fillStyle = rgb(dkC, 0.95); ctx.beginPath(); E(x - sx * r * 0.14, yc + ry * 0.28, r * 0.88, ry * 0.66); ctx.fill();
      ctx.fillStyle = rgb(midC); ctx.beginPath(); E(x + (q - 0.5) * r * 0.3, yc - ry * 0.08, r * (0.74 + 0.2 * q2), ry * 0.7); E(x + (q2 - 0.5) * r * 1.1, yc + (q - 0.4) * ry * 0.5, r * 0.5, ry * 0.46); if (r > 2.5) E(x - (q3 - 0.5) * r * 1.0, yc - ry * (0.3 + 0.3 * q4), r * 0.46, ry * 0.42); ctx.fill();
      if (r > 1.8) { ctx.fillStyle = rgb(hiC, 0.78); ctx.beginPath(); E(x + sx * r * 0.3, yc - ry * 0.34, r * 0.5, ry * 0.36); if (r > 3) E(x + sx * r * 0.05 + (q3 - 0.5) * r * 0.5, yc - ry * 0.62, r * 0.34, ry * 0.24); ctx.fill(); }
      if (r > 4.5) { ctx.fillStyle = rgb(fz(shadeC(mix(hi, [255, 250, 220], 0.14), 0.8)), 0.45 * (0.4 + 0.6 * sunK)); ctx.beginPath(); E(x + sx * r * 0.42 + (q2 - 0.5) * r * 0.3, yc - ry * 0.46, r * 0.24, ry * 0.17); E(x + sx * r * 0.1, yc - ry * 0.72, r * 0.18, ry * 0.12); ctx.fill(); }
    }

    function drawJet(it) { // 噴水の水柱。遠くからは白い一刷毛
      const d = it.d, x = PX(it.u, it.v), yb = PY(d, 0.5), yt = PY(d, it.hh), w = Math.max(1.6, 5 / d / RAD * ppd), col = hazed(shadeR([238, 243, 250], se + 0.35), d, azOf(it.u, it.v));
      ctx.fillStyle = rgb(col, 0.5); ctx.beginPath(); ctx.ellipse(x, yb, w * 1.6, Math.max(1, w * 0.5), 0, 0, 7); ctx.fill();
      ctx.fillStyle = rgb(col, 0.85); ctx.beginPath(); ctx.ellipse(x, (yb + yt) / 2, w * 0.55, Math.max(1.5, (yb - yt) / 2), 0, 0, 7); ctx.fill();
    }

    function drawLamp(it) {
      const d = Math.hypot(it.u, it.v), x = PX(it.u, it.v);
      if (x < -10 || x > W + 10) return;
      const f = 1 - fogF(d);
      if (it.car) { // 走る車: 向かってくるのは白、遠ざかるのは赤
        const z = clamp(800 / d, 1.2, 2.6), y = PY(d, 0.8), col = it.tail ? [255, 70, 46] : [255, 244, 222];
        if (!it.tail && d < 1300) { const rr = 9 / d / RAD * ppd; puff(ctx, x, PY(d, 0), rr * 1.6, rr * 1.6 * clamp(eye / d * 1.6, 0.12, 0.6), [255, 236, 200], night * 0.3); }
        ctx.fillStyle = rgb(col, night * (0.6 + 0.4 * f)); ctx.fillRect(x - z * 0.9, y - z / 2, z * 0.7, z * 0.7); ctx.fillRect(x + z * 0.2, y - z / 2, z * 0.7, z * 0.7);
        return;
      }
      const y = PY(d, it.far ? 9 : 7), col = it.art ? mix(lampC, [255, 236, 214], 0.5) : lampC;
      if (it.far) { const z = d > 6000 ? 1.5 : 2.1; ctx.fillStyle = rgb(col, night * (0.5 + 0.5 * f)); ctx.fillRect(x - z / 2, y - z / 2, z, z); return; }
      const z = clamp(900 / d, 1.5, 3);
      if (d < 1100) { const r = 11 / d / RAD * ppd; puff(ctx, x, PY(d, 0), r * 1.5, r * 1.5 * clamp(eye / d * 1.6, 0.12, 0.6), snow ? mix(col, [255, 226, 200], 0.4) : col, night * (snow ? 0.3 : 0.2)); }
      ctx.fillStyle = rgb(col, night * 0.28 * f); ctx.beginPath(); ctx.arc(x, y, z * 1.9, 0, 7); ctx.fill();
      ctx.fillStyle = rgb(mix(col, [255, 250, 235], 0.6), night * (0.6 + 0.4 * f)); ctx.fillRect(x - z / 2, y - z / 2, z, z);
    }

    function drawBox(b) {
      const { u0, u1, v0, v1, h, z } = b, d = b.d;
      const side = v0 > 0 ? -1 : v1 < 0 ? 1 : 0; // 見える側面: 北側の建物は南面、南側は北面
      const vs = side < 0 ? v0 : v1;
      const xa = PX(u0, v0), xb = PX(u0, v1);
      if (Math.max(xa, xb) < -200 || Math.min(xa, xb) > W + 200) return;
      const az = azOf(u0, (v0 + v1) / 2), hq = hash(Math.round(u0 * 7), Math.round(v0 * 7), s.seed + 5), r = rng(hq);
      const calm = b.calm ? 0.3 : 0;
      // 車は昼の乾いた路面では色を路面に寄せる。白や原色の点が並ぶと模型に見える
      const alb = b.car && !snow ? mix(b.alb, [104, 106, 112], 0.6 * dayA) : calm ? mix(b.alb, [150, 150, 152], calm) : b.alb;
      const rq = b.rs || 0, bareRoof = b.ra || (rq < 0.1 ? [150, 96, 84] : rq < 0.18 ? [92, 124, 132] : rq < 0.26 ? [84, 88, 98] : mix(alb, [150, 150, 152], 0.55));
      // 雪の白さは屋根ごとに少し違う（積もってからの日数、煤け、日陰）
      // 薄い雪は暖房の効いた屋根から先に融けるので、白い屋根は一部だけ。残った雪も地が透けて灰色がかる
      const snowy = snow && !(b.car && b.ra) && (hq >>> 18 & 1023) / 1023 < 0.55 + 0.45 * roofF, snowAlb = mix(mix([242, 245, 252], [222, 229, 243], (hq >>> 9 & 255) / 255 * (d < 2600 ? 0.7 : 0.25)), bareRoof, 0.3 * (1 - roofF));
      const roofAlb = snowy ? snowAlb : bareRoof;
      const faceE = shadeC(alb, lamE), faceS = shadeC(alb, side < 0 ? lamS : lamN);
      const roofCol = (ra, lam, sn) => { const c0 = shadeR(calm && !sn ? mix(ra, [150, 152, 158], calm) : ra, lam + 0.3 * sunK * (1 - lam)), sh = sheen(az) * (sn ? 0.8 : 0.45) * (1 - calm) * clamp(0.4 + lam * 2); return [c0[0] + sunC[0] * sh, c0[1] + sunC[1] * sh, c0[2] + sunC[2] * sh]; };
      const roofC = roofCol(roofAlb, se, snowy);
      const yT0 = PY(Math.hypot(u0, v0), h), yT1 = PY(Math.hypot(u0, v1), h), yB0 = PY(Math.hypot(u0, v0), z), yB1 = PY(Math.hypot(u0, v1), z);
      const wpx = Math.abs(xb - xa), hpx = Math.abs(yB0 - yT0);

      if (d > 2600) { // 遠景: 東面の矩形と屋根の一筋だけ
        const x = Math.min(xa, xb), yt = Math.min(yT0, yT1), w = Math.max(1.5, wpx);
        ctx.fillStyle = rgb(hazed(faceE, d, az)); ctx.fillRect(x, yt, w, Math.max(yB0, yB1) - yt + 1);
        if (h < eye) { ctx.fillStyle = rgb(hazed(roofC, d, az)); ctx.fillRect(x, yt - 1, w, Math.max(1.2, hpx * 0.28)); }
        if (night > 0.05) {
          const n = Math.max(2, Math.round(w * hpx / 11)), f = 1 - fogF(d);
          for (let k = 0; k < n; k++) if (r() < 0.7) { ctx.fillStyle = rgb(r() < 0.7 ? winWarm : winCool, night * (0.3 + 0.6 * r()) * (0.4 + 0.6 * f)); ctx.fillRect(x + r() * (w - 1.4), yt + 1 + r() * Math.max(0, hpx - 2), 1.4, 1.4); }
        } else if (hpx > 5 && w > 3) { // 昼の遠いビル: 階の線を二三本だけ入れて、のっぺりした矩形にしない
          ctx.fillStyle = rgb(hazed(mix(faceE, [16, 24, 44], 0.6), d, az), 0.22);
          for (let yy = yt + 2 + r() * 2; yy < yt + hpx - 1; yy += 2.2 + r() * 2.5) ctx.fillRect(x + 0.5, yy, w - 1, 0.9);
        }
        return;
      }

      const fog = col => hazed(col, d, az);
      // 低い陽は建物の上のほうにしか届かない。足元は影に沈める
      const gradFace = (col, lit, yt, yb) => {
        const top = fog(col);
        let bot = fog(mix(col, shadeC(alb, 0), 0.75 * lowSun * (lit > 0.02 ? 1 : 0)).map((v, k) => v * (0.86 - 0.06 * night) + night * [16, 10, 4][k]));
        if (calm) bot = mix(bot, fog(gLit(streetAlb)), 0.45);
        if (yb - yt < 10) return rgb(mix(top, bot, 0.4));
        const g = ctx.createLinearGradient(0, yt, 0, yb); g.addColorStop(0, rgb(top)); g.addColorStop(lowSun > 0.3 && lit > 0.02 ? 0.45 : 0.6, rgb(mix(top, bot, 0.5))); g.addColorStop(1, rgb(bot)); return g;
      };
      const poly = q => { ctx.beginPath(); ctx.moveTo(q[0][0], q[0][1]); for (let k = 1; k < q.length; k++) ctx.lineTo(q[k][0], q[k][1]); ctx.closePath(); };
      const faces = [];
      if (side) {
        const xc = PX(u1, vs), dn = Math.hypot(u0, vs), df = Math.hypot(u1, vs), xn = side < 0 ? xa : xb;
        faces.push({ q: [[xn, PY(dn, h)], [xc, PY(df, h)], [xc, PY(df, z)], [xn, PY(dn, z)]], col: faceS, lit: side < 0 ? lamS : lamN, len: u1 - u0 });
      }
      faces.push({ q: [[xa, yT0], [xb, yT1], [xb, yB1], [xa, yB0]], col: faceE, lit: lamE, len: v1 - v0 });
      for (const f of faces) {
        const q = f.q, yt = Math.min(q[0][1], q[1][1]), yb = Math.max(q[2][1], q[3][1]);
        ctx.fillStyle = gradFace(f.col, f.lit, yt, yb); poly(q); ctx.fill();
        if (b.car) { ctx.fillStyle = rgb(fog(mix([26, 32, 46], mix(s.pal.top, s.pal.bot, 0.5), 0.25 * dayA)), 0.6); poly([q[0], q[1], [q[1][0], lerp(q[1][1], q[2][1], 0.45)], [q[0][0], lerp(q[0][1], q[3][1], 0.45)]]); ctx.fill(); }
        else if (b.style !== 3) windows(f, yt, yb);
      }
      if (b.pitch && h + b.pitch.rh < eye) pitched();
      else if (h < eye) {
        const pts = [[u0, v0], [u0, v1], [u1, v1], [u1, v0]].map(p => P(p[0], p[1], h));
        ctx.fillStyle = rgb(fog(roofC)); poly(pts); ctx.fill();
        if (!b.z && !b.car && wpx > 26) { // パラペット: 縁取りと一段くぼんだ屋上面
          ctx.strokeStyle = rgb(fog(mix(roofC, shadeC(alb, 0.3), snowy ? 0.25 : 0.5)), 0.8); ctx.lineWidth = Math.min(2.2, wpx / 40 + 0.6); ctx.stroke();
          const cx = (pts[0][0] + pts[1][0] + pts[2][0] + pts[3][0]) / 4, cy = (pts[0][1] + pts[1][1] + pts[2][1] + pts[3][1]) / 4;
          ctx.fillStyle = rgb(fog(snowy ? mix(roofC, [255, 255, 255], 0.3) : mix(roofC, shadeC(alb, 0), 0.22)), 0.7); poly(pts.map(p => [lerp(cx, p[0], 0.88), lerp(cy, p[1], 0.88)])); ctx.fill();
        }
        if (!b.car && b.style !== 3 && wpx > 16 && d < 1900) roofDetail(pts);
        if (roofSh > 0.03 && !b.z && !b.car && d < 2000 && wpx > 8) roofShadow(pts);
      }
      if (night > 0.25 && h > 84 && !b.z) lightsAdd.push([(xa + xb) / 2, Math.min(yT0, yT1) - 1.5]);
      if (b.tower && b.h > 150) { // JRタワー: 頂部の帯と展望階の明かり
        ctx.fillStyle = rgb(fog(shadeC([120, 130, 146], lamE)), 0.9); ctx.fillRect(Math.min(xa, xb), Math.min(yT0, yT1), wpx, hpx * 0.035);
        if (night > 0.2) { ctx.fillStyle = rgb([255, 226, 170], night * 0.85); ctx.fillRect(Math.min(xa, xb), Math.min(yT0, yT1) + hpx * 0.045, wpx, Math.max(1.5, hpx * 0.012)); }
      }

      // 高い建物が低い屋上に落とす影。屋上の高さの面へ影を投げ、屋根の形で切り抜く
      function roofShadow(pts) {
        const tanE = Math.max(0.05, Math.tan(el * RAD)), Lm = Math.min(300, 180 / tanE), gi0 = Math.floor((u0 - Math.max(0, sdU) * Lm - 70) / 130), gi1 = Math.floor((u1 - Math.min(0, sdU) * Lm + 70) / 130), gj0 = Math.floor((v0 - Math.max(0, sdV) * Lm - 70) / 130), gj1 = Math.floor((v1 - Math.min(0, sdV) * Lm + 70) / 130);
        let any = false;
        for (let gi = gi0; gi <= gi1; gi++) for (let gj = gj0; gj <= gj1; gj++) {
          const cell = shGrid.get(gi * 4096 + gj); if (!cell) continue;
          for (const B of cell) {
            if (B[4] < h + 2.5 || (B[0] === u0 && B[2] === v0)) continue;
            const L = Math.min((B[4] - h) / tanE, 300), du = sdU * L, dv = sdV * L;
            if (Math.max(B[1], B[1] + du) < u0 || Math.min(B[0], B[0] + du) > u1 || Math.max(B[3], B[3] + dv) < v0 || Math.min(B[2], B[2] + dv) > v1) continue;
            if (!any) { ctx.save(); poly(pts); ctx.clip(); ctx.beginPath(); any = true; }
            const cs = [[B[0], B[2]], [B[0], B[3]], [B[1], B[3]], [B[1], B[2]]].map(q => [P(q[0], q[1], h), P(Math.max(120, q[0] + du), q[1] + dv, h)]);
            for (let k = 0; k < 4; k++) quadPath(cs[k][0], cs[(k + 1) % 4][0], cs[(k + 1) % 4][1], cs[k][1]);
            quadPath(cs[0][1], cs[1][1], cs[2][1], cs[3][1]);
          }
        }
        if (any) { ctx.fillStyle = rgb(shadowC, roofSh * (1 - 0.6 * fogF(d))); ctx.fill('nonzero'); ctx.restore(); }
      }

      // 三角屋根。二つの面で陽の当たり方が違うのが形の手がかりになる
      function pitched() {
        const { rh, ax } = b.pitch, hr = h + rh, run = (ax ? u1 - u0 : v1 - v0) / 2, sp = rh / Math.hypot(rh, run), cp = run / Math.hypot(rh, run);
        const sl = [];
        if (!ax) {
          const vm = (v0 + v1) / 2, RE = P(u0, vm, hr), RW = P(u1, vm, hr);
          ctx.fillStyle = rgb(fog(faceE)); poly([P(u0, v0, h), RE, P(u0, v1, h)]); ctx.fill();
          const S = { a: RE, b: RW, c: P(u1, v0, h), e: P(u0, v0, h), lam: -ca * ce * sp + se * cp }, N = { a: RE, b: RW, c: P(u1, v1, h), e: P(u0, v1, h), lam: ca * ce * sp + se * cp };
          if (v0 + v1 > 0) sl.push(N, S); else sl.push(S, N);
        } else {
          const um = (u0 + u1) / 2, R0 = P(um, v0, hr), R1 = P(um, v1, hr);
          if (side) { ctx.fillStyle = rgb(fog(faceS)); poly([P(u0, vs, h), P(um, vs, hr), P(u1, vs, h)]); ctx.fill(); }
          sl.push({ a: R0, b: R1, c: P(u1, v1, h), e: P(u1, v0, h), lam: -sa * ce * sp + se * cp }, { a: R0, b: R1, c: P(u0, v1, h), e: P(u0, v0, h), lam: sa * ce * sp + se * cp });
        }
        for (const q of sl) {
          const lam = Math.max(0, q.lam);
          ctx.fillStyle = rgb(fog(roofCol(bareRoof, lam, false))); poly([q.a, q.b, q.c, q.e]); ctx.fill();
          if (!snowy) { if (wpx > 14) { ctx.strokeStyle = rgb(fog(roofCol(mix(bareRoof, [20, 24, 34], 0.35), lam, false)), 0.35); ctx.lineWidth = 0.8; ctx.beginPath(); for (let k = 1; k < 5; k++) { ctx.moveTo(lerp(q.a[0], q.b[0], k / 5), lerp(q.a[1], q.b[1], k / 5)); ctx.lineTo(lerp(q.e[0], q.c[0], k / 5), lerp(q.e[1], q.c[1], k / 5)); } ctx.stroke(); } continue; }
          // 鉄板屋根の雪は軒のほうから滑り落ちる。残り方は面ごとにばらつく
          const sc = clamp((b.scv || 0.8) + (r() - 0.5) * 0.5 - 0.25 * clamp(q.lam * 2) * sunK, 0.25, 1) * lerp(0.5, 1, roofF), p = [q.a, q.b];
          for (let k = 4; k >= 0; k--) { const t = k / 4, f = sc >= 0.98 ? 1 : clamp(sc + (r() - 0.5) * 0.22, 0.1, 1); p.push([lerp(lerp(q.a[0], q.b[0], t), lerp(q.e[0], q.c[0], t), f), lerp(lerp(q.a[1], q.b[1], t), lerp(q.e[1], q.c[1], t), f)]); }
          ctx.fillStyle = rgb(fog(roofCol(snowAlb, lam, true))); poly(p); ctx.fill();
        }
      }

      // 陸屋根の上: 雪なら吹きだまりの陰と地の出たところ、雪がなければ防水の継ぎや汚れ
      function roofDetail(pts) {
        const R = (fu, fv) => P(lerp(u0, u1, fu), lerp(v0, v1, fv), h), K = clamp((wpx - 16) / 30, 0.35, 1);
        const blob = (cu, cv, ru, rv, col, a) => {
          ctx.fillStyle = rgb(col, a * K); ctx.beginPath();
          for (let k = 0; k < 8; k++) { const t = k / 8 * 6.2832, rr = 0.7 + 0.6 * r(), p = R(clamp(cu + Math.cos(t) * ru * rr, 0.02, 0.98), clamp(cv + Math.sin(t) * rv * rr, 0.02, 0.98)); if (k) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); }
          ctx.closePath(); ctx.fill();
        };
        if (snowy) {
          const shadeS = fog(shadeR([190, 202, 232], se * 0.7 + 0.1)), brightS = fog(mix(roofC, [255, 255, 255], 0.55)), bareC = fog(roofCol(bareRoof, se, false));
          for (let k = 1 + Math.floor(r() * 3); k > 0; k--) blob(r(), r(), 0.12 + 0.28 * r(), 0.12 + 0.28 * r(), r() < 0.6 ? shadeS : brightS, 0.25 + 0.25 * r());
          if (r() < 0.45) { const e = r() < 0.5; blob(e ? (r() < 0.5 ? 0.06 : 0.94) : r(), e ? r() : (r() < 0.5 ? 0.06 : 0.94), e ? 0.05 + 0.06 * r() : 0.15 + 0.3 * r(), e ? 0.15 + 0.3 * r() : 0.05 + 0.06 * r(), bareC, 0.6); }
          if (r() < 0.35) for (let k = 1 + Math.floor(r() * 3); k > 0; k--) blob(0.15 + 0.7 * r(), 0.15 + 0.7 * r(), 0.03 + 0.03 * r(), 0.04 + 0.04 * r(), bareC, 0.7);
        } else {
          const dk = fog(mix(roofC, shadeC(alb, 0), 0.3)), lt = fog(mix(roofC, [255, 255, 255], 0.16));
          for (let k = 1 + Math.floor(r() * 3); k > 0; k--) { const a = r() * 0.6, c2 = r() * 0.6, a2 = a + 0.2 + r() * 0.35, c3 = c2 + 0.2 + r() * 0.35; ctx.fillStyle = rgb(r() < 0.5 ? dk : lt, (0.35 + 0.3 * r()) * K); poly([R(a, c2), R(a, Math.min(0.97, c3)), R(Math.min(0.97, a2), Math.min(0.97, c3)), R(Math.min(0.97, a2), c2)]); ctx.fill(); }
          for (let k = Math.floor(r() * 3); k > 0; k--) blob(r(), r(), 0.08 + 0.15 * r(), 0.08 + 0.2 * r(), dk, 0.3);
          if (r() < 0.5) { ctx.strokeStyle = rgb(dk, 0.5 * K); ctx.lineWidth = 0.8; ctx.beginPath(); for (let k = 1 + Math.floor(r() * 3); k > 0; k--) { const t = 0.15 + 0.7 * r(), p0 = r() < 0.5 ? [R(t, 0.03), R(t, 0.97)] : [R(0.03, t), R(0.97, t)]; ctx.moveTo(p0[0][0], p0[0][1]); ctx.lineTo(p0[1][0], p0[1][1]); } ctx.stroke(); }
        }
      }

      function windows(f, yt, yb) {
        const q = f.q, w = Math.abs(q[1][0] - q[0][0]), hh = yb - yt;
        if (w < 5 || hh < 7) return;
        const st = b.style, glass = st === 2, dayW = 1 - night * 0.75, fo = 1 - fogF(d);
        let nf = Math.max(1, Math.round((h - z) / 3.7)); if (hh / nf < 3) nf = Math.max(1, Math.floor(hh / 3));
        const fh = hh / nf, wl = Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]);
        const X = x => lerp(q[0][0], q[1][0], x), Y = (x, t) => lerp(lerp(q[0][1], q[3][1], t), lerp(q[1][1], q[2][1], t), x);
        const line = (t, x0 = 0, x1 = 1) => { ctx.beginPath(); ctx.moveTo(X(x0), Y(x0, t)); ctx.lineTo(X(x1), Y(x1, t)); ctx.stroke(); };
        ctx.lineCap = 'butt';
        if (glass && dayW > 0.1) { ctx.fillStyle = rgb(fog(mix(mix(s.pal.top, s.pal.bot, 0.4), [30, 44, 66], 0.45)), 0.5 * dayW * (1 - calm)); poly(q); ctx.fill(); }
        // 建物ごとの灯り方: ほとんど消えている棟、ほぼ全部ついている棟、色の偏りを作る
        const hb = (hq >>> 4 & 255) / 255, hb2 = (hq >>> 14 & 255) / 255, office = glass || st === 1;
        const pLit = clamp((office ? 0.34 : st === 5 ? 0.3 : 0.5) * (0.25 + 1.25 * hb) * (calm ? 0.55 : 1), 0, 0.75), warmP = office ? 0.25 + 0.5 * hb2 : 0.6 + 0.35 * hb2;
        const litCol = () => { const q7 = r(); return q7 < warmP ? mix(winWarm, [255, 180, 110], r() * 0.35) : q7 < warmP + (1 - warmP) * 0.8 ? winCool : [200, 236, 214]; };

        const bayM = st === 1 ? 3.2 : st === 4 ? 5.6 : st === 5 ? 3.4 : glass ? 3 : 4.2, baysF = Math.max(2, Math.round(f.len / bayM));
        if (fh >= 3.6 && wl / baysF >= 2.8 && !calm) { // 近い面は窓を一つずつ置く
          const bays = baysF, cells = [[], [], [], []], lit = [];
          const cell = (x0, x1, t0, t1) => { ctx.moveTo(X(x0), Y(x0, t0)); ctx.lineTo(X(x1), Y(x1, t0)); ctx.lineTo(X(x1), Y(x1, t1)); ctx.lineTo(X(x0), Y(x0, t1)); ctx.closePath(); };
          const put = (x0, x1, t0, t1, p) => { // 灯りは別に集めて色ごとに塗る
            if (night > 0.05 && r() < p) { lit.push([x0, x1, t0, t1]); return; }
            const v = r(); cells[lowSun > 0.15 && f.lit > 0.12 && v > 0.9 ? 3 : v < 0.14 ? 2 : v < 0.6 ? 0 : 1].push([x0, x1, t0, t1]);
          };
          if (st === 4) { // バルコニーの手すりの帯と、その奥の暗がり
            for (let k = 0; k < nf; k++) { cells[0].push([0.02, 0.98, (k + 0.1) / nf, (k + 0.56) / nf]); for (let m = 0; m < bays; m++) if (night > 0.05 && r() < pLit) lit.push([(m + 0.15) / bays, (m + 0.85) / bays, (k + 0.14) / nf, (k + 0.54) / nf]); }
            ctx.fillStyle = rgb(fog(mix(f.col, [255, 255, 255], 0.14)), 0.5 * dayW); ctx.beginPath(); for (let k = 0; k < nf; k++) cell(0.02, 0.98, (k + 0.6) / nf, (k + 0.96) / nf); ctx.fill();
          } else if (st === 1 || glass) { // 横連窓: 階ごとの帯を柱で区切る
            for (let k = 0; k < nf; k++) for (let m = 0; m < bays;) { const n = 1 + Math.floor(r() * 3.5); put((m + 0.07) / bays, (Math.min(bays, m + n) - 0.07) / bays, (k + (glass ? 0.12 : 0.3)) / nf, (k + (glass ? 0.86 : 0.74)) / nf, pLit); m += n; }
          } else {
            const skip = st === 5 ? 0.3 : 0.04;
            for (let k = 0; k < nf; k++) for (let m = 0; m < bays; m++) if (r() > skip) put((m + 0.24) / bays, (m + 0.76) / bays, (k + 0.28) / nf, (k + 0.74) / nf, pLit);
          }
          const dk = fog(mix(f.col, [16, 24, 44], 0.72)), aD = (glass ? 0.3 : 0.55) * (0.35 + 0.65 * dayW);
          const fills = [rgb(dk, aD), rgb(dk, aD * 0.55), rgb(fog(mix(mix(s.pal.top, s.pal.bot, 0.55), f.col, 0.3)), 0.5 * dayW), rgb(fog(mix(sunC, [255, 240, 200], 0.4)), 0.7 * lowSun * clamp(f.lit * 2))];
          for (let c2 = 0; c2 < 4; c2++) if (cells[c2].length) { ctx.fillStyle = fills[c2]; ctx.beginPath(); for (const a of cells[c2]) cell(a[0], a[1], a[2], a[3]); ctx.fill(); }
          for (const a of lit) { ctx.fillStyle = rgb(litCol(), night * (0.4 + 0.55 * r()) * (0.5 + 0.5 * fo)); ctx.beginPath(); cell(a[0], a[1], a[2], a[3]); ctx.fill(); }
          return;
        }

        const bays = Math.max(2, Math.round(f.len / (st === 1 ? 3.2 : 6))), bw = wl / bays;
        const aW = (glass ? 0.3 : 0.5) * (1 - calm * 1.5) * (0.35 + 0.65 * dayW) * clamp(fh / 4), wcol = fog(mix(f.col, [16, 24, 44], 0.75));
        ctx.lineWidth = fh * (glass ? 0.18 : 0.46);
        if (st === 1 && bw > 2.2 && !calm) ctx.setLineDash([bw * 0.62, bw * 0.38]); else ctx.setLineDash([]);
        // 階ごとに濃さと端の位置を少し変える。同じ線を等間隔に並べると印刷の網のように見える
        for (let k = 0; k < nf; k++) { const v = r(); ctx.strokeStyle = rgb(wcol, aW * (0.6 + 0.6 * v)); line((k + 0.55) / nf, 0.03 + 0.05 * r(), 0.97 - 0.05 * r()); }
        if (st === 4 && fh > 2.4) { ctx.setLineDash([]); ctx.strokeStyle = rgb(fog(mix(f.col, [255, 255, 255], 0.16)), 0.4 * dayW); ctx.lineWidth = fh * 0.3; for (let k = 0; k < nf; k++) line((k + 0.92) / nf, 0.03, 0.97); }
        // 低い陽を受けた窓の照り返し
        if (lowSun > 0.15 && f.lit > 0.12 && !calm) {
          ctx.lineWidth = fh * 0.46; ctx.setLineDash([bw * 0.6, bw * (1.4 + r() * 3)]); ctx.strokeStyle = rgb(fog(mix(sunC, [255, 240, 200], 0.4)), 0.55 * lowSun * clamp(f.lit * 2));
          for (let k = 0; k < nf; k++) if (r() < 0.3) { ctx.lineDashOffset = r() * 40; line((k + 0.55) / nf, 0.04, 0.96 * lerp(1, 0.5, k / nf)); }
        }
        if (night > 0.05) {
          for (let k = 0; k < nf; k++) {
            const v = r();
            if (v > pLit + 0.25) continue;
            ctx.lineWidth = Math.max(1, fh * (0.3 + 0.24 * r()));
            const a = night * (0.4 + 0.55 * r()) * (0.5 + 0.5 * fo) * (calm ? 0.7 : 1);
            if (office && v < 0.04) { ctx.setLineDash([]); ctx.strokeStyle = rgb(litCol(), a * 0.85); line((k + 0.55) / nf, 0.06, 0.94); continue; } // 一つの階がまるごと残業
            // 点灯は柱間の格子に揃える。ばらばらの長さだと斜めの面で線に見えてしまう
            const on = bw * (office ? 0.62 + Math.floor(r() * 3) : 0.55), g1 = Math.ceil(on / bw + r() * 5) * bw - on, g2 = Math.ceil(r() * 4) * bw - bw * 0.55;
            ctx.setLineDash([on, g1, bw * 0.55, g2]); ctx.lineDashOffset = Math.floor(r() * 9) * bw;
            ctx.strokeStyle = rgb(litCol(), a); line((k + 0.55) / nf, 0.05, 0.95);
          }
        }
        ctx.setLineDash([]); ctx.lineDashOffset = 0;
      }
    }

    // ---- 仕上げの光 ----
    ctx.save(); ctx.globalCompositeOperation = 'source-atop';
    if (dayA > 0.5) { // 雲の影と日だまり。平野に明暗のむらを置いて奥行きを出す
      const r = rng(hash(55, 8, s.seed)), part = Math.sin(Math.PI * clamp(s.cloud * 1.1)) * (1 - 0.5 * c) + 0.25;
      for (let k = 0; k < 9; k++) {
        const t = r(), y = lerp(y0 + 26, H * 0.97, t * t), rx = lerp(220, 760, t) * (0.7 + 0.6 * r()), x = r() * W, darkP = k % 3 !== 2;
        puff(ctx, x, y, rx, rx * lerp(0.05, 0.2, t), darkP ? [24, 34, 70] : mix(sunC, [255, 255, 255], 0.3), (darkP ? 0.2 : 0.13 * (sunK + 0.3)) * part * dayA);
      }
    }
    { // 手前は少し沈めて、視線を中景へ送る
      const yt = PY(820, 0), g = ctx.createLinearGradient(0, yt, 0, H), vc = mix(shadeC([70, 76, 104], 0), [8, 10, 24], 0.35);
      g.addColorStop(0, rgb(vc, 0)); const va = lerp(0.62, snow ? 0.2 : 0.3, dayA * high); g.addColorStop(0.45, rgb(vc, va * 0.4)); g.addColorStop(1, rgb(vc, va)); ctx.fillStyle = g; ctx.fillRect(0, yt, W, H);
    }
    { // 低くたなびく霞。碁盤の目の規則正しさを所々で隠し、陽の側では光を含んで明るむ
      const r = rng(hash(61, 4, s.seed)), ga = glowAmt(s);
      for (let k = 0; k < 16; k++) {
        const t = Math.pow(r(), 1.4), y = lerp(y0 + 6, H * 0.94, t), rx = lerp(260, 820, r()) * (0.6 + 0.7 * t), x = r() * (W + rx) - rx / 2, az = azL + x / ppd;
        const toSun = Math.exp(-Math.pow((az - s.sun.az) / 32, 2)), col = mix(mix(fogC(clamp(az, azL - 6, s.azR + 9)), sunC, 0.3 * lowSun * toSun), [255, 190, 130], 0.25 * night);
        puff(ctx, x, y, rx, rx * lerp(0.035, 0.11, t) * (0.7 + 0.6 * r()), col, (0.1 + 0.2 * lowSun * toSun + 0.16 * ga * toSun + 0.22 * s.haze + 0.07 * night) * lerp(1, 0.45, t), 0.5);
      }
    }
    ctx.restore();
    { // 陽の側の街並みは逆光の霞に溶ける
      const ga = glowAmt(s);
      if (ga > 0.02) {
        const xs = (s.sun.az - azL) * ppd, gc = ramp(GLOW, el);
        ctx.save(); ctx.globalCompositeOperation = 'source-atop';
        puff(ctx, xs, y0 + 6, wu(s) * 0.36, 150, mix(gc, [255, 232, 190], 0.35), 0.42 * ga, 0.4);
        puff(ctx, xs, y0 + 2, wu(s) * 0.16, 60, [255, 236, 200], 0.3 * ga, 0.4);
        ctx.restore();
      }
    }
    if (night > 0.05) {
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      const f = 1 - 0.5 * fogF(1400), hz = 1 + 1.2 * s.haze;
      const cx = ((s.marks && s.marks.odori ? s.marks.odori.az : 266) - azL + 4) * ppd, cy = PY(1300, 20);
      puff(ctx, cx, cy, wu(s) * 0.3 * hz, 120 * hz, [255, 176, 110], 0.22 * night * f);
      puff(ctx, cx, y0 + 30, wu(s) * 0.75, 90 * hz, [255, 168, 110], 0.13 * night);
      for (const [x, y] of lightsAdd) { ctx.fillStyle = `rgba(255,60,40,${0.9 * night})`; ctx.fillRect(x - 1, y - 1, 2, 2); puff(ctx, x, y, 4, 4, [255, 50, 30], 0.3 * night); }
      ctx.restore();
    }

    // ---------- 山 ----------
    function paintMountains() {
      const p = s.profile, n = p.az.length, X = i => (p.az[i] - azL) * ppd, Y = a => y0 - a * ppd * s.ex, yBase = y0 + 16;
      // 街に雪が積もっていれば山はもう冬。そうでなければ月ごとの雪線を、平年より冷えた日ほど下げる。
      // 山の雪は暖かい半日では消えないので、平年より暖かくても雪線は上げない。比べる平年値は一日の寒暖（昼過ぎが高い）を足したもの
      const month = s.month, winter = s.month === 12 || s.month <= 3 || depth > 0;
      const NORM_T = [-3.2, -2.7, 1.1, 7.3, 13.0, 17.2, 21.1, 22.3, 18.6, 12.4, 5.2, -0.9], baseLine = { 10: 1150, 11: 650, 4: 520, 5: 880 }[month];
      const snowLine = winter ? 0 : baseLine == null ? 1e9 : clamp(baseLine + 70 * Math.min(0, Number.isFinite(s.temp) ? s.temp - NORM_T[month - 1] - 3.5 * Math.cos((((s.minute ?? 840) / 60) - 14) / 12 * Math.PI) : 0), 250, 1300);
      const forest = month >= 10 && month <= 11 ? [116, 100, 70] : month === 4 ? [104, 106, 84] : [58, 96, 70];
      const albM = winter ? mix([204, 212, 226], [150, 160, 182], 0.55 * c) : forest;
      const lamM = Math.max(0.22 + 0.3 * se, clamp(0.25 + 0.75 * sa * ce) * 0.8 + 0.3 * se);
      const shadeM = winter ? shadeR : shadeC;
      const side = Math.abs(ca), r = rng(hash(40, 2, s.seed));
      const T = [1e9, 16000, 10500, 7000, 0], bands = [];
      for (let k = 0; k < 4; k++) {
        const hi = T[k], lo = T[k + 1], inB = new Array(n), hk = new Array(n);
        let cnt = 0, dsum = 0;
        for (let i = 0; i < n; i++) { inB[i] = p.dist[i] <= hi && p.dist[i] > lo; if (inB[i]) { cnt++; dsum += p.dist[i]; } }
        if (!cnt && k > 0) continue;
        const D = cnt ? dsum / cnt : 20000;
        bands.push({ k, inB, hk, D });
        if (k === 0) for (let i = 0; i < n; i++) hk[i] = p.ang[i]; // 最遠の層は全体の下地を兼ねる
        else {
          // 奥の稜線に隠れた裾は分からないので、一定の勾配で下ろして補う
          const idx = []; for (let i = 0; i < n; i++) if (inB[i]) idx.push(i);
          for (let i = 0; i < n; i++) {
            if (inB[i]) { hk[i] = p.ang[i]; continue; }
            let m = -2; for (const j of idx) { const v = p.ang[j] - 0.42 * Math.abs(p.az[i] - p.az[j]); if (v > m) m = v; }
            hk[i] = Math.min(m, p.ang[i]);
          }
        }
      }
      const wM = smooth(5, 9, el); // 昼の山肌の描き込み。陽の低い時間は元の淡い面のままにして、高さで重ねて移す
      for (let bi = 0; bi < bands.length; bi++) {
        const { k, inB, hk, D } = bands[bi];
        let yMin = 1e9; for (let i = 0; i < n; i++) yMin = Math.min(yMin, Y(hk[i]));
        const azMid = (azL + s.azR) / 2, base = shadeM(albM, lamM), c2 = mix(hazed(base, D, azMid), fogC(azMid), 0.45);
        ctx.save(); ctx.beginPath(); ctx.moveTo(X(0), yBase);
        for (let i = 0; i < n; i++) ctx.lineTo(X(i), Y(hk[i]));
        ctx.lineTo(X(n - 1), yBase); ctx.closePath();
        // 太陽の方角に向かって山肌も霞の色を変える
        const gh = ctx.createLinearGradient(0, 0, W, 0); for (let t = 0; t <= 4; t++) gh.addColorStop(t / 4, rgb(hazed(base, D, azL + (s.azR - azL) * t / 4)));
        ctx.fillStyle = gh; ctx.fill(); ctx.clip();
        const gv = ctx.createLinearGradient(0, yMin, 0, yBase); gv.addColorStop(0, rgb(c2, 0)); gv.addColorStop(0.55, rgb(c2, 0.15)); gv.addColorStop(1, rgb(c2, 0.75));
        // 尾根と沢: 稜線から斜めに下りるくさび形で陰と日向を置く
        const fo = 1 - fogF(D), dark = hazed(shadeC(winter ? [74, 82, 104] : [30, 54, 46], lamM * 0.5), D, azMid), bright = hazed(shadeC(winter ? [232, 236, 246] : [112, 142, 88], lamM + 0.5), D, azMid);
        for (let i = 2; i < n - 2; i += 2 + Math.floor(r() * 3)) {
          const q1 = r(), q2 = r(), q3 = r();
          if (k > 0 && !inB[i]) continue;
          const x = X(i), y = Y(hk[i]), len = (yBase - y) * (0.45 + 0.5 * q1); if (len < 9) continue;
          const toSun = p.az[i] < s.sun.az ? 1 : -1, dir = q3 < 0.5 ? 1 : -1;
          const wedge = (col, a) => {
            const g = ctx.createLinearGradient(x, y, x + dir * len * 0.5, y + len); g.addColorStop(0, rgb(col, a)); g.addColorStop(1, rgb(col, 0));
            ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(x, y - 1); ctx.lineTo(x + dir * len * (0.5 + 0.5 * q2), y + len); ctx.lineTo(x - dir * len * 0.12, y + len * 0.9); ctx.closePath(); ctx.fill();
          };
          if (dir === toSun && sunK > 0.05) wedge(bright, (0.1 + 0.3 * sunK * (0.3 + 0.7 * side)) * fo * (winter ? 1 : 0.8));
          else wedge(dark, (winter ? 0.3 : 0.24) * fo * (0.4 + 0.6 * Math.max(sunK, 1 - dayA)) * (0.6 + 0.4 * q1));
        }
        if (snowLine > 0 && snowLine < 1e8) { // 残雪・初冠雪: 標高の高いところだけ白い
          ctx.beginPath(); let open = false;
          for (let i = 0; i < n; i++) {
            if (!inB[i] || eye + Math.tan(p.ang[i] * RAD) * p.dist[i] <= snowLine) continue;
            const ys = Y(Math.atan((snowLine - eye) / p.dist[i]) / RAD), yr = Y(hk[i]);
            ctx.moveTo(X(i), yr); ctx.lineTo(X(i) + 3 + r() * 6, lerp(yr, ys, 0.5 + 0.5 * r())); ctx.lineTo(X(i) - 3 - r() * 5, lerp(yr, ys, 0.4 + 0.6 * r())); ctx.closePath(); open = true;
          }
          if (open) { ctx.fillStyle = rgb(hazed(shadeC([236, 240, 248], lamM + 0.3), D, azMid), 0.6); ctx.fill(); }
        }
        if (wM > 0.01) mountainTex(bi, yMin);
        ctx.fillStyle = gv; ctx.fillRect(0, yMin, W, yBase - yMin);
        ctx.restore();
      }
      // 山肌: 稜線から下る尾根と沢を横からの陽で起こし、森のむら・雪・紅葉を斑に置く。稜線の形は実測のまま、中身だけを描き足す
      function mountainTex(bi, yMin) {
        const { inB, hk, D } = bands[bi], g = 2, mw = Math.ceil(W / g), yTop = Math.floor(yMin) - 2, mh = Math.ceil((yBase - yTop) / g) + 1; if (mh < 2) return;
        const cv = makeCanvas(mw, mh), cc = cv.getContext('2d'), im = cc.createImageData(mw, mh), dd = im.data;
        const scl = clamp(6200 / D, 0.42, 1.1), sd = s.seed + 50 + bands[bi].k * 7, fall = month >= 10 && month <= 11;
        const skyB = mix(s.pal.top, s.pal.bot, 0.4), theta = 0.5, sT = Math.sin(theta), cT = Math.cos(theta);
        const lit3 = (alb, lam, out) => { const c0 = shadeM(alb, lam); out[0] = c0[0]; out[1] = c0[1]; out[2] = c0[2]; };
        const tmp = [0, 0, 0];
        for (let mx = 0; mx < mw; mx++) {
          const x = (mx + 0.5) * g, az = azL + x / ppd, fi = clamp((az - p.azMin) / p.step, 0, n - 1.001), i0 = Math.floor(fi), tt = fi - i0;
          const ang = lerp(hk[i0], hk[i0 + 1], tt), yR = Y(ang), own = inB[i0], d = own ? p.dist[i0] : D, span = Math.max(24, yBase - yR);
          // 手前の層に隠れるところは描かない
          let yCut = yBase; for (let b2 = bi + 1; b2 < bands.length; b2++) { const h2 = bands[b2].hk, y2 = Y(lerp(h2[i0], h2[i0 + 1], tt)) + 6; if (y2 < yCut) yCut = y2; }
          if (yCut <= yR) continue;
          const ff = fogF(d) * 0.92, fc0 = fogC(clamp(az, azL - 6, s.azR + 9)), fc = mix(fc0, skyB, 0.5 * dayA * (1 - c)), rel = (s.sun.az - az) * RAD, lateral = Math.sin(rel) * ce, frontal = Math.cos(rel) * ce;
          const lamB = -frontal * sT + se * cT, alt = eye + Math.tan(ang * RAD) * d, near = 1 - ff, slant = (vnoise(x / (230 * scl), 3.1, sd) - 0.5) * 0.9;
          for (let my = Math.max(0, Math.floor((yR - yTop) / g) - 1), my1 = Math.min(mh - 1, Math.ceil((yCut - yTop) / g)); my <= my1; my++) {
            const y = yTop + (my + 0.5) * g, dp = Math.max(0, y - yR), a = 1 - dp / span, xs2 = x + dp * slant;
            const u = xs2 / (54 * scl), v = dp / (150 * scl), wv = (vnoise(u * 0.6, v * 2 + 5, sd + 1) - 0.5) * 0.8;
            const n1 = fbm(u + wv, v, sd + 2, 3), n1b = fbm(u + wv + 0.16, v, sd + 2, 3), gx = (n1b - n1) * 6; // 右へ上がる斜面は左を向く
            const n2 = fbm(x / (9 * scl), y / (6 * scl), sd + 3, 2), n3 = fbm(xs2 / (64 * scl), y / (30 * scl), sd + 4, 2);
            let lam = lamB + 1.25 * gx * -lateral + 0.5 * (n1 - 0.5) + 0.18 * (n2 - 0.5) * near; lam = lam < 0 ? 0 : lam > 1 ? 1 : lam;
            let alb;
            if (winter) { // 雪の斜面に葉の落ちた森が透ける。高いところと開けた尾根は白い
              const altK = smooth(350, 950, lerp(60, alt, a)), dens = smooth(0.3, 0.62, 0.55 * n3 + 0.45 * n2 + 0.3 * (0.5 - n1) - 0.34 * altK + 0.1 - 0.22 * smooth(0.2, 0.9, gx * -lateral * sunK));
              const run = smooth(0.84, 0.9, vnoise(xs2 / (11 * scl), dp / (90 * scl), sd + 6)) * smooth(0.15, 0.5, 1 - a) * smooth(0.45, 0.6, n3); // 伐り開きやゲレンデの白い筋
              alb = mix(mix([226, 232, 243], [150, 160, 182], 0.55 * c), mix([86, 84, 98], [58, 72, 70], smooth(0.5, 0.8, n2)), dens * (1 - 0.8 * run) * 0.88);
            } else {
              const conif = smooth(0.56, 0.72, 0.6 * n2 + 0.4 * n3);
              if (fall) { const q = 0.6 * n3 + 0.4 * n2, base = mix([104, 104, 62], [152, 124, 62], smooth(0.36, 0.56, q)); alb = mix(mix(base, [148, 92, 58], smooth(0.56, 0.7, q) * (month === 10 ? 0.85 : 0.5)), [112, 104, 96], month === 11 ? 0.45 : 0.12); alb = mix(alb, [48, 66, 50], conif * 0.7); }
              else if (month === 4) alb = mix(mix([108, 104, 82], [124, 120, 92], n3), [46, 70, 52], conif * 0.75);
              else {
                // 緑の季節: 一色の緑にしない。広葉樹の黄緑・針葉樹の青緑・オリーブの斑を林分の大きさで置き、沢は暗く、伐り開きは明るい草の色にする。
                // 遠い山は斑を弱めて青い一色へ寄せる（空気遠近）
                const far = smooth(7500, 15000, d), p1 = fbm(xs2 / (30 * scl) + 3.7, y / (21 * scl), sd + 8, 2), p2 = fbm(xs2 / (23 * scl), y / (12 * scl) + 9.1, sd + 9, 2);
                const broad = smooth(0.48, 0.58, p1), con = smooth(0.5, 0.6, 0.45 * n3 + 0.55 * (1 - p1) + 0.12 * smooth(250, 800, lerp(60, alt, a)) + 0.25 * (n2 - 0.5)), gully = smooth(0.52, 0.38, n1);
                const run = smooth(0.84, 0.9, vnoise(xs2 / (11 * scl), dp / (90 * scl), sd + 6)) * smooth(0.15, 0.5, 1 - a) * smooth(0.45, 0.6, n3);
                alb = mix([50, 92, 56], [92, 130, 58], broad);
                alb = mix(alb, [98, 108, 56], smooth(0.53, 0.63, p2) * (1 - 0.4 * broad) * 0.85);
                alb = mix(alb, [26, 60, 60], con * 0.85);
                alb = mix(alb, [22, 46, 54], gully * 0.6);
                alb = mix(alb, [136, 156, 90], run * 0.8);
                if (month === 5) alb = mix(alb, [126, 146, 80], 0.28); else if (month === 9) alb = mix(alb, [106, 108, 60], 0.22);
                alb = mix(alb, [58, 96, 86], 0.6 * far);
                lam *= 1 - 0.34 * gully * (1 - 0.6 * far);
              }
              const sl = eye + Math.tan(ang * RAD) * d; if (snowLine < 1e8 && lerp(60, sl, a) > snowLine + (n3 - 0.5) * 260) alb = mix(alb, [236, 240, 248], 0.75);
            }
            lit3(alb, lam, tmp);
            const j = (my * mw + mx) * 4; dd[j] = tmp[0] + (fc[0] - tmp[0]) * ff; dd[j + 1] = tmp[1] + (fc[1] - tmp[1]) * ff; dd[j + 2] = tmp[2] + (fc[2] - tmp[2]) * ff; dd[j + 3] = 255;
          }
        }
        cc.putImageData(im, 0, 0);
        ctx.save(); ctx.globalAlpha = wM; ctx.imageSmoothingEnabled = true; ctx.drawImage(cv, 0, 0, mw, mh, 0, yTop, mw * g, mh * g); ctx.restore();
      }
      // 手稲山頂のアンテナ群
      const ta = s.marks && s.marks.teine ? s.marks.teine.az : null;
      if (ta != null && ta > azL && ta < s.azR) {
        const rr = ridgeAt(s, ta), col = hazed(shadeC([90, 94, 104], 0.2), rr.dist, ta);
        ctx.strokeStyle = rgb(col, 0.9); ctx.lineWidth = 1.2;
        [[-0.42, 9], [-0.2, 15], [0.02, 12], [0.22, 17], [0.45, 10]].forEach(([da, hh], k) => {
          const x = (ta + da - azL) * ppd, y = Y(ridgeAt(s, ta + da).ang) + 1;
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y - hh); ctx.stroke();
          if (night > 0.2 && k % 2 === 1) { ctx.fillStyle = `rgba(255,70,50,${0.85 * night * (1 - 0.8 * fogF(rr.dist))})`; ctx.fillRect(x - 1, y - hh - 1, 2, 2); }
        });
        if (night > 0.4 && winter) { // ナイター営業のゲレンデ
          ctx.fillStyle = rgb([255, 236, 200], 0.75 * night * (1 - fogF(rr.dist)));
          for (let t = 0; t < 1; t += 0.06) { const a = ta + 1.6 + t * 2.2, yy = lerp(Y(ridgeAt(s, a).ang) + 6, yBase - 14, 0.25 + 0.5 * t); ctx.fillRect((a - azL) * ppd + Math.sin(t * 9) * 3, yy, 1.6, 1.6); }
        }
      }
    }
  }

  // ---------- 筆で塗り直す ----------
  // 下絵をそのまま出すと 3D の描画に見える。色だけを下絵から拾い、大きい筆から小さい筆へ重ねて置き直す
  function makeCanvas(w, h) {
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
    if (typeof document !== 'undefined') { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
    return require('@napi-rs/canvas').createCanvas(w, h);
  }
  function halve(L) {
    const w = L.w, h = L.h, w2 = (w + 1) >> 1, h2 = (h + 1) >> 1, s = L.d, d = new Float32Array(w2 * h2 * 4);
    for (let y = 0; y < h2; y++) {
      const ya = Math.min(h - 1, 2 * y) * w, yb = Math.min(h - 1, 2 * y + 1) * w;
      for (let x = 0; x < w2; x++) {
        const xa = Math.min(w - 1, 2 * x), xb = Math.min(w - 1, 2 * x + 1), o = (y * w2 + x) * 4, a = (ya + xa) * 4, b = (ya + xb) * 4, c = (yb + xa) * 4, e = (yb + xb) * 4;
        d[o] = (s[a] + s[b] + s[c] + s[e]) * 0.25; d[o + 1] = (s[a + 1] + s[b + 1] + s[c + 1] + s[e + 1]) * 0.25;
        d[o + 2] = (s[a + 2] + s[b + 2] + s[c + 2] + s[e + 2]) * 0.25; d[o + 3] = (s[a + 3] + s[b + 3] + s[c + 3] + s[e + 3]) * 0.25;
      }
    }
    return { w: w2, h: h2, d };
  }
  // 箱ぼかし（ch 本の帯を持つ配列をその場で）。3 回かけるとガウスに近づく
  function boxBlur(d, w, h, ch, r, passes) {
    if (r < 1) return;
    const t = new Float32Array(Math.max(w, h)), k = 1 / (2 * r + 1);
    for (let p = 0; p < passes; p++) for (let c = 0; c < ch; c++) {
      for (let y = 0; y < h; y++) {
        const o = y * w * ch + c; let acc = 0;
        for (let x = -r; x <= r; x++) acc += d[o + clamp(x, 0, w - 1) * ch];
        for (let x = 0; x < w; x++) { t[x] = acc * k; acc += d[o + Math.min(w - 1, x + r + 1) * ch] - d[o + Math.max(0, x - r) * ch]; }
        for (let x = 0; x < w; x++) d[o + x * ch] = t[x];
      }
      for (let x = 0; x < w; x++) {
        const o = x * ch + c, st = w * ch; let acc = 0;
        for (let y = -r; y <= r; y++) acc += d[o + clamp(y, 0, h - 1) * st];
        for (let y = 0; y < h; y++) { t[y] = acc * k; acc += d[o + Math.min(h - 1, y + r + 1) * st] - d[o + Math.max(0, y - r) * st]; }
        for (let y = 0; y < h; y++) d[o + y * st] = t[y];
      }
    }
  }
  // o: { seed, sc(1080p を 1 とした倍率), sky, layers, detail(y,lvl), size(y), dots, bloom, halo, haloT, impasto, tex, brK, wob }
  function painterly(img, w, h, o) {
    const N = w * h, px = img.data, src = new Float32Array(N * 4), sc = o.sc, r = rng(hash(91, o.sky ? 1 : 2, o.seed));
    for (let i = 0; i < N * 4; i += 4) { const a = px[i + 3] / 255; src[i] = px[i] * a; src[i + 1] = px[i + 1] * a; src[i + 2] = px[i + 2] * a; src[i + 3] = px[i + 3]; }
    const pyr = [{ w, h, d: src }]; for (let k = 1; k <= 4; k++) pyr.push(halve(pyr[k - 1]));
    // 筆の向き: 色の変わり目に沿わせる（構造テンソル）。変化の乏しいところは緩い横流れ
    const G = pyr[2], gw = G.w, gh = G.h, J = new Float32Array(gw * gh * 3), E = new Float32Array(gw * gh);
    {
      const lum = new Float32Array(gw * gh), g = G.d;
      for (let i = 0, j = 0; i < gw * gh; i++, j += 4) lum[i] = 0.3 * g[j] + 0.59 * g[j + 1] + 0.11 * g[j + 2] + 0.4 * g[j + 3];
      for (let y = 1; y < gh - 1; y++) for (let x = 1; x < gw - 1; x++) {
        const i = y * gw + x, gx = lum[i + 1] - lum[i - 1] + 0.5 * (lum[i + 1 - gw] - lum[i - 1 - gw] + lum[i + 1 + gw] - lum[i - 1 + gw]);
        const gy = lum[i + gw] - lum[i - gw] + 0.5 * (lum[i + gw - 1] - lum[i - gw - 1] + lum[i + gw + 1] - lum[i - gw + 1]);
        J[i * 3] = gx * gx; J[i * 3 + 1] = gx * gy; J[i * 3 + 2] = gy * gy; E[i] = gx * gx + gy * gy;
      }
      boxBlur(J, gw, gh, 3, 2, 2); boxBlur(E, gw, gh, 1, 1, 1);
    }
    const ph = (o.seed % 97) * 0.7;
    const dirAt = (x, y, lvl) => {
      const i0 = clamp(y >> 2, 0, gh - 1) * gw + clamp(x >> 2, 0, gw - 1), i = i0 * 3, a = J[i], b = J[i + 1], c = J[i + 2];
      const m = Math.sqrt((a - c) * (a - c) + 4 * b * b), drift = o.drift0 + o.drift * Math.sin(x * 0.0031 / sc + y * 0.0057 / sc + ph), dm = o.dirMin(y);
      // ぼかした向きは縁から離れた平らなところまで届く。そこで縁に倣うと、塔の上の霞に縦の筋、淡い山肌にうねりが出る
      const ke = clamp(E[i0] / (dm * 4));
      if (m < dm || ke < 0.04 || (lvl >= 2 && o.flat(y))) return drift;
      let th = 0.5 * Math.atan2(2 * b, a - c) + Math.PI / 2; if (th > Math.PI / 2) th -= Math.PI;
      const k = clamp(m / (dm * 8)) * ke; return th * k + drift * (1 - k);
    };
    const out = new Float32Array(N * 4), hgt = new Float32Array(N);
    upsample4(out, w, h, pyr[3]);
    const tab = new Float32Array(16), brK = o.brK, wob = o.wob * sc;
    function layer(wpx0, lvl, thr, tol, lenK, op, jit, stepK) {
      const L = pyr[lvl], ld = L.d, lw = L.w, lh = L.h, step = wpx0 * stepK, nx = Math.ceil(w / step) + 1, ny = Math.ceil(h / step) + 1, n = nx * ny;
      const ref = (x, y) => (clamp(y >> lvl, 0, lh - 1) * lw + clamp(x >> lvl, 0, lw - 1)) * 4;
      // 格子を順に辿ると鱗のような重なりが出るので、互いに素な歩幅で飛び飛びに置く
      let stride = Math.floor(n * 0.6180339) | 1; while (gcd(stride, n) !== 1) stride += 2;
      for (let q = 0, idx = 0; q < n; q++, idx = (idx + stride) % n) {
        const cx = ((idx % nx) - 0.5 + r()) * step, cy = (Math.floor(idx / nx) - 0.5 + r()) * step, jl = r(), jw = r(), ja = r(), jh = r();
        const xi = Math.round(cx), yi = Math.round(cy);
        if (xi < 0 || yi < 0 || xi >= w || yi >= h) continue;
        const det = o.detail(yi, lvl, wpx0 < 4 * sc); if (det <= 0) continue;
        const ri = ref(xi, yi), oi = (yi * w + xi) * 4;
        const cr = ld[ri], cg = ld[ri + 1], cb = ld[ri + 2], ca = ld[ri + 3];
        const err = Math.abs(cr - out[oi]) + Math.abs(cg - out[oi + 1]) + Math.abs(cb - out[oi + 2]) + Math.abs(ca - out[oi + 3]);
        if (thr > 0 ? err * det < thr : ca < 1 && out[oi + 3] < 1) continue;
        const wpx = wpx0 * o.size(yi, lvl), hw = wpx / 2, soft = Math.max(1, hw * o.soft);
        const th = dirAt(xi, yi, lvl) + (ja - 0.5) * o.dirJit, ct = Math.cos(th), st = Math.sin(th);
        // 色が変わるところで筆を止める。境目を少し越えるくらいが絵らしい
        const maxL = hw * lenK * (0.6 + 0.8 * jl), tolk = det > 1 ? tol / det : tol; let L0 = hw * 0.5, L1 = hw * 0.5;
        for (let t = hw; t <= maxL; t += hw * 0.6) { const j = ref(Math.round(cx + ct * t), Math.round(cy + st * t)); if (Math.abs(ld[j] - cr) + Math.abs(ld[j + 1] - cg) + Math.abs(ld[j + 2] - cb) + Math.abs(ld[j + 3] - ca) > tolk) break; L1 = t; }
        for (let t = hw; t <= maxL; t += hw * 0.6) { const j = ref(Math.round(cx - ct * t), Math.round(cy - st * t)); if (Math.abs(ld[j] - cr) + Math.abs(ld[j + 1] - cg) + Math.abs(ld[j + 2] - cb) + Math.abs(ld[j + 3] - ca) > tolk) break; L0 = t; }
        // 手の揺れ: 置く位置を緩やかにずらす。定規で引いたような直線が消える
        const wk = wob * o.size(yi, 3), wx = wk * (Math.sin(cy * 0.023 / sc + cx * 0.011 / sc + ph) + 0.5 * Math.sin(cy * 0.051 / sc - cx * 0.037 / sc)), wy = wk * 0.6 * (Math.sin(cx * 0.019 / sc - cy * 0.013 / sc + 2 * ph) + 0.5 * Math.sin(cx * 0.043 / sc + cy * 0.029 / sc));
        const mx = cx + ct * (L1 - L0) / 2 + wx, my = cy + st * (L1 - L0) / 2 + wy, Lh = (L0 + L1) / 2, ext = Lh + hw + 1;
        const x0 = Math.max(0, Math.floor(mx - ext)), x1 = Math.min(w - 1, Math.ceil(mx + ext)), y0 = Math.max(0, Math.floor(my - ext)), y1 = Math.min(h - 1, Math.ceil(my + ext));
        for (let k = 0; k < 16; k++) tab[k] = r();
        const jk = jit * o.jitK(yi), nb = Math.min(14, Math.max(3, Math.round(wpx / (2.6 * sc)))), lm = 1 + (jw - 0.5) * jk, wm = (jh - 0.5) * jk * 90;
        const sr = cr * lm + wm * ca / 255, sg = cg * lm, sb = cb * lm - wm * ca / 255, hB = jh * 1.2, dry = (0.4 + jl) * o.dry, hw2 = hw * hw, ihw = 0.5 / hw * (nb - 1), half = 0.5 * (nb - 1);
        for (let y = y0; y <= y1; y++) {
          const dy = y - my, row = y * w;
          for (let x = x0; x <= x1; x++) {
            const dx = x - mx, a = dx * ct + dy * st, b = dy * ct - dx * st;
            let ab = (a < 0 ? -a : a) - Lh; if (ab < 0) ab = 0;
            const d2 = ab * ab + b * b; if (d2 >= hw2) continue;
            let e = (hw - Math.sqrt(d2)) / soft; if (e > 1) e = 1;
            const t = b * ihw + half, ti = t | 0, tf = t - ti, br = tab[ti] * (1 - tf) + tab[ti + 1] * tf;
            let al = e * e * (3 - 2 * e) * op; const tail = a / Lh;
            if (tail > 0.1) { let dq = (tail - 0.1) * dry; if (dq > 1) dq = 1; al *= 1 - dq * (1 - br); }
            const m = 1 + brK * (br - 0.5), j = row + x, i = j * 4;
            out[i] += (sr * m - out[i]) * al; out[i + 1] += (sg * m - out[i + 1]) * al; out[i + 2] += (sb * m - out[i + 2]) * al; out[i + 3] += (ca - out[i + 3]) * al;
            hgt[j] += (hB + br - hgt[j]) * al;
          }
        }
      }
    }
    for (const Ly of o.layers) layer(Ly[0] * sc, Ly[1], Ly[2], Ly[3], Ly[4], Ly[5], Ly[6], Ly[7]);

    // 小さな光（窓・街灯・星）は筆でつぶれるので、下絵から拾って点として置き直し、にじませる。
    // にじみは 1/4 の解像度にまとめてから一度だけ全体へ戻す
    const Q = pyr[2], qw = Q.w, qh = Q.h, glow = new Float32Array(qw * qh * 3), l1 = pyr[1], kd = o.dots;
    if (kd > 0 || o.bloom > 0) {
      const lights = new Float32Array(qw * qh * 3);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4, j = ((y >> 1) * l1.w + (x >> 1)) * 4;
        // 透明との境目では差分が縁取りになってしまうので拾わない
        if (src[i + 3] < 250 || l1.d[j + 3] < 250) continue;
        const dr = src[i] - l1.d[j] - 5, dg = src[i + 1] - l1.d[j + 1] - 5, db = src[i + 2] - l1.d[j + 2] - 5;
        if (dr <= 0 && dg <= 0 && db <= 0) continue;
        const pr = dr > 0 ? dr : 0, pg = dg > 0 ? dg : 0, pb = db > 0 ? db : 0, m = ((y >> 2) * qw + (x >> 2)) * 3;
        // 細い筆がすでに拾った光には足さない。二重に明るくなって夜の街が白く飛ぶ
        const e0 = src[i] - out[i], e1 = src[i + 1] - out[i + 1], e2 = src[i + 2] - out[i + 2];
        if (e0 > 0) out[i] += Math.min(e0, pr * kd); if (e1 > 0) out[i + 1] += Math.min(e1, pg * kd); if (e2 > 0) out[i + 2] += Math.min(e2, pb * kd);
        lights[m] += pr; lights[m + 1] += pg; lights[m + 2] += pb;
      }
      if (o.bloom > 0) {
        const wide = lights.slice();
        boxBlur(lights, qw, qh, 3, Math.max(1, Math.round(1.5 * sc)), 3); boxBlur(wide, qw, qh, 3, Math.max(2, Math.round(7 * sc)), 3);
        const k1 = 0.5 * o.bloom, k2 = 1.2 * o.bloom;
        for (let i = 0; i < glow.length; i++) glow[i] = lights[i] * k1 + wide[i] * k2;
      }
    }
    if (o.halo > 0) { // 明るい面のまわりに光がにじむ（ハレーション）
      const B = pyr[3], hb = new Float32Array(B.w * B.h * 3), t0 = o.haloT;
      for (let i = 0, j = 0; i < B.w * B.h; i++, j += 4) {
        const l = 0.3 * B.d[j] + 0.59 * B.d[j + 1] + 0.11 * B.d[j + 2], k = clamp((l - t0) / (256 - t0)) * o.halo;
        hb[i * 3] = B.d[j] * k; hb[i * 3 + 1] = B.d[j + 1] * k; hb[i * 3 + 2] = B.d[j + 2] * k;
      }
      boxBlur(hb, B.w, B.h, 3, Math.max(2, Math.round(5 * sc)), 3);
      for (let y = 0; y < qh; y++) for (let x = 0; x < qw; x++) { const i = (y * qw + x) * 3, j = (Math.min(B.h - 1, y >> 1) * B.w + Math.min(B.w - 1, x >> 1)) * 3; glow[i] += hb[j]; glow[i + 1] += hb[j + 1]; glow[i + 2] += hb[j + 2]; }
      boxBlur(glow, qw, qh, 3, 1, 1);
    }
    // 絵具の盛り上がりと画布の目。左上からの光で凹凸に薄い明暗をつける
    const kI = o.impasto, kT = o.tex, sat = o.sat, ts = o.seed | 0, wvx = new Float32Array(w), wvy = new Float32Array(h), useGlow = o.halo > 0 || o.bloom > 0;
    for (let x = 0; x < w; x++) wvx[x] = Math.sin(x * 2.1 / sc); for (let y = 0; y < h; y++) wvy[y] = Math.sin(y * 2.1 / sc) * 0.6 * kT;
    const sx = qw / w, sy = qh / h;
    for (let y = 0; y < h; y++) {
      const fy = clamp((y + 0.5) * sy - 0.5, 0, qh - 1), gy0 = Math.floor(fy), gy1 = Math.min(qh - 1, gy0 + 1), ty = fy - gy0;
      for (let x = 0; x < w; x++) {
        const j = y * w + x, i = j * 4;
        let a = out[i + 3], R = out[i], Gc = out[i + 1], B = out[i + 2];
        if (useGlow) {
          const fx = clamp((x + 0.5) * sx - 0.5, 0, qw - 1), gx0 = Math.floor(fx), gx1 = Math.min(qw - 1, gx0 + 1), tx = fx - gx0;
          const p = (gy0 * qw + gx0) * 3, q = (gy0 * qw + gx1) * 3, u = (gy1 * qw + gx0) * 3, v = (gy1 * qw + gx1) * 3, wa = (1 - tx) * (1 - ty), wb = tx * (1 - ty), wc = (1 - tx) * ty, we = tx * ty;
          const lr = glow[p] * wa + glow[q] * wb + glow[u] * wc + glow[v] * we, lg = glow[p + 1] * wa + glow[q + 1] * wb + glow[u + 1] * wc + glow[v + 1] * we, lb = glow[p + 2] * wa + glow[q + 2] * wb + glow[u + 2] * wc + glow[v + 2] * we;
          if (lr + lg + lb > 0.3) { // 加算ではなくスクリーンで重ねる。明るいところが白く飛ばない
            const mxl = lr > lg ? (lr > lb ? lr : lb) : (lg > lb ? lg : lb);
            R += lr * (1 - R / 255); Gc += lg * (1 - Gc / 255); B += lb * (1 - B / 255); a = Math.min(255, a + mxl * (1 - a / 255));
          }
        }
        if (a <= 0.5) { px[i] = px[i + 1] = px[i + 2] = px[i + 3] = 0; continue; }
        if (sat !== 1) { const l = 0.3 * R + 0.59 * Gc + 0.11 * B; R = l + (R - l) * sat; Gc = l + (Gc - l) * sat; B = l + (B - l) * sat; }
        const hA = hgt[x > 0 && y > 0 ? j - w - 1 : j], hC = hgt[x < w - 1 && y < h - 1 ? j + w + 1 : j];
        let em = (hA - hC) * kI; if (em > 0.1) em = 0.1; else if (em < -0.1) em = -0.1;
        const grain = (hash(x, y, ts) & 1023) / 1023 - 0.5, m = (1 + em) * (1 + kT * grain * 1.2 + wvx[x] * wvy[y]) * 255 / (a > 255 ? 255 : a);
        px[i] = R * m; px[i + 1] = Gc * m; px[i + 2] = B * m; px[i + 3] = a;
      }
    }
    return img;
  }
  function upsample4(dst, w, h, L) {
    const sx = L.w / w, sy = L.h / h, s = L.d, lw = L.w, lh = L.h;
    for (let y = 0; y < h; y++) {
      const fy = clamp((y + 0.5) * sy - 0.5, 0, lh - 1), y0 = Math.floor(fy), y1 = Math.min(lh - 1, y0 + 1), ty = fy - y0;
      for (let x = 0; x < w; x++) {
        const fx = clamp((x + 0.5) * sx - 0.5, 0, lw - 1), x0 = Math.floor(fx), x1 = Math.min(lw - 1, x0 + 1), tx = fx - x0;
        const a = (y0 * lw + x0) * 4, b = (y0 * lw + x1) * 4, c = (y1 * lw + x0) * 4, e = (y1 * lw + x1) * 4, o = (y * w + x) * 4, wa = (1 - tx) * (1 - ty), wb = tx * (1 - ty), wc = (1 - tx) * ty, we = tx * ty;
        dst[o] = s[a] * wa + s[b] * wb + s[c] * wc + s[e] * we; dst[o + 1] = s[a + 1] * wa + s[b + 1] * wb + s[c + 1] * wc + s[e + 1] * we;
        dst[o + 2] = s[a + 2] * wa + s[b + 2] * wb + s[c + 2] * wc + s[e + 2] * we; dst[o + 3] = s[a + 3] * wa + s[b + 3] * wb + s[c + 3] * wc + s[e + 3] * we;
      }
    }
  }
  function gcd(a, b) { while (b) { const t = a % b; a = b; b = t; } return a; }

  // 下絵を別の画布に描き、塗り直してから貼る。処理する画素数に上限を置いて、高精細の画面でも時間が延びないようにする
  function repaint(ctx, W, H, s, base, maxPx, opt) {
    const T = ctx.getTransform ? ctx.getTransform() : { a: 1 }, k0 = Math.abs(T.a) || 1, k = k0 * Math.min(1, Math.sqrt(maxPx / (W * H * k0 * k0)));
    const w = Math.max(8, Math.round(W * k)), h = Math.max(8, Math.round(H * k)), cv = makeCanvas(w, h), c = cv.getContext('2d');
    c.setTransform(w / W, 0, 0, h / H, 0, 0); base(c, W, H, s);
    const img = c.getImageData(0, 0, w, h);
    if (s.underpaint) return cv; // 下絵の確認用
    painterly(img, w, h, opt(h / 1080, s.y0 * h / H, h));
    c.putImageData(img, 0, 0);
    return cv;
  }
  // 街の霞は空の低いところにもかかる。空と背景を別の層に描くので、空の側にも同じ霞を置いて色をつなぐ
  function skyWithVeil(ctx, W, H, s) {
    baseSky(ctx, W, H, s);
    const el = s.sun.el, c = overcast(s.cloud), y0 = s.y0, lowSun = smooth(-1.5, 3.5, el) * Math.pow(1 - c, 1.5) * (1 - smooth(4, 18, el)), night = 1 - smooth(-5.5, 2.5, el);
    const fogMid = horizonColor(s, 266), ga = glowAmt(s), xs = (s.sun.az - s.azL) * s.ppd;
    for (const a of [0.1 + 0.12 * lowSun + 0.1 * s.haze, 0.05 + 0.05 * s.haze]) {
      ctx.fillStyle = rgb(fogMid, a); ctx.fillRect(0, 0, W, y0 + 12);
      if (ga > 0.02) { const gg = ctx.createRadialGradient(xs, y0, 0, xs, y0, wu(s) * 0.3), gc = ramp(GLOW, el); gg.addColorStop(0, rgb(gc, Math.min(0.8, 2 * ga * a))); gg.addColorStop(1, rgb(gc, 0)); ctx.fillStyle = gg; ctx.fillRect(0, 0, W, y0 + 12); }
    }
    if (night > 0.05) { // 街明かりが低い空を染める
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      const hz = 1 + 1.2 * s.haze, cx = ((s.marks && s.marks.odori ? s.marks.odori.az : 266) - s.azL + 4) * s.ppd;
      puff(ctx, cx, y0 + 30, wu(s) * 0.3 * hz, 120 * hz, [255, 176, 110], 0.2 * night);
      puff(ctx, cx, y0 + 30, wu(s) * 0.75, 90 * hz, [255, 168, 110], 0.13 * night);
      ctx.restore();
    }
  }
  let skyCache = null;
  function paintSky(ctx, W, H, s) {
    const T = ctx.getTransform ? ctx.getTransform() : { a: 1 };
    // 空は毎回呼ばれる。太陽が目に見えて動くまでは塗り直した結果を使い回す
    const key = [W, H, T.a, s.y0, s.ppd, s.ex, s.azL, s.seed, (s.cloud || 0).toFixed(2), (s.haze || 0).toFixed(2), Math.round(s.sun.el * 4), Math.round(s.sun.az * 4), s.profile && s.profile.ang.length, s.month, s.date ? s.date.join('-') : ''].join('|');
    if (!skyCache || skyCache.key !== key) {
      const night = 1 - smooth(-9, 0, s.sun.el);
      // 薄明の紫と桃色は彩度が上がりやすい。色ではなく明暗で見せたいので少し抑える
      const tw = smooth(-10, -4, s.sun.el) * (1 - smooth(-1, 6, s.sun.el));
      // 空は滑らかなので粗い解像度で塗って引き伸ばす
      const cv = repaint(ctx, W, H, s, skyWithVeil, 1.1e6, (sc, y0, h) => ({
        seed: s.seed, sc, sky: true, sat: lerp(0.93, 0.8, tw), dots: 1, bloom: 0.5 * night, halo: 0.14 * glowAmt(s), haloT: 205, impasto: 0.02, tex: 0.03, brK: 0.035, wob: 0, soft: 0.7, dry: 0.5,
        drift0: -0.06, drift: 0.12, dirMin: () => 5, jitK: () => 1, flat: () => false, dirJit: 0.22,
        layers: [[84, 3, 0, 50, 4.5, 0.8, 0.03, 0.7], [40, 2, 8, 36, 4, 0.8, 0.025, 0.55], [16, 1, 14, 34, 3, 0.85, 0.02, 0.5], [7, 0, 30, 40, 2.5, 0.9, 0.015, 0.5]],
        detail: y => (y < y0 + 30 * sc ? 1 : 0), size: () => 1,
      }));
      sunDisc(cv.getContext('2d'), s, true);
      skyCache = { key, cv };
    }
    ctx.drawImage(skyCache.cv, 0, 0, W, H);
  }
  function paintBackground(ctx, W, H, s) {
    const night = 1 - smooth(-5.5, 2.5, s.sun.el), el = s.sun.el, lowSun = smooth(-1.5, 3.5, el) * (1 - smooth(4, 18, el)) * (1 - overcast(s.cloud));
    const cv = repaint(ctx, W, H, s, baseBackground, 2.6e6, (sc, y0, h) => {
      const fg = y => smooth(0.12, 0.85, (y - y0) / (h - y0));
      return {
        seed: s.seed, sc, sky: false, sat: 0.96, dots: 0.5 + 0.5 * night, bloom: 0.25 + 0.85 * night, halo: 0.1 + 0.25 * lowSun, haloT: lerp(190, 150, lowSun), impasto: 0.035, tex: 0.022, brK: 0.08, wob: 2.2, soft: 0.5, dry: 1,
        drift0: 0, drift: 0.2, dirMin: y => (y < y0 ? 70 : 14), jitK: y => (y < y0 ? 0.45 : y < y0 + 46 * sc ? 0.65 : 1), flat: y => y < y0 + 46 * sc, dirJit: 0.4,
        layers: [[46, 3, 0, 70, 3.6, 0.92, 0.07, 0.8], [22, 2, 14, 36, 3.2, 0.9, 0.06, 0.6], [10, 1, 22, 40, 2.6, 0.9, 0.05, 0.54], [4.6, 0, 30, 44, 2.2, 0.92, 0.03, 0.5], [2.5, 0, 46, 50, 2.4, 0.9, 0.02, 0.56]],
        // 山は大きな筆のまま。街は稜線の下から手前まで細い筆を入れ、いちばん細い筆は街にだけ使う
        // 稜線の下から街の上端までは、淡い霞の上に塔が立つ。わずかな塗り残しも筋に見えるので、ここだけ念入りに直す
        detail: (y, lvl, fine) => (y < y0 - 90 * sc ? (fine ? 0 : lvl === 1 ? 1.4 : 1) : y < y0 + 46 * sc && lvl <= 1 ? 1.8 : 1),
        size: (y, lvl) => 1 + (lvl >= 2 ? 0.6 : 0.22) * fg(y),
      };
    });
    ctx.drawImage(cv, 0, 0, W, H);
  }

  const api = { skyPalette, paintSky, paintBackground };
  if (typeof module !== 'undefined') module.exports = api; else root.SapporoPaint = api;
})(this);
