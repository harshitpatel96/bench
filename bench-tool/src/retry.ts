// Retry and rerun of experiment runs. The experiment run's experiment.yaml snapshot is what both
// repeat: it turns back into an editable experiment document, and its plans give the plan hash
// of runs written before run.json recorded one. A retry keeps the done runs whose plan is
// unchanged, judges again the runs whose subject finished but whose judging did not, runs the
// rest again, and drops the runs the edit removed. See docs/design/retry-rerun.md.
import fs from "node:fs";
import path from "node:path";
import { type Catalog, type Obj, type Problems, isObj } from "./catalog";
import { UserError } from "./config";
import { DEFAULT_SCORING, expandMatrix, planHash } from "./experiment";
import { claudeDir, ompAgentsDir } from "./harness";
import { type Summary, loadRunRecord } from "./results";
import type { AgentInfo, Experiment, Harness, RunPlan, RunRecord, Sandbox, Selectors, Subject, Test } from "./types";
import { renderExperiment } from "./ui/yaml";

export type FromMode = "retry" | "rerun";

export interface Snapshot {
  /** The experiment.yaml document as written by writeResolvedExperiment. */
  doc: Obj;
  name: string;
  /** The experiment file it ran from, as recorded. */
  source: string | null;
  selectors: Selectors;
  include_disabled: boolean;
  parallel: number;
}

function strList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

/** The experiment.yaml snapshot of a results folder. */
export function readSnapshot(dir: string): Snapshot {
  const file = path.join(dir, "experiment.yaml");
  let doc: unknown;
  try {
    doc = Bun.YAML.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    throw new UserError(`cannot read ${file}: ${(e as Error).message}`);
  }
  if (!isObj(doc) || !Array.isArray(doc.tests)) throw new UserError(`${file} is not an experiment snapshot`);
  const sel = isObj(doc.selection) ? doc.selection : {};
  return {
    doc,
    name: typeof doc.name === "string" ? doc.name : path.basename(path.dirname(dir)),
    source: typeof doc.source === "string" ? doc.source : null,
    selectors: { area: strList(sel.area), level: strList(sel.level), test: strList(sel.test), subject: strList(sel.subject), tag: strList(sel.tag) },
    include_disabled: sel.include_disabled === true,
    parallel: typeof doc.parallel === "number" ? doc.parallel : 0,
  };
}

function snapshotTests(snap: Snapshot): Obj[] {
  return (snap.doc.tests as unknown[]).filter(isObj);
}

function isAgentInfo(v: unknown): v is AgentInfo {
  return isObj(v) && typeof v.name === "string";
}

/** A subject of the snapshot as it ran; without its agent prompt, which the snapshot never holds. */
function snapshotSubject(v: unknown): Subject | null {
  if (!isObj(v) || typeof v.label !== "string" || typeof v.harness !== "string") return null;
  return {
    label: v.label,
    harness: v.harness as Harness,
    model: typeof v.model === "string" ? v.model : null,
    agent: isAgentInfo(v.agent) ? { name: v.agent.name, source: typeof v.agent.source === "string" ? v.agent.source : null, sha256: typeof v.agent.sha256 === "string" ? v.agent.sha256 : null, applied: [], not_applied: [] } : null,
    thinking: typeof v.thinking === "string" ? v.thinking : null,
    args: strList(v.args),
    command: Array.isArray(v.command) ? strList(v.command) : null,
    env: isObj(v.env) ? Object.fromEntries(Object.entries(v.env).map(([k, x]) => [k, String(x)])) : {},
  };
}

function subjects(v: unknown): Subject[] {
  return (Array.isArray(v) ? v : []).map(snapshotSubject).filter((s): s is Subject => s !== null);
}

/** The snapshot as the Experiment that ran, for plan hashes; agents are as recorded, not resolved again. */
export function snapshotExperiment(snap: Snapshot, file: string): Experiment {
  const tests: Test[] = snapshotTests(snap).map((t, index) => ({
    index,
    benchmark: String(t.benchmark ?? ""),
    enabled: t.enabled !== false,
    repeats: typeof t.repeats === "number" ? t.repeats : 1,
    subjects: subjects(t.subjects),
    roles: isObj(t.roles) ? Object.fromEntries(Object.entries(t.roles).map(([r, list]) => [r, subjects(list)])) : {},
    judges: subjects(t.judges),
    sandbox: (t.sandbox === "docker" ? "docker" : "none") as Sandbox,
    image: typeof t.image === "string" ? t.image : null,
    judge_sandbox: t.judge_sandbox === "docker" || t.judge_sandbox === "none" ? t.judge_sandbox : null,
    timeout_multiplier: typeof t.timeout_multiplier === "number" ? t.timeout_multiplier : 1,
    retries: typeof t.retries === "number" ? t.retries : 0,
    scoring: isObj(t.scoring) ? { checks: Number(t.scoring.checks ?? 0), judge: Number(t.scoring.judge ?? 0) } : DEFAULT_SCORING,
    env: {},
  }));
  return { name: snap.name, description: typeof snap.doc.description === "string" ? snap.doc.description : "", parallel: snap.parallel, file, tests };
}

/** Plan hash of each run of a snapshot, for runs whose run.json has none. */
export function snapshotPlanHashes(snap: Snapshot, catalog: Catalog): Map<string, string> {
  const exp = snapshotExperiment(snap, snap.source ?? "");
  const none: Selectors = { area: [], level: [], test: [], subject: [], tag: [] };
  return new Map(expandMatrix(exp, catalog, none, { includeDisabled: true, dockerOk: false }).map((p) => [p.key, planHash(p)]));
}

/** The `agent:` value that resolves to the same agent again: its name where the harness finds it by name, else its file. */
function agentValue(harness: Harness, a: AgentInfo): string {
  if (!a.source) return a.name;
  if (harness === "omp" && path.dirname(a.source) === ompAgentsDir()) return a.name;
  if (harness === "claude" && path.dirname(a.source) === path.join(claudeDir(), "agents")) return a.name;
  return harness === "omp" || harness === "claude" ? a.source : a.name;
}

function editableSubject(s: Subject): Obj {
  const out: Obj = { label: s.label, harness: s.harness };
  if (s.model) out.model = s.model;
  if (s.agent) out.agent = agentValue(s.harness, s.agent);
  if (s.thinking) out.thinking = s.thinking;
  if (s.args.length) out.args = s.args;
  if (s.command) out.command = s.command;
  if (Object.keys(s.env).length) out.env = s.env;
  return out;
}

/** Test settings that move to `defaults` when every test has the same value. */
const LIFTED = ["subjects", "roles", "judges", "sandbox", "image", "judge_sandbox", "timeout_multiplier", "retries", "scoring"];

/**
 * The snapshot as an experiment document an editor can work on: every test that ran with its
 * subjects written out, `source`, `selection`, and the computed `timeout_sec` left out. A
 * setting that every test has with the same value goes to `defaults`, and a common `repeats`
 * to the top, so that one edit changes them all. Parsing it gives the same plans (and plan
 * hashes) as the snapshot, as long as the agent files and the benchmarks are unchanged.
 */
export function editableDoc(snap: Snapshot): Obj {
  const exp = snapshotExperiment(snap, snap.source ?? "");
  const tests = exp.tests.map((t) => {
    const out: Obj = { benchmark: t.benchmark };
    if (!t.enabled) out.enabled = false;
    if (t.repeats !== 1) out.repeats = t.repeats;
    out.subjects = t.subjects.map(editableSubject);
    if (Object.keys(t.roles).length) out.roles = Object.fromEntries(Object.entries(t.roles).map(([r, list]) => [r, list.map(editableSubject)]));
    if (t.judges.length) out.judges = t.judges.map(editableSubject);
    out.sandbox = t.sandbox;
    if (t.image) out.image = t.image;
    if (t.judge_sandbox) out.judge_sandbox = t.judge_sandbox;
    if (t.timeout_multiplier !== 1) out.timeout_multiplier = t.timeout_multiplier;
    if (t.retries) out.retries = t.retries;
    out.scoring = t.scoring;
    return out;
  });
  const same = (key: string) => tests.length > 0 && tests[0][key] !== undefined && tests.every((t) => JSON.stringify(t[key]) === JSON.stringify(tests[0][key]));
  // A setting every test has goes to defaults with its most common value (when two or more
  // tests share it, or there is one test); the tests with that value inherit it, the others
  // keep their own. A setting some tests leave out stays in the tests: a default would reach them.
  const defaults: Obj = {};
  for (const key of LIFTED) {
    if (!tests.length || tests.some((t) => t[key] === undefined)) continue;
    const counts = new Map<string, number>();
    for (const t of tests) counts.set(JSON.stringify(t[key]), (counts.get(JSON.stringify(t[key])) ?? 0) + 1);
    const [top, n] = [...counts].sort((a, b) => b[1] - a[1])[0];
    if (n < 2 && tests.length > 1) continue;
    defaults[key] = JSON.parse(top);
    for (const t of tests) if (JSON.stringify(t[key]) === top) delete t[key];
  }
  const doc: Obj = { name: exp.name };
  if (exp.description) doc.description = exp.description;
  doc.parallel = exp.parallel;
  if (same("repeats")) {
    doc.repeats = tests[0].repeats;
    for (const t of tests) delete t.repeats;
  }
  if (Object.keys(defaults).length) doc.defaults = defaults;
  doc.tests = tests;
  return doc;
}

export function editableText(snap: Snapshot): string {
  return renderExperiment(editableDoc(snap));
}

/** True when the run's subject steps and checks finished, its work folder is still there, and judging failed or did not finish. */
export function needsJudging(plan: RunPlan, rec: RunRecord): boolean {
  const players = plan.steps.reduce((n, s) => n + s.subjects.length, 0);
  const subjectsDone = rec.steps.length === players && rec.steps.every((s) => s.exit_code === 0 && !s.timed_out);
  const checksDone = rec.checks.length === plan.benchmark.checks.length;
  const judging = plan.test.judges.length > 0 && (rec.judges.length < plan.test.judges.length || rec.judges.some((j) => j.status !== "done"));
  const work = rec.work_dir !== null && rec.base_commit !== null && fs.existsSync(rec.work_dir);
  return subjectsDone && checksDone && judging && work;
}

export interface RetryPlan {
  kept: { plan: RunPlan; rec: RunRecord }[];
  rejudge: { plan: RunPlan; rec: RunRecord }[];
  again: RunPlan[];
  /** Keys of the runs of the experiment run that the new plans no longer have. */
  dropped: string[];
  /** Some plan changed, or runs were added or dropped. */
  edited: boolean;
}

/**
 * What a retry of the experiment run in `dir` does with `plans`, the runs the new (or the same)
 * experiment selects: keep, judge again, run again, or drop each one.
 */
export function planRetry(dir: string, summary: Summary, plans: RunPlan[], catalog: Catalog): RetryPlan {
  let oldHashes: Map<string, string> | null = null;
  const oldHash = (key: string, rec: RunRecord | null): string | null => {
    if (rec?.plan_hash) return rec.plan_hash;
    try {
      oldHashes ??= snapshotPlanHashes(readSnapshot(dir), catalog);
    } catch {
      oldHashes = new Map();
    }
    return oldHashes.get(key) ?? null;
  };
  const out: RetryPlan = { kept: [], rejudge: [], again: [], dropped: [], edited: false };
  const keys = new Set(plans.map((p) => p.key));
  for (const p of plans) {
    const old = summary.runs.find((r) => r.key === p.key);
    const rec = old && old.status !== "queued" ? loadRunRecord(dir, p.key) : null;
    const same = old !== undefined && oldHash(p.key, rec) === planHash(p);
    if (old && !same) out.edited = true;
    if (!old) out.edited = true;
    if (same && rec && needsJudging(p, rec)) out.rejudge.push({ plan: p, rec });
    else if (same && rec && rec.status === "done") out.kept.push({ plan: p, rec });
    else out.again.push(p);
  }
  out.dropped = summary.runs.map((r) => r.key).filter((k) => !keys.has(k));
  if (out.dropped.length) out.edited = true;
  return out;
}

export function retryCounts(rp: RetryPlan): { kept: number; rejudged: number; again: number; dropped: number; total: number } {
  const total = rp.kept.length + rp.rejudge.length + rp.again.length;
  return { kept: rp.kept.length, rejudged: rp.rejudge.length, again: rp.again.length, dropped: rp.dropped.length, total };
}

/**
 * The problems that stop a retry: the experiment run still going, a different experiment name
 * (the folder belongs to the name), or nothing to do.
 */
export function retryProblems(summary: Summary, name: string, rp: RetryPlan | null, alive: (pid: number) => boolean, problems: Problems): void {
  if (summary.status === "running" && typeof summary.pid === "number" && alive(summary.pid)) {
    problems.add("", `${summary.experiment}/${summary.timestamp} is still running (pid ${summary.pid}); wait for it or cancel it first`, "", "from-running");
  }
  if (name !== summary.experiment) problems.add("name", `a retry must keep the name "${summary.experiment}": its results folder belongs to that name`, "name", "from-renamed");
  if (rp && rp.again.length + rp.rejudge.length === 0) problems.add("", "nothing to retry: every run is done and unchanged", "", "nothing-to-retry");
}

/**
 * Moves the previous folders of the runs that run again, are judged again, or are dropped to
 * retries/<n>/<run key>/, where reports never look. A run judged again gets its folder copied
 * back without judges/, for the judges to work from.
 */
export function moveRetried(dir: string, rp: RetryPlan, n: number): void {
  const keys = [...rp.again.map((p) => p.key), ...rp.rejudge.map((r) => r.plan.key), ...rp.dropped];
  for (const key of keys) {
    const from = path.join(dir, "runs", key);
    if (!fs.existsSync(from)) continue;
    const to = path.join(dir, "retries", String(n), key);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.renameSync(from, to);
    // The run key's parent folders (<benchmark>/<label>/) go too once they are empty.
    for (let d = path.dirname(from); d !== path.join(dir, "runs") && fs.readdirSync(d).length === 0; d = path.dirname(d)) fs.rmdirSync(d);
  }
  for (const { plan } of rp.rejudge) {
    const prev = path.join(dir, "retries", String(n), plan.key);
    fs.cpSync(prev, path.join(dir, "runs", plan.key), { recursive: true, filter: (src) => path.relative(prev, src).split(path.sep)[0] !== "judges" });
  }
}
