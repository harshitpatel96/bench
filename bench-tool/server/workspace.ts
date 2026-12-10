// Work folder life cycle: copy the fixture into a fresh git repo, run setup, capture the
// diff after the agent stops, copy in hidden files, and run the checks.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { copyTree } from "./catalog";
import { IGNORED_NAMES } from "./config";
import type { CheckResult, TaskDef } from "./types";

const OUTPUT_LIMIT = 64 * 1024;

export interface ProcResult {
  exit_code: number | null;
  signal: string | null;
  timed_out: boolean;
  cancelled: boolean;
  duration_ms: number;
}

export interface SpawnOptions {
  cwd: string;
  /** Added to this process's environment. An undefined value removes the variable. */
  env?: Record<string, string | undefined>;
  /** Written to stdin, then stdin closes. Without it, stdin is /dev/null. */
  stdin?: string;
  timeout_ms: number;
  signal?: AbortSignal;
  onStdout?: (chunk: Buffer) => void;
  onStderr?: (chunk: Buffer) => void;
}

function killGroup(pid: number, sig: NodeJS.Signals): void {
  try {
    process.kill(-pid, sig);
  } catch {
    // The group is already gone.
  }
}

/**
 * Runs argv in its own process group. A timeout or an abort sends SIGTERM to the
 * group, then SIGKILL after 5 seconds. When the main process exits, the rest of
 * the group (servers or watchers that the agent left behind) gets SIGKILL.
 */
export function spawnGroup(argv: string[], opts: SpawnOptions): Promise<ProcResult> {
  const started = Date.now();
  const { promise, resolve } = Promise.withResolvers<ProcResult>();
  const child = spawn(argv[0], argv.slice(1), {
    cwd: opts.cwd,
    env: Object.fromEntries(Object.entries({ ...process.env, ...opts.env }).filter(([, v]) => v !== undefined)),
    detached: true,
    stdio: [opts.stdin === undefined ? "ignore" : "pipe", "pipe", "pipe"],
  });
  let timedOut = false;
  let cancelled = false;
  let killTimer: Timer | undefined;
  const stop = () => {
    if (child.pid === undefined || child.exitCode !== null) return;
    killGroup(child.pid, "SIGTERM");
    killTimer = setTimeout(() => child.pid !== undefined && killGroup(child.pid, "SIGKILL"), 5000);
  };
  const timer = setTimeout(() => {
    timedOut = true;
    stop();
  }, opts.timeout_ms);
  const onAbort = () => {
    cancelled = true;
    stop();
  };
  if (opts.signal?.aborted) onAbort();
  opts.signal?.addEventListener("abort", onAbort, { once: true });

  child.stdout!.on("data", (c: Buffer) => opts.onStdout?.(c));
  child.stderr!.on("data", (c: Buffer) => opts.onStderr?.(c));
  if (opts.stdin !== undefined) {
    child.stdin!.on("error", () => {});
    child.stdin!.end(opts.stdin);
  }

  let exitCode: number | null = null;
  let exitSignal: string | null = null;
  child.on("exit", (code, sig) => {
    exitCode = code;
    exitSignal = sig;
    if (child.pid !== undefined) killGroup(child.pid, "SIGKILL");
  });
  const finish = (code: number | null, sig: string | null) => {
    clearTimeout(timer);
    clearTimeout(killTimer);
    opts.signal?.removeEventListener("abort", onAbort);
    resolve({ exit_code: code, signal: sig, timed_out: timedOut, cancelled, duration_ms: Date.now() - started });
  };
  child.on("close", () => finish(exitCode, exitSignal));
  child.on("error", (e) => {
    opts.onStderr?.(Buffer.from(`${e.message}\n`));
    finish(127, null);
  });
  return promise;
}

/** Runs a shell command and returns its result with the last 64 KiB of combined output. */
export async function runShell(
  cmd: string,
  cwd: string,
  env: Record<string, string>,
  timeout_ms: number,
  signal?: AbortSignal,
): Promise<ProcResult & { output: string }> {
  const chunks: Buffer[] = [];
  let size = 0;
  const keep = (c: Buffer) => {
    chunks.push(c);
    size += c.length;
    while (size - chunks[0].length > OUTPUT_LIMIT) size -= chunks.shift()!.length;
  };
  const res = await spawnGroup(["bash", "-c", cmd], { cwd, env, timeout_ms, signal, onStdout: keep, onStderr: keep });
  let output = Buffer.concat(chunks).toString("utf8");
  if (output.length > OUTPUT_LIMIT) output = `[earlier output cut]\n${output.slice(-OUTPUT_LIMIT)}`;
  if (res.timed_out) output += `\n[timed out after ${Math.round(timeout_ms / 1000)} s]`;
  return { ...res, output };
}

function git(cwd: string, args: string[]): string {
  const res = Bun.spawnSync(["git", "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", ...args], { cwd });
  if (res.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${res.stderr.toString().trim()}`);
  return res.stdout.toString();
}

/**
 * Makes `repoDir` a git repo with the task fixture as the first commit on main, then
 * runs the task's setup commands. Returns the commit that the diff starts from.
 */
export async function prepareRepo(task: TaskDef, repoDir: string, signal?: AbortSignal): Promise<string> {
  fs.mkdirSync(repoDir, { recursive: true });
  const fixture = path.join(task.dir, "fixture");
  if (fs.existsSync(fixture)) copyTree(fixture, repoDir);
  git(repoDir, ["init", "-q", "-b", "main"]);
  git(repoDir, ["config", "user.name", "bench"]);
  git(repoDir, ["config", "user.email", "bench@localhost"]);
  const exclude = IGNORED_NAMES.filter((n) => n !== ".git").map((n) => (n.startsWith("*.") ? n : `${n}/`));
  fs.writeFileSync(path.join(repoDir, ".git", "info", "exclude"), `${exclude.join("\n")}\n`);
  git(repoDir, ["add", "-A"]);
  git(repoDir, ["commit", "-q", "--allow-empty", "-m", "Initial commit"]);
  for (const cmd of task.setup) {
    const res = await runShell(cmd, repoDir, { BENCH_TASK_DIR: task.dir, BENCH_WORKDIR: repoDir }, 120_000, signal);
    if (res.exit_code !== 0) throw new Error(`setup command failed (exit ${res.exit_code}): ${cmd}\n${res.output}`);
  }
  return git(repoDir, ["rev-parse", "HEAD"]).trim();
}

/** Stages everything and returns the change from `base` to the work tree, and its stat. */
export function captureDiff(repoDir: string, base: string): { patch: string; stat: string } {
  git(repoDir, ["add", "-A"]);
  return {
    patch: git(repoDir, ["diff", "--cached", "--binary", base]),
    stat: git(repoDir, ["diff", "--cached", "--stat", base]),
  };
}

/** Copies the task's output files from the work folder to `outDir`. Returns the paths found. */
export function collectOutputs(task: TaskDef, repoDir: string, outDir: string): string[] {
  const found = new Set<string>();
  for (const pattern of task.outputs) {
    for (const rel of new Bun.Glob(pattern).scanSync({ cwd: repoDir, dot: true, onlyFiles: true })) found.add(rel);
  }
  for (const rel of found) {
    fs.mkdirSync(path.dirname(path.join(outDir, rel)), { recursive: true });
    fs.copyFileSync(path.join(repoDir, rel), path.join(outDir, rel));
  }
  return [...found].sort();
}

/** Copies hidden/ (tests that the agent must not see) into the work folder. */
export function installHidden(task: TaskDef, repoDir: string): void {
  const hidden = path.join(task.dir, "hidden");
  if (fs.existsSync(hidden)) copyTree(hidden, repoDir);
}

/** Runs the task's checks in order. `$BENCH_BASE` is the commit that the subject started from. */
export async function runChecks(task: TaskDef, repoDir: string, base: string, signal?: AbortSignal): Promise<CheckResult[]> {
  const env = { BENCH_TASK_DIR: task.dir, BENCH_WORKDIR: repoDir, BENCH_BASE: base };
  const results: CheckResult[] = [];
  for (const check of task.checks) {
    if (signal?.aborted) break;
    const res = await runShell(check.run, repoDir, env, check.timeout_sec * 1000, signal);
    results.push({
      id: check.id,
      name: check.name,
      passed: res.exit_code === 0,
      exit_code: res.exit_code,
      output: res.output,
      duration_ms: res.duration_ms,
      weight: check.weight,
    });
  }
  return results;
}

/** 0 to 100: weighted share of passed checks. Null without checks. */
export function checksScore(results: CheckResult[]): number | null {
  const total = results.reduce((s, r) => s + r.weight, 0);
  if (total === 0) return null;
  return (100 * results.reduce((s, r) => s + (r.passed ? r.weight : 0), 0)) / total;
}
