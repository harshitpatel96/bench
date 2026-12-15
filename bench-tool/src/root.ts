// The benchmarks root: the folder that holds the areas, the experiments, and the results, and its
// bench.yaml. Every command and `bench ui` work on one root, found once per working folder.
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import path from "node:path";
import { Fields, Problems, parseYamlMapping } from "./catalog";
import { TOOL_DIR, UserError } from "./config";

export const ROOT_FILE = "bench.yaml";
const ROOT_KEYS = ["name", "results", "experiments", "image", "logs", "standings"];

export interface RootConfig {
  /** Absolute path of the root folder. */
  dir: string;
  /** Shown in the UI. Default: the folder name. */
  name: string;
  /** Folder of experiment results, one name inside the root. */
  results: string;
  /** Folder of experiment files, one name inside the root. */
  experiments: string;
  /** Default Docker image for `sandbox: docker`, before bench-sandbox:base. */
  image: string | null;
  /** `logs.retention_days`: the project's log retention, null to keep forever; undefined (no key) uses the global setting. */
  retention_days?: number | null;
  /** `standings.min_share`: the share of the project's benchmarks a row needs to rank; undefined (no key) means the default, 0.5. */
  min_share?: number;
  /** The bench.yaml, or null for a root without one ($BENCH_ROOT or the bench-tool parent). */
  file: string | null;
  /** How the root was found. */
  found: "env" | "walk" | "fallback";
}

/** A folder name inside the root: one path part, not hidden, not bench-tool. */
function folderName(f: Fields, key: string, fallback: string): string {
  const v = f.str(key);
  if (v === undefined) return fallback;
  if (v === "." || v === ".." || v.startsWith(".") || /[\\/\0]/.test(v)) return f.fail(key, `"${v}" must be one folder name inside the root, not a path or a hidden folder`) ?? fallback;
  if (v === "bench-tool" || v === "node_modules") return f.fail(key, `"${v}" is reserved`) ?? fallback;
  return v;
}

/** Parses bench.yaml strictly: unknown keys, bad folder names, and bad types are problems. */
export function parseRootConfig(text: string, dir: string, problems: Problems): Omit<RootConfig, "found"> {
  const doc = parseYamlMapping(text.trim() ? text : "{}", problems) ?? {};
  const f = new Fields(doc, "", problems);
  f.only(ROOT_KEYS);
  const results = folderName(f, "results", "results");
  const experiments = folderName(f, "experiments", "experiments");
  if (results === experiments) f.fail("experiments", `must differ from results ("${results}")`);
  const logs = f.mapping("logs");
  let retention: number | null | undefined;
  if (logs) {
    const lf = new Fields(logs, "logs", problems);
    lf.only(["retention_days"]);
    if (Object.hasOwn(logs, "retention_days")) retention = logs.retention_days === null ? null : lf.num("retention_days", { int: true, min: 1 });
  }
  const standings = f.mapping("standings");
  let share: number | undefined;
  if (standings) {
    const sf = new Fields(standings, "standings", problems);
    sf.only(["min_share"]);
    share = sf.num("min_share");
    if (share !== undefined && !(share > 0 && share <= 1)) share = sf.fail("min_share", "must be above 0 and at most 1");
  }
  return {
    dir,
    name: f.str("name") ?? path.basename(dir),
    results,
    experiments,
    image: f.str("image") ?? null,
    ...(retention === undefined ? {} : { retention_days: retention }),
    ...(share === undefined ? {} : { min_share: share }),
    file: path.join(dir, ROOT_FILE),
  };
}

/**
 * The config of the root at `dir`: its bench.yaml, or, without one, the layout bench used before
 * bench.yaml existed (results in experiment-runs/). Throws a UserError listing every problem.
 */
export function readRootConfig(dir: string, found: RootConfig["found"] = "env"): RootConfig {
  const file = path.join(dir, ROOT_FILE);
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return { dir, name: path.basename(dir), results: "experiment-runs", experiments: "experiments", image: null, file: null, found };
  }
  const problems = new Problems();
  const cfg = parseRootConfig(text, dir, problems);
  if (!problems.empty) throw new UserError(`${file}:\n${problems.list.map((p) => `  ${p}`).join("\n")}`);
  return { ...cfg, found };
}

/**
 * Where the root is: $BENCH_ROOT when set; else the first folder from `cwd` upwards that holds
 * bench.yaml, or whose `benchmarks/` child does (so a project root finds its benchmarks/);
 * else the parent of bench-tool.
 */
export function findRoot(cwd = process.cwd(), env: Record<string, string | undefined> = process.env): { dir: string; found: RootConfig["found"] } {
  if (env.BENCH_ROOT) return { dir: path.resolve(cwd, env.BENCH_ROOT), found: "env" };
  for (let d = path.resolve(cwd); ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, ROOT_FILE))) return { dir: d, found: "walk" };
    if (fs.existsSync(path.join(d, "benchmarks", ROOT_FILE))) return { dir: path.join(d, "benchmarks"), found: "walk" };
    if (path.dirname(d) === d) break;
  }
  return { dir: path.resolve(TOOL_DIR, ".."), found: "fallback" };
}

let cache: { key: string; config: RootConfig } | null = null;
const requestRoot = new AsyncLocalStorage<RootConfig>();

/**
 * Runs `fn` with `config` as the root of everything it calls, through awaits too: the central
 * UI serves each `/api/p/<id>/` request for its own project this way.
 */
export function withRoot<T>(config: RootConfig, fn: () => T): T {
  return requestRoot.run(config, fn);
}

/**
 * The root of this request (see withRoot), else of this process: found from the working folder
 * and $BENCH_ROOT, read once per pair.
 */
export function rootConfig(): RootConfig {
  const scoped = requestRoot.getStore();
  if (scoped) return scoped;
  const key = `${process.env.BENCH_ROOT ?? ""}\u0000${process.cwd()}`;
  if (cache?.key !== key) {
    const { dir, found } = findRoot();
    cache = { key, config: readRootConfig(dir, found) };
  }
  return cache.config;
}

/** The root folder. */
export function repoRoot(): string {
  return rootConfig().dir;
}

/** Results of experiment runs. */
export function runsRoot(): string {
  const c = rootConfig();
  return path.join(c.dir, c.results);
}

/** Experiment files. */
export function experimentsRoot(): string {
  const c = rootConfig();
  return path.join(c.dir, c.experiments);
}

/** Top-level folders of a root that are not benchmark areas: results, experiments, bench-tool, node_modules, and dot-folders. */
export function isArea(name: string, c: Pick<RootConfig, "results" | "experiments">): boolean {
  return !name.startsWith(".") && name !== c.results && name !== c.experiments && name !== "bench-tool" && name !== "node_modules";
}
