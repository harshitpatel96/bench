// Writes and reads <results>/<experiment>/<YYYYMMDD-HHMMSS>/ (results: from bench.yaml): the resolved experiment,
// summary.json, and runs/<benchmark>/<subject>/r<n>/run.json.
import fs from "node:fs";
import path from "node:path";
import { UserError } from "./config";
import { runsRoot } from "./root";
import type { Criterion, Experiment, LogsDeleted, RunPlan, RunRecord, RunStatus, Selectors, Subject, Test } from "./types";

export function timestamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** Makes <results>/<experiment>/<timestamp>/. A taken second moves on to the next free one. */
export function createResultsDir(experiment: string, now = new Date()): { dir: string; stamp: string } {
  const parent = path.join(runsRoot(), experiment);
  fs.mkdirSync(parent, { recursive: true });
  for (let t = now.getTime(); ; t += 1000) {
    const stamp = timestamp(new Date(t));
    try {
      fs.mkdirSync(path.join(parent, stamp));
      return { dir: path.join(parent, stamp), stamp };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
  }
}

/** Writes JSON through a temporary file, so a reader never sees half a file. */
export function writeJson(file: string, data: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`);
  fs.renameSync(tmp, file);
}

/** A subject as results show it: without the agent prompt text and the flags built from it. */
export function publicSubject(s: Subject): Omit<Subject, "agent_prompt" | "agent_args"> {
  const { agent_prompt: _p, agent_args: _a, ...rest } = s;
  return rest;
}

/** experiment.yaml of a results folder: the tests that ran, every default resolved. */
export function writeResolvedExperiment(
  dir: string,
  exp: Experiment,
  plans: RunPlan[],
  selection: { selectors: Selectors; include_disabled: boolean; parallel: number },
): void {
  const tests = new Map<number, { test: Test; plans: RunPlan[] }>();
  for (const p of plans) {
    const entry = tests.get(p.test.index) ?? { test: p.test, plans: [] };
    entry.plans.push(p);
    tests.set(p.test.index, entry);
  }
  const doc = {
    name: exp.name,
    description: exp.description,
    source: exp.file,
    parallel: selection.parallel,
    selection: { ...selection.selectors, include_disabled: selection.include_disabled },
    tests: [...tests.values()].map(({ test: t, plans: ps }) => ({
      benchmark: t.benchmark,
      enabled: t.enabled,
      repeats: t.repeats,
      subjects: t.subjects.filter((s) => ps.some((p) => p.subject.label === s.label)).map((s) => publicSubject({ ...s, env: { ...t.env, ...s.env } })),
      roles: Object.fromEntries(Object.entries(t.roles).map(([r, list]) => [r, list.map((s) => publicSubject({ ...s, env: { ...t.env, ...s.env } }))])),
      judges: t.judges.map(publicSubject),
      sandbox: t.sandbox,
      image: ps[0].image,
      judge_sandbox: ps[0].judge_sandbox,
      timeout_multiplier: t.timeout_multiplier,
      timeout_sec: ps[0].timeout_sec,
      retries: t.retries,
      scoring: t.scoring,
    })),
  };
  fs.writeFileSync(path.join(dir, "experiment.yaml"), `# The experiment as it ran, defaults resolved.\n${Bun.YAML.stringify(doc, null, 2)}\n`);
}

export interface SummaryRun {
  key: string;
  benchmark: string;
  subject: string;
  repeat: number;
  status: RunStatus;
  error: string | null;
  score: number | null;
  checks_score: number | null;
  judge_score: number | null;
  judge_spread: number | null;
  duration_ms: number | null;
  cost_usd: number | null;
  /** Kiro credits of the subject and the judges. Missing in summaries written before bench recorded it. */
  credits?: number | null;
  /** Attempts of the subject, rate-limit waits included. */
  attempts?: number;
  /** How many times the run waited after a rate limit. */
  rate_limited?: number;
  /** Rubric id to the mean 1-5 score over the judges that scored. */
  criteria: Record<string, number>;
}

export interface Mean {
  runs: number;
  /** Runs with a score. */
  scored: number;
  score: number | null;
  checks: number | null;
  judge: number | null;
  /** Mean judge spread of the runs that had a panel. */
  spread: number | null;
}

export interface Summary {
  experiment: string;
  timestamp: string;
  dir: string;
  status: "running" | "done" | "cancelled";
  started_at: string;
  finished_at: string | null;
  parallel: number;
  /** The `bench run` process. Missing in summaries written before bench recorded it. */
  pid?: number;
  /** The experiment run this one reruns, when it is a rerun. */
  rerun_of?: string | null;
  /** Each retry of this experiment run in its own folder, oldest first. */
  retries?: RetryEntry[];
  /** Set once every run's logs are deleted. */
  logs_deleted?: LogsDeleted;
  counts: Partial<Record<RunStatus, number>>;
  subjects: (Mean & { label: string })[];
  benchmarks: (Mean & { id: string; title: string })[];
  cells: (Mean & { benchmark: string; subject: string })[];
  rubrics: Record<string, Omit<Criterion, "guide">[]>;
  runs: SummaryRun[];
}

/** One `bench run --resume`: when, and how many runs it kept, judged again, ran again, and dropped. */
export interface RetryEntry {
  at: string;
  kept: number;
  rejudged: number;
  rerun: number;
  dropped: number;
  /** True when the retry ran an edited experiment: some plan changed, or runs were added or dropped. */
  edited: boolean;
}

export function mean(xs: (number | null)[]): number | null {
  const v = xs.filter((x): x is number => x !== null);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

/**
 * Means over runs. A judge_failed run has no score and is left out of every mean but `checks`:
 * its checks still ran. Failed runs with a score count toward `score` as before, but only next
 * to a done run with a score: runs that all failed or lost their judges give no score, so they
 * can never make a subject best on their own.
 */
export function meanOf(runs: SummaryRun[]): Mean {
  const counted = runs.filter((r) => r.status !== "judge_failed");
  const full = counted.some((r) => r.status === "done" && r.score !== null);
  return {
    runs: runs.length,
    scored: full ? counted.filter((r) => r.score !== null).length : 0,
    score: full ? mean(counted.map((r) => r.score)) : null,
    checks: mean(runs.map((r) => r.checks_score)),
    judge: mean(counted.map((r) => r.judge_score)),
    spread: mean(counted.map((r) => r.judge_spread)),
  };
}

/** The summary with its counts and means computed again from its runs, after their statuses changed. */
export function recountSummary(s: Summary): Summary {
  const counts: Partial<Record<RunStatus, number>> = {};
  for (const r of s.runs) counts[r.status] = (counts[r.status] ?? 0) + 1;
  return {
    ...s,
    counts,
    subjects: s.subjects.map((m) => ({ label: m.label, ...meanOf(s.runs.filter((r) => r.subject === m.label)) })),
    benchmarks: s.benchmarks.map((b) => ({ id: b.id, title: b.title, ...meanOf(s.runs.filter((r) => r.benchmark === b.id)) })),
    cells: s.cells.map((c) => ({ benchmark: c.benchmark, subject: c.subject, ...meanOf(s.runs.filter((r) => r.benchmark === c.benchmark && r.subject === c.subject)) })),
  };
}

export function summaryRun(plan: RunPlan, rec: RunRecord | undefined, fallback: RunStatus): SummaryRun {
  const criteria: Record<string, number> = {};
  for (const c of plan.benchmark.rubric) {
    const m = mean((rec?.judges ?? []).filter((j) => j.status === "done").map((j) => j.criteria.find((x) => x.id === c.id)?.score ?? null));
    if (m !== null) criteria[c.id] = m;
  }
  return {
    key: plan.key,
    benchmark: plan.benchmark.id,
    subject: plan.subject.label,
    repeat: plan.repeat,
    status: rec?.status ?? fallback,
    error: rec?.error ?? null,
    score: rec?.score ?? null,
    checks_score: rec?.checks_score ?? null,
    judge_score: rec?.judge_score ?? null,
    judge_spread: rec?.judge_spread ?? null,
    duration_ms: rec?.duration_ms ?? null,
    cost_usd: rec?.cost_usd ?? null,
    credits: rec ? addNullable(rec.usage?.credits ?? null, rec.judge_usage?.credits ?? null) : null,
    attempts: rec?.attempts ?? 0,
    rate_limited: rec?.rate_limited?.length ?? 0,
    criteria,
  };
}

function addNullable(a: number | null, b: number | null): number | null {
  return a === null && b === null ? null : (a ?? 0) + (b ?? 0);
}

/** summary.json from the plans and the records finished so far. Unfinished runs count as `pending`. */
export function buildSummary(
  meta: Pick<Summary, "experiment" | "timestamp" | "dir" | "status" | "started_at" | "finished_at" | "parallel" | "pid" | "rerun_of" | "retries">,
  plans: RunPlan[],
  records: Map<string, RunRecord>,
  pending: RunStatus,
): Summary {
  const runs = plans.map((p) => summaryRun(p, records.get(p.key), pending));
  const counts: Partial<Record<RunStatus, number>> = {};
  for (const r of runs) counts[r.status] = (counts[r.status] ?? 0) + 1;
  const labels = [...new Set(runs.map((r) => r.subject))];
  const ids = [...new Set(runs.map((r) => r.benchmark))];
  const rubrics: Summary["rubrics"] = {};
  for (const p of plans) rubrics[p.benchmark.id] ??= p.benchmark.rubric.map(({ id, name, weight, description }) => ({ id, name, weight, description }));
  return {
    ...meta,
    counts,
    subjects: labels.map((label) => ({ label, ...meanOf(runs.filter((r) => r.subject === label)) })),
    benchmarks: ids.map((id) => ({ id, title: plans.find((p) => p.benchmark.id === id)!.benchmark.title, ...meanOf(runs.filter((r) => r.benchmark === id)) })),
    cells: ids.flatMap((benchmark) =>
      labels
        .map((subject) => ({ benchmark, subject, rs: runs.filter((r) => r.benchmark === benchmark && r.subject === subject) }))
        .filter((c) => c.rs.length > 0)
        .map(({ benchmark, subject, rs }) => ({ benchmark, subject, ...meanOf(rs) })),
    ),
    rubrics,
    runs,
  };
}

export function loadSummary(dir: string): Summary {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, "summary.json"), "utf8")) as Summary;
  } catch {
    throw new UserError(`${dir} has no readable summary.json`);
  }
}

/**
 * Fills `description` on the rubric lines of a summary written before bench recorded it,
 * from the current catalog when the benchmark and the criterion id still exist, else null.
 * A recorded description, null included, stays as it is.
 */
export function fillDescriptions(s: Summary, benchmarks: { id: string; rubric: Criterion[] }[]): Summary {
  const byId = new Map(benchmarks.map((b) => [b.id, b]));
  const rubrics: Summary["rubrics"] = {};
  for (const [bid, lines] of Object.entries(s.rubrics ?? {})) {
    rubrics[bid] = lines.map((c) =>
      c.description !== undefined ? c : { ...c, description: byId.get(bid)?.rubric.find((x) => x.id === c.id)?.description ?? null },
    );
  }
  return { ...s, rubrics };
}

export interface ResultEntry {
  experiment: string;
  timestamp: string;
  dir: string;
  summary: Summary;
}

/** One results folder, found from the folder entries alone. */
export type ResultDir = Omit<ResultEntry, "summary">;

/** The results folders that hold a summary.json, newest first, without reading any summary. */
export function resultDirs(experiment?: string): ResultDir[] {
  const root = runsRoot();
  const names = experiment ? [experiment] : fs.existsSync(root) ? fs.readdirSync(root) : [];
  const out: ResultDir[] = [];
  for (const exp of names) {
    const dir = path.join(root, exp);
    if (!fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) continue;
    for (const stamp of fs.readdirSync(dir)) {
      const run = path.join(dir, stamp);
      if (fs.existsSync(path.join(run, "summary.json"))) out.push({ experiment: exp, timestamp: stamp, dir: run });
    }
  }
  return out.sort((a, b) => b.timestamp.localeCompare(a.timestamp) || a.experiment.localeCompare(b.experiment));
}

/** Past experiment runs, newest first. */
export function listResults(experiment?: string): ResultEntry[] {
  return resultDirs(experiment).flatMap((d) => {
    try {
      return [{ ...d, summary: loadSummary(d.dir) }];
    } catch {
      // A summary that cannot be read is left out of the list.
      return [];
    }
  });
}

/** `<run>`: a results folder, `<experiment>/<timestamp>`, or `<experiment>` for its latest run. */
export function resolveRun(ref: string): string {
  const asPath = path.resolve(ref);
  if (fs.existsSync(path.join(asPath, "summary.json"))) return asPath;
  const under = path.join(runsRoot(), ref);
  if (fs.existsSync(path.join(under, "summary.json"))) return under;
  if (!ref.includes("/")) {
    const latest = listResults(ref)[0];
    if (latest) return latest.dir;
  }
  throw new UserError(`no experiment run "${ref}": give a results folder, <experiment>/<timestamp>, or <experiment> (see bench results)`);
}

export function loadRunRecord(dir: string, key: string): RunRecord | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, "runs", key, "run.json"), "utf8")) as RunRecord;
  } catch {
    return null;
  }
}

export interface CriterionMean {
  benchmark: string;
  criterion: string;
  name: string;
  weight: number;
  subject: string;
  /** Mean 1-5 score over the runs the judges scored. */
  mean: number | null;
  runs: number;
}

/** Mean judge score per rubric line, per benchmark and subject. */
export function criterionMeans(s: Summary): CriterionMean[] {
  const out: CriterionMean[] = [];
  const labels = s.subjects.map((x) => x.label);
  for (const b of s.benchmarks) {
    for (const c of s.rubrics[b.id] ?? []) {
      for (const subject of labels) {
        const runs = s.runs.filter((r) => r.benchmark === b.id && r.subject === subject);
        if (runs.length === 0) continue;
        out.push({ benchmark: b.id, criterion: c.id, name: c.name, weight: c.weight, subject, mean: mean(runs.map((r) => r.criteria[c.id] ?? null)), runs: runs.length });
      }
    }
  }
  return out;
}
