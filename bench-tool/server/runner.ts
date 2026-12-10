// The run queue: takes queued runs in order, CONCURRENCY at a time, and drives each one
// through prepare → subject → diff → checks → judge.
import fs from "node:fs";
import path from "node:path";
import { findSubject } from "./catalog";
import { CONCURRENCY, RUNS_DIR } from "./config";
import * as db from "./db";
import { judgeRun } from "./grading";
import { runSubject } from "./subject";
import type { RunStatus, SubjectDef, TaskDef } from "./types";
import { captureDiff, checksScore, collectOutputs, installHidden, prepareRepo, runChecks } from "./workspace";

/** Appended to every task prompt, the same for every subject. */
export const PROMPT_SUFFIX = `

---
You are running unattended for a benchmark. Nobody will answer questions, so make reasonable assumptions and note them. Work only in the current folder. Finish the whole task, then stop.`;

const FINISHED: readonly RunStatus[] = ["done", "failed", "timeout", "cancelled"];

export function runDir(id: string): string {
  return path.join(RUNS_DIR, id);
}

const active = new Map<string, AbortController>();

/** Starts queued runs until CONCURRENCY runs are active. */
export function pump(): void {
  while (active.size < CONCURRENCY) {
    const row = db.nextQueued(new Set(active.keys()));
    if (!row) return;
    const ac = new AbortController();
    active.set(row.id, ac);
    db.updateRun(row.id, { status: "preparing", started_at: Date.now() });
    execute(row, ac.signal)
      .catch((e) => console.error(`run ${row.id}:`, e))
      .finally(() => {
        active.delete(row.id);
        pump();
      });
  }
}

/** Cancels a queued or active run. Returns false when the run already finished. */
export function cancel(id: string): boolean {
  const ac = active.get(id);
  if (ac) {
    ac.abort();
    return true;
  }
  const row = db.getRun(id);
  if (row?.status !== "queued") return false;
  db.updateRun(id, { status: "cancelled", finished_at: Date.now() });
  return true;
}

/** Stops every active run; used on shutdown. */
export function cancelAll(): void {
  for (const ac of active.values()) ac.abort();
}

async function judge(row: db.RunRow, task: TaskDef, judgeSubject: SubjectDef, base: string, signal: AbortSignal): Promise<void> {
  db.setJudgement(row.id, {
    judge_subject_id: judgeSubject.id,
    status: "pending",
    scores: [],
    summary: "",
    score: null,
    error: null,
    cost_usd: null,
    created_at: Date.now(),
  });
  const fresh = db.getRun(row.id)!;
  const judgement = await judgeRun({ task, judge: judgeSubject, runDir: runDir(row.id), base, checks: db.parseChecks(fresh), signal }).catch(
    (e) => ({
      judge_subject_id: judgeSubject.id,
      status: "failed" as const,
      scores: [],
      summary: "",
      score: null,
      error: e instanceof Error ? e.message : String(e),
      cost_usd: null,
      created_at: Date.now(),
    }),
  );
  db.setJudgement(row.id, judgement);
}

async function execute(row: db.RunRow, signal: AbortSignal): Promise<void> {
  const task = JSON.parse(row.task_json) as TaskDef;
  const subject = JSON.parse(row.subject_json) as SubjectDef;
  const dir = runDir(row.id);
  const repo = path.join(dir, "repo");
  const finish = (status: RunStatus, error: string | null = null) => db.updateRun(row.id, { status, error, finished_at: Date.now() });
  try {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    const base = await prepareRepo(task, repo, signal);
    if (signal.aborted) return finish("cancelled");
    db.updateRun(row.id, { status: "running", base_commit: base });

    const res = await runSubject({ subject, prompt: row.prompt, cwd: repo, outDir: dir, timeout_ms: task.timeout_sec * 1000, signal });
    db.updateRun(row.id, { exit_code: res.proc.exit_code, duration_ms: res.proc.duration_ms, ...res.usage });

    const diff = captureDiff(repo, base);
    fs.writeFileSync(path.join(dir, "diff.patch"), diff.patch);
    fs.writeFileSync(path.join(dir, "diff.stat"), diff.stat);
    collectOutputs(task, repo, path.join(dir, "outputs"));
    if (res.proc.cancelled) return finish("cancelled");

    db.updateRun(row.id, { status: "checking" });
    installHidden(task, repo);
    const checks = await runChecks(task, repo, base, signal);
    db.updateRun(row.id, { checks_json: JSON.stringify(checks), checks_score: checksScore(checks) });
    if (signal.aborted) return finish("cancelled");

    const judgeSubject = row.judge_subject_id ? findSubject(row.judge_subject_id) : undefined;
    if (row.judge_subject_id && !judgeSubject) {
      db.updateRun(row.id, { error: `judge "${row.judge_subject_id}" no longer exists` });
    } else if (judgeSubject && (diff.patch.trim() || res.proc.exit_code === 0)) {
      db.updateRun(row.id, { status: "judging" });
      await judge(row, task, judgeSubject, base, signal);
      if (signal.aborted) return finish("cancelled");
    }

    if (res.proc.timed_out) return finish("timeout", `the subject ran past the ${task.timeout_sec} s limit`);
    if (res.proc.exit_code !== 0) {
      const stderr = fs.readFileSync(path.join(dir, "stderr.log"), "utf8").trim().split("\n").slice(-5).join("\n");
      return finish("failed", `the subject exited with code ${res.proc.exit_code}${stderr ? `:\n${stderr}` : ""}`);
    }
    finish("done");
  } catch (e) {
    finish(signal.aborted ? "cancelled" : "failed", e instanceof Error ? e.message : String(e));
  }
}

/**
 * Grades a finished run again with another judge. Runs outside the queue; the run
 * shows "judging" until it ends, then gets its old status back.
 */
export function rejudge(id: string, judgeSubject: SubjectDef): void {
  const row = db.getRun(id);
  if (!row || !FINISHED.includes(row.status) || active.has(id)) throw new Error("only a finished run can be judged again");
  if (!row.base_commit || !fs.existsSync(path.join(runDir(id), "repo"))) throw new Error("this run has no work folder to judge");
  const task = JSON.parse(row.task_json) as TaskDef;
  const ac = new AbortController();
  active.set(id, ac);
  db.updateRun(id, { status: "judging", judge_subject_id: judgeSubject.id });
  judge(row, task, judgeSubject, row.base_commit, ac.signal)
    .catch((e) => console.error(`rejudge ${id}:`, e))
    .finally(() => {
      db.updateRun(id, { status: row.status });
      active.delete(id);
    });
}
