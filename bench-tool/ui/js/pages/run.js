// Single run: header with status, the failure or live banner, a stat strip of time and usage, and
// tabs — Log (the run's events, live while it runs), Diff, Prompt, Checks, and Judges (score
// anatomy, per-criterion judge dots, what the judges wrote). Repeats switch in the header.
import { api } from "../api.js";
import { anatomy, dotPairs, judgeLegend } from "../charts.js";
import { bmHref, clock, color, credits, duration, esc, html, isNum, isoLocal, money, num, raw, runHref, shortDate, sum, swatch, tip, tokens } from "../format.js";
import { costStat, critDef, critLabel, critTip, details, empty, fig, header, pane, rubricDefs, statline, tabbar } from "../parts.js";
import { defTh } from "../glossary.js";
import { createLog, lastError, laneCounts, sumUsage } from "../log.js";
import { slot, t, tf } from "../theme.js";
import { apiBase, base } from "../project.js";

const LIVE = ["running", "queued"];
const FAILED = ["failed", "timeout", "cancelled"];

/** A run status in the theme's words; judge_failed reads "judge failed". */
const statusWord = (s) => (s === "judge_failed" ? t("status.judge_failed", "judge failed") : t(`status.${s}`, s));

export async function render(main, ctx) {
  const { exp, ts, key } = ctx.params;
  const ref = `${exp}/${ts}`;
  ctx.title(`${key}`);
  const load = async () => {
    const [rec, rep] = await Promise.all([api.run(ref, key), api.report(ref)]);
    const names = new Set(rec.files.map((f) => f.name));
    const get = (name) => (names.has(name) ? api.file(ref, key, name).catch(() => null) : Promise.resolve(null));
    const [bm, diff, prompt, final, ...logs] = await Promise.all([
      api.benchmark(rec.benchmark).catch(() => null),
      get("diff.patch"),
      get("prompt.md"),
      get("final.md"),
      ...rec.checks.map((c) => get(`checks/${c.id}.log`)),
    ]);
    return { rec, rep, bm, diff, prompt, final, logs };
  };
  let data = await load();
  const live = LIVE.includes(data.rec.status);
  const log = createLog({
    ref,
    key,
    judges: data.rec.judges ?? [],
    steps: data.rec.steps ?? [],
    // A log the server reports deleted (the record did not say so yet) swaps the Log tab for the expired state.
    onChange: () => (log.subject.deleted && main.contains(log.el) ? draw() : refresh()),
  });
  const view = () => ({ ...data, log, now: Date.now() });
  /** Redraws the banner and stat strip in place, so the log and open tool calls stay as they are. */
  const refresh = () => {
    if (!ctx.live) return;
    const v = view();
    const b = main.querySelector("#runbanner");
    if (b) b.outerHTML = String(banner(ref, v));
    const s = main.querySelector("#runstats");
    if (s) s.outerHTML = String(stats(v));
  };
  const draw = () => {
    ctx.patch(page(ref, view()));
    log.mount(main.querySelector("#rl-slot"));
  };
  draw();
  ctx.setRedraw(draw);

  // Cancel and the Following toggle, delegated while this page is on screen.
  const onClick = async (e) => {
    const b = e.target.closest?.("[data-act='cancel-run']");
    if (!b) return;
    if (!confirm(tf("log.cancelAsk", "Stop {ref}? This stops the whole experiment run: active runs are stopped; the rest are marked cancelled.", { ref }))) return;
    b.disabled = true;
    try {
      await api.cancel(ref);
      b.textContent = t("log.cancelSent", "Stopping…");
    } catch (err) {
      b.disabled = false;
      alert(err.message);
    }
  };
  const onChangeEv = (e) => {
    if (e.target.matches?.("[data-follow]")) log.setFollowing(e.target.checked);
  };
  main.addEventListener("click", onClick);
  main.addEventListener("change", onChangeEv);
  ctx.onLeave(() => {
    main.removeEventListener("click", onClick);
    main.removeEventListener("change", onChangeEv);
  });

  if (!data.rec.logs_deleted) log.start(ctx, live);
  if (live) {
    // The elapsed clock ticks every second; the record is read again every 5 s until the run ends.
    ctx.every(1000, () => {
      const ms = data.rec.started_at ? Date.now() - Date.parse(data.rec.started_at) : null;
      for (const n of main.querySelectorAll("[data-elapsed]")) n.textContent = n.dataset.elapsed === "clock" ? clock(ms) : duration(ms);
    });
    let ended = false;
    ctx.every(5000, async () => {
      if (ended) return;
      data = await load();
      if (!LIVE.includes(data.rec.status)) {
        ended = true;
        draw();
        await log.reloadJudges(data.rec.judges ?? []);
      } else refresh();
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

const MAX_DIFF_ROWS = 4000;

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

/** "21 Dec 2026" from an ISO time. */
function dayOf(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(iso ?? "") : `${d.getDate()} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()]} ${d.getFullYear()}`;
}

/** "by the retention policy" or "by you". */
const deletedBy = (d) => (d.by === "user" ? t("log.byYou", "by you") : t("log.byRetention", "by the retention policy"));

/** The usage the stat strip shows: run.json's once the run is over, else the events' sum so far. */
function usageOf(rec, log) {
  if (rec.usage && !LIVE.includes(rec.status)) return rec.usage;
  const u = sumUsage(log.subject.events);
  if (!log.subject.events.length && !rec.usage) {
    // A run.json from before bench recorded usage: its own token and cost fields.
    return { ...u, input_tokens: rec.input_tokens ?? null, output_tokens: rec.output_tokens ?? null, cost_usd: rec.cost_usd ?? null };
  }
  return u;
}

/** The failure, judge-failure, live, or logs-deleted banner. */
function banner(ref, d) {
  const { rec, log } = d;
  const parts = [];
  const running = LIVE.includes(rec.status);
  const lerr = lastError(log.subject);
  const waits = rec.rate_limited ?? [];
  const waitLine = waits.length ? html`<div class="sub">${tf("log.waits", "Rate limited {n}×, waited {t} in total before trying again.", { n: waits.length, t: duration(sum(waits.map((w) => w.waited_ms))) })}</div>` : "";
  if (running) {
    const ms = rec.started_at ? d.now - Date.parse(rec.started_at) : null;
    parts.push(html`<div class="rl-ban on"><span class="live"></span><b>${statusWord(rec.status)}</b><span class="mono" data-elapsed="clock">${clock(ms)}</span>${waitLine}<label class="check rl-follow"><input type="checkbox" data-follow${log.following ? " checked" : ""}> ${t("log.following", "Following")}</label><button class="btn" data-act="cancel-run" data-tip="${esc(t("log.cancelTip", "Stops the whole experiment run this run belongs to."))}">${t("log.cancel", "Cancel run")}</button></div>`);
  } else if (FAILED.includes(rec.status)) {
    const what = rec.status === "timeout" ? t("log.timedOut", "Run timed out") : rec.status === "cancelled" ? t("log.cancelled", "Run cancelled") : t("log.runFailed", "Run failed");
    parts.push(html`<div class="rl-ban bad"><b>${what}:</b> ${rec.error ?? statusWord(rec.status)}${lerr ? html`<div class="sub">${t("log.lastError", "Last error")}: <span class="mono">${String(lerr.message ?? "").split("\n")[0].slice(0, 300)}</span>${lerr.times > 1 ? html`, ${tf("log.times", "{n}× in this log", { n: lerr.times })}` : ""}${lerr.retries ? html` (${tf("log.retries", "{n} retried", { n: lerr.retries })})` : ""}</div>` : ""}${waitLine}</div>`);
  } else if (rec.status === "judge_failed") {
    const first = (rec.judges ?? []).find((j) => j.error);
    parts.push(html`<div class="rl-ban warn"><b>${t("log.judgeFailedBan", "No judge score: every judge failed.")}</b> ${t("log.judgeFailedKept", "The checks score is kept; the run is left out of means, best and spread.")}${first ? html`<div class="sub">${first.label}: <span class="mono">${first.error.split("\n")[0].slice(0, 300)}</span></div>` : ""}${waitLine}</div>`);
  } else if (waits.length) parts.push(html`<div class="rl-ban">${waitLine}</div>`);
  const gone = rec.logs_deleted ?? log.subject.deleted;
  if (gone) parts.push(html`<div class="rl-ban gone"><b>${t("log.deleted", "Logs deleted")}</b> ${tf("log.deletedOn", "on {date}", { date: dayOf(gone.at) })} ${deletedBy(gone)}.<div class="sub">${t("log.keptLine", "Score, checks, diff and final answer are kept. Turn-by-turn logs are no longer available.")}</div></div>`);
  return html`<div id="runbanner">${parts}</div>`;
}

/** A usage value, or "—" with the reason on hover. */
function usageVal(v, what, harness, fmt = tokens) {
  return isNum(v) ? fmt(v) : html`<span class="has-def" data-tip="${esc(tf("log.notReported", "{harness} does not report {what} for this run.", { harness: harness ?? "The harness", what }))}">—</span>`;
}

function stats(d) {
  const { rec, log } = d;
  const running = LIVE.includes(rec.status);
  const gone = rec.logs_deleted ?? log.subject.deleted;
  const harness = rec.subject_info?.harness ?? rec.steps?.[0]?.harness;
  const u = usageOf(rec, log);
  const ju = rec.judge_usage ?? null;
  const c = laneCounts(log.subject);
  const noLog = (v) => (gone ? html`<span class="has-def" data-tip="${esc(t("log.goneTip", "Counted from the log, which was deleted."))}">—</span>` : v);
  const judgeCost = ju?.cost_usd ?? sum((rec.judges ?? []).map((j) => j.cost_usd));
  const wallMs = running && rec.started_at ? d.now - Date.parse(rec.started_at) : rec.duration_ms;
  const checksOnly = !isNum(rec.judge_score) && isNum(rec.score);
  const score = rec.status === "judge_failed"
    ? { v: "—", small: html`${t("word.checks", "checks")} ${num(rec.checks_score, 0)}` }
    : FAILED.includes(rec.status) && !isNum(rec.score)
      ? { v: html`<span class="crim">✗</span>`, small: statusWord(rec.status) }
      : { v: num(rec.score), small: checksOnly && rec.checks.length ? html`<span class="blind">${t("badge.checksOnly", "checks only")}</span>` : "" };
  const items = [
    { k: running ? t("log.elapsed", "Elapsed") : t("log.wall", "Wall time"), def: running ? "logElapsed" : "duration", v: html`<span${running ? raw(' data-elapsed="dur"') : ""}>${duration(wallMs)}</span>` },
    { k: t("run.final", "Final score"), def: rec.status === "judge_failed" ? "judgeFailed" : "final", ...score },
    { k: t("log.turns", "Turns"), def: "logTurns", v: noLog(String(c.turns)) },
    { k: t("log.toolCalls", "Tool calls"), def: "logToolCalls", v: noLog(String(c.tools)), small: c.errors && !gone ? html`<span class="crim">${tf("log.errCount", "{n} errors", { n: c.errors })}</span>` : "" },
    { k: t("log.input", "Input"), def: "logInput", v: usageVal(u.input_tokens, t("log.w.input", "input tokens"), harness) },
    { k: t("log.output", "Output"), def: "logOutput", v: usageVal(u.output_tokens, t("log.w.output", "output tokens"), harness) },
    { k: t("log.cacheRead", "Cache read"), def: "logCacheRead", v: usageVal(u.cache_read_tokens, t("log.w.cacheRead", "cache reads"), harness) },
    { k: t("log.cacheWrite", "Cache write"), def: "logCacheWrite", v: usageVal(u.cache_write_tokens, t("log.w.cacheWrite", "cache writes"), harness) },
    ...(isNum(u.peak_context_tokens) && !isNum(u.input_tokens) ? [{ k: t("log.peakContext", "Peak context"), def: "peakContext", v: tokens(u.peak_context_tokens) }] : []),
    { k: t("log.credits", "Credits"), def: "credits", v: usageVal(u.credits, t("log.w.credits", "credits"), harness, credits), under: isNum(ju?.credits) ? `${t("word.judges", "judges")} ${credits(ju.credits)}` : "" },
    { ...costStat(t("stat.cost", "Cost"), isNum(u.cost_usd) || isNum(judgeCost) ? (u.cost_usd ?? 0) + (judgeCost ?? 0) : null, u.cost_usd, judgeCost, t("word.subject", "subject")), def: "runCost" },
  ];
  return html`<div id="runstats">${statline(items)}</div>`;
}

/** The Log tab when the logs are gone: what was kept, what was deleted, and where retention is set. */
function expiredView(gone) {
  const kept = [["run.json", t("log.k.run", "metadata")], ["diff.patch", t("log.k.diff", "code changes")], ["final.md", t("log.k.final", "the agent's final answer")], ["checks/", t("log.k.checks", "check results")], ["prompt.md", t("log.k.prompt", "the task")], ["summary.json", t("log.k.summary", "scores")]];
  const lost = [["raw.jsonl", t("log.d.raw", "turn-by-turn event stream")], ["transcript.md", t("log.d.transcript", "condensed transcript")], ["stderr.log", t("log.d.stderr", "error output")], ["judges/*/raw.jsonl", t("log.d.judges", "judge logs")], ["retries/", t("log.d.retries", "earlier attempts")], ["work/", t("log.d.work", "the run's work folder")]];
  const list = (xs, cls) => html`<ul class="rl-files ${cls}">${xs.map(([f, w]) => html`<li><span class="mono">${f}</span> — ${w}</li>`)}</ul>`;
  return html`<div class="rl-gone"><div class="what"><div class="blk"><span class="k">${t("log.kept", "Kept")}</span>${list(kept, "kept")}</div><div class="blk"><span class="k">${t("log.deletedK", "Deleted")}</span>${list(lost, "lost")}</div></div>
<div class="empty rl-na"><b>${t("log.na", "Log not available")}</b><br>${tf("log.naWhy", "Turn-by-turn logs were deleted on {date}", { date: dayOf(gone.at) })} ${deletedBy(gone)}.${gone.by === "user" ? "" : html`<br>${t("log.naFix", "To keep logs longer, change the retention setting in")} <a href="${base()}/settings">${t("log.settings", "project settings")}</a>.`}</div></div>`;
}

function page(ref, d) {
  const { rec, rep, bm, diff, prompt, final, logs, log } = d;
  const label = rec.subject;
  const [exp, stampOf] = ref.split("/");
  for (const s of rep.subjects) color(s.label);
  const info = rec.subject_info ?? rep.subject_info?.[label] ?? null;
  const judgesMeta = new Map((rep.judges ?? []).map((j) => [j.label, j]));
  const jd = rec.judge_details ?? [];
  const sibs = [rec.key, ...(rec.siblings ?? [])].map((k) => ({ k, r: Number(/\/r(\d+)$/.exec(k)?.[1] ?? 0) })).sort((a, b) => a.r - b.r);
  const failed = FAILED.includes(rec.status);
  const running = LIVE.includes(rec.status);
  const judgeFailed = rec.status === "judge_failed";
  const gone = rec.logs_deleted ?? log.subject.deleted;

  const switches = sibs.length > 1 ? html`<span class="rsw">${sibs.map((s) => (s.k === rec.key ? html`<b>r${s.r}</b>` : html`<a href="${runHref(ref, s.k)}">r${s.r}</a>`))}</span>` : "";
  const title = html`<a class="h1l" href="${bmHref(rec.benchmark)}">${rec.benchmark}</a> × ${swatch(label, info)}${label} × r${rec.repeat}${switches}${failed ? slot("failed-badge", { runs: [rec] }) : ""}`;
  const checksOnly = !isNum(rec.judge_score) && isNum(rec.score);
  const scoreBit = judgeFailed
    ? html` · ${t("log.score", "score")} <b>—</b> · ${t("word.checks", "checks")} <b>${num(rec.checks_score, 0)}</b>`
    : isNum(rec.score) ? html` · ${t("log.score", "score")} <b>${num(rec.score)}</b>${checksOnly && rec.checks.length ? html` <span class="blind">${t("badge.checksOnly", "checks only")}</span>` : ""}` : "";
  const meta = html`<b class="${failed ? "bad" : judgeFailed ? "warnc" : running ? "ok" : ""}">${statusWord(rec.status)}</b> · <a href="${base()}/e/${ref}">${exp} ${shortDate(stampOf)}</a>${scoreBit} · started ${isoLocal(rec.started_at)}${rec.attempts > 1 ? html` · ${rec.attempts} ${t("log.attempts", "attempts")}${rec.retried?.length ? html` (retried: ${rec.retried.join("; ")})` : ""}` : ""} · sandbox ${rec.sandbox}${rec.work_dir && !gone ? html` · work folder <span class="mono">${rec.work_dir}</span>` : ""}`;

  // The judges' read of a finished, judged run.
  let takeaway = null;
  if (rec.status === "done" && isNum(rec.judge_score)) {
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

  // Judges tab, Fig 1 — score anatomy.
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
      : empty(running ? "Not scored yet." : judgeFailed ? `No final score: every judge failed. The checks score is ${num(rec.checks_score, 0)}.` : `No final score: the run ${rec.status === "timeout" ? "timed out" : rec.status}.`),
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

  // Checks tab.
  const checkDef = (id) => bm?.checks?.find((c) => c.id === id) ?? null;
  const fig3 = fig({
    no: 3,
    title: html`${t("run.fig3", "Checks — weighted pass share")} → ${num(rec.checks_score, 0)}/100`,
    span: 12,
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
    span: 12,
    body: jd.length
      ? html`<table class="bt"><thead><tr><th>Criterion</th>${jd.map((j) => html`<th data-tip="${judgeTip(j, `judge score ${num(j.score)}`)}">${j.label} → ${num(j.score)}</th>`)}</tr></thead><tbody>${crits.map((c) => html`<tr><td style="white-space:nowrap"><b>${critLabel(c, cdef(c))}</b> <span class="small">w${c.weight}</span></td>${jd.map((j) => {
          const x = j.criteria.find((y) => y.id === c.id);
          return html`<td style="white-space:normal">${isNum(x?.score) ? html`<b>${x.score}/5</b> ` : html`<span class="muted">—</span> `}<span class="small">${x?.rationale ?? ""}</span></td>`;
        })}</tr>`)}<tr><td><b>summary</b></td>${jd.map((j) => html`<td style="white-space:normal"><span class="small">${j.summary || (judgeError(j.label) ? html`<span class="neg">failed:</span> ${judgeError(j.label).split("\n")[0].slice(0, 200)}` : "—")}</span></td>`)}</tr></tbody></table>`
      : empty(running ? "The judges have not read this run yet." : "No judge wrote about this run."),
  });

  // Tabs: Log first and by default.
  const files = diff === null ? null : parseDiff(diff);
  const adds = files?.reduce((a, f) => a + f.adds, 0) ?? 0;
  const dels = files?.reduce((a, f) => a + f.dels, 0) ?? 0;
  const passed = rec.checks.filter((c) => c.passed).length;
  const tabItems = [
    { id: "t-log", label: t("run.tab.log", "Log") },
    { id: "t-diff", label: files ? `${t("run.tab.diff", "Diff")} · +${adds} −${dels}` : t("run.tab.diff", "Diff") },
    { id: "t-prompt", label: t("run.tab.prompt", "Prompt") },
    { id: "t-checks", label: rec.checks.length ? `${t("run.tab.checks", "Checks")} · ${passed}/${rec.checks.length}` : t("run.tab.checks", "Checks") },
    { id: "t-judges", label: (rec.judges ?? []).length ? `${t("run.tab.judges", "Judges")} · ${rec.judges.length}` : t("run.tab.judges", "Judges") },
  ];
  const fileList = html`<table class="bt"><thead><tr><th>File</th><th class="num">Bytes</th></tr></thead><tbody>${rec.files.map((f) => html`<tr><td class="mono"><a href="${apiBase()}/results/${ref}/file?key=${encodeURIComponent(rec.key)}&name=${encodeURIComponent(f.name)}" target="_blank">${f.name}</a></td><td class="num small">${f.bytes.toLocaleString()}</td></tr>`)}</tbody></table>`;
  const promptPane = html`${prompt ? html`<div class="turn"><span class="who user">prompt.md</span><div class="body">${prompt.trim()}</div></div>` : empty("No prompt.md in this run.")}${final ? html`<div class="turn"><span class="who agent">final.md</span><div class="body">${final.trim()}</div></div>` : ""}`;
  const work = html`${tabbar("m", tabItems, "t-log", "tabs")}
${pane("m", "t-log", "t-log", gone ? expiredView(gone) : raw('<div id="rl-slot"></div>'))}
${pane("m", "t-diff", "t-log", diffView(files))}
${pane("m", "t-prompt", "t-log", promptPane)}
${pane("m", "t-checks", "t-log", html`<div class="grid">${fig3}</div>`)}
${pane("m", "t-judges", "t-log", html`<div class="grid">${fig1}${fig2}${fig4}</div>`)}`;

  const steps = rec.steps?.length > 1
    ? details("steps", `Steps — ${rec.steps.length} subject invocations`, html`<table class="bt"><thead><tr><th>Step</th><th>Role</th><th>Subject</th><th class="num">Exit</th>${defTh("stepDuration", "Duration", "num")}${defTh("stepCost", "Cost", "num")}</tr></thead><tbody>${rec.steps.map((s) => html`<tr><td>${s.step}</td><td>${s.role}</td><td>${swatch(s.label, rep.subject_info?.[s.label])}${s.label} <span class="small">${[s.harness, s.model].filter(Boolean).join(" · ")}</span></td><td class="num">${s.timed_out ? html`<span class="bad">timeout</span>` : s.exit_code ?? "—"}</td><td class="num">${duration(s.duration_ms)}</td><td class="num">${money(s.cost_usd)}</td></tr>`)}</tbody></table>`)
    : "";
  const filesBox = details("files", `${t("log.files", "Files")} · ${rec.files.length}`, fileList);

  return html`${header({ kicker: t("run.kicker", "Single run"), title, meta, takeaway })}${banner(ref, d)}${stats(d)}
${work}${steps}${filesBox}`;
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
