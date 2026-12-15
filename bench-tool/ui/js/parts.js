// Page pieces shared by the screens: header, stat strip, figure frame, collapsed detail, and the
// small computations over a RunReport that several screens need.
import { bmName, count, esc, html, isNum, isoStamp, mean, money, raw, shortDate } from "./format.js";
import { defLabel, defTip } from "./glossary.js";
import { t } from "./theme.js";

/** The page header; `actions` (html, e.g. Retry / Rerun buttons) sit beside the title. */
export function header({ kicker, title, meta, takeaway, actions }) {
  const h1 = actions ? html`<div class="hrow"><h1>${title}</h1>${actions}</div>` : html`<h1>${title}</h1>`;
  return html`<div class="kicker">${kicker}</div>${h1}${meta ? html`<div class="meta">${meta}</div>` : ""}${takeaway ? html`<div class="takeaway">${takeaway}</div>` : ""}`;
}

/** items: { k, def?, defVars?, v, small?, under?, cls?, style? } — v, small and under may be html``; under sits on its own line below v; def names the glossary entry k shows on hover (k is then plain text). */
export function statline(items) {
  return html`<div class="statline">${items.filter(Boolean).map(
    (s) => html`<span class="s"><span class="k">${s.def ? defLabel(s.def, s.k, s.defVars) : s.k}</span><span class="v${s.cls ? ` ${s.cls}` : ""}"${s.style ? html` style="${s.style}"` : ""}>${s.v}${s.small ? html`<small> ${s.small}</small>` : ""}</span>${s.under ? html`<span class="u">${s.under}</span>` : ""}</span>`,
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

export const FINISHED = ["done", "judge_failed", "failed", "timeout", "cancelled"];

/** The small "checks" badge on a score no judge scored: the checks score alone. */
export function checksBadge() {
  return html` <span class="ckb has-def" data-tip="${defTip("checksOnly", t("word.checksOnly", "checks only"))}">${t("word.checks", "checks")}</span>`;
}

/** Where a run's or experiment run's logs stand: "logs kept until 21 Dec", "logs deleted 15 Dec", "kept forever", "kept while running". */
export function retentionText(r, short = false) {
  if (r.logs_deleted) return html`<span class="muted">${short ? t("logs.deletedShort", "deleted") : t("logs.deleted", "logs deleted")} ${shortDate(isoStamp(r.logs_deleted.at))}${r.logs_deleted.by === "retention" ? html` <span class="small">(${t("logs.byRetention", "retention")})</span>` : ""}</span>`;
  if (r.status === "running") return html`<span class="muted">${t("logs.whileRunning", "kept while running")}</span>`;
  if (r.logs_until) return html`${short ? t("logs.until", "until") : t("logs.keptUntil", "logs kept until")} <b>${shortDate(isoStamp(r.logs_until))}</b>`;
  return html`<span class="muted">${t("logs.forever", "kept forever")}</span>`;
}

/** The mark in a score's place for a run whose judges all failed: no score, with the reason on hover. */
export function judgeFailedMark(checks = null) {
  return html`<span class="jfm has-def" data-tip="${defTip("judgeFailed", t("status.judge_failed", "judge failed"))}${isNum(checks) ? `<br>checks score ${Math.round(checks)}` : ""}">${t("mark.judgeFailed", "j✗")}</span>`;
}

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

/** "5: …" / "1: …" lines of a rubric guide; the Measures line is left out; anything else stays as a note. */
export function guideParts(guide) {
  const out = { five: [], one: [], other: [] };
  for (const line of String(guide ?? "").split("\n").map((l) => l.trim()).filter(Boolean)) {
    if (/^Measures:/.test(line)) continue;
    const m = /^([1-5])\s*[:.)-]\s*(.*)$/.exec(line);
    if (m?.[1] === "5") out.five.push(m[2]);
    else if (m?.[1] === "1") out.one.push(m[2]);
    else out.other.push(line);
  }
  return out;
}

/** Rubric descriptions by criterion id: id → Map(benchmark id → description or null), from rubrics records ({ benchmark id: rubric lines }). */
export function rubricDefs(...rubrics) {
  const by = new Map();
  for (const rec of rubrics) {
    for (const [bm, lines] of Object.entries(rec ?? {})) {
      for (const c of lines ?? []) {
        if (!by.has(c.id)) by.set(c.id, new Map());
        if (!by.get(c.id).has(bm) || !by.get(c.id).get(bm)) by.get(c.id).set(bm, c.description ?? null);
      }
    }
  }
  return by;
}

/**
 * The definition line of a criterion, as tooltip HTML. One text everywhere → that text; texts that
 * differ by benchmark → up to three "benchmark: text" lines, then "+n more". With no description,
 * the guide's 5 and 1 anchor lines when a guide is given; else "".
 */
export function critDef(defs, id, guide = null) {
  const entries = [...(defs.get(id) ?? new Map())].filter(([, d]) => d);
  const texts = [...new Set(entries.map(([, d]) => d))];
  if (texts.length === 1) return `<span class="tdef">${esc(texts[0])}</span>`;
  if (texts.length > 1) {
    const lines = entries.slice(0, 3).map(([bm, d]) => `<b>${esc(bmName(bm))}</b>: ${esc(d)}`);
    if (entries.length > 3) lines.push(`+${entries.length - 3} more`);
    return `<span class="tdef">${lines.join("<br>")}</span>`;
  }
  const g = guideParts(guide);
  const anchors = [...g.five.map((x) => `<b>5</b> ${esc(x)}`), ...g.one.map((x) => `<b>1</b> ${esc(x)}`)];
  return anchors.length ? `<span class="tdef">${anchors.join("<br>")}</span>` : "";
}

/** A criterion's data-tip: its name, id and weight, then the definition line. */
export function critTip(c, defLine) {
  return [`<b>${esc(c.name ?? c.id)}</b> <span class="small">${esc(c.id)} · ${esc(weightLabel(c.weight))}</span>`, defLine].filter(Boolean).join("<br>");
}

/** A criterion label (plain text) that shows critTip on hover; dotted when it has a definition. */
export function critLabel(c, defLine, label = c.id) {
  return html`<span${defLine ? html` class="has-def"` : ""} data-tip="${critTip(c, defLine)}">${label}</span>`;
}

/** A retry's or rerun's plan from the check: "12 again · 3 re-judged · 85 kept · 2 dropped", or "100 runs in a new folder". */
export function planText(mode, plan) {
  if (mode !== "retry") return `${count(plan.total ?? plan.runs ?? 0, "run")} ${t("plan.newFolder", "in a new folder")}`;
  return [`${plan.again ?? 0} ${t("plan.againWord", "again")}`, `${plan.rejudged ?? 0} ${t("plan.rejudgedWord", "re-judged")}`, `${plan.kept ?? 0} ${t("plan.keptWord", "kept")}`, ...(plan.dropped ? [`${plan.dropped} ${t("plan.droppedWord", "dropped")}`] : [])].join(" · ");
}
