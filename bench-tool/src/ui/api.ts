// The JSON API of `bench ui`: one handler per endpoint of docs/design/ui-api.md, over the
// benchmarks root: its results, its experiments, the benchmark catalog, and the harnesses.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { type Catalog, type Obj, isObj, loadCatalog } from "../catalog";
import { ID_RE, TOOL_DIR } from "../config";
import { listAgents, listHarnesses, listModels } from "../discover";
import { type Validated, validateExperiment, validationRevision } from "../experiment";
import { defaultInitName, exampleModel, initDir, initRoot, initWouldWrite } from "../init";
import { type Project, addProblems, addProject, expandHome, projectId, projectStatus, projectsFile, readProjects, removeProject, rootAt } from "../projects";
import { type ResultEntry, type Summary, fillDescriptions, listResults, loadSummary, resultDirs, timestamp } from "../results";
import { type FromMode, type RetryPlan, type Snapshot, editableText, planRetry, readSnapshot, retryCounts, retryProblems } from "../retry";
import { experimentsRoot, isArea, readRootConfig, repoRoot, rootConfig, runsRoot, withRoot } from "../root";
import { DEFAULT_MIN_SHARE } from "../settings";
import { type StandingsWindow, WINDOWS, projectStandings } from "../standings";
import { type Benchmark, type Experiment, HARNESSES, type Harness, type Selectors } from "../types";
import { cleanLogs, cleanPlan } from "../logs";
import {
  allProjectsClean,
  deleteLogsEndpoint,
  deleteResults,
  experimentRunLogs,
  experimentRuns,
  globalSettings,
  projectSettings,
  runLog,
  saveGlobalSettings,
  saveProjectSettings,
} from "./logs-api";
import { firstSentence, readmeSections, splitReadme } from "./markdown";
import {
  benchmarkCriteria,
  benchmarkHistory,
  checkPassRate,
  estimateRuns,
  isBenchRun,
  liveRuns,
  loadResolvedTests,
  pastRuns,
  prevRef,
  readRecord,
  readRecords,
  refOf,
  resultRows,
  resultStatus,
  runDetail,
  runReport,
  subjectInfo,
} from "./report";
import { type LocatedProblem, locateProblems, renderExperiment } from "./yaml";

/** An error with an HTTP status; the server answers `{ error, ...extra }`. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" } });
}

/** `p` with symlinks resolved, checked to stay inside `root` (itself resolved). */
export function realInside(root: string, p: string): string {
  let realRoot: string;
  let real: string;
  try {
    realRoot = fs.realpathSync(root);
    real = fs.realpathSync(p);
  } catch {
    throw new HttpError(404, `not found: ${path.basename(p)}`);
  }
  const rel = path.relative(realRoot, real);
  if (rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) throw new HttpError(403, "the path leaves its folder");
  return real;
}

/** One decoded path segment: no separators, no `.` or `..`. */
export function segment(raw: string): string {
  let s: string;
  try {
    s = decodeURIComponent(raw);
  } catch {
    throw new HttpError(400, "bad percent-encoding in the path");
  }
  if (!s || s === "." || s === ".." || /[\\/\0]/.test(s)) throw new HttpError(400, `bad path segment ${JSON.stringify(s)}`);
  return s;
}

export async function body(req: Request): Promise<Obj> {
  let v: unknown;
  try {
    v = await req.json();
  } catch {
    throw new HttpError(400, "the body must be JSON");
  }
  if (!isObj(v)) throw new HttpError(400, "the body must be a JSON object");
  return v;
}

// ---- Catalog, cached per root while no benchmark folder or file and no bench.yaml setting changes ----

const catalogCache = new Map<string, { sig: string; at: number; catalog: Catalog }>();

function dirNames(dir: string): string[] {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith("."))
      .map((d) => d.name);
  } catch {
    return [];
  }
}

/** bench.yaml's settings, then the mtimes of the area, level, and benchmark folders, the files in each benchmark folder, and its prompts/. */
function catalogSignature(root: string): string {
  const cfg = rootConfig();
  const parts: string[] = [JSON.stringify([cfg.results, cfg.experiments, cfg.image])];
  const stamp = (p: string) => parts.push(`${p}:${fs.statSync(p, { throwIfNoEntry: false })?.mtimeMs ?? 0}`);
  stamp(root);
  for (const area of dirNames(root).filter((a) => isArea(a, cfg))) {
    stamp(path.join(root, area));
    for (const level of dirNames(path.join(root, area))) {
      stamp(path.join(root, area, level));
      for (const name of dirNames(path.join(root, area, level))) {
        const dir = path.join(root, area, level, name);
        for (const f of fs.readdirSync(dir)) stamp(path.join(dir, f));
        if (fs.existsSync(path.join(dir, "prompts"))) for (const f of fs.readdirSync(path.join(dir, "prompts"))) stamp(path.join(dir, "prompts", f));
      }
    }
  }
  return parts.join("\n");
}

function catalog(): Catalog {
  const now = Date.now();
  const root = repoRoot();
  const hit = catalogCache.get(root);
  if (hit && now - hit.at < 2000) return hit.catalog;
  const sig = catalogSignature(root);
  if (hit?.sig === sig) hit.at = now;
  else catalogCache.set(root, { sig, at: now, catalog: loadCatalog() });
  return catalogCache.get(root)!.catalog;
}

// ---- Results ----

function entryOf(exp: string, ts: string): ResultEntry {
  const root = runsRoot();
  const dir = realInside(root, path.join(root, segment(exp), segment(ts)));
  if (!fs.existsSync(path.join(dir, "summary.json"))) throw new HttpError(404, `no experiment run ${exp}/${ts}`);
  return { experiment: exp, timestamp: ts, dir, summary: fillDescriptions(loadSummary(dir), catalog().benchmarks) };
}

function results() {
  return resultRows(resultDirs(), runsRoot());
}

/** GET standings?window=30d|90d|all (docs/design/standings.md). */
function standings(u: URL) {
  const w = u.searchParams.get("window") ?? "all";
  if (!(WINDOWS as readonly string[]).includes(w)) throw new HttpError(400, `window must be one of ${WINDOWS.join(", ")}`);
  return projectStandings(w as StandingsWindow, catalog().benchmarks, rootConfig().min_share ?? DEFAULT_MIN_SHARE);
}

function report(exp: string, ts: string) {
  const entry = entryOf(exp, ts);
  return runReport({
    entry,
    status: resultStatus(entry.summary),
    prev: prevRef(listResults(entry.experiment), entry),
    records: readRecords(entry.dir, entry.summary.runs),
    tests: loadResolvedTests(entry.dir),
  });
}

const RUN_FILES = ["prompt.md", "transcript.md", "diff.patch", "diff.stat", "final.md"];

/**
 * Files of a run folder that the UI may read: prompt.md, transcript.md, diff.patch, diff.stat,
 * final.md, checks/*, judges/*.json, artifacts/**, steps/**. Never agent-prompt.md (the agent
 * prompt), raw.jsonl, stderr.log, or run.json.
 */
export function shownFile(rel: string): boolean {
  const parts = rel.split("/");
  const base = parts.at(-1)!;
  if (base === "agent-prompt.md" || parts.some((p) => !p || p.startsWith("."))) return false;
  if (parts.length === 1) return RUN_FILES.includes(base);
  if (parts[0] === "checks") return parts.length === 2;
  if (parts[0] === "judges") return parts.length === 2 && base.endsWith(".json");
  if (parts[0] === "artifacts") return true;
  return parts[0] === "steps" && base !== "raw.jsonl" && base !== "stderr.log";
}

function runFiles(runDir: string): { name: string; bytes: number }[] {
  const out: { name: string; bytes: number }[] = [];
  const walk = (rel: string) => {
    for (const d of fs.readdirSync(path.join(runDir, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${d.name}` : d.name;
      // Symlinks are neither: an agent's link cannot lead the UI out of the run folder.
      if (d.isDirectory()) walk(r);
      else if (d.isFile() && shownFile(r)) out.push({ name: r, bytes: fs.statSync(path.join(runDir, r)).size });
    }
  };
  walk("");
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

function runKey(entry: ResultEntry, key: string): string {
  if (!entry.summary.runs.some((r) => r.key === key)) throw new HttpError(404, `no run ${key} in ${refOf(entry)}`);
  return key;
}

function run(exp: string, ts: string, rawKey: string) {
  const entry = entryOf(exp, ts);
  const key = runKey(entry, rawKey.split("/").map(segment).join("/"));
  const rec = readRecord(entry.dir, key);
  if (!rec) throw new HttpError(404, `${key} has not started`);
  const runDir = realInside(entry.dir, path.join(entry.dir, "runs", key));
  return { ...runDetail(entry.summary, rec, loadResolvedTests(entry.dir), runFiles(runDir)), logs_deleted: rec.logs_deleted ?? null };
}

const FILE_CAP = 2 * 1024 * 1024;

function runFile(exp: string, ts: string, url: URL): Response {
  const entry = entryOf(exp, ts);
  const key = runKey(entry, url.searchParams.get("key") ?? "");
  const name = url.searchParams.get("name") ?? "";
  if (!name || path.posix.normalize(name) !== name || name.startsWith("/") || name === ".." || name.startsWith("../") || /[\\\0]/.test(name)) {
    throw new HttpError(400, `bad file name ${JSON.stringify(name)}`);
  }
  if (!shownFile(name)) throw new HttpError(403, `${name} is not one of the files the UI shows`);
  const runDir = realInside(entry.dir, path.join(entry.dir, "runs", key));
  const file = realInside(runDir, path.join(runDir, name));
  const st = fs.statSync(file);
  if (!st.isFile()) throw new HttpError(404, `${name} is not a file`);
  const size = st.size;
  const buf = Buffer.alloc(Math.min(size, FILE_CAP));
  const fd = fs.openSync(file, "r");
  try {
    fs.readSync(fd, buf, 0, buf.length, 0);
  } finally {
    fs.closeSync(fd);
  }
  let text = new TextDecoder().decode(buf);
  if (size > FILE_CAP) text += `\n\n[truncated: the first 2 MB of ${(size / 1024 / 1024).toFixed(1)} MB]\n`;
  return new Response(text, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
}

/** Every run of the experiment runs that are running; only their summaries are read. */
function live() {
  const bms = new Map(catalog().benchmarks.map((b) => [b.id, b]));
  const running = new Set(resultRows(resultDirs(), runsRoot()).filter((r) => r.status === "running").map((r) => r.ref));
  return { runs: resultDirs().filter((d) => running.has(`${d.experiment}/${d.timestamp}`)).flatMap((d) => liveRuns({ ...d, summary: loadSummary(d.dir) }, bms)) };
}

// ---- Root ----

/** The benchmarks root: its bench.yaml name, folder, results and experiments folder names, and README. */
function root() {
  const c = rootConfig();
  let readmeText: string | null = null;
  try {
    readmeText = fs.readFileSync(path.join(c.dir, "README.md"), "utf8");
  } catch {
    // No README.
  }
  return { name: c.name, path: c.dir, results: c.results, experiments: c.experiments, readme: readmeText === null ? null : readmeSections(readmeText) };
}

// ---- Catalog ----

function readme(bm: Benchmark): string {
  try {
    return fs.readFileSync(realInside(bm.dir, path.join(bm.dir, "README.md")), "utf8");
  } catch {
    return "";
  }
}

function benchmarks() {
  const c = catalog();
  return {
    benchmarks: c.benchmarks.map((bm) => {
      const measures = splitReadme(readme(bm)).sections.find((s) => /^what it measures$/i.test(s.heading.trim()));
      return {
        id: bm.id,
        area: bm.area,
        level: bm.level,
        title: bm.title,
        tags: bm.tags,
        timeout_sec: bm.timeout_sec,
        steps: bm.steps.map((s) => ({ role: s.role })),
        summary: measures ? firstSentence(measures.markdown) : "",
      };
    }),
    errors: c.errors,
  };
}

function benchmark(params: string[]) {
  const id = params.map(segment).join("/");
  const c = catalog();
  const bm = c.benchmarks.find((b) => b.id === id);
  if (!bm) {
    const bad = c.errors.find((e) => e.id === id);
    throw new HttpError(404, bad ? `${id} is not a valid benchmark:\n${bad.problems.join("\n")}` : `no benchmark ${id}`);
  }
  const entries = listResults();
  return {
    id: bm.id,
    area: bm.area,
    level: bm.level,
    title: bm.title,
    tags: bm.tags,
    timeout_sec: bm.timeout_sec,
    workspace: bm.workspace,
    setup: bm.setup,
    outputs: bm.outputs,
    steps: bm.steps,
    checks: bm.checks,
    sandbox_image: bm.image,
    validate: { start_must_fail: bm.start_must_fail },
    rubric: bm.rubric,
    readme: readmeSections(readme(bm)),
    prompts: [...new Map(bm.steps.map((s) => [s.prompt, { file: s.prompt, text: s.text }])).values()],
    judge_notes: bm.judge_notes || null,
    history: benchmarkHistory(entries, id),
    criteria: benchmarkCriteria(entries, id),
    check_pass_rate: checkPassRate(entries, bm),
  };
}

function harness(raw: string): Harness {
  const h = segment(raw);
  if (!(HARNESSES as readonly string[]).includes(h)) throw new HttpError(404, `unknown harness ${JSON.stringify(h)} (${HARNESSES.join(", ")})`);
  return h as Harness;
}

// ---- Experiments ----

/** The experiment run that a check or launch retries or reruns. */
interface FromRun {
  ref: string;
  mode: FromMode;
  dir: string;
  summary: Summary;
  snap: Snapshot;
}

/** What a run starts with besides the experiment text: the selectors, the run options, and the run it retries or reruns. */
interface RunInputs {
  selectors: Selectors;
  includeDisabled: boolean;
  /** The `parallel` override; null keeps the file's. */
  parallel: number | null;
  from: FromRun | null;
}

function fromOf(v: unknown): FromRun | null {
  if (v === undefined || v === null) return null;
  if (!isObj(v) || typeof v.ref !== "string" || (v.mode !== "retry" && v.mode !== "rerun")) throw new HttpError(400, 'from must be { ref: "<experiment>/<timestamp>", mode: "retry" | "rerun" }');
  const parts = v.ref.split("/");
  if (parts.length !== 2) throw new HttpError(400, "from.ref must be <experiment>/<timestamp>");
  const entry = entryOf(parts[0], parts[1]);
  return { ref: refOf(entry), mode: v.mode, dir: entry.dir, summary: entry.summary, snap: readSnapshot(entry.dir) };
}

function runInputs(b: Obj): RunInputs {
  if (b.parallel !== undefined && b.parallel !== null && (!Number.isInteger(b.parallel) || (b.parallel as number) < 0)) throw new HttpError(400, "parallel must be a whole number, 0 or more");
  if (b.include_disabled !== undefined && typeof b.include_disabled !== "boolean") throw new HttpError(400, "include_disabled must be true or false");
  return { selectors: selectorsOf(b.selectors), includeDisabled: b.include_disabled === true, parallel: (b.parallel as number | null | undefined) ?? null, from: fromOf(b.from) };
}

/** The revision inputs of a check: the from run by ref and mode only. */
function revisionOf(text: string, inputs: RunInputs): string {
  return validationRevision(text, { ...inputs, from: inputs.from && { ref: inputs.from.ref, mode: inputs.from.mode } });
}

/**
 * The file an unsaved text is checked as: the snapshot's source for a retry or rerun (so
 * relative agent paths resolve as they did), else an untitled file in the experiments folder.
 */
function textFile(from: FromRun | null): string {
  return from?.snap.source ?? path.join(experimentsRoot(), "untitled.yaml");
}

interface Checked {
  doc: Obj | null;
  v: Validated;
  problems: LocatedProblem[];
  errors: number;
  warnings: number;
  /** What a retry would do; null without a retry. */
  retry: RetryPlan | null;
}

/**
 * Everything `bench check` and `bench run` would refuse or warn about, from the same
 * validateExperiment: the file, the catalog, the harnesses' models and agents, the selection,
 * and the environment for the selected runs; with `probe`, also the Docker model probes, and
 * with `models`, the pre-flight model check (only once nothing else is wrong). Each
 * problem has the line of its path; a test's value that comes from `defaults` has the line of
 * the default.
 */
async function check(text: string, file: string, inputs: RunInputs, probe: boolean, models = false): Promise<Checked> {
  let doc: unknown = null;
  try {
    doc = Bun.YAML.parse(text);
  } catch {
    // validateExperiment reports it.
  }
  const v = await validateExperiment(text, file, catalog(), { selectors: inputs.selectors, includeDisabled: inputs.includeDisabled, probe, models });
  const from = inputs.from;
  const retry = from?.mode === "retry" && v.experiment ? planRetry(from.dir, from.summary, v.selected, catalog()) : null;
  if (from?.mode === "retry" && v.experiment) retryProblems(from.summary, v.experiment.name, retry, isBenchRun, v.problems);
  return { doc: isObj(doc) ? doc : null, v, problems: locateProblems(text, v.problems.items), errors: v.problems.list.length, warnings: v.problems.warnings.length, retry };
}

/** The resolved experiment without agent prompts and env values. */
function publicExperiment(e: Experiment) {
  return {
    name: e.name,
    description: e.description,
    parallel: e.parallel,
    tests: e.tests.map((t) => ({
      ...t,
      subjects: t.subjects.map(subjectInfo),
      roles: Object.fromEntries(Object.entries(t.roles).map(([role, list]) => [role, list.map(subjectInfo)])),
      judges: t.judges.map(subjectInfo),
      env: Object.keys(t.env),
    })),
  };
}

async function validate(b: Obj) {
  if (typeof b.text !== "string") throw new HttpError(400, "text must be a string");
  const inputs = runInputs(b);
  const c = await check(b.text, textFile(inputs.from), inputs, true);
  const exp = c.v.experiment;
  const selected = c.v.selected;
  const counts = c.retry ? retryCounts(c.retry) : { kept: 0, rejudged: 0, again: selected.length, dropped: 0, total: selected.length };
  // A retry costs what it runs again; re-judging costs only the judges.
  const costed = c.retry ? c.retry.again : selected;
  return {
    doc: c.doc,
    experiment: exp ? publicExperiment(exp) : null,
    problems: c.problems,
    errors: c.errors,
    warnings: c.warnings,
    revision: revisionOf(b.text, inputs),
    plan: exp
      ? {
          runs: selected.length,
          per_test: exp.tests.map((t) => ({ index: t.index, benchmark: t.benchmark, enabled: t.enabled, runs: selected.filter((p) => p.test.index === t.index).length })),
          ...counts,
        }
      : null,
    estimate: exp ? estimateRuns(costed.map((p) => ({ benchmark: p.benchmark.id, subject: p.subject.label })), inputs.parallel ?? exp.parallel, pastRuns(listResults())) : null,
  };
}

/** The pre-flight model check ("Check models") for a validate body: one tiny call per model. */
async function probe(b: Obj) {
  if (typeof b.text !== "string") throw new HttpError(400, "text must be a string");
  const inputs = runInputs(b);
  const c = await check(b.text, textFile(inputs.from), inputs, false, true);
  return { results: c.v.models, problems: c.problems, errors: c.errors, warnings: c.warnings };
}

/** The experiment run's snapshot as an experiment document to edit, with its selection and its source file. */
function editable(exp: string, ts: string) {
  const entry = entryOf(exp, ts);
  const snap = readSnapshot(entry.dir);
  const root = experimentsRoot();
  const inside = snap.source !== null && path.dirname(snap.source) === root && fs.existsSync(snap.source);
  return {
    text: editableText(snap),
    selectors: snap.selectors,
    include_disabled: snap.include_disabled,
    parallel: snap.parallel,
    source: inside ? `${rootConfig().experiments}/${path.basename(snap.source!)}` : null,
  };
}

function render(b: Obj) {
  try {
    return { text: renderExperiment(b.doc) };
  } catch (e) {
    throw new HttpError(400, (e as Error).message);
  }
}

/** `<experiments>/<name>.yaml` as given, and its absolute path inside the root's experiments folder. */
function experimentFile(p: unknown, mustExist: boolean): { rel: string; abs: string } {
  const dirName = rootConfig().experiments;
  if (typeof p !== "string" || !p.startsWith(`${dirName}/`) || !/^[A-Za-z0-9][A-Za-z0-9._-]*\.ya?ml$/.test(p.slice(dirName.length + 1))) {
    throw new HttpError(400, `path must be ${dirName}/<name>.yaml, not ${JSON.stringify(p)}`);
  }
  const root = experimentsRoot();
  if (!fs.existsSync(root) && !mustExist) fs.mkdirSync(root, { recursive: true });
  let realRoot: string;
  try {
    realRoot = fs.realpathSync(root);
  } catch {
    throw new HttpError(404, `there is no ${dirName}/ folder`);
  }
  const abs = path.join(realRoot, path.posix.basename(p));
  if (fs.lstatSync(abs, { throwIfNoEntry: false })) realInside(root, abs);
  else if (mustExist) throw new HttpError(404, `no file ${p}`);
  return { rel: p, abs };
}

async function experiments() {
  const dir = experimentsRoot();
  const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => /^[A-Za-z0-9][A-Za-z0-9._-]*\.ya?ml$/.test(n)) : [];
  const entries = listResults();
  const none: RunInputs = { selectors: selectorsOf(undefined), includeDisabled: false, parallel: null, from: null };
  return Promise.all(names.sort().map(async (n) => {
    const abs = path.join(dir, n);
    const text = fs.readFileSync(abs, "utf8");
    const c = await check(text, abs, none, false);
    const name = typeof c.doc?.name === "string" && ID_RE.test(c.doc.name) ? c.doc.name : null;
    const last = name ? entries.find((e) => e.experiment === name) : undefined;
    return {
      file: `${rootConfig().experiments}/${n}`,
      name,
      description: typeof c.doc?.description === "string" ? c.doc.description : null,
      tests: Array.isArray(c.doc?.tests) ? (c.doc.tests as unknown[]).length : 0,
      mtime: fs.statSync(abs).mtime.toISOString(),
      last_run: last ? refOf(last) : null,
      problems: c.errors,
      warnings: c.warnings,
    };
  }));
}

function readExperiment(p: string | null) {
  const f = experimentFile(p, true);
  return { path: f.rel, text: fs.readFileSync(f.abs, "utf8") };
}

function saveExperiment(b: Obj) {
  const f = experimentFile(b.path, false);
  if (typeof b.text !== "string") throw new HttpError(400, "text must be a string");
  try {
    Bun.YAML.parse(b.text);
  } catch (e) {
    throw new HttpError(400, `not valid YAML: ${(e as Error).message}`);
  }
  if (b.create === true) {
    try {
      fs.writeFileSync(f.abs, b.text, { flag: "wx" });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST") throw new HttpError(409, `${f.rel} exists`);
      throw e;
    }
  } else {
    const tmp = `${f.abs}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, b.text);
    fs.renameSync(tmp, f.abs);
  }
  return { path: f.rel };
}

// ---- Launch ----

function selectorsOf(v: unknown): Selectors {
  const out: Selectors = { area: [], level: [], test: [], subject: [], tag: [] };
  if (v === undefined || v === null) return out;
  if (!isObj(v)) throw new HttpError(400, "selectors must be an object");
  for (const [k, list] of Object.entries(v)) {
    if (!(k in out)) throw new HttpError(400, `unknown selector ${JSON.stringify(k)} (${Object.keys(out).join(", ")})`);
    if (!Array.isArray(list) || !list.every((x) => typeof x === "string" && x)) throw new HttpError(400, `selectors.${k} must be a list of strings`);
    out[k as keyof Selectors] = list;
  }
  return out;
}

/** The results folder under `parent` that the `bench run` with `pid` made, if any yet. */
function resultsDirOf(parent: string, pid: number, since: string): string | null {
  for (const stamp of fs.readdirSync(parent).filter((s) => s >= since).sort().reverse()) {
    try {
      if (loadSummary(path.join(parent, stamp)).pid === pid) return path.join(parent, stamp);
    } catch {
      // No summary yet.
    }
  }
  return null;
}

/**
 * Starts `bench run` detached, so it outlives the UI, with its output in bench.log of its
 * results folder. The log starts in <results>/<exp>/ and moves into the results folder once
 * `bench run` has made it, or for a retry has taken over the experiment run (the open file
 * moves with it). Answers then.
 *
 * The experiment is a saved file (`path`) or an unsaved edit (`text`), which goes to
 * <results>/<exp>/.launch-<id>.yaml for `bench run` to read, parsed as the snapshot's source so
 * that the new snapshot still names it; with `save: true` the edit is first saved over that
 * source. `from` makes it a retry (`--resume`) or a rerun (`--rerun`) of that experiment run.
 *
 * The gate: the body's `revision` must be the one a validation of the same text, selectors,
 * options, and from returns, and a fresh validation here must find no errors; else 409.
 */
async function launch(b: Obj) {
  const inputs = runInputs(b);
  const from = inputs.from;
  if ((b.path === undefined) === (b.text === undefined)) throw new HttpError(400, "send the experiment as path (a saved file) or as text (an unsaved edit), not both");
  if (b.save !== undefined && typeof b.save !== "boolean") throw new HttpError(400, "save must be true or false");
  let text: string;
  let parsed: string;
  let shown: string;
  if (b.path !== undefined) {
    const f = experimentFile(b.path, true);
    if (b.save) throw new HttpError(400, "save goes with text: a saved file is already saved");
    text = fs.readFileSync(f.abs, "utf8");
    parsed = f.abs;
    shown = f.rel;
  } else {
    if (typeof b.text !== "string") throw new HttpError(400, "text must be a string");
    text = b.text;
    parsed = textFile(from);
    shown = "the edited experiment";
  }
  const revision = revisionOf(text, inputs);
  // The model check costs a model call per model: only for a launch that could start.
  const c = await check(text, parsed, inputs, true, b.revision === revision);
  const gate = { revision, problems: c.problems, errors: c.errors, warnings: c.warnings };
  if (typeof b.revision !== "string" || !b.revision) throw new HttpError(409, "revision is required: validate the same text with the same selectors, options, and from first", { ...gate, stale: true });
  if (b.revision !== revision) throw new HttpError(409, `${shown} or the run options changed since that validation; validate again`, { ...gate, stale: true });
  if (c.errors) throw new HttpError(409, `${shown} has ${c.errors} error${c.errors === 1 ? "" : "s"}`, { ...gate, stale: false });
  const exp = c.v.experiment!;

  const parent = path.join(runsRoot(), exp.name);
  fs.mkdirSync(parent, { recursive: true });
  const id = randomBytes(6).toString("hex");
  let file = parsed;
  let tmp: string | null = null;
  if (b.text !== undefined && b.save) {
    const source = from ? editable(path.basename(path.dirname(from.dir)), path.basename(from.dir)).source : null;
    if (!source) throw new HttpError(400, "save needs from, and an experiment run whose source file is still in the experiments folder");
    const target = experimentFile(source, true).abs;
    const part = `${target}.${process.pid}.tmp`;
    fs.writeFileSync(part, text);
    fs.renameSync(part, target);
    file = target;
  } else if (b.text !== undefined) {
    tmp = path.join(parent, `.launch-${id}.yaml`);
    fs.writeFileSync(tmp, text);
    file = tmp;
  }

  const args = [path.join(TOOL_DIR, "src", "cli.ts"), "run", file];
  if (tmp) args.push(`--source=${parsed}`);
  if (from) args.push(`--${from.mode === "retry" ? "resume" : "rerun"}=${from.dir}`);
  for (const [k, list] of Object.entries(inputs.selectors)) for (const v of list) args.push(`--${k}=${v}`);
  if (inputs.parallel !== null) args.push(`--parallel=${inputs.parallel}`);
  if (inputs.includeDisabled) args.push("--include-disabled");
  // Checked just now, above.
  args.push("--no-preflight");

  const since = timestamp(new Date(Date.now() - 2000));
  const log = path.join(parent, `.launch-${id}.log`);
  const fd = fs.openSync(log, "a");
  const child = spawn(process.execPath, args, { cwd: repoRoot(), env: { ...process.env, BENCH_ROOT: repoRoot() }, detached: true, stdio: ["ignore", fd, fd] });
  fs.closeSync(fd);
  child.unref();
  const ended: { code?: number | null } = {};
  child.on("exit", (code, signal) => {
    ended.code = code ?? (signal ? -1 : null);
  });
  child.on("error", () => {
    ended.code ??= -1;
  });
  const pid = child.pid;
  if (pid === undefined) throw new HttpError(500, `could not start ${process.execPath}`);

  const retrying = from?.mode === "retry";
  const deadline = Date.now() + 60_000;
  try {
    while (Date.now() < deadline) {
      const dir = retrying ? (summaryPid(from.dir) === pid ? from.dir : null) : resultsDirOf(parent, pid, since);
      if (dir) {
        // A retry keeps the earlier bench.log with the folders it replaced.
        const n = loadSummary(dir).retries?.length ?? 0;
        if (retrying && fs.existsSync(path.join(dir, "bench.log"))) {
          fs.mkdirSync(path.join(dir, "retries", String(n)), { recursive: true });
          fs.renameSync(path.join(dir, "bench.log"), path.join(dir, "retries", String(n), "bench.log"));
        }
        fs.renameSync(log, path.join(dir, "bench.log"));
        return { ref: `${exp.name}/${path.basename(dir)}`, pid };
      }
      if ("code" in ended) {
        const out = fs.readFileSync(log, "utf8").trim();
        fs.rmSync(log, { force: true });
        throw new HttpError(500, `bench run exited (code ${ended.code}) before it ${retrying ? "took over the experiment run" : "made a results folder"}${out ? `:\n${out.split("\n").slice(-20).join("\n")}` : ""}`);
      }
      await Bun.sleep(100);
    }
    throw new HttpError(504, `bench run (pid ${pid}) did not start within 60 s; its output is in ${log}`);
  } finally {
    // bench run has read the edit by the time it writes a summary (or has stopped).
    if (tmp) fs.rmSync(tmp, { force: true });
  }
}

/** The pid in a results folder's summary.json, or null. */
function summaryPid(dir: string): number | null {
  try {
    return loadSummary(dir).pid ?? null;
  } catch {
    return null;
  }
}

/** SIGINT to the run's `bench run`, which stops its active runs and marks the rest cancelled. */
function cancel(b: Obj) {
  const parts = typeof b.ref === "string" ? b.ref.split("/") : [];
  if (parts.length !== 2) throw new HttpError(400, "ref must be <experiment>/<timestamp>");
  const entry = entryOf(parts[0], parts[1]);
  const s = entry.summary;
  if (s.status !== "running") throw new HttpError(409, `${refOf(entry)} is ${s.status}, not running`);
  if (typeof s.pid !== "number") throw new HttpError(409, `${refOf(entry)} has no pid in summary.json (it started before bench recorded one); stop it with Ctrl-C where it runs`);
  if (!isBenchRun(s.pid)) throw new HttpError(409, `${refOf(entry)} is interrupted: its bench run (pid ${s.pid}) is gone`);
  process.kill(s.pid, "SIGINT");
  return { ok: true };
}

// ---- Projects: the central UI's list ----

const VERSION: string = JSON.parse(fs.readFileSync(path.join(TOOL_DIR, "package.json"), "utf8")).version;
const DAY_MS = 86_400_000;

function health() {
  return { ok: true, service: "bench-ui", version: VERSION };
}

/** One project's card: counts, the latest experiment run, live runs, and the last 30 days, from its own folders. */
function projectSummary(p: Project, now = Date.now()) {
  const { status, problem } = projectStatus(p);
  if (status !== "ok") return { ...p, status, problem };
  return withRoot(readRootConfig(p.path, "walk"), () => {
    const rows = resultRows(resultDirs(), runsRoot());
    const latest = rows[0];
    const best = latest?.subjects.filter((m) => m.score !== null).sort((a, b) => b.score! - a.score!)[0];
    const recent = rows.filter((r) => now - Date.parse(r.started_at) <= 30 * DAY_MS);
    const costs = recent.map((r) => r.cost_usd).filter((c): c is number => c !== null);
    const dir = experimentsRoot();
    return {
      ...p,
      status,
      problem: null,
      benchmarks: catalog().benchmarks.length,
      experiments: fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => /^[A-Za-z0-9][A-Za-z0-9._-]*\.ya?ml$/.test(n)).length : 0,
      latest_run: latest ? { ref: latest.ref, timestamp: latest.timestamp, best_subject: best?.label ?? null, score: best?.score ?? null } : null,
      live_runs: rows.filter((r) => r.status === "running").length,
      last_30_days: { experiment_runs: recent.length, runs: recent.reduce((n, r) => n + r.runs, 0), cost_usd: costs.length ? costs.reduce((a, b) => a + b, 0) : null },
    };
  });
}

function projects() {
  return { config: projectsFile(), projects: readProjects().map((p) => projectSummary(p)) };
}

/** What adding `input` would do; preview answers it, add acts on it. */
function planAdd(input: unknown, name: unknown) {
  if (typeof input !== "string" || !input.trim()) throw new HttpError(400, "path must be a non-empty string");
  if (name !== undefined && name !== null && typeof name !== "string") throw new HttpError(400, "name must be a string");
  const given = typeof name === "string" && name.trim() ? name.trim() : null;
  const expanded = expandHome(input.trim());
  const abs = path.resolve(expanded);
  const list = readProjects();
  const ids = list.map((p) => p.id);
  const base = { input, path: abs, root: null as string | null, listed: null as Project | null, create: false, init_dir: null as string | null, files: [] as string[] };
  if (!path.isAbsolute(expanded)) return { ...base, name: given ?? "", id: projectId(given ?? "", ids), problems: [`${input} is not an absolute path`] };
  const root = fs.existsSync(abs) ? rootAt(abs) : null;
  if (root) {
    const listed = list.find((p) => p.path === root) ?? null;
    const problems = listed ? [] : addProblems(root, list);
    let fallback = path.basename(root);
    try {
      fallback = readRootConfig(root).name;
    } catch (e) {
      problems.push((e as Error).message);
    }
    const shown = listed?.name ?? given ?? fallback;
    return { ...base, root, listed, name: shown, id: listed?.id ?? projectId(shown, ids), problems };
  }
  const dir = initDir(abs);
  const shown = given ?? defaultInitName(dir);
  return { ...base, create: true, init_dir: dir, files: initWouldWrite(dir), name: shown, id: projectId(shown, ids), problems: addProblems(dir, list, { planned: true }) };
}

/** Adds an existing root, or with `create: true` runs init where there is none, then adds it. The same guards as `bench projects add`. */
async function addProjectEndpoint(b: Obj) {
  const plan = planAdd(b.path, b.name);
  if (plan.problems.length) throw new HttpError(400, `cannot add ${plan.path}: ${plan.problems.join("; ")}`, { problems: plan.problems });
  if (plan.listed) return { project: plan.listed, added: false, created: false, files: [] };
  if (plan.root) return { ...addProject(plan.root, plan.name), created: false, files: [] };
  if (b.create !== true) {
    throw new HttpError(400, `there is no bench.yaml at or above ${plan.path}; send create: true to run bench init in ${plan.init_dir}`, { problems: [] });
  }
  const init = initRoot(plan.init_dir!, { name: plan.name, model: await exampleModel() });
  return { ...addProject(plan.init_dir!, plan.name), created: true, files: init.written };
}

function removeProjectEndpoint(b: Obj) {
  if (typeof b.id !== "string") throw new HttpError(400, "id must be a string");
  projectOf(b.id);
  return { removed: removeProject(b.id) };
}

/** The listed project with `id`; 404 with the ids when there is none. */
function projectOf(id: string): Project {
  const list = readProjects();
  const hit = list.find((p) => p.id === id);
  if (!hit) throw new HttpError(404, `no project "${id}"`, { ids: list.map((p) => p.id) });
  return hit;
}

// ---- Routing ----

type Handler = (req: Request, url: URL, params: string[]) => unknown;
type Route = [method: string, pattern: RegExp, handle: Handler];

/** The machine-wide endpoints. */
const GLOBAL_ROUTES: Route[] = [
  ["GET", /^\/api\/health$/, () => health()],
  ["GET", /^\/api\/projects$/, () => projects()],
  ["POST", /^\/api\/projects\/preview$/, async (r) => {
    const b = await body(r);
    return planAdd(b.path, b.name);
  }],
  ["POST", /^\/api\/projects\/add$/, async (r) => addProjectEndpoint(await body(r))],
  ["POST", /^\/api\/projects\/remove$/, async (r) => removeProjectEndpoint(await body(r))],
  ["GET", /^\/api\/settings$/, () => globalSettings()],
  ["POST", /^\/api\/settings$/, async (r) => saveGlobalSettings(await body(r))],
  ["GET", /^\/api\/logs\/preview$/, () => allProjectsClean(true)],
  ["POST", /^\/api\/logs\/clean$/, () => allProjectsClean(false)],
];

/** The endpoints of one project, served under /api/p/<id>/ for that project's root; patterns are without the prefix. */
const PROJECT_ROUTES: Route[] = [
  ["GET", /^\/api\/root$/, () => root()],
  ["GET", /^\/api\/results$/, () => results()],
  ["GET", /^\/api\/standings$/, (_r, u) => standings(u)],
  ["GET", /^\/api\/results\/([^/]+)\/([^/]+)$/, (_r, _u, [e, t]) => report(e, t)],
  // Before the run route, whose key pattern would take `/log` too.
  ["GET", /^\/api\/results\/([^/]+)\/([^/]+)\/runs\/(.+)\/log$/, (_r, u, [e, t, k]) => runLog(e, t, k, u)],
  ["GET", /^\/api\/results\/([^/]+)\/([^/]+)\/logs$/, (_r, _u, [e, t]) => experimentRunLogs(e, t)],
  ["GET", /^\/api\/results\/([^/]+)\/([^/]+)\/runs\/(.+)$/, (_r, _u, [e, t, k]) => run(e, t, k)],
  ["GET", /^\/api\/results\/([^/]+)\/([^/]+)\/file$/, (_r, u, [e, t]) => runFile(e, t, u)],
  ["GET", /^\/api\/results\/([^/]+)\/([^/]+)\/editable$/, (_r, _u, [e, t]) => editable(segment(e), segment(t))],
  ["GET", /^\/api\/live$/, () => live()],
  ["GET", /^\/api\/benchmarks$/, () => benchmarks()],
  ["GET", /^\/api\/benchmarks\/([^/]+)\/([^/]+)\/([^/]+)$/, (_r, _u, p) => benchmark(p)],
  ["GET", /^\/api\/harnesses$/, () => listHarnesses()],
  ["GET", /^\/api\/models\/([^/]+)$/, (_r, _u, [h]) => listModels(harness(h))],
  ["GET", /^\/api\/agents\/([^/]+)$/, (_r, _u, [h]) => listAgents(harness(h))],
  ["GET", /^\/api\/experiments$/, () => experiments()],
  ["GET", /^\/api\/experiments\/file$/, (_r, u) => readExperiment(u.searchParams.get("path"))],
  ["PUT", /^\/api\/experiments\/file$/, async (r) => saveExperiment(await body(r))],
  ["POST", /^\/api\/experiments\/validate$/, async (r) => validate(await body(r))],
  ["POST", /^\/api\/experiments\/probe$/, async (r) => probe(await body(r))],
  ["POST", /^\/api\/experiments\/render$/, async (r) => render(await body(r))],
  ["POST", /^\/api\/launch$/, async (r) => launch(await body(r))],
  ["POST", /^\/api\/launch\/cancel$/, async (r) => cancel(await body(r))],
  ["GET", /^\/api\/experiments\/([^/]+)\/runs$/, (_r, _u, [n]) => experimentRuns(n)],
  ["POST", /^\/api\/results\/delete$/, async (r) => deleteResults(await body(r))],
  ["POST", /^\/api\/logs\/delete$/, async (r) => deleteLogsEndpoint(await body(r))],
  ["GET", /^\/api\/logs\/preview$/, () => cleanPlan()],
  ["POST", /^\/api\/logs\/clean$/, () => cleanLogs()],
  ["GET", /^\/api\/settings$/, () => projectSettings()],
  ["POST", /^\/api\/settings$/, async (r) => saveProjectSettings(await body(r))],
];

async function dispatch(routes: Route[], req: Request, url: URL, pathname: string, shown = pathname): Promise<Response> {
  const matching = routes.filter(([, re]) => re.test(pathname));
  if (!matching.length) throw new HttpError(404, `no endpoint ${shown}`);
  const route = matching.find(([m]) => m === req.method || (req.method === "HEAD" && m === "GET"));
  if (!route) throw new HttpError(405, `${req.method} is not allowed on ${shown}`);
  const out = await route[2](req, url, route[1].exec(pathname)!.slice(1));
  return out instanceof Response ? out : json(out);
}

/**
 * The API: the machine-wide endpoints, and each project's under /api/p/<id>/. A project request
 * reads that project's bench.yaml again and runs with it as the root (withRoot), so every
 * module that asks rootConfig() sees that project.
 */
export async function handleApi(req: Request, url: URL): Promise<Response> {
  const scoped = /^\/api\/p\/([^/]+)(\/.*)?$/.exec(url.pathname);
  if (!scoped) return dispatch(GLOBAL_ROUTES, req, url, url.pathname);
  const p = projectOf(segment(scoped[1]));
  const { status, problem } = projectStatus(p);
  if (status !== "ok") throw new HttpError(409, `project "${p.id}" is ${status}: ${problem}`, { status, problem });
  return withRoot(readRootConfig(p.path, "walk"), () => dispatch(PROJECT_ROUTES, req, url, `/api${scoped[2] ?? ""}`, url.pathname));
}
