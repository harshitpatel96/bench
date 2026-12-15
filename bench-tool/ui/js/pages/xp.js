// Experiment (f-logs/experiment.html): one experiment's runs by date. Stat strip, the score per
// subject across dated runs, and the experiment-runs table, whose selection deletes whole
// experiment runs or only their logs (docs/design/logs-usage.md). A running one cannot be selected.
import { api } from "../api.js";
import { slope } from "../charts.js";
import { bytes, color, count, credits, esc, html, isNum, longDate, money, num, shortDate, stampLabel, sum, swatch } from "../format.js";
import { defTh } from "../glossary.js";
import { checksBadge, empty, fig, header, retentionText, statline } from "../parts.js";
import { base } from "../project.js";
import { modal } from "../retry.js";
import { t, tf } from "../theme.js";

export async function render(main, ctx) {
  const name = ctx.params.name;
  ctx.title(name);
  let data = await api.experimentRuns(name);
  const chosen = new Set();
  let note = null;
  const draw = () => {
    const live = new Set(data.rows.filter((r) => r.status === "running").map((r) => r.ref));
    for (const ref of [...chosen]) if (live.has(ref) || !data.rows.some((r) => r.ref === ref)) chosen.delete(ref);
    ctx.patch(page(name, data.rows, chosen, note));
  };
  const reload = async () => {
    data = await api.experimentRuns(name);
    draw();
  };
  draw();
  ctx.setRedraw(draw);
  ctx.every(5000, async () => {
    if (data.rows.some((r) => r.status === "running")) await reload();
  });

  const onChange = (e) => {
    const cb = e.target.closest?.("input[data-xsel]");
    if (!cb) return;
    const selectable = data.rows.filter((r) => r.status !== "running").map((r) => r.ref);
    if (cb.dataset.xsel === "*") for (const ref of selectable) cb.checked ? chosen.add(ref) : chosen.delete(ref);
    else cb.checked ? chosen.add(cb.dataset.xsel) : chosen.delete(cb.dataset.xsel);
    note = null;
    draw();
  };
  const onClick = async (e) => {
    const b = e.target.closest?.("[data-xact]");
    if (!b || b.disabled) return;
    const rows = data.rows.filter((r) => chosen.has(r.ref));
    if (!rows.length) return;
    const whole = b.dataset.xact === "delete";
    const ok = await confirmDelete(rows, whole);
    if (!ok) return;
    b.disabled = true;
    try {
      const refs = rows.map((r) => r.ref);
      const out = whole ? await api.deleteResults(refs) : await api.deleteLogs({ refs });
      note = { bad: false, msg: whole ? `Deleted ${count(out.deleted?.length ?? refs.length, "experiment run")}, ${bytes(out.bytes)}.` : `Deleted the logs of ${count(refs.length, "experiment run")}, ${bytes(out.bytes)}. Scores stay as they were.` };
      chosen.clear();
    } catch (err) {
      note = { bad: true, msg: err.message };
    }
    await reload();
  };
  main.addEventListener("change", onChange);
  main.addEventListener("click", onClick);
  ctx.onLeave(() => {
    main.removeEventListener("change", onChange);
    main.removeEventListener("click", onClick);
  });
}

/** The confirm box: exactly what goes, and for Delete logs, that the scores stay. */
function confirmDelete(rows, whole) {
  const runs = sum(rows.map((r) => r.runs)) ?? 0;
  const logs = sum(rows.map((r) => r.logs_bytes)) ?? 0;
  const list = html`<div class="small mono" style="margin:6px 0 10px">${rows.map((r) => html`<div>${r.ref}</div>`)}</div>`;
  const body = whole
    ? html`<h3>${tf("xp.confirmDelete", "Delete {n}?", { n: count(rows.length, "experiment run") })}</h3>${list}<div><b>${t("phrase.cannotUndo", "This cannot be undone.")}</b> The folders go whole: ${count(runs, "run")} with their scores, checks, diffs and final answers, and ${bytes(logs)} of logs. The Experiments page, Compare and this page lose them.</div>`
    : html`<h3>${tf("xp.confirmLogs", "Delete the logs of {n}?", { n: count(rows.length, "experiment run") })}</h3>${list}<div><b>${t("phrase.cannotUndo", "This cannot be undone.")}</b> Goes: ${bytes(logs)} of logs over ${count(runs, "run")} (raw streams, transcripts, stderr, judges' logs, bench.log, work folders and retries/).</div><div style="margin-top:6px">Stays: scores, checks, diffs, final answers, prompts and the judges' verdicts. <b>The scores do not change.</b> A retry of a run without logs runs it again.</div>`;
  const box = modal();
  return box.show(body, [t("phrase.cancel", "Cancel"), whole ? t("xp.deleteBtn", "Delete") : t("xp.deleteLogsBtn", "Delete logs")]).finally(() => box.close());
}

/** A subject's score of one experiment run: the final score, else its checks score marked as checks. */
function subjScore(s) {
  if (isNum(s.score)) return { value: s.score, checks: false };
  if (isNum(s.checks)) return { value: s.checks, checks: true };
  return { value: null, checks: false };
}

function page(name, rows, chosen, note) {
  const settled = rows.filter((r) => r.status !== "running");
  const latest = settled[0] ?? rows[0] ?? null;
  const labels = [...new Set(rows.flatMap((r) => r.subjects.map((s) => s.label)))];
  for (const l of labels) color(l);
  const totalCost = sum(rows.map((r) => r.cost_usd));
  const totalCredits = sum(rows.map((r) => r.credits));
  const totalLogs = sum(rows.map((r) => r.logs_bytes));
  const latestSubj = latest ? latest.subjects.map((s) => ({ label: s.label, ...subjScore(s) })).filter((s) => isNum(s.value)) : [];
  const anyChecks = latestSubj.some((s) => s.checks);

  const stats = statline([
    { k: t("xp.stat.runs", "Experiment runs"), def: "xpRuns", v: rows.length, small: rows.some((r) => r.status === "running") ? `(${rows.filter((r) => r.status === "running").length} ${t("status.live", "live")})` : "" },
    { k: anyChecks ? t("xp.stat.latestChecks", "Latest score (checks only)") : t("xp.stat.latest", "Latest score"), def: "xpLatest", v: latestSubj.length ? html`${latestSubj.map((s, i) => html`${i ? html`<span class="small"> · </span>` : ""}${swatch(s.label, null)}${num(s.value)}<small> ${s.label}</small>`)}` : "—" },
    { k: t("xp.stat.spend", "Spend"), def: "xpSpend", v: money(totalCost), small: isNum(totalCredits) && totalCredits > 0 ? `+ ${credits(totalCredits)}` : "" },
    { k: t("xp.stat.logs", "Logs on disk"), def: "logsDisk", v: bytes(totalLogs ?? 0) },
  ]);

  // Fig 1: each subject's score across the dated experiment runs, oldest first (checks when no judge scored).
  const dated = settled.filter((r) => r.subjects.some((s) => isNum(subjScore(s).value))).reverse();
  let fig1 = "";
  if (dated.length > 1) {
    // Runs on one day show their time; runs in the same minute show their seconds too.
    const colLabel = (r) => {
      if (dated.filter((o) => shortDate(o.timestamp) === shortDate(r.timestamp)).length < 2) return shortDate(r.timestamp);
      return dated.filter((o) => stampLabel(o.timestamp) === stampLabel(r.timestamp)).length < 2 ? stampLabel(r.timestamp) : `${stampLabel(r.timestamp)}:${r.timestamp.slice(-2)}`;
    };
    const cols = dated.map(colLabel);
    const series = labels.map((label) => {
      const pts = dated.map((r) => {
        const s = r.subjects.find((x) => x.label === label);
        return s ? subjScore(s) : { value: null, checks: false };
      });
      return {
        label,
        color: color(label),
        values: pts.map((p) => p.value),
        tips: pts.map((p, i) => `<b>${esc(label)}</b><br>${esc(cols[i])}: ${num(p.value)}${p.checks ? " (checks only)" : ""}`),
        titles: pts.map((p, i) => `${label} · ${cols[i]}: ${num(p.value)}`),
      };
    });
    const checksOnly = dated.some((r) => r.subjects.some((s) => !isNum(s.score) && isNum(s.checks)));
    fig1 = fig({
      no: 1,
      title: t("xp.fig1", "Score per subject across experiment runs"),
      sub: html`${count(dated.length, "experiment run")}, oldest first · ${t("phrase.hoverPoint", "hover a point for the model")}${checksOnly ? html` · ${t("xp.fig1.checks", "a run no judge scored plots its checks score")}` : ""}`,
      body: slope(cols, series, { width: 900, height: 260 }),
    });
  }

  const nSel = chosen.size;
  const selectable = rows.filter((r) => r.status !== "running");
  const allOn = selectable.length > 0 && selectable.every((r) => chosen.has(r.ref));
  const table = rows.length
    ? html`<div class="wrapx"><table class="bt xruns"><thead><tr><th><input type="checkbox" data-xsel="*" aria-label="Select all"${allOn ? " checked" : ""}${selectable.length ? "" : " disabled"}></th><th>${t("xp.col.date", "Date")}</th><th>${t("xp.col.status", "Status")}</th><th class="num">${t("word.Runs", "Runs")}</th>${defTh("bestRun", t("stat.best", "Best subject"))}${defTh("xpSpend", t("stat.cost", "Cost"), "num")}${defTh("logsDisk", t("xp.col.logs", "Logs"), "num")}${defTh("logsUntil", t("xp.col.retention", "Retention"))}</tr></thead><tbody>${rows.map((r) => row(r, chosen))}</tbody></table></div>
<div class="selbar"><span class="small">${nSel} ${t("phrase.selected", "selected")}${nSel ? html` · ${bytes(sum(rows.filter((r) => chosen.has(r.ref)).map((r) => r.logs_bytes)) ?? 0)} ${t("xp.ofLogs", "of logs")}` : ""}</span><button class="btn ghost" data-xact="logs"${nSel ? "" : " disabled"}>${t("xp.deleteLogsBtn", "Delete logs")}</button><button class="btn danger" data-xact="delete"${nSel ? "" : " disabled"}>${t("xp.deleteBtn", "Delete")}</button><span class="small muted">${t("xp.selHint", "Delete logs keeps every score; Delete removes the experiment runs. A running one cannot be selected.")}</span></div>`
    : empty(html`This experiment has no experiment runs left. <a href="${base()}/run">Run it →</a>`);

  const meta = labels.length ? html`${t("xp.comparing", "Comparing")} ${labels.map((l, i) => html`${i ? " · " : ""}<b>${l}</b>`)}${latest ? html` · ${t("xp.latest", "latest")} ${longDate(latest.timestamp)}` : ""}` : null;
  return html`${header({ kicker: t("xp.kicker", "Experiment"), title: name, meta })}${stats}
${note ? html`<div class="${note.bad ? "errbox" : "okbox"}">${note.bad ? html`<b>✗</b> ` : ""}${note.msg}</div>` : ""}
${fig1 ? html`<div class="grid">${fig1}</div>` : ""}
<div class="sechead">${t("xp.table", "Experiment runs")}</div>
${table}`;
}

function row(r, chosen) {
  const running = r.status === "running";
  const c = r.counts ?? {};
  const failed = (c.failed ?? 0) + (c.timeout ?? 0);
  const jf = c.judge_failed ?? 0;
  const runsCell = html`${c.done ?? 0} <span class="small">${t("status.done", "done")}</span>${jf ? html` · <span class="warnc">${jf} ${t("status.judge_failed", "judge failed")}</span>` : ""}${failed ? html` · <span class="neg">${failed} ${t("status.failed", "failed")}</span>` : ""}${running ? html` · <span class="small">${r.runs} ${t("word.total", "total")}</span>` : ""}`;
  const status = running ? html`<span class="live"></span>${t("status.live", "live")}` : html`<span class="${r.status === "done" ? "pos" : "neg"}">${t(`status.${r.status}`, r.status)}</span>`;
  // No subject has a final score (every judge failed): the best checks score, marked as checks.
  const byChecks = r.best ? null : r.subjects.filter((s) => isNum(s.checks)).sort((a, b) => b.checks - a.checks)[0];
  const best = r.best
    ? html`${swatch(r.best.subject, null)}<b>${r.best.subject}</b> <span class="small">${num(r.best.score)}</span>${r.best.checks_only ? checksBadge() : ""}`
    : byChecks
      ? html`${swatch(byChecks.label, null)}<b>${byChecks.label}</b> <span class="small">${num(byChecks.checks)}</span>${checksBadge()}`
      : html`<span class="muted">—</span>`;
  const cost = html`${money(r.cost_usd)}${isNum(r.credits) && r.credits > 0 ? html` <span class="small">+ ${credits(r.credits)}</span>` : ""}`;
  const logs = r.logs_deleted ? html`<span class="muted">${t("logs.deletedShort", "deleted")}</span>` : bytes(r.logs_bytes);
  return html`<tr class="${chosen.has(r.ref) ? "sel" : ""}${running ? " off" : ""}"><td><input type="checkbox" data-xsel="${r.ref}"${chosen.has(r.ref) ? " checked" : ""}${running ? html` disabled title="${t("xp.runningNoSel", "running: cannot be deleted until it ends")}"` : ""}></td><td class="nowrap"><a href="${base()}/e/${r.ref}"><b>${longDate(r.timestamp)}</b></a> <span class="small">${r.timestamp.slice(9, 11)}:${r.timestamp.slice(11, 13)}:${r.timestamp.slice(13, 15)}</span></td><td>${status}</td><td class="num nowrap">${runsCell}</td><td class="nowrap">${best}</td><td class="num nowrap">${cost}</td><td class="num">${logs}</td><td class="small nowrap">${retentionText(r)}</td></tr>`;
}
