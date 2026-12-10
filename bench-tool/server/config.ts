import os from "node:os";
import path from "node:path";

/** The experiment folder: software/agent-bench. */
export const BENCH_ROOT = path.resolve(import.meta.dir, "..");
export const TASKS_DIR = path.join(BENCH_ROOT, "tasks");
export const SUBJECTS_DIR = path.join(BENCH_ROOT, "subjects");
export const WEB_DIR = path.join(BENCH_ROOT, "web");

/**
 * Results and work folders live outside the repo, so that an agent under test
 * does not load the repo's CLAUDE.md or find hidden tests and judge notes.
 */
export const DATA_DIR = process.env.BENCH_HOME ?? path.join(os.homedir(), ".local", "share", "agent-bench");
export const RUNS_DIR = path.join(DATA_DIR, "runs");
export const DB_PATH = path.join(DATA_DIR, "bench.db");

export const PORT = Number(process.env.BENCH_PORT ?? 7420);
export const CONCURRENCY = Math.max(1, Number(process.env.BENCH_CONCURRENCY ?? 2));
export const JUDGE_TIMEOUT_SEC = Number(process.env.BENCH_JUDGE_TIMEOUT_SEC ?? 900);

/** Names that the fixture copy and the diff leave out. */
export const IGNORED_NAMES = [".git", "node_modules", "__pycache__", "*.pyc", ".venv", ".pytest_cache", ".mypy_cache", ".ruff_cache"];
