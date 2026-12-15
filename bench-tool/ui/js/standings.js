// The standings on the Experiments page (docs/design/standings.md): Fig. 1 (ranking by head-to-head
// win rate, its row panels and the who-met-whom grid), Fig. 2 (the season), and the pieces they
// share. Pure drawing over GET standings; home.js holds the state and the events.
import { seqCell, slope } from "./charts.js";
import { bmHref, color, count, esc, html, isNum, levelName, levelRank, num, shortDate, stampLabel } from "./format.js";
import { def, defLabel, defTh, defTip } from "./glossary.js";
import { empty, fig } from "./parts.js";
import { base } from "./project.js";
import { t, tf } from "./theme.js";

export const TOP = 5;
export const pct = (x) => (isNum(x) ? `${Math.round(x * 100)}%` : "—");
export const wlt = (r) => `${r.w ?? 0}-${r.l ?? 0}-${r.t ?? 0}`;
/** "28 Dec" from a ref's timestamp. */
const refDate = (ref) => shortDate(ref.split("/")[1]);
const refLink = (ref) => {
  const [exp, ts] = ref.split("/");
  return html`<a href="${base()}/x/${exp}"><b>${exp}</b></a><a class="small" href="${base()}/e/${ref}">/${ts}</a>`;
};

/** Words for the active tab: what a row is. */
export const TAB = {
  models: { one: () => t("st.model", "model"), Title: () => t("st.Models", "Models"), col: () => t("st.colModel", "Model") },
  harnesses: { one: () => t("st.harness", "harness"), Title: () => t("st.Harnesses", "Harnesses"), col: () => t("st.colHarness", "Harness") },
  setups: { one: () => t("st.setup", "setup"), Title: () => t("st.Setups", "Setups"), col: () => t("st.colSetup", "Setup") },
};

/** The win-rate bar: filled to the rate, a tick at 50%. */
function wrBar(r, c) {
  const w = isNum(r.win_rate) ? Math.round(r.win_rate * 100) : 0;
  return html`<span class="wrbar"><i style="width:${w}%;background:${c}"></i><em></em></span><b>${pct(r.win_rate)}</b>`;
}

/** The hover of a provisional rank: which ranked rows it never met. */
function provisionalTip(row, rows) {
  const others = rows.filter((r) => isNum(r.rank) && r.group !== row.group).map((r) => r.name);
  return `${defTip("provisional", t("st.provisional", "provisional"))}<br>${esc(row.name)} ${esc(t("st.neverMet", "never met"))} ${esc(others.join(", ") || "—")}`;
}

/** A row's hover: its name, raw ids, and record. */
function rowTip(row, tab) {
  const lines = [`<b>${esc(row.name)}</b>`];
  if (row.raw_ids?.length) lines.push(`<span class="mono small">${row.raw_ids.map(esc).join("<br>")}</span>`);
  if (isNum(row.rank)) lines.push(`${pct(row.win_rate)} · ${wlt(row)} · mean ${num(row.mean)}`);
  else if (row.unranked_reason) lines.push(esc(row.unranked_reason));
  return lines.join("<br>");
}

/**
 * Fig. 1: the ranking of the active tab. `st.all` shows every row (unranked ones too, and the
 * who-met-whom grid for models); `st.open` is the row whose panel is open, `st.openSetup` a setup
 * row open inside a model's panel.
 */
export function fig1(S, st) {
  const tab = st.tab;
  const rows = S[tab] ?? [];
  const ranked = rows.filter((r) => isNum(r.rank));
  const unranked = rows.filter((r) => !isNum(r.rank));
  const shown = st.all ? rows : ranked.slice(0, TOP);
  const harness = tab === "harnesses";
  const head = html`<tr><th class="num">#</th><th>${TAB[tab].col()}</th>${defTh("winRate", t("st.winRate", "Win rate"))}${defTh("wlt", "W-L-T", "num")}${harness ? defTh("pairs", t("st.pairs", "Pairs"), "num") : defTh("comparisons", t("st.comp", "Comp."), "num")}${harness ? defTh("effect", t("st.effect", "Effect"), "num") : defTh("standMean", t("st.mean", "Mean"), "num")}${harness ? defTh("modelsRuns", t("st.modelsRuns", "Models · runs"), "num") : defTh("benchRuns", t("st.benchRuns", "Bench · runs"), "num")}</tr>`;
  const body = shown.map((r) => {
    const c = color(r.name);
    const open = st.open === r.key;
    if (!isNum(r.rank)) {
      return html`<tr class="unr"><td class="rk num">–</td><td class="nowrap"><span class="sw" style="background:${c};opacity:.45" data-tip="${rowTip(r, tab)}"></span>${r.name}${tab === "setups" && r.labels?.length ? html`<div class="small">(${r.labels.join(", ")})</div>` : ""}</td><td colspan="5" class="small">${t("st.unranked", "unranked")} — ${r.unranked_reason ?? ""}</td></tr>`;
    }
    const rank = r.provisional ? html`<span class="has-def" data-tip="${provisionalTip(r, rows)}">${r.rank}<sup>?</sup></span>` : r.rank;
    const toggle = harness ? "" : html` <span class="caret">${open ? "▾" : "▸"}</span>`;
    const tr = html`<tr class="rrow${open ? " open" : ""}"${harness ? "" : html` data-strow="${r.key}"`}><td class="rk num">${rank}</td><td class="nowrap"><span class="sw" style="background:${c}" data-tip="${rowTip(r, tab)}"></span><b class="rname" data-tip="${rowTip(r, tab)}">${r.name}</b>${toggle}${tab === "setups" && r.labels?.length ? html`<div class="small">(${r.labels.join(", ")})</div>` : ""}</td><td class="wr">${wrBar(r, c)}</td><td class="num">${wlt(r)}</td><td class="num">${r.comparisons ?? 0}</td><td class="num">${harness ? html`<b>${isNum(r.effect) ? `${r.effect >= 0 ? "+" : ""}${r.effect.toFixed(1)}` : "—"}</b>` : html`<b>${num(r.mean)}</b>`}</td><td class="num small">${harness ? `${r.models ?? 0} · ${r.runs ?? 0}` : `${r.benchmarks ?? 0} · ${r.runs ?? 0}`}</td></tr>`;
    return open ? html`${tr}<tr class="panelrow"><td></td><td colspan="6">${tab === "models" ? modelPanel(S, r, st) : setupPanel(S, r)}</td></tr>` : tr;
  });
  const more = rows.length > ranked.slice(0, TOP).length
    ? html`<div class="small seeall"><button class="linkbtn" data-st="all">${st.all ? t("st.topOnly", "Top 5 only") : tf("st.seeAll", "See all {n}", { n: rows.length })}</button> · ${ranked.length} ${t("st.rankedWord", "ranked")}, ${unranked.length} ${t("st.unrankedWord", "unranked")}</div>`
    : html`<div class="small seeall">${ranked.length} ${t("st.rankedWord", "ranked")}${unranked.length ? `, ${unranked.length} ${t("st.unrankedWord", "unranked")}` : ""}</div>`;
  const metGrid = st.all && tab === "models" ? whoMetWhom(S) : "";
  const sub = {
    models: t("st.fig1.models", "Ranked by head-to-head win rate; mean score beside it · bar = win rate, tick = 50% · click a model for its setups"),
    harnesses: t("st.fig1.harnesses", "Same model, two harnesses, same experiment run and benchmark · effect = mean score difference"),
    setups: t("st.fig1.setups", "Setup = harness + model + agent + thinking; labels with the same config merge · click a setup for its experiment runs"),
  }[tab];
  const title = {
    models: t("st.fig1.tModels", "Models — head-to-head win rate"),
    harnesses: t("st.fig1.tHarnesses", "Harnesses — same-model head-to-head"),
    setups: t("st.fig1.tSetups", "Setups — head-to-head win rate"),
  }[tab];
  return fig({
    no: 1,
    title,
    sub,
    span: 7,
    body: rows.length ? html`<div class="wrapx"><table class="bt rank"><thead>${head}</thead><tbody>${body}</tbody></table></div>${more}${metGrid}` : empty(t("st.noRows", "Nothing in this window has a score yet.")),
    cap: fig1Cap(S, tab),
  });
}

/** The caption: the leader, and the best mean when another row has it; orderings only between rows that met. */
function fig1Cap(S, tab) {
  const ranked = (S[tab] ?? []).filter((r) => isNum(r.rank));
  if (!ranked.length) return "";
  const top = ranked[0];
  const bestMean = [...ranked].sort((a, b) => (b.mean ?? -1) - (a.mean ?? -1))[0];
  const bits = [html`<b>${top.name}</b> ${t("st.winsMost", "wins most head-to-heads")} (${pct(top.win_rate)}, ${wlt(top)})`];
  if (tab !== "harnesses" && bestMean && bestMean !== top) bits.push(html`<b>${bestMean.name}</b> ${t("st.bestMean", "has the best mean")} (${num(bestMean.mean)})${bestMean.t ? html` ${tf("st.butTies", "but ties {t} of its {n}", { t: bestMean.t, n: bestMean.comparisons })}` : ""}`);
  if (ranked.some((r) => r.provisional)) bits.push(html`<span class="has-def" data-tip="${defTip("provisional", t("st.provisional", "provisional"))}">${t("st.someProvisional", "ranks marked ? are provisional: those rows never met")}</span>`);
  return html`${bits.map((b, i) => html`${i ? "; " : ""}${b}`)}.`;
}

/** Who met whom: model × model, W–L–T from the row's side, or "never met". */
function whoMetWhom(S) {
  const ms = (S.models ?? []).filter((m) => isNum(m.rank) || Object.keys(S.met?.[m.key] ?? {}).length);
  if (ms.length < 2) return "";
  return html`<div class="metgrid"><div class="k">${defLabel("metGrid", t("st.metTitle", "Who met whom"))} <span class="small">— ${t("st.metSub", "W-L-T of the row against the column")}</span></div><div class="wrapx"><table class="mx"><thead><tr><th></th>${ms.map((m) => html`<th><span class="sw" style="background:${color(m.name)}"></span>${m.name}</th>`)}</tr></thead><tbody>${ms.map((a) => html`<tr><td class="mxr"><span class="sw" style="background:${color(a.name)}"></span>${a.name}</td>${ms.map((b) => {
    if (a.key === b.key) return html`<td class="mxc self"></td>`;
    const m = S.met?.[a.key]?.[b.key];
    return m ? html`<td class="mxc" data-tip="${esc(a.name)} vs ${esc(b.name)}: ${m.w} won · ${m.l} lost · ${m.t} tied">${m.w}-${m.l}-${m.t}</td>` : html`<td class="mxc never">${t("st.never", "never met")}</td>`;
  })}</tr>`)}</tbody></table></div></div>`;
}

/** A model's panel: its setups, its benchmark grid, its experiment runs, and the raw ids merged. */
function modelPanel(S, m, st) {
  const setups = (m.setups ?? []).map((k) => (S.setups ?? []).find((s) => s.key === k)).filter(Boolean);
  const table = setups.length
    ? html`<table class="bt setp"><thead><tr><th>${t("st.colHarness", "Harness")}</th><th>${t("st.agent", "Agent")}</th><th>${t("st.thinking", "Thinking")}</th>${defTh("standMean", t("st.mean", "Mean"), "num")}${defTh("winRate", t("st.winRate", "Win rate"), "num")}${defTh("wlt", "W-L-T", "num")}<th class="num">${t("word.Runs", "Runs")}</th></tr></thead><tbody>${setups.map((s) => {
        const open = st.openSetup === s.key;
        const tr = html`<tr class="rrow${open ? " open" : ""}" data-stsetup="${s.key}"><td>${s.harness}</td><td>${s.agent ?? "—"}</td><td>${s.thinking ?? t("st.defaultThinking", "default")}</td><td class="num"><b>${num(s.mean)}</b></td><td class="num">${pct(s.win_rate)}</td><td class="num">${wlt(s)}</td><td class="num small">${count(s.runs ?? 0, "run")} <span class="caret">${open ? "▾" : "▸"}</span></td></tr>`;
        return open ? html`${tr}<tr class="panelrow"><td colspan="7">${runsShort(s)}</td></tr>` : tr;
      })}</tbody></table>`
    : "";
  return html`<div class="mpanel"><div class="ph"><b>${tf("st.setupsOf", "Setups of {m}", { m: m.name })}</b> — ${t("st.setupsSub", "mean and win rate among all setups (Setups tab); click a setup for its experiment runs")}</div>${table}${benchGrid(S, m)}<div class="pk">${t("st.expRuns", "Experiment runs")}</div>${runsShort(m)}${m.raw_ids?.length ? html`<div class="pk">${t("st.rawIds", "Raw ids merged")} <span class="mono small">${m.raw_ids.join(" · ")}</span></div>` : ""}</div>`;
}

/** A setup's panel (Setups tab): its benchmark grid and experiment runs. */
function setupPanel(S, s) {
  return html`<div class="mpanel"><div class="ph"><b>${s.name}</b>${s.labels?.length ? html` <span class="small">(${t("st.labels", "labels")} ${s.labels.join(", ")})</span>` : ""}</div>${benchGrid(S, s)}<div class="pk">${t("st.expRuns", "Experiment runs")}</div>${runsShort(s)}${s.raw_ids?.length ? html`<div class="pk">${t("st.rawIds", "Raw ids merged")} <span class="mono small">${s.raw_ids.join(" · ")}</span></div>` : ""}</div>`;
}

/** The short list of a row's experiment runs: date, experiment (link), runs and its score there. */
function runsShort(r) {
  const list = r.experiment_runs ?? [];
  if (!list.length) return html`<div class="small muted">${t("st.noExpRuns", "No experiment run in this window.")}</div>`;
  return html`<ul class="xshort">${list.map((x) => html`<li><span class="small">${refDate(x.ref)}</span> ${refLink(x.ref)} <span class="small">· ${count(x.runs ?? 0, "run")} · ${isNum(x.score) ? html`<b>${num(x.score)}</b>` : t("phrase.noScoreShort", "no score")}</span></li>`)}</ul>`;
}

/** Ids not shaped area/level/name fall back to one row per area. */
const leveled = (b) => b.level && String(b.id).split("/").length === 3;

/**
 * The benchmark grid of a row: every project benchmark by area × level, with this row's score
 * coloured weak to strong; benchmarks it never ran dashed and muted; past 3 a cell shows "+N more".
 */
export function benchGrid(S, row) {
  const bms = S.benchmarks ?? [];
  if (!bms.length) return "";
  const pb = row.per_benchmark ?? {};
  const ran = bms.filter((b) => pb[b.id] && (pb[b.id].runs ?? 0) > 0).length;
  const flat = !bms.every(leveled);
  const areas = [...new Set(bms.map((b) => b.area ?? String(b.id).split("/")[0]))];
  const levels = flat ? ["all"] : [...new Set(bms.map((b) => b.level))].sort((a, b) => levelRank(a) - levelRank(b));
  const cellOf = (area, level) => bms.filter((b) => (b.area ?? String(b.id).split("/")[0]) === area && (flat || b.level === level));
  const chip = (b) => {
    const p = pb[b.id];
    const name = b.name ?? String(b.id).split("/").pop();
    if (!p || !(p.runs > 0)) return html`<a class="bgc none" href="${bmHref(b.id)}" data-tip="<b>${esc(b.id)}</b><br>${esc(row.name)} ${esc(t("st.notRunTip", "never ran it in this window"))}"><span class="n">${name}</span><span class="v">${t("st.notRun", "not run")}</span></a>`;
    const c = isNum(p.score) ? seqCell(p.score / 100) : null;
    const vs = isNum(p.w) || isNum(p.l) || isNum(p.t) ? `<br>${esc(t("st.vsOthers", "against the others there"))}: ${p.w ?? 0} won · ${p.l ?? 0} lost · ${p.t ?? 0} tied` : "";
    return html`<a class="bgc" href="${bmHref(b.id)}"${c ? html` style="background:${c.bg};color:${c.fg}"` : ""} data-tip="<b>${esc(b.id)}</b><br>${esc(row.name)}: ${isNum(p.score) ? `<b>${num(p.score)}</b>` : esc(t("phrase.noScoreShort", "no score"))} over ${esc(count(p.runs, "run"))}${vs}"><span class="n">${name}</span><span class="v">${isNum(p.score) ? num(p.score) : "—"}</span></a>`;
  };
  const cell = (area, level) => {
    const list = cellOf(area, level);
    if (!list.length) return html`<td class="bgcell empty"></td>`;
    const shown = list.slice(0, 3);
    const rest = list.slice(3);
    return html`<td class="bgcell">${shown.map(chip)}${rest.length ? html`<span class="bgmore" data-tip="${rest.map((b) => esc(b.name ?? b.id)).join("<br>")}">+${rest.length} ${t("st.more", "more")}</span>` : ""}</td>`;
  };
  return html`<div class="bgrid"><div class="pk">${defLabel("benchGrid", t("st.benchmarks", "Benchmarks"))} <span class="small">${tf("st.ranOf", "{n} of {total} run ({pct})", { n: ran, total: bms.length, pct: `${Math.round((100 * ran) / bms.length)}%` })}</span></div><table class="bgt"><thead><tr><th></th>${levels.map((l) => html`<th>${l === "all" ? "" : levelName(l)}</th>`)}</tr></thead><tbody>${areas.map((a) => html`<tr><th class="ar">${a}</th>${levels.map((l) => cell(a, l))}</tr>`)}</tbody></table></div>`;
}

/** Fig. 2: one line per row of the active tab, mean per finished experiment run in time order; `st.lines` holds the keys toggled on. */
export function fig2(S, st) {
  const tab = st.tab;
  const rows = (S[tab] ?? []).filter((r) => isNum(r.rank) || (S.season?.[tab] ?? []).some((x) => x.key === r.key && x.points?.length));
  const season = new Map((S.season?.[tab] ?? []).map((x) => [x.key, x.points ?? []]));
  const on = st.lines ?? new Set(rows.slice(0, TOP).map((r) => r.key));
  // Columns: every experiment run any row has a point in, in time order.
  const refs = new Map();
  for (const pts of season.values()) for (const p of pts) if (!refs.has(p.ref)) refs.set(p.ref, p.at);
  const cols = [...refs].sort((a, b) => Date.parse(a[1]) - Date.parse(b[1])).map(([ref]) => ref);
  const labelOf = (ref) => {
    const ts = ref.split("/")[1];
    return cols.filter((r) => shortDate(r.split("/")[1]) === shortDate(ts)).length > 1 ? stampLabel(ts) : shortDate(ts);
  };
  const lineName = (r) => r.name;
  const series = rows.filter((r) => on.has(r.key)).map((r) => {
    const by = new Map((season.get(r.key) ?? []).map((p) => [p.ref, p.mean]));
    const values = cols.map((ref) => by.get(ref) ?? null);
    return {
      label: r.name,
      color: color(r.name),
      values,
      tips: values.map((v, i) => `<b>${esc(lineName(r))}</b><br>${esc(cols[i])}: ${num(v)}`),
      titles: values.map((v, i) => `${lineName(r)} · ${cols[i]}: ${num(v)}`),
    };
  });
  const chips = html`<div class="chips stlines">${rows.map((r) => html`<button class="${on.has(r.key) ? "on" : ""}" data-stline="${r.key}" data-tip="${esc(lineName(r))}"><span class="sw" style="background:${color(r.name)}"></span>${lineName(r)}</button>`)}</div>`;
  const title = { models: t("st.fig2.models", "The season — models across experiment runs"), harnesses: t("st.fig2.harnesses", "The season — harnesses across experiment runs"), setups: t("st.fig2.setups", "The season — setups across experiment runs") }[tab];
  return fig({
    no: 2,
    title,
    sub: html`${defLabel("season", t("st.fig2.sub", "Mean score per experiment run, in time order"))} · ${t("phrase.hoverPoint", "hover a point for the model")} · ${t("st.fig2.toggle", "top 5 shown, toggle the rest")}`,
    span: 5,
    body: cols.length ? html`${chips}${slope(cols.map(labelOf), series, { width: 470, height: 260, endLabels: false })}` : empty(t("st.noSeason", "No finished experiment run with two or more subjects has a score in this window.")),
    cap: fig2Cap(S, tab),
  });
}

function fig2Cap(S, tab) {
  if (tab !== "models") return tab === "harnesses" ? t("st.fig2.harnessCap", "Only experiment runs with a same-model pair get a point.") : "";
  const ranked = (S.models ?? []).filter((m) => isNum(m.rank));
  const groups = new Set(ranked.map((m) => m.group));
  return groups.size > 1 ? html`${def("provisional")}` : "";
}

/** The Harnesses tab with no same-model pair: what it needs, instead of the figures. */
export function harnessesEmpty(S) {
  const hs = [...new Set((S.setups ?? []).map((s) => s.harness))];
  return html`<div class="stempty"><b>${t("st.noPairsTitle", "No experiment has run one model in two harnesses yet.")}</b> ${t("st.noPairsHow", "Add the same model under two harnesses (omp and claude, say) to one experiment to see this.")}<div class="small">${hs.length === 1 ? tf("st.onlyHarness", "Every scored run in this window used {h}, so there is no same-model pair to compare.", { h: hs[0] }) : t("st.noPairsWhy", "No scored run in this window has the same model in two harnesses on one benchmark.")}</div></div>`;
}
