// Loads and checks experiment files, resolves the defaults into each test, and expands the run
// matrix: test × subject × repeat, with roles filling the later steps of a benchmark.
import fs from "node:fs";
import path from "node:path";
import { type Catalog, Fields, type Obj, Problems, benchmarkSelected, isObj, parseYamlMapping } from "./catalog";
import { DEFAULT_IMAGE, ID_RE, UserError, repoRoot } from "./config";
import { type ResolvedAgent, resolveAgent } from "./harness";
import { DOCKER_HARNESSES } from "./sandbox";
import { type Experiment, HARNESSES, type Harness, type RunPlan, type Sandbox, type Scoring, type Selectors, type Subject, type Test } from "./types";

const TOP_KEYS = ["name", "description", "parallel", "repeats", "defaults", "tests"];
const SETTING_KEYS = ["subjects", "roles", "judges", "sandbox", "image", "judge_sandbox", "timeout_multiplier", "retries", "scoring", "env"];
const TEST_KEYS = ["benchmark", "enabled", "repeats", ...SETTING_KEYS];
const SUBJECT_KEYS = ["label", "harness", "model", "agent", "thinking", "args", "command", "env"];
const SANDBOXES: readonly Sandbox[] = ["none", "docker"];
const LABEL_RE = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;
export const DEFAULT_SCORING: Scoring = { checks: 0.5, judge: 0.5 };

/** A role entry that names a subject of the same test by label: `{ label: qwen }`. */
interface LabelRef {
  ref: string;
  where: string;
}
type RoleEntry = Subject | LabelRef;

interface Settings {
  subjects?: Subject[];
  roles?: Record<string, RoleEntry[]>;
  judges?: Subject[];
  sandbox?: Sandbox;
  image?: string;
  judge_sandbox?: Sandbox;
  timeout_multiplier?: number;
  retries?: number;
  scoring?: Scoring;
  env?: Record<string, string>;
}

/** `<harness>-<model>[+<agent>]`, with the model's provider prefix dropped, safe as a folder name. */
export function defaultLabel(s: { harness: Harness; model: string | null; agent?: string | null; command?: string[] | null }): string {
  const model = s.model ? s.model.split("/").pop()! : s.harness === "command" && s.command?.length ? path.basename(s.command[0]) : "default";
  return `${s.harness}-${model}${s.agent ? `+${s.agent}` : ""}`.replace(/[^A-Za-z0-9._+-]+/g, "-");
}

/** Parses one subject or judge. `bases` are the folders that a relative agent path is tried in. */
export function parseSubject(item: unknown, where: string, problems: Problems, bases: string[]): Subject | undefined {
  if (!isObj(item)) {
    problems.add(where, "must be a mapping with at least `harness`");
    return undefined;
  }
  const f = new Fields(item, where, problems);
  f.only(SUBJECT_KEYS);
  const harness = f.str("harness", true) as Harness | undefined;
  if (harness !== undefined && !HARNESSES.includes(harness)) {
    f.fail("harness", `"${harness}" must be one of ${HARNESSES.join(", ")}`);
    return undefined;
  }
  const model = f.str("model") ?? null;
  const thinking = f.str("thinking") ?? null;
  const args = f.strList("args") ?? [];
  const command = f.strList("command") ?? null;
  const env = f.env("env") ?? {};
  const agentValue = f.str("agent");
  let label = f.str("label");
  if (label !== undefined && !LABEL_RE.test(label)) f.fail("label", `"${label}" may hold only letters, digits, and . _ + -`);
  if (harness === undefined) return undefined;
  if (harness === "command") {
    if (!command?.length) f.fail("command", "is required for harness command");
    if (thinking) f.fail("thinking", "is not used by harness command");
  } else if (command) f.fail("command", "is only for harness command; use args for extra arguments");

  let agent: ResolvedAgent | undefined;
  if (agentValue !== undefined && agentValue !== "none") {
    try {
      agent = resolveAgent(harness, agentValue, { bases, model, thinking });
    } catch (e) {
      f.fail("agent", (e as Error).message);
    }
  }
  const effModel = model ?? agent?.model ?? null;
  label ??= defaultLabel({ harness, model: effModel, agent: agent?.info.name, command });
  return {
    label,
    harness,
    model: effModel,
    agent: agent?.info ?? null,
    thinking: thinking ?? agent?.thinking ?? null,
    args,
    command,
    env,
    ...(agent?.prompt !== undefined ? { agent_prompt: agent.prompt } : {}),
    ...(agent?.args.length ? { agent_args: agent.args } : {}),
  };
}

/** A list of mappings; one mapping counts as a list of one. */
function entries(f: Fields, key: string): unknown[] | undefined {
  const v = f.obj[key];
  if (v === undefined || v === null) return undefined;
  if (isObj(v)) return [v];
  return f.list(key);
}

function parseSettings(obj: Obj, where: string, problems: Problems, bases: string[], known: string[]): Settings {
  const f = new Fields(obj, where, problems);
  f.only(known);
  const out: Settings = {};
  const subjects = entries(f, "subjects");
  if (subjects !== undefined) {
    if (subjects.length === 0) f.fail("subjects", "needs at least one subject");
    out.subjects = subjects.map((s, i) => parseSubject(s, `${f.at("subjects")}[${i}]`, problems, bases)).filter((s) => s !== undefined);
  }
  const judges = entries(f, "judges");
  if (judges !== undefined) out.judges = judges.map((s, i) => parseSubject(s, `${f.at("judges")}[${i}]`, problems, bases)).filter((s) => s !== undefined);
  const roles = f.mapping("roles");
  if (roles) {
    out.roles = {};
    for (const [role, v] of Object.entries(roles)) {
      const rw = `${f.at("roles")}.${role}`;
      if (!ID_RE.test(role)) problems.add(rw, "role names are lowercase kebab-case");
      const list = isObj(v) ? [v] : Array.isArray(v) ? v : null;
      if (!list || list.length === 0) {
        problems.add(rw, "must be a subject or a non-empty list of subjects");
        continue;
      }
      out.roles[role] = list
        .map((item, i): RoleEntry | undefined => {
          const iw = isObj(v) ? rw : `${rw}[${i}]`;
          if (isObj(item) && Object.keys(item).length === 1 && typeof item.label === "string") return { ref: item.label, where: iw };
          return parseSubject(item, iw, problems, bases);
        })
        .filter((s) => s !== undefined);
    }
  }
  for (const key of ["sandbox", "judge_sandbox"] as const) {
    const s = f.str(key);
    if (s === undefined) continue;
    if (!SANDBOXES.includes(s as Sandbox)) f.fail(key, `"${s}" must be none or docker`);
    else out[key] = s as Sandbox;
  }
  out.image = f.str("image");
  out.timeout_multiplier = f.num("timeout_multiplier", { positive: true });
  out.retries = f.num("retries", { int: true, min: 0 });
  const scoring = f.mapping("scoring");
  if (scoring) {
    const s = new Fields(scoring, f.at("scoring"), problems);
    s.only(["checks", "judge"]);
    const checks = s.num("checks", { min: 0 }) ?? 0;
    const judge = s.num("judge", { min: 0 }) ?? 0;
    if (checks + judge <= 0) f.fail("scoring", "checks and judge weights must not both be 0");
    out.scoring = { checks, judge };
  }
  out.env = f.env("env");
  for (const k of Object.keys(out) as (keyof Settings)[]) if (out[k] === undefined) delete out[k];
  return out;
}

function uniqueLabels(list: Subject[], where: string, problems: Problems): void {
  const seen = new Set<string>();
  for (const s of list) {
    if (seen.has(s.label)) problems.add(where, `label "${s.label}" is used twice; give each one its own label`);
    seen.add(s.label);
  }
}

/** Applies the defaults to one test: its own value replaces the default, env maps merge. */
function mergeTest(index: number, bmId: string, enabled: boolean, repeats: number, d: Settings, t: Settings, problems: Problems): Test {
  const where = `tests[${index}]`;
  const subjects = t.subjects ?? d.subjects ?? [];
  if (subjects.length === 0 && !t.subjects && !d.subjects) problems.add(where, "has no subjects; set defaults.subjects or tests[].subjects");
  const roles: Record<string, Subject[]> = {};
  for (const [role, list] of Object.entries(t.roles ?? d.roles ?? {})) {
    roles[role] = list.flatMap((e) => {
      if (!("ref" in e)) return [e];
      const hit = subjects.find((s) => s.label === e.ref);
      if (!hit) problems.add(e.where, `no subject labelled "${e.ref}" in this test's subjects`);
      return hit ? [hit] : [];
    });
    uniqueLabels(roles[role], `${where}.roles.${role}`, problems);
  }
  const judges = t.judges ?? d.judges ?? [];
  uniqueLabels(subjects, `${where}.subjects`, problems);
  uniqueLabels(judges, `${where}.judges`, problems);
  return {
    index,
    benchmark: bmId,
    enabled,
    repeats,
    subjects,
    roles,
    judges,
    sandbox: t.sandbox ?? d.sandbox ?? "none",
    image: t.image ?? d.image ?? null,
    judge_sandbox: t.judge_sandbox ?? d.judge_sandbox ?? null,
    timeout_multiplier: t.timeout_multiplier ?? d.timeout_multiplier ?? 1,
    retries: t.retries ?? d.retries ?? 0,
    scoring: t.scoring ?? d.scoring ?? DEFAULT_SCORING,
    env: { ...d.env, ...t.env },
  };
}

/**
 * Parses an experiment file. Relative agent paths are tried next to the file, then at the
 * repo root. Returns every problem found, with its place in the file.
 */
export function parseExperiment(text: string, file: string): { experiment: Experiment | null; problems: string[] } {
  const problems = new Problems();
  const doc = parseYamlMapping(text, problems);
  if (!doc) return { experiment: null, problems: problems.list };
  const bases = [path.dirname(path.resolve(file)), repoRoot()];
  const f = new Fields(doc, "", problems);
  f.only(TOP_KEYS);
  const name = f.id("name", true) ?? "";
  const parallel = f.num("parallel", { int: true, min: 0 }) ?? 0;
  const repeats = f.num("repeats", { int: true, positive: true }) ?? 1;
  const defaultsObj = f.mapping("defaults") ?? {};
  const defaults = parseSettings(defaultsObj, "defaults", problems, bases, SETTING_KEYS);
  const testItems = f.list("tests");
  if (testItems === undefined) f.fail("tests", "is required");
  else if (testItems.length === 0) f.fail("tests", "needs at least one test");
  const tests: Test[] = [];
  (testItems ?? []).forEach((item, i) => {
    const where = `tests[${i}]`;
    if (!isObj(item)) return problems.add(where, "must be a mapping with `benchmark`");
    const tf = new Fields(item, where, problems);
    const bm = tf.str("benchmark", true);
    if (bm !== undefined && !/^[^/\s]+\/[^/\s]+\/[^/\s]+$/.test(bm)) tf.fail("benchmark", `"${bm}" must be <area>/<level>/<benchmark>`);
    const enabled = tf.bool("enabled") ?? true;
    const testRepeats = tf.num("repeats", { int: true, positive: true }) ?? repeats;
    const own = parseSettings(item, where, problems, bases, TEST_KEYS);
    tests.push(mergeTest(i, bm ?? "", enabled, testRepeats, defaults, own, problems));
  });
  const seen = new Map<string, number>();
  for (const t of tests) {
    for (const s of t.subjects) {
      const key = `${t.benchmark}\u0000${s.label}`;
      const prev = seen.get(key);
      if (prev !== undefined) problems.add(`tests[${t.index}]`, `runs ${t.benchmark} with subject "${s.label}" like tests[${prev}]; give the subject another label`);
      else seen.set(key, t.index);
    }
  }
  if (!problems.empty) return { experiment: null, problems: problems.list };
  return { experiment: { name, description: f.str("description") ?? "", parallel, file: path.resolve(file), tests }, problems: [] };
}

/** Loads an experiment file; throws a UserError listing every problem. */
export function loadExperiment(file: string): Experiment {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    throw new UserError(`cannot read experiment file ${file}`);
  }
  const { experiment, problems } = parseExperiment(text, file);
  if (!experiment) throw new UserError(`${file}:\n${problems.map((p) => `  ${p}`).join("\n")}`);
  return experiment;
}

/** Problems of an experiment against the benchmarks: missing benchmarks, unfilled roles, harnesses Docker cannot run. */
export function checkAgainstCatalog(exp: Experiment, catalog: Catalog): string[] {
  const problems = new Problems();
  for (const t of exp.tests) {
    const where = `tests[${t.index}] (${t.benchmark})`;
    const bm = catalog.benchmarks.find((b) => b.id === t.benchmark);
    if (!bm) {
      const bad = catalog.errors.find((e) => e.id === t.benchmark);
      problems.add(where, bad ? `the benchmark is not valid:\n    ${bad.problems.join("\n    ")}` : "no such benchmark");
      continue;
    }
    const first = bm.steps[0].role;
    const later = [...new Set(bm.steps.map((s) => s.role).filter((r) => r !== first))];
    for (const role of Object.keys(t.roles)) {
      if (role === first) problems.add(where, `roles.${role}: "${role}" is the first step's role, which the subjects fill`);
      else if (!later.includes(role)) problems.add(where, `roles.${role}: the benchmark has no such role (${later.length ? `its later roles: ${later.join(", ")}` : "it has one role"})`);
    }
    for (const role of later) if (!t.roles[role]?.length) problems.add(where, `role "${role}" needs a subject in roles`);
    if (t.sandbox === "docker") {
      for (const s of [...t.subjects, ...Object.values(t.roles).flat()]) {
        if (!DOCKER_HARNESSES.includes(s.harness)) problems.add(where, `subject "${s.label}": sandbox docker supports harness ${DOCKER_HARNESSES.join(" and ")}, not ${s.harness}`);
      }
    }
    if (t.judge_sandbox === "docker") {
      for (const j of t.judges) {
        if (!DOCKER_HARNESSES.includes(j.harness)) problems.add(where, `judge "${j.label}": judge_sandbox docker supports harness ${DOCKER_HARNESSES.join(" and ")}, not ${j.harness}`);
      }
    }
  }
  return problems.list;
}

/** Where a test's judges run: its judge_sandbox, else docker when Docker is up and supports every judge's harness. */
export function judgeSandbox(t: Test, dockerOk: boolean): Sandbox {
  return t.judge_sandbox ?? (dockerOk && t.judges.length > 0 && t.judges.every((j) => DOCKER_HARNESSES.includes(j.harness)) ? "docker" : "none");
}

/**
 * The runs of an experiment, in file order: for each selected test, each selected subject,
 * each repeat. The first step's role (and any later step with the same role) is played by
 * the subject; other steps by every subject listed for their role. The test's env merges
 * under each subject's own env.
 */
export function expandMatrix(exp: Experiment, catalog: Catalog, sel: Selectors, opts: { includeDisabled: boolean; dockerOk: boolean }): RunPlan[] {
  const plans: RunPlan[] = [];
  const withEnv = (s: Subject, env: Record<string, string>): Subject => ({ ...s, env: { ...env, ...s.env } });
  for (const t of exp.tests) {
    if (!t.enabled && !opts.includeDisabled) continue;
    const bm = catalog.benchmarks.find((b) => b.id === t.benchmark);
    if (!bm || !benchmarkSelected(bm, sel)) continue;
    const first = bm.steps[0].role;
    for (const subject0 of t.subjects) {
      if (sel.subject.length && !sel.subject.includes(subject0.label)) continue;
      const subject = withEnv(subject0, t.env);
      for (let r = 1; r <= t.repeats; r++) {
        plans.push({
          key: `${bm.id.replaceAll("/", "__")}/${subject.label}/r${r}`,
          test: t,
          benchmark: bm,
          subject,
          repeat: r,
          steps: bm.steps.map((st, i) => ({
            index: i + 1,
            role: st.role,
            prompt: st.prompt,
            text: st.text,
            subjects: st.role === first ? [subject] : (t.roles[st.role] ?? []).map((s) => withEnv(s, t.env)),
          })),
          sandbox: t.sandbox,
          image: t.image ?? bm.image ?? DEFAULT_IMAGE,
          judge_sandbox: judgeSandbox(t, opts.dockerOk),
          timeout_sec: Math.round(bm.timeout_sec * t.timeout_multiplier),
        });
      }
    }
  }
  return plans;
}
