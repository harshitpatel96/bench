// Numbers, dates, durations, escaping, the html`` template, and subject colours.
import { base } from "./project.js";
import { t, themeTokens } from "./theme.js";

class Raw {
  constructor(s) { this.s = s; }
  toString() { return this.s; }
}

/** Marks a string as already-safe HTML for html``. */
export const raw = (s) => new Raw(String(s));

export function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function part(v) {
  if (v === null || v === undefined || v === false) return "";
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(part).join("");
  return esc(v);
}

/** Template tag: interpolations are escaped unless they are raw() or nested html``. Attribute values must be quoted. */
export function html(strings, ...vals) {
  let out = strings[0];
  for (let i = 0; i < vals.length; i++) out += part(vals[i]) + strings[i + 1];
  return new Raw(out);
}

export const isNum = (x) => typeof x === "number" && Number.isFinite(x);

/** A score or value with fixed decimals, or a dash. */
export function num(x, digits = 1) {
  return isNum(x) ? x.toFixed(digits) : "—";
}

/** A signed delta: +6.9, -0.4, and 0 (rounded zero carries no sign). */
export function signed(x, digits = 1) {
  if (!isNum(x)) return "—";
  const v = Number(x.toFixed(digits));
  return `${v > 0 ? "+" : v < 0 ? "-" : ""}${Math.abs(v).toFixed(digits)}`;
}

export function money(x, digits = 2) {
  return isNum(x) ? `$${x.toFixed(digits)}` : "—";
}

export function tokens(x) {
  if (!isNum(x)) return "—";
  if (x >= 1e6) return `${(x / 1e6).toFixed(1)}M`;
  if (x >= 1e3) return `${(x / 1e3).toFixed(1)}k`;
  return String(Math.round(x));
}

/** Disk size: 86 MB · 4.2 MB · 512 kB · 0 B. */
export function bytes(x) {
  if (!isNum(x)) return "—";
  const units = ["B", "kB", "MB", "GB", "TB"];
  let v = x;
  let i = 0;
  while (v >= 1000 && i < units.length - 1) {
    v /= 1000;
    i++;
  }
  return `${i && v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

/** Kiro credits: "136 cr", "0.42 cr". */
export function credits(x) {
  if (!isNum(x)) return "—";
  return `${x >= 100 || Number.isInteger(x) ? Math.round(x) : x.toFixed(2)} cr`;
}

/** 3h 00m · 14m 32s · 41s */
export function duration(ms) {
  if (!isNum(ms) || ms < 0) return "—";
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h) return `${h}h ${String(m).padStart(2, "0")}m`;
  if (m) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
  return `${s}s`;
}

/** 03:41, for elapsed times in live tables. */
export function clock(ms) {
  if (!isNum(ms) || ms < 0) return "—";
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "20261208-142233" → Date (local time, as bench writes it). */
export function stampDate(stamp) {
  const m = /^(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)$/.exec(stamp ?? "");
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : null;
}

/** "8 Dec" */
export function shortDate(stamp) {
  const d = stampDate(stamp);
  return d ? `${d.getDate()} ${MONTHS[d.getMonth()]}` : stamp ?? "";
}

/** "8 December 2026" */
export function longDate(stamp) {
  const d = stampDate(stamp);
  return d ? `${d.getDate()} ${LONG[d.getMonth()]} ${d.getFullYear()}` : stamp ?? "";
}

/** "8 Dec 14:22", for runs of one experiment on the same day. */
export function stampLabel(stamp) {
  const d = stampDate(stamp);
  return d ? `${shortDate(stamp)} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` : stamp ?? "";
}

/** ISO time → bench stamp, for shortDate and longDate. */
export function isoStamp(iso) {
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** ISO time → "2026-12-08 14:58:11" local. */
export function isoLocal(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function hhmm(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function mean(xs) {
  const v = xs.filter(isNum);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

export function sum(xs) {
  const v = xs.filter(isNum);
  return v.length ? v.reduce((a, b) => a + b, 0) : null;
}

export function plural(n, one, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

/** "3 runs" in the theme's words: word.<key> for one, word.<key>s for many. */
export function count(n, key, one = key, many = `${one}s`) {
  return `${n} ${n === 1 ? t(`word.${key}`, one) : t(`word.${key}s`, many)}`;
}

/** Benchmark id → client route. */
export const bmHref = (id) => `${base()}/b/${id}`;
/** Benchmark id → its last path part. */
export const bmName = (id) => String(id).split("/").pop();
export const runHref = (ref, key) => `${base()}/e/${ref}/r/${key}`;

// Subject colours: the theme's --subject-1..8, by label in first-seen order on the page.
let seen = new Map();

/** Forgets the colour order; the router calls it before each page and on a theme switch. */
export function resetColors() {
  seen = new Map();
}

export function color(label) {
  const palette = themeTokens().subjects;
  if (!seen.has(label)) seen.set(label, seen.size);
  return palette[seen.get(label) % palette.length];
}

/** "<b>grok</b> — omp · kiro/grok-4.7 · agent grok · thinking high" from a PublicSubject. */
export function who(label, info) {
  const bits = [];
  if (info) {
    bits.push(info.harness);
    if (info.model) bits.push(info.model);
    else if (info.harness === "command" && info.command?.length) bits.push(info.command[0]);
    else bits.push("harness default model");
    if (info.agent?.name) bits.push(`agent ${info.agent.name}`);
    if (info.thinking) bits.push(`thinking ${info.thinking}`);
  }
  return `<b>${esc(label)}</b>${bits.length ? ` — ${esc(bits.join(" · "))}` : ""}`;
}

/** A data-tip string: the subject line, then lines of already-escaped HTML. */
export function tip(label, info, ...lines) {
  return [who(label, info), ...lines.filter(Boolean)].join("<br>");
}

/** A subject swatch with its tooltip. */
export function swatch(label, info, extra = "") {
  return html`<span class="sw" style="background:${color(label)}" data-tip="${tip(label, info, extra)}"></span>`;
}

const LEVEL_ORDER = ["easy", "medium", "hard", "very-hard", "short-horizon", "long-horizon"];
export function levelRank(level) {
  const i = LEVEL_ORDER.indexOf(level);
  return i < 0 ? LEVEL_ORDER.length : i;
}
/** A level as the theme names it: "easy", or "1st period". */
export const levelName = (level) => t(`level.${level}`, level);

/** E M H VH SH LH, or the theme's mark. */
export function levelMark(level) {
  return html`<span class="lvm" title="${levelName(level)}">${t(`level.${level}.mark`, String(level).split("-").map((p) => p[0]?.toUpperCase() ?? "").join(""))}</span>`;
}
