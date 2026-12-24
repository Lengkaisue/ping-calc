// roof-engine.js — 屋頂設計台的算料核心（不碰畫面，純計算，可以單獨用 node 測）
// 做法：先把每一支料「排出來」（位置＋長度），料單＝把排出來的料數一數。
//      立體圖、施工圖、料單吃的是同一批料，所以三者不可能對不起來。
// 規則來源：combo-roof-v2.html 已用實單驗證的公式（4x6單斜、兩間4x6雙斜）＋新化 3x6×2 實單。
// 座標：平面 x＝左→右、y＝前→後（前在畫面上方），z＝高；單位 cm。

export const C_SPEC = {           // C型鋼斷面（腹板高/翼板寬/捲邊/厚）
  '75':  { h: 7.5, b: 4.5, lip: 1.5, t: 0.23 },
  '100': { h: 10,  b: 5,   lip: 2,   t: 0.23 },
  '125': { h: 12.5,b: 5,   lip: 2,   t: 0.23 },
  '150': { h: 15,  b: 6.5, lip: 2,   t: 0.23 },
};

export const DEFAULTS = {
  fv: 1,                   // 存檔版本：1＝封邊預設不封（12/22）
  houses: [],
  type: 'single',          // single 單斜 / gable 雙斜
  high: 'front',           // 單斜高點在哪邊：front/back/left/right（平面方向：front＝平面下方）
  face: 'bottom',          // 房子「前面」在平面哪一邊：bottom/top/left/right（師傅 12/21 要能自己指定）
  axis: 'y',               // 雙斜坡向：y＝前後斜（中脊沿左右）、x＝左右斜
  sr: 1,                   // 分水（1＝1:10）
  ov: { F: 50, B: 30, L: 30, R: 30 },
  wallTop: 260,            // 組合屋頂面高（立體圖用）
  cType: '100', cThick: 2.3,
  panel: { kind: '三合一', mat: '白鐵烤漆', color: '鐵灰', w: 75 },
  trimMat: '白鐵烤漆',
  pmax: 78,                // 橫樑間距上限
  rules: {
    sideTrimAdd: 10,       // 單斜左右包角＝板長＋這個數（4x6實單 +10、新化實單 +20）
    cMaxPiece: 700,        // 橫樑超過這個長度就在斜樑線上斷開（4x6 660 一支、新化 1240 斷兩支）
    gutter: false,         // 低點水槽：false 不要／'一般' 白鐵一般水槽／'藝術' 白鐵藝術水槽
    gutterSpare: 0,        // 水槽架備用
    cornerPad: 0,          // 雙斜四角墊高（cm）；左鎮 10
    gutterRacks: null,     // 雙斜水槽架支數照單（null＝每片浪板一支，不確定）
    // ── 雙斜細部（預設＝兩間4x6雙斜實單；玉井實單另外覆寫）──
    gPanelAdd: 5,          // 板長＝斜面長＋這個（中脊端多伸）
    gRailCut: 15,          // 斜樑＝斜面長－這個（滴水端）
    gTrim: 'flat60',       // 包角：flat60＝斜面長＋60（超過600對切）／panel20＝板長＋20
    ridgeAdd: 60,          // 中脊＝屋頂長＋這個
    supportLen: 100, supportQty: null,   // 斜樑支撐長度、支數（null＝組數×2）
    angles: 5,             // 1.5" 角鐵支數
    purlinCut: 0,          // 每段橫樑再扣（玉井 596/446＝600/450 各扣4）
    screws: null,          // {panel, c, nail} 包數直接照單；null＝照規則算
    extras: [],            // 這案固定要叫的其他料 [分類, 品名, 長, 數量, 說明]
    fascia: [], // 屋頂要封邊的邊（裝潢板）：'L'左 'R'右 'F'前 'B'後（永安：前後右）；預設不封（師傅 12/22：本來就是），畫面上按開
    midPost: 'auto',       // 斜樑中間加單C支撐（後壁楊嘉雯做法）。'auto'＝斜樑≥midPostMin 才加（師傅 12/03：5米以上就要有）；true 一律加；false 不加
    midPostMin: 500,
  },
};

const TOL = 1;
const r1 = (v) => Math.round(v * 10) / 10;
const uniqSorted = (arr) => {
  const s = [...arr].sort((a, b) => a - b), out = [];
  s.forEach((v) => { if (!out.length || Math.abs(out[out.length - 1] - v) > TOL) out.push(v); });
  return out;
};
const deep = (o) => JSON.parse(JSON.stringify(o));

// ── 前後左右的叫法：平面方向 F(下)/B(上)/L/R → 師傅指定前面後的名字 ──
// 站在「前面」朝房子看：前面在上方時左右也會對調
export const FACE_MAP = {
  bottom: { F: '前', B: '後', L: '左', R: '右' },
  top:    { B: '前', F: '後', R: '左', L: '右' },
  left:   { L: '前', R: '後', B: '左', F: '右' },
  right:  { R: '前', L: '後', F: '左', B: '右' },
};
export function sideName(s, k) { return (FACE_MAP[(s && s.face) || 'bottom'] || FACE_MAP.bottom)[k]; }

// ── 平面 ↔ 屋頂座標（a＝橫樑方向、b＝順著坡，單斜從高點往低點）──
function frame(s) {
  const o = s.ov;
  if (s.type === 'gable') {
    return s.axis === 'y'
      ? { toL: (x, y) => [x, y], toP: (a, b) => [a, b], ovA0: o.L, ovA1: o.R, ovB0: o.F, ovB1: o.B, names: [sideName(s, 'F'), sideName(s, 'B')], keys: { a0: 'L', a1: 'R', b0: 'F', b1: 'B' } }
      : { toL: (x, y) => [y, x], toP: (a, b) => [b, a], ovA0: o.F, ovA1: o.B, ovB0: o.L, ovB1: o.R, names: [sideName(s, 'L'), sideName(s, 'R')], keys: { a0: 'F', a1: 'B', b0: 'L', b1: 'R' } };
  }
  switch (s.high) {
    case 'back':  return { toL: (x, y) => [x, -y], toP: (a, b) => [a, -b], ovA0: o.L, ovA1: o.R, ovB0: o.B, ovB1: o.F, keys: { a0: 'L', a1: 'R', b0: 'B', b1: 'F' } };
    case 'left':  return { toL: (x, y) => [y, x],  toP: (a, b) => [b, a],  ovA0: o.F, ovA1: o.B, ovB0: o.L, ovB1: o.R, keys: { a0: 'F', a1: 'B', b0: 'L', b1: 'R' } };
    case 'right': return { toL: (x, y) => [y, -x], toP: (a, b) => [-b, a], ovA0: o.F, ovA1: o.B, ovB0: o.R, ovB1: o.L, keys: { a0: 'F', a1: 'B', b0: 'R', b1: 'L' } };
    default:      return { toL: (x, y) => [x, y],  toP: (a, b) => [a, b],  ovA0: o.L, ovA1: o.R, ovB0: o.F, ovB1: o.B, keys: { a0: 'L', a1: 'R', b0: 'F', b1: 'B' } };
  }
}

function localRects(s, f) {
  return s.houses.map((h, i) => {
    const p = [f.toL(h.x, h.y), f.toL(h.x + h.w, h.y + h.d)];
    return { i, a0: Math.min(p[0][0], p[1][0]), a1: Math.max(p[0][0], p[1][0]), b0: Math.min(p[0][1], p[1][1]), b1: Math.max(p[0][1], p[1][1]) };
  });
}

// 房子拼起來的外框是不是剛好一個長方形（L型、缺角＝不是）
function isRectUnion(R) {
  const A0 = Math.min(...R.map((r) => r.a0)), A1 = Math.max(...R.map((r) => r.a1));
  const B0 = Math.min(...R.map((r) => r.b0)), B1 = Math.max(...R.map((r) => r.b1));
  const area = R.reduce((t, r) => t + (r.a1 - r.a0) * (r.b1 - r.b0), 0);
  return Math.abs(area - (A1 - A0) * (B1 - B0)) < 1;
}

// 正交多邊形外框（房子聯集的輪廓），逆時針；回傳頂點陣列 [[a,b],...]
function unionOutline(R) {
  const as = uniqSorted(R.flatMap((r) => [r.a0, r.a1])), bs = uniqSorted(R.flatMap((r) => [r.b0, r.b1]));
  const inside = (i, j) => {
    const ca = (as[i] + as[i + 1]) / 2, cb = (bs[j] + bs[j + 1]) / 2;
    return R.some((r) => ca > r.a0 && ca < r.a1 && cb > r.b0 && cb < r.b1);
  };
  const edges = [];                                   // 有向邊，內部在左手邊
  for (let i = 0; i < as.length - 1; i++) for (let j = 0; j < bs.length - 1; j++) {
    if (!inside(i, j)) continue;
    const a0 = as[i], a1 = as[i + 1], b0 = bs[j], b1 = bs[j + 1];
    if (j === 0 || !inside(i, j - 1)) edges.push([[a0, b0], [a1, b0]]);
    if (i === as.length - 2 || !inside(i + 1, j)) edges.push([[a1, b0], [a1, b1]]);
    if (j === bs.length - 2 || !inside(i, j + 1)) edges.push([[a1, b1], [a0, b1]]);
    if (i === 0 || !inside(i - 1, j)) edges.push([[a0, b1], [a0, b0]]);
  }
  if (!edges.length) return [];
  const key = (p) => p[0].toFixed(2) + ',' + p[1].toFixed(2);
  const next = new Map(edges.map((e) => [key(e[0]), e]));
  const loop = [edges[0][0]];
  let cur = edges[0];
  for (let g = 0; g < 999; g++) {
    const n = next.get(key(cur[1]));
    if (!n || n === edges[0]) break;
    loop.push(n[0]); cur = n;
  }
  // 合併共線點
  const pts = loop.filter((p, i) => {
    const a = loop[(i - 1 + loop.length) % loop.length], c = loop[(i + 1) % loop.length];
    return !((Math.abs(a[0] - p[0]) < 1e-6 && Math.abs(c[0] - p[0]) < 1e-6) || (Math.abs(a[1] - p[1]) < 1e-6 && Math.abs(c[1] - p[1]) < 1e-6));
  });
  return pts;
}

// 外框每一邊照方向往外推出簷，回傳推完的多邊形
function offsetOutline(pts, f) {
  const n = pts.length;
  const lines = pts.map((p, i) => {
    const q = pts[(i + 1) % n];
    if (Math.abs(p[1] - q[1]) < 1e-6) {               // 平行 a 的邊
      const outward = q[0] > p[0] ? -1 : 1;           // 逆時針：往 +a 走的邊在 b 小那側
      return { horiz: true, v: p[1] + outward * (outward < 0 ? f.ovB0 : f.ovB1), side: outward < 0 ? 'b0' : 'b1' };
    }
    const outward = q[1] > p[1] ? 1 : -1;             // 往 +b 走的邊在 a 大那側
    return { horiz: false, v: p[0] + outward * (outward > 0 ? f.ovA1 : f.ovA0), side: outward > 0 ? 'a1' : 'a0' };
  });
  const out = [];
  for (let i = 0; i < n; i++) {
    const L1 = lines[(i - 1 + n) % n], L2 = lines[i];
    out.push(L1.horiz ? [L2.v, L1.v] : [L1.v, L2.v]);
  }
  return { pts: out, lines };
}

// 一條長料要不要斷：超過 maxPiece 就在「斜樑線」上斷，斷點挑最接近平均分的那條線
function splitOnLines(x0, x1, lines, maxPiece) {
  const len = x1 - x0;
  if (len <= maxPiece + 0.01) return [[x0, x1]];
  const k = Math.ceil(len / maxPiece);
  const cuts = [];
  for (let j = 1; j < k; j++) {
    const target = x0 + (len * j) / k;
    const cand = lines.filter((v) => v > x0 + 1 && v < x1 - 1 && !cuts.includes(v));
    if (!cand.length) break;
    cuts.push(cand.reduce((b, v) => (Math.abs(v - target) < Math.abs(b - target) ? v : b)));
  }
  cuts.sort((a, b) => a - b);
  const pts = [x0, ...cuts, x1];
  return pts.slice(0, -1).map((v, i) => [v, pts[i + 1]]);
}

function piecesOf(len, maxPiece) {
  const k = Math.max(1, Math.ceil(len / maxPiece - 1e-9));
  return { k, each: Math.round(len / k) };
}

// ═════════════════════════════════════════════════════════════════════
export function computeRoof(input) {
  const s = Object.assign(deep(DEFAULTS), deep(input || {}));
  s.ov = Object.assign({}, DEFAULTS.ov, s.ov); s.rules = Object.assign({}, DEFAULTS.rules, s.rules);
  s.panel = Object.assign({}, DEFAULTS.panel, s.panel);
  const out = { members: [], order: [], warnings: [], notes: [], drawings: { posts: [], purlinFaces: [], rafters: [] }, ok: true };
  if (!s.houses.length) { out.ok = false; out.warnings.push('先放房子'); return out; }

  const f = frame(s);
  const R = localRects(s, f);
  const rect = isRectUnion(R);
  const sl = s.sr / 10;
  const cName = `C型鋼${s.cType}型${s.cThick}t`;
  const items = new Map();                  // 料單：key → {cat,name,len,qty,note,keys}
  const add = (cat, name, len, qty, note, mkey) => {
    const k = `${cat}|${name}|${len ?? ''}`;
    const it = items.get(k) || { cat, name, len, qty: 0, note: note || '', key: k, order: items.size };
    it.qty += qty; if (note) it.note = note; items.set(k, it);
    return k;
  };
  // 橫樑料單備註：照師傅給過的量法（新化施工圖「5／64／69×4」、左鎮單「間距64」）＝頭尾切齊、中間每 sp 一支、量同一邊
  const FW = (C_SPEC[s.cType] || C_SPEC['100']).b;
  const spNote = (sp, keys, face, gable) => {
    const txt = `${face ? face + '面' : ''}間距 ${r1(sp)}（量同一邊${gable ? '，中脊端內縮15' : ''}）`;
    [...new Set(keys)].forEach((k) => { const it = items.get(k); if (!it) return; it.note = it.note && !it.note.includes(txt) ? it.note + '；' + txt : txt;
      it.note = it.note.replace(/^.面間距 (\S+)（([^）]*)）；.面間距 \1（\2）$/, '兩面間距 $1（$2）'); });
  };
  const W = s.wallTop;
  const mem = (m) => { out.members.push(m); };
  const P3 = (a, b, z) => { const p = f.toP(a, b); return [p[0], p[1], z]; };

  const A0h = Math.min(...R.map((r) => r.a0)), A1h = Math.max(...R.map((r) => r.a1));
  const B0h = Math.min(...R.map((r) => r.b0)), B1h = Math.max(...R.map((r) => r.b1));
  const A0 = A0h - f.ovA0, A1 = A1h + f.ovA1;
  const lines = uniqSorted(R.flatMap((r) => [r.a0, r.a1]));     // 斜樑線＝每間的牆線（兩端＋相接面）
  const pw = s.panel.w;

  if (s.type === 'none') {
    out.ok = false;
    out.warnings.push('房子排好後，在右邊「屋頂」選單斜或雙斜，屋頂才會蓋上去。');
    return finish();
  }
  if (s.type === 'gable' && !rect) out.notes.push('L型雙斜：屋頂照外框蓋成一整片長方形，缺角那塊當走廊（玉井實單的做法）。轉角要不要立柱、單上沒寫。');

  if (s.type === 'single') single(); else gable();
  return finish();

  // ── 單斜：整片同一斜面（L 型＝罩斜，整片罩過去）──────────────────────────
  function single() {
    const bLow = B1h;
    const zAt = (b) => W + sl * (bLow - b);                         // 斜樑底面高
    if (!rect) out.notes.push('L型／缺角罩斜：照「整片同一斜面」排料，還沒用實單驗證，數字先參考。');
    const touching = (L) => R.filter((r) => L >= r.a0 - TOL && L <= r.a1 + TOL);

    // 斜樑（雙C）＋中柱（雙C）＋封口板
    const rafterInfo = []; let usedMid = false;
    lines.forEach((L, li) => {
      const T = touching(L);
      const bmin = Math.min(...T.map((r) => r.b0)), bmax = Math.max(...T.map((r) => r.b1));
      const sb = bmin - f.ovB0, eb = bmax + f.ovB1;
      const panel = Math.round(eb - sb), rail = panel - 15;
      const k = add('C型鋼', '斜樑', rail, 2, '雙C 一組2支');
      const off = li === 0 ? 5 : li === lines.length - 1 ? -5 : 0;      // 兩端那組往屋內收，外緣齊牆
      const ac = L + off;
      mem({ kind: 'rafter', key: k, label: `斜樑 ${rail}（雙C）`, a: ac, b0: sb, b1: sb + rail, z0: zAt(sb), z1: zAt(sb + rail), dbl: true, p0: P3(ac, sb, zAt(sb)), p1: P3(ac, sb + rail, zAt(sb + rail)) });
      add('自備', '封口板10x10 1.2t', null, 2, '斜樑兩頭各一片，師傅自己有料');
      rafterInfo.push({ a: ac, sb, rail });
      // 斜樑中間支撐：斜樑夠長時，在每兩個支點（中柱、低邊牆）中間立一支單C
      if (s.rules.midPost === true || (s.rules.midPost === 'auto' && rail >= s.rules.midPostMin)) {
        const sup = uniqSorted([...T.map((r) => r.b0 + 5), bLow]);
        for (let i = 0; i + 1 < sup.length; i++) {
          const bm = (sup[i] + sup[i + 1]) / 2, hh = sl * (bLow - bm), len = Math.round(hh);
          const pk = add('C型鋼', '斜樑中間支撐（單C）', len, 1, '斜樑5米以上中間要撐，頂面照坡度斜切（後壁楊嘉雯做法）');
          mem({ kind: 'post1', key: pk, label: `斜樑中間支撐 ${len}（單C）`, a: ac, b: bm, p0: P3(ac, bm, W), p1: P3(ac, bm, W + hh) });
          usedMid = true;
        }
      }
      // 中柱：每間房子在這條線上的高邊各一組
      uniqSorted(T.map((r) => r.b0)).forEach((b0) => {
        // 下料長＝中柱中心處的高度；頂面斜切：高邊＋半個深度、低邊－半個深度（新化 30 → 高30.5／低29.5）
        const len = Math.round(sl * (bLow - b0)), hHi = len + sl * 5, hLo = len - sl * 5;
        const pk = add('C型鋼', '中柱', len, 2, '雙C 一組2支，頂面照坡度斜切');
        mem({ kind: 'post', key: pk, label: `中柱 ${len}（斜切 高${r1(hHi)}／低${r1(hLo)}）`, a: ac, b: b0 + 5, z0: W, z1: W + hHi, p0: P3(ac, b0 + 5, W), p1: P3(ac, b0 + 5, W + hHi) });
        out.drawings.posts.push({ len, hi: r1(hHi), lo: r1(hLo), deg: r1(Math.atan(sl) * 180 / Math.PI), depth: 10 });
      });
    });

    // 橫樑：從高點切齊起排，間距不超過 pmax（照 v2 已驗證公式）
    const longest = rafterInfo.reduce((m, r) => (r.rail > m.rail ? r : m), rafterInfo[0]);
    const Bs = longest.sb, run = longest.rail;
    const n = Math.max(2, Math.ceil(run / s.pmax) + 1), sp = run / (n - 1);   // v2 已驗證：間距＝斜樑長÷(支數−1)，量同一邊
    const rows = [], pKeys = [];
    for (let k = 0; k < n; k++) {
      const b = Bs + (k < n - 1 ? sp * k + FW / 2 : run - FW / 2);   // 第一支切齊斜樑頭、每 sp 一支（量同一邊）、最後一支切齊斜樑尾
      // 這一排經過哪些房子（出簷範圍也算）
      const cov = R.filter((r) => b >= r.b0 - f.ovB0 - TOL && b <= r.b1 + f.ovB1 + TOL);
      const segs = uniqSorted(cov.flatMap((r) => [r.a0])).map(() => null);
      const iv = cov.map((r) => [r.a0, r.a1]).sort((x, y) => x[0] - y[0]);
      const merged = [];
      iv.forEach((v) => { const m = merged[merged.length - 1]; if (m && v[0] <= m[1] + TOL) m[1] = Math.max(m[1], v[1]); else merged.push([...v]); });
      merged.forEach(([x0, x1]) => {
        const e0 = x0 - f.ovA0, e1 = x1 + f.ovA1;
        splitOnLines(e0, e1, lines, s.rules.cMaxPiece).forEach(([p0, p1]) => {
          const len = Math.round(p1 - p0);
          if (len > s.rules.cMaxPiece + 0.5 && !out._longWarn) { out._longWarn = 1; out.warnings.push(`橫樑有一段 ${len} 超過一支料長，斜樑線之間太遠，中間要再加一組斜樑（L型的加法還沒驗證）`); }
          const kk = add('C型鋼', '橫樑', len, 1, ''); pKeys.push(kk);
          const z = zAt(b) + 10;                                     // 坐在斜樑上
          mem({ kind: 'purlin', key: kk, label: `橫樑 ${len}`, b, a0: p0, a1: p1, z, p0: P3(p0, b, z), p1: P3(p1, b, z) });
        });
      });
      rows.push(b);
      void segs;
    }
    out.drawings.purlinFaces.push({ name: '屋頂', rail: run, n, sp: r1(sp), first: '頭尾兩支切齊斜樑頭尾', from: '高點',
      ticks: [Bs, Bs + FW, ...Array.from({ length: n - 1 }, (_, k) => Bs + sp * (k + 1))] });
    spNote(sp, pKeys, '', false);
    out.notes.push(`橫樑 ${n} 排，間距 ${r1(sp)}（不超過 ${s.pmax}），高點第一支切齊斜樑頭`);
    out.notes.push('包角、中脊、水槽叫的長度比屋頂多的那段是兩支搭接重疊用，不是伸出屋體。');

    // 浪板：每 75 一片，長度＝這一片底下屋頂的順坡長
    const nsh = Math.ceil((A1 - A0) / pw - 1e-9);
    for (let k = 0; k < nsh; k++) {
      const a0 = A0 + pw * k, a1 = Math.min(A1, a0 + pw), ac = (a0 + a1) / 2;
      const T = R.filter((r) => ac >= r.a0 - f.ovA0 - TOL && ac <= r.a1 + f.ovA1 + TOL);
      const sb = Math.min(...T.map((r) => r.b0)) - f.ovB0, eb = Math.max(...T.map((r) => r.b1)) + f.ovB1;
      const len = Math.round(eb - sb);
      const kk = add('浪板', `浪板 ${s.panel.kind}`, len, 1, `${s.panel.mat}／${s.panel.color}`);
      mem({ kind: 'sheet', key: kk, label: `浪板 ${len}${a1 - a0 < pw - 0.5 ? `（裁寬${r1(a1 - a0)}）` : ''}`, a0, a1, b0: sb, b1: eb, zAt: null, plane: { sl, bLow, W, lift: 20 } });
    }
    out.panels = nsh;

    // 包角：外框每一邊（順坡的＝左右包角；高點那邊＝橫向包角；低點＝水槽）
    trimsFromOutline((side, len, seg) => {
      if (side === 'a0' || side === 'a1') {
        const L = Math.round(len + s.rules.sideTrimAdd);
        const kk = add('包角', `左右包角（${s.trimMat}）`, L, 1, `板長＋${s.rules.sideTrimAdd}`);
        mem({ kind: 'trim', key: kk, label: `左右包角 ${L}`, seg, plane: { sl, bLow, W, lift: 22.5 } });
      } else if (side === 'b0') {
        const { k, each } = piecesOf(len + 20, 600);
        const kk = add('包角', `橫向包角（${s.trimMat}）`, each, k, k > 1 ? `總長${Math.round(len + 20)}分${k}支` : '');
        mem({ kind: 'trim', key: kk, label: `橫向包角 ${each}×${k}`, pcs: { k, each }, seg, plane: { sl, bLow, W, lift: 22.5 } });
      } else if (s.rules.gutter) {
        const { k, each } = piecesOf(len + 20, 630);
        const gt = s.rules.gutter === true ? '藝術' : s.rules.gutter;
        const kk = add('水槽', `白鐵${gt}水槽`, each, k, gt === '藝術' ? '' : '一支料長 630 是照藝術水槽抓的，一般水槽料長：不確定');
        add('水槽', '水槽封頭', null, 2, '');
        mem({ kind: 'gutter', key: kk, label: `水槽 ${each}×${k}`, pcs: { k, each }, seg, plane: { sl, bLow, W, lift: 0 } });
      }
    });
    if (s.rules.gutter) {
      add('水槽', '水槽架', null, nsh, '每片浪板接縫一支');
      if (s.rules.gutterSpare) add('水槽', '水槽架（備用）', null, s.rules.gutterSpare, '');
    }

    // 角鐵：左右兩側＋每段橫樑中間（新化實單 4 支＝兩側＋兩段中間）
    const maxPieces = Math.max(...rows.map((b) => out.members.filter((m) => m.kind === 'purlin' && Math.abs(m.b - b) < 0.1).length));
    if (f.ovA0 > 0 || f.ovA1 > 0) add('配件', '1.5" 角鐵', Math.round(longest.rail), 2 + maxPieces, '左右兩側（鎖包角）＋每段橫樑中間');
    else out.notes.push('左右沒伸出去，不用角鐵（師傅 12/03）。');
    out.drawings.rafters = rafterInfo.map((r) => r.rail);
    fasciaSingle();
  }

  // ── 雙斜（長方形）：照 v2 實單驗證過的公式 ─────────────────────────────
  function gable() {
    // 四角墊高（左鎮王進福 12/21：「4個角墊高10」→ 屋頂整個抬高，中柱也跟著加長）
    const pad = s.rules.cornerPad || 0, Wb = W + pad;
    const bd = B1h - B0h, bmid = (B0h + B1h) / 2;
    const ridgeH = Math.round(bd / 2 * sl);
    const zAt = (b) => Wb + ridgeH - sl * Math.abs(b - bmid);
    const pp = A1 - A0;
    const faces = [
      { name: f.names[0], flat: Math.round(bd / 2 + f.ovB0), dirb: -1 },
      { name: f.names[1], flat: Math.round(bd / 2 + f.ovB1), dirb: 1 },
    ];
    // 中柱：每條斜樑線一組（兩端＋相接面）
    lines.forEach((L, li) => {
      const off = li === 0 ? 5 : li === lines.length - 1 ? -5 : 0, ac = L + off;
      const pk = add('C型鋼', '中柱', ridgeH + pad, 2, pad ? `雙C 一組2支，${ridgeH}＋墊高${pad}，頂面照坡度斜切（兩面）` : '雙C 一組2支，頂面照坡度斜切（兩面）');
      mem({ kind: 'post', key: pk, label: `中柱 ${ridgeH + pad}`, a: ac, b: bmid, z0: W, z1: Wb + ridgeH, p0: P3(ac, bmid, W), p1: P3(ac, bmid, Wb + ridgeH) });
    });
    out.drawings.posts.push({ len: ridgeH, hi: ridgeH, lo: r1(ridgeH - sl * 5), deg: r1(Math.atan(sl) * 180 / Math.PI), depth: 10, gable: true });
    let sheets = 0;
    const midOn = (rail) => s.rules.midPost === true || (s.rules.midPost === 'auto' && rail >= s.rules.midPostMin);
    const anyMid = faces.some((F) => midOn(F.flat - s.rules.gRailCut));
    faces.forEach((F) => {
      const rail = F.flat - s.rules.gRailCut, panel = F.flat + s.rules.gPanelAdd;
      lines.forEach((L, li) => {
        const off = li === 0 ? 5 : li === lines.length - 1 ? -5 : 0, ac = L + off;
        const k = add('C型鋼', `${F.name}斜樑`, rail, 2, '雙C 一組2支');
        const bs = bmid, be = bmid + F.dirb * rail;
        mem({ kind: 'rafter', key: k, label: `${F.name}斜樑 ${rail}`, a: ac, dbl: true, p0: P3(ac, bs, zAt(bs)), p1: P3(ac, be, zAt(be)) });
        if (F === faces[0] && s.rules.supportQty == null && !anyMid) add('C型鋼', '斜樑支撐', s.rules.supportLen, 2, '每組斜樑一組（實單 100×4；長度會不會隨跨距變：不確定）');
      });
      // 斜樑中間支撐：每條斜樑線、在中脊和這一面牆中間立一支單C（後壁楊嘉雯 824 斜樑底下那兩支的做法）
      if (midOn(rail)) {
        const edge = F.dirb < 0 ? B0h : B1h, bm = (bmid + edge) / 2, hh = ridgeH - sl * Math.abs(bm - bmid);
        const len = Math.round(hh);
        lines.forEach((L, li) => {
          const off = li === 0 ? 5 : li === lines.length - 1 ? -5 : 0, ac = L + off;
          const pk = add('C型鋼', '斜樑中間支撐（單C）', len, 1, '立在中柱跟牆中間，頂面照坡度斜切（後壁楊嘉雯做法）');
          mem({ kind: 'post1', key: pk, label: `${F.name}斜樑中間支撐 ${len}（單C）`, a: ac, b: bm, p0: P3(ac, bm, Wb), p1: P3(ac, bm, Wb + hh) });
        });
        out.drawings.posts.push({ len, hi: r1(hh + sl * 5), lo: r1(hh - sl * 5), deg: r1(Math.atan(sl) * 180 / Math.PI), depth: 10 });
      }
      // 橫樑：配置長＝斜樑長−15（首支從中脊端內縮15）
      const run = rail - 15;
      const n = Math.max(2, Math.ceil(run / s.pmax) + 1), sp = run / (n - 1);   // v2 已驗證：間距＝(斜樑長−15)÷(支數−1)
      const gB = [], gK = [];
      for (let k = 0; k < n; k++) {
        const d = k < n - 1 ? 15 + sp * k + FW / 2 : rail - FW / 2;   // 中脊端內縮15起、每 sp 一支（量同一邊）、最後一支切齊斜樑尾
        const b = bmid + F.dirb * d;
        gB.push(b);
        splitOnLines(A0, A1, lines, s.rules.cMaxPiece).forEach(([p0, p1]) => {
          const len = Math.round(p1 - p0) - s.rules.purlinCut;
          const kk = add('C型鋼', '橫樑', len, 1, ''); gK.push(kk);
          const z = zAt(b) + 10;
          mem({ kind: 'purlin', key: kk, label: `橫樑 ${len}（${F.name}面）`, b, a0: p0, a1: p1, p0: P3(p0, b, z), p1: P3(p1, b, z) });
        });
      }
      out.drawings.purlinFaces.push({ name: `${F.name}面`, rail, n, sp: r1(sp), first: '中脊端內縮15', from: '中脊',
        ticks: [bmid, bmid + F.dirb * 15, bmid + F.dirb * (15 + FW), ...Array.from({ length: n - 1 }, (_, k) => bmid + F.dirb * (15 + sp * (k + 1)))] });
      spNote(sp, gK, F.name, true);
      out.notes.push(`${F.name}面橫樑 ${n} 排，間距 ${r1(sp)}（不超過 ${s.pmax}），沿斜樑量同一邊`);
      // 浪板
      const nsh = Math.ceil(pp / pw - 1e-9); sheets += nsh;
      for (let k = 0; k < nsh; k++) {
        const a0 = A0 + pw * k, a1 = Math.min(A1, a0 + pw);
        const kk = add('浪板', `浪板 ${s.panel.kind}`, panel, 1, `${s.panel.mat}／${s.panel.color}`);
        const b0 = bmid - F.dirb * 5, b1 = bmid + F.dirb * F.flat;
        mem({ kind: 'sheet', key: kk, label: `${F.name}面浪板 ${panel}`, a0, a1, b0: Math.min(b0, b1), b1: Math.max(b0, b1), gable: { ridgeH, bmid, W: Wb, lift: 20, sl } });
      }
      // 包角：每面兩頭（斜面長＋60，超過600分支）
      const tl = s.rules.gTrim === 'panel20' ? panel + 20 : F.flat + 60;
      const { k, each } = piecesOf(tl, 600);
      const kk = add('包角', `包角（${s.trimMat}）`, each, 2 * k, `${F.name}面 ${s.rules.gTrim === 'panel20' ? `板長${panel}＋20` : `斜面${F.flat}＋60`}${k > 1 ? `分${k}支` : ''}，兩頭`);
      [A0, A1].forEach((a) => mem({ kind: 'trim', key: kk, label: `包角 ${each}`, pcs: { k, each }, gableTrim: { a, b0: bmid, b1: bmid + F.dirb * F.flat, ridgeH, bmid, W: Wb, sl, lift: 22.5 } }));
    });
    // 裁剩的翻過來給另一面用（左鎮王進福 12/21：一面 390÷75＝5.2 片，兩面的零頭從同一片裁，11 片不是 12）
    {
      const per = pp / pw, full = Math.floor(per + 1e-9), rem = per - full;
      const p0 = faces[0].flat + s.rules.gPanelAdd, p1 = faces[1].flat + s.rules.gPanelAdd;
      if (s.rules.gShareSheet !== false && rem > 1e-6 && rem <= 0.5 + 1e-6 && p0 === p1) {
        const it = items.get(`浪板|浪板 ${s.panel.kind}|${p0}`);
        if (it && it.qty > 1) { it.qty -= 1; sheets -= 1; it.note += `　兩面各 ${full} 片整片，零頭 ${Math.round(rem * pw)}cm 從同一片裁開、翻過來給另一面用`; }
      }
    }
    out.panels = sheets;
    out.notes.push('包角、中脊叫的長度比屋頂多的那段是兩支搭接重疊用，不是伸出屋體。');
    // 中脊
    const ridgeLen = Math.round(pp) + s.rules.ridgeAdd;
    const isLiuli = s.panel.kind === '琉璃瓦';
    const rn = isLiuli ? '半圓中脊' : '一般中脊';
    if (ridgeLen > 600) add('包角', rn, Math.round(ridgeLen / 2), 2, `總長${ridgeLen}對切`);
    else add('包角', rn, ridgeLen, 1, `要切兩段＝${Math.round(ridgeLen / 2)}×2`);
    mem({ kind: 'ridge', key: `包角|${rn}|`, label: rn, pcs: ridgeLen > 600 ? { k: 2, each: Math.round(ridgeLen / 2) } : null, ridge: { a0: A0, a1: A1, b: bmid, z: Wb + ridgeH + 10 + 2.5 + 20 } });
    if (s.rules.supportQty) add('C型鋼', '斜樑支撐', s.rules.supportLen, s.rules.supportQty, '照這案實單');
    if (pad) {
      const pk = add('C型鋼', '四角墊高', pad, lines.length * 2 * 2, '斜樑兩頭坐在牆上的地方各墊一組（雙C）');
      lines.forEach((L, li) => { const off = li === 0 ? 5 : li === lines.length - 1 ? -5 : 0, ac = L + off;
        [B0h, B1h].forEach((bb) => mem({ kind: 'post', key: pk, label: `墊高 ${pad}`, a: ac, b: bb, z0: W, z1: Wb, p0: P3(ac, bb, W), p1: P3(ac, bb, Wb) })); });
    }
    // 雙斜水槽：兩面低點各一條（左鎮王進福 12/21：前後 3.9 米水槽＝屋頂寬，不另外加長）
    if (s.rules.gutter) {
      const gt = s.rules.gutter === true ? '藝術' : s.rules.gutter;
      faces.forEach((F) => {
        const { k, each } = piecesOf(pp + (s.rules.gGutterAdd || 0), 630);
        const gk = add('水槽', `白鐵${gt}水槽`, each, k, `${F.name}面低點`);
        const bE = bmid + F.dirb * F.flat, zE = Wb + ridgeH - sl * F.flat + 20;     // 浪板簷口那條線（立體圖用）
        mem({ kind: 'gutter', key: gk, label: `${F.name}面水槽 ${each}×${k}`, pcs: { k, each }, seg: { p: [A0, bE], q: [A1, bE] }, plane: { sl: 0, bLow: bE, W: zE, lift: 0 } });
      });
      add('水槽', '水槽封蓋', null, faces.length, '一條水槽一組（左右兩頭）');
      if (s.rules.gutterRacks != null) add('水槽', '水槽架', null, s.rules.gutterRacks, '照這案實單');
      else add('水槽', '水槽架', null, sheets, '先抓每片浪板一支：雙斜怎麼算不確定');
    }
    if (isLiuli) { add('配件', '延口瓦', null, sheets, ''); add('配件', '屋頂造型梅花頭', null, 2, ''); }
    // 師傅 12/03（永安）：「左右沒延伸 所以不需要角鐵」→ 角鐵是左右伸出去才要給包角鎖
    if (f.ovA0 > 0 || f.ovA1 > 0) add('配件', '1.5" 鍍鋅角鐵', null, s.rules.angles, '鎖外面包角（支數是否隨規模變：不確定）');
    else out.notes.push('左右沒伸出去，不用角鐵（師傅 12/03）。');
    fasciaGable(faces, pp);
    (s.rules.extras || []).forEach(([c, n, l, q, note]) => add(c, n, l, q, note || '照這案實單'));
  }

  // 屋頂封邊（師傅 12/04 永安：「是側面整個封起來」）＝牆線那一面、從組合屋頂封到浪板底，裝潢板直立一片寬35、每片照斜度裁。
  // 簷口那邊（前/後）牆頂到浪板底只有斜樑＋橫樑那段高；山牆那邊是整塊三角（單斜是梯形）。
  // 料單列「片數」＋每片裁長（取那片最高點、進位到1cm）；裝潢板原料一支多長、一支裁幾片：不確定。
  function sealSide(nm, s0, s1, topAt, peak) {
    const FW = 35;
    const cuts = new Map(); let n = 0;
    for (let t = s0; t < s1 - 0.5; t += FW) {
      const e = Math.min(s1, t + FW);
      const L = Math.ceil(Math.max(topAt(t), topAt(e), topAt(Math.min(Math.max(peak ?? t, t), e))) - W - 1e-6);
      cuts.set(L, (cuts.get(L) || 0) + 1); n++;
      mem({ kind: 'fascia', side: nm, s0: t, s1: e, len: L });
    }
    const list = [...cuts.entries()].sort((x, y) => y[0] - x[0]).map(([L, q]) => `${L}×${q}`).join('、');
    add('封邊', `屋頂${nm}封邊（裝潢板直立）`, null, n, `片（寬35）每片裁長：${list}`);
  }
  // 浪板底＝斜樑底＋斜樑10＋橫樑10（垂直量要除 cos）
  function sheetUnder(zb) { return zb + 20 * Math.sqrt(1 + sl * sl); }
  function NM(sd) { return sideName(s, sd); }
  function fasciaGable(faces, pp) {
    const sides = s.rules.fascia || []; if (!sides.length) return;
    const bmid = (B0h + B1h) / 2, ridgeH = Math.round((B1h - B0h) / 2 * sl);
    const zb = (b) => W + ridgeH - sl * Math.abs(b - bmid);
    const along = s.axis === 'y' ? { L: 'gable', R: 'gable', F: B0h, B: B1h } : { F: 'gable', B: 'gable', L: B0h, R: B1h };
    sides.forEach((sd) => {
      if (along[sd] === 'gable') sealSide(NM(sd), B0h, B1h, (b) => sheetUnder(zb(b)), bmid);
      else { const h = sheetUnder(zb(along[sd])); sealSide(NM(sd), A0h, A1h, () => h); }
    });
    if (!rect) out.notes.push('L型的封邊是照外框長方形估的，缺角那邊怎麼封：不確定。');
  }

  function fasciaSingle() {
    const sides = s.rules.fascia || []; if (!sides.length) return;
    const zb = (b) => W + sl * (B1h - b);
    const sideOf = {}; Object.entries(f.keys).forEach(([k, v]) => { sideOf[v] = k; });
    sides.forEach((sd) => {
      const k = sideOf[sd]; if (!k) return;
      if (k === 'a0' || k === 'a1') sealSide(NM(sd), B0h, B1h, (b) => sheetUnder(zb(b)));
      else { const h = sheetUnder(zb(k === 'b0' ? B0h : B1h)); sealSide(NM(sd), A0h, A1h, () => h); }
    });
    if (!rect) out.notes.push('L型的封邊是照外框長方形估的，缺角那邊怎麼封：不確定。');
  }

  function trimsFromOutline(cb) {
    const pts = unionOutline(R);
    const { pts: op, lines: ol } = offsetOutline(pts, f);
    const n = op.length;
    for (let i = 0; i < n; i++) {
      const p = op[i], q = op[(i + 1) % n];
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      cb(ol[i].side, len, { p, q });
    }
  }

  function finish() {
    // 螺絲：照 v2（浪板每4片1包至少3包；1"自攻、尖釘每間1包）
    if (out.ok) {
      const kind = s.panel.kind;
      const sz = kind === '琉璃瓦' ? '3.5"' : kind === '三合一' ? '2.5"' : '2"';
      const sc = s.rules.screws;
      add('螺絲', `${sz} 白鐵頭自攻螺絲（浪板用）`, null, sc ? sc.panel : Math.max(3, Math.ceil((out.panels || 0) / 4)), '包');
      add('螺絲', '1" 自攻螺絲（C型鋼接合）', null, sc ? sc.c : s.houses.length, '包');
      add('螺絲', '1" 尖釘（封邊/收頭）', null, sc ? sc.nail : s.houses.length, '包');
    }
    // 這案自備的分類（左鎮 12/21：角鐵螺絲自備）→ 移到「自備」不叫
    (s.rules.selfSupply || []).forEach((c) => items.forEach((it) => { if (it.cat === c) { it.note = (it.note ? it.note + '　' : '') + '師傅自備'; it.cat = '自備'; } }));
    const catOrder = ['C型鋼', '浪板', '包角', '封邊', '水槽', '配件', '螺絲', '自備'];
    out.order = [...items.values()].sort((x, y) => (catOrder.indexOf(x.cat) - catOrder.indexOf(y.cat)) || (x.order - y.order));
    out.cName = cName; out.state = s; out.rect = rect; out.frame = f;
    out.text = toLine(out, s);
    return out;
  }
}

// 複製到 LINE 的叫料單。格式照用戶 2026-12-24 定案：【標題】→ 基本資料一行一項 → 一、二、三分類 → 1. 2. 3. 品項。
// 其他頁（combo-roof-v2、stair-calc、combo-material-ref）的複製文字也是同一套格式，要改一起改。
export function toLine(out, s) {
  const ratio = 10 / s.sr === 10 ? 10 : (10 / s.sr).toFixed(1);
  const ov = ['前', '後', '左', '右'].map((n) => n + s.ov[['F', 'B', 'L', 'R'].find((k) => sideName(s, k) === n)]).join('／');
  const L = ['【屋頂叫料單】', '', `屋頂形式：${s.type === 'single' ? '單斜' : '雙斜'}`, `分水：1:${ratio}（${s.sr}分水）`, `出簷：${ov}`, '單位：cm'];
  let cat = '', sec = 0, no = 0;
  out.order.forEach((it) => {
    if (it.cat === '自備') return;
    if (it.cat !== cat) { cat = it.cat; no = 0; L.push('', `${'一二三四五六七八九十'[sec++]}、${it.cat === 'C型鋼' ? out.cName.replace(/^C型鋼(\S+?型)\s*(\S+)$/, 'C型鋼（$1 $2）') : it.cat}`); }
    const unit = it.cat === '螺絲' ? '包' : it.cat === '浪板' ? '片' : '支';
    const name = it.name.replace(/^浪板 (\S+)$/, '浪板（$1）').replace('/', '／');
    L.push(`${++no}. ${name}：${it.len != null ? it.len + ' × ' : ''}${it.qty}${unit}`);
  });
  return L.join('\n');
}

// ── 案例範本：每一案都是師傅真的叫過的單，expect＝實單數字（拿來自動比對）──
export const PRESETS = [
  {
    id: 'xinhua', name: '新化　3x6 兩間並排　單斜', tag: '實單',
    state: {
      houses: [{ x: 0, y: 0, w: 600, d: 300 }, { x: 600, y: 0, w: 600, d: 300 }],
      type: 'single', high: 'front', sr: 1, ov: { F: 30, B: 30, L: 20, R: 20 },
      cType: '100', cThick: 2.3, panel: { kind: '三合一', mat: '白鐵烤漆', color: '鐵灰', w: 75 },
      rules: { sideTrimAdd: 20, cMaxPiece: 700, gutter: '藝術', gutterSpare: 3, fascia: [] },
    },
    expect: [['C型鋼', '斜樑', 345, 6], ['C型鋼', '中柱', 30, 6], ['C型鋼', '橫樑', 620, 12], ['浪板', '*', 360, 17],
      ['包角', '左右包角*', 380, 2], ['包角', '橫向包角*', 420, 3], ['水槽', '白鐵藝術水槽', 630, 2], ['配件', '1.5" 角鐵', 345, 4]],
    expectNote: '師傅 12/01 手寫單：中柱單上寫 300（3尺料），這裡比對切好的長度 30；水槽架單上 20 支＝17＋備用3',
  },
  {
    id: 'u4x6', name: '4x6 一間　單斜（轉向）', tag: '實單',
    state: {
      houses: [{ x: 0, y: 0, w: 600, d: 400 }],
      type: 'single', high: 'front', sr: 1, ov: { F: 50, B: 30, L: 30, R: 30 },
      cType: '100', cThick: 2.3, panel: { kind: '清版', mat: '白鐵烤漆', color: '白色', w: 75 },
      rules: { sideTrimAdd: 10, cMaxPiece: 700, fascia: [] },
    },
    expect: [['C型鋼', '斜樑', 465, 4], ['C型鋼', '中柱', 40, 4], ['C型鋼', '橫樑', 660, 7], ['浪板', '*', 480, 9],
      ['包角', '左右包角*', 490, 2], ['包角', '橫向包角*', 340, 2]],
  },
  {
    id: 'g400', name: '4x6 兩間合併 400×1200　雙斜', tag: '實單',
    state: {
      houses: [{ x: 0, y: 0, w: 400, d: 600 }, { x: 0, y: 600, w: 400, d: 600 }],
      type: 'gable', axis: 'y', sr: 2, ov: { F: 150, B: 50, L: 50, R: 50 },
      cType: '100', cThick: 2.3, panel: { kind: '三合一', mat: '白鐵烤漆', color: '鋁紅色', w: 75 },
      rules: { midPost: false, fascia: [] },   // 這張實單叫「斜樑支撐 100×4」（支數跟中間支撐一樣，長度照單 100）
    },
    expect: [['C型鋼', '前斜樑', 735, 4], ['C型鋼', '後斜樑', 635, 4], ['C型鋼', '中柱', 120, 4], ['C型鋼', '橫樑', 500, 20],
      ['C型鋼', '斜樑支撐', 100, 4], ['浪板', '*', 755, 7], ['浪板', '*', 655, 7], ['包角', '包角*', 405, 4], ['包角', '包角*', 355, 4],
      ['包角', '一般中脊', 560, 1], ['螺絲', '2.5"*', null, 4], ['螺絲', '1" 自攻*', null, 2], ['螺絲', '1" 尖釘*', null, 2]],
    expectNote: '實單橫樑寫 5000×19，師傅確認是寫錯，正確 20（前11＋後9）；中脊實單 2800×2＝560 對切',
  },
  {
    id: 'yujing', name: '玉井　4x6 兩間 L 型　雙斜 7×10.5', tag: '實單',
    state: {
      // 左邊 4x6 橫放（靠後），右邊 4x6 直放；缺角在左前＝走廊。前在圖面下方。
      houses: [{ x: 0, y: 200, w: 600, d: 400 }, { x: 600, y: 0, w: 400, d: 600 }],
      type: 'gable', axis: 'y', sr: 2, ov: { F: 50, B: 50, L: 0, R: 50 },
      cType: '100', cThick: 2.5, panel: { kind: '琉璃瓦', mat: '白鐵烤漆', color: '鐵灰', w: 75 },
      rules: { fascia: [], cMaxPiece: 700, gPanelAdd: 0, gRailCut: 17, gTrim: 'panel20', ridgeAdd: 30, supportLen: 60, supportQty: 2,
        angles: 3, purlinCut: 4, screws: { panel: 3, c: 1, nail: 1 },
        extras: [['配件', '固定座 4孔', null, 20, '照單（鎖哪裡、怎麼抓：待問）'], ['配件', '固定座 2孔', null, 30, '照單（鎖哪裡、怎麼抓：待問）']] },
    },
    expect: [['C型鋼', '*', 60, 8], ['C型鋼', '*斜樑', 333, 12], ['C型鋼', '橫樑', 596, 12], ['C型鋼', '橫樑', 446, 12],
      ['浪板', '*', 350, 28], ['配件', '延口瓦', null, 28], ['包角', '包角*', 370, 4], ['配件', '屋頂造型梅花頭', null, 2],
      ['包角', '半圓中脊', 540, 2], ['配件', '1.5" 鍍鋅角鐵', null, 3], ['螺絲', '3.5"*', null, 3], ['螺絲', '1" 自攻*', null, 1], ['螺絲', '1" 尖釘*', null, 1]],
    expectNote: '單上 250×2（斜樑）還不知道是哪兩支，先沒算進去；固定座照單抄',
  },
  {
    id: 'yongan', name: '永安　4x6 兩間頭尾接 4×12　雙斜', tag: '估算',
    state: {
      // 前在下：前面那間有大門＋窗；後面那間有浴室、右側門。中脊橫跨 4 米、往前後兩頭斜。
      houses: [{ x: 0, y: 0, w: 400, d: 600 }, { x: 0, y: 600, w: 400, d: 600 }],
      type: 'gable', axis: 'y', sr: 2, ov: { F: 120, B: 50, L: 0, R: 0 },
      cType: '100', cThick: 2.3, panel: { kind: '三合一', mat: '白鐵烤漆', color: '鐵灰', w: 75 },
      rules: { fascia: ['F', 'B', 'R'], midPost: true, supportQty: 0 },
    },
  },
  {
    id: 'zuozhen', name: '左鎮王進福　3x6　雙斜 7×3.9', tag: '實單',
    state: {
      // 師傅 12/21 手寫單：7×3.9＝9坪；前後延伸50、左（靠房子）60、右30；前後3.9米水槽；白鐵五溝三合一（鋁紅）
      // 3x6 一間，6米順前後；中脊沿左右、往前後兩面斜。4 個角墊高 10，中柱 60＋10＝70。
      houses: [{ x: 0, y: 0, w: 300, d: 600 }],
      type: 'gable', axis: 'y', sr: 2, ov: { F: 50, B: 50, L: 60, R: 30 },
      cType: '100', cThick: 2.3, panel: { kind: '三合一', mat: '白鐵烤漆', color: '鋁紅色', w: 75 },
      rules: { fascia: [], midPost: false, supportQty: 0, gPanelAdd: 0, gTrim: 'panel20', ridgeAdd: 0, cornerPad: 10, gutter: '藝術', gutterRacks: 20, selfSupply: ['配件', '螺絲'] },
    },
    // 師傅 12/21：浪板「有一片裁剩的要翻過來給另外一邊用」→ 11 片；水槽架 20「多叫的」（含備用）；角鐵螺絲自備
    expect: [['C型鋼', '前斜樑', 335, 4], ['C型鋼', '後斜樑', 335, 4], ['C型鋼', '橫樑', 390, 12], ['C型鋼', '中柱', 70, 4], ['C型鋼', '四角墊高', 10, 8],
      ['浪板', '*', 350, 11], ['包角', '包角*', 370, 4], ['包角', '一般中脊', 390, 1], ['水槽', '白鐵藝術水槽', 390, 2], ['水槽', '水槽封蓋', null, 2], ['水槽', '水槽架', null, 20]],
    expectNote: '師傅 12/21 手寫單（mm）：C鋼 3350×8／3900×12（間距64）／700×4（中柱）／100×8（四角墊高）；三合一 3500×11（一片裁開兩面用）；包角 3700×4；中脊 3900×1；藝術水槽 3900×2、封蓋兩組、水槽架20（含多叫的）；角鐵螺絲自備。',
  },
  {
    id: 'lshed', name: 'L型　3x8＋4x8　罩斜（估算）', tag: '估算',
    state: {
      houses: [{ x: 0, y: 0, w: 800, d: 300 }, { x: 800, y: 0, w: 400, d: 800 }],
      type: 'single', high: 'back', sr: 1, ov: { F: 0, B: 30, L: 150, R: 0 },
      cType: '100', cThick: 2.3, panel: { kind: '三合一', mat: '白鐵烤漆', color: '鐵灰', w: 75 },
    },
  },
];

// 料單跟實單逐項比對
export function compareExpect(order, expect) {
  const m = (pat, s) => pat === '*' || (pat.endsWith('*') ? s.startsWith(pat.slice(0, -1)) : pat.startsWith('*') ? s.endsWith(pat.slice(1)) : s === pat);
  return expect.map(([cat, name, len, qty]) => {
    const hits = order.filter((it) => it.cat === cat && m(name, it.name) && (len == null || it.len === len));
    const got = hits.reduce((t, it) => t + it.qty, 0);
    return { cat, name: name.replace('*', ''), len, want: qty, got, ok: got === qty };
  });
}
