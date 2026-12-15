// The run queue and the steps of a run: work folder, setup, the subject of each step, diff,
// hidden files, checks, judges, and scores. Each run writes run.json as it goes.
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { JUDGE_TIMEOUT_SEC, workRoot } from "./config";
import { planHash } from "./experiment";
import { finalScore, identityTerms, judgePrompt, panelScore, runJudge } from "./grading";
import { addUsage, noUsage } from "./harness";
import { publicSubject, writeJson } from "./results";
import { type Place, prepareContainer, visiblePath } from "./sandbox";
import { runSubject } from "./subject";
import type { JudgeResult, RunPlan, RunRecord, StepRecord } from "./types";
import { type CheckRun, captureDiff, checksScore, collectOutputs, installHidden, prepareWorkFolder, runChecks } from "./workspace";

/** Appended to every step's prompt, the same for every subject. */
export const PROMPT_SUFFIX = `

---
You are running unattended for a benchmark. Nobody will answer questions, so make reasonable assumptions and note them. Work only in the current folder. Finish the whole task, then stop.`;

/** Where in the container the benchmark folder appears for setup and checks. Never for subjects. */
const CONTAINER_BENCHMARK_DIR = "/benchmark";

function sum(xs: (number | null)[]): number | null {
  const v = xs.filter((x): x is number => x !== null);
  return v.length ? v.reduce((a, b) => a + b, 0) : null;
}

function stderrTail(file: string): string {
  try {
    return fs.readFileSync(file, "utf8").trim().split("\n").slice(-5).join("\n");
  } catch {
    return "";
  }
}

export function newRecord(plan: RunPlan): RunRecord {
  return {
    key: plan.key,
    benchmark: plan.benchmark.id,
    subject: plan.subject.label,
    repeat: plan.repeat,
    test: plan.test.index,
    status: "queued",
    error: null,
    attempts: 0,
    retried: [],
    started_at: null,
    finished_at: null,
    duration_ms: null,
    cost_usd: null,
    input_tokens: null,
    output_tokens: null,
    sandbox: plan.sandbox,
    image: plan.sandbox === "docker" || plan.judge_sandbox === "docker" ? plan.image : null,
    judge_sandbox: plan.judge_sandbox,
    work_dir: null,
    base_commit: null,
    subject_info: publicSubject(plan.subject),
    steps: [],
    outputs: [],
    checks: [],
    checks_score: null,
    judges: [],
    judge_score: null,
    judge_spread: null,
    score: null,
    plan_hash: planHash(plan),
  };
}

/**
 * Runs the test's judges on the finished work folder, then sets the run's judge score, final
 * score, status, and error. `failure` is the subject's failure, if any. A judge that hits a rate
 * limit waits and is asked again, up to five waits. When every judge fails on a run whose
 * subject finished, the run is `judge_failed` and has no score.
 */
async function judgeAndScore(
  plan: RunPlan,
  runDir: string,
  rec: RunRecord,
  input: { work: string; base: string; diff: { patch: string; stat: string }; checks: CheckRun[]; finals: { step: number; role: string; text: string }[] },
  failure: { reason: string; timeout: boolean } | null,
  signal: AbortSignal,
): Promise<void> {
  const bm = plan.benchmark;
  const judges: JudgeResult[] = [];
  if (plan.test.judges.length > 0 && (input.diff.patch.trim() || !failure)) {
    const prompt = judgePrompt({
      benchmark: bm,
      base: input.base,
      diff: input.diff.patch,
      stat: input.diff.stat,
      outputs: rec.outputs.map((p) => ({ path: p, text: fs.readFileSync(path.join(runDir, "artifacts", p), "utf8") })),
      checks: input.checks,
      finals: input.finals,
      terms: identityTerms(plan.steps.flatMap((s) => s.subjects)),
    });
    for (const judge of plan.test.judges) {
      const who = `judge ${judge.label}`;
      for (;;) {
        const result = await runJudge({
          judge,
          prompt,
          rubric: bm.rubric,
          work: input.work,
          base: input.base,
          diff: input.diff.patch,
          judgesDir: path.join(runDir, "judges"),
          sandbox: plan.judge_sandbox,
          image: plan.image,
          timeout_ms: JUDGE_TIMEOUT_SEC * 1000,
          signal,
        });
        const dir = path.join(runDir, "judges", judge.label);
        const limited = result.status === "failed" ? rateLimitLine([path.join(dir, "stderr.log"), path.join(dir, "transcript.md")]) ?? (RATE_RE.test(result.error ?? "") ? result.error : null) : null;
        const waits = (rec.rate_limited ?? []).filter((w) => w.who === who).length;
        if (limited && waits < RATE_WAITS_S.length && !signal.aborted) {
          await rateWait(rec, runDir, who, limited, signal);
          if (!signal.aborted) continue;
        }
        if (limited && waits >= RATE_WAITS_S.length) result.error = `rate limited (${RATE_WAITS_S.length} waits): ${limited}`;
        judges.push(result);
        break;
      }
      if (signal.aborted) break;
    }
  }
  rec.judges = judges;
  rec.judge_usage = judges.reduce((u, j) => addUsage(u, j.usage), noUsage());
  const panel = panelScore(judges);
  rec.judge_score = panel.score;
  rec.judge_spread = panel.spread;
  rec.score = finalScore(rec.checks_score, rec.judge_score, plan.test.scoring);
  if (signal.aborted) rec.status = "cancelled";
  else if (failure) {
    rec.status = failure.timeout ? "timeout" : "failed";
    rec.error = failure.reason;
  } else if (judges.length > 0 && judges.every((j) => j.status === "failed")) {
    rec.status = "judge_failed";
    rec.score = null;
  } else rec.status = "done";
  if (!signal.aborted) {
    const failed = judges.filter((j) => j.status === "failed");
    if (failed.length && !rec.error) rec.error = failed.map((j) => `judge ${j.label}: ${j.error}`).join("\n");
  }
}

interface Attempt {
  /** Set when a subject crashed or timed out and another attempt may follow. */
  retry: string | null;
  /** Set when a subject hit a rate limit: the same attempt runs again after a wait. */
  rateLimited?: string;
}

/** Waits after rate limits, in order; then the run fails. */
const RATE_WAITS_S = [30, 60, 120, 240, 300];
const RATE_RE = /\b429\b|ThrottlingException|rate_limit_error|too many requests/i;

/** The first line of `files` that names a rate limit, or null. */
export function rateLimitLine(files: string[]): string | null {
  for (const f of files) {
    let text: string;
    try {
      text = fs.readFileSync(f, "utf8");
    } catch {
      continue;
    }
    const line = text.split("\n").find((l) => RATE_RE.test(l));
    if (line) return line.trim().slice(0, 300);
  }
  return null;
}

/** The wait before the n-th retry after a rate limit (from 0); BENCH_RATE_WAIT_MS sets every wait (for tests). */
function rateWaitMs(n: number): number {
  const override = Number(process.env.BENCH_RATE_WAIT_MS);
  return Number.isFinite(override) && override >= 0 && process.env.BENCH_RATE_WAIT_MS ? override : RATE_WAITS_S[Math.min(n, RATE_WAITS_S.length - 1)] * 1000;
}

/** Sleeps `ms`, or less when `signal` aborts. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  const done = () => {
    clearTimeout(timer);
    signal.removeEventListener("abort", done);
    resolve();
  };
  const timer = setTimeout(done, ms);
  signal.addEventListener("abort", done);
  return promise;
}

/** Records one rate-limit wait in run.json, then waits. */
async function rateWait(rec: RunRecord, runDir: string, who: string, message: string, signal: AbortSignal): Promise<void> {
  const n = (rec.rate_limited ?? []).filter((w) => w.who === who).length;
  const ms = rateWaitMs(n);
  rec.rate_limited = [...(rec.rate_limited ?? []), { at: new Date().toISOString(), waited_ms: ms, message, who }];
  writeJson(path.join(runDir, "run.json"), rec);
  await pause(ms, signal);
}

/** Concatenates the steps' prompt, transcript, and raw output into the run folder. */
function joinSteps(runDir: string, steps: StepRecord[]): void {
  const read = (rel: string, name: string) => {
    try {
      return fs.readFileSync(path.join(runDir, rel, name), "utf8");
    } catch {
      return "";
    }
  };
  fs.writeFileSync(
    path.join(runDir, "prompt.md"),
    steps.map((s) => `# Step ${s.step} · ${s.role} · ${s.label}\n\n${read(s.dir, "prompt.md").trim()}\n`).join("\n"),
  );
  fs.writeFileSync(path.join(runDir, "transcript.md"), steps.map((s) => read(s.dir, "transcript.md").trimEnd()).join("\n\n") + "\n");
  fs.writeFileSync(path.join(runDir, "raw.jsonl"), steps.map((s) => read(s.dir, "raw.jsonl")).join(""));
}

async function attempt(plan: RunPlan, runDir: string, rec: RunRecord, last: boolean, signal: AbortSignal, waitsLeft: number): Promise<Attempt> {
  const bm = plan.benchmark;
  const root = path.join(workRoot(), randomBytes(8).toString("hex"));
  const work = path.join(root, "work");
  rec.work_dir = work;
  rec.steps = [];
  try {
    let shellPlace: Place = { kind: "host" };
    if (plan.sandbox === "docker") {
      const box = await prepareContainer(null, path.join(root, "box"));
      shellPlace = {
        kind: "docker",
        image: plan.image,
        workdir: work,
        home: box.home,
        mounts: [...box.mounts, { host: bm.dir, container: CONTAINER_BENCHMARK_DIR, readonly: true }],
      };
    }
    const vars = { BENCH_WORKDIR: visiblePath(shellPlace, work), BENCH_BENCHMARK_DIR: visiblePath(shellPlace, bm.dir) };
    const base = await prepareWorkFolder(bm, work, shellPlace, vars, signal);
    rec.base_commit = base;

    const multi = plan.steps.length > 1 || plan.steps.some((s) => s.subjects.length > 1);
    const finals: { step: number; role: string; text: string }[] = [];
    let failure: { reason: string; timeout: boolean } | null = null;
    let n = 0;
    steps: for (const step of plan.steps) {
      for (const [k, s] of step.subjects.entries()) {
        n++;
        const dir = multi ? path.posix.join("steps", `${step.index}-${step.role}-${s.label}`) : ".";
        const res = await runSubject({
          subject: s,
          prompt: step.text + PROMPT_SUFFIX,
          cwd: work,
          outDir: path.join(runDir, dir),
          scratch: path.join(root, `s${n}`),
          sandbox: plan.sandbox === "docker" ? { kind: "docker", image: plan.image } : { kind: "none" },
          judge: false,
          title: multi ? `Step ${step.index} · ${step.role} · ${s.label}` : `${bm.id} · ${s.label}`,
          timeout_ms: plan.timeout_sec * 1000,
          signal,
        });
        rec.steps.push({
          step: step.index,
          role: step.role,
          label: s.label,
          harness: s.harness,
          model: s.model,
          agent: s.agent,
          exit_code: res.proc.exit_code,
          timed_out: res.proc.timed_out,
          duration_ms: res.proc.duration_ms,
          cost_usd: res.usage.cost_usd,
          input_tokens: res.usage.input_tokens,
          output_tokens: res.usage.output_tokens,
          usage: res.usage,
          dir,
        });
        finals.push({ step: step.index, role: step.subjects.length > 1 ? `${step.role} ${k + 1}` : step.role, text: res.final_message });
        const who = multi ? `step ${step.index} (${step.role}, ${s.label})` : "the subject";
        if (res.proc.cancelled) break steps;
        if (res.proc.timed_out) {
          failure = { reason: `${who} ran past the ${plan.timeout_sec} s limit`, timeout: true };
          break steps;
        }
        if (res.proc.exit_code !== 0) {
          const limited = rateLimitLine([path.join(runDir, dir, "stderr.log"), path.join(runDir, dir, "transcript.md")]);
          if (limited && waitsLeft > 0 && !signal.aborted) {
            fs.rmSync(root, { recursive: true, force: true });
            return { retry: null, rateLimited: limited };
          }
          const tail = stderrTail(path.join(runDir, dir, "stderr.log"));
          failure = limited
            ? { reason: `rate limited (${RATE_WAITS_S.length} waits): ${limited}`, timeout: false }
            : { reason: `${who} exited with code ${res.proc.exit_code}${tail ? `:\n${tail}` : ""}`, timeout: false };
          break steps;
        }
      }
    }
    if (multi) joinSteps(runDir, rec.steps);
    rec.duration_ms = sum(rec.steps.map((s) => s.duration_ms));
    rec.cost_usd = sum(rec.steps.map((s) => s.cost_usd));
    rec.input_tokens = sum(rec.steps.map((s) => s.input_tokens));
    rec.output_tokens = sum(rec.steps.map((s) => s.output_tokens));
    rec.usage = rec.steps.reduce((u, s) => addUsage(u, s.usage), noUsage());
    if (failure && !last && !signal.aborted) {
      // The next attempt starts from a fresh work folder; nothing refers to this one.
      fs.rmSync(root, { recursive: true, force: true });
      return { retry: failure.reason };
    }

    const diff = captureDiff(work, base);
    fs.writeFileSync(path.join(runDir, "diff.patch"), diff.patch);
    fs.writeFileSync(path.join(runDir, "diff.stat"), diff.stat);
    rec.outputs = collectOutputs(bm, work, path.join(runDir, "artifacts"));
    if (signal.aborted) {
      rec.status = "cancelled";
      return { retry: null };
    }

    installHidden(bm, work);
    const checks: CheckRun[] = await runChecks(bm, work, base, shellPlace, vars, path.join(runDir, "checks"), signal);
    rec.checks = checks.map(({ output: _, ...c }) => c);
    rec.checks_score = checksScore(rec.checks);
    if (signal.aborted) {
      rec.status = "cancelled";
      return { retry: null };
    }

    await judgeAndScore(plan, runDir, rec, { work, base, diff, checks, finals }, failure, signal);
    return { retry: null };
  } catch (e) {
    rec.status = signal.aborted ? "cancelled" : "failed";
    rec.error = e instanceof Error ? e.message : String(e);
    return { retry: null };
  } finally {
    for (const name of fs.existsSync(root) ? fs.readdirSync(root) : []) {
      if (name !== "work") fs.rmSync(path.join(root, name), { recursive: true, force: true });
    }
  }
}

/**
 * Runs one plan to the end, with retries after a crash or a timeout. A rate limit waits and
 * runs the same attempt again (up to five waits), without using up a retry. Writes run.json
 * at start and end.
 */
export async function executeRun(plan: RunPlan, resultsDir: string, signal: AbortSignal): Promise<RunRecord> {
  const runDir = path.join(resultsDir, "runs", plan.key);
  const rec = newRecord(plan);
  rec.started_at = new Date().toISOString();
  let retried = 0;
  for (;;) {
    rec.attempts++;
    rec.status = "running";
    rec.error = null;
    fs.rmSync(runDir, { recursive: true, force: true });
    fs.mkdirSync(runDir, { recursive: true });
    writeJson(path.join(runDir, "run.json"), rec);
    const waits = (rec.rate_limited ?? []).filter((w) => w.who === "subject").length;
    const res = await attempt(plan, runDir, rec, retried >= plan.test.retries, signal, RATE_WAITS_S.length - waits);
    if (res.rateLimited) {
      await rateWait(rec, runDir, "subject", res.rateLimited, signal);
      if (signal.aborted) {
        rec.status = "cancelled";
        break;
      }
      continue;
    }
    if (res.retry === null) break;
    retried++;
    rec.retried.push(res.retry);
  }
  rec.finished_at = new Date().toISOString();
  writeJson(path.join(runDir, "run.json"), rec);
  return rec;
}

/**
 * Judges a run again whose subject steps and checks finished: from its run folder (diff,
 * outputs, check logs, each step's final message) and its work folder, which bench keeps.
 * The run folder must already hold the previous run's files without judges/.
 */
export async function rejudgeRun(plan: RunPlan, resultsDir: string, prev: RunRecord, signal: AbortSignal): Promise<RunRecord> {
  const runDir = path.join(resultsDir, "runs", plan.key);
  const rec: RunRecord = { ...prev, status: "running", error: null, judges: [], judge_score: null, judge_spread: null, score: null, plan_hash: planHash(plan) };
  writeJson(path.join(runDir, "run.json"), rec);
  const read = (...parts: string[]) => {
    try {
      return fs.readFileSync(path.join(runDir, ...parts), "utf8");
    } catch {
      return "";
    }
  };
  const seen = new Map<number, number>();
  const finals = rec.steps.map((s) => {
    const k = seen.get(s.step) ?? 0;
    seen.set(s.step, k + 1);
    const many = (plan.steps[s.step - 1]?.subjects.length ?? 1) > 1;
    return { step: s.step, role: many ? `${s.role} ${k + 1}` : s.role, text: read(s.dir, "final.md") };
  });
  const checks = rec.checks.map((c) => ({ ...c, output: read("checks", `${c.id}.log`) }));
  try {
    await judgeAndScore(plan, runDir, rec, { work: rec.work_dir!, base: rec.base_commit!, diff: { patch: read("diff.patch"), stat: read("diff.stat") }, checks, finals }, null, signal);
  } catch (e) {
    rec.status = signal.aborted ? "cancelled" : "failed";
    rec.error = e instanceof Error ? e.message : String(e);
  }
  rec.finished_at = new Date().toISOString();
  writeJson(path.join(runDir, "run.json"), rec);
  return rec;
}


/**
 * Runs the plans, `parallel` at a time (0 means one at a time). When `signal` aborts, active
 * runs stop and queued ones are marked cancelled. Calls `onFinish` as each run ends. A plan
 * whose key is in `rejudge` is only judged again, from that record and its run folder.
 */
export async function runQueue(
  plans: RunPlan[],
  opts: {
    parallel: number;
    resultsDir: string;
    signal: AbortSignal;
    rejudge?: Map<string, RunRecord>;
    onStart?: (p: RunPlan) => void;
    onFinish: (p: RunPlan, r: RunRecord) => void;
  },
): Promise<Map<string, RunRecord>> {
  const records = new Map<string, RunRecord>();
  let next = 0;
  const worker = async () => {
    while (next < plans.length) {
      const plan = plans[next++];
      const prev = opts.rejudge?.get(plan.key);
      let rec: RunRecord;
      if (opts.signal.aborted) {
        rec = prev ? { ...prev, status: "cancelled" } : { ...newRecord(plan), status: "cancelled", finished_at: new Date().toISOString() };
      } else {
        opts.onStart?.(plan);
        rec = prev ? await rejudgeRun(plan, opts.resultsDir, prev, opts.signal) : await executeRun(plan, opts.resultsDir, opts.signal);
      }
      records.set(plan.key, rec);
      opts.onFinish(plan, rec);
    }
  };
  const width = Math.max(1, Math.min(opts.parallel || 1, plans.length));
  await Promise.all(Array.from({ length: width }, worker));
  return records;
}
