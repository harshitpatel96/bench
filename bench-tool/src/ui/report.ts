// What the UI's pages show, computed from the root's results folder: result rows, the experiment-run
// report with its criterion cells, a single run, live progress, a benchmark's history, and
// estimates from past runs. Shapes: docs/design/ui-api.md.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { isObj } from "../catalog";
import { JUDGE_TIMEOUT_SEC } from "../config";
import { addUsage, eventUsage, noUsage } from "../harness";
import { type Mean, type ResultDir, type ResultEntry, type RetryEntry, type Summary, type SummaryRun, loadRunRecord, loadSummary, mean, recountSummary } from "../results";
import { rateLimitLine } from "../runner";
import type { Benchmark, Harness, RunRecord, RunStatus, Scoring, Subject, Usage } from "../types";

export type ResultStatus = Summary["status"] | "interrupted";

/** A subject without its agent prompt and without env values; env keys only. */
export interface PublicSubject {
  label: string;
  harness: Harness;
  model: string | null;
  agent: { name: string; source: string | null; sha256: string | null; applied: string[] } | null;
  thinking: string | null;
  args: string[];
  command: string[] | null;
  env: string[];
}

export interface ResultRow {
  ref: string;
  experiment: string;
  timestamp: string;
  status: ResultStatus;
  started_at: string;
  finished_at: string | null;
  wall_ms: number | null;
  counts: Partial<Record<RunStatus, number>>;
  runs: number;
  benchmarks: number;
  repeats: number;
  mean: number | null;
  /** Total spend: subjects and judges. */
  cost_usd: number | null;
  subject_cost_usd: number | null;
  judge_cost_usd: number | null;
  /** Kiro credits, subjects and judges; null when none reported any. */
  credits: number | null;
  /** `cost_usd`: the subject's own spend; `judge_cost_usd`: the judges' spend on its runs. */
  subjects: (Mean & { label: string; cost_usd: number | null; judge_cost_usd: number | null; credits: number | null })[];
  subject_info: Record<string, PublicSubject>;
  prev: string | null;
  /** Not running, and some run is not done: Retry applies. */
  retryable: boolean;
  rerun_of: string | null;
  /** How many retries this experiment run has had. */
  retries: number;
}

export interface CriterionCell {
  criterion: string;
  name: string;
  weight: number;
  subject: string;
  /** 1-5, the mean over the runs of each run's mean over its judges. */
  mean: number | null;
  /** Highest minus lowest of the per-run means and per-judge scores; null with fewer than two scores. */
  spread: number | null;
  judges: Record<string, number | null>;
  runs: string[];
}

export interface JudgeRef {
  label: string;
  harness: Harness;
  model: string | null;
}

export interface RunReport extends Omit<Summary, "status" | "pid" | "rerun_of" | "retries"> {
  status: ResultStatus;
  rerun_of: string | null;
  retries: RetryEntry[];
  retryable: boolean;
  ref: string;
  prev: string | null;
  wall_ms: number | null;
  /** Total spend: subjects and judges. */
  cost_usd: number | null;
  subject_cost_usd: number | null;
  judge_cost_usd: number | null;
  live: boolean;
  pid: number | null;
  subject_info: Record<string, PublicSubject>;
  judges: JudgeRef[];
  levels: Record<string, string>;
  areas: Record<string, string>;
  scoring: Scoring | null;
  /** Run key to the subject's spend (role players included), without the judges. */
  run_cost: Record<string, number | null>;
  /** Run key to the judges' spend on that run. */
  run_judge_cost: Record<string, number | null>;
  run_tokens: Record<string, { input: number | null; output: number | null }>;
  run_finished: Record<string, string | null>;
  judge_scores: Record<string, Record<string, number | null>>;
  criteria: CriterionCell[];
  criteria_by_benchmark: (CriterionCell & { benchmark: string })[];
  /** Kiro credits, subjects and judges; null when none reported any. */
  credits: number | null;
  /** The runs that did not end done, grouped by kind and message, with what to do. */
  problems: RunProblem[];
  usage: UsageReport;
}

/** A test of experiment.yaml in a results folder: the tests that ran, defaults resolved. */
export interface ResolvedTest {
  benchmark: string;
  subjects?: Subject[];
  roles?: Record<string, Subject[]>;
  judges?: Subject[];
  scoring?: Scoring;
  timeout_sec?: number;
}

export function refOf(e: Pick<ResultEntry, "experiment" | "timestamp">): string {
  return `${e.experiment}/${e.timestamp}`;
}

export function subjectInfo(s: Subject): PublicSubject {
  return {
    label: s.label,
    harness: s.harness,
    model: s.model ?? null,
    agent: s.agent ? { name: s.agent.name, source: s.agent.source, sha256: s.agent.sha256, applied: s.agent.applied ?? [] } : null,
    thinking: s.thinking ?? null,
    args: s.args ?? [],
    command: s.command ?? null,
    env: Object.keys(s.env ?? {}),
  };
}

/** The tests of `<dir>/experiment.yaml`, or an empty list when it cannot be read. */
export function loadResolvedTests(dir: string): ResolvedTest[] {
  try {
    const doc = Bun.YAML.parse(fs.readFileSync(path.join(dir, "experiment.yaml"), "utf8"));
    return isObj(doc) && Array.isArray(doc.tests) ? (doc.tests.filter(isObj) as unknown as ResolvedTest[]) : [];
  } catch {
    return [];
  }
}

const recordCache = new Map<string, { mtime: number; size: number; rec: RunRecord | null }>();

/** The usage of one harness stream file, from its final usage events; all null when the file is gone. */
export function streamUsage(harness: Harness, file: string): Usage {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return noUsage();
  }
  let u = noUsage();
  for (const line of text.split("\n")) {
    if (!line.startsWith("{")) continue;
    try {
      u = addUsage(u, eventUsage(harness, JSON.parse(line)));
    } catch {
      // A line that is not JSON reports nothing.
    }
  }
  return u;
}

/**
 * A run.json as reports read it. A run written before bench recorded usage gets it from each
 * step's and judge's raw.jsonl (while the logs are there). A done run whose judges all failed,
 * written before the judge_failed status, is judge_failed and has no score.
 */
export function completeRecord(runDir: string, rec: RunRecord): RunRecord {
  let out = rec;
  if (rec.usage === undefined) {
    const steps = rec.steps.map((s) => ({ ...s, usage: s.usage ?? streamUsage(s.harness, path.join(runDir, s.dir, "raw.jsonl")) }));
    const judges = rec.judges.map((j) => ({ ...j, usage: j.usage ?? streamUsage(j.harness, path.join(runDir, "judges", j.label, "raw.jsonl")) }));
    out = { ...rec, steps, judges, usage: steps.reduce((u, s) => addUsage(u, s.usage), noUsage()), judge_usage: judges.reduce((u, j) => addUsage(u, j.usage), noUsage()) };
  }
  if (out.status === "done" && out.judges.length > 0 && out.judges.every((j) => j.status === "failed")) out = { ...out, status: "judge_failed", score: null };
  return out;
}

/** run.json of one run (completed by completeRecord), cached while the file is unchanged; null before the run starts. */
export function readRecord(dir: string, key: string): RunRecord | null {
  const file = path.join(dir, "runs", key, "run.json");
  const st = fs.statSync(file, { throwIfNoEntry: false });
  if (!st) return null;
  const hit = recordCache.get(file);
  if (hit && hit.mtime === st.mtimeMs && hit.size === st.size) return hit.rec;
  const raw = loadRunRecord(dir, key);
  const rec = raw && completeRecord(path.join(dir, "runs", key), raw);
  recordCache.set(file, { mtime: st.mtimeMs, size: st.size, rec });
  return rec;
}

/**
 * The summary as reports read it: a run whose record is judge_failed (derived for old runs)
 * is judge_failed with no score, and the means are computed again without it; runs of
 * summaries written before bench recorded credits, attempts, and rate-limit waits get them
 * from their records.
 */
export function completeSummary(s: Summary, records: Map<string, RunRecord>): Summary {
  const runs = s.runs.map((r) => {
    const rec = records.get(r.key);
    if (!rec) return r;
    let out = r;
    if (r.credits === undefined) {
      const credits = sumOrNull([rec.usage?.credits ?? null, rec.judge_usage?.credits ?? null]);
      out = { ...out, credits, attempts: rec.attempts, rate_limited: rec.rate_limited?.length ?? 0 };
    }
    if (r.status === "done" && rec.status === "judge_failed") {
      out = { ...out, status: "judge_failed", score: null };
    }
    return out;
  });
  // Means always come again from the runs, so that summaries written before a rule change follow it.
  return recountSummary({ ...s, runs });
}

export function readRecords(dir: string, runs: SummaryRun[]): Map<string, RunRecord> {
  const out = new Map<string, RunRecord>();
  for (const r of runs) {
    const rec = r.status === "queued" ? null : readRecord(dir, r.key);
    if (rec) out.set(r.key, rec);
  }
  return out;
}

/**
 * True when `pid` is a live `bench run` process. A zombie, a gone process, or a pid that the
 * system gave to another program since, is not.
 */
export function isBenchRun(pid: number): boolean {
  try {
    process.kill(pid, 0);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EPERM") return false;
  }
  let argv: string[];
  if (fs.existsSync("/proc/self")) {
    try {
      argv = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0");
    } catch {
      return false;
    }
  } else {
    const ps = spawnSync("ps", ["-o", "stat=,command=", "-p", String(pid)], { encoding: "utf8" });
    if (ps.status !== 0 || ps.stdout.trim().startsWith("Z")) return false;
    argv = ps.stdout.trim().split(/\s+/).slice(1);
  }
  return argv.includes("run") && argv.some((a) => a.endsWith("cli.ts") || path.basename(a) === "bench");
}

/** The summary's status, or `interrupted` when it says running but its `bench run` process is gone. */
export function resultStatus(s: Pick<Summary, "status" | "pid">, alive: (pid: number) => boolean = isBenchRun): ResultStatus {
  if (s.status !== "running") return s.status;
  return typeof s.pid === "number" && !alive(s.pid) ? "interrupted" : "running";
}

/** Retry applies: the experiment run is not running and some run of it is not done. */
export function isRetryable(status: ResultStatus, counts: Summary["counts"]): boolean {
  return status !== "running" && Object.entries(counts).some(([k, n]) => k !== "done" && (n ?? 0) > 0);
}

function sumOrNull(xs: (number | null)[]): number | null {
  const v = xs.filter((x): x is number => x !== null);
  return v.length ? v.reduce((a, b) => a + b, 0) : null;
}

/** What the judges of one run spent; null when none reported a cost. */
export function judgeCost(rec: RunRecord | undefined): number | null {
  return sumOrNull((rec?.judges ?? []).map((j) => j.cost_usd ?? null));
}

/** Subject, judge, and total spend of some runs, and their Kiro credits. */
function spend(runs: SummaryRun[], records: Map<string, RunRecord>): { cost_usd: number | null; subject_cost_usd: number | null; judge_cost_usd: number | null; credits: number | null } {
  const subject = sumOrNull(runs.map((r) => r.cost_usd));
  const judge = sumOrNull(runs.map((r) => judgeCost(records.get(r.key))));
  const credits = sumOrNull(runs.flatMap((r) => [records.get(r.key)?.usage?.credits ?? null, records.get(r.key)?.judge_usage?.credits ?? null]));
  return { cost_usd: sumOrNull([subject, judge]), subject_cost_usd: subject, judge_cost_usd: judge, credits };
}

function wallMs(s: Summary, status: ResultStatus, now: number): number | null {
  if (s.finished_at) return Date.parse(s.finished_at) - Date.parse(s.started_at);
  return status === "running" ? now - Date.parse(s.started_at) : null;
}

/** The ref of the run of the same experiment just before `e`, among `entries`. */
export function prevRef(entries: ResultEntry[], e: ResultEntry): string | null {
  let best: ResultEntry | null = null;
  for (const x of entries) {
    if (x.experiment === e.experiment && x.timestamp < e.timestamp && (!best || x.timestamp > best.timestamp)) best = x;
  }
  return best ? refOf(best) : null;
}

/** Label to public subject, from experiment.yaml (subjects and role players), then from run.json files. */
export function subjectInfoOf(tests: ResolvedTest[], records: Iterable<RunRecord> = []): Record<string, PublicSubject> {
  const out: Record<string, PublicSubject> = {};
  for (const t of tests) {
    for (const s of [...(t.subjects ?? []), ...Object.values(t.roles ?? {}).flat()]) if (s?.label) out[s.label] ??= subjectInfo(s);
  }
  for (const rec of records) out[rec.subject] ??= subjectInfo(rec.subject_info);
  return out;
}

/** One results folder's list row as of its summary.json's mtime and size; status, wall time, and prev are computed per request. */
interface CachedRow {
  mtime: number;
  size: number;
  row: ResultRow;
  summary: Pick<Summary, "status" | "pid">;
  /** The runs of the completed summary (judge_failed derived), for the standings. */
  runs: RowRun[];
}

export type RowRun = Pick<SummaryRun, "benchmark" | "subject" | "status" | "score">;

const rowCache = new Map<string, CachedRow>();

/** The runs of a folder that resultRows listed, and the mtime and size they are as of; null when it did not. */
export function rowRuns(dir: string): { stamp: string; runs: RowRun[] } | null {
  const hit = rowCache.get(path.join(dir, "summary.json"));
  return hit ? { stamp: `${hit.mtime}:${hit.size}`, runs: hit.runs } : null;
}

/** The run.json files of a summary's started runs, read without filling the run.json cache. */
function freshRecords(dir: string, runs: SummaryRun[]): Map<string, RunRecord> {
  const out = new Map<string, RunRecord>();
  for (const r of runs) {
    const raw = r.status === "queued" ? null : loadRunRecord(dir, r.key);
    const rec = raw && completeRecord(path.join(dir, "runs", r.key), raw);
    if (rec) out.set(r.key, rec);
  }
  return out;
}

/**
 * The list rows of `dirs` (as resultDirs gives them, newest first). Each folder's row is read
 * from its summary.json, run.json files, and experiment.yaml once, then kept while summary.json
 * keeps its mtime and size; bench run rewrites summary.json whenever a run starts or finishes.
 * Rows of folders under `resultsRoot` that are gone are dropped. A repeat list reads only the
 * folder entries and one stat per folder.
 */
export function resultRows(dirs: ResultDir[], resultsRoot: string, alive: (pid: number) => boolean = isBenchRun, now = Date.now()): ResultRow[] {
  const seen = new Set<string>();
  const rows: ResultRow[] = [];
  for (const d of dirs) {
    const file = path.join(d.dir, "summary.json");
    const st = fs.statSync(file, { throwIfNoEntry: false });
    if (!st) continue;
    seen.add(file);
    let hit = rowCache.get(file);
    if (!hit || hit.mtime !== st.mtimeMs || hit.size !== st.size) {
      let s: Summary;
      try {
        s = loadSummary(d.dir);
      } catch {
        // A summary that cannot be read is left out of the list.
        rowCache.delete(file);
        continue;
      }
      const records = freshRecords(d.dir, s.runs);
      const done = completeSummary(s, records);
      const row = resultRow({ ...d, summary: done }, [], resultStatus(s, () => true), subjectInfoOf(loadResolvedTests(d.dir), records.values()), records, now);
      const runs = done.runs.map(({ benchmark, subject, status, score }) => ({ benchmark, subject, status, score }));
      hit = { mtime: st.mtimeMs, size: st.size, row, summary: { status: s.status, pid: s.pid }, runs };
      rowCache.set(file, hit);
    }
    const status = resultStatus(hit.summary, alive);
    const r = hit.row;
    rows.push({ ...r, status, wall_ms: r.finished_at ? r.wall_ms : status === "running" ? now - Date.parse(r.started_at) : null, prev: null, retryable: isRetryable(status, r.counts) });
  }
  const prefix = resultsRoot + path.sep;
  for (const file of rowCache.keys()) if (file.startsWith(prefix) && !seen.has(file)) rowCache.delete(file);
  // Oldest first: the row seen last of the same experiment is its prev.
  const last = new Map<string, ResultRow>();
  for (const row of [...rows].reverse()) {
    row.prev = last.get(row.experiment)?.ref ?? null;
    last.set(row.experiment, row);
  }
  return rows;
}

/** How many list rows are cached; for tests. */
export function cachedRowCount(): number {
  return rowCache.size;
}

export function resultRow(
  e: ResultEntry,
  entries: ResultEntry[],
  status: ResultStatus,
  info: Record<string, PublicSubject>,
  records: Map<string, RunRecord>,
  now = Date.now(),
): ResultRow {
  const s = e.summary;
  return {
    ref: refOf(e),
    experiment: e.experiment,
    timestamp: e.timestamp,
    status,
    started_at: s.started_at,
    finished_at: s.finished_at,
    wall_ms: wallMs(s, status, now),
    counts: s.counts,
    runs: s.runs.length,
    benchmarks: s.benchmarks.length,
    repeats: s.runs.reduce((m, r) => Math.max(m, r.repeat), 0),
    mean: mean(s.subjects.map((m) => m.score)),
    ...spend(s.runs, records),
    subjects: s.subjects.map((m) => {
      const own = spend(s.runs.filter((r) => r.subject === m.label), records);
      return { ...m, cost_usd: own.subject_cost_usd, judge_cost_usd: own.judge_cost_usd, credits: own.credits };
    }),
    subject_info: info,
    prev: prevRef(entries, e),
    retryable: isRetryable(status, s.counts),
    rerun_of: s.rerun_of ?? null,
    retries: s.retries?.length ?? 0,
  };
}

function cell(
  id: string,
  name: string,
  weight: number,
  subject: string,
  runs: SummaryRun[],
  records: Map<string, RunRecord>,
  judgeLabels: string[],
): CriterionCell {
  const perRun = runs.map((r) => r.criteria[id] ?? null);
  const byJudge = new Map<string, number[]>(judgeLabels.map((l) => [l, []]));
  const scores: number[] = [];
  for (const r of runs) {
    for (const j of records.get(r.key)?.judges ?? []) {
      const score = j.status === "done" ? j.criteria.find((c) => c.id === id)?.score : undefined;
      if (typeof score !== "number") continue;
      scores.push(score);
      if (!byJudge.has(j.label)) byJudge.set(j.label, []);
      byJudge.get(j.label)!.push(score);
    }
  }
  const values = [...perRun.filter((x): x is number => x !== null), ...scores];
  const count = Math.max(scores.length, perRun.filter((x) => x !== null).length);
  return {
    criterion: id,
    name,
    weight,
    subject,
    mean: mean(perRun),
    spread: count >= 2 ? Math.max(...values) - Math.min(...values) : null,
    judges: Object.fromEntries([...byJudge].map(([l, xs]) => [l, mean(xs)])),
    runs: runs.map((r) => r.key),
  };
}

/**
 * Criterion × subject cells: per benchmark, and over the whole run, where rubric lines with
 * the same id pool across benchmarks with their mean weight. A cell's mean is bench's summary
 * mean: the mean over runs of each run's mean over the judges that scored.
 */
export function criterionCells(
  s: Summary,
  records: Map<string, RunRecord>,
  judgeLabels: string[],
): { criteria: CriterionCell[]; by_benchmark: (CriterionCell & { benchmark: string })[] } {
  const labels = s.subjects.map((x) => x.label);
  const by_benchmark: (CriterionCell & { benchmark: string })[] = [];
  const pooled = new Map<string, { name: string; weights: number[]; benchmarks: Set<string> }>();
  for (const b of s.benchmarks) {
    for (const c of s.rubrics[b.id] ?? []) {
      const p = pooled.get(c.id) ?? { name: c.name, weights: [], benchmarks: new Set<string>() };
      p.weights.push(c.weight);
      p.benchmarks.add(b.id);
      pooled.set(c.id, p);
      for (const subject of labels) {
        const runs = s.runs.filter((r) => r.benchmark === b.id && r.subject === subject);
        if (runs.length) by_benchmark.push({ benchmark: b.id, ...cell(c.id, c.name, c.weight, subject, runs, records, judgeLabels) });
      }
    }
  }
  const criteria: CriterionCell[] = [];
  for (const [id, p] of pooled) {
    for (const subject of labels) {
      const runs = s.runs.filter((r) => r.subject === subject && p.benchmarks.has(r.benchmark));
      if (runs.length) criteria.push(cell(id, p.name, mean(p.weights)!, subject, runs, records, judgeLabels));
    }
  }
  return { criteria, by_benchmark };
}

export function judgesOf(tests: ResolvedTest[], records: Iterable<RunRecord> = []): JudgeRef[] {
  const out = new Map<string, JudgeRef>();
  for (const t of tests) for (const j of t.judges ?? []) if (j?.label && !out.has(j.label)) out.set(j.label, { label: j.label, harness: j.harness, model: j.model ?? null });
  for (const rec of records) for (const j of rec.judges) if (!out.has(j.label)) out.set(j.label, { label: j.label, harness: j.harness, model: j.model });
  return [...out.values()];
}

function sharedScoring(tests: ResolvedTest[]): Scoring | null {
  const all = tests.map((t) => t.scoring).filter((x): x is Scoring => isObj(x));
  if (!all.length || all.length !== tests.length) return null;
  return all.every((x) => x.checks === all[0].checks && x.judge === all[0].judge) ? { checks: all[0].checks, judge: all[0].judge } : null;
}

export function runReport(input: {
  entry: ResultEntry;
  status: ResultStatus;
  prev: string | null;
  records: Map<string, RunRecord>;
  tests: ResolvedTest[];
  now?: number;
}): RunReport {
  const { records, tests } = input;
  const summary = completeSummary(input.entry.summary, records);
  const entry = { ...input.entry, summary };
  const status = input.status;
  const { pid, status: _status, ...s } = summary;
  const judges = judgesOf(tests, records.values());
  const cells = criterionCells(summary, records, judges.map((j) => j.label));
  const levels: Record<string, string> = {};
  const areas: Record<string, string> = {};
  for (const b of s.benchmarks) {
    const [area, level] = b.id.split("/");
    areas[b.id] = area;
    levels[b.id] = level;
  }
  return {
    ...s,
    status,
    rerun_of: s.rerun_of ?? null,
    retries: s.retries ?? [],
    retryable: isRetryable(status, s.counts),
    ref: refOf(entry),
    prev: input.prev,
    wall_ms: wallMs(entry.summary, status, input.now ?? Date.now()),
    ...spend(s.runs, records),
    live: status === "running",
    pid: pid ?? null,
    subject_info: subjectInfoOf(tests, records.values()),
    judges,
    levels,
    areas,
    scoring: sharedScoring(tests),
    run_cost: Object.fromEntries(s.runs.map((r) => [r.key, r.cost_usd])),
    run_judge_cost: Object.fromEntries(s.runs.map((r) => [r.key, judgeCost(records.get(r.key))])),
    run_tokens: Object.fromEntries(s.runs.map((r) => [r.key, { input: records.get(r.key)?.input_tokens ?? null, output: records.get(r.key)?.output_tokens ?? null }])),
    run_finished: Object.fromEntries(s.runs.map((r) => [r.key, records.get(r.key)?.finished_at ?? null])),
    judge_scores: Object.fromEntries([...records].map(([key, rec]) => [key, Object.fromEntries(rec.judges.map((j) => [j.label, j.score]))])),
    criteria: cells.criteria,
    criteria_by_benchmark: cells.by_benchmark,
    problems: runProblems(summary, records, entry.dir),
    usage: usageReport(records),
  };
}

export interface RunProblem {
  kind: string;
  count: number;
  /** The first message of the group, as it was. */
  message: string;
  sample_keys: string[];
  action: "retry" | "edit-retry";
}

const UNREACHABLE_RE = /\b(401|403)\b|security token|invalid (api )?key|credentials|AccessDenied|not authorized|unauthori[sz]ed|model .*not (found|available|supported)|unknown model|no such model/i;

/** A message with its numbers, ids, and paths blanked, so that runs failing the same way group together. */
function normalized(message: string): string {
  return message
    .replace(/\/[\w./-]+/g, "<path>")
    .replace(/\b[0-9a-f]{8,}\b/gi, "#")
    .replace(/\d+(\.\d+)?/g, "#")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** The first `! error:` line of a judge's transcript, while the logs are there. */
function judgeErrorLine(dir: string | undefined, key: string, label: string): string | null {
  if (!dir) return null;
  try {
    const line = fs.readFileSync(path.join(dir, "runs", key, "judges", label, "transcript.md"), "utf8").split("\n").find((l) => l.startsWith("! error: "));
    return line ? line.slice("! error: ".length) : null;
  } catch {
    return null;
  }
}

/**
 * The runs that did not end done, grouped by kind and normalized error message, each group
 * with what to do: judge_failed and model-unreachable need an edit first ("Fix the judge, then
 * Edit and retry"), other failures (rate limits included) a plain Retry.
 */
export function runProblems(s: Summary, records: Map<string, RunRecord>, dir?: string): RunProblem[] {
  const groups = new Map<string, RunProblem>();
  for (const r of s.runs) {
    if (r.status === "done" || r.status === "queued" || r.status === "running") continue;
    const rec = records.get(r.key);
    const failedJudge = rec?.judges.find((j) => j.status === "failed");
    // The judge's own error line (such as "Bedrock HTTP 403: ...") says more than "no verdict".
    const judgeError = failedJudge ? (judgeErrorLine(dir, r.key, failedJudge.label) ?? failedJudge.error) : null;
    const error = (r.status === "judge_failed" ? judgeError : (rec?.error ?? r.error)) ?? r.status;
    const lines = error.split("\n").map((l) => l.trim()).filter(Boolean);
    // Runs from before bench waited on rate limits only say so in their logs.
    const limitedLine =
      r.status === "failed" && !/^rate limited/.test(error) && !rec?.rate_limited?.length && dir
        ? (rateLimitLine([path.join(dir, "runs", r.key, "transcript.md"), path.join(dir, "runs", r.key, "stderr.log")])?.replace(/^! error:\s*/, "") ?? null)
        : null;
    const message = limitedLine ?? lines.find((l) => UNREACHABLE_RE.test(l)) ?? lines[0] ?? r.status;
    const kind =
      r.status === "judge_failed"
        ? "judge_failed"
        : limitedLine || /^rate limited/.test(error) || (rec?.rate_limited?.length && r.status === "failed")
          ? "rate_limited"
          : UNREACHABLE_RE.test(error)
            ? "model-unreachable"
            : r.status;
    const id = `${kind}\u0000${normalized(message)}`;
    const g = groups.get(id) ?? { kind, count: 0, message, sample_keys: [], action: kind === "judge_failed" || kind === "model-unreachable" ? "edit-retry" : "retry" };
    g.count++;
    if (g.sample_keys.length < 3) g.sample_keys.push(r.key);
    groups.set(id, g);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count);
}

export interface UsageReport {
  /** By the label that played the step (role players under their own label). */
  subjects: Record<string, Usage>;
  judges: Record<string, Usage>;
  models: { harness: Harness; model: string | null; role: "subject" | "judge"; runs: number; usage: Usage }[];
}

/** Usage of the runs summed per subject label, per judge label, and per (harness, model, role). */
export function usageReport(records: Map<string, RunRecord>): UsageReport {
  const out: UsageReport = { subjects: {}, judges: {}, models: [] };
  const models = new Map<string, { harness: Harness; model: string | null; role: "subject" | "judge"; runs: Set<string>; usage: Usage }>();
  const count = (harness: Harness, model: string | null, role: "subject" | "judge", key: string, u: Usage | undefined) => {
    const id = JSON.stringify([harness, model, role]);
    const m = models.get(id) ?? { harness, model, role, runs: new Set<string>(), usage: noUsage() };
    m.runs.add(key);
    m.usage = addUsage(m.usage, u);
    models.set(id, m);
  };
  for (const [key, rec] of records) {
    for (const s of rec.steps) {
      out.subjects[s.label] = addUsage(out.subjects[s.label] ?? noUsage(), s.usage);
      count(s.harness, s.model, "subject", key, s.usage);
    }
    for (const j of rec.judges) {
      out.judges[j.label] = addUsage(out.judges[j.label] ?? noUsage(), j.usage);
      count(j.harness, j.model, "judge", key, j.usage);
    }
  }
  out.models = [...models.values()].map((m) => ({ harness: m.harness, model: m.model, role: m.role, runs: m.runs.size, usage: m.usage }));
  return out;
}

/** The test of experiment.yaml that ran `benchmark` with `subject`. */
function testOf(tests: ResolvedTest[], benchmark: string, subject: string): ResolvedTest | undefined {
  return tests.find((t) => t.benchmark === benchmark && (t.subjects ?? []).some((s) => s?.label === subject)) ?? tests.find((t) => t.benchmark === benchmark);
}

export function runDetail(s: Summary, rec: RunRecord, tests: ResolvedTest[], files: { name: string; bytes: number }[]) {
  const rubric = s.rubrics[rec.benchmark] ?? [];
  const scoring = testOf(tests, rec.benchmark, rec.subject)?.scoring;
  return {
    ...rec,
    subject_info: subjectInfo(rec.subject_info),
    files,
    judge_details: rec.judges.map((j) => ({
      label: j.label,
      harness: j.harness,
      model: j.model,
      score: j.score,
      summary: j.summary,
      criteria: rubric.map((c) => {
        const got = j.criteria.find((x) => x.id === c.id);
        return { id: c.id, name: c.name, weight: c.weight, description: c.description ?? null, score: got?.score ?? null, rationale: got?.rationale ?? "" };
      }),
    })),
    cell_mean: s.cells.find((c) => c.benchmark === rec.benchmark && c.subject === rec.subject)?.score ?? null,
    siblings: s.runs.filter((r) => r.benchmark === rec.benchmark && r.subject === rec.subject && r.key !== rec.key).map((r) => r.key),
    scoring: isObj(scoring) ? { checks: scoring.checks, judge: scoring.judge } : null,
  };
}

export interface LiveRun {
  ref: string;
  key: string;
  benchmark: string;
  subject: string;
  repeat: number;
  status: RunStatus;
  step: string | null;
  started_at: string | null;
  elapsed_ms: number | null;
  timeout_ms: number | null;
  last_line: string | null;
}

function mtime(file: string): number | null {
  return fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? null;
}

/** The last non-empty line of a transcript, at most 200 characters. */
function lastLine(file: string | null): string | null {
  if (!file) return null;
  let fd: number;
  try {
    fd = fs.openSync(file, "r");
  } catch {
    return null;
  }
  try {
    const size = fs.fstatSync(fd).size;
    const len = Math.min(size, 16 * 1024);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    const line = buf.toString("utf8").split("\n").map((l) => l.trim()).filter(Boolean).at(-1);
    return line ? line.slice(0, 200) : null;
  } finally {
    fs.closeSync(fd);
  }
}

function subdirs(dir: string): string[] {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch {
    return [];
  }
}

/**
 * Where an active run is, from the files it has written so far: judges/ means a judge runs,
 * diff.patch means the checks run, a step's prompt.md means that step's subject runs, and
 * nothing yet means setup. `since` is when that step began.
 */
function currentStep(runDir: string, bm: Benchmark | undefined, timeoutSec: number | null) {
  const judgesDir = path.join(runDir, "judges");
  const judges = subdirs(judgesDir)
    .map((name) => ({ name, t: mtime(path.join(judgesDir, name, "prompt.md")) ?? 0 }))
    .sort((a, b) => b.t - a.t);
  if (judges.length) {
    const active = judges.find((j) => !fs.existsSync(path.join(judgesDir, `${j.name}.json`))) ?? judges[0];
    return { step: "judge", since: active.t, timeout_ms: JUDGE_TIMEOUT_SEC * 1000, transcript: path.join(judgesDir, active.name, "transcript.md") };
  }
  const stepsDir = path.join(runDir, "steps");
  const step = subdirs(stepsDir)
    .map((name) => ({ name, t: mtime(path.join(stepsDir, name, "prompt.md")) ?? 0 }))
    .sort((a, b) => b.t - a.t)[0];
  const last = step
    ? { role: bm?.steps[Number.parseInt(step.name, 10) - 1]?.role ?? step.name, t: step.t, transcript: path.join(stepsDir, step.name, "transcript.md") }
    : fs.existsSync(path.join(runDir, "prompt.md"))
      ? { role: bm?.steps[0]?.role ?? null, t: mtime(path.join(runDir, "prompt.md")), transcript: path.join(runDir, "transcript.md") }
      : null;
  const diff = mtime(path.join(runDir, "diff.patch"));
  if (diff !== null) {
    return { step: "checks", since: diff, timeout_ms: bm ? bm.checks.reduce((a, c) => a + c.timeout_sec, 0) * 1000 : null, transcript: last?.transcript ?? null };
  }
  if (last) return { step: last.role, since: last.t, timeout_ms: timeoutSec === null ? null : timeoutSec * 1000, transcript: last.transcript };
  return { step: null, since: null, timeout_ms: null, transcript: null };
}

/**
 * Every run of a running experiment run, for the live view. For an active run, `elapsed_ms`
 * is the time in its current step, against that step's `timeout_ms`; for a finished run, its
 * whole time.
 */
export function liveRuns(entry: ResultEntry, benchmarks: Map<string, Benchmark>, now = Date.now()): LiveRun[] {
  const tests = loadResolvedTests(entry.dir);
  return entry.summary.runs.map((r): LiveRun => {
    const rec = r.status === "queued" ? null : readRecord(entry.dir, r.key);
    const status = rec?.status ?? r.status;
    const base = { ref: refOf(entry), key: r.key, benchmark: r.benchmark, subject: r.subject, repeat: r.repeat, status, started_at: rec?.started_at ?? null };
    if (!rec?.started_at) return { ...base, step: null, elapsed_ms: null, timeout_ms: null, last_line: null };
    const runDir = path.join(entry.dir, "runs", r.key);
    if (status !== "running") {
      const end = rec.finished_at ? Date.parse(rec.finished_at) : null;
      return { ...base, step: null, elapsed_ms: end === null ? null : end - Date.parse(rec.started_at), timeout_ms: null, last_line: lastLine(path.join(runDir, "transcript.md")) };
    }
    const bm = benchmarks.get(r.benchmark);
    const timeoutSec = testOf(tests, r.benchmark, r.subject)?.timeout_sec ?? bm?.timeout_sec ?? null;
    const at = currentStep(runDir, bm, typeof timeoutSec === "number" ? timeoutSec : null);
    return {
      ...base,
      step: at.step,
      elapsed_ms: Math.round(now - (at.since ?? Date.parse(rec.started_at))),
      timeout_ms: at.timeout_ms,
      last_line: lastLine(at.transcript),
    };
  });
}

export interface HistoryEntry {
  ref: string;
  timestamp: string;
  subjects: { label: string; score: number | null; checks: number | null; judge: number | null; runs: string[] }[];
}

/** Every result run that ran benchmark `id`, oldest first. */
export function benchmarkHistory(entries: ResultEntry[], id: string): HistoryEntry[] {
  return entries
    .filter((e) => e.summary.runs.some((r) => r.benchmark === id))
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp) || a.experiment.localeCompare(b.experiment))
    .map((e) => ({
      ref: refOf(e),
      timestamp: e.timestamp,
      subjects: e.summary.cells
        .filter((c) => c.benchmark === id)
        .map((c) => ({
          label: c.subject,
          score: c.score,
          checks: c.checks,
          judge: c.judge,
          runs: e.summary.runs.filter((r) => r.benchmark === id && r.subject === c.subject).map((r) => r.key),
        })),
    }));
}

/**
 * Criterion × subject cells of benchmark `id` over one result run: the latest finished one
 * (done or cancelled) that judged it, else the latest finished one that ran it, else the
 * latest that judged it, else the latest that ran it. A live or interrupted run often has
 * only some subjects scored.
 */
export function benchmarkCriteria(entries: ResultEntry[], id: string, alive: (pid: number) => boolean = isBenchRun): CriterionCell[] {
  const ran = entries.filter((e) => e.summary.runs.some((r) => r.benchmark === id)).sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  const judged = (x: ResultEntry) => x.summary.runs.some((r) => r.benchmark === id && Object.keys(r.criteria).length);
  const finished = ran.filter((x) => ["done", "cancelled"].includes(resultStatus(x.summary, alive)));
  const e = finished.find(judged) ?? finished[0] ?? ran.find(judged) ?? ran[0];
  if (!e) return [];
  const runs = e.summary.runs.filter((r) => r.benchmark === id);
  const records = readRecords(e.dir, runs);
  const judges = judgesOf(loadResolvedTests(e.dir), records.values()).map((j) => j.label);
  return criterionCells(e.summary, records, judges).by_benchmark.filter((c) => c.benchmark === id).map(({ benchmark: _b, ...c }) => c);
}

/** Check id to the share of runs that passed it, over every result run of the benchmark. */
export function checkPassRate(entries: ResultEntry[], bm: Benchmark): Record<string, number | null> {
  const tally = new Map<string, { passed: number; total: number }>(bm.checks.map((c) => [c.id, { passed: 0, total: 0 }]));
  for (const e of entries) {
    for (const rec of readRecords(e.dir, e.summary.runs.filter((r) => r.benchmark === bm.id)).values()) {
      for (const c of rec.checks) {
        const t = tally.get(c.id);
        if (!t) continue;
        t.total++;
        if (c.passed) t.passed++;
      }
    }
  }
  return Object.fromEntries([...tally].map(([id, t]) => [id, t.total ? t.passed / t.total : null]));
}

export interface PastRun {
  /** `<ref>#<run key>`. */
  id: string;
  benchmark: string;
  subject: string;
  /** The subject's spend, role players included. */
  subject_cost_usd: number | null;
  /** The judges' spend on the run. */
  judge_cost_usd: number | null;
  wall_ms: number | null;
}

/** Finished runs (done, failed, timeout) of every result run, with subject and judge cost and wall time. */
export function pastRuns(entries: ResultEntry[]): PastRun[] {
  const out: PastRun[] = [];
  for (const e of entries) {
    for (const r of e.summary.runs) {
      if (r.status !== "done" && r.status !== "failed" && r.status !== "timeout") continue;
      const rec = readRecord(e.dir, r.key);
      const wall = rec?.started_at && rec.finished_at ? Date.parse(rec.finished_at) - Date.parse(rec.started_at) : r.duration_ms;
      out.push({ id: `${refOf(e)}#${r.key}`, benchmark: r.benchmark, subject: r.subject, subject_cost_usd: r.cost_usd, judge_cost_usd: judgeCost(rec ?? undefined), wall_ms: wall });
    }
  }
  return out;
}

export interface Estimate {
  /** `subject_cost_usd` plus `judge_cost_usd`. */
  cost_usd: number | null;
  subject_cost_usd: number | null;
  judge_cost_usd: number | null;
  wall_ms: number | null;
  /** How many past runs went into the estimate. */
  basis: number;
}

/**
 * Cost and wall time of planned runs, from past runs of the same benchmark × subject label:
 * for subject cost, judge cost, and wall time, the sum of each planned run's mean over its past
 * runs; wall time then divided by the runs at once. Planned runs with no past run add nothing.
 */
export function estimateRuns(plans: { benchmark: string; subject: string }[], parallel: number, past: PastRun[]): Estimate {
  const subject: (number | null)[] = [];
  const judge: (number | null)[] = [];
  const wall: (number | null)[] = [];
  const used = new Set<string>();
  for (const p of plans) {
    const like = past.filter((r) => r.benchmark === p.benchmark && r.subject === p.subject);
    for (const r of like) used.add(r.id);
    subject.push(mean(like.map((r) => r.subject_cost_usd)));
    judge.push(mean(like.map((r) => r.judge_cost_usd)));
    wall.push(mean(like.map((r) => r.wall_ms)));
  }
  const subjectCost = sumOrNull(subject);
  const judgeCost = sumOrNull(judge);
  const wallSum = sumOrNull(wall);
  return {
    cost_usd: sumOrNull([subjectCost, judgeCost]),
    subject_cost_usd: subjectCost,
    judge_cost_usd: judgeCost,
    wall_ms: wallSum === null ? null : Math.round(wallSum / Math.max(1, Math.min(parallel || 1, plans.length))),
    basis: used.size,
  };
}
