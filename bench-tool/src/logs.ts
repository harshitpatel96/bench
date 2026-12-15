// Run logs: what counts as logs in a results folder, their size, deleting them (by the user or by
// retention), deleting whole experiment runs, and the retention cleanup. See
// docs/design/logs-usage.md. Deletes refuse while the experiment run's `bench run` is alive.
import fs from "node:fs";
import path from "node:path";
import { UserError, workRoot } from "./config";
import { type Summary, loadSummary, resultDirs, writeJson } from "./results";
import { rootConfig, runsRoot } from "./root";
import { type RetentionDays, effectiveRetention, readSettings } from "./settings";
import { readRecord, resultStatus } from "./ui/report";
import type { LogsDeleted } from "./types";

export type { LogsDeleted };

/** A delete asked of an experiment run whose `bench run` is still going. */
export class RunningError extends UserError {}

/** The log files of a run folder, a step folder, and a judge folder. */
export const LOG_FILES = ["raw.jsonl", "transcript.md", "stderr.log"];

const DAY_MS = 86_400_000;

/** Bytes under `p` without following symlinks (a link counts as itself); 0 when it is not there. */
export function treeBytes(p: string): number {
  const st = fs.lstatSync(p, { throwIfNoEntry: false });
  if (!st) return 0;
  if (!st.isDirectory()) return st.size;
  let n = 0;
  let names: string[];
  try {
    names = fs.readdirSync(p);
  } catch {
    return 0;
  }
  for (const name of names) n += treeBytes(path.join(p, name));
  return n;
}

function removeTree(p: string): number {
  const bytes = treeBytes(p);
  // rmSync removes symlinks as links and never descends through them.
  fs.rmSync(p, { recursive: true, force: true });
  return bytes;
}

function isInside(root: string, p: string): boolean {
  const rel = path.relative(root, p);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/**
 * The folder to delete for a run's `work_dir`: the run's own `<work root>/<id>/` when work_dir is
 * its `work/`, else work_dir itself. Null when it is gone or not under the work root of this
 * process, with symlinks in its parents resolved, so that a link cannot lead a delete outside.
 */
export function workTarget(workDir: string | null | undefined, root = workRoot()): string | null {
  if (!workDir || !path.isAbsolute(workDir)) return null;
  let realRoot: string;
  let parent: string;
  try {
    realRoot = fs.realpathSync(root);
    parent = fs.realpathSync(path.dirname(workDir));
  } catch {
    return null;
  }
  const target = path.join(parent, path.basename(workDir));
  if (!isInside(realRoot, target)) return null;
  const parts = path.relative(realRoot, target).split(path.sep);
  const pick = parts.length === 2 && parts[1] === "work" ? path.join(realRoot, parts[0]) : target;
  return fs.lstatSync(pick, { throwIfNoEntry: false }) ? pick : null;
}

/** The log files of one run folder: its own, its steps', and its judges'. Symlinked folders are not entered. */
function runLogFiles(runDir: string): string[] {
  const dirs = [runDir];
  for (const sub of ["steps", "judges"]) {
    let ents: fs.Dirent[] = [];
    try {
      ents = fs.readdirSync(path.join(runDir, sub), { withFileTypes: true });
    } catch {
      // No steps or judges.
    }
    for (const d of ents) if (d.isDirectory()) dirs.push(path.join(runDir, sub, d.name));
  }
  return dirs.flatMap((d) => LOG_FILES.map((f) => path.join(d, f))).filter((f) => fs.lstatSync(f, { throwIfNoEntry: false }));
}

function readJsonObject(file: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function deletedOf(v: unknown): LogsDeleted | null {
  if (!v || typeof v !== "object") return null;
  const d = v as Record<string, unknown>;
  return typeof d.at === "string" && (d.by === "retention" || d.by === "user") ? { at: d.at, by: d.by } : null;
}

/** The folder to delete for the work_dir in a run.json (see workTarget). */
function workOf(runJson: string): string | null {
  const w = readJsonObject(runJson)?.work_dir;
  return workTarget(typeof w === "string" ? w : null);
}

/** Run keys of `retries/<n>/`, each a folder holding run.json. */
function retriedRuns(dir: string): { key: string; dir: string }[] {
  const out: { key: string; dir: string }[] = [];
  const root = path.join(dir, "retries");
  const walk = (rel: string) => {
    let ents: fs.Dirent[];
    try {
      ents = fs.readdirSync(path.join(root, rel), { withFileTypes: true });
    } catch {
      return;
    }
    if (ents.some((d) => d.isFile() && d.name === "run.json")) {
      const [, ...key] = rel.split(path.sep);
      out.push({ key: key.join("/"), dir: path.join(root, rel) });
      return;
    }
    for (const d of ents) if (d.isDirectory()) walk(rel ? path.join(rel, d.name) : d.name);
  };
  walk("");
  return out;
}

export interface RunLogs {
  bytes: number;
  deleted: LogsDeleted | null;
}

export interface ExperimentLogs {
  /** Every log byte of the experiment run: runs, work folders, bench.log, retries/. */
  bytes: number;
  runs: Record<string, RunLogs>;
  /** Set when every run's logs are gone. */
  deleted: LogsDeleted | null;
}

const logsCache = new Map<string, { sig: string; logs: ExperimentLogs }>();

/** summary.json's and each run.json's mtime and size: an experiment run that is not running changes them when its logs change. */
function signature(dir: string, s: Summary): string {
  const stamp = (f: string) => {
    const st = fs.statSync(f, { throwIfNoEntry: false });
    return st ? `${st.mtimeMs}:${st.size}` : "-";
  };
  return [stamp(path.join(dir, "summary.json")), ...s.runs.map((r) => stamp(path.join(dir, "runs", r.key, "run.json")))].join(",");
}

/** The logs of the experiment run in `dir`; cached while it is not running and its summary and run.json files are unchanged. */
export function experimentLogs(dir: string, s: Summary = loadSummary(dir)): ExperimentLogs {
  const running = resultStatus(s) === "running";
  const sig = running ? "" : signature(dir, s);
  const hit = logsCache.get(dir);
  if (!running && hit?.sig === sig) return hit.logs;
  const runs: Record<string, RunLogs> = {};
  const work = new Set<string>();
  let bytes = treeBytes(path.join(dir, "bench.log")) + treeBytes(path.join(dir, "retries"));
  for (const r of s.runs) {
    const runDir = path.join(dir, "runs", r.key);
    const rec = readJsonObject(path.join(runDir, "run.json"));
    let n = runLogFiles(runDir).reduce((a, f) => a + treeBytes(f), 0);
    const w = workTarget(typeof rec?.work_dir === "string" ? rec.work_dir : null);
    if (w && !work.has(w)) {
      work.add(w);
      n += treeBytes(w);
    }
    runs[r.key] = { bytes: n, deleted: deletedOf(rec?.logs_deleted) };
    bytes += n;
  }
  for (const r of retriedRuns(dir)) {
    const w = workOf(path.join(r.dir, "run.json"));
    if (w && !work.has(w)) {
      work.add(w);
      bytes += treeBytes(w);
    }
  }
  const logs = { bytes, runs, deleted: deletedOf(s.logs_deleted) };
  if (!running) logsCache.set(dir, { sig, logs });
  return logs;
}

/** The results folder of `<experiment>/<timestamp>` under this root's results; a UserError when there is none. */
export function resultDirOf(ref: string): string {
  const parts = ref.split("/");
  if (parts.length !== 2 || parts.some((p) => !p || p.startsWith(".") || /[\\\0]/.test(p))) throw new UserError(`ref must be <experiment>/<timestamp>, not ${JSON.stringify(ref)}`);
  const root = runsRoot();
  const dir = path.join(root, ...parts);
  const st = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (!st?.isDirectory() || !fs.existsSync(path.join(dir, "summary.json"))) throw new UserError(`no experiment run ${ref}`);
  // The experiment folder itself must not be a link out of the results folder.
  if (!isInside(fs.realpathSync(root), fs.realpathSync(dir))) throw new UserError(`${ref} leaves the results folder`);
  return dir;
}

function assertNotRunning(dir: string, s: Summary): void {
  if (resultStatus(s) === "running") throw new RunningError(`${s.experiment}/${path.basename(dir)} is still running (pid ${s.pid}); wait for it or cancel it first`);
}

/** Keeps the usage that readRecord fills in from raw.jsonl, so that it outlives the file; usage with no figure is not written. */
function keepUsage(dir: string, key: string, rec: Record<string, unknown>): void {
  const full = readRecord(dir, key);
  if (!full) return;
  for (const k of ["usage", "judge_usage"] as const) {
    const u = full[k];
    if (rec[k] === undefined && u && Object.values(u).some((v) => v !== null)) rec[k] = u;
  }
}

export interface DeleteResult {
  /** Runs whose logs this call deleted. */
  runs: number;
  bytes: number;
}

/**
 * Deletes the logs of `keys` (every run when null) of the experiment run in `dir`: their log
 * files, work folders, and retries/ folders; then bench.log and retries/ when every run's logs
 * are gone. Marks run.json, and summary.json once every run is done for. Scores stay.
 */
export function deleteLogs(dir: string, keys: string[] | null, by: LogsDeleted["by"], now = new Date()): DeleteResult {
  const s = loadSummary(dir);
  assertNotRunning(dir, s);
  const known = new Set(s.runs.map((r) => r.key));
  const unknown = (keys ?? []).filter((k) => !known.has(k));
  if (unknown.length) throw new UserError(`no run ${unknown.join(", ")} in ${s.experiment}/${path.basename(dir)}`);
  const picked = new Set(keys ?? known);
  const mark: LogsDeleted = { at: now.toISOString(), by };
  const retried = retriedRuns(dir);
  let bytes = 0;
  let runs = 0;
  const removeWork = (runJson: string) => {
    const w = workOf(runJson);
    if (w) bytes += removeTree(w);
  };
  for (const key of picked) {
    const runDir = path.join(dir, "runs", key);
    for (const f of runLogFiles(runDir)) bytes += removeTree(f);
    for (const r of retried.filter((x) => x.key === key)) {
      removeWork(path.join(r.dir, "run.json"));
      bytes += removeTree(r.dir);
    }
    const file = path.join(runDir, "run.json");
    const rec = readJsonObject(file);
    if (!rec) continue;
    removeWork(file);
    if (deletedOf(rec.logs_deleted)) continue;
    keepUsage(dir, key, rec);
    rec.logs_deleted = mark;
    writeJson(file, rec);
    runs++;
  }
  const allGone = s.runs.every((r) => {
    const rec = readJsonObject(path.join(dir, "runs", r.key, "run.json"));
    return !rec || deletedOf(rec.logs_deleted);
  });
  if (allGone) {
    for (const r of retriedRuns(dir)) removeWork(path.join(r.dir, "run.json"));
    bytes += removeTree(path.join(dir, "retries")) + removeTree(path.join(dir, "bench.log"));
    const raw = readJsonObject(path.join(dir, "summary.json"));
    if (raw && !deletedOf(raw.logs_deleted)) writeJson(path.join(dir, "summary.json"), { ...raw, logs_deleted: mark });
  }
  logsCache.delete(dir);
  return { runs, bytes };
}

/** Deletes the experiment run in `dir`, its folder and its runs' work folders; the experiment folder too when it is left empty. */
export function deleteExperimentRun(dir: string): number {
  const s = loadSummary(dir);
  assertNotRunning(dir, s);
  let bytes = 0;
  const files = [...s.runs.map((r) => path.join(dir, "runs", r.key, "run.json")), ...retriedRuns(dir).map((r) => path.join(r.dir, "run.json"))];
  for (const f of files) {
    const w = workOf(f);
    if (w) bytes += removeTree(w);
  }
  bytes += removeTree(dir);
  logsCache.delete(dir);
  try {
    fs.rmdirSync(path.dirname(dir));
  } catch {
    // Other experiment runs are left in it.
  }
  return bytes;
}

// ---- Retention ----

export interface CleanItem {
  ref: string;
  finished_at: string | null;
  bytes: number;
  /** Runs whose logs it deletes. */
  runs: number;
}

export interface CleanPlan {
  retention_days: RetentionDays;
  items: CleanItem[];
  bytes: number;
}

/** When an experiment run's age starts: its finished_at, or for one whose `bench run` died, its summary's last write. */
function finishedAt(dir: string, s: Summary): number | null {
  if (s.finished_at) return Date.parse(s.finished_at);
  return fs.statSync(path.join(dir, "summary.json"), { throwIfNoEntry: false })?.mtimeMs ?? null;
}

/** When the logs of an experiment run go: null while it runs, with keep-forever, or once they are gone. */
export function logsUntil(dir: string, s: Summary, days: RetentionDays, logs: ExperimentLogs): string | null {
  if (days === null || logs.deleted || resultStatus(s) === "running") return null;
  const at = finishedAt(dir, s);
  return at === null ? null : new Date(at + days * DAY_MS).toISOString();
}

/** What a cleanup of this root would delete now: the experiment runs not running and older than the retention, with logs left. */
export function cleanPlan(now = Date.now(), days: RetentionDays = effectiveRetention(rootConfig(), readSettings())): CleanPlan {
  const items: CleanItem[] = [];
  if (days !== null) {
    for (const d of resultDirs()) {
      let s: Summary;
      try {
        s = loadSummary(d.dir);
      } catch {
        continue;
      }
      if (resultStatus(s) === "running") continue;
      const at = finishedAt(d.dir, s);
      if (at === null || now - at < days * DAY_MS) continue;
      const logs = experimentLogs(d.dir, s);
      const runs = Object.values(logs.runs).filter((r) => !r.deleted).length;
      if (!logs.bytes && !runs) continue;
      items.push({ ref: `${d.experiment}/${d.timestamp}`, finished_at: s.finished_at, bytes: logs.bytes, runs });
    }
  }
  return { retention_days: days, items, bytes: items.reduce((a, i) => a + i.bytes, 0) };
}

/** Runs the cleanup of this root; answers the plan it carried out. */
export function cleanLogs(now = Date.now(), days?: RetentionDays): CleanPlan & { deleted: true } {
  const plan = cleanPlan(now, days);
  for (const item of plan.items) deleteLogs(resultDirOf(item.ref), null, "retention", new Date(now));
  return { ...plan, deleted: true };
}
