// Paths, environment, and constants shared by the bench modules.
import os from "node:os";
import path from "node:path";

/** The bench-tool folder. */
export const TOOL_DIR = path.resolve(import.meta.dir, "..");

/** Scratch work folders, outside the repo so that an agent cannot walk up to hidden tests or judge notes. */
export function workRoot(): string {
  return path.resolve(process.env.BENCH_WORK || path.join(os.homedir(), ".local", "share", "bench-work"));
}

/** Short-lived caches, such as model listings. */
export function cacheRoot(): string {
  return path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache"), "bench");
}

export const LEVELS = ["easy", "medium", "hard", "very-hard", "short-horizon", "long-horizon"] as const;

/** Lowercase kebab-case, for areas, levels, benchmarks, experiments, ids. */
export const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Names that the workspace copy and the diff leave out. */
export const IGNORED_NAMES = [".git", "node_modules", "__pycache__", "*.pyc", ".venv", ".pytest_cache", ".mypy_cache", ".ruff_cache"];

export const DEFAULT_TIMEOUT_SEC = 1200;
export const DEFAULT_CHECK_TIMEOUT_SEC = 300;
export const SETUP_TIMEOUT_SEC = 600;
export const JUDGE_TIMEOUT_SEC = 900;
export const DEFAULT_IMAGE = "bench-sandbox:base";

/** An error the CLI prints as is, without a stack. */
export class UserError extends Error {}
