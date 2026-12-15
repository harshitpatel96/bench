// Compare 2–4 runs (compare.html): delta strip, slope, diverging bars, regression dumbbells,
// criterion Δ matrix, full delta table. Runs join on subject label and benchmark id; deltas read
// the newest run minus the one before it. Without ?runs=, a picker.
import { api } from "../api.js";
import { divCell, divergingBars, dumbbells, matrix, slope } from "../charts.js";
import { bmHref, bmName, color, count, esc, html, isNum, num, runHref, shortDate, signed, stampLabel, swatch, tip } from "../format.js";
import { critDef, critLabel, criterionRows, details, empty, fig, header, indexReport, judgeFailedMark, progress, rubricDefs, statline } from "../parts.js";
import { defLabel, defTh } from "../glossary.js";
import { t, tf } from "../theme.js";
import { base, inHref } from "../project.js";

const REGRESSION = -3;

export async function render(main, ctx) {
  ctx.title("compare");
  const refs = (ctx.query.get("runs") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const rows = await api.results();
  if (refs.length < 2 || refs.length > 4 || ctx.query.has("pick")) return picker(main, ctx, rows, refs);
  const reports = await Promise.all(refs.map((r) => api.report(r)));
  reports.sort((a, b) => a.timestamp.localeCompare(b.timestamp) || a.experiment.localeCompare(b.experiment));
  const draw = () => ctx.patch(page(reports));
  draw();
  ctx.setRedraw(draw);
}

function picker(main, ctx, rows, refs) {
  const chosen = new Set(refs.slice(0, 4));
  const draw = () => {
    const n = chosen.size;
    ctx.patch(html`${header({ kicker: t("cmp.kicker", "Compare"), title: t("cmp.pickTitle", "Pick the runs to compare"), meta: "two to four experiment runs · subjects join on their label, benchmarks on their id · deltas read the newest run minus the one before it", takeaway: n >= 2 ? html`<b>${count(n, "run")}</b> chosen.` : html`Choose <b>${2 - n}</b> more.` })}
${rows.length ? html`<table class="bt picker" style="margin-top:22px"><thead><tr><th></th><th>Run</th><th>Started</th><th>Matrix</th>${defTh("meanScore", "Mean", "num")}<th>Subjects</th><th>Status</th></tr></thead><tbody>${rows.map((r) => {
      const p = progress(r.counts);
      return html`<tr><td><input type="checkbox" data-ref="${r.ref}"${chosen.has(r.ref) ? " checked" : ""}${!chosen.has(r.ref) && n >= 4 ? " disabled" : ""}></td><td class="nowrap"><b>${r.experiment}</b><span class="small"> /${r.timestamp}</span></td><td class="small">${stampLabel(r.timestamp)}</td><td class="small">${r.benchmarks} bm × ${r.subjects.length} subj × ${r.repeats}</td><td class="num">${num(r.mean)}</td><td class="small">${r.subjects.map((s, i) => html`${i ? " · " : ""}${s.label}`)}</td><td class="small">${r.status === "running" ? html`<span class="live"></span>live ${p.finished}/${p.total}` : r.status}${r.counts?.judge_failed ? html` · <span class="warnc">${r.counts.judge_failed} ${t("status.judge_failed", "judge failed")}</span>` : ""}</td></tr>`;
    })}</tbody></table>
<div class="savebar"><span class="small">${n > 4 ? "Four runs at most." : ""}</span><button class="btn" id="go"${n < 2 || n > 4 ? " disabled" : ""}>Compare ${n || ""} run${n === 1 ? "" : "s"}</button></div>`
      : empty(html`No experiment runs yet. <a href="${base()}/run">Run one →</a>`)}`);
  };
  draw();
  const onChange = (e) => {
    const box = e.target.closest?.("input[data-ref]");
    if (!box) return;
    if (box.checked) chosen.add(box.dataset.ref);
    else chosen.delete(box.dataset.ref);
    draw();
  };
  const onClick = (e) => {
    if (!e.target.closest?.("#go")) return;
    const ordered = rows.filter((r) => chosen.has(r.ref)).reverse().map((r) => r.ref);
    ctx.navigate(inHref(`/compare?runs=${ordered.join(",")}`));
  };
  main.addEventListener("change", onChange);
  main.addEventListener("click", onClick);
  ctx.onLeave(() => {
    main.removeEventListener("change", onChange);
    main.removeEventListener("click", onClick);
  });
}

function page(reports) {
  const n = reports.length;
  const ix = reports.map(indexReport);
  const tags = reports.map((_, i) => `R${i + 1}`);
  const sameExp = reports.every((r) => r.experiment === reports[0].experiment);
  const sameDay = new Set(reports.map((r) => shortDate(r.timestamp))).size < n;
  const when = (r) => (sameDay ? stampLabel(r.timestamp) : shortDate(r.timestamp));
  const cols = reports.map((r, i) => (sameExp ? `${tags[i]} ${when(r)}` : `${tags[i]} ${r.experiment}`));
  const L = n - 1;
  const B = n - 2;
  const last = reports[L];
  const baseRep = reports[B];

  const labels = [];
  for (const r of reports) for (const s of r.subjects) if (!labels.includes(s.label)) labels.push(s.label);
  for (const l of labels) color(l);
  const info = (l) => {
    for (let i = n - 1; i >= 0; i--) if (reports[i].subject_info?.[l]) return reports[i].subject_info[l];
    return null;
  };
  const subj = (i, l) => reports[i].subjects.find((s) => s.label === l) ?? null;
  const score = (i, l) => subj(i, l)?.score ?? null;
  const both = labels.filter((l) => isNum(score(L, l)) && isNum(score(B, l)));
  const deltas = both.map((l) => ({ l, d: score(L, l) - score(B, l) })).sort((a, b) => b.d - a.d);

  const bmIds = [];
  for (const r of reports) for (const b of r.benchmarks) if (!bmIds.includes(b.id)) bmIds.push(b.id);
  const cellScore = (i, bm, l) => ix[i].cell(bm, l)?.score ?? null;
  const cells = [];
  for (const bm of bmIds) for (const l of labels) {
    const a = cellScore(B, bm, l);
    const b = cellScore(L, bm, l);
    if (isNum(a) && isNum(b)) cells.push({ bm, l, from: a, to: b, d: b - a });
  }
  const regressions = cells.filter((c) => c.d <= REGRESSION).sort((a, b) => a.d - b.d);
  const regSubjects = [...new Set(regressions.map((c) => c.l))];

  // Header.
  const meta = html`${reports.map((r, i) => html`<a href="${base()}/e/${r.ref}"><b>${tags[i]}</b></a> ${sameExp ? "" : html`${r.experiment} `}${when(r)}${r.live ? html` <span class="live"></span>live` : ""} · `)}deltas read ${tags[L]} − ${tags[B]}${n < 4 ? html` · <a href="${base()}/compare?pick=1&runs=${reports.map((r) => r.ref).join(",")}">+ add run</a> (up to four)` : ""} · <a href="${base()}/compare?pick=1&runs=${reports.map((r) => r.ref).join(",")}">change runs</a>`;
  const bits = [];
  const up = deltas[0];
  const down = deltas.at(-1);
  if (up && up.d >= 0.5) bits.push(html`<b>${up.l}</b> ${signed(up.d)}`);
  if (down && down !== up && down.d <= -0.5) {
    const mine = regressions.filter((c) => c.l === down.l);
    bits.push(html`<b>${down.l}</b> ${signed(down.d)}${mine.length ? html` with <b>${mine.length}</b> regression${mine.length === 1 ? "" : "s"}, worst ${signed(mine[0].d, 0)} on <a class="bm" href="${bmHref(mine[0].bm)}">${bmName(mine[0].bm)}</a>` : ""}`);
  }
  const onlyIn = labels.filter((l) => !reports.every((r) => r.subjects.some((s) => s.label === l)));
  if (onlyIn.length) bits.push(html`${onlyIn.map((l, i) => html`${i ? ", " : ""}<b>${l}</b>`)} ${onlyIn.length === 1 ? "is" : "are"} not in every run`);
  const takeaway = bits.length ? html`${bits.map((b, i) => html`${i ? "; " : ""}${b}`)}.` : both.length ? html`Every shared subject is within half a point of ${tags[B]}.` : html`These runs share no scored subject, so there is nothing to subtract.`;

  const stats = statline([
    ...deltas.map(({ l, d }) => ({ k: html`${swatch(l, info(l))}${defLabel("subjectDelta", l)}`, v: signed(d), cls: d >= 3 ? "pos" : d <= REGRESSION ? "crim" : "" })),
    ...labels.filter((l) => !both.includes(l)).map((l) => ({ k: html`${swatch(l, info(l))}${l}`, v: html`<span class="muted">—</span>`, small: isNum(score(L, l)) ? `only ${tags[L]}` : isNum(score(B, l)) ? `not in ${tags[L]}` : "no score" })),
    { k: tf("stat.regressions", "Regressions ≤ {n}", { n: REGRESSION }), def: "regressions", defVars: { n: -REGRESSION }, v: regressions.length ? html`<span class="crim">${regressions.length}</span>` : "0", small: regressions.length ? (regSubjects.length === 1 ? `all ${regSubjects[0]}` : count(regSubjects.length, "subject")) : "" },
  ]);

  // Fig 1 — slope.
  const series = labels.map((l) => {
    const values = reports.map((_, i) => score(i, l));
    return { label: l, color: color(l), values, tips: values.map((v, i) => tip(l, info(l), `${esc(cols[i])}: <b>${num(v)}</b>`)), titles: values.map((v, i) => `${l} · ${cols[i]}: ${num(v)}`) };
  });
  let fig1cap = "";
  if (up) {
    const big = [...deltas].sort((a, b) => Math.abs(b.d) - Math.abs(a.d))[0];
    const mine = cells.filter((c) => c.l === big.l);
    const same = mine.filter((c) => Math.sign(c.d) === Math.sign(big.d)).length;
    fig1cap = html`The line that moves most: <b>${big.l}</b>, ${signed(big.d)} from ${tags[B]} to ${tags[L]}${mine.length && same / mine.length >= 0.8 && Math.abs(big.d) >= 3 ? html` — on ${same} of ${mine.length} benchmarks at once. When a subject shifts everywhere together, suspect its config.` : "."}`;
  }
  const fig1 = fig({ no: 1, title: t("cmp.fig1", "Mean score per run"), sub: html`${sameExp ? reports[0].experiment : "the chosen runs"}, per subject · ${t("phrase.hoverPoint", "hover a point for the model")}`, span: 7, body: slope(cols, series, { width: 640, height: 330 }), cap: fig1cap });

  // Fig 2 — diverging bars.
  const fig2 = fig({
    no: 2,
    title: tf("cmp.fig2", "The change — {a} vs {b}", { a: tags[L], b: tags[B] }),
    sub: "Mean final score, points",
    span: 5,
    body: deltas.length ? divergingBars(deltas.map(({ l, d }) => ({ label: l, value: d, color: color(l), tip: tip(l, info(l), `${tags[B]} ${num(score(B, l))} → ${tags[L]} ${num(score(L, l))} (<b>${signed(d)}</b>)`), title: `${l}: ${signed(d)}` }))) : empty("No subject has a score in both runs."),
  });

  // Fig 3 — regressions.
  const shown = regressions.slice(0, 10);
  let fig3cap = "";
  if (regressions.length) {
    const worst = regressions[0];
    const lastRuns = ix[L].runs(worst.bm, worst.l).filter((r) => isNum(r.score));
    const allBelow = lastRuns.length > 1 && lastRuns.every((r) => r.score < worst.from);
    fig3cap = html`${regSubjects.length === 1 ? html`${regressions.length === 1 ? `The one ${t("word.regression", "regression")} is` : `All ${regressions.length} are`} ${regSubjects[0]}'s` : html`${count(regressions.length, "regression")} across ${regSubjects.join(", ")}`}; the worst, ${signed(worst.d, 0)} on <b>${bmName(worst.bm)}</b>${allBelow ? `, holds in every repeat of ${tags[L]}` : ""}.${regressions.length > shown.length ? ` The ${shown.length} largest are drawn; the table below has all.` : ""}`;
  }
  const fig3 = fig({
    no: 3,
    title: t("cmp.fig3", "Every regression, before → after"),
    sub: html`Cells moving ≤ ${REGRESSION} · open ring = ${cols[B]} · filled = ${cols[L]} · names open the benchmark page`,
    span: 7,
    body: shown.length ? dumbbells(shown.map((c) => ({ name: `${bmName(c.bm)} · ${c.l}`, href: bmHref(c.bm), from: c.from, to: c.to, tip: tip(c.l, info(c.l), `${esc(bmName(c.bm))}: ${tags[B]} ${Math.round(c.from)} → ${tags[L]} ${Math.round(c.to)} (<b>${signed(c.d, 0)}</b>)`), title: `${Math.round(c.from)} → ${Math.round(c.to)}` }))) : empty(cells.length ? html`No benchmark × subject cell fell by 3 points or more from ${tags[B]} to ${tags[L]}.` : "The two runs share no scored benchmark × subject cell."),
    cap: fig3cap,
  });

  // Fig 4 — criterion Δ matrix (judge score points, 0–100).
  const critL = last.criteria ?? [];
  const critB = baseRep.criteria ?? [];
  const critRowsAll = criterionRows([...critL, ...critB]);
  const cc = (list, id, l) => list.find((c) => c.criterion === id && c.subject === l && isNum(c.mean)) ?? null;
  const defs = rubricDefs(last.rubrics, baseRep.rubrics);
  const pts = (m) => ((m - 1) / 4) * 100;
  const dvals = [];
  for (const r of critRowsAll) for (const l of labels) {
    const a = cc(critB, r.id, l);
    const b = cc(critL, r.id, l);
    if (a && b) dvals.push(pts(b.mean) - pts(a.mean));
  }
  const dom = Math.max(5, ...dvals.map(Math.abs));
  const usedCrit = critRowsAll.filter((r) => labels.some((l) => cc(critB, r.id, l) && cc(critL, r.id, l)));
  const critMx = matrix(
    labels.map((l) => html`${swatch(l, info(l))}${l}`),
    usedCrit.map((r) => ({
      head: critLabel(r, critDef(defs, r.id)),
      cells: labels.map((l) => {
        const a = cc(critB, r.id, l);
        const b = cc(critL, r.id, l);
        if (!a || !b) return null;
        const d = pts(b.mean) - pts(a.mean);
        return { value: signed(d, 0), sub: `${Math.round(pts(a.mean))}→${Math.round(pts(b.mean))}`, style: divCell(d / dom), tip: tip(l, info(l), `${esc(r.name)} (${esc(r.id)}): ${tags[B]} ${Math.round(pts(a.mean))} → ${tags[L]} ${Math.round(pts(b.mean))} (<b>${signed(d, 0)}</b>)`, critDef(defs, r.id), "click for the run"), href: b.runs[0] ? runHref(last.ref, b.runs[0]) : null };
      }),
    })),
  );
  let fig4cap = "";
  if (dvals.length) {
    const flat = [];
    for (const r of usedCrit) for (const l of labels) {
      const a = cc(critB, r.id, l);
      const b = cc(critL, r.id, l);
      if (a && b) flat.push({ r, l, d: pts(b.mean) - pts(a.mean) });
    }
    flat.sort((a, b) => a.d - b.d);
    // Only a move that rounds to a point or more is a rise or a fall.
    const lo = flat[0] && Math.round(flat[0].d) < 0 ? flat[0] : null;
    const hi = flat.at(-1) && Math.round(flat.at(-1).d) > 0 ? flat.at(-1) : null;
    const moves = [hi && html`rise: <b>${hi.l}</b> on ${hi.r.id} (${signed(hi.d, 0)})`, lo && html`fall: <b>${lo.l}</b> on ${lo.r.id} (${signed(lo.d, 0)})`].filter(Boolean);
    fig4cap = moves.length ? html`${moves.map((m, i) => html`${i ? "; largest " : "Largest "}${m}`)}.` : "No criterion moved by a point or more.";
  }
  const fig4 = fig({
    no: 4,
    title: t("cmp.fig4", "By criterion — Δ judge score"),
    sub: html`Criterion × subject matrix, ${tags[L]} − ${tags[B]}`,
    span: 5,
    id: "criteria",
    body: usedCrit.length ? html`${critMx}<div class="figcap">Δ judge score (points, 0–100), ${tags[L]} − ${tags[B]} · red is a regression</div>` : empty("No criterion was judged for the same subject in both runs."),
    cap: fig4cap,
  });

  // Collapsed full delta table.
  const full = html`<div class="wrapx"><table class="bt"><thead><tr><th>Benchmark · Δ with ${tags[B]} → ${tags[L]} scores</th>${labels.map((l) => html`<th class="num">${swatch(l, info(l))}${l}</th>`)}</tr></thead><tbody>${bmIds.map((bm) => html`<tr><td><a class="bm" href="${bmHref(bm)}">${bm}</a></td>${labels.map((l) => {
    const a = cellScore(B, bm, l);
    const b = cellScore(L, bm, l);
    const inB = ix[B].runs(bm, l).length > 0;
    const inL = ix[L].runs(bm, l).length > 0;
    if (isNum(a) && isNum(b)) {
      const d = b - a;
      const href = ix[L].runs(bm, l)[0] ? runHref(last.ref, ix[L].runs(bm, l)[0].key) : null;
      return html`<td class="num">${d <= REGRESSION ? html`<b class="neg">${signed(d, 0)} ▾</b>` : signed(d, 0)} <a class="small" href="${href}">${Math.round(a)}→${Math.round(b)}</a></td>`;
    }
    if (!inB && !inL) return html`<td class="num muted">—</td>`;
    if (!inB) return html`<td class="num small">new${isNum(b) ? html` · ${Math.round(b)}` : ""}</td>`;
    if (!inL) return html`<td class="num small">not in ${tags[L]}</td>`;
    // A cell whose runs lost every judge has no score: its marker in the score's place, not a failure cross.
    const side = (i, v) => (isNum(v) ? Math.round(v) : ix[i].runs(bm, l).some((r) => r.status === "judge_failed") ? judgeFailedMark() : "✗");
    return html`<td class="num small">${side(B, a)}→${side(L, b)}</td>`;
  })}</tr>`)}</tbody></table></div>`;

  const nWord = { 2: "two", 3: "three", 4: "four" }[n];
  return html`${header({ kicker: t("cmp.kicker", "Compare"), title: sameExp ? tf("cmp.title", "{exp} — {n} runs compared", { exp: reports[0].experiment, n: nWord }) : tf("cmp.titleMixed", "{n} runs compared", { n }), meta, takeaway })}${stats}
<div class="grid">${fig1}${fig2}${fig3}${fig4}</div>
${details("delta", t("cmp.delta", "Full delta table — benchmark × subject"), full)}`;
}
