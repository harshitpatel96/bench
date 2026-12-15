// Experiment run (experiment.html): stat strip, the problems banner, and the seven figures, then the
// usage figure and the Runs table (xrun.js), then the collapsed full matrix and per-subject totals.
// Polls every 5 s while the run is live.
import { api } from "../api.js";
import { dotRows, judgeAgreement, judgeLegend, leaderboard, matrix, scatter, seqCell, smallBars } from "../charts.js";
import { bmHref, bmName, color, count, credits, duration, esc, html, isNum, levelMark, levelName, levelRank, longDate, mean, money, num, runHref, shortDate, signed, sum, swatch, tip, tokens } from "../format.js";
import { SCORING_TEXT, costStat, critDef, critLabel, criterionMean, criterionRows, details, empty, fig, halfRange, header, indexReport, judgeFailedMark, pane, progress, rubricDefs, statline, tabbar, weightLabel } from "../parts.js";
import { defTh } from "../glossary.js";
import { slot, t, tf } from "../theme.js";
import { base } from "../project.js";
import { actionButtons, actionsFor, installActions } from "../retry.js";
import { installRuns, problemsBanner, runsSection, usageFig } from "../xrun.js";

export async function render(main, ctx) {
  const ref = `${ctx.params.exp}/${ctx.params.ts}`;
  ctx.title(ref);
  // Logs sizes come from their own endpoint, so the live poll of the report does not walk the folders.
  const readLogs = () => api.runLogs(ref).catch((e) => ({ error: e.message }));
  let [rep, rows, logs] = await Promise.all([api.report(ref), api.results(), readLogs()]);
  const runs = installRuns(main, ctx, {
    get: () => ({ rep, logs }),
    reloadLogs: async () => {
      logs = await readLogs();
      draw();
    },
  });
  const draw = () => ctx.patch(page(rep, rows, logs, runs.state));
  draw();
  ctx.setRedraw(draw);
  ctx.onLeave(installActions(main, ctx));
  if (rep.live) {
    ctx.every(5000, async () => {
      [rep, rows] = await Promise.all([api.report(ref), api.results()]);
      if (!rep.live) logs = await readLogs();
      draw();
    });
  }
}

/** Benchmarks in area order (as the run lists them), then level, then name. */
function orderBenchmarks(rep) {
  const areaIdx = new Map();
  for (const b of rep.benchmarks) if (!areaIdx.has(rep.areas[b.id])) areaIdx.set(rep.areas[b.id], areaIdx.size);
  return [...rep.benchmarks].sort((a, b) => areaIdx.get(rep.areas[a.id]) - areaIdx.get(rep.areas[b.id]) || levelRank(rep.levels[a.id]) - levelRank(rep.levels[b.id]) || a.id.localeCompare(b.id));
}

const FAILED = ["failed", "timeout"];

function page(rep, rows, logs, runsState) {
  const ix = indexReport(rep);
  const info = ix.info;
  const labels = rep.subjects.map((s) => s.label);
  for (const l of labels) color(l);
  const prevRow = rep.prev ? rows.find((r) => r.ref === rep.prev) : null;
  const prevScore = (label) => prevRow?.subjects.find((s) => s.label === label)?.score ?? null;
  const ranked = [...rep.subjects].sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
  const scoredSubjects = ranked.filter((s) => isNum(s.score));
  const best = scoredSubjects[0];
  const second = scoredSubjects[1];
  const prog = progress(rep.counts);
  const failures = prog.failed;
  const bms = orderBenchmarks(rep);
  const judges = rep.judges ?? [];
  const spreadMean = mean(rep.runs.map((r) => r.judge_spread));
  const prevMean = prevRow?.mean;
  const meanOfMeans = mean(rep.subjects.map((s) => s.score));
  const live = rep.live;
  const status = rep.status ?? (live ? "running" : "done");
  const suiteCost = (l) => {
    const c = sum(ix.runsAll(l).map((r) => rep.run_cost[r.key]));
    return isNum(c) ? c / ix.repeats : null;
  };
  const levels = [...new Set(bms.map((b) => rep.levels[b.id]))].sort((a, b) => levelRank(a) - levelRank(b));
  const byLevel = (level, l) => mean(bms.filter((b) => rep.levels[b.id] === level).map((b) => ix.cell(b.id, l)?.score));
  const crit = rep.criteria ?? [];
  const critCell = (id, l) => crit.find((c) => c.criterion === id && c.subject === l) ?? null;

  // Header and takeaway.
  const panel = judges.length ? html`${judges.length > 1 ? t("word.judges", "judges") : t("word.judge", "judge")} ${judges.map((j, i) => html`${i ? " + " : ""}<span data-tip="${tip(j.label, j)}">${j.label}</span>`)} <span class="blind">${t("badge.blind", "blind")}</span>${slot("panel-badge", { judges, spread: spreadMean })}` : null;
  // The product holds only for a full matrix; a test with its own subjects (or a partial run) breaks it.
  const exact = bms.length * labels.length * ix.repeats === rep.runs.length;
  const shape = exact
    ? html`${count(bms.length, "benchmark")} × ${count(labels.length, "subject")} × ${count(ix.repeats, "repeat")} = ${count(rep.runs.length, "run")}`
    : html`${count(rep.runs.length, "run")} · ${count(bms.length, "benchmark")} · ${count(labels.length, "subject")} · ${count(ix.repeats, "repeat")}`;
  const state = live ? html`<span class="live"></span><b>${t("status.live", "live")}</b> — ${prog.finished} of ${prog.total}` : status === "interrupted" ? html`<span class="bad">${t("status.interrupted", "interrupted")}</span> at ${prog.finished} of ${prog.total}` : status === "cancelled" ? html`<span class="bad">${t("status.cancelled", "cancelled")}</span>` : null;
  // Each item stays on one line; the meta line wraps between items.
  const metaItems = [state, rep.ref, html`<b>${shape}</b>`, count(failures, "failure"), panel, rep.scoring ? html`${t("word.scoring", "scoring")} ${SCORING_TEXT(rep.scoring)}` : null, rep.rerun_of ? html`${t("exp.rerunOf", "rerun of")} <a href="${base()}/e/${rep.rerun_of}">${rep.rerun_of}</a> · <a href="${base()}/compare?runs=${rep.rerun_of},${rep.ref}">${t("exp.compareOriginal", "compare with the original →")}</a>` : null, rep.retries?.length ? html`<span data-tip="${rep.retries.map((r) => `${esc(r.at)}: ${r.rerun} again · ${r.rejudged} re-judged · ${r.kept} kept${r.dropped ? ` · ${r.dropped} dropped` : ""}${r.edited ? " · edited" : ""}`).join("<br>")}">${t("exp.retried", "retried")} ×${rep.retries.length}</span>` : null, rep.prev ? html`<a href="${base()}/compare?runs=${rep.prev},${rep.ref}">${t("exp.compareLink", "compare with earlier runs →")}</a>` : null].filter((x) => x !== null);
  const meta = html`${metaItems.map((x, i) => html`${i ? " · " : ""}<span class="mi">${x}</span>`)}`;
  const bits = [];
  if (best && second) bits.push(html`<b>${best.label}</b> ${t("phrase.leadsBy", "leads by")} <b>${num(best.score - second.score)}</b> ${t("phrase.over", "over")} ${second.label}`);
  else if (best) bits.push(html`<b>${best.label}</b> ${t("phrase.scores", "scores")} <b>${num(best.score)}</b>`);
  const movers = scoredSubjects.filter((s) => isNum(prevScore(s.label))).map((s) => ({ s, d: s.score - prevScore(s.label) })).sort((a, b) => Math.abs(b.d) - Math.abs(a.d));
  if (movers[0] && Math.abs(movers[0].d) >= 0.5) bits.push(html`<b>${movers[0].s.label}</b> ${signed(movers[0].d)} ${t("phrase.since", "since")} ${shortDate(prevRow.timestamp)}`);
  if (failures) bits.push(html`${count(failures, "run")} ${t("phrase.failedNoScore", "failed without a score")}`);
  const judgeFailed = rep.counts?.judge_failed ?? 0;
  if (judgeFailed) bits.push(html`${count(judgeFailed, "run")} ${t("phrase.judgeFailedNoScore", "lost every judge, so they show their checks score only")}`);
  const takeaway = bits.length ? html`${bits.map((b, i) => html`${i ? "; " : ""}${b}`)}${live ? ` — ${t("phrase.soFar", "so far")}` : ""}.` : live ? html`${t("phrase.nothingYet", "Nothing has finished yet")}: ${prog.finished} of ${prog.total} done.` : html`${t("phrase.noScore", "No run in this experiment run has a score.")}`;

  const stats = statline([
    { k: t("stat.best", "Best subject"), def: "best", v: best ? html`${swatch(best.label, info(best.label))}${best.label}${slot("hero-badge", { label: best.label, score: best.score, info: info(best.label) })}` : "—", small: best ? num(best.score) : "" },
    { k: t("stat.mean", "Mean of means"), def: "mean", v: num(meanOfMeans), small: isNum(meanOfMeans) && isNum(prevMean) ? signed(meanOfMeans - prevMean) : "" },
    { ...costStat(t("stat.cost", "Cost"), rep.cost_usd, rep.subject_cost_usd, rep.judge_cost_usd), def: "cost", small: isNum(rep.credits) && rep.credits > 0 ? `+ ${credits(rep.credits)}` : "" },
    { k: t("stat.failures", "Failures"), def: "failures", v: failures ? html`<span class="crim">${failures}</span>` : "0", small: `of ${prog.total}` },
    { k: t("stat.spread", "Panel spread"), def: "spread", v: judges.length > 1 ? num(spreadMean) : "—", small: judges.length > 1 ? "mean |Δ|" : t("phrase.oneJudge", "one judge") },
    live ? { k: t("stat.elapsed", "Elapsed"), def: "elapsed", v: duration(Date.now() - Date.parse(rep.started_at)), small: `at parallel ${rep.parallel || 1}` } : { k: t("stat.wall", "Wall"), def: "wall", v: duration(rep.wall_ms), small: `at parallel ${rep.parallel || 1}` },
  ]);

  // Set piece: the top two, side by side (themes fill it; Broadsheet leaves it empty).
  const versus = best && second
    ? slot("versus", {
        a: { label: best.label, score: best.score, prev: prevScore(best.label), info: info(best.label), color: color(best.label), cost: suiteCost(best.label) },
        b: { label: second.label, score: second.score, prev: prevScore(second.label), info: info(second.label), color: color(second.label), cost: suiteCost(second.label) },
        headToHead: bms.reduce((acc, bm) => {
          const x = ix.cell(bm.id, best.label)?.score;
          const y = ix.cell(bm.id, second.label)?.score;
          if (isNum(x) && isNum(y)) acc[x >= y ? 0 : 1]++;
          return acc;
        }, [0, 0]),
        levels: levels.map((lv) => ({ level: lv, name: levelName(lv), a: byLevel(lv, best.label), b: byLevel(lv, second.label) })),
        bestLine: [best.label, second.label].map((l) => crit.filter((c) => c.subject === l && isNum(c.mean)).sort((p, q) => q.mean - p.mean)[0] ?? null),
        t,
      })
    : "";

  // Fig 1 — leaderboard.
  const subjectTip = (s) => tip(s.label, info(s.label), `final <b>${num(s.score)}</b> · checks ${num(s.checks)} · judge ${num(s.judge)} · ${money(sum(ix.runsAll(s.label).map((r) => rep.run_cost[r.key])))}${s.runs > s.scored ? ` · ${s.scored} of ${s.runs} scored` : ""}`);
  const fig1 = fig({
    no: 1,
    title: t("exp.fig1", "Final score by subject"),
    sub: html`${tf("exp.fig1.sub", "Bar = this run (mean of {benchmarks} × {repeats})", { benchmarks: count(bms.length, "benchmark"), repeats: count(ix.repeats, "repeat") })}${prevRow ? html` · ${tf("exp.fig1.tick", "black tick = {date} run", { date: shortDate(prevRow.timestamp) })}` : ""} · ${t("phrase.hoverBar", "hover a bar for the model")}`,
    body: leaderboard(
      ranked.map((s) => ({ label: s.label, value: s.score, prev: prevScore(s.label), color: color(s.label), tip: subjectTip(s), title: `${s.label}: ${num(s.score)}`, prevTitle: prevRow ? `${shortDate(prevRow.timestamp)}: ${num(prevScore(s.label))}` : null, missing: live ? t("phrase.noScoreYet", "no score yet") : isNum(s.checks) ? `${t("phrase.noScoreShort", "no score")} · ${t("word.checks", "checks")} ${num(s.checks)}` : t("phrase.noScoreShort", "no score"), demo: s === ranked[1] || (ranked.length === 1 && s === ranked[0]) })),
    ),
  });

  // Fig 2 — the field, dots | matrix.
  const cellTip = (bm, label) => {
    const c = ix.cell(bm.id, label);
    const runs = ix.runs(bm.id, label);
    const hr = halfRange(runs.map((r) => r.score));
    if (!c || !isNum(c.score)) return tip(label, info(label), `${esc(bmName(bm.id))}: no score (${esc(runs.map((r) => t(`status.${r.status}`, r.status)).join(", "))})${runs[0]?.error ? `<br>${esc(runs[0].error)}` : ""}`);
    return tip(label, info(label), `${esc(bmName(bm.id))}: <b>${Math.round(c.score)}</b>${isNum(hr) ? ` ±${Math.round(hr)} over ${runs.length} ${esc(t("word.repeats", "repeats"))}` : ""}${c.scored < c.runs ? ` · ${c.runs - c.scored} without a score` : ""}`);
  };
  const dots = dotRows(
    bms.map((bm) => ({
      name: bmName(bm.id),
      href: bmHref(bm.id),
      sub: `${rep.areas[bm.id]} · ${levelName(rep.levels[bm.id])}`,
      empty: live ? t("phrase.notScoredYet", "not scored yet") : t("phrase.noScoreShort", "no score"),
      dots: labels.map((l) => {
        const c = ix.cell(bm.id, l);
        return { value: c?.score ?? null, color: color(l), tip: cellTip(bm, l), title: `${l}: ${num(c?.score, 0)}` };
      }),
    })),
  );
  const legend = html`<div class="legend">${labels.map((l) => html`<span data-tip="${tip(l, info(l))}"><i style="background:${color(l)}"></i>${l}</span>`)}</div>`;
  const scoreMatrix = matrix(
    labels.map((l) => html`${swatch(l, info(l))}${l}`),
    bms.map((bm) => ({
      head: html`${levelMark(rep.levels[bm.id])}<a class="bm" href="${bmHref(bm.id)}">${bmName(bm.id)}</a>`,
      cells: labels.map((l) => {
        const runs = ix.runs(bm.id, l);
        if (!runs.length) return null;
        const c = ix.cell(bm.id, l);
        const href = runHref(rep.ref, runs[0].key);
        if (!c || !isNum(c.score)) {
          const bad = runs.some((r) => FAILED.includes(r.status));
          // Every judge failed: no score, a marker in its place; the checks score is in the tooltip.
          const jf = !bad && runs.some((r) => r.status === "judge_failed");
          return { value: bad ? "✗" : jf ? t("mark.judgeFailed", "j✗") : "·", sub: t(`status.${runs[0].status}`, runs[0].status), cls: bad ? "fail" : jf ? "jf" : "wait", tip: `${cellTip(bm, l)}${jf ? `<br>checks ${num(mean(runs.map((r) => r.checks_score)), 0)}` : ""}<br>click for the run`, href };
        }
        const hr = halfRange(runs.map((r) => r.score));
        return { value: Math.round(c.score), sub: isNum(hr) ? `±${Math.round(hr)}` : "", style: seqCell(c.score / 100), tip: `${cellTip(bm, l)}<br>click for the run`, href };
      }),
    })),
  );
  const rowMeans = bms.map((bm) => ({ bm, vals: labels.map((l) => ix.cell(bm.id, l)?.score).filter(isNum) })).filter((x) => x.vals.length);
  const hardest = [...rowMeans].sort((a, b) => mean(a.vals) - mean(b.vals))[0];
  const widest = [...rowMeans].filter((x) => x.vals.length > 1).sort((a, b) => Math.max(...b.vals) - Math.min(...b.vals) - (Math.max(...a.vals) - Math.min(...a.vals)))[0];
  const fig2 = fig({
    no: 2,
    title: t("exp.fig2", "The field, benchmark by benchmark"),
    tools: tabbar("f2", [{ id: "f2d", label: t("toggle.dots", "dots") }, { id: "f2m", label: t("toggle.matrix", "matrix") }], "f2d", "mini-toggle"),
    sub: t("exp.fig2.sub", "One row per benchmark · line spans worst to best subject · benchmark names open the benchmark page"),
    span: 7,
    body: html`${pane("f2", "f2d", "f2d", html`${legend}${dots}`)}${pane("f2", "f2m", "f2d", html`${scoreMatrix}<div class="figcap">Final score, mean of ${count(ix.repeats, "repeat")}, ± half the spread · click a cell for the run</div>`)}`,
    cap: hardest ? html`${t("phrase.hardest", "Hardest here")}: <b>${bmName(hardest.bm.id)}</b>, mean ${num(mean(hardest.vals))}${widest && widest !== hardest ? html`; ${t("phrase.widest", "widest gap")}: <b>${bmName(widest.bm.id)}</b>, ${num(Math.max(...widest.vals) - Math.min(...widest.vals))} points from worst to best` : ""}.` : "",
  });

  // Fig 3 — cost vs score.
  const points = [];
  for (const bm of bms) for (const l of labels) {
    const c = ix.cell(bm.id, l);
    const cost = mean(ix.runs(bm.id, l).map((r) => rep.run_cost[r.key]));
    if (c && isNum(c.score) && isNum(cost)) points.push({ label: l, cost, score: c.score, color: color(l), tip: tip(l, info(l), `${esc(bmName(bm.id))}: <b>${Math.round(c.score)}</b> at ${money(cost)}/run`), title: `${bm.id} · ${l}` });
  }
  let fig3cap = "";
  if (best && second && isNum(suiteCost(best.label)) && isNum(suiteCost(second.label)) && (suiteCost(best.label) > 0 || suiteCost(second.label) > 0)) {
    const d = suiteCost(best.label) - suiteCost(second.label);
    fig3cap = d >= 0 ? html`${best.label}'s lead over ${second.label} costs <b>${money(d)}</b> per suite run.` : html`${best.label} leads ${second.label} and costs <b>${money(-d)}</b> less per suite run.`;
  }
  const fig3 = fig({
    no: 3,
    title: t("exp.fig3", "What a point costs"),
    sub: t("exp.fig3.sub", "One mark per benchmark × subject · $ per run vs final score"),
    span: 5,
    body: points.some((p) => p.cost > 0) ? scatter(points) : empty(points.length ? html`Every scored run's subject reported <b>$0</b> (local or free models), so there is no cost to trade against score.${rep.judge_cost_usd > 0 ? html` The judges' spend, ${money(rep.judge_cost_usd)}, is in the stat strip above.` : ""}` : live ? "No run with a cost has finished yet." : bms.some((bm) => labels.some((l) => ix.cell(bm.id, l))) && !bms.some((bm) => labels.some((l) => isNum(ix.cell(bm.id, l)?.score))) ? "No run has a final score yet, so there is no score to trade against cost." : "No run reported a cost, so there is nothing to plot."),
    cap: fig3cap,
  });

  // Fig 4 — by difficulty.
  const multiples = levels.map((level) => {
    const rowsL = labels.map((l) => ({ label: l, value: byLevel(level, l), color: color(l), tip: tip(l, info(l), `${esc(levelName(level))}: <b>${num(byLevel(level, l))}</b>`), title: `${l}: ${num(byLevel(level, l), 0)}` })).sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
    return smallBars(levelName(level), rowsL);
  });
  let fig4cap = levels.length < 2 ? `Every benchmark in this run is ${levelName(levels[0] ?? "unlevelled")}.` : "";
  if (levels.length > 1) {
    const drops = labels.map((l) => ({ l, d: isNum(byLevel(levels[0], l)) && isNum(byLevel(levels.at(-1), l)) ? byLevel(levels.at(-1), l) - byLevel(levels[0], l) : null })).filter((x) => isNum(x.d)).sort((a, b) => a.d - b.d);
    const first = levelName(levels[0]);
    if (drops.length) fig4cap = html`${first[0].toUpperCase()}${first.slice(1)}-to-${levelName(levels.at(-1))} change: ${drops.map((x, i) => html`${i ? ", " : ""}${x.l} ${signed(x.d, 0).replace("-", "−")}`)}.`;
  }
  const fig4 = fig({ no: 4, title: t("exp.fig4", "By difficulty"), sub: t("exp.fig4.sub", "Mean final score per level"), span: 6, body: html`<div style="display:flex;gap:26px;flex-wrap:wrap">${multiples}</div>`, cap: fig4cap });

  // Fig 5 — criterion × subject.
  // Criteria no run has judged yet (their benchmarks were cancelled, or are still running) stay out of the matrix.
  const critRows = criterionRows(crit).filter((r) => crit.some((c) => c.criterion === r.id && isNum(c.mean)));
  const unjudged = criterionRows(crit).length - critRows.length;
  const judgeNames = judges.map((j) => j.label);
  // Criterion cells pool rubric lines across benchmarks; their definitions come from the rubrics.
  const defs = rubricDefs(rep.rubrics);
  const critMatrix = matrix(
    labels.map((l) => html`${swatch(l, info(l))}${l}`),
    critRows.map((r) => ({
      head: html`${critLabel(r, critDef(defs, r.id))} <span class="small">${weightLabel(r.weight)}</span>`,
      cells: labels.map((l) => {
        const c = critCell(r.id, l);
        if (!c) return null;
        if (!isNum(c.mean)) return { value: "·", sub: "", cls: "wait", tip: tip(l, info(l), `${esc(r.id)}: not judged yet`, critDef(defs, r.id)), href: c.runs[0] ? runHref(rep.ref, c.runs[0]) : null };
        const js = Object.entries(c.judges ?? {}).filter(([, v]) => isNum(v));
        const order = (k) => (judgeNames.includes(k) ? judgeNames.indexOf(k) : 99);
        js.sort((a, b) => order(a[0]) - order(b[0]));
        return {
          value: c.mean.toFixed(1),
          sub: isNum(c.spread) ? `±${(c.spread / 2).toFixed(1)}` : "",
          style: seqCell((c.mean - 1) / 4),
          tip: tip(l, info(l), `${esc(r.name)} (${esc(r.id)}): <b>${c.mean.toFixed(1)}</b>/5${isNum(c.spread) ? ` ±${(c.spread / 2).toFixed(1)}` : ""}`, js.length ? js.map(([k, v]) => `${esc(k)} ${v.toFixed(1)}`).join(" · ") : "", critDef(defs, r.id), `${esc(count(c.runs.length, "run"))} · click for the first`),
          href: c.runs[0] ? runHref(rep.ref, c.runs[0]) : null,
        };
      }),
    })),
  );
  const critMeans = critRows.map((r) => ({ r, m: criterionMean(crit, r.id) })).filter((x) => isNum(x.m)).sort((a, b) => a.m - b.m);
  const fig5 = fig({
    no: 5,
    title: t("exp.fig5", "By rubric criterion"),
    sub: html`${t("exp.fig5.sub", "Criterion × subject, pooled by criterion id across benchmarks · judge panel,")} <span class="blind">${t("badge.blind", "blind")}</span>`,
    span: 6,
    id: "criteria",
    body: critMeans.length ? html`${critMatrix}<div class="figcap">Mean judge score, 1–5 · ± half the spread across judges and runs · click a cell for its first run</div>` : empty(live ? "No judge has scored a run yet." : "No run was judged, so there is no rubric to show."),
    cap: [
      critMeans.length > 1 ? html`<b>${critMeans[0].r.id}</b> ${t("phrase.weakestLine", "is the weakest line overall")} (${critMeans[0].m.toFixed(1)}); <b>${critMeans.at(-1).r.id}</b> ${t("phrase.kindest", "the kindest")} (${critMeans.at(-1).m.toFixed(1)}).` : "",
      unjudged ? `${count(unjudged, "criterion", "criterion", "criteria")} with no judged run ${live ? "yet " : ""}are left out.` : "",
    ],
  });

  // Fig 6 — judge agreement.
  const jscore = (key, j) => rep.judge_scores?.[key]?.[j];
  const agreeRows = labels.map((l) => ({
    label: l,
    marks: judges.map((j, ji) => {
      const v = mean(ix.runsAll(l).map((r) => jscore(r.key, j.label)));
      return { judge: ji, value: v, tip: tip(l, info(l), `${esc(j.label)} (${esc([j.harness, j.model].filter(Boolean).join(" · "))}) scores it ${num(v)}`), title: `${j.label}: ${num(v)}` };
    }),
  })).filter((r) => r.marks.filter((m) => isNum(m.value)).length);
  const legendJ = judges.map((j, i) => html`${i ? " · " : ""}${judgeLegend(i)} ${j.label}`);
  const fig6 = fig({
    no: 6,
    title: t("exp.fig6", "Do the judges agree?"),
    sub: html`${legendJ} — ${t("exp.fig6.sub", "judge score per judged subject")}`,
    span: 6,
    body: judges.length < 2 ? empty(html`${t("phrase.oneJudgeCap", "One judge")}${judges[0] ? html` (<b>${judges[0].label}</b>)` : ""} — agreement needs a panel of two or more.`) : agreeRows.length ? judgeAgreement(agreeRows) : empty("No run has been judged yet."),
    cap: [
      judges.length > 1 && isNum(spreadMean) ? html`${t("phrase.panelDelta", "Panel mean |Δ|")} ${num(spreadMean)}: ${spreadMean > 5 ? t("phrase.panelWide", "fine for ranking, too wide to trust one judge on one run") : t("phrase.panelClose", "the judges agree closely")}. <span class="blind">${t("badge.blind", "blind")}</span> — identities stripped before judging.` : "",
      ...judges.filter((j) => !rep.runs.some((r) => isNum(jscore(r.key, j.label)))).map((j) => html`<b>${j.label}</b> scored no run here${rep.runs.some((r) => r.key in (rep.judge_scores ?? {}) && j.label in (rep.judge_scores[r.key] ?? {})) ? " — its judging failed" : ""}.`),
    ],
  });

  // Fig 7 — largest disagreements.
  const dis = rep.runs
    .map((r) => {
      const vs = judges.map((j) => jscore(r.key, j.label));
      const ok = vs.filter(isNum);
      return { r, vs, d: ok.length > 1 ? Math.max(...ok) - Math.min(...ok) : null };
    })
    .filter((x) => isNum(x.d))
    .sort((a, b) => b.d - a.d)
    .slice(0, 6);
  let fig7cap = "";
  if (judges.length === 2) {
    const [j0, j1] = judges.map((j) => j.label);
    const bias = labels.map((l) => ({ l, d: mean(ix.runsAll(l).map((r) => (isNum(jscore(r.key, j1)) && isNum(jscore(r.key, j0)) ? jscore(r.key, j1) - jscore(r.key, j0) : null))) })).filter((x) => isNum(x.d)).sort((a, b) => b.d - a.d);
    if (bias.length) {
      const kind = bias[0];
      const harsh = bias.at(-1);
      fig7cap = html`${j1} reads ${kind.l} ${kind.d >= 0 ? "kinder" : "harsher"} (${signed(kind.d)})${harsh !== kind ? html`, ${harsh.l} ${harsh.d >= 0 ? "kinder" : "harsher"} (${signed(harsh.d)})` : ""} than ${j0} does.`;
    }
  }
  const fig7 = fig({
    no: 7,
    title: t("exp.fig7", "Largest disagreements"),
    sub: t("exp.fig7.sub", "Judge score, 0–100 · the runs the panel split on most"),
    span: 6,
    body: dis.length
      ? html`<table class="bt"><thead><tr><th>${t("word.Run", "Run")}</th>${judges.map((j) => html`<th class="num">${j.label}</th>`)}${defTh("judgeGap", "|Δ|", "num")}</tr></thead><tbody>${dis.map(({ r, vs, d }) => html`<tr><td><a class="bm" href="${bmHref(r.benchmark)}">${bmName(r.benchmark)}</a> <span class="small">· ${swatch(r.subject, info(r.subject))}<a href="${runHref(rep.ref, r.key)}">${r.subject} · r${r.repeat}</a></span></td>${vs.map((v) => html`<td class="num">${num(v, 0)}</td>`)}<td class="num${d >= 10 ? " neg" : ""}"><b>${num(d)}</b></td></tr>`)}</tbody></table>`
      : empty(judges.length < 2 ? "A single judge cannot disagree with itself." : live ? "No run has two judge scores yet." : "No run has scores from two judges."),
    cap: dis.length ? html`${fig7cap} <a href="${runHref(rep.ref, dis[0].r.key)}">${t("phrase.openSplit", "Open the widest split →")}</a>` : "",
  });

  // Collapsed detail.
  const full = html`<div class="wrapx"><table class="bt"><thead><tr><th>${t("word.Benchmark", "Benchmark")}</th>${labels.map((l) => html`<th class="num">${swatch(l, info(l))}${l}</th>`)}</tr></thead><tbody>${bms.map((bm) => html`<tr><td><a class="bm" href="${bmHref(bm.id)}">${bm.id}</a></td>${labels.map((l) => {
    const runs = ix.runs(bm.id, l);
    if (!runs.length) return html`<td class="num muted">—</td>`;
    const c = ix.cell(bm.id, l);
    const hr = halfRange(runs.map((r) => r.score));
    const bad = runs.filter((r) => [...FAILED, "cancelled"].includes(r.status));
    return html`<td class="num"><a href="${runHref(rep.ref, runs[0].key)}" style="color:inherit">${isNum(c?.score) ? Math.round(c.score) : "—"}</a>${isNum(hr) ? html` <span class="small">±${Math.round(hr)}</span>` : ""}${bad.length ? html` <a class="small neg" href="${runHref(rep.ref, bad[0].key)}" title="${bad.map((r) => `r${r.repeat} ${r.status}`).join(", ")}">✗${bad.length > 1 ? bad.length : ""}</a>${slot("failed-badge", { runs: bad })}` : ""}${runs.some((r) => r.status === "judge_failed") ? html` ${judgeFailedMark(mean(runs.map((r) => r.checks_score)))}` : ""}</td>`;
  })}</tr>`)}</tbody></table></div>`;
  const totals = html`<div class="wrapx"><table class="bt"><thead><tr><th>${t("word.Subject", "Subject")}</th><th>Model</th>${defTh("subjFinal", "Final", "num")}${defTh("subjChecks", "Checks", "num")}${defTh("subjJudge", "Judge", "num")}${defTh("subjCost", t("stat.cost", "Cost"), "num")}${defTh("tokOut", "Tok out/run", "num")}${defTh("timePerRun", "Time/run", "num")}</tr></thead><tbody>${ranked.map((s) => {
    const runs = ix.runsAll(s.label);
    return html`<tr><td style="white-space:nowrap">${swatch(s.label, info(s.label))}<b>${s.label}</b></td><td class="small">${info(s.label)?.model ?? info(s.label)?.harness ?? "—"}</td><td class="num">${num(s.score)}</td><td class="num">${num(s.checks)}</td><td class="num">${num(s.judge)}</td><td class="num">${money(sum(runs.map((r) => rep.run_cost[r.key])))}</td><td class="num">${tokens(mean(runs.map((r) => rep.run_tokens?.[r.key]?.output)))}</td><td class="num">${duration(mean(runs.map((r) => r.duration_ms)))}</td></tr>`;
  })}</tbody></table></div>`;

  return html`${header({ kicker: tf("exp.kicker", "Experiment run", { exp: rep.experiment, date: shortDate(rep.timestamp) }), title: html`<a class="h1l" href="${base()}/x/${rep.experiment}" data-tip="${t("exp.openExperiment", "Every run of this experiment, by date")}">${tf("exp.title", "{exp} — {date}", { exp: rep.experiment, date: longDate(rep.timestamp) })}</a>`, meta, takeaway, actions: actionButtons(rep.ref, actionsFor(rep)) })}${stats}
${problemsBanner(rep)}
<div class="grid">${versus}${fig1}${fig2}${fig3}<div class="col6">${fig4}${fig6}</div><div class="col6">${fig5}${fig7}</div>${usageFig(rep)}</div>
${runsSection(rep, logs, runsState)}
${details("full", t("exp.full", "Full matrix — scores with repeat spreads"), full)}
${details("totals", t("exp.totals", "Per-subject totals — checks, judge, cost, tokens, time"), totals)}`;
}
