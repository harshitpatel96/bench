// The experiment run page's parts from docs/design/logs-usage.md: the problems banner, the usage
// figure (per subject, judge and model), and the Runs table with its filters and "Delete logs" for
// selected runs. Runs are never deleted one by one: that would change the experiment run's scores.
import { api } from "./api.js";
import { bmHref, bmName, bytes, color, count, credits, duration, html, isNum, money, num, runHref, sum, swatch, tokens } from "./format.js";
import { def, defLabel, defTh } from "./glossary.js";
import { checksBadge, fig, pane, retentionText, tabbar } from "./parts.js";
import { modal } from "./retry.js";
import { t, tf } from "./theme.js";

// ---- problems banner ----

const PROBLEM_TITLE = {
  judge_failed: (n) => tf("prob.judge_failed", "No judge scores on {n}", { n: count(n, "run") }),
  rate_limited: (n) => tf("prob.rate_limited", "{n} rate limited", { n: count(n, "run") }),
  "model-unreachable": (n) => tf("prob.unreachable", "Model unreachable on {n}", { n: count(n, "run") }),
};

/** One line per problem kind and message, with its action wired to the retry flow (data-retry, see retry.js). */
export function problemsBanner(rep) {
  const problems = rep.problems ?? [];
  if (!problems.length) return "";
  const canAct = rep.status !== "running" && rep.retryable;
  const action = (p) => {
    if (!canAct) return "";
    const edit = p.action === "edit-retry";
    const label = edit ? (p.kind === "judge_failed" ? t("prob.fixJudge", "Fix the judge, then Edit and retry") : t("action.editRetry", "Edit and retry")) : p.kind === "rate_limited" ? tf("prob.retryLimited", "Retry {n} rate-limited", { n: count(p.count, "run") }) : tf("prob.retryN", "Retry {n}", { n: count(p.count, "run") });
    return html`<button class="btn${edit ? "" : " ghost"}" data-retry="${p.action}" data-ref="${rep.ref}">${defLabel(edit ? "editRetry" : "retry", label)}</button>`;
  };
  const samples = (p) => (p.sample_keys ?? []).slice(0, 3).map((k, i) => html`${i ? ", " : ""}<a href="${runHref(rep.ref, k)}">${k}</a>`);
  return html`<div class="banner" id="problems"><div class="bk">⚠ ${defLabel("problemRuns", t("prob.kicker", "Problems"))}</div>${problems.map((p) => html`<div class="bp"><div class="bt1"><b>${(PROBLEM_TITLE[p.kind] ?? ((n) => tf("prob.other", "{n} failed", { n: count(n, "run") })))(p.count)}</b>${p.kind === "judge_failed" ? html` <span class="small">— ${t("prob.checksOnly", "their scores are blank; the checks score still shows")}</span>` : ""}</div><div class="bm1 mono">${p.message}</div>${p.sample_keys?.length ? html`<div class="small">${t("prob.forExample", "e.g.")} ${samples(p)}${p.count > 3 ? " …" : ""}</div>` : ""}<div class="ba">${action(p)}</div></div>`)}</div>`;
}

// ---- usage ----

const FIELDS = [
  { key: "input_tokens", label: () => t("usage.input", "Input"), def: "usageInput", fmt: tokens },
  { key: "output_tokens", label: () => t("usage.output", "Output"), def: "usageOutput", fmt: tokens },
  { key: "cache_read_tokens", label: () => t("usage.cacheRead", "Cache read"), def: "cacheRead", fmt: tokens },
  { key: "cache_write_tokens", label: () => t("usage.cacheWrite", "Cache write"), def: "cacheWrite", fmt: tokens },
  { key: "hit", label: () => t("usage.cacheHit", "Cache hit"), def: "cacheHit", fmt: (x) => `${Math.round(x * 100)}%` },
  { key: "cost_usd", label: () => t("usage.cost", "Cost"), def: "usageCost", fmt: money },
  { key: "credits", label: () => t("usage.credits", "Credits"), def: "credits", fmt: credits },
];
const PEAK = { key: "peak_context_tokens", label: () => t("usage.peak", "Peak context"), def: "peakContext", fmt: tokens };

/** Cache read ÷ (input + cache read + cache write); null when the harness reports no input or no cache reads. */
export function cacheHit(u) {
  if (!isNum(u?.input_tokens) || !isNum(u?.cache_read_tokens)) return null;
  const all = u.input_tokens + u.cache_read_tokens + (u.cache_write_tokens ?? 0);
  return all > 0 ? u.cache_read_tokens / all : null;
}

function usageCell(u, f, harness) {
  const v = f.key === "hit" ? cacheHit(u) : u?.[f.key];
  if (isNum(v)) return html`<td class="num">${f.fmt(v)}</td>`;
  return html`<td class="num"><span class="has-def muted" data-tip="${def("notReported", { harness: harness ?? "The harness" })}">—</span></td>`;
}

/** `heads`: the two leading column headers; each row carries `who` and `what` for them. */
function usageTable(rows, withPeak, heads) {
  const fields = withPeak ? [...FIELDS, PEAK] : FIELDS;
  return html`<div class="wrapx"><table class="bt usage"><thead><tr><th>${heads[0]}</th><th>${heads[1]}</th>${fields.map((f) => defTh(f.def, f.label(), "num"))}</tr></thead><tbody>${rows.map((r) => html`<tr${r.judge ? html` class="judge"` : ""}><td class="nowrap">${r.who}</td><td class="small${r.whatMono ? " mono" : ""}">${r.what}</td>${fields.map((f) => usageCell(r.u, f, r.harness))}</tr>`)}</tbody></table></div>`;
}

/** Fig: usage per subject and judge, or per model; "—" with a hover where the harness reports nothing. */
export function usageFig(rep) {
  const u = rep.usage;
  if (!u) return "";
  const info = (l) => rep.subject_info?.[l] ?? null;
  const judgeOf = (l) => (rep.judges ?? []).find((j) => j.label === l) ?? null;
  const place = (harness, model) => `${harness ?? "—"}${model ? ` · ${model}` : ""}`;
  const bySubject = [
    ...Object.entries(u.subjects ?? {}).map(([l, x]) => ({ who: html`${swatch(l, info(l))}<b>${l}</b>`, what: place(info(l)?.harness, info(l)?.model), whatMono: true, harness: info(l)?.harness, u: x })),
    ...Object.entries(u.judges ?? {}).map(([l, x]) => ({ who: html`<span class="small">${t("word.judge", "judge")}</span> <b>${l}</b>`, what: place(judgeOf(l)?.harness, judgeOf(l)?.model), whatMono: true, harness: judgeOf(l)?.harness, u: x, judge: true })),
  ];
  // One row per harness and model; the second column says which role it played and in how many runs.
  const byModel = (u.models ?? []).map((m) => ({ who: html`<b class="mono">${m.model ?? "—"}</b>`, what: html`${m.harness ?? "—"} · ${m.role === "judge" ? t("usage.asJudge", "as judge") : t("usage.asSubject", "as subject")} · ${count(m.runs, "run")}`, harness: m.harness, u: m.usage, judge: m.role === "judge" }));
  const all = [...bySubject, ...byModel].map((r) => r.u);
  const withPeak = all.some((x) => isNum(x?.peak_context_tokens));
  const hasCredits = all.some((x) => isNum(x?.credits) && x.credits > 0);
  const hits = bySubject.filter((r) => isNum(cacheHit(r.u)) && !r.judge).sort((a, b) => cacheHit(b.u) - cacheHit(a.u));
  const cap = [
    hits[0] ? html`${t("usage.capHit", "Highest cache hit")}: <b>${hits[0].who}</b> ${Math.round(cacheHit(hits[0].u) * 100)}%.` : "",
    hasCredits ? t("usage.capCredits", "Kiro models bill in credits and report no tokens, so their token columns show —.") : "",
  ];
  return fig({
    no: 8,
    title: t("usage.title", "Usage"),
    id: "usage",
    tools: byModel.length ? tabbar("fu", [{ id: "fus", label: t("usage.bySubject", "by subject") }, { id: "fum", label: t("usage.byModel", "by model") }], "fus", "mini-toggle") : "",
    sub: t("usage.sub", "Summed over the runs, as each harness reported it · — where it reports nothing; hover for why"),
    body: html`${pane("fu", "fus", "fus", usageTable(bySubject, withPeak, [t("usage.who", "Who"), t("usage.model", "Harness · model")]))}${byModel.length ? pane("fu", "fum", "fus", usageTable(byModel, withPeak, [t("usage.modelCol", "Model"), t("usage.usedAs", "Harness · used as")])) : ""}`,
    cap,
  });
}

// ---- the Runs table ----

const CHIPS = [
  { id: "all", label: () => t("runs.all", "all"), match: () => true },
  { id: "failed", label: () => t("status.failed", "failed"), match: (r) => r.status === "failed" || r.status === "timeout" },
  { id: "judge_failed", label: () => t("status.judge_failed", "judge failed"), match: (r) => r.status === "judge_failed" },
  { id: "done", label: () => t("status.done", "done"), match: (r) => r.status === "done" },
  { id: "unfinished", label: () => t("runs.unfinished", "not finished"), match: (r) => !["done", "failed", "timeout", "judge_failed"].includes(r.status) },
];

function shown(rep, f) {
  const chip = CHIPS.find((c) => c.id === f.status) ?? CHIPS[0];
  const q = f.q.trim().toLowerCase();
  return rep.runs.filter((r) => chip.match(r) && (!f.subject || r.subject === f.subject) && (!f.bm || r.benchmark === f.bm) && (!q || `${r.key} ${r.benchmark} ${r.subject} ${r.error ?? ""}`.toLowerCase().includes(q)));
}

const logOf = (logs, key) => logs?.runs?.[key] ?? null;
/** A run whose logs can still be deleted: the experiment run has ended, and its logs are there. */
const selectable = (rep, logs, r) => !rep.live && rep.status !== "running" && !logs?.error && !logOf(logs, r.key)?.deleted;

/** The Runs section; its chips, table and selection bar redraw on their own (refresh) so the search box keeps focus. */
export function runsSection(rep, logs, st) {
  const subjects = [...new Set(rep.runs.map((r) => r.subject))];
  const bms = [...new Set(rep.runs.map((r) => r.benchmark))].sort();
  return html`<div class="runs" id="runs"><div class="sechead">${t("runs.title", "Runs")}<span class="small"> · ${count(rep.runs.length, "run")}${logs?.logs_bytes ? html` · ${defLabel("logsDisk", `${bytes(logs.logs_bytes)} ${t("runs.ofLogs", "of logs")}`)}` : ""}</span></div>
<div class="runsbar"><span id="runs-chips">${chipsHtml(rep, st)}</span><select data-rf="subject" aria-label="Subject"><option value="">${t("runs.allSubjects", "All subjects")}</option>${subjects.map((s) => html`<option${st.f.subject === s ? " selected" : ""}>${s}</option>`)}</select><select data-rf="bm" aria-label="Benchmark"><option value="">${t("runs.allBenchmarks", "All benchmarks")}</option>${bms.map((b) => html`<option${st.f.bm === b ? " selected" : ""}>${b}</option>`)}</select><input data-rf="q" type="search" placeholder="${t("runs.search", "Search runs…")}" value="${st.f.q}" spellcheck="false"></div>
${logs?.error ? html`<div class="proof warn" style="display:block;margin:6px 0">${t("runs.logsUnknown", "The logs of these runs could not be read")}: ${logs.error}</div>` : ""}
<div id="runs-table">${tableHtml(rep, logs, st)}</div>
<div class="selbar" id="runs-selbar">${selbarHtml(rep, logs, st)}</div></div>`;
}

function chipsHtml(rep, st) {
  return html`<span class="rchips">${CHIPS.map((c) => html`<button class="${st.f.status === c.id ? "on" : ""}" data-rchip="${c.id}">${c.label()} <span class="n">${rep.runs.filter(c.match).length}</span></button>`)}</span>`;
}

function tableHtml(rep, logs, st) {
  const runs = shown(rep, st.f);
  if (!runs.length) return html`<div class="empty">${t("runs.none", "No run matches these filters.")}</div>`;
  const pick = runs.filter((r) => selectable(rep, logs, r));
  const allOn = pick.length > 0 && pick.every((r) => st.chosen.has(r.key));
  const info = (l) => rep.subject_info?.[l] ?? null;
  for (const s of rep.subjects) color(s.label);
  return html`<div class="wrapx"><table class="bt runstab"><thead><tr><th class="sel"><input type="checkbox" data-rsel="*" aria-label="Select all shown"${allOn ? " checked" : ""}${pick.length ? "" : " disabled"}></th><th>${t("word.Benchmark", "Benchmark")}</th><th>${t("word.Subject", "Subject")}</th><th class="num">r</th><th>${t("runs.col.status", "Status")}</th>${defTh("final", t("runs.col.score", "Score"), "num")}${defTh("runCost", t("runs.col.cost", "Cost"), "num")}${defTh("runWall", t("runs.col.wall", "Wall"), "num")}${defTh("attempts", t("runs.col.attempts", "Tries"), "num")}${defTh("runError", t("runs.col.error", "Error"))}${defTh("logsUntil", t("runs.col.logs", "Logs"))}</tr></thead><tbody>${runs.map((r) => runRow(rep, logs, st, r, info))}</tbody></table></div>`;
}

function runRow(rep, logs, st, r, info) {
  const lg = logOf(logs, r.key);
  const can = selectable(rep, logs, r);
  const on = st.chosen.has(r.key);
  const jf = r.status === "judge_failed";
  const bad = r.status === "failed" || r.status === "timeout";
  const statusCls = r.status === "done" ? "pos" : jf ? "warnc" : bad ? "neg" : "muted";
  // A run whose judges all failed has no score; its checks score shows, labelled as checks.
  const score = jf ? html`<span class="small">${num(r.checks_score, 0)}</span>${checksBadge()}` : isNum(r.score) ? html`<b>${num(r.score, 0)}</b>` : html`<span class="muted">—</span>`;
  const cost = sum([rep.run_cost?.[r.key], rep.run_judge_cost?.[r.key]]);
  const costCell = html`${isNum(cost) && (cost > 0 || !isNum(r.credits)) ? money(cost) : ""}${isNum(r.credits) && r.credits > 0 ? html`${isNum(cost) && cost > 0 ? " + " : ""}${credits(r.credits)}` : ""}${!isNum(cost) && !isNum(r.credits) ? "—" : ""}`;
  const tries = html`${r.attempts ?? 1}${r.rate_limited ? html` <span class="small warnc" data-tip="${tf("runs.waits", "waited out {n} rate limits", { n: r.rate_limited })}">+${r.rate_limited}⏳</span>` : ""}`;
  const err = r.error ? html`<span class="errsum" data-tip="${r.error}">${r.error}</span>` : "";
  const logsCell = lg ? html`<span${!lg.deleted && isNum(lg.bytes) ? html` data-tip="${bytes(lg.bytes)}"` : ""}>${retentionText({ logs_deleted: lg.deleted, logs_until: lg.until, status: rep.live ? "running" : rep.status }, true)}</span>` : html`<span class="muted">—</span>`;
  return html`<tr class="${on ? "sel" : ""}${bad ? " failrow" : ""}" data-href="${runHref(rep.ref, r.key)}"><td class="sel"><input type="checkbox" data-rsel="${r.key}"${on ? " checked" : ""}${can ? "" : html` disabled title="${rep.live ? t("runs.liveNoSel", "the experiment run is going") : t("runs.noLogs", "no logs to delete")}"`}></td><td><a class="bm" href="${bmHref(r.benchmark)}" data-tip="${r.benchmark}">${bmName(r.benchmark)}</a></td><td class="nowrap">${swatch(r.subject, info(r.subject), "")}${r.subject}</td><td class="num">${r.repeat}</td><td class="${statusCls}">${t(`status.${r.status}`, r.status.replace("_", " "))}</td><td class="num nowrap">${score}</td><td class="num nowrap">${costCell}</td><td class="num">${duration(r.duration_ms)}</td><td class="num nowrap">${tries}</td><td class="small errc">${err}</td><td class="small nowrap">${logsCell}</td></tr>`;
}

function selbarHtml(rep, logs, st) {
  const n = st.chosen.size;
  const b = sum([...st.chosen].map((k) => logOf(logs, k)?.bytes));
  return html`<span class="small">${n} ${t("phrase.selected", "selected")}${n && isNum(b) ? ` · ${bytes(b)}` : ""}</span><button class="btn ghost" data-ract="logs"${n ? "" : " disabled"}>${t("xp.deleteLogsBtn", "Delete logs")}</button><span class="small muted">${rep.live ? t("runs.liveHint", "Logs can be deleted once the experiment run ends.") : t("runs.selHint", "Deletes the logs only. Scores, checks, diffs and final answers stay, and the scores do not change.")}</span>`;
}

/**
 * The Runs table's events: filters, selection, and Delete logs. `src.get()` gives the report and
 * the logs on screen; `src.reloadLogs()` reads the logs again and redraws the page.
 */
export function installRuns(main, ctx, src) {
  const st = { f: { status: "all", subject: "", bm: "", q: "" }, chosen: new Set() };
  const refresh = () => {
    const { rep, logs } = src.get();
    for (const k of [...st.chosen]) if (!rep.runs.some((r) => r.key === k && selectable(rep, logs, r))) st.chosen.delete(k);
    const set = (id, h) => {
      const el = main.querySelector(id);
      if (el) el.innerHTML = String(h);
    };
    set("#runs-chips", chipsHtml(rep, st));
    set("#runs-table", tableHtml(rep, logs, st));
    set("#runs-selbar", selbarHtml(rep, logs, st));
  };
  const onClick = async (e) => {
    // A click on a row's checkbox selects it; it must not open the run (the router follows data-href).
    if (e.target.closest?.("#runs td.sel, #runs th.sel")) {
      e.stopPropagation();
      return;
    }
    const chip = e.target.closest?.("[data-rchip]");
    if (chip) {
      st.f.status = chip.dataset.rchip;
      return refresh();
    }
    const act = e.target.closest?.("[data-ract]");
    if (act && !act.disabled) await deleteLogs(act);
  };
  const onChange = (e) => {
    const { rep, logs } = src.get();
    const cb = e.target.closest?.("input[data-rsel]");
    if (cb) {
      const keys = cb.dataset.rsel === "*" ? shown(rep, st.f).filter((r) => selectable(rep, logs, r)).map((r) => r.key) : [cb.dataset.rsel];
      for (const k of keys) cb.checked ? st.chosen.add(k) : st.chosen.delete(k);
      return refresh();
    }
    const f = e.target.closest?.("select[data-rf]");
    if (f) {
      st.f[f.dataset.rf] = f.value;
      refresh();
    }
  };
  const onInput = (e) => {
    if (e.target.dataset?.rf !== "q") return;
    st.f.q = e.target.value;
    const { rep, logs } = src.get();
    const el = main.querySelector("#runs-table");
    if (el) el.innerHTML = String(tableHtml(rep, logs, st));
  };
  async function deleteLogs(btn) {
    const { rep, logs } = src.get();
    const keys = [...st.chosen];
    const b = sum(keys.map((k) => logOf(logs, k)?.bytes)) ?? 0;
    const box = modal();
    const ok = await box
      .show(
        html`<h3>${tf("runs.confirmTitle", "Delete the logs of {n}?", { n: count(keys.length, "run") })}</h3><div class="small mono" style="margin:6px 0 10px;max-height:160px;overflow:auto">${keys.map((k) => html`<div>${k}</div>`)}</div><div><b>${t("phrase.cannotUndo", "This cannot be undone.")}</b> Goes: ${bytes(b)} of logs (raw streams, transcripts, stderr, the judges' logs and the work folders).</div><div style="margin-top:6px">Stays: scores, checks, diffs, final answers, prompts and the judges' verdicts. <b>The scores of ${rep.experiment} do not change.</b> A retry of one of these runs runs it again.</div>`,
        [t("phrase.cancel", "Cancel"), t("xp.deleteLogsBtn", "Delete logs")],
      )
      .finally(() => box.close());
    if (!ok) return;
    btn.disabled = true;
    try {
      await api.deleteLogs({ ref: rep.ref, keys });
      st.chosen.clear();
    } catch (err) {
      const box2 = modal();
      await box2.show(html`<span class="proof" style="display:block">${err.message}</span>`, [t("phrase.close", "Close")]).finally(() => box2.close());
    }
    await src.reloadLogs();
  }
  main.addEventListener("click", onClick);
  main.addEventListener("change", onChange);
  main.addEventListener("input", onInput);
  ctx.onLeave(() => {
    main.removeEventListener("click", onClick);
    main.removeEventListener("change", onChange);
    main.removeEventListener("input", onInput);
  });
  return { state: st };
}
