// Work folder life cycle: copy the benchmark's workspace folders into a fresh git repo, run
// setup, record the starting commit, capture the diff after the agent stops, copy in hidden
// files, run the checks, and make the judge's blind copy.
import fs from "node:fs";
import path from "node:path";
import { copyTree } from "./catalog";
import { IGNORED_NAMES, SETUP_TIMEOUT_SEC } from "./config";
import { type Place, runShell } from "./sandbox";
import type { Benchmark, CheckResult } from "./types";

/** Folders that a harness may leave in the work folder. The judge's copy leaves them out. */
const HARNESS_DIRS = [".omp", ".claude", ".codex", ".kiro"];
const BASE_REF = "refs/bench/base";

export function git(cwd: string, args: string[]): string {
  const res = Bun.spawnSync(["git", "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", ...args], { cwd });
  if (res.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${res.stderr.toString().trim()}`);
  return res.stdout.toString();
}

function initRepo(dir: string): void {
  git(dir, ["init", "-q", "-b", "main"]);
  git(dir, ["config", "user.name", "bench"]);
  git(dir, ["config", "user.email", "bench@localhost"]);
  const exclude = IGNORED_NAMES.filter((n) => n !== ".git").map((n) => (n.startsWith("*.") ? n : `${n}/`));
  fs.writeFileSync(path.join(dir, ".git", "info", "exclude"), `${exclude.join("\n")}\n`);
}

/** Copies one `workspace` entry. A file copied to a folder keeps its name. */
function copyEntry(src: string, dst: string): void {
  const isFile = fs.statSync(src).isFile();
  const target = isFile && fs.statSync(dst, { throwIfNoEntry: false })?.isDirectory() ? path.join(dst, path.basename(src)) : dst;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  copyTree(src, target);
}

/** The variables that setup and checks get. Paths as `place` sees them. */
export interface ShellVars {
  BENCH_WORKDIR: string;
  BENCH_BENCHMARK_DIR: string;
}

/**
 * Copies the benchmark's workspace folders into `work`, commits them, runs setup in `place`,
 * and commits what setup left behind. Returns the starting commit ($BENCH_BASE).
 */
export async function prepareWorkFolder(bm: Benchmark, work: string, place: Place, vars: ShellVars, signal?: AbortSignal): Promise<string> {
  fs.mkdirSync(work, { recursive: true });
  for (const w of bm.workspace) copyEntry(path.join(bm.dir, w.from), path.join(work, w.to));
  initRepo(work);
  git(work, ["add", "-A"]);
  git(work, ["commit", "-q", "--allow-empty", "-m", "Initial commit"]);
  for (const cmd of bm.setup) {
    const res = await runShell(place, cmd, work, { ...vars }, SETUP_TIMEOUT_SEC * 1000, signal);
    if (res.cancelled) throw new Error("cancelled during setup");
    if (res.exit_code !== 0) throw new Error(`setup command failed (exit ${res.exit_code}): ${cmd}\n${res.output.trimEnd()}`);
  }
  git(work, ["add", "-A"]);
  if (git(work, ["status", "--porcelain"]).trim()) git(work, ["commit", "-q", "-m", "Setup"]);
  const base = git(work, ["rev-parse", "HEAD"]).trim();
  git(work, ["update-ref", BASE_REF, base]);
  return base;
}

/** Stages everything and returns the change from `base` to the work tree, and its stat. */
export function captureDiff(work: string, base: string): { patch: string; stat: string } {
  git(work, ["add", "-A"]);
  return {
    patch: git(work, ["diff", "--cached", "--binary", base]),
    stat: git(work, ["diff", "--cached", "--stat", base]),
  };
}

/** Copies the benchmark's output files from the work folder to `outDir`. Returns the paths found. */
export function collectOutputs(bm: Benchmark, work: string, outDir: string): string[] {
  const found = new Set<string>();
  for (const pattern of bm.outputs) {
    for (const rel of new Bun.Glob(pattern).scanSync({ cwd: work, dot: true, onlyFiles: true })) {
      if (!rel.split("/").includes(".git")) found.add(rel);
    }
  }
  for (const rel of found) {
    fs.mkdirSync(path.dirname(path.join(outDir, rel)), { recursive: true });
    fs.copyFileSync(path.join(work, rel), path.join(outDir, rel));
  }
  return [...found].sort();
}

/** Copies hidden/ (tests that the agent must not see) into the root of the work folder. */
export function installHidden(bm: Benchmark, work: string): void {
  const hidden = path.join(bm.dir, "hidden");
  if (fs.existsSync(hidden)) copyTree(hidden, work);
}

export type CheckRun = CheckResult & { output: string };

/**
 * Runs the checks in order in `place`, and writes each one's output to `logDir/<id>.log`.
 * `$BENCH_BASE` is the starting commit.
 */
export async function runChecks(
  bm: Benchmark,
  work: string,
  base: string,
  place: Place,
  vars: ShellVars,
  logDir: string,
  signal?: AbortSignal,
): Promise<CheckRun[]> {
  fs.mkdirSync(logDir, { recursive: true });
  const results: CheckRun[] = [];
  for (const check of bm.checks) {
    if (signal?.aborted) break;
    const res = await runShell(place, check.run, work, { ...vars, BENCH_BASE: base }, check.timeout_sec * 1000, signal);
    fs.writeFileSync(path.join(logDir, `${check.id}.log`), `$ ${check.run}\n${res.output}${res.output.endsWith("\n") ? "" : "\n"}[exit ${res.exit_code}]\n`);
    results.push({
      id: check.id,
      name: check.name,
      passed: res.exit_code === 0,
      exit_code: res.exit_code,
      duration_ms: res.duration_ms,
      weight: check.weight,
      output: res.output,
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

/**
 * Copies the final work folder to `dest` for a judge: the files as the agent left them (hidden
 * files included), harness folders left out, and a fresh git history that holds only the
 * starting commit, so the agent's commit messages and branches do not reach the judge.
 * `git diff <base>` in the copy shows the agent's change.
 */
export function blindCopy(work: string, base: string, dest: string): void {
  fs.mkdirSync(dest, { recursive: true });
  for (const name of fs.readdirSync(work)) {
    if (name === ".git" || HARNESS_DIRS.includes(name)) continue;
    fs.cpSync(path.join(work, name), path.join(dest, name), { recursive: true, verbatimSymlinks: true });
  }
  initRepo(dest);
  git(dest, ["fetch", "-q", "--no-tags", work, BASE_REF]);
  git(dest, ["update-ref", "refs/heads/main", "FETCH_HEAD"]);
  git(dest, ["reset", "-q"]);
  if (git(dest, ["rev-parse", "HEAD"]).trim() !== base) throw new Error("the judge's copy does not start from the base commit");
}
