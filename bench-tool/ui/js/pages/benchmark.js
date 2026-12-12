// Benchmark (benchmark.html): README sections, traps, setup, checks with pass rates, the rubric
// with its 5/1 guides, the score history per subject, this benchmark's criterion × subject
// matrix, and the collapsed prompt and judge notes (judge only).
import { api } from "../api.js";
import { matrix, seqCell, slope } from "../charts.js";
import { color, count, esc, html, isNum, levelMark, levelName, mean, num, raw, runHref, shortDate, signed, stampLabel, swatch, tip } from "../format.js";
import { critDef, critLabel, criterionRows, details, empty, fig, guideParts, header, rubricDefs, statline, weightLabel } from "../parts.js";
import { defTh } from "../glossary.js";
import { t } from "../theme.js";
import { base } from "../project.js";

export async function render(main, ctx) {
  const id = `${ctx.params.area}/${ctx.params.level}/${ctx.params.id}`;
  ctx.title(id);
  const [bm, rows] = await Promise.all([api.benchmark(id), api.results()]);
  const draw = () => ctx.patch(page(bm, rows));
  draw();
  ctx.setRedraw(draw);
}

/** Plain text of server-rendered HTML. */
function textOf(htmlStr) {
  const d = document.createElement("div");
  d.innerHTML = htmlStr;
  return d.textContent.trim();
}

const SECTION_ROLE = [
  [/^what it (measures|tests)|^purpose/i, "purpose", "Purpose"],
  [/^why/i, "why", "Why it matters"],
  [/^good/i, "good", "A good result"],
  [/^bad/i, "bad", "A bad result"],
  [/^traps?/i, "traps", "The traps"],
];

function page(bm, rows) {
  const infoOf = (ref, label) => rows.find((r) => r.ref === ref)?.subject_info?.[label] ?? rows.find((r) => r.subject_info?.[label])?.subject_info?.[label] ?? null;
  const history = bm.history ?? [];
  // The latest settled (done or cancelled) run, like the server's criteria; a live or interrupted run is partial.
  const settled = history.filter((h) => ["done", "cancelled"].includes(rows.find((r) => r.ref === h.ref)?.status));
  const latest = settled.at(-1) ?? history.at(-1) ?? null;
  const labels = [];
  for (const h of history) for (const s of h.subjects) if (!labels.includes(s.label)) labels.push(s.label);
  for (const s of latest?.subjects ?? []) color(s.label);
  for (const l of labels) color(l);
  const info = (l) => infoOf(latest?.ref, l);

  // README sections by role.
  const roles = {};
  const others = [];
  for (const s of bm.readme?.sections ?? []) {
    if (!s.heading) continue;
    const hit = SECTION_ROLE.find(([re]) => re.test(s.heading));
    if (hit && !roles[hit[1]]) roles[hit[1]] = s;
    else others.push(s);
  }
  const purposeText = roles.purpose ? textOf(roles.purpose.html) : "";
  const takeaway = purposeText ? purposeText.split(/(?<=[.?!])\s/)[0] : bm.title;

  // Stats.
  const best = [...(latest?.subjects ?? [])].filter((s) => isNum(s.score)).sort((a, b) => b.score - a.score)[0];
  const runsSoFar = history.reduce((a, h) => a + h.subjects.reduce((b, s) => b + s.runs.length, 0), 0);
  const liveRows = rows.filter((r) => r.status === "running" && history.some((h) => h.ref === r.ref));
  const crit = bm.criteria ?? [];
  const critRows = criterionRows(crit);
  const critMeans = critRows.map((r) => ({ r, m: mean(crit.filter((c) => c.criterion === r.id).map((c) => c.mean)) })).filter((x) => isNum(x.m)).sort((a, b) => a.m - b.m);
  const rates = bm.checks.map((c) => ({ w: c.weight, r: bm.check_pass_rate?.[c.id] })).filter((x) => isNum(x.r));
  const wsum = rates.reduce((a, x) => a + x.w, 0);
  const passRate = wsum ? rates.reduce((a, x) => a + x.w * x.r, 0) / wsum : null;
  const defs = rubricDefs({ [bm.id]: bm.rubric ?? [] });
  const cdef = (id) => critDef(defs, id, bm.rubric?.find((c) => c.id === id)?.guide);
  const stats = statline([
    { k: t("stat.best", "Best subject"), def: "bmBest", v: best ? html`${swatch(best.label, info(best.label))}${best.label}` : "—", small: best ? num(best.score, 0) : "" },
    { k: t("bm.mean", "Mean across subjects"), def: "bmMean", v: num(mean((latest?.subjects ?? []).map((s) => s.score))), small: latest ? shortDate(latest.timestamp) : "" },
    { k: t("bm.runs", "Runs so far"), def: "bmRuns", v: runsSoFar, small: liveRows.length ? `+ ${liveRows.length} live` : "" },
    { k: t("bm.hardest", "Hardest criterion"), def: "bmHardest", v: critMeans[0] ? critLabel(critMeans[0].r, cdef(critMeans[0].r.id)) : "—", small: critMeans[0] ? `${critMeans[0].m.toFixed(1)}/5 mean` : "", style: critMeans[0] ? "font-size:19px" : "" },
    { k: t("bm.passRate", "Check pass rate"), def: "bmPassRate", v: isNum(passRate) ? `${Math.round(passRate * 100)}%` : "—", small: isNum(passRate) ? "weighted" : "" },
  ]);

  // What it tests.
  const blocks = [["purpose", "Purpose"], ["why", "Why it matters"], ["good", "A good result"], ["bad", "A bad result"]].filter(([k]) => roles[k]);
  const traps = roles.traps ? [...new DOMParser().parseFromString(roles.traps.html, "text/html").querySelectorAll("li")].map((li) => li.innerHTML) : [];
  const trapsBody = roles.traps && !traps.length ? html`<div class="trap">${raw(roles.traps.html)}</div>` : traps.map((x) => html`<div class="trap"><span>⚠</span>&nbsp; ${raw(x)}</div>`);
  const what = fig({
    title: t("bm.what", "What it tests"),
    span: 7,
    body: html`${blocks.length ? html`<div class="what" style="margin-top:10px">${blocks.map(([k, label]) => html`<div class="blk"><span class="k">${t(`bm.${k}`, label)}</span>${raw(roles[k].html)}</div>`)}</div>` : empty("The README has no What it measures / Why it matters / Good result / Bad result sections.")}
${roles.traps ? html`<div class="figtitle" style="margin-top:22px">${t("bm.traps", "The traps")}</div>${trapsBody}` : ""}
${others.map((s) => html`<div class="figtitle" style="margin-top:22px">${s.heading}</div><div class="what"><div class="blk" style="grid-column:span 2">${raw(s.html)}</div></div>`)}`,
  });

  // Setup and checks.
  const mono = (s) => html`<span class="mono">${s}</span>`;
  const setupRows = [
    ["Timeout", `${bm.timeout_sec}s per subject`],
    ["Workspace", bm.workspace?.length ? html`${bm.workspace.map((w, i) => html`${i ? html`<br>` : ""}${mono(`${w.from} → ${w.to}`)}`)}` : "—"],
    ["Setup", bm.setup?.length ? html`${bm.setup.map((s, i) => html`${i ? html`<br>` : ""}${mono(s)}`)}` : "none"],
    ["Sandbox image", bm.sandbox_image ? mono(bm.sandbox_image) : html`<span class="muted">default</span>`],
    ["Outputs", bm.outputs?.length ? html`${bm.outputs.map((o, i) => html`${i ? ", " : ""}${mono(o)}`)}` : "—"],
    ...(bm.steps?.length > 1 ? [["Steps", bm.steps.map((s) => s.role).join(" → ")]] : []),
    ...(bm.validate && bm.validate.start_must_fail === false ? [["Validate", "the untouched start may pass every check"]] : []),
  ];
  const checks = bm.checks.length
    ? html`<table class="bt" style="margin-top:8px"><thead><tr><th>Check</th>${defTh("checkWeight", "W", "num")}<th>Command</th><th class="num">Timeout</th>${defTh("checkPassRate", "Pass rate", "num")}</tr></thead><tbody>${bm.checks.map((c) => {
        const r = bm.check_pass_rate?.[c.id];
        const first = c.run.split("\n")[0];
        return html`<tr><td><b>${c.id}</b><br><span class="small">${c.name}</span></td><td class="num">${c.weight}</td><td><span class="mono" title="${c.run}">${first}${c.run.includes("\n") ? " …" : ""}</span></td><td class="num small">${c.timeout_sec}s</td><td class="num">${isNum(r) ? `${Math.round(r * 100)}%` : html`<span class="muted">—</span>`}</td></tr>`;
      })}</tbody></table>`
    : empty("No automated checks: the judge's score is the whole score.");
  const setup = fig({
    title: t("bm.setup", "Setup"),
    span: 5,
    body: html`<table class="bt" style="margin-top:8px"><tbody>${setupRows.map(([k, v]) => html`<tr><td class="small">${k}</td><td>${v}</td></tr>`)}</tbody></table>
<div class="figtitle" style="margin-top:22px">${t("bm.checks", "Checks")}</div>${checks}`,
  });

  // Fig 1 — the rubric.
  const rubric = fig({
    no: 1,
    title: t("bm.fig1", "The rubric"),
    sub: "rubric.md · the judge scores each line 1–5, weighted",
    body: bm.rubric?.length
      ? html`<table class="bt"><thead><tr><th>Criterion</th>${defTh("critWeight", "Weight", "num")}<th>What a 5 looks like</th><th>What a 1 looks like</th></tr></thead><tbody>${bm.rubric.map((c) => {
          const g = guideParts(c.guide);
          return html`<tr><td style="white-space:normal;min-width:200px;max-width:300px"><b style="white-space:nowrap">${critLabel(c, cdef(c.id))}</b><br><span class="small">${c.name}</span>${c.description ? html`<div class="small" style="margin-top:4px">${c.description}</div>` : ""}</td><td class="num">${c.weight}</td><td style="white-space:normal"><span class="small">${g.five.length ? html`<b class="pos">5</b> ${g.five.join(" ")}` : html`<span class="muted">—</span>`}</span></td><td style="white-space:normal"><span class="small">${g.one.length ? html`<b class="neg">1</b> ${g.one.join(" ")}` : html`<span class="muted">—</span>`}${g.other.length ? html`<br>${g.other.join(" ")}` : ""}</span></td></tr>`;
        })}</tbody></table>`
      : empty("This benchmark has no rubric: checks alone score it."),
  });

  // Fig 2 — score per subject across runs.
  const sameDay = new Set(history.map((h) => shortDate(h.timestamp))).size < history.length;
  const cols = history.map((h) => (sameDay ? stampLabel(h.timestamp) : shortDate(h.timestamp)));
  const series = labels.map((l) => {
    const values = history.map((h) => h.subjects.find((s) => s.label === l)?.score ?? null);
    return { label: l, color: color(l), values, tips: values.map((v, i) => tip(l, infoOf(history[i].ref, l), `${esc(history[i].ref)}: <b>${num(v, 0)}</b> on this benchmark`)), titles: values.map((v, i) => `${l} · ${cols[i]}: ${num(v)}`) };
  });
  const exps = [...new Set(history.map((h) => h.ref.split("/")[0]))];
  const moves = series.map((s) => {
    const v = s.values.filter(isNum);
    return { l: s.label, d: v.length > 1 ? v.at(-1) - v.at(-2) : null };
  }).filter((x) => isNum(x.d)).sort((a, b) => Math.abs(b.d) - Math.abs(a.d));
  const fig2 = fig({
    no: 2,
    title: t("bm.fig2", "Score per subject across experiment runs"),
    sub: html`${exps.join(", ") || "no"} ${count(history.length, "run")} · final score on this benchmark · ${t("phrase.hoverPoint", "hover a point for the model")}`,
    span: 7,
    body: history.length ? slope(cols, series, { width: 620, height: 320 }) : empty(html`No experiment run has run this benchmark yet. <a href="${base()}/run">Add it to an experiment →</a>`),
    cap: moves[0] && Math.abs(moves[0].d) >= 1 ? html`<b>${moves[0].l}</b> moved most in the last run: ${signed(moves[0].d)}.` : history.length > 1 ? "Every subject is within a point of its previous run." : "",
  });

  // Fig 3 — criterion × subject, this benchmark.
  const cellLabels = [...new Set(crit.map((c) => c.subject))];
  const critMx = matrix(
    cellLabels.map((l) => html`${swatch(l, info(l))}${l}`),
    critRows.map((r) => ({
      head: html`${critLabel(r, cdef(r.id))} <span class="small">${weightLabel(r.weight)}</span>`,
      cells: cellLabels.map((l) => {
        const c = crit.find((x) => x.criterion === r.id && x.subject === l);
        if (!c) return null;
        const href = c.runs[0] && latest ? runHref(latest.ref, c.runs[0]) : null;
        if (!isNum(c.mean)) return { value: "·", cls: "wait", tip: tip(l, info(l), `${esc(r.id)}: not judged`, cdef(r.id)), href };
        const js = Object.entries(c.judges ?? {}).filter(([, v]) => isNum(v));
        return { value: c.mean.toFixed(1), sub: isNum(c.spread) ? `±${(c.spread / 2).toFixed(1)}` : "", style: seqCell((c.mean - 1) / 4), tip: tip(l, info(l), `${esc(r.id)}: <b>${c.mean.toFixed(1)}</b>/5${isNum(c.spread) ? ` ±${(c.spread / 2).toFixed(1)}` : ""} on this benchmark`, js.map(([k, v]) => `${esc(k)} ${v.toFixed(1)}`).join(" · "), cdef(r.id), "click for the run"), href };
      }),
    })),
  );
  const fig3 = fig({
    no: 3,
    title: t("bm.fig3", "Criterion × subject — this benchmark"),
    sub: html`Judge panel, <span class="blind">${t("badge.blind", "blind")}</span>${latest ? html` · ${latest.ref.split("/")[0]} ${shortDate(latest.timestamp)}` : ""}`,
    span: 5,
    id: "criteria",
    body: critMeans.length ? html`${critMx}<div class="figcap">Mean judge score, 1–5 · ± half the spread across judges and repeats</div>` : empty("No judge has scored this benchmark yet."),
    cap: critMeans.length > 1 ? html`<b>${critMeans[0].r.id}</b> is the hardest line here (${critMeans[0].m.toFixed(1)}/5); <b>${critMeans.at(-1).r.id}</b> the easiest (${critMeans.at(-1).m.toFixed(1)}/5).` : "",
  });

  const prompts = (bm.prompts ?? []).map((p) => html`<div class="turn"><span class="who user">${p.file.split("/").pop()}</span><div class="body">${p.text.trim()}</div></div>`);
  const meta = html`<span class="mono">${bm.id}</span> · <b>${bm.title}</b>${bm.tags?.length ? html` · tags ${bm.tags.join(" · ")}` : ""}${bm.steps?.length > 1 ? html` · ${count(bm.steps.length, "step")}: ${bm.steps.map((s) => s.role).join(" → ")}` : ""}${latest ? html` · <a href="${base()}/e/${latest.ref}">in ${latest.ref.split("/")[0]} →</a>` : ""}`;
  return html`${header({ kicker: html`${t("bm.kicker", "Benchmark")} · ${bm.area} / ${levelName(bm.level)}`, title: html`${levelMark(bm.level)}${bm.id.split("/").pop()}`, meta, takeaway })}${stats}
<div class="grid">${what}${setup}${rubric}${fig2}${fig3}</div>
${details("prompt", html`${t("bm.prompt", "The prompt, as the agent sees it")}${prompts.length > 1 ? ` · ${prompts.length} steps` : ""}`, prompts.length ? prompts : empty("No prompt files."))}
${details("notes", html`${t("bm.notes", "Judge notes")} <span class="jonly">${t("badge.judgeOnly", "judge only")}</span>`, bm.judge_notes ? html`<div class="turn"><span class="who agent">judge-notes.md</span><div class="body">${bm.judge_notes.trim()}</div></div><div class="small" style="margin-top:8px">The agent under test never sees this file; it is given to the judge alone.</div>` : empty("This benchmark has no judge-notes.md."))}`;
}
