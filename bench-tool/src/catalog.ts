// Loads and checks benchmarks: <repo>/<area>/<level>/<benchmark>/ with benchmark.yaml,
// rubric.md, prompts, and judge-notes.md. Also the YAML field readers that
// experiment.ts shares.
import fs from "node:fs";
import path from "node:path";
import { DEFAULT_CHECK_TIMEOUT_SEC, DEFAULT_TIMEOUT_SEC, ID_RE, IGNORED_NAMES, LEVELS } from "./config";
import { type RootConfig, isArea, readRootConfig, rootConfig } from "./root";
import type { Benchmark, CheckDef, Criterion, Selectors, Step, WorkspaceCopy } from "./types";

export type Obj = Record<string, unknown>;

export function isObj(v: unknown): v is Obj {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export type Severity = "error" | "warning";

/**
 * One validation problem, with its machine path into the document, such as `tests[2].benchmark`,
 * a stable `code` (such as `unknown-key`), and its severity: errors block runs, warnings do not.
 */
export interface Problem {
  path: string;
  message: string;
  code: string;
  severity: Severity;
  /** `<where>: <message>`, as `list` and `warnings` hold it. */
  text: string;
}

/**
 * Collects validation problems: errors as `<where>: <message>` in `list`, warnings the same way
 * in `warnings`, and every one with its path, code, and severity in `items`.
 */
export class Problems {
  readonly list: string[] = [];
  readonly warnings: string[] = [];
  readonly items: Problem[] = [];
  /** An error. `path` defaults to `where`; it differs when `where` is written for a reader. */
  add(where: string, message: string, path = where, code = "invalid"): void {
    const text = where ? `${where}: ${message}` : message;
    this.list.push(text);
    this.items.push({ path, message, code, severity: "error", text });
  }
  /** A warning: reported, but it does not block a run. */
  warn(where: string, message: string, path = where, code = "invalid"): void {
    const text = where ? `${where}: ${message}` : message;
    this.warnings.push(text);
    this.items.push({ path, message, code, severity: "warning", text });
  }
  /** True when there are no errors; warnings do not count. */
  get empty(): boolean {
    return this.list.length === 0;
  }
}

/** Parses a YAML mapping. Reports a problem and returns null when the text is not one. */
export function parseYamlMapping(text: string, problems: Problems): Obj | null {
  let doc: unknown;
  try {
    doc = Bun.YAML.parse(text);
  } catch (e) {
    problems.add("", `not valid YAML: ${(e as Error).message}`, "", "bad-yaml");
    return null;
  }
  if (!isObj(doc)) {
    problems.add("", "must be a YAML mapping", "", "bad-yaml");
    return null;
  }
  return doc;
}

/** Reads typed fields of one mapping and reports problems at `where`. */
export class Fields {
  constructor(
    readonly obj: Obj,
    readonly where: string,
    readonly problems: Problems,
  ) {}

  at(key: string): string {
    return this.where ? `${this.where}.${key}` : key;
  }

  has(key: string): boolean {
    return this.obj[key] !== undefined && this.obj[key] !== null;
  }

  fail(key: string, message: string, code?: string): undefined {
    this.problems.add(this.at(key), message, this.at(key), code);
    return undefined;
  }

  /** Reports every key not in `known`. */
  only(known: readonly string[]): void {
    for (const key of Object.keys(this.obj)) {
      if (!known.includes(key)) this.problems.add(this.where || "top level", `unknown key "${key}" (known: ${known.join(", ")})`, this.at(key), "unknown-key");
    }
  }

  str(key: string, required = false): string | undefined {
    const v = this.obj[key];
    if (v === undefined || v === null) return required ? this.fail(key, "is required") : undefined;
    if (typeof v !== "string" && typeof v !== "number") return this.fail(key, "must be a string");
    const s = String(v);
    if (!s.trim()) return this.fail(key, "must not be empty");
    return s;
  }

  /** A lowercase kebab-case id. */
  id(key: string, required = false): string | undefined {
    const s = this.str(key, required);
    if (s !== undefined && !ID_RE.test(s)) return this.fail(key, `"${s}" must be lowercase kebab-case`);
    return s;
  }

  num(key: string, opts: { min?: number; positive?: boolean; int?: boolean } = {}): number | undefined {
    const v = this.obj[key];
    if (v === undefined || v === null) return undefined;
    if (typeof v !== "number" || !Number.isFinite(v)) return this.fail(key, "must be a number");
    if (opts.int && !Number.isInteger(v)) return this.fail(key, "must be a whole number");
    if (opts.positive && v <= 0) return this.fail(key, "must be greater than 0");
    if (opts.min !== undefined && v < opts.min) return this.fail(key, `must be at least ${opts.min}`);
    return v;
  }

  bool(key: string): boolean | undefined {
    const v = this.obj[key];
    if (v === undefined || v === null) return undefined;
    if (typeof v !== "boolean") return this.fail(key, "must be true or false");
    return v;
  }

  /** A list of strings; a single string counts as a list of one. */
  strList(key: string): string[] | undefined {
    const v = this.obj[key];
    if (v === undefined || v === null) return undefined;
    if (typeof v === "string") return [v];
    if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) return this.fail(key, "must be a list of strings");
    return v as string[];
  }

  list(key: string): unknown[] | undefined {
    const v = this.obj[key];
    if (v === undefined || v === null) return undefined;
    if (!Array.isArray(v)) return this.fail(key, "must be a list");
    return v;
  }

  mapping(key: string): Obj | undefined {
    const v = this.obj[key];
    if (v === undefined || v === null) return undefined;
    if (!isObj(v)) return this.fail(key, "must be a mapping");
    return v;
  }

  /** Names to values. Numbers and booleans become strings. */
  env(key: string): Record<string, string> | undefined {
    const m = this.mapping(key);
    if (!m) return undefined;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(m)) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) this.problems.add(this.at(key), `"${k}" is not a valid variable name`);
      else if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") out[k] = String(v);
      else this.problems.add(`${this.at(key)}.${k}`, "must be a string");
    }
    return out;
  }
}

/** True when `p` is relative and stays inside its base folder. */
export function isInsidePath(p: string): boolean {
  return !path.isAbsolute(p) && !p.split(/[\\/]/).includes("..");
}

const FENCE_RE = /^\s*(```|~~~)/;
const RUBRIC_HEADING_RE = /^##(?!#)\s*(.*?)\s*#*\s*$/;
const RUBRIC_LINE_RE = /^([^:\s]+)\s*:\s*(.+?)(?:\s*\(\s*weight\s+([^)]*?)\s*\))?$/i;

const MEASURES_RE = /^\s*Measures:\s*(.*?)\s*$/;

/**
 * Parses rubric.md: each `## <id>: <name> (weight <n>)` heading is one rubric line, and the
 * text under it, up to the next `#` or `##` heading, is its guide. Headings inside fenced
 * code blocks do not count. A heading without `(weight <n>)` weighs 1. An optional
 * `Measures: <one sentence>` line, the first non-blank line under the heading, is its
 * description; it stays in the guide too, so the judge sees it. A `Measures:` line
 * anywhere else is a problem.
 */
export function parseRubric(text: string, problems: Problems, where = "rubric.md"): Criterion[] {
  const criteria: Criterion[] = [];
  let current: Criterion | null = null;
  let guide: string[] = [];
  let fence: string | null = null;
  const misplaced = (line: number) =>
    problems.add(`${where}:${line}`, '"Measures:" must be the first line under its "## <id>: <name>" heading, before the score lines');
  const close = () => {
    if (current) current.guide = guide.join("\n").trim();
    current = null;
    guide = [];
  };
  text.split(/\r?\n/).forEach((line, i) => {
    const f = FENCE_RE.exec(line);
    if (f) fence = fence === null ? f[1] : fence === f[1] ? null : fence;
    const heading = fence === null && !f ? RUBRIC_HEADING_RE.exec(line) : null;
    if (heading) {
      close();
      const m = RUBRIC_LINE_RE.exec(heading[1]);
      if (!m) {
        problems.add(`${where}:${i + 1}`, `"## ${heading[1]}" must read "## <id>: <name> (weight <n>)"`);
        return;
      }
      const [, id, name, w] = m;
      if (!ID_RE.test(id)) problems.add(`${where}:${i + 1}`, `rubric id "${id}" must be lowercase kebab-case`);
      else if (criteria.some((c) => c.id === id)) problems.add(`${where}:${i + 1}`, `rubric id "${id}" is used twice`);
      const weight = w === undefined ? 1 : Number(w);
      if (!Number.isFinite(weight) || weight <= 0) problems.add(`${where}:${i + 1}`, `weight "${w}" must be a number greater than 0`);
      current = { id, name: name.trim(), weight: Number.isFinite(weight) && weight > 0 ? weight : 1, description: null, guide: "" };
      criteria.push(current);
      return;
    }
    if (fence === null && !f && /^#(?!#)/.test(line)) {
      close();
      return;
    }
    const measures = fence === null && !f ? MEASURES_RE.exec(line) : null;
    if (measures) {
      if (!current || guide.some((g) => g.trim() !== "")) misplaced(i + 1);
      else if (!measures[1]) problems.add(`${where}:${i + 1}`, '"Measures:" needs one sentence after it');
      else current.description = measures[1];
    }
    if (current) guide.push(line);
  });
  close();
  if (criteria.length === 0) problems.add(where, "needs at least one `## <id>: <name> (weight <n>)` heading");
  return criteria;
}

const BENCHMARK_KEYS = ["title", "tags", "timeout_sec", "workspace", "setup", "outputs", "steps", "checks", "sandbox", "validate"] as const;
/** Folders that the agent must never get through `workspace`. */
const PRIVATE = ["hidden", "reference", "rubric.md", "judge-notes.md", "README.md", "benchmark.yaml"];

function readText(file: string): string | null {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

function parseWorkspace(f: Fields, dir: string): WorkspaceCopy[] {
  const items = f.list("workspace");
  if (items === undefined) return fs.existsSync(path.join(dir, "code")) ? [{ from: "code", to: "." }] : [];
  const out: WorkspaceCopy[] = [];
  items.forEach((item, i) => {
    const where = `${f.at("workspace")}[${i}]`;
    if (!isObj(item)) return f.problems.add(where, "must be a mapping like { from: code, to: . }");
    const w = new Fields(item, where, f.problems);
    w.only(["from", "to"]);
    const from = w.str("from", true);
    const to = w.str("to") ?? ".";
    if (from === undefined) return;
    if (!isInsidePath(from)) return w.fail("from", `"${from}" must be a path inside the benchmark folder`);
    if (path.normalize(from) === ".") return w.fail("from", "must name a folder inside the benchmark, not the whole benchmark");
    if (PRIVATE.includes(path.normalize(from).split(path.sep)[0])) return w.fail("from", `"${from}" is private to the runner and the judge`);
    if (!fs.existsSync(path.join(dir, from))) return w.fail("from", `"${from}" does not exist in the benchmark folder`);
    if (!isInsidePath(to)) return w.fail("to", `"${to}" must be a path inside the work folder`);
    out.push({ from, to });
  });
  return out;
}

function parseSteps(f: Fields, dir: string): Step[] {
  const items = f.list("steps") ?? [{ role: "agent", prompt: "prompts/prompt.md" }];
  if (items.length === 0) f.fail("steps", "needs at least one step");
  const out: Step[] = [];
  items.forEach((item, i) => {
    const where = f.has("steps") ? `${f.at("steps")}[${i}]` : "default step";
    if (!isObj(item)) return f.problems.add(where, "must be a mapping like { role: agent, prompt: prompts/prompt.md }");
    const s = new Fields(item, where, f.problems);
    s.only(["role", "prompt"]);
    const role = s.id("role", true);
    const prompt = s.str("prompt", true);
    if (prompt === undefined) return;
    if (!isInsidePath(prompt)) return s.fail("prompt", `"${prompt}" must be a path inside the benchmark folder`);
    const text = readText(path.join(dir, prompt));
    if (text === null) return s.fail("prompt", `${prompt} does not exist`);
    if (!text.trim()) return s.fail("prompt", `${prompt} is empty`);
    if (role !== undefined) out.push({ role, prompt, text: text.trim() });
  });
  return out;
}

function parseChecks(f: Fields): CheckDef[] {
  const out: CheckDef[] = [];
  (f.list("checks") ?? []).forEach((item, i) => {
    const where = `${f.at("checks")}[${i}]`;
    if (!isObj(item)) return f.problems.add(where, "must be a mapping with id and run");
    const c = new Fields(item, where, f.problems);
    c.only(["id", "name", "run", "weight", "timeout_sec"]);
    const id = c.id("id", true);
    const run = c.str("run", true);
    if (id !== undefined && out.some((x) => x.id === id)) c.fail("id", `"${id}" is used twice`);
    const weight = c.num("weight", { positive: true }) ?? 1;
    const timeout_sec = c.num("timeout_sec", { positive: true }) ?? DEFAULT_CHECK_TIMEOUT_SEC;
    if (id !== undefined && run !== undefined) out.push({ id, name: c.str("name") ?? id, run, weight, timeout_sec });
  });
  return out;
}

/** Loads one benchmark folder. Returns null and fills `problems` when it is not valid. */
export function loadBenchmark(dir: string, id: string, problems: Problems): Benchmark | null {
  const [area, level, name] = id.split("/");
  const text = readText(path.join(dir, "benchmark.yaml"));
  if (text === null) {
    problems.add("", "missing benchmark.yaml");
    return null;
  }
  const yamlProblems = new Problems();
  const doc = parseYamlMapping(text, yamlProblems);
  const f = new Fields(doc ?? {}, "", yamlProblems);
  f.only(BENCHMARK_KEYS);
  const title = f.str("title", doc !== null);
  const tags = f.strList("tags") ?? [];
  const timeout_sec = f.num("timeout_sec", { positive: true }) ?? DEFAULT_TIMEOUT_SEC;
  const workspace = parseWorkspace(f, dir);
  const setup = f.strList("setup") ?? [];
  const outputs = f.strList("outputs") ?? [];
  const steps = parseSteps(f, dir);
  const checks = parseChecks(f);
  const sandbox = f.mapping("sandbox");
  let image: string | null = null;
  if (sandbox) {
    const s = new Fields(sandbox, "sandbox", yamlProblems);
    s.only(["image"]);
    image = s.str("image") ?? null;
  }
  const validate = f.mapping("validate");
  let start_must_fail = true;
  if (validate) {
    const v = new Fields(validate, "validate", yamlProblems);
    v.only(["start_must_fail"]);
    start_must_fail = v.bool("start_must_fail") ?? true;
  }
  for (const p of yamlProblems.list) problems.add("benchmark.yaml", p);

  const rubricText = readText(path.join(dir, "rubric.md"));
  let rubric: Criterion[] = [];
  if (rubricText === null) problems.add("", "missing rubric.md");
  else rubric = parseRubric(rubricText, problems);
  const judge_notes = (readText(path.join(dir, "judge-notes.md")) ?? "").trim();

  if (!problems.empty) return null;
  return {
    id, area, level, name, dir, title: title ?? name, tags, timeout_sec, workspace, setup, outputs, steps, checks, image, start_must_fail, rubric, judge_notes,
  };
}

export interface CatalogError {
  /** Benchmark id, or a folder path when the folder is not a valid benchmark location. */
  id: string;
  problems: string[];
}

export interface Catalog {
  root: string;
  /** The root's default sandbox image (bench.yaml `image`), or null. */
  image: string | null;
  benchmarks: Benchmark[];
  errors: CatalogError[];
}

function subdirs(dir: string): string[] {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith("."))
      .map((d) => d.name)
      .sort();
  } catch {
    return [];
  }
}

/**
 * Finds every benchmark under a root (default: this process's root; a path reads that folder's
 * bench.yaml). Folders in the wrong place or with bad names are errors.
 */
export function loadCatalog(config: RootConfig | string = rootConfig()): Catalog {
  const cfg = typeof config === "string" ? readRootConfig(path.resolve(config)) : config;
  const root = cfg.dir;
  const benchmarks: Benchmark[] = [];
  const errors: CatalogError[] = [];
  for (const area of subdirs(root).filter((a) => isArea(a, cfg))) {
    if (!ID_RE.test(area)) {
      errors.push({ id: area, problems: ["area folder name must be lowercase kebab-case"] });
      continue;
    }
    for (const level of subdirs(path.join(root, area))) {
      if (!(LEVELS as readonly string[]).includes(level)) {
        errors.push({ id: `${area}/${level}`, problems: [`level must be one of ${LEVELS.join(", ")}`] });
        continue;
      }
      for (const name of subdirs(path.join(root, area, level))) {
        const id = `${area}/${level}/${name}`;
        if (!ID_RE.test(name)) {
          errors.push({ id, problems: ["benchmark folder name must be lowercase kebab-case"] });
          continue;
        }
        const problems = new Problems();
        const bm = loadBenchmark(path.join(root, area, level, name), id, problems);
        if (bm) benchmarks.push(bm);
        else errors.push({ id, problems: problems.list });
      }
    }
  }
  return { root, image: cfg.image, benchmarks, errors };
}

/** True when `id` equals one of the patterns or matches one as a glob (`*` stays within one path part). */
export function matchesAny(id: string, patterns: string[]): boolean {
  return patterns.some((p) => p === id || new Bun.Glob(p).match(id));
}

/** Benchmark selectors: AND across kinds, OR within one kind. `subject` is not a benchmark selector. */
export function benchmarkSelected(bm: Benchmark, sel: Selectors): boolean {
  if (sel.area.length && !sel.area.includes(bm.area)) return false;
  if (sel.level.length && !sel.level.includes(bm.level)) return false;
  if (sel.test.length && !matchesAny(bm.id, sel.test)) return false;
  if (sel.tag.length && !sel.tag.some((t) => bm.tags.includes(t))) return false;
  return true;
}

/** Copies a file or folder without .git, dependency folders, and caches. */
export function copyTree(from: string, to: string): void {
  const keep = (src: string) => {
    const name = path.basename(src);
    return !IGNORED_NAMES.some((pat) => (pat.startsWith("*.") ? name.endsWith(pat.slice(1)) : name === pat));
  };
  fs.cpSync(from, to, { recursive: true, filter: keep });
}
