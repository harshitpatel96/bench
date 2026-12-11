// SVG figures as HTML strings. Marks carry CSS classes (c-*) that the theme colours through its
// custom properties; subject-coloured marks get the subject colour inline (read from the theme's
// --subject-n at render time). Every subject mark has a data-tip (HTML) and a <title> fallback.
// Sizes follow docs/design/final-mockups.
import { html, isNum, num, signed } from "./format.js";
import { themeTokens } from "./theme.js";

const f1 = (x) => (Math.round(x * 10) / 10).toFixed(1);

function svg(w, h, body) {
  return html`<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg" role="img">${body}</svg>`;
}

/** cls: c-axis (default, muted sans), c-label, c-serif, c-num, c-pos, c-neg, c-zero, c-onbar, c-mark. color: a subject colour. */
function text(x, y, s, { anchor = "start", size = 11, cls = "c-axis", color, weight, spacing, extra } = {}) {
  return html`<text class="${cls}" x="${f1(x)}" y="${f1(y)}" text-anchor="${anchor}" font-size="${size}"${color ? html` style="fill:${color}"` : ""}${weight ? html` font-weight="${weight}"` : ""}${spacing ? html` letter-spacing="${spacing}"` : ""}${extra ?? ""}>${s}</text>`;
}

function vline(x, y1, y2, cls = "c-grid", width = 1, dash) {
  return html`<line class="${cls}" x1="${f1(x)}" y1="${f1(y1)}" x2="${f1(x)}" y2="${f1(y2)}" stroke-width="${width}"${dash ? html` stroke-dasharray="${dash}"` : ""}/>`;
}

function hline(x1, x2, y, cls = "c-grid", width = 1) {
  return html`<line class="${cls}" x1="${f1(x1)}" y1="${f1(y)}" x2="${f1(x2)}" y2="${f1(y)}" stroke-width="${width}"/>`;
}

/** Pushes label positions apart so no two are closer than `gap`, keeping their order. */
function spread(ys, gap, lo = -Infinity, hi = Infinity) {
  const idx = ys.map((y, i) => [y, i]).sort((a, b) => a[0] - b[0]);
  const out = new Array(ys.length);
  let last = lo - gap;
  for (const [y, i] of idx) {
    const v = Math.max(y, last + gap);
    out[i] = v;
    last = v;
  }
  const over = last - hi;
  if (over > 0) for (let i = 0; i < out.length; i++) out[i] -= over;
  return out;
}

// ---- colour scales of the matrices, from the theme's --seq-* and --div-* ----
const toHex = (rgb) => `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
const lerp = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

/** Sequential cell style for t in 0..1 (score/100, or (criterion−1)/4): background, ink, and the ± colour. */
export function seqCell(t) {
  const k = themeTokens();
  const c = Math.max(0, Math.min(1, t));
  const [lo, mid, hi] = k.seq;
  const bg = c < k.seqMid ? lerp(lo, mid, c / k.seqMid) : lerp(mid, hi, (c - k.seqMid) / (1 - k.seqMid));
  const ink = c > k.darkFrom ? k.cellDark : k.cellLight;
  return { bg: toHex(bg), fg: ink.fg, sub: ink.sub };
}

/** Diverging cell style for t in −1..1. */
export function divCell(t) {
  const k = themeTokens();
  const c = Math.max(-1, Math.min(1, t));
  const [neg, zero, pos] = k.div;
  const bg = c >= 0 ? lerp(zero, pos, c) : lerp(zero, neg, -c);
  const ink = Math.abs(c) > k.divDarkFrom ? k.cellDark : k.cellLight;
  return { bg: toHex(bg), fg: ink.fg, sub: ink.sub };
}

// ---- figures ----

/**
 * Leaderboard bars with a previous-run tick (Fig 1 of home and experiment).
 * rows: { label, value|null, prev|null, color, tip, title, prevTitle, missing?, demo? }
 */
export function leaderboard(rows, { width = 1180, labelW = 110, barH = 30, pitch = 47, valueRoom = 170 } = {}) {
  const x0 = labelW;
  const plotW = width - x0 - valueRoom;
  const h = 22 + rows.length * pitch;
  const sx = (v) => x0 + (plotW * Math.max(0, Math.min(100, v))) / 100;
  const out = [];
  for (const t of [0, 25, 50, 75, 100]) out.push(vline(sx(t), 16, h - 14), text(sx(t), 12, t, { anchor: "middle" }));
  rows.forEach((r, i) => {
    const y = 22 + i * pitch;
    out.push(text(x0 - 12, y + barH / 2 + 4.5, r.label.toUpperCase(), { anchor: "end", size: 13, cls: "c-label", weight: 700, spacing: ".08em" }));
    out.push(html`<rect class="c-track" x="${x0}" y="${y}" width="${f1(plotW)}" height="${barH}"/>`);
    if (isNum(r.value)) out.push(html`<rect x="${x0}" y="${y}" width="${f1(sx(r.value) - x0)}" height="${barH}" style="fill:${r.color}" data-tip="${r.tip}"${r.demo ? html` data-demo="1"` : ""}><title>${r.title}</title></rect>`);
    else out.push(html`<rect class="c-ghost" x="${x0}" y="${y}" width="${f1(plotW)}" height="${barH}" data-tip="${r.tip}"><title>${r.title}</title></rect>`);
    let end = isNum(r.value) ? sx(r.value) : x0;
    if (isNum(r.prev)) {
      const px = sx(r.prev);
      out.push(html`<line class="c-tick" x1="${f1(px)}" y1="${y - 3}" x2="${f1(px)}" y2="${y + barH + 3}" stroke-width="2"><title>${r.prevTitle ?? `previous: ${num(r.prev)}`}</title></line>`);
      end = Math.max(end, px);
    }
    const vy = y + barH / 2 + 5.5;
    if (isNum(r.value)) {
      out.push(text(end + 9, vy, num(r.value), { size: 17, cls: "c-num" }));
      if (isNum(r.prev)) {
        const d = r.value - r.prev;
        out.push(text(end + 18 + num(r.value).length * 10.4, vy - 0.5, signed(d), { size: 12.5, cls: d > 0.05 ? "c-pos" : d < -0.05 ? "c-neg" : "c-zero" }));
      }
    } else out.push(text(end + 9, vy - 1, r.missing ?? "no score yet", { size: 12.5 }));
  });
  return svg(width, h, out);
}

/**
 * The field: one row per benchmark, a line from worst to best subject, a dot per subject.
 * rows: { name, href, sub, empty?, dots: [{ value, color, tip, title }] }
 */
export function dotRows(rows, { width = 694, labelW = 270 } = {}) {
  const x0 = labelW + 12;
  const x1 = width - 22;
  const pitch = 31;
  const h = 26 + rows.length * pitch;
  const sx = (v) => x0 + ((x1 - x0) * v) / 100;
  const out = [];
  for (const t of [0, 25, 50, 75, 100]) out.push(vline(sx(t), 16, h - 6), text(sx(t), 11, t, { anchor: "middle" }));
  rows.forEach((r, i) => {
    const cy = 35.5 + i * pitch;
    out.push(html`<a href="${r.href}">${text(labelW, cy + 4, html`${r.name} <tspan class="c-axis" font-size="11">${r.sub}</tspan>`, { anchor: "end", size: 13.5, cls: "c-serif" })}</a>`);
    const vals = r.dots.filter((d) => isNum(d.value)).map((d) => d.value);
    if (vals.length > 1) out.push(html`<line class="c-range" x1="${f1(sx(Math.min(...vals)))}" y1="${cy}" x2="${f1(sx(Math.max(...vals)))}" y2="${cy}" stroke-width="1.3"/>`);
    if (!vals.length) out.push(text(x0 + 6, cy + 4, r.empty ?? "no score yet", { size: 11.5 }));
    for (const d of r.dots) {
      if (isNum(d.value)) out.push(html`<circle cx="${f1(sx(d.value))}" cy="${cy}" r="5.2" style="fill:${d.color}" data-tip="${d.tip}"><title>${d.title}</title></circle>`);
    }
  });
  return svg(width, h, out);
}

/** Pretty upper bound for a cost axis. */
function niceMax(v) {
  if (!(v > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map((m) => m * p).find((m) => m >= v);
}

/** Cost vs score. points: { label, cost, score, color, tip, title }; each subject is named beside its right-most point. */
export function scatter(points, { width = 470, height = 300 } = {}) {
  const x0 = 40;
  const x1 = width - 12;
  const y0 = height - 30;
  const y1 = 10;
  const maxC = niceMax(Math.max(0, ...points.map((p) => p.cost)));
  const sx = (c) => x0 + ((x1 - x0) * c) / maxC;
  const sy = (s) => y0 - ((y0 - y1) * s) / 100;
  const out = [];
  for (const t of [0, 20, 40, 60, 80, 100]) out.push(hline(x0, x1, sy(t)), text(x0 - 6, sy(t) + 3, t, { anchor: "end" }));
  for (let i = 0; i <= 4; i++) {
    const c = (maxC * i) / 4;
    out.push(vline(sx(c), y1, y0, "c-grid", 1, "2,3"), text(sx(c), y0 + 13, c < 0.1 && c > 0 ? c.toFixed(3) : c.toFixed(2), { anchor: "middle" }));
  }
  for (const p of points) out.push(html`<circle cx="${f1(sx(p.cost))}" cy="${f1(sy(p.score))}" r="4.5" style="fill:${p.color}" opacity="0.85" data-tip="${p.tip}"><title>${p.title}</title></circle>`);
  const bySubject = new Map();
  for (const p of points) {
    const cur = bySubject.get(p.label);
    if (!cur || p.cost > cur.cost || (p.cost === cur.cost && p.score > cur.score)) bySubject.set(p.label, p);
  }
  const labs = [...bySubject.values()];
  const ys = spread(labs.map((p) => sy(p.score) - 8), 13, y1 + 8, y0 - 4);
  labs.forEach((p, i) => {
    const right = sx(p.cost) > x1 - 90;
    const all0 = points.filter((q) => q.label === p.label).every((q) => q.cost === 0);
    out.push(text(sx(p.cost) + (right ? -8 : 8), ys[i], all0 ? `${p.label} — $0` : p.label, { anchor: right ? "end" : "start", color: p.color }));
  });
  out.push(text((x0 + x1) / 2, height - 3, "cost per run ($)", { anchor: "middle" }));
  out.push(text(10, (y0 + y1) / 2, "score", { anchor: "middle", extra: html` transform="rotate(-90 10 ${f1((y0 + y1) / 2)})"` }));
  return svg(width, height, out);
}

/** One small multiple of Fig 4: bars per subject for one level. rows: { label, value, color, tip, title } */
export function smallBars(title, rows, { width = 252 } = {}) {
  const x0 = 64;
  const w = width - x0 - 34;
  const h = 24 + rows.length * 25;
  const out = [text(x0, 12, String(title).toUpperCase(), { size: 11.5, cls: "c-label", weight: 700, spacing: ".1em" })];
  rows.forEach((r, i) => {
    const y = 24 + i * 25;
    out.push(text(x0 - 8, y + 11.5, r.label, { anchor: "end", size: 12 }));
    out.push(html`<rect class="c-track" x="${x0}" y="${y}" width="${w}" height="15"/>`);
    if (isNum(r.value)) {
      const bw = (w * r.value) / 100;
      out.push(html`<rect x="${x0}" y="${y}" width="${f1(bw)}" height="15" style="fill:${r.color}" data-tip="${r.tip}"><title>${r.title}</title></rect>`);
      out.push(text(x0 + bw + 6 > x0 + w - 2 ? x0 + w + 4 : x0 + bw + 6, y + 12, Math.round(r.value), { size: 12.5, cls: "c-num" }));
    } else out.push(text(x0 + 6, y + 12, "—", { size: 12 }));
  });
  return svg(width, h, out);
}

/** Judge marker styles by judge index (c-j0..c-j3, coloured by the theme), and their legend glyphs. */
const JUDGE_GLYPHS = ["●", "○", "○", "●"];
export const judgeLegend = (i) => html`<span class="jg${i % 4}">${JUDGE_GLYPHS[i % 4]}</span>`;

function judgeDot(cx, cy, r, i, tipText, title) {
  const ring = i % 4 === 1 || i % 4 === 2;
  return html`<circle class="c-j${i % 4}" cx="${f1(cx)}" cy="${f1(cy)}" r="${r}"${ring ? html` stroke-width="2.2"` : ""} data-tip="${tipText}"><title>${title}</title></circle>`;
}

/** Judge agreement: per judged subject, each judge's mean score (0–100). rows: { label, marks: [{ judge, value, tip, title }] } */
export function judgeAgreement(rows, { width = 470 } = {}) {
  const vals = rows.flatMap((r) => r.marks.map((m) => m.value)).filter(isNum);
  let lo = Math.floor((Math.min(...vals) - 3) / 10) * 10;
  let hi = Math.ceil((Math.max(...vals) + 3) / 10) * 10;
  lo = Math.max(0, lo);
  hi = Math.min(100, Math.max(hi, lo + 20));
  const x0 = 58;
  const x1 = width - 56;
  const pitch = 38;
  const h = 24 + rows.length * pitch;
  const sx = (v) => x0 + ((x1 - x0) * (v - lo)) / (hi - lo);
  const out = [];
  const step = hi - lo > 60 ? 20 : 10;
  for (let t = lo; t <= hi; t += step) out.push(vline(sx(t), 8, h - 24), text(sx(t), h - 10, t, { anchor: "middle" }));
  rows.forEach((r, i) => {
    const cy = 26 + i * pitch;
    out.push(text(x0 - 10, cy + 4, r.label, { anchor: "end", size: 12, cls: "c-label" }));
    const vs = r.marks.filter((m) => isNum(m.value));
    if (vs.length > 1) {
      const a = Math.min(...vs.map((m) => m.value));
      const b = Math.max(...vs.map((m) => m.value));
      out.push(html`<line class="c-range" x1="${f1(sx(a))}" y1="${cy}" x2="${f1(sx(b))}" y2="${cy}" stroke-width="1.5"/>`);
      out.push(text(sx(b) + 9, cy + 4, `Δ${(b - a).toFixed(1)}`));
    }
    for (const m of vs) out.push(judgeDot(sx(m.value), cy, 4.5, m.judge, m.tip, m.title));
  });
  return svg(width, h, out);
}

/** Lines across runs. columns: x labels; series: { label, color, values: (number|null)[], tips, titles }. */
export function slope(columns, series, { width = 640, height = 330, endLabels = true, unit = "" } = {}) {
  const vals = series.flatMap((s) => s.values).filter(isNum);
  const out = [];
  if (!vals.length) return svg(width, height, [text(width / 2, height / 2, "no scores yet", { anchor: "middle", size: 12.5 })]);
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  if (hi - lo < 12) {
    const c = (hi + lo) / 2;
    lo = c - 6;
    hi = c + 6;
  }
  lo = Math.max(0, lo - 2);
  hi = Math.min(100, hi + 2);
  const x0 = 46;
  const x1 = width - (endLabels ? 100 : 30);
  const y0 = height - 24;
  const y1 = 18;
  const n = columns.length;
  const sx = (i) => (n === 1 ? (x0 + x1) / 2 : x0 + ((x1 - x0) * i) / (n - 1));
  const sy = (v) => y0 - ((y0 - y1) * (v - lo)) / (hi - lo || 1);
  columns.forEach((c, i) => out.push(vline(sx(i), y1, y0), text(sx(i), height - 8, c, { anchor: "middle", size: 12 })));
  const ends = [];
  const starts = [];
  for (const s of series) {
    let d = "";
    let pen = false;
    s.values.forEach((v, i) => {
      if (!isNum(v)) {
        pen = false;
        return;
      }
      d += `${pen ? "L" : "M"}${f1(sx(i))},${f1(sy(v))} `;
      pen = true;
    });
    if (d.includes("L")) out.push(html`<path d="${d.trim()}" fill="none" style="stroke:${s.color}" stroke-width="2"/>`);
    s.values.forEach((v, i) => {
      if (isNum(v)) out.push(html`<circle cx="${f1(sx(i))}" cy="${f1(sy(v))}" r="4" style="fill:${s.color}" data-tip="${s.tips[i]}"><title>${s.titles[i]}</title></circle>`);
    });
    const last = s.values.map((v, i) => [v, i]).filter(([v]) => isNum(v)).pop();
    const first = s.values.map((v, i) => [v, i]).find(([v]) => isNum(v));
    if (last) ends.push({ x: sx(last[1]), y: sy(last[0]), t: `${s.label} ${num(last[0])}${unit}`, color: s.color });
    if (first && first[1] === 0 && n > 1) starts.push({ x: sx(0), y: sy(first[0]), t: num(first[0]) });
  }
  if (endLabels) {
    const ys = spread(ends.map((e) => e.y + 4), 13, y1, y0 + 4);
    ends.forEach((e, i) => out.push(text(e.x + 8, ys[i], e.t, { size: 12, color: e.color })));
  }
  const ys2 = spread(starts.map((e) => e.y + 4), 12, y1, y0 + 4);
  starts.forEach((e, i) => out.push(text(e.x - 8, ys2[i], e.t, { anchor: "end" })));
  return svg(width, height, out);
}

/** Change per subject, bars from zero. rows: { label, value, color, tip, title } */
export function divergingBars(rows, { width = 470 } = {}) {
  const m = Math.max(5, ...rows.map((r) => Math.abs(r.value)));
  const dom = Math.ceil(m / 5) * 5;
  const x0 = 96;
  const x1 = width - 60;
  const zero = (x0 + x1) / 2;
  const sx = (v) => zero + ((x1 - x0) / 2) * (v / dom);
  const h = 20 + rows.length * 40;
  const out = [];
  for (const t of [-dom, -dom / 2, 0, dom / 2, dom]) out.push(vline(sx(t), 14, h - 12, t === 0 ? "c-axis0" : "c-grid", t === 0 ? 1.4 : 1), text(sx(t), 11, t > 0 ? `+${t}` : t, { anchor: "middle" }));
  rows.forEach((r, i) => {
    const y = 20 + i * 40;
    out.push(text(84, y + 15, r.label.toUpperCase(), { anchor: "end", size: 13, cls: "c-label", weight: 700, spacing: ".08em" }));
    const a = Math.min(zero, sx(r.value));
    const w = Math.abs(sx(r.value) - zero);
    out.push(html`<rect${r.value < 0 ? html` class="c-negbar"` : ""} x="${f1(a)}" y="${y}" width="${f1(Math.max(w, 1))}" height="22"${r.value < 0 ? "" : html` style="fill:${r.color}"`} data-tip="${r.tip}"><title>${r.title}</title></rect>`);
    out.push(r.value < 0 ? text(a - 8, y + 16, signed(r.value), { anchor: "end", size: 14.5, cls: "c-num" }) : text(a + w + 8, y + 16, signed(r.value), { size: 14.5, cls: "c-num" }));
  });
  return svg(width, h, out);
}

/** Before → after per cell. rows: { name, href, from, to, tip, title } */
export function dumbbells(rows, { width = 640, labelW = 268 } = {}) {
  const vals = rows.flatMap((r) => [r.from, r.to]);
  const lo = Math.max(0, Math.floor((Math.min(...vals) - 2) / 5) * 5);
  const hi = Math.min(100, Math.ceil((Math.max(...vals) + 2) / 5) * 5);
  const x0 = labelW + 12;
  const x1 = width - 50;
  const sx = (v) => x0 + ((x1 - x0) * (v - lo)) / (hi - lo || 1);
  const h = 22 + rows.length * 34;
  const out = [];
  const step = hi - lo > 40 ? 10 : 5;
  for (let t = lo; t <= hi; t += step) out.push(vline(sx(t), 16, h - 6), text(sx(t), 11, t, { anchor: "middle" }));
  rows.forEach((r, i) => {
    const cy = 37 + i * 34;
    out.push(html`<a href="${r.href}">${text(labelW, cy + 4, r.name, { anchor: "end", size: 13.5, cls: "c-serif" })}</a>`);
    const dir = r.to < r.from ? "c-down" : "c-up";
    out.push(html`<line class="${dir}" x1="${f1(sx(r.from))}" y1="${cy}" x2="${f1(sx(r.to))}" y2="${cy}" stroke-width="2"/>`);
    out.push(html`<circle class="c-from" cx="${f1(sx(r.from))}" cy="${cy}" r="4.6" stroke-width="1.8" data-tip="${r.tip}"><title>${r.title}</title></circle>`);
    out.push(html`<circle class="${dir}" cx="${f1(sx(r.to))}" cy="${cy}" r="5" data-tip="${r.tip}"><title>${r.title}</title></circle>`);
    const fromRight = r.from >= r.to;
    out.push(text(sx(r.from) + (fromRight ? 10 : -10), cy + 4, Math.round(r.from), { anchor: fromRight ? "start" : "end", size: 12 }));
    out.push(text(sx(r.to) + (fromRight ? -10 : 10), cy + 4, Math.round(r.to), { anchor: fromRight ? "end" : "start", size: 12.5, weight: 700, cls: r.to < r.from ? "c-neg" : "c-pos" }));
  });
  return svg(width, h, out);
}

/**
 * How a final score is built: weighted checks then weighted judge, the final value, and accent ticks.
 * p: { checks, judge, wc, wj, final, tip }, ticks: { value, label }
 */
export function anatomy(p, ticks, { width = 560 } = {}) {
  const x0 = 16;
  const x1 = width - 70;
  const sx = (v) => x0 + ((x1 - x0) * v) / 100;
  const out = [];
  const h = 40 + 34 + 14 * Math.max(1, ticks.length) + 6;
  for (const t of [0, 25, 50, 75, 100]) out.push(vline(sx(t), 24, 30 + 34 + 26), text(sx(t), 12, t, { anchor: "middle" }));
  out.push(html`<rect class="c-track" x="${x0}" y="30" width="${f1(x1 - x0)}" height="34"/>`);
  const total = p.wc + p.wj || 1;
  const cPart = isNum(p.checks) ? (p.checks * p.wc) / total : 0;
  const jPart = isNum(p.judge) ? (p.judge * p.wj) / total : 0;
  let x = x0;
  if (cPart > 0) {
    const w = sx(cPart) - x0;
    out.push(html`<rect class="c-checks" x="${f1(x)}" y="30" width="${f1(w)}" height="34" data-tip="${p.tip}"/>`);
    if (w > 86) out.push(text(x + w / 2, 51, `CHECKS ${cPart.toFixed(1)}`, { anchor: "middle", size: 12, cls: "c-onbar" }));
    x += w;
  }
  if (jPart > 0) {
    const w = sx(jPart) - x0;
    out.push(html`<rect class="c-judge" x="${f1(x)}" y="30" width="${f1(w)}" height="34" data-tip="${p.tip}"/>`);
    if (w > 80) out.push(text(x + w / 2, 51, `JUDGE ${jPart.toFixed(1)}`, { anchor: "middle", size: 12, cls: "c-onbar" }));
    x += w;
  }
  out.push(text(Math.max(x, ...ticks.map((t) => sx(t.value))) + 10, 53, num(p.final), { size: 20, cls: "c-num" }));
  ticks.forEach((t, i) => {
    out.push(html`<line class="c-markline" x1="${f1(sx(t.value))}" y1="25" x2="${f1(sx(t.value))}" y2="69" stroke-width="1.6"><title>${t.label}</title></line>`);
    out.push(text(sx(t.value), 85 + i * 14, t.label, { anchor: "middle", cls: "c-mark" }));
  });
  return svg(width, h, out);
}

/** Per-criterion judge scores, 1–5. rows: { name, weight, tip?, def?, marks: [{ judge, score, tip, title }] } — tip shows on the name, dotted when def. */
export function dotPairs(rows, { width = 560, labelW = 178 } = {}) {
  const x0 = labelW + 12;
  const x1 = width - 40;
  const sx = (v) => x0 + ((x1 - x0) * (v - 1)) / 4;
  const pitch = 40;
  const h = 28 + rows.length * pitch;
  const out = [];
  for (const t of [1, 2, 3, 4, 5]) out.push(vline(sx(t), 18, h - 8), text(sx(t), 12, t, { anchor: "middle", size: 11.5 }));
  rows.forEach((r, i) => {
    const cy = 42 + i * pitch;
    out.push(text(labelW, cy + 1, r.name, { anchor: "end", size: 13.5, cls: r.def ? "c-serif has-def" : "c-serif", extra: r.tip ? html` data-tip="${r.tip}"` : "" }));
    out.push(text(labelW, cy + 14, `WEIGHT ${r.weight}`, { anchor: "end", size: 10.5 }));
    const vs = r.marks.filter((m) => isNum(m.score));
    if (vs.length > 1) {
      const a = Math.min(...vs.map((m) => m.score));
      const b = Math.max(...vs.map((m) => m.score));
      if (b > a) out.push(html`<line class="c-range" x1="${f1(sx(a))}" y1="${cy}" x2="${f1(sx(b))}" y2="${cy}" stroke-width="1.3"/>`);
    }
    if (!vs.length) out.push(text(x0 + 4, cy + 4, "not scored"));
    for (const m of vs) out.push(judgeDot(sx(m.score), cy, 6, m.judge, m.tip, m.title));
  });
  return svg(width, h, out);
}

/** Live progress, one dot per run. items: { state: "done"|"failed"|"running"|"queued"|"cancelled", tip?, title } */
export function dotGrid(items, { width = 340 } = {}) {
  const pitch = 17;
  const cols = Math.max(1, Math.floor(width / pitch));
  const rows = Math.ceil(items.length / cols) || 1;
  const out = items.map((it, i) => {
    const cx = 8.5 + (i % cols) * pitch;
    const cy = 8.5 + Math.floor(i / cols) * pitch;
    const tipAttr = it.tip ? html` data-tip="${it.tip}"` : "";
    const cls = { done: "c-done", failed: "c-fail", running: "c-run", cancelled: "c-cancel" }[it.state] ?? "c-queued";
    const sw = it.state === "running" ? 1.8 : it.state === "queued" ? 1.2 : 0;
    return html`<circle class="${cls}" cx="${cx}" cy="${cy}" r="5"${sw ? html` stroke-width="${sw}"` : ""}${tipAttr}><title>${it.title}</title></circle>${it.state === "running" ? html`<circle class="c-runcore" cx="${cx}" cy="${cy}" r="1.8"/>` : ""}`;
  });
  return svg(width, rows * pitch, out);
}

/** The record's trend column. */
export function sparkline(values) {
  const v = values.filter(isNum);
  if (v.length < 2) return html`<span class="small">first</span>`;
  const lo = Math.min(...v);
  const hi = Math.max(...v);
  const pts = v.map((x, i) => [3 + (70 * i) / (v.length - 1), hi === lo ? 11 : 19 - (16 * (x - lo)) / (hi - lo)]);
  const last = pts.at(-1);
  return svg(76, 22, [
    html`<path class="c-spark" d="${pts.map((p, i) => `${i ? "L" : "M"}${f1(p[0])},${f1(p[1])}`).join(" ")}" stroke-width="1.5" stroke-linecap="round"/>`,
    html`<circle class="c-sparkdot" cx="${f1(last[0])}" cy="${f1(last[1])}" r="2.4"/>`,
  ]);
}

/**
 * A criterion or score matrix (.mx): tinted blocks on a 3px gap.
 * cols: header cells (html); rows: { head (html), cells: ({ value, sub, style?, cls?, tip, href } | null)[] }
 * A cell gives style (from seqCell/divCell) or cls ("fail" | "wait").
 */
export function matrix(cols, rows) {
  return html`<div class="wrapx"><table class="mx"><thead><tr><th></th>${cols.map((c) => html`<th>${c}</th>`)}</tr></thead><tbody>${rows.map(
    (r) => html`<tr><td class="mxr">${r.head}</td>${r.cells.map((c) =>
      c
        ? html`<td class="mxc${c.cls ? ` ${c.cls}` : ""}"${c.style ? html` style="background:${c.style.bg};color:${c.style.fg}"` : ""} data-tip="${c.tip}"${c.href ? html` data-href="${c.href}"` : ""}>${c.value}${c.sub ? html`<span class="mxs"${c.style ? html` style="color:${c.style.sub}"` : ""}>${c.sub}</span>` : ""}</td>`
        : html`<td class="mxc na" title="not run">—</td>`,
    )}</tr>`,
  )}</tbody></table></div>`;
}
