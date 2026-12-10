// Loads tasks and subjects from YAML files on disk, checks them, and writes new ones.
import fs from "node:fs";
import path from "node:path";
import { IGNORED_NAMES, SUBJECTS_DIR, TASKS_DIR } from "./config";
import type { CatalogError, CheckDef, Criterion, Harness, SubjectDef, TaskDef } from "./types";

const ID_RE = /^[a-z0-9][a-z0-9-]*$/;
const HARNESSES: readonly Harness[] = ["claude", "codex", "kiro", "omp", "text"];
const TASK_KEYS: Record<string, true> = { title: true, tags: true, prompt: true, timeout_sec: true, setup: true, outputs: true, checks: true, rubric: true, judge_notes: true };
const SUBJECT_KEYS: Record<string, true> = { name: true, harness: true, model: true, command: true, env: true, notes: true, default_judge: true };

type Obj = Record<string, unknown>;

class Invalid extends Error {}

function fail(msg: string): never {
  throw new Invalid(msg);
}

function isObj(v: unknown): v is Obj {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function parseYaml(text: string): Obj {
  let doc: unknown;
  try {
    doc = Bun.YAML.parse(text);
  } catch (e) {
    fail(`YAML: ${(e as Error).message}`);
  }
  if (!isObj(doc)) fail("the file must be a YAML mapping");
  return doc;
}

function rejectUnknown(doc: Obj, known: Record<string, true>): void {
  for (const key of Object.keys(doc)) if (!Object.hasOwn(known, key)) fail(`unknown key "${key}"`);
}

function str(doc: Obj, key: string, required: boolean, fallback = ""): string {
  const v = doc[key];
  if (v === undefined || v === null) {
    if (required) fail(`"${key}" is required`);
    return fallback;
  }
  if (typeof v !== "string" && typeof v !== "number") fail(`"${key}" must be a string`);
  const s = String(v);
  if (required && !s.trim()) fail(`"${key}" must not be empty`);
  return s;
}

function num(doc: Obj, key: string, fallback: number): number {
  const v = doc[key];
  if (v === undefined || v === null) return fallback;
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) fail(`"${key}" must be a positive number`);
  return v;
}

function strList(doc: Obj, key: string): string[] {
  const v = doc[key];
  if (v === undefined || v === null) return [];
  if (typeof v === "string") return [v];
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) fail(`"${key}" must be a list of strings`);
  return v as string[];
}

function list(doc: Obj, key: string): Obj[] {
  const v = doc[key];
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || !v.every(isObj)) fail(`"${key}" must be a list of mappings`);
  return v as Obj[];
}

function itemId(item: Obj, key: string, index: number, seen: Set<string>): string {
  const id = str(item, "id", true);
  if (!ID_RE.test(id)) fail(`${key}[${index}].id "${id}" must be lowercase kebab-case`);
  if (seen.has(id)) fail(`${key}[${index}].id "${id}" is used twice`);
  seen.add(id);
  return id;
}

function parseChecks(doc: Obj): CheckDef[] {
  const seen = new Set<string>();
  return list(doc, "checks").map((c, i) => ({
    id: itemId(c, "checks", i, seen),
    name: str(c, "name", false, String(c.id)),
    run: str(c, "run", true),
    weight: num(c, "weight", 1),
    timeout_sec: num(c, "timeout_sec", 300),
  }));
}

function parseRubric(doc: Obj): Criterion[] {
  const seen = new Set<string>();
  const items = list(doc, "rubric");
  if (items.length === 0) fail(`"rubric" needs at least one criterion`);
  return items.map((c, i) => ({
    id: itemId(c, "rubric", i, seen),
    name: str(c, "name", true),
    weight: num(c, "weight", 1),
    guide: str(c, "guide", false).trim(),
  }));
}

/** Parses task.yaml text. Throws with a readable message when the task is not valid. */
export function parseTask(text: string, category: string, id: string, dir: string): TaskDef {
  const doc = parseYaml(text);
  rejectUnknown(doc, TASK_KEYS);
  return {
    id,
    category,
    title: str(doc, "title", true),
    tags: strList(doc, "tags"),
    prompt: str(doc, "prompt", true).trim(),
    timeout_sec: num(doc, "timeout_sec", 1200),
    setup: strList(doc, "setup"),
    outputs: strList(doc, "outputs"),
    checks: parseChecks(doc),
    rubric: parseRubric(doc),
    judge_notes: str(doc, "judge_notes", false).trim(),
    dir,
  };
}

export function parseSubject(text: string, id: string, file: string): SubjectDef {
  const doc = parseYaml(text);
  rejectUnknown(doc, SUBJECT_KEYS);
  const harness = str(doc, "harness", true) as Harness;
  if (!HARNESSES.includes(harness)) fail(`"harness" must be one of ${HARNESSES.join(", ")}`);
  const command = strList(doc, "command");
  if (command.length === 0) fail(`"command" must be a non-empty list of strings`);
  const env = doc.env ?? {};
  if (!isObj(env) || Object.values(env).some((v) => typeof v !== "string")) fail(`"env" must map names to strings`);
  if (doc.default_judge !== undefined && typeof doc.default_judge !== "boolean") fail(`"default_judge" must be true or false`);
  return {
    id,
    name: str(doc, "name", true),
    harness,
    model: str(doc, "model", false),
    command,
    env: env as Record<string, string>,
    notes: str(doc, "notes", false).trim(),
    default_judge: doc.default_judge === true,
    file,
  };
}

function subdirs(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith("."))
    .map((d) => d.name)
    .sort();
}

export function loadTasks(): { tasks: TaskDef[]; errors: CatalogError[] } {
  const tasks: TaskDef[] = [];
  const errors: CatalogError[] = [];
  const seen = new Map<string, string>();
  for (const category of subdirs(TASKS_DIR)) {
    for (const id of subdirs(path.join(TASKS_DIR, category))) {
      const dir = path.join(TASKS_DIR, category, id);
      const file = path.join(dir, "task.yaml");
      if (!fs.existsSync(file)) continue;
      try {
        if (!ID_RE.test(category)) fail(`category folder "${category}" must be lowercase kebab-case`);
        if (!ID_RE.test(id)) fail(`task folder "${id}" must be lowercase kebab-case`);
        if (seen.has(id)) fail(`task id "${id}" is also used by ${seen.get(id)}`);
        tasks.push(parseTask(fs.readFileSync(file, "utf8"), category, id, dir));
        seen.set(id, file);
      } catch (e) {
        errors.push({ path: file, error: e instanceof Error ? e.message : String(e) });
      }
    }
  }
  return { tasks, errors };
}

export function loadSubjects(): { subjects: SubjectDef[]; errors: CatalogError[] } {
  const subjects: SubjectDef[] = [];
  const errors: CatalogError[] = [];
  if (!fs.existsSync(SUBJECTS_DIR)) return { subjects, errors };
  for (const name of fs.readdirSync(SUBJECTS_DIR).sort()) {
    if (!name.endsWith(".yaml")) continue;
    const file = path.join(SUBJECTS_DIR, name);
    const id = name.slice(0, -".yaml".length);
    try {
      if (!ID_RE.test(id)) fail(`file name "${id}" must be lowercase kebab-case`);
      subjects.push(parseSubject(fs.readFileSync(file, "utf8"), id, file));
    } catch (e) {
      errors.push({ path: file, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return { subjects, errors };
}

export function findTask(id: string): TaskDef | undefined {
  return loadTasks().tasks.find((t) => t.id === id);
}

export function findSubject(id: string): SubjectDef | undefined {
  return loadSubjects().subjects.find((s) => s.id === id);
}

/** Error that the HTTP layer returns as 400 with its message. */
export class UserError extends Error {}

function checkId(kind: string, id: string): void {
  if (!ID_RE.test(id)) throw new UserError(`${kind} must be lowercase kebab-case, for example "my-task"`);
}

function asUserError<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof Invalid) throw new UserError(e.message);
    throw e;
  }
}

/** Lists files under a folder, relative to it, for display. */
export function listFiles(dir: string, limit = 500): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  const walk = (rel: string) => {
    for (const d of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      if (out.length >= limit) return;
      const p = rel ? `${rel}/${d.name}` : d.name;
      if (d.isDirectory()) walk(p);
      else out.push(p);
    }
  };
  walk("");
  return out.sort();
}

/** Copies a folder without .git, dependency folders, and caches. */
export function copyTree(from: string, to: string): void {
  const keep = (src: string) => {
    const name = path.basename(src);
    return !IGNORED_NAMES.some((pat) => (pat.startsWith("*.") ? name.endsWith(pat.slice(1)) : name === pat));
  };
  fs.cpSync(from, to, { recursive: true, filter: keep });
}

export function createTask(input: { category: string; id: string; yaml: string; fixture_from?: string }): TaskDef {
  checkId("category", input.category);
  checkId("task id", input.id);
  const { tasks } = loadTasks();
  if (tasks.some((t) => t.id === input.id)) throw new UserError(`task "${input.id}" already exists`);
  const dir = path.join(TASKS_DIR, input.category, input.id);
  if (fs.existsSync(dir)) throw new UserError(`folder ${dir} already exists`);
  const task = asUserError(() => parseTask(input.yaml, input.category, input.id, dir));
  const from = input.fixture_from?.trim();
  if (from) {
    if (!path.isAbsolute(from)) throw new UserError("the fixture folder must be an absolute path");
    if (!fs.statSync(from, { throwIfNoEntry: false })?.isDirectory()) throw new UserError(`${from} is not a folder`);
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "task.yaml"), input.yaml);
  if (from) copyTree(from, path.join(dir, "fixture"));
  return task;
}

export function updateTask(id: string, yaml: string): TaskDef {
  const old = findTask(id);
  if (!old) throw new UserError(`task "${id}" does not exist`);
  const task = asUserError(() => parseTask(yaml, old.category, id, old.dir));
  fs.writeFileSync(path.join(old.dir, "task.yaml"), yaml);
  return task;
}

export function saveSubject(id: string, yaml: string, create: boolean): SubjectDef {
  checkId("subject id", id);
  const file = path.join(SUBJECTS_DIR, `${id}.yaml`);
  if (create && fs.existsSync(file)) throw new UserError(`subject "${id}" already exists`);
  if (!create && !fs.existsSync(file)) throw new UserError(`subject "${id}" does not exist`);
  const subject = asUserError(() => parseSubject(yaml, id, file));
  fs.mkdirSync(SUBJECTS_DIR, { recursive: true });
  fs.writeFileSync(file, yaml);
  return subject;
}

export const TASK_TEMPLATE = `title: Short title of the task
tags: [python]
timeout_sec: 1200
# The prompt that each subject gets. The work folder holds a copy of fixture/ as a git repo.
prompt: |
  Describe the job here, as you would to a teammate.
# Optional. Files that the agent must write, saved as artifacts.
outputs: []
# Optional. Shell commands, run after the base commit. $BENCH_TASK_DIR is the task folder.
setup: []
# Optional. Commands run after the agent stops, after hidden/ is copied in. Exit 0 = pass.
checks:
  - id: tests
    name: Hidden tests
    run: python3 -m unittest discover -s tests_hidden
    weight: 1
# What the judge and you score from 1 to 5.
rubric:
  - id: correctness
    name: Correctness
    weight: 3
    guide: 5 = does all that was asked, with edge cases. 1 = wrong or missing.
  - id: quality
    name: Code quality
    weight: 2
    guide: 5 = clear, idiomatic, fits the code base. 1 = hard to read or maintain.
# Private to the judge. The subject never sees it.
judge_notes: |
  Ground truth for the judge.
`;

export const SUBJECT_TEMPLATE = `name: Claude Code (Sonnet)
# claude, codex, kiro, omp, or text. Picks the parser for the transcript, cost, and tokens.
harness: claude
model: sonnet
# argv. Placeholders: {model} {prompt} {prompt_file} {workdir} {run_dir} {bench_root}.
# Without {prompt} or {prompt_file}, the prompt goes to stdin.
command: [claude, -p, --model, "{model}", --output-format, stream-json, --verbose, --dangerously-skip-permissions, --no-session-persistence]
env: {}
notes: ""
`;
