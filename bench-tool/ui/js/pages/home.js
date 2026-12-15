// Home (experiments.html): takeaway, stat strip, latest-run leaderboard, the season slope, the record.
import { api } from "../api.js";
import { leaderboard, slope, sparkline } from "../charts.js";
import { color, count, duration, esc, hhmm, html, isNum, money, num, raw, shortDate, signed, stampDate, stampLabel, sum, swatch, tip } from "../format.js";
import { costStat, details, empty, eta, fig, header, progress, statline } from "../parts.js";
import { defTh, defTip } from "../glossary.js";
import { getRoot } from "../root.js";
import { slot, t, tf } from "../theme.js";
import { base } from "../project.js";
import { actionButtons, installActions } from "../retry.js";

const DAY = 86_400_000;
const SETTLED = ["done", "cancelled"];

export async function render(main, ctx) {
  ctx.title("experiments");
  let rows = await api.results();
  // A root with no results yet: what to do first, from its experiments, benchmarks, and README.
  const start = rows.length ? null : await Promise.all([getRoot(), api.experiments(), api.benchmarks()]).then(([root, exps, cat]) => ({ root, exps, bms: cat.benchmarks }));
  const draw = () => {
    const scored = (r) => r.subjects.some((s) => isNum(s.score));
    // A live or interrupted run holds partial scores; the board shows the latest settled run.
    const featured = rows.find((r) => scored(r) && SETTLED.includes(r.status)) ?? rows.find(scored);
    ctx.patch(rows.length ? page(rows, featured, featured?.subject_info ?? {}) : firstSteps(start));
  };
  draw();
  ctx.setRedraw(draw);
  ctx.onLeave(installActions(main, ctx));
  ctx.every(5000, async () => {
    if (!rows.some((r) => r.status === "running")) return;
    rows = await api.results();
    draw();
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

function page(rows, featured, info) {
  const kicker = t("home.kicker", "Experiments");
  const now = Date.now();
  const recent = rows.filter((r) => now - Date.parse(r.started_at) < 30 * DAY);
  const live = rows.filter((r) => r.status === "running");
  const lv = live[0];
  const lvp = lv ? progress(lv.counts) : null;
  const lvEta = lv ? eta(lv.started_at, lv.counts) : null;
  const prev = featured ? rows.find((r) => r.experiment === featured.experiment && r.timestamp < featured.timestamp && SETTLED.includes(r.status) && r.subjects.some((s) => isNum(s.score))) ?? null : null;

  const subjects = featured ? [...featured.subjects].sort((a, b) => (b.score ?? -1) - (a.score ?? -1)) : [];
  for (const s of featured?.subjects ?? []) color(s.label);
  const prevScore = (label) => prev?.subjects.find((s) => s.label === label)?.score ?? null;

  // Takeaway: leader, biggest mover since the previous run, live progress.
  const bits = [];
  const best = subjects.find((s) => isNum(s.score));
  if (best) bits.push(html`<b>${best.label}</b>${slot("hero-badge", { label: best.label, score: best.score, info: info[best.label] })} ${t("phrase.leads", "leads")} ${featured.experiment} ${t("phrase.at", "at")} <b>${num(best.score)}</b>`);
  const movers = subjects.filter((s) => isNum(s.score) && isNum(prevScore(s.label))).map((s) => ({ s, d: s.score - prevScore(s.label) }));
  movers.sort((a, b) => Math.abs(b.d) - Math.abs(a.d));
  if (movers[0] && Math.abs(movers[0].d) >= 0.05) bits.push(html`<b>${movers[0].s.label}</b> ${signed(movers[0].d)} ${t("phrase.since", "since")} ${shortDate(prev.timestamp)}`);
  if (lv) bits.push(html`${live.length === 1 ? t("phrase.oneLive", "one run is live") : `${count(live.length, "run")} ${t("phrase.areLive", "are live")}`} (${lvp.finished} of ${lvp.total})`);
  const takeaway = bits.length ? html`${bits.map((b, i) => html`${i ? "; " : ""}${b}`)}.` : html`No run has a score yet.`;

  const fMean = featured?.mean;
  const prevMean = prev?.mean;
  const stats = statline([
    { k: t("stat.runs30", "Experiment runs · 30 d"), def: "runs30", v: recent.length, small: live.length ? `(${live.length} ${t("status.live", "live")})` : "" },
    { k: t("stat.agentRuns30", "Agent runs · 30 d"), def: "agentRuns30", v: recent.reduce((a, r) => a + r.runs, 0) },
    { ...costStat(t("stat.spend30", "Spend · 30 d"), sum(recent.map((r) => r.cost_usd)) ?? 0, sum(recent.map((r) => r.subject_cost_usd)), sum(recent.map((r) => r.judge_cost_usd))), def: "spend30" },
    featured && { k: tf("stat.expMean", "{exp} mean", { exp: featured.experiment }), def: "expMean", v: num(fMean), small: isNum(fMean) && isNum(prevMean) ? `${signed(fMean - prevMean)} vs prior` : "" },
    { k: t("stat.live", "Live now"), def: "live", v: lv ? html`<span class="crim">${lvp.finished}</span>` : t("phrase.none", "none"), small: lv ? html`of ${lvp.total}${isNum(lvEta) ? html` · eta ${duration(lvEta)}` : ""}` : "" },
  ]);

  let figs = "";
  if (featured) {
    const lb = leaderboard(
      subjects.map((s) => {
        const p = prevScore(s.label);
        return {
          label: s.label,
          value: s.score,
          prev: p,
          color: color(s.label),
          tip: tip(s.label, info[s.label], `${esc(featured.experiment)} ${esc(shortDate(featured.timestamp))}: <b>${num(s.score)}</b>${isNum(p) && isNum(s.score) ? ` (${signed(s.score - p)} vs ${esc(shortDate(prev.timestamp))})` : ""}`),
          title: `${s.label}: ${num(s.score)}`,
          prevTitle: prev ? `${shortDate(prev.timestamp)}: ${num(p)}` : null,
          missing: s.runs > s.scored ? t("phrase.notScoredYet", "not scored yet") : t("phrase.noScoreShort", "no score"),
          demo: s === subjects[1] || subjects.length === 1,
        };
      }),
      { width: 700, labelW: 102, barH: 27, pitch: 44, valueRoom: 150 },
    );
    const season = rows.filter((r) => r.experiment === featured.experiment && SETTLED.includes(r.status) && r.subjects.some((s) => isNum(s.score))).reverse().slice(-6);
    const labels = [...new Set(season.flatMap((r) => r.subjects.map((s) => s.label)))];
    const cols = season.map((r) => (season.filter((o) => shortDate(o.timestamp) === shortDate(r.timestamp)).length > 1 ? stampLabel(r.timestamp) : shortDate(r.timestamp)));
    const series = labels.map((label) => {
      const values = season.map((r) => r.subjects.find((s) => s.label === label)?.score ?? null);
      return {
        label,
        color: color(label),
        values,
        tips: values.map((v, i) => tip(label, info[label], `${esc(cols[i])}: ${num(v)}`)),
        titles: values.map((v, i) => `${label} · ${cols[i]}: ${num(v)}`),
      };
    });
    const moves = series.map((s) => {
      const v = s.values.filter(isNum);
      return { label: s.label, net: v.length > 1 ? v.at(-1) - v[0] : 0, swing: v.length > 1 ? Math.max(...v) - Math.min(...v) : 0 };
    }).sort((a, b) => b.swing - a.swing);
    const top = moves[0];
    const seasonCap = season.length < 2
      ? "One run so far; the slope starts with the next one."
      : (top?.swing ?? 0) < 1
        ? "Every subject is flat within a point across these runs."
        : html`<b>${top.label}</b> moved most: a ${num(top.swing)}-point swing over ${count(season.length, "run")}, ${signed(top.net)} from first to last.`;
    figs = html`<div class="grid">
${fig({ no: 1, title: tf("home.fig1", "{exp}, {date} — final score by subject", { exp: featured.experiment, date: shortDate(featured.timestamp) }), sub: html`${t("home.fig1.sub", "Bar = latest run")}${prev ? html` · ${tf("exp.fig1.tick", "black tick = {date} run", { date: shortDate(prev.timestamp) })}` : ""} · ${t("phrase.hoverBar", "hover a bar for the model")}`, span: 7, body: lb, cap: html`${best ? html`<b>${best.label} ${num(best.score)}</b> ${subjects.length > 1 ? t("phrase.topsBoard", "tops the board") : t("phrase.onlySubject", "is the only subject")}${featured.status === "running" ? ` ${t("phrase.soFar", "so far")}` : ""}. ` : ""}<a href="${base()}/e/${featured.ref}">${t("home.openRun", "Open the run →")}</a>` })}
${fig({ no: 2, title: t("home.fig2", "The season — mean score across runs"), sub: html`${featured.experiment}, ${count(season.length, "run")}, per subject · ${t("phrase.hoverPoint", "hover a point for the model")}`, span: 5, body: slope(cols, series, { width: 470, height: 272 }), cap: seasonCap })}
</div>`;
  } else {
    figs = empty(html`No run has a score yet${lv ? html` — <a href="${base()}/e/${lv.ref}">watch the live run →</a>` : ""}.`);
  }

  return html`${header({ kicker, title: t("home.title", "Latest results"), takeaway })}${stats}${figs}
${details("record", t("home.record", "The record — every experiment run"), record(rows), true)}`;
}

function record(rows) {
  const trend = (row) => rows.filter((r) => r.experiment === row.experiment && r.timestamp <= row.timestamp && isNum(r.mean) && (r === row || SETTLED.includes(r.status))).reverse().map((r) => r.mean);
  return html`<div class="wrapx"><table class="bt"><thead><tr><th>${t("word.Run", "Run")}</th><th>Matrix</th>${defTh("meanScore", t("home.col.mean", "Mean score"))}${defTh("bestRun", t("stat.best", "Best subject"))}${defTh("cost", t("stat.cost", "Cost"), "num")}${defTh("wall", t("stat.wall", "Wall"), "num")}<th>Trend</th></tr></thead><tbody>${rows.map((r) => {
    const p = progress(r.counts);
    const best = [...r.subjects].filter((s) => isNum(s.score)).sort((a, b) => b.score - a.score)[0];
    const jf = r.counts?.judge_failed ?? 0;
    const failed = html`${p.failed ? html` <span class="small neg">${p.failed} ${t("status.failed", "failed")}</span>` : ""}${jf ? html` <span class="small warnc has-def" data-tip="${defTip("judgeFailed", t("status.judge_failed", "judge failed"))}">${jf} ${t("status.judge_failed", "judge failed")}</span>` : ""}`;
    let score;
    if (r.status === "running") score = html`<span class="small"><span class="live"></span>${t("status.live", "live")} — ${p.finished} of ${p.total}</span>`;
    else if (r.status === "interrupted") score = html`<span class="small bad">${t("status.interrupted", "interrupted")}</span><span class="small"> — ${p.finished} of ${p.total}</span>`;
    else if (isNum(r.mean)) score = html`<b style="font-size:16.5px">${num(r.mean)}</b> <span class="meanbar"><span style="width:${Math.round(Math.max(0, Math.min(100, r.mean)))}%"></span></span>${r.status === "cancelled" ? html` <span class="small">${t("status.cancelled", "cancelled")}</span>` : ""}${failed}`;
    else score = html`<span class="small">${r.status === "cancelled" ? t("status.cancelled", "cancelled") : t("phrase.noScoreShort", "no score")}</span>${failed}`;
    const wall = r.status === "running" ? html`began ${hhmm(r.started_at)}` : duration(r.wall_ms);
    const d = stampDate(r.timestamp);
    return html`<tr><td style="white-space:nowrap"><a href="${base()}/x/${r.experiment}" data-tip="${t("exp.openExperiment", "Every run of this experiment, by date")}"><b>${r.experiment}</b></a><a class="small" href="${base()}/e/${r.ref}" title="${d ? d.toString() : ""}"> /${r.timestamp}</a>${r.retryable && r.status !== "running" ? html` ${actionButtons(r.ref, ["retry"], { small: true })}` : ""}</td>
<td class="small">${r.benchmarks} bm × ${r.subjects.length} subj × ${r.repeats}</td>
<td>${score}</td>
<td style="white-space:nowrap">${best ? html`${swatch(best.label, r.subject_info?.[best.label], `best of this run: ${num(best.score)}`)}${best.label} <b>${num(best.score)}</b>` : "—"}</td>
<td class="num">${money(r.cost_usd)}</td><td class="num">${wall}</td><td>${sparkline(trend(r))}</td></tr>`;
  })}</tbody></table></div>`;
}
