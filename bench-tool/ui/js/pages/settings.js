// Settings (f-logs/settings.html, docs/design/logs-usage.md). At /settings: the global log
// retention, what counts as logs, when cleanup runs, and Clean up now with its dry run first. At
// /p/<id>/settings: the project's optional override of the retention, and Reset to global.
import { api } from "../api.js";
import { bytes, count, html, isNum, isoStamp, shortDate } from "../format.js";
import { defLabel } from "../glossary.js";
import { header } from "../parts.js";
import { projectId } from "../project.js";
import { modal } from "../retry.js";
import { getRoot } from "../root.js";
import { t, tf } from "../theme.js";

const DEFAULT_DAYS = 7;

export async function render(main, ctx) {
  return projectId() ? projectPage(main, ctx) : globalPage(main, ctx);
}

/** The days input's value: a whole number ≥ 1, null for empty (keep forever), or an error. */
function parseDays(raw) {
  const s = raw.trim();
  if (!s) return { days: null };
  if (!/^\d+$/.test(s) || Number(s) < 1) return { error: t("settings.badDays", "Days must be a whole number of 1 or more, or empty to keep logs forever.") };
  return { days: Number(s) };
}

const daysText = (d) => (isNum(d) ? count(d, "day") : t("settings.forever", "forever"));

function foreverWarning(logsBytes, where) {
  return html`<div class="warnbox"><b>⚠ ${t("settings.foreverTitle", "Logs will be kept forever.")}</b> ${t("settings.foreverBody", "Nothing deletes them, so storage keeps growing with every run.")} ${tf("settings.foreverNow", "Logs use {size} {where} now.", { size: bytes(logsBytes ?? 0), where })}</div>`;
}

const WHAT = () => html`<div class="whatlogs"><p><b>${t("settings.logsAre", "What counts as logs")}:</b> each run's and each step's <span class="mono">raw.jsonl</span>, <span class="mono">transcript.md</span> and <span class="mono">stderr.log</span>; the same three files of each judge; <span class="mono">bench.log</span>; the run's work folder; and <span class="mono">retries/</span>.</p><p><b>${t("settings.kept", "Always kept")}:</b> <span class="mono">run.json</span>, <span class="mono">summary.json</span>, <span class="mono">experiment.yaml</span>, <span class="mono">prompt.md</span>, <span class="mono">final.md</span>, <span class="mono">diff.patch</span>, <span class="mono">diff.stat</span>, the checks' results, and the judges' answers and verdicts. Scores never change when logs go.</p></div>`;

// ---- global ----

async function globalPage(main, ctx) {
  ctx.title("settings");
  let s = await api.settings();
  const S = { raw: isNum(s.log_retention_days) ? String(s.log_retention_days) : "", note: null, preview: null, busy: false };
  const draw = () => {
    const parsed = parseDays(S.raw);
    const dirty = !parsed.error && parsed.days !== s.log_retention_days;
    ctx.patch(html`${header({ kicker: t("settings.kicker", "Settings"), title: t("settings.title", "Log retention"), meta: html`${t("settings.globalMeta", "For every project on this machine")} · <span class="mono small">${s.path ?? ""}</span>` })}
<div class="setpage">
<div class="sechead">${t("settings.default", "Default retention")}</div>
<div class="setrow"><label class="k" for="days">${defLabel("retention", t("settings.keepFor", "Keep logs for"))}</label><input id="days" data-set="days" inputmode="numeric" value="${S.raw}" placeholder="${t("settings.emptyForever", "forever")}" spellcheck="false"><span>${t("word.days", "days")}</span><button class="btn" data-sact="save"${dirty && !S.busy ? "" : " disabled"}>${t("phrase.save", "Save")}</button></div>
<p class="small">${tf("settings.defaultHint", "The default is {n} days. Leave it empty to keep logs forever. An experiment run's logs are deleted that many days after it finished; a running one is never touched.", { n: DEFAULT_DAYS })}</p>
${parsed.error ? html`<div class="proof" style="display:block">${parsed.error}</div>` : ""}
${!parsed.error && parsed.days === null ? foreverWarning(s.logs_bytes, t("settings.allProjects", "across every project")) : ""}
${S.note ? html`<div class="${S.note.bad ? "errbox" : "okbox"}">${S.note.msg}</div>` : ""}
<p class="small">${t("settings.overrideHint", "A project can override this on its own settings page: the project settings link beside its name in the masthead.")}</p>
${WHAT()}
<div class="sechead">${t("settings.when", "When cleanup runs")}</div>
<p>${t("settings.whenBody", "When the bench UI service starts, and then every hour, for every listed project. From a shell, bench logs clean does the same for the current project (add --dry-run to only see what it would delete). Deleted logs cannot be recovered.")}</p>
<div class="sechead">${t("settings.cleanNow", "Clean up now")}</div>
<p>${t("settings.cleanBody", "Runs the cleanup now instead of waiting for the next hour. You see what it would delete first.")}</p>
<button class="btn" data-sact="preview"${S.busy ? " disabled" : ""}>${t("settings.cleanBtn", "Clean up now…")}</button>
</div>`);
  };
  const save = async () => {
    const parsed = parseDays(S.raw);
    if (parsed.error) return;
    S.busy = true;
    draw();
    try {
      s = await api.saveSettings({ log_retention_days: parsed.days });
      S.raw = isNum(s.log_retention_days) ? String(s.log_retention_days) : "";
      S.note = { bad: false, msg: tf("settings.saved", "Saved: logs are kept for {d}.", { d: daysText(s.log_retention_days) }) };
    } catch (err) {
      S.note = { bad: true, msg: err.message };
    }
    S.busy = false;
    draw();
  };
  const clean = async () => {
    S.busy = true;
    draw();
    try {
      const p = await api.logsPreview();
      const items = (p.projects ?? []).flatMap((pr) => (pr.items ?? []).map((it) => ({ ...it, project: pr.name ?? pr.id })));
      const box = modal();
      if (!items.length) {
        await box.show(html`<h3>${t("settings.nothing", "Nothing to clean up")}</h3><div>${t("settings.nothingBody", "No finished experiment run is older than its retention.")}</div>`, [t("phrase.close", "Close")]).finally(() => box.close());
      } else {
        const ok = await box
          .show(
            html`<h3>${tf("settings.previewTitle", "Delete the logs of {n}?", { n: count(items.length, "experiment run") })}</h3><div class="plan">${bytes(p.bytes)} ${t("settings.ofLogs", "of logs")}</div><div class="small" style="max-height:220px;overflow:auto;margin:8px 0"><table class="bt"><tbody>${items.map((it) => html`<tr><td>${it.project}</td><td class="mono">${it.ref}</td><td class="num">${shortDate(isoStamp(it.finished_at))}</td><td class="num">${bytes(it.bytes)}</td></tr>`)}</tbody></table></div><div class="small">${t("settings.previewStays", "Scores, checks, diffs and final answers stay. This cannot be undone.")}</div>`,
            [t("phrase.cancel", "Cancel"), tf("settings.deleteBytes", "Delete {size}", { size: bytes(p.bytes) })],
          )
          .finally(() => box.close());
        if (ok) {
          const out = await api.logsClean();
          S.note = { bad: false, msg: tf("settings.cleaned", "Deleted {size} of logs.", { size: bytes(out.bytes) }) };
          s = await api.settings();
        }
      }
    } catch (err) {
      S.note = { bad: true, msg: err.message };
    }
    S.busy = false;
    draw();
  };
  wire(main, ctx, { draw, S, save, clean });
  draw();
  ctx.setRedraw(draw);
}

// ---- project ----

const DEFAULT_SHARE = 0.5;
/** The min share as the percent the box shows. */
const sharePct = (s) => String(Math.round((s.standings_min_share ?? DEFAULT_SHARE) * 100));
/** The box's percent: a whole number 1–100, or an error. */
function parseShare(raw) {
  const v = raw.trim();
  if (!/^\d+$/.test(v) || Number(v) < 1 || Number(v) > 100) return { error: t("settings.badShare", "The share must be a whole percent from 1 to 100.") };
  return { share: Number(v) / 100 };
}
/** "50% of 10 benchmarks: a model needs 5" — the minimum is never below 2. */
function shareLine(share, benchmarks) {
  const n = Math.max(2, Math.ceil(share * (benchmarks ?? 0)));
  return tf("settings.shareLine", "{p}% of {total}: a model needs {n}", { p: Math.round(share * 100), total: count(benchmarks ?? 0, "benchmark"), n });
}

/** The standings' minimum to rank: the share of benchmarks a row needs head-to-heads on, with what it means here. */
function shareSection(s, S) {
  const v = parseShare(S.share);
  const dirty = !v.error && v.share !== s.standings_min_share;
  return html`<div class="sechead">${t("settings.standings", "Standings · minimum to rank")}</div>
<div class="setrow"><label class="k" for="share">${defLabel("minShare", t("settings.minShare", "Minimum share"))}</label><input id="share" data-set="share" inputmode="numeric" value="${S.share}" spellcheck="false"><span>%</span><button class="btn" data-sact="share-save"${dirty && !S.busy ? "" : " disabled"}>${t("phrase.save", "Save")}</button>${s.standings_min_share_set ? html`<button class="btn ghost" data-sact="share-reset"${S.busy ? " disabled" : ""}>${tf("settings.shareReset", "Reset to {p}%", { p: DEFAULT_SHARE * 100 })}</button>` : ""}</div>
<p class="small">${v.error ? html`<span class="proof">${v.error}</span>` : html`<b>${shareLine(v.share, s.benchmarks)}</b>`} ${t("settings.shareWhy", "scored head-to-heads on that many benchmarks before it is ranked on the Experiments page; below that it is listed as unranked. The default is 50%.")}</p>
${S.shareNote ? html`<div class="${S.shareNote.bad ? "errbox" : "okbox"}">${S.shareNote.msg}</div>` : ""}`;
}

async function projectPage(main, ctx) {
  ctx.title("project settings");
  let [s, root] = await Promise.all([api.projectSettings(), getRoot()]);
  const overridden = () => "retention_days" in s;
  const S = { mode: overridden() ? "own" : "global", raw: overridden() && isNum(s.retention_days) ? String(s.retention_days) : "", share: sharePct(s), note: null, shareNote: null, busy: false };
  const draw = () => {
    const parsed = parseDays(S.raw);
    const want = S.mode === "global" ? undefined : parsed.days;
    const dirty = S.mode === "global" ? overridden() : !parsed.error && (!overridden() || s.retention_days !== want);
    const name = root?.name ?? projectId();
    ctx.patch(html`${header({ kicker: tf("settings.projectKicker", "{project} · settings", { project: name }), title: t("settings.projectTitle2", "Settings for this project"), meta: html`${t("settings.optional", "Optional.")} ${tf("settings.projectMeta", "This project follows the global setting, {d} (the default is {n} days), unless you set an override here.", { d: daysText(s.global_days), n: DEFAULT_DAYS })} <a href="/settings">${t("settings.globalLink", "Global settings →")}</a>` })}
<div class="setpage">
<div class="sechead">${t("settings.retentionOverride", "Log retention · override")}</div>
<label class="setrow radio"><input type="radio" name="mode" data-set="mode" value="global"${S.mode === "global" ? " checked" : ""}><span>${tf("settings.useGlobal", "Use the global setting ({d})", { d: daysText(s.global_days) })}</span></label>
<label class="setrow radio"><input type="radio" name="mode" data-set="mode" value="own"${S.mode === "own" ? " checked" : ""}><span>${defLabel("retention", t("settings.keepFor", "Keep logs for"))}</span><input id="days" data-set="days" inputmode="numeric" value="${S.raw}" placeholder="${t("settings.emptyForever", "forever")}" spellcheck="false"${S.mode === "own" ? "" : " disabled"}><span>${t("word.days", "days")}</span></label>
<div class="setrow"><button class="btn" data-sact="save"${dirty && !S.busy && !(S.mode === "own" && parsed.error) ? "" : " disabled"}>${t("phrase.save", "Save")}</button>${overridden() ? html`<button class="btn ghost" data-sact="reset"${S.busy ? " disabled" : ""}>${t("settings.reset", "Reset to global")}</button>` : ""}<span class="small">${tf("settings.effective", "Now: logs are kept for {d}{src}.", { d: daysText(s.effective_days), src: overridden() ? "" : t("settings.fromGlobal", ", from the global setting") })} ${tf("settings.projectLogs", "This project's logs use {size}.", { size: bytes(s.logs_bytes ?? 0) })}</span></div>
${S.mode === "own" && parsed.error ? html`<div class="proof" style="display:block">${parsed.error}</div>` : ""}
${S.mode === "own" && !parsed.error && parsed.days === null ? foreverWarning(s.logs_bytes, t("settings.inProject", "in this project")) : ""}
${S.note ? html`<div class="${S.note.bad ? "errbox" : "okbox"}">${S.note.msg}</div>` : ""}
<p class="small">${t("settings.writesYaml", "Saved as logs: retention_days in this project's bench.yaml; the rest of the file, comments included, stays as it is.")}</p>
${shareSection(s, S)}
${WHAT()}
</div>`);
  };
  const post = async (body, msg) => {
    S.busy = true;
    draw();
    try {
      s = await api.saveProjectSettings(body);
      S.mode = overridden() ? "own" : "global";
      S.raw = overridden() && isNum(s.retention_days) ? String(s.retention_days) : "";
      S.note = { bad: false, msg: msg() };
    } catch (err) {
      S.note = { bad: true, msg: err.message };
    }
    S.busy = false;
    draw();
  };
  const reset = () => post({ reset: true }, () => tf("settings.resetDone", "Reset: this project follows the global setting, {d}.", { d: daysText(s.global_days) }));
  const save = () => {
    if (S.mode === "global") return reset();
    const parsed = parseDays(S.raw);
    if (parsed.error) return;
    return post({ retention_days: parsed.days }, () => tf("settings.savedProject", "Saved: this project keeps logs for {d}.", { d: daysText(s.retention_days) }));
  };
  const shareSave = async () => {
    const v = parseShare(S.share);
    if (v.error) return;
    await postShare({ standings_min_share: v.share });
  };
  const shareReset = () => postShare({ reset_standings: true });
  const postShare = async (body) => {
    S.busy = true;
    draw();
    try {
      s = await api.saveProjectSettings(body);
      S.share = sharePct(s);
      S.shareNote = { bad: false, msg: tf("settings.shareSaved", "Saved: {line}.", { line: shareLine(s.standings_min_share, s.benchmarks) }) };
    } catch (err) {
      S.shareNote = { bad: true, msg: err.message };
    }
    S.busy = false;
    draw();
  };
  wire(main, ctx, { draw, S, save, reset, acts: { "share-save": shareSave, "share-reset": shareReset } });
  draw();
  ctx.setRedraw(draw);
}

/** The pages' events: typing in the days box redraws without losing the caret; buttons act. */
function wire(main, ctx, { draw, S, save, clean, reset, acts = {} }) {
  const keepCaret = () => {
    const a = document.activeElement;
    const id = ["days", "share"].includes(a?.id) ? a.id : null;
    const pos = id ? a.selectionStart : null;
    draw();
    if (pos !== null) {
      const el = main.querySelector(`#${id}`);
      el?.focus();
      el?.setSelectionRange(pos, pos);
    }
  };
  const onInput = (e) => {
    const k = e.target.dataset?.set;
    if (k !== "days" && k !== "share") return;
    if (k === "days") S.raw = e.target.value;
    else {
      S.share = e.target.value;
      S.shareNote = null;
    }
    S.note = null;
    keepCaret();
  };
  const onChange = (e) => {
    if (e.target.dataset?.set !== "mode") return;
    S.mode = e.target.value;
    S.note = null;
    draw();
    if (S.mode === "own") main.querySelector("#days")?.focus();
  };
  const onClick = async (e) => {
    const b = e.target.closest?.("[data-sact]");
    if (!b || b.disabled) return;
    if (b.dataset.sact === "save") await save();
    else if (b.dataset.sact === "preview") await clean();
    else if (b.dataset.sact === "reset") await reset();
    else await acts[b.dataset.sact]?.();
  };
  const onKey = (e) => {
    if (e.key !== "Enter") return;
    if (e.target.id === "days") save();
    else if (e.target.id === "share") acts["share-save"]?.();
  };
  main.addEventListener("input", onInput);
  main.addEventListener("change", onChange);
  main.addEventListener("click", onClick);
  main.addEventListener("keydown", onKey);
  ctx.onLeave(() => {
    main.removeEventListener("input", onInput);
    main.removeEventListener("change", onChange);
    main.removeEventListener("click", onClick);
    main.removeEventListener("keydown", onKey);
  });
}
