// The log endpoints of the bench UI (docs/design/logs-usage.md): the Experiment page's rows, a run's
// log events, deleting logs and experiment runs, the retention preview and cleanup, and the global
// and per-project retention settings. api.ts routes to these; the cleanup timer of `bench ui` too.
import fs from "node:fs";
import path from "node:path";
import { type Obj, loadCatalog } from "../catalog";
import { readEvents } from "../events";
import { RunningError, cleanLogs, cleanPlan, deleteExperimentRun, deleteLogs, experimentLogs, logsUntil } from "../logs";
import { type Project, projectStatus, readProjects } from "../projects";
import { type Summary, loadSummary, resultDirs } from "../results";
import { readRootConfig, rootConfig, runsRoot, withRoot } from "../root";
import { DEFAULT_MIN_SHARE, MIN_SHARE, RETENTION, effectiveRetention, minShare, readSettings, retentionDays, settingsFile, writeProjectSetting, writeSettings } from "../settings";
import { HttpError, realInside, segment } from "./api";
import { readRecord, resultRows, resultStatus } from "./report";

/** The folder of `<experiment>/<timestamp>` and its summary; 404 when there is none. */
function experimentRun(exp: string, ts: string): { ref: string; dir: string; summary: Summary } {
  const root = runsRoot();
  const ref = `${segment(exp)}/${segment(ts)}`;
  const dir = realInside(root, path.join(root, ref));
  let summary: Summary;
  try {
    summary = loadSummary(dir);
  } catch {
    throw new HttpError(404, `no experiment run ${ref}`);
  }
  return { ref, dir, summary };
}

function refParts(ref: unknown): [string, string] {
  const parts = typeof ref === "string" ? ref.split("/") : [];
  if (parts.length !== 2) throw new HttpError(400, `ref must be "<experiment>/<timestamp>", not ${JSON.stringify(ref)}`);
  return [parts[0], parts[1]];
}

/** Runs `fn`; a RunningError is a 409 (the server answers any other UserError with a 400). */
function refusing<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof RunningError) throw new HttpError(409, e.message);
    throw e;
  }
}

function sumOrNull(xs: (number | null | undefined)[]): number | null {
  const v = xs.filter((x): x is number => typeof x === "number");
  return v.length ? v.reduce((a, b) => a + b, 0) : null;
}

// ---- Experiment page ----

/** GET experiments/<name>/runs: the experiment's runs, newest first, with their logs. */
export function experimentRuns(rawName: string) {
  const name = segment(rawName);
  const days = effectiveRetention(rootConfig());
  const root = runsRoot();
  const rows = resultRows(resultDirs(name), path.join(root, name));
  return {
    experiment: name,
    retention_days: days,
    rows: rows.map((row) => {
      const dir = path.join(root, row.experiment, row.timestamp);
      const s = loadSummary(dir);
      const logs = experimentLogs(dir, s);
      const subjects = row.subjects.map((x) => ({ label: x.label, score: x.score, checks: x.checks }));
      const top = row.subjects.filter((x) => x.score !== null).sort((a, b) => b.score! - a.score!)[0];
      const records = s.runs.map((r) => readRecord(dir, r.key));
      return {
        ref: row.ref,
        timestamp: row.timestamp,
        status: row.status,
        started_at: row.started_at,
        finished_at: row.finished_at,
        counts: row.counts,
        runs: row.runs,
        best: top ? { subject: top.label, score: top.score, checks_only: top.judge === null } : null,
        subjects,
        cost_usd: row.cost_usd,
        credits: sumOrNull(records.flatMap((r) => [r?.usage?.credits, r?.judge_usage?.credits])),
        logs_bytes: logs.bytes,
        logs_until: logsUntil(dir, s, days, logs),
        logs_deleted: logs.deleted,
        retention_days: days,
      };
    }),
  };
}

/** GET results/<exp>/<ts>/logs: the logs of an experiment run and of each of its runs. */
export function experimentRunLogs(exp: string, ts: string) {
  const { dir, summary } = experimentRun(exp, ts);
  const days = effectiveRetention(rootConfig());
  const logs = experimentLogs(dir, summary);
  const until = logsUntil(dir, summary, days, logs);
  return {
    logs_bytes: logs.bytes,
    retention_days: days,
    logs_until: until,
    logs_deleted: logs.deleted,
    runs: Object.fromEntries(Object.entries(logs.runs).map(([k, r]) => [k, { bytes: r.bytes, until: r.deleted ? null : until, deleted: r.deleted }])),
  };
}

// ---- Run log ----

function intParam(url: URL, name: string, min: number): number | undefined {
  const raw = url.searchParams.get(name);
  if (raw === null || raw === "") return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min) throw new HttpError(400, `${name} must be a whole number of at least ${min}`);
  return n;
}

/** GET results/<exp>/<ts>/runs/<key>/log?after=&judge=&step=: the run's events after a byte offset; none once its logs are deleted. */
export function runLog(exp: string, ts: string, rawKey: string, url: URL) {
  const { ref, dir, summary } = experimentRun(exp, ts);
  const key = rawKey.split("/").map(segment).join("/");
  if (!summary.runs.some((r) => r.key === key)) throw new HttpError(404, `no run ${key} in ${ref}`);
  const judgeRaw = url.searchParams.get("judge");
  const judge = judgeRaw ? segment(judgeRaw) : undefined;
  const step = intParam(url, "step", 1);
  const after = intParam(url, "after", 0);
  const runDir = path.join(dir, "runs", key);
  const rec = readRecord(dir, key);
  if (rec?.logs_deleted) return { events: [], offset: 0, done: true, logs_deleted: rec.logs_deleted };
  return readEvents(fs.existsSync(runDir) ? realInside(dir, runDir) : runDir, { judge, step, after });
}

// ---- Deletes ----

/** The refs of a body's `refs`, each an experiment run of this root that is not running; 409 when one is. */
function refsOf(b: Obj): { ref: string; dir: string }[] {
  if (!Array.isArray(b.refs) || !b.refs.length) throw new HttpError(400, "refs must be a non-empty list of <experiment>/<timestamp>");
  return b.refs.map((r) => {
    const { ref, dir, summary } = experimentRun(...refParts(r));
    // deleteLogs and deleteExperimentRun check again; this refuses before any of the list is deleted.
    if (resultStatus(summary) === "running") throw new HttpError(409, `${ref} is still running (pid ${summary.pid}); wait for it or cancel it first`);
    return { ref, dir };
  });
}

/** POST results/delete { refs }: deletes whole experiment runs. */
export function deleteResults(b: Obj) {
  const list = refsOf(b);
  let bytes = 0;
  for (const { dir } of list) bytes += refusing(() => deleteExperimentRun(dir));
  return { deleted: list.map((x) => x.ref), bytes };
}

/** POST logs/delete { refs } or { ref, keys }: deletes the logs of experiment runs, or of some runs of one. */
export function deleteLogsEndpoint(b: Obj) {
  if (b.ref !== undefined) {
    if (!Array.isArray(b.keys) || !b.keys.length || !b.keys.every((k) => typeof k === "string")) throw new HttpError(400, "keys must be a non-empty list of run keys");
    const [{ dir }] = refsOf({ refs: [b.ref] });
    return refusing(() => deleteLogs(dir, b.keys as string[], "user"));
  }
  let runs = 0;
  let bytes = 0;
  for (const { dir } of refsOf(b)) {
    const r = refusing(() => deleteLogs(dir, null, "user"));
    runs += r.runs;
    bytes += r.bytes;
  }
  return { runs, bytes };
}

// ---- Retention ----

/** Every log byte of this root's experiment runs. */
function rootLogsBytes(): number {
  let n = 0;
  for (const d of resultDirs()) {
    try {
      n += experimentLogs(d.dir).bytes;
    } catch {
      // A summary that cannot be read is left out.
    }
  }
  return n;
}

/** `fn` for each listed project that can be read, with that project as the root. */
function eachProject<T>(fn: (p: Project) => T): (T & { id: string; name: string })[] {
  const out: (T & { id: string; name: string })[] = [];
  for (const p of readProjects()) {
    if (projectStatus(p).status !== "ok") continue;
    out.push({ id: p.id, name: p.name, ...withRoot(readRootConfig(p.path, "walk"), () => fn(p)) });
  }
  return out;
}

/** GET /api/logs/preview, POST /api/logs/clean, and the cleanup of `bench ui`: every listed project. */
export function allProjectsClean(dryRun: boolean) {
  const projects = eachProject(() => (dryRun ? cleanPlan() : cleanLogs()));
  return { projects, bytes: projects.reduce((a, p) => a + p.bytes, 0), ...(dryRun ? {} : { deleted: true }) };
}

/** One cleanup of every listed project, each failure logged and the others carried on. */
export function cleanupNow(log: (line: string) => void = console.error): void {
  let list: Project[];
  try {
    list = readProjects();
  } catch (e) {
    log(`bench ui: log cleanup: ${(e as Error).message}`);
    return;
  }
  for (const p of list) {
    if (projectStatus(p).status !== "ok") continue;
    try {
      const r = withRoot(readRootConfig(p.path, "walk"), () => cleanLogs());
      if (r.items.length) log(`bench ui: log cleanup of "${p.id}": ${r.items.length} experiment run(s), ${r.bytes} bytes`);
    } catch (e) {
      log(`bench ui: log cleanup of "${p.id}": ${(e as Error).message}`);
    }
  }
}

const HOUR_MS = 3_600_000;

/** Cleans up once the server is answering, then hourly. */
export function startCleanup(): void {
  setTimeout(() => cleanupNow(), 0);
  setInterval(() => cleanupNow(), HOUR_MS);
}

// ---- Settings ----

/** GET /api/settings: the global retention, and every listed project's log bytes. */
export function globalSettings() {
  const s = readSettings();
  const projects = eachProject(() => ({ logs_bytes: rootLogsBytes() }));
  return { log_retention_days: s.log_retention_days, logs_bytes: projects.reduce((a, p) => a + p.logs_bytes, 0), path: settingsFile() };
}

/** POST /api/settings { log_retention_days }. */
export function saveGlobalSettings(b: Obj) {
  if (!Object.hasOwn(b, "log_retention_days")) throw new HttpError(400, "log_retention_days is required: a whole number of days, or null to keep logs forever");
  writeSettings({ log_retention_days: retentionDays(b.log_retention_days, "log_retention_days") });
  return globalSettings();
}

/**
 * GET settings of a project: its retention override (left out when bench.yaml has none), the
 * global value and the one that applies; the standings' minimum share (whether bench.yaml sets
 * it) and the project's benchmark count.
 */
export function projectSettings(cfg = rootConfig()) {
  const global = readSettings().log_retention_days;
  return {
    ...(cfg.retention_days === undefined ? {} : { retention_days: cfg.retention_days }),
    global_days: global,
    effective_days: effectiveRetention(cfg),
    logs_bytes: rootLogsBytes(),
    standings_min_share: cfg.min_share ?? DEFAULT_MIN_SHARE,
    standings_min_share_set: cfg.min_share !== undefined,
    benchmarks: loadCatalog(cfg.dir).benchmarks.length,
  };
}

/**
 * POST settings: `{ retention_days: N | null }` sets the retention override and `{ reset: true }`
 * removes it; `{ standings_min_share: 0 < x ≤ 1 }` sets the standings' minimum share and
 * `{ reset_standings: true }` removes it. One body may carry one of each.
 */
export function saveProjectSettings(b: Obj) {
  let cfg = rootConfig();
  if (!cfg.file) throw new HttpError(400, `${cfg.dir} has no bench.yaml to hold the override; run "bench init" there first`);
  const retention = b.reset === true ? { value: undefined } : Object.hasOwn(b, "retention_days") ? { value: retentionDays(b.retention_days, "retention_days") } : null;
  const share = b.reset_standings === true ? { value: undefined } : Object.hasOwn(b, "standings_min_share") ? { value: minShare(b.standings_min_share, "standings_min_share") } : null;
  if (!retention && !share) throw new HttpError(400, "send { retention_days: N | null } or { reset: true }, and/or { standings_min_share: 0 < x ≤ 1 } or { reset_standings: true }");
  if (retention) cfg = writeProjectSetting(cfg.dir, RETENTION, retention.value);
  if (share) cfg = writeProjectSetting(cfg.dir, MIN_SHARE, share.value);
  const next = cfg;
  return withRoot(next, () => projectSettings(next));
}
