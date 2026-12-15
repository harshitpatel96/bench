// Home (Experiments page, docs/design/standings.md): the standings over a time window — stat
// strip, Fig. 1 ranking and Fig. 2 season under the tabs Models · Harnesses · Setups — then the
// experiment-runs list with its filters. Window, tab and list filters live in the URL.
import { api } from "../api.js";
import { color, count, duration, esc, hhmm, html, isNum, money, num, raw, stampDate, stampLabel, swatch } from "../format.js";
import { defLabel, defTh, defTip } from "../glossary.js";
import { costSplit, details, empty, fig, header, progress, statline } from "../parts.js";
import { getRoot } from "../root.js";
import { TAB, fig1, fig2, harnessesEmpty, pct, wlt } from "../standings.js";
import { t, tf } from "../theme.js";
import { base } from "../project.js";
import { actionButtons, installActions } from "../retry.js";

const DAY = 86_400_000;
const WINDOWS = { "30d": 30, "90d": 90, all: null };
const TABS = ["models", "harnesses", "setups"];
const PAGE = 25;
/** The list's status chips; each experiment run falls in exactly one besides All. */
const CHIPS = ["all", "live", "done", "judge_failed", "failed"];

/** What a row of the list is: live; failed or cancelled; judge failed (no score, its judges failed); done. */
function kind(r) {
  if (r.status === "running") return "live";
  if (r.status === "cancelled" || r.status === "interrupted") return "failed";
  if (!isNum(r.mean)) return (r.counts?.judge_failed ?? 0) > 0 ? "judge_failed" : "failed";
  return "done";
}

export async function render(main, ctx) {
  ctx.title("experiments");
  const q = ctx.query;
  const st = {
    window: q.get("window") in WINDOWS ? q.get("window") : "all",
    tab: TABS.includes(q.get("tab")) ? q.get("tab") : "models",
    all: false,
    open: null,
    openSetup: null,
    lines: new Map(), // tab → Set of keys toggled on in Fig. 2 (absent: the top 5)
    f: { status: CHIPS.includes(q.get("status")) ? q.get("status") : "all", exp: q.get("exp") ?? "", from: q.get("from") ?? "", to: q.get("to") ?? "", q: q.get("q") ?? "" },
    n: Math.max(PAGE, Number(q.get("n")) || PAGE),
  };
  let rows = await api.results();
  // A root with no results yet: what to do first, from its experiments, benchmarks, and README.
  if (!rows.length) {
    const start = await Promise.all([getRoot(), api.experiments(), api.benchmarks()]).then(([root, exps, cat]) => ({ root, exps, bms: cat.benchmarks }));
    const draw0 = () => ctx.patch(firstSteps(start));
    draw0();
    ctx.setRedraw(draw0);
    return;
  }
  let S = await api.standings(st.window);
  const draw = () => ctx.patch(page(S, rows, st));
  /** Keeps the window, the tab and the list's filters in the address, without a new history entry. */
  const keepUrl = () => {
    const u = new URL(location.href);
    const set = (k, v, dflt = "") => (v && v !== dflt ? u.searchParams.set(k, v) : u.searchParams.delete(k));
    set("window", st.window, "all");
    set("tab", st.tab, "models");
    set("status", st.f.status, "all");
    set("exp", st.f.exp);
    set("from", st.f.from);
    set("to", st.f.to);
    set("q", st.f.q);
    set("n", st.n > PAGE ? String(st.n) : "");
    history.replaceState(null, "", u);
  };
  /** Redraws only the list body, so the search box keeps its caret. */
  const drawList = () => {
    const el = main.querySelector("#rl-body");
    if (el) el.innerHTML = String(listBody(rows, st));
    const ch = main.querySelector("#rl-chips");
    if (ch) ch.innerHTML = String(listChips(rows, st));
  };
  draw();
  ctx.setRedraw(draw);
  ctx.onLeave(installActions(main, ctx));
  ctx.every(5000, async () => {
    if (!rows.some((r) => r.status === "running")) return;
    [rows, S] = await Promise.all([api.results(), api.standings(st.window)]);
    draw();
  });

  const onClick = async (e) => {
    const el = e.target.closest?.("[data-win],[data-sttab],[data-strow],[data-stsetup],[data-st],[data-stline],[data-rlchip],[data-rlmore]");
    if (!el || e.target.closest("a")) return;
    const d = el.dataset;
    if (d.win) {
      if (d.win === st.window) return;
      st.window = d.win;
      st.open = st.openSetup = null;
      keepUrl();
      S = await api.standings(st.window);
      return draw();
    }
    if (d.sttab) {
      st.tab = d.sttab;
      st.open = st.openSetup = null;
      st.all = false;
      keepUrl();
      return draw();
    }
    if (d.stsetup) {
      st.openSetup = st.openSetup === d.stsetup ? null : d.stsetup;
      return draw();
    }
    if (d.strow) {
      st.open = st.open === d.strow ? null : d.strow;
      st.openSetup = null;
      return draw();
    }
    if (d.st === "all") {
      st.all = !st.all;
      return draw();
    }
    if (d.stline) {
      const ranked = (S[st.tab] ?? []).filter((r) => isNum(r.rank)).slice(0, 5).map((r) => r.key);
      const on = st.lines.get(st.tab) ?? new Set(ranked);
      on.has(d.stline) ? on.delete(d.stline) : on.add(d.stline);
      st.lines.set(st.tab, on);
      return draw();
    }
    if (d.rlchip) {
      st.f.status = d.rlchip;
      st.n = PAGE;
      keepUrl();
      return drawList();
    }
    if (d.rlmore !== undefined) {
      st.n += PAGE;
      keepUrl();
      return drawList();
    }
  };
  const onFilter = (e) => {
    const k = e.target.dataset?.rl;
    // The search box filters as you type; its change event on blur would redraw the chips under a click.
    if (!k || (e.type === "change" && e.target.type === "search")) return;
    st.f[k] = e.target.value;
    st.n = PAGE;
    keepUrl();
    drawList();
  };
  main.addEventListener("click", onClick);
  main.addEventListener("input", onFilter);
  main.addEventListener("change", onFilter);
  ctx.onLeave(() => {
    main.removeEventListener("click", onClick);
    main.removeEventListener("input", onFilter);
    main.removeEventListener("change", onFilter);
  });
}

/** The first screen of a root with no results: open the example experiment, check it, run it, read the README. */
function firstSteps({ root, exps, bms }) {
  const results = `${root?.results ?? "experiment-runs"}/`;
  const exp = exps[0] ?? null;
  const bm = bms[0] ?? null;
  const open = exp ? html`<a href="${base()}/run?file=${encodeURIComponent(exp.file)}">${exp.name ?? exp.file}</a>` : null;
  const readme = root?.readme;
  const steps = html`<ol class="steps">
<li><b class="h">${exp ? html`Open ${open} in Run` : html`<a href="${base()}/run">Start an experiment in Run</a>`}</b>${exp ? html`<span class="mono small">${exp.file}</span> · ${exp.description || "the example experiment"} · ${count(exp.tests, "test")}. ` : "There is no experiment file yet; Run starts one from a template. "}Its sheet shows the subjects, the judges, and the tests; the source tab shows the YAML.</li>
<li><b class="h">Check it</b>Run checks the file and your selection on the server as you edit: errors show on their field and their YAML line, and Run stays off until there are none. Warnings do not hold the run. From a shell, <span class="mono">bench validate</span> proves the benchmarks${bm ? html`, such as <a class="bm" href="${base()}/b/${bm.id}">${bm.id}</a>` : ""}, against their reference solutions.</li>
<li><b class="h">Run it</b>Press Run in the Execute rail${exp ? html`, or <span class="mono">bench run ${exp.file}</span> in a shell` : ""}. Progress shows on the Run page; this page fills with the scores once the first run writes <span class="mono">${results}summary.json</span>.</li>
</ol>`;
  const name = root?.name ?? "this project";
  return html`${header({ kicker: t("home.kicker", "Experiments"), title: tf("home.startTitle", "Get started in {root}", { root: name }), meta: root ? html`<span class="mono">${root.path}</span> · ${count(exps.length, "experiment file")} · ${count(bms.length, "benchmark")} · nothing run yet` : null, takeaway: exp ? html`Nothing has run yet: <a href="${base()}/run?file=${encodeURIComponent(exp.file)}">open the example experiment and run it →</a>` : html`Nothing has run yet: <a href="${base()}/run">compose an experiment and run it →</a>` })}
<div class="grid" style="margin-top:26px">
${fig({ title: t("home.next", "What to do next"), span: readme ? 6 : 12, body: steps })}
${readme ? fig({ title: readme.title || "README.md", sub: html`<span class="mono">${name}/README.md</span>`, span: 6, body: html`<div class="what">${readme.sections.map((s) => html`<div class="blk" style="grid-column:span 2">${s.heading ? html`<span class="k">${s.heading}</span>` : ""}${raw(s.html)}</div>`)}</div>` }) : ""}
</div>`;
}


/** The window's start, or null for all time. */
function since(win) {
  const d = WINDOWS[win];
  return d ? Date.now() - d * DAY : null;
}

const winName = (w) => ({ "30d": t("st.win30", "last 30 days"), "90d": t("st.win90", "last 90 days"), all: t("st.winAll", "all time") })[w];

/** A best or worst stat: the name, its win rate, and its record under it; "provisional" when its rank is. */
function rankStat(k, def, r, note) {
  if (!r) return { k, def, v: "—", under: note ?? t("st.noRank", "none ranked yet") };
  const prov = r.provisional ? html` <span class="provm has-def" data-tip="${defTip("provisional", t("st.provisional", "provisional"))}">${t("st.provisional", "provisional")}</span>` : "";
  return { k, def, cls: "nm", v: html`<span data-tip="${esc(r.name)}">${r.name}</span>`, small: pct(r.win_rate), under: html`${wlt(r)} · ${t("st.meanWord", "mean")} ${num(r.mean)}${prov}` };
}

function page(S, rows, st) {
  const s = S.stats ?? {};
  const live = s.live_now;
  for (const m of S.models ?? []) color(m.name);
  const stats = statline([
    { k: t("st.stat.expRuns", "Experiment runs"), def: "stExpRuns", v: s.experiment_runs ?? 0, small: s.live ? `(${s.live} ${t("status.live", "live")})` : "" },
    { k: t("st.stat.agentRuns", "Agent runs"), def: "stAgentRuns", v: s.agent_runs ?? 0 },
    { k: t("st.stat.spend", "Spend"), def: "stSpend", v: money((s.spend?.subjects ?? 0) + (s.spend?.judges ?? 0)), under: costSplit(s.spend?.subjects, s.spend?.judges) },
    { k: t("st.stat.live", "Live now"), def: "live", v: live ? html`<span class="crim">${live.finished}</span>` : t("phrase.none", "none"), small: live ? `of ${live.total}` : "", under: live ? html`<a href="${base()}/e/${live.ref}">${live.ref.split("/")[0]}</a>` : "" },
    rankStat(t("st.stat.bestModel", "Best model"), "bestModel", s.best_model),
    rankStat(t("st.stat.worstModel", "Worst model"), "worstModel", s.worst_model),
    rankStat(t("st.stat.bestHarness", "Best harness"), "bestHarness", s.best_harness, s.harness_note),
    rankStat(t("st.stat.worstHarness", "Worst harness"), "worstHarness", s.worst_harness, s.harness_note),
  ]);

  // Takeaway: facts about single rows only, so no claim orders models that never met.
  const ranked = (S.models ?? []).filter((m) => isNum(m.rank));
  const top = ranked[0];
  const bestMean = [...ranked].sort((a, b) => (b.mean ?? -1) - (a.mean ?? -1))[0];
  const bits = [];
  if (top) bits.push(html`<b>${top.name}</b> ${tf("st.wins", "wins {p} of its head-to-heads", { p: pct(top.win_rate) })} (${wlt(top)})`);
  if (bestMean && bestMean !== top) bits.push(html`<b>${bestMean.name}</b> ${t("st.bestMeanAt", "has the best mean at")} ${num(bestMean.mean)}`);
  if (live) bits.push(html`${s.live === 1 ? t("phrase.oneLive", "one run is live") : `${count(s.live, "run")} ${t("phrase.areLive", "are live")}`} (${live.finished} of ${live.total})`);
  const takeaway = bits.length ? html`${bits.map((b, i) => html`${i ? "; " : ""}${b}`)}.` : html`${tf("st.noneRanked", "No model has enough head-to-heads to rank in {w} (each needs {n} benchmarks).", { w: winName(st.window), n: S.min_benchmarks ?? "—" })}`;

  const winSwitch = html`<div class="winsw">${defLabel("window", t("st.window", "Window"))}<span class="mini-toggle">${Object.keys(WINDOWS).map((w) => html`<button class="${st.window === w ? "active" : ""}" data-win="${w}">${w === "all" ? t("st.all", "all") : w.replace("d", " d")}</button>`)}</span></div>`;
  const tabs = html`<div class="tabs sttabs">${TABS.map((k) => html`<button class="${st.tab === k ? "active" : ""}" data-sttab="${k}">${TAB[k].Title()}</button>`)}<span class="tabnote">${t("st.tabNote", "The tab sets both figures")}</span></div>`;
  const view = { tab: st.tab, all: st.all, open: st.open, openSetup: st.openSetup, lines: st.lines.get(st.tab) ?? null };
  const figs = st.tab === "harnesses" && !(S.harnesses ?? []).length ? harnessesEmpty(S) : html`<div class="grid">${fig1(S, view)}${fig2(S, view)}</div>`;

  return html`${header({ kicker: html`${t("home.kicker", "Experiments")} · ${winName(st.window)}`, title: t("st.title", "The standings"), takeaway, actions: winSwitch })}<div class="ststats">${stats}</div>
${tabs}${figs}
<div class="sechead" id="runs-list">${t("st.listTitle", "Experiment runs")} <span class="small">— ${t("st.listSub", "every experiment run in the window, newest first")}</span></div>
${listBar(rows, st)}
<div id="rl-body">${listBody(rows, st)}</div>`;
}

// ---- the experiment-runs list ----

/** The rows in the window, before the list's own filters. */
const inWindow = (rows, st) => {
  const from = since(st.window);
  return from === null ? rows : rows.filter((r) => Date.parse(r.started_at) >= from);
};

function matches(r, f) {
  if (f.exp && r.experiment !== f.exp) return false;
  const day = r.timestamp.slice(0, 8);
  if (f.from && day < f.from.replaceAll("-", "")) return false;
  if (f.to && day > f.to.replaceAll("-", "")) return false;
  const q = f.q.trim().toLowerCase();
  if (q) {
    const hay = [r.ref, ...r.subjects.map((s) => s.label), ...Object.values(r.subject_info ?? {}).map((i) => i?.model ?? "")].join(" ").toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

const CHIP_LABEL = {
  all: () => t("st.chip.all", "All"),
  live: () => t("st.chip.live", "Live"),
  done: () => t("st.chip.done", "Done"),
  judge_failed: () => t("st.chip.jf", "Judge failed"),
  failed: () => t("st.chip.failed", "Failed or cancelled"),
};

function listChips(rows, st) {
  const base0 = inWindow(rows, st).filter((r) => matches(r, st.f));
  return html`${CHIPS.map((c) => html`<button class="${st.f.status === c ? "on" : ""}" data-rlchip="${c}"${c === "judge_failed" ? html` data-tip="${defTip("listJudgeFailed", CHIP_LABEL[c]())}"` : ""}>${CHIP_LABEL[c]()} <span class="n">${c === "all" ? base0.length : base0.filter((r) => kind(r) === c).length}</span></button>`)}`;
}

function listBar(rows, st) {
  const exps = [...new Set(inWindow(rows, st).map((r) => r.experiment))].sort();
  return html`<div class="runsbar rlbar"><span class="rchips" id="rl-chips">${listChips(rows, st)}</span><select data-rl="exp" aria-label="Experiment"><option value="">${t("st.allExps", "All experiments")}</option>${exps.map((x) => html`<option${st.f.exp === x ? " selected" : ""}>${x}</option>`)}</select><span class="dr">${t("st.from", "from")} <input type="date" data-rl="from" value="${st.f.from}" aria-label="From"> ${t("st.to", "to")} <input type="date" data-rl="to" value="${st.f.to}" aria-label="To"></span><input type="search" data-rl="q" value="${st.f.q}" placeholder="${t("st.searchRuns", "Search runs, subjects, models")}" spellcheck="false"></div>`;
}

function listBody(rows, st) {
  const win = inWindow(rows, st);
  const pinned = win.filter((r) => r.status === "running");
  const rest = win.filter((r) => r.status !== "running" && matches(r, st.f) && (st.f.status === "all" || kind(r) === st.f.status));
  const shown = [...pinned, ...rest.slice(0, st.n)];
  if (!shown.length) return empty(t("st.listNone", "No experiment run matches these filters."));
  const total = pinned.length + rest.length;
  return html`${record(shown)}<div class="selbar"><button class="btn ghost" data-rlmore${rest.length > st.n ? "" : " disabled"}>${t("st.showMore", "Show more")}</button><span class="small">${tf("st.shownOf", "{n} of {total} shown", { n: shown.length, total })} · ${t("st.listHint", "25 rows at a time; live rows always on top")}</span></div>`;
}

function record(rows) {
  return html`<div class="wrapx"><table class="bt rltab"><thead><tr><th>${t("st.colRun", "Experiment run")}</th><th>${t("runs.col.status", "Status")}</th><th>Matrix</th>${defTh("meanScore", t("home.col.mean", "Mean score"))}${defTh("bestRun", t("stat.best", "Best subject"))}${defTh("cost", t("st.colSpend", "Spend"), "num")}${defTh("wall", t("stat.wall", "Wall"), "num")}<th>${t("st.colStarted", "Started")}</th></tr></thead><tbody>${rows.map((r) => {
    const p = progress(r.counts);
    const best = [...r.subjects].filter((s) => isNum(s.score)).sort((a, b) => b.score - a.score)[0];
    const jf = r.counts?.judge_failed ?? 0;
    const failed = html`${p.failed ? html` <span class="small neg">${p.failed} ${t("status.failed", "failed")}</span>` : ""}${jf ? html` <span class="small warnc has-def" data-tip="${defTip("judgeFailed", t("status.judge_failed", "judge failed"))}">${jf} ${t("status.judge_failed", "judge failed")}</span>` : ""}`;
    let status;
    if (r.status === "running") status = html`<span class="small"><span class="live"></span>${t("status.live", "live")} — ${p.finished} of ${p.total}</span>`;
    else if (r.status === "interrupted") status = html`<span class="small bad">${t("status.interrupted", "interrupted")}</span><span class="small"> — ${p.finished} of ${p.total}</span>`;
    else if (isNum(r.mean)) status = html`<span class="small">${r.status === "cancelled" ? t("status.cancelled", "cancelled") : t("status.done", "done")}</span>${failed}`;
    else status = html`<span class="small">${t("phrase.noScoreShort", "no score")}${r.status === "cancelled" ? ` · ${t("status.cancelled", "cancelled")}` : ""}</span>${failed}`;
    const score = isNum(r.mean) ? html`<b style="font-size:16.5px">${num(r.mean)}</b> <span class="meanbar"><span style="width:${Math.round(Math.max(0, Math.min(100, r.mean)))}%"></span></span>` : html`<span class="muted">—</span>`;
    const wall = r.status === "running" ? html`began ${hhmm(r.started_at)}` : duration(r.wall_ms);
    const d = stampDate(r.timestamp);
    return html`<tr${r.status === "running" ? html` class="pinned"` : ""}><td class="nowrap"><a href="${base()}/x/${r.experiment}" data-tip="${t("exp.openExperiment", "Every run of this experiment, by date")}"><b>${r.experiment}</b></a><a class="small" href="${base()}/e/${r.ref}" title="${d ? d.toString() : ""}">/${r.timestamp}</a>${r.status === "running" ? html`<span class="pin">${t("st.pinned", "pinned")}</span>` : ""}${r.retryable && r.status !== "running" ? html` ${actionButtons(r.ref, ["retry"], { small: true })}` : ""}</td>
<td class="nowrap">${status}</td>
<td class="small">${r.benchmarks} bm × ${r.subjects.length} subj × ${r.repeats}</td>
<td class="nowrap">${score}</td>
<td class="nowrap">${best ? html`${swatch(best.label, r.subject_info?.[best.label], `best of this run: ${num(best.score)}`)}${best.label} <b>${num(best.score)}</b>` : html`<span class="muted">—</span>`}</td>
<td class="num">${money(r.cost_usd)}</td><td class="num">${wall}</td><td class="small nowrap">${stampLabel(r.timestamp)}</td></tr>`;
  })}</tbody></table></div>`;
}
