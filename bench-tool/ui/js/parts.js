// Page pieces shared by the screens: header, stat strip, figure frame, collapsed detail, and the
// small computations over a RunReport that several screens need.
import { html, isNum, mean, money, raw } from "./format.js";
import { t } from "./theme.js";

export function header({ kicker, title, meta, takeaway }) {
  return html`<div class="kicker">${kicker}</div><h1>${title}</h1>${meta ? html`<div class="meta">${meta}</div>` : ""}${takeaway ? html`<div class="takeaway">${takeaway}</div>` : ""}`;
}

/** items: { k, v, small?, under?, cls?, style? } — v, small and under may be html``; under sits on its own line below v. */
export function statline(items) {
  return html`<div class="statline">${items.filter(Boolean).map(
    (s) => html`<span class="s"><span class="k">${s.k}</span><span class="v${s.cls ? ` ${s.cls}` : ""}"${s.style ? html` style="${s.style}"` : ""}>${s.v}${s.small ? html`<small> ${s.small}</small>` : ""}</span>${s.under ? html`<span class="u">${s.under}</span>` : ""}</span>`,
  )}</div>`;
}

/** What the subjects and the judges each spent, for under a total: "subjects $0.00 · judges $8.11". */
export function costSplit(subjects, judges, who = t("word.subjects", "subjects")) {
  return isNum(subjects) || isNum(judges) ? `${who} ${money(subjects)} · ${t("word.judges", "judges")} ${money(judges)}` : "";
}

/** The Cost stat: total spend, with the subjects/judges split under it. */
export function costStat(k, total, subjects, judges, who) {
  return { k, v: money(total), under: costSplit(subjects, judges, who) };
}

/** A figure: accent tab, numbered title (a number gets the theme's "Fig. " prefix), optional tools, subtitle, body, captions. */
export function fig({ no, title, sub, span = 12, id, body, cap, tools, style = "" }) {
  const label = typeof no === "number" ? `${t("fig.prefix", "Fig. ")}${no}` : no;
  return html`<div class="fig"${id ? html` id="${id}"` : ""} style="grid-column:span ${span};${style}"><div class="figtitle">${label ? html`<span class="fno">${label}</span>` : ""}${title}${tools ?? ""}</div>${sub ? html`<div class="figsub">${sub}</div>` : ""}${body}${(Array.isArray(cap) ? cap : [cap]).filter(Boolean).map((c) => html`<div class="figcap">${c}</div>`)}</div>`;
}

export function details(id, summary, body, open = false) {
  return html`<details id="${id}"${open ? " open" : ""}><summary>${summary}</summary><div class="inner">${body}</div></details>`;
}

export function empty(msg) {
  return html`<div class="empty">${msg}</div>`;
}

export const FINISHED = ["done", "failed", "timeout", "cancelled"];

/** Runs that have finished (any outcome) out of all runs. */
export function progress(counts) {
  const total = Object.values(counts ?? {}).reduce((a, b) => a + b, 0);
  const finished = FINISHED.reduce((a, k) => a + (counts?.[k] ?? 0), 0);
  return { total, finished, failed: (counts?.failed ?? 0) + (counts?.timeout ?? 0) };
}

/** ETA from the pace so far: elapsed / finished × remaining. */
export function eta(startedIso, counts) {
  const { total, finished } = progress(counts);
  if (!finished || finished >= total) return null;
  const elapsed = Date.now() - Date.parse(startedIso);
  return (elapsed / finished) * (total - finished);
}

/** Half the range of a list: the ± shown under matrix values. Null with fewer than two values. */
export function halfRange(xs) {
  const v = xs.filter(isNum);
  return v.length > 1 ? (Math.max(...v) - Math.min(...v)) / 2 : null;
}

/** Report-wide lookups. */
export function indexReport(rep) {
  const runsBy = new Map();
  for (const r of rep.runs) {
    const k = `${r.benchmark}\u0000${r.subject}`;
    if (!runsBy.has(k)) runsBy.set(k, []);
    runsBy.get(k).push(r);
  }
  for (const list of runsBy.values()) list.sort((a, b) => a.repeat - b.repeat);
  const cells = new Map(rep.cells.map((c) => [`${c.benchmark}\u0000${c.subject}`, c]));
  return {
    runs: (bm, subj) => runsBy.get(`${bm}\u0000${subj}`) ?? [],
    runsAll: (subj) => rep.runs.filter((r) => r.subject === subj),
    cell: (bm, subj) => cells.get(`${bm}\u0000${subj}`) ?? null,
    info: (label) => rep.subject_info?.[label] ?? null,
    repeats: Math.max(1, ...rep.runs.map((r) => r.repeat)),
  };
}

/** Rows of a criterion matrix: unique criteria, highest weight first, then by name. */
export function criterionRows(cells) {
  const by = new Map();
  for (const c of cells) if (!by.has(c.criterion)) by.set(c.criterion, { id: c.criterion, name: c.name, weight: c.weight });
  return [...by.values()].sort((a, b) => b.weight - a.weight || a.id.localeCompare(b.id));
}

/** "w3", "w1.5" */
export const weightLabel = (w) => `w${Number.isInteger(w) ? w : Number(w).toFixed(1)}`;

/** Mean of the criterion means of one criterion across subjects. */
export function criterionMean(cells, id) {
  return mean(cells.filter((c) => c.criterion === id).map((c) => c.mean));
}

export const SCORING_TEXT = (s) => (s ? raw(`${fraction(s.checks / (s.checks + s.judge))} checks + ${fraction(s.judge / (s.checks + s.judge))} judge`) : "");

function fraction(x) {
  const known = { 0.5: "½", 0.25: "¼", 0.75: "¾", 1: "1 ×", 0: "0 ×" };
  const k = Math.round(x * 100) / 100;
  return known[k] ?? `${k.toFixed(2)} ×`;
}

/** Which pane of each tab group is showing; the router clears it on navigation. */
export const tabs = new Map();

/** Tab buttons: cls "tabs" (a bar) or "mini-toggle" (in a figure title). */
export function tabbar(group, items, def, cls = "tabs", extra = "") {
  const on = tabs.get(group) ?? def;
  return html`<div class="${cls}">${items.map((it) => html`<button class="${it.id === on ? "active" : ""}" data-tabbtn="${group}" data-pane="${it.id}">${it.label}</button>`)}${extra}</div>`;
}

export function pane(group, id, def, body) {
  return html`<div class="tabpane${(tabs.get(group) ?? def) === id ? " active" : ""}" id="${id}" data-tabgroup="${group}">${body}</div>`;
}
