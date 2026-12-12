// Single run (run.html): stat strip, score anatomy, per-criterion judge dots, checks, the judges'
// reasons, and the work itself (transcript / diff / prompt tabs). Repeats switch in the header.
import { api } from "../api.js";
import { anatomy, dotPairs, judgeLegend } from "../charts.js";
import { bmHref, bmName, color, count, duration, esc, html, isNum, isoLocal, money, num, runHref, sum, swatch, tip, tokens } from "../format.js";
import { costStat, critDef, critLabel, critTip, details, empty, fig, header, pane, rubricDefs, statline, tabbar } from "../parts.js";
import { defTh } from "../glossary.js";
import { slot, t } from "../theme.js";
import { apiBase, base } from "../project.js";

const ORDINAL = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];

export async function render(main, ctx) {
  const { exp, ts, key } = ctx.params;
  const ref = `${exp}/${ts}`;
  ctx.title(`${key}`);
  const load = async () => {
    const [rec, rep] = await Promise.all([api.run(ref, key), api.report(ref)]);
    const names = new Set(rec.files.map((f) => f.name));
    const get = (name) => (names.has(name) ? api.file(ref, key, name).catch(() => null) : Promise.resolve(null));
    const [bm, transcript, diff, prompt, final, ...logs] = await Promise.all([
      api.benchmark(rec.benchmark).catch(() => null),
      get("transcript.md"),
      get("diff.patch"),
      get("prompt.md"),
      get("final.md"),
      ...rec.checks.map((c) => get(`checks/${c.id}.log`)),
    ]);
    return { rec, rep, bm, transcript, diff, prompt, final, logs };
  };
  let data = await load();
  const draw = () => ctx.patch(page(ref, data));
  draw();
  ctx.setRedraw(draw);
  if (["running", "queued"].includes(data.rec.status)) {
    ctx.every(5000, async () => {
      data = await load();
      draw();
    });
  }
}

/** The most telling line of a check's log: a test-runner summary, else the last line. */
function logSummary(text) {
  if (!text) return "";
  const lines = text.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("$ "));
  const hit = [...lines].reverse().find((l) => /\b(passed|failed|errors?|Ran \d+ tests?|OK|FAILED|no issues|Found \d+)\b/.test(l));
  const pick = hit ?? lines.at(-1) ?? "";
  const ran = lines.find((l) => /^Ran \d+ tests?/.test(l));
  return (ran && pick !== ran ? `${ran} · ${pick}` : pick).slice(0, 180);
}

/** transcript.md → turns: { who: "agent"|"tool"|"step", text }. */
export function parseTranscript(text) {
  const turns = [];
  let cur = null;
  const push = (who) => {
    cur = { who, lines: [] };
    turns.push(cur);
  };
  for (const line of text.split("\n")) {
    if (/^# /.test(line)) {
      push("step");
      cur.lines.push(line.slice(2));
      cur = null;
    } else if (line.startsWith("→ ") || line.startsWith("← ")) {
      if (!cur || cur.who !== "tool") push("tool");
      cur.lines.push(line);
    } else if (line.startsWith("· thinking")) {
      if (cur?.who === "agent") cur = null;
    } else if (line.trim() === "" && (!cur || cur.who === "tool")) {
      // A blank line between tool calls keeps the block; leading blanks are dropped.
    } else {
      if (!cur || cur.who !== "agent") push("agent");
      cur.lines.push(line);
    }
  }
  return turns.map((t) => ({ who: t.who, text: t.lines.join("\n").trim() })).filter((t) => t.text);
}

/** diff.patch → files with hunks of numbered lines. */
export function parseDiff(text) {
  const files = [];
  let f = null;
  let oldN = 0;
  let newN = 0;
  for (const line of text.split("\n")) {
    if (line.startsWith("diff --git ")) {
      const m = /^diff --git a\/(.*) b\/(.*)$/.exec(line);
      f = { path: m ? m[2] : line.slice(11), from: m ? m[1] : null, note: "", adds: 0, dels: 0, rows: [] };
      files.push(f);
      continue;
    }
    if (!f) continue;
    if (/^(index |similarity |old mode |new mode )/.test(line)) continue;
    if (line.startsWith("new file")) f.note = "new file";
    else if (line.startsWith("deleted file")) f.note = "deleted";
    else if (line.startsWith("rename from")) f.note = `renamed from ${line.slice(12)}`;
    else if (line.startsWith("rename to") || line.startsWith("--- ") || line.startsWith("+++ ")) continue;
    else if (line.startsWith("Binary files")) f.rows.push({ kind: "hunk", text: "binary file changed" });
    else if (line.startsWith("@@")) {
      const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line);
      oldN = m ? Number(m[1]) : 0;
      newN = m ? Number(m[2]) : 0;
      f.rows.push({ kind: "hunk", text: line });
    } else if (line.startsWith("+")) {
      f.adds++;
      f.rows.push({ kind: "add", o: "", n: newN++, text: line.slice(1) });
    } else if (line.startsWith("-")) {
      f.dels++;
      f.rows.push({ kind: "del", o: oldN++, n: "", text: line.slice(1) });
    } else if (line.startsWith("\\")) f.rows.push({ kind: "hunk", text: line });
    else if (f.rows.length) f.rows.push({ kind: "ctx", o: oldN++, n: newN++, text: line.slice(1) });
  }
  // A trailing empty context line comes from the final newline of the patch.
  for (const x of files) while (x.rows.length && x.rows.at(-1).kind === "ctx" && x.rows.at(-1).text === "") x.rows.pop();
  return files;
}

const MAX_TURNS = 400;
const MAX_DIFF_ROWS = 4000;

function transcriptView(text, prompt) {
  if (text === null) return empty("This run has no transcript.md.");
  const turns = parseTranscript(text);
  const shown = turns.slice(0, MAX_TURNS);
  return html`${prompt ? html`<div class="turn"><span class="who user">user</span><div class="body">${prompt.trim()}</div></div>` : ""}${shown.map((t) =>
    t.who === "step"
      ? html`<div class="turn"><span class="who">step</span><div class="body"><b>${t.text}</b></div></div>`
      : html`<div class="turn"><span class="who ${t.who}">${t.who}</span><div class="body${t.who === "tool" ? " mono" : ""}">${t.text}</div></div>`,
  )}${turns.length > shown.length ? html`<div class="small" style="margin-top:10px">${turns.length - shown.length} more turns in transcript.md.</div>` : ""}`;
}

function diffView(files) {
  if (!files) return empty("This run has no diff.patch.");
  if (!files.length) return empty("The agent changed no files.");
  let budget = MAX_DIFF_ROWS;
  return html`${files.map((f) => {
    const rows = f.rows.slice(0, Math.max(0, budget));
    budget -= rows.length;
    return html`<div class="dfile"><div class="dh"><b>${f.path}</b>${f.note ? html`<span class="small">${f.note}</span>` : ""}<span class="n"><span class="pos">+${f.adds}</span> <span class="neg">−${f.dels}</span></span></div>${rows.length
      ? html`<table class="dtab"><tbody>${rows.map((r) =>
          r.kind === "hunk"
            ? html`<tr class="hunk"><td colspan="4">${r.text}</td></tr>`
            : html`<tr class="${r.kind}"><td class="ln">${r.o}</td><td class="ln">${r.n}</td><td class="mk">${r.kind === "add" ? "+" : r.kind === "del" ? "−" : ""}</td><td>${r.text}</td></tr>`,
        )}</tbody></table>${rows.length < f.rows.length ? html`<div class="small" style="padding:6px 12px">${f.rows.length - rows.length} more lines in diff.patch.</div>` : ""}`
      : html`<div class="small" style="padding:6px 12px">${f.rows.length ? `${f.rows.length} lines not drawn; see diff.patch.` : "no content change"}</div>`}</div>`;
  })}`;
}

function page(ref, d) {
  const { rec, rep, bm, transcript, diff, prompt, final, logs } = d;
  const label = rec.subject;
  for (const s of rep.subjects) color(s.label);
  const info = rec.subject_info ?? rep.subject_info?.[label] ?? null;
  const judgesMeta = new Map((rep.judges ?? []).map((j) => [j.label, j]));
  const jd = rec.judge_details ?? [];
  const sibs = [rec.key, ...(rec.siblings ?? [])].map((k) => ({ k, r: Number(/\/r(\d+)$/.exec(k)?.[1] ?? 0) })).sort((a, b) => a.r - b.r);
  const failed = ["failed", "timeout", "cancelled"].includes(rec.status);
  const running = ["running", "queued"].includes(rec.status);

  const switches = sibs.length > 1 ? html`<span class="rsw">${sibs.map((s) => (s.k === rec.key ? html`<b>r${s.r}</b>` : html`<a href="${runHref(ref, s.k)}">r${s.r}</a>`))}</span>` : "";
  const title = html`<a class="h1l" href="${bmHref(rec.benchmark)}">${bmName(rec.benchmark)}</a> — ${label}, ${ORDINAL[rec.repeat - 1] ?? `#${rec.repeat}`} ${t("word.repeat", "repeat")}${switches}${failed ? slot("failed-badge", { runs: [rec] }) : ""}`;
  const meta = html`runs/${rec.key} · ${t("word.benchmark", "benchmark")} <a class="bm" href="${bmHref(rec.benchmark)}">${rec.benchmark}</a> · started ${isoLocal(rec.started_at)} · status <b class="${failed ? "bad" : ""}">${t(`status.${rec.status}`, rec.status)}</b>${rec.attempts > 1 ? html` · ${count(rec.attempts, "attempt")}${rec.retried?.length ? html` (retried: ${rec.retried.join("; ")})` : ""}` : ""} · sandbox ${rec.sandbox}${rec.work_dir ? html` · work folder <span class="mono">${rec.work_dir}</span>` : ""}`;

  // Takeaway.
  let takeaway;
  if (running) takeaway = html`The run is ${rec.status}${rec.started_at ? html`, started ${isoLocal(rec.started_at)}` : ""}; scores appear when its checks and judges finish.`;
  else if (failed) takeaway = html`The run ${rec.status === "timeout" ? "timed out" : rec.status} without a score${rec.error ? html`: <span class="mono">${rec.error}</span>` : ""}.`;
  else {
    const low = [];
    for (const c of jd[0]?.criteria ?? []) {
      const scores = jd.map((j) => j.criteria.find((x) => x.id === c.id)?.score).filter(isNum);
      if (scores.length && Math.max(...scores) <= 2) low.push({ c, scores });
    }
    const gap = isNum(rec.checks_score) && isNum(rec.judge_score) ? rec.checks_score - rec.judge_score : null;
    const lead = gap !== null && gap >= 20 ? html`Checks pass but the judges score it ${Math.round(gap)} points lower` : gap !== null && gap <= -20 ? html`The judges like it more than the checks do (${Math.round(-gap)} points)` : null;
    const lowText = low.length ? html`${jd.length > 1 ? "every judge scores" : "the judge scores"} ${low.slice(0, 2).map((x, i) => html`${i ? " and " : ""}${x.c.id} <b>${Math.max(...x.scores)}/5</b>${jd.length > 1 && Math.min(...x.scores) !== Math.max(...x.scores) ? ` or less` : ""}`)}` : null;
    const parts = [lead, lowText].filter(Boolean);
    takeaway = html`${parts.length ? html`${parts.map((p, i) => html`${i ? "; " : ""}${p}`)} — ` : ""}checks <b>${num(rec.checks_score, 0)}</b>, judge <b>${num(rec.judge_score)}</b>, final <b>${num(rec.score)}</b>.`;
  }

  const judgeCost = sum((rec.judges ?? []).map((j) => j.cost_usd));
  const stats = statline([
    { k: t("run.final", "Final score"), def: "final", v: failed ? html`<span class="crim">✗</span>` : num(rec.score), small: failed ? t(`status.${rec.status}`, rec.status) : "" },
    { k: "Checks", def: "checks", v: num(rec.checks_score, 0), small: rec.checks.length ? "weighted pass" : "none" },
    { k: jd.length > 1 ? t("stat.panel", "Judge panel") : t("word.Judge", "Judge"), def: "judge", v: num(rec.judge_score), small: isNum(rec.judge_spread) ? `± ${num(rec.judge_spread / 2)}` : "" },
    { k: t("run.duration", "Duration"), def: "duration", v: duration(rec.duration_ms) },
    { ...costStat(t("stat.cost", "Cost"), isNum(rec.cost_usd) || isNum(judgeCost) ? (rec.cost_usd ?? 0) + (judgeCost ?? 0) : null, rec.cost_usd, judgeCost, t("word.subject", "subject")), def: "runCost" },
    { k: t("run.tokens", "Tokens"), def: "tokens", v: html`${tokens(rec.input_tokens)}<small> in · </small>${tokens(rec.output_tokens)}<small> out</small>` },
  ]);

  // Fig 1 — score anatomy.
  const sc = rec.scoring ?? rep.scoring ?? derivedScoring(rec);
  const wc = sc.checks / (sc.checks + sc.judge || 1);
  const frac = (x) => ({ 0.5: "½", 0.25: "¼", 0.75: "¾" })[Math.round(x * 100) / 100] ?? x.toFixed(2);
  const sibRuns = (rec.siblings ?? []).map((k) => rep.runs.find((r) => r.key === k)).filter((r) => r && isNum(r.score));
  const ticks = [...sibRuns.map((r) => ({ value: r.score, label: `r${r.repeat} ${num(r.score)}` })), ...(isNum(rec.cell_mean) && sibRuns.length ? [{ value: rec.cell_mean, label: `cell mean ${num(rec.cell_mean)}` }] : [])];
  const gap = isNum(rec.checks_score) && isNum(rec.judge_score) ? Math.abs(rec.checks_score - rec.judge_score) : null;
  const fig1 = fig({
    no: 1,
    title: html`${t("run.fig1", "How the score is built")}: ${num(rec.score)}`,
    sub: html`${frac(wc)} × checks ${num(rec.checks_score)} + ${frac(1 - wc)} × judge ${num(rec.judge_score)}${ticks.length ? " · red ticks: the other repeats and the cell mean" : ""}`,
    span: 6,
    body: isNum(rec.score)
      ? anatomy({ checks: rec.checks_score, judge: rec.judge_score, wc: sc.checks, wj: sc.judge, final: rec.score, tip: tip(label, info, `checks ${num(rec.checks_score)} × ${frac(wc)} + judge ${num(rec.judge_score)} × ${frac(1 - wc)} = ${num(rec.score)}`) }, ticks)
      : empty(running ? "Not scored yet." : `No final score: the run ${rec.status === "timeout" ? "timed out" : rec.status}.`),
    cap: gap !== null ? (gap >= 20 ? html`The ${Math.round(gap)}-point gap between checks and judge is the finding: ${rec.checks_score > rec.judge_score ? "the behaviour passes, the judges doubt the work" : "the judges like the work, the checks do not pass"}.` : `Checks and judge agree within ${Math.round(gap)} points.`) : "",
  });

  // Fig 2 — judges per criterion.
  const legend = jd.map((j, i) => html`${i ? " · " : ""}${judgeLegend(i)} ${j.label}`);
  const crits = jd[0]?.criteria ?? [];
  // Definitions: the run's rubric lines, then the benchmark's (with guides for lines without one).
  const defs = rubricDefs({ [rec.benchmark]: [...jd.flatMap((j) => j.criteria), ...(bm?.rubric ?? [])] });
  const cdef = (c) => critDef(defs, c.id, bm?.rubric?.find((x) => x.id === c.id)?.guide);
  const judgeTip = (j, extra) => `<b>${esc(j.label)}</b> — ${esc([j.harness, j.model ?? judgesMeta.get(j.label)?.model].filter(Boolean).join(" · "))}<br>${extra}`;
  const pairRows = crits.map((c) => ({ name: c.id, weight: c.weight, def: !!cdef(c), tip: critTip(c, cdef(c)), marks: jd.map((j, ji) => {
    const s = j.criteria.find((x) => x.id === c.id)?.score ?? null;
    return { judge: ji, score: s, tip: [judgeTip(j, `${esc(c.id)}: ${num(s, 0)}/5`), cdef(c)].filter(Boolean).join("<br>"), title: `${j.label}: ${num(s, 0)}/5` };
  }) }));
  // Judges with no criterion score (their judging failed) are named, not silently dropped.
  const silent = jd.filter((j) => !j.criteria.some((c) => isNum(c.score)));
  const judgeError = (label) => rec.judges?.find((j) => j.label === label)?.error ?? null;
  let fig2cap = silent.length && jd.length > 1 ? html`${silent.map((j, i) => html`${i ? ", " : ""}<b>${j.label}</b>`)} gave no scores${silent.length === 1 && judgeError(silent[0].label) ? html`: <span class="mono">${judgeError(silent[0].label).split("\n")[0].slice(0, 140)}</span>` : ""}.` : "";
  if (jd.length - silent.length > 1 && crits.length) {
    const splits = crits.map((c) => ({ c, s: jd.map((j) => j.criteria.find((x) => x.id === c.id)?.score).filter(isNum) })).filter((x) => x.s.length > 1).map((x) => ({ ...x, d: Math.max(...x.s) - Math.min(...x.s) })).sort((a, b) => b.d - a.d);
    fig2cap = html`${fig2cap} ${splits[0]?.d ? html`They split most on <b>${splits[0].c.id}</b>: ${splits[0].s.join(" vs ")}.` : "The judges agree on every line."}`;
  }
  const fig2 = fig({
    no: 2,
    title: t("run.fig2", "The judges, criterion by criterion"),
    sub: html`${legend}${jd.length ? " — " : ""}rubric scores, 1–5 <span class="blind">${t("badge.blind", "blind")}</span>${slot("panel-badge", { judges: jd, spread: rec.judge_spread })} · hover a dot for the judge model`,
    span: 6,
    body: crits.length ? dotPairs(pairRows) : empty(running ? "Not judged yet." : "No judge scored this run."),
    cap: fig2cap,
  });

  // Fig 3 — checks.
  const checkDef = (id) => bm?.checks?.find((c) => c.id === id) ?? null;
  const fig3 = fig({
    no: 3,
    title: html`${t("run.fig3", "Checks — weighted pass share")} → ${num(rec.checks_score, 0)}/100`,
    span: 6,
    body: rec.checks.length
      ? html`<table class="bt"><thead><tr><th>Check</th><th>Result</th><th class="num">Time</th><th>Output</th></tr></thead><tbody>${rec.checks.map((c, i) => html`<tr><td><b>${c.id}</b> <span class="small">w${c.weight}</span>${checkDef(c.id) ? html`<br><span class="small mono" title="${checkDef(c.id).run}">${checkDef(c.id).run.split("\n")[0]}${checkDef(c.id).run.trim().includes("\n") ? " …" : ""}</span>` : ""}</td><td class="nowrap">${c.passed ? html`<span class="ok">✓ pass</span>` : html`<span class="bad">✗ fail</span>`}${!c.passed && isNum(c.exit_code) ? html` <span class="small">exit ${c.exit_code}</span>` : ""}</td><td class="num small">${(c.duration_ms / 1000).toFixed(1)}s</td><td class="small" style="white-space:normal">${logSummary(logs[i])}${logs[i] ? html` · <a href="${apiBase()}/results/${ref}/file?key=${encodeURIComponent(rec.key)}&name=${encodeURIComponent(`checks/${c.id}.log`)}" target="_blank">log</a>` : ""}</td></tr>`)}</tbody></table>`
      : empty(running ? "Checks run after the agent finishes." : failed ? "No checks ran: the agent did not finish." : "This benchmark has no checks."),
    cap: rec.checks.some((c) => !c.passed) ? html`Failing: ${rec.checks.filter((c) => !c.passed).map((c, i) => html`${i ? ", " : ""}<b>${c.id}</b> (weight ${c.weight})`)}.` : rec.checks.length ? "Every check passes." : "",
  });

  // Fig 4 — what the judges wrote.
  const fig4 = fig({
    no: 4,
    title: t("run.fig4", "What the judges wrote"),
    sub: jd.length ? html`${jd.length > 1 ? "Panel mean" : "Judge score"} ${num(rec.judge_score)}${isNum(rec.judge_spread) ? html` · spread ±${num(rec.judge_spread / 2)}` : ""}` : "",
    span: 6,
    body: jd.length
      ? html`<table class="bt"><thead><tr><th>Criterion</th>${jd.map((j) => html`<th data-tip="${judgeTip(j, `judge score ${num(j.score)}`)}">${j.label} → ${num(j.score)}</th>`)}</tr></thead><tbody>${crits.map((c) => html`<tr><td style="white-space:nowrap"><b>${critLabel(c, cdef(c))}</b> <span class="small">w${c.weight}</span></td>${jd.map((j) => {
          const x = j.criteria.find((y) => y.id === c.id);
          return html`<td style="white-space:normal">${isNum(x?.score) ? html`<b>${x.score}/5</b> ` : html`<span class="muted">—</span> `}<span class="small">${x?.rationale ?? ""}</span></td>`;
        })}</tr>`)}<tr><td><b>summary</b></td>${jd.map((j) => html`<td style="white-space:normal"><span class="small">${j.summary || (judgeError(j.label) ? html`<span class="neg">failed:</span> ${judgeError(j.label).split("\n")[0].slice(0, 200)}` : "—")}</span></td>`)}</tr></tbody></table>`
      : empty(running ? "The judges have not read this run yet." : "No judge wrote about this run."),
  });

  // § The work itself.
  const turns = transcript === null ? [] : parseTranscript(transcript);
  const files = diff === null ? null : parseDiff(diff);
  const adds = files?.reduce((a, f) => a + f.adds, 0) ?? 0;
  const dels = files?.reduce((a, f) => a + f.dels, 0) ?? 0;
  const tabItems = [
    { id: "p1", label: `${t("run.tab.transcript", "Transcript")} · ${count(turns.length + (prompt ? 1 : 0), "turn")}` },
    { id: "p2", label: files ? `${t("run.tab.diff", "Diff")} · ${count(files.length, "file")} +${adds} −${dels}` : t("run.tab.diff", "Diff") },
    { id: "p3", label: "Prompt" },
    ...(final ? [{ id: "p4", label: "Final message" }] : []),
    { id: "p5", label: `Files · ${rec.files.length}` },
  ];
  const fileList = html`<table class="bt"><thead><tr><th>File</th><th class="num">Bytes</th></tr></thead><tbody>${rec.files.map((f) => html`<tr><td class="mono"><a href="${apiBase()}/results/${ref}/file?key=${encodeURIComponent(rec.key)}&name=${encodeURIComponent(f.name)}" target="_blank">${f.name}</a></td><td class="num small">${f.bytes.toLocaleString()}</td></tr>`)}</tbody></table>`;
  const work = html`<div class="fig" style="margin-top:34px"><div class="figtitle"><span class="fno">§</span>${t("run.work", "The work itself")}</div>
${tabbar("m", tabItems, "p1", "tabs")}
${pane("m", "p1", "p1", html`${transcriptView(transcript, prompt)}<div class="small" style="margin-top:10px">Full text in <span class="mono">transcript.md</span>; raw turns in <span class="mono">raw.jsonl</span>.</div>`)}
${pane("m", "p2", "p1", diffView(files))}
${pane("m", "p3", "p1", prompt ? html`<div class="turn"><span class="who user">prompt.md</span><div class="body">${prompt.trim()}</div></div>` : empty("No prompt.md in this run."))}
${final ? pane("m", "p4", "p1", html`<div class="turn"><span class="who agent">final.md</span><div class="body">${final.trim()}</div></div>`) : ""}
${pane("m", "p5", "p1", fileList)}
</div>`;

  const steps = rec.steps?.length > 1
    ? details("steps", `Steps — ${rec.steps.length} subject invocations`, html`<table class="bt"><thead><tr><th>Step</th><th>Role</th><th>Subject</th><th class="num">Exit</th>${defTh("stepDuration", "Duration", "num")}${defTh("stepCost", "Cost", "num")}</tr></thead><tbody>${rec.steps.map((s) => html`<tr><td>${s.step}</td><td>${s.role}</td><td>${swatch(s.label, rep.subject_info?.[s.label])}${s.label} <span class="small">${[s.harness, s.model].filter(Boolean).join(" · ")}</span></td><td class="num">${s.timed_out ? html`<span class="bad">timeout</span>` : s.exit_code ?? "—"}</td><td class="num">${duration(s.duration_ms)}</td><td class="num">${money(s.cost_usd)}</td></tr>`)}</tbody></table>`)
    : "";

  return html`${header({ kicker: html`${t("run.kicker", "Single run")} · <a href="${base()}/e/${ref}">${ref}</a>`, title, meta, takeaway })}${stats}
<div class="grid">${fig1}${fig2}${fig3}${fig4}</div>
${work}${steps}`;
}

/** Scoring weights from the scores themselves, when the server does not say: score = wc·c + (1−wc)·j. */
function derivedScoring(rec) {
  const { score, checks_score: c, judge_score: j } = rec;
  if (isNum(score) && isNum(c) && isNum(j) && Math.abs(c - j) > 0.5) {
    const wc = Math.max(0, Math.min(1, (score - j) / (c - j)));
    return { checks: wc, judge: 1 - wc };
  }
  return { checks: 0.5, judge: 0.5 };
}
