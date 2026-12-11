import { afterAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Catalog, Problems } from "./catalog";
import { type HarnessData, type ValidateOptions, checkAgainstCatalog, expandMatrix, parseExperiment, validateExperiment, validationRevision } from "./experiment";
import type { Benchmark, Experiment, Selectors } from "./types";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bench-experiment-test-"));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

function parse(yaml: string): Experiment {
  const { experiment, problems } = parseExperiment(yaml, path.join(tmp, "exp.yaml"));
  expect(problems).toEqual([]);
  return experiment!;
}

function bench(id: string, extra: Partial<Benchmark> = {}): Benchmark {
  const [area, level, name] = id.split("/");
  return {
    id, area, level, name, dir: `/nowhere/${id}`, title: name, tags: [], timeout_sec: 100, workspace: [], setup: [], outputs: [],
    steps: [{ role: "agent", prompt: "prompts/prompt.md", text: "Do it." }], checks: [], image: null, start_must_fail: true, rubric: [], judge_notes: "",
    ...extra,
  };
}

const catalog: Catalog = {
  root: "/nowhere",
  image: null,
  errors: [],
  benchmarks: [
    bench("coding/easy/csv-bug", { tags: ["python"], image: "bench-sandbox:python" }),
    bench("coding/hard/refactor", { tags: ["typescript"] }),
    bench("docs/easy/readme", { tags: ["python", "docs"] }),
    bench("workflows/medium/wrr", {
      steps: [
        { role: "author", prompt: "p/1.md", text: "Write." },
        { role: "reviewer", prompt: "p/2.md", text: "Review." },
        { role: "author", prompt: "p/3.md", text: "Revise." },
      ],
    }),
  ],
};

const none: Selectors = { area: [], level: [], test: [], subject: [], tag: [] };
const QWEN = "{ label: qwen, harness: omp, model: devdesk-gpu/qwen4-35b-a3b }";
const GROK = "{ label: grok, harness: omp, model: kiro/grok-4.7 }";

describe("defaults", () => {
  test("a test's value replaces the default; env maps merge; unset values get the built-in defaults", () => {
    const exp = parse(`
name: e
defaults:
  subjects: [${QWEN}, ${GROK}]
  judges: [{ label: j, harness: omp, model: devdesk-gpu/qwen4-35b-a3b }]
  scoring: { checks: 1, judge: 3 }
  env: { A: "1", B: "2" }
  retries: 2
tests:
  - benchmark: coding/easy/csv-bug
  - benchmark: coding/hard/refactor
    subjects: [${GROK}]
    scoring: { checks: 1 }
    env: { B: "3", C: 4 }
    timeout_multiplier: 2
    judge_sandbox: none
`);
    const [a, b] = exp.tests;
    expect(a.subjects.map((s) => s.label)).toEqual(["qwen", "grok"]);
    expect(a.scoring).toEqual({ checks: 1, judge: 3 });
    expect(a.env).toEqual({ A: "1", B: "2" });
    expect([a.retries, a.timeout_multiplier, a.sandbox, a.judge_sandbox, a.repeats]).toEqual([2, 1, "none", null, 1]);
    expect(b.subjects.map((s) => s.label)).toEqual(["grok"]);
    expect(b.scoring).toEqual({ checks: 1, judge: 0 });
    expect(b.env).toEqual({ A: "1", B: "3", C: "4" });
    expect([b.retries, b.timeout_multiplier, b.judge_sandbox]).toEqual([2, 2, "none"]);
    expect(b.judges.map((j) => j.label)).toEqual(["j"]);
  });

  test("image: test, then defaults, then the benchmark's sandbox.image, then bench-sandbox:base", () => {
    const exp = parse(`
name: e
defaults: { subjects: [${QWEN}] }
tests:
  - benchmark: coding/easy/csv-bug
  - benchmark: coding/hard/refactor
  - benchmark: docs/easy/readme
    image: custom:1
`);
    const images = expandMatrix(exp, catalog, none, { includeDisabled: false, dockerOk: false }).map((p) => p.image);
    expect(images).toEqual(["bench-sandbox:python", "bench-sandbox:base", "custom:1"]);
  });

  test("judge_sandbox defaults to docker only when Docker is up and runs every judge's harness", () => {
    const exp = parse(`
name: e
defaults: { subjects: [${QWEN}], judges: [{ harness: omp }] }
tests:
  - benchmark: coding/easy/csv-bug
  - benchmark: coding/hard/refactor
    judges: [{ harness: omp }, { harness: codex, model: openai.gpt-5.4 }]
`);
    const up = expandMatrix(exp, catalog, none, { includeDisabled: false, dockerOk: true }).map((p) => p.judge_sandbox);
    const down = expandMatrix(exp, catalog, none, { includeDisabled: false, dockerOk: false }).map((p) => p.judge_sandbox);
    expect(up).toEqual(["docker", "none"]);
    expect(down).toEqual(["none", "none"]);
  });

  test("reports unknown keys, bad values, and duplicate labels with their place in the file", () => {
    const { problems } = parseExperiment(
      `
name: Bad Name
parallel: -1
defaults:
  subjects: [{ label: x, harness: omp, colour: red }, { label: x, harness: nope }]
  scoring: { checks: 0, judge: 0 }
tests:
  - benchmark: coding/easy
    repeats: 0
    sandbox: vm
`,
      path.join(tmp, "bad.yaml"),
    );
    expect(problems).toEqual([
      'name: "Bad Name" must be lowercase kebab-case',
      "parallel: must be at least 0",
      'defaults.subjects[0]: unknown key "colour" (known: label, harness, model, agent, thinking, args, command, env)',
      'defaults.subjects[1].harness: "nope" must be one of omp, claude, codex, kiro, command',
      "defaults.scoring: checks and judge weights must not both be 0",
      'tests[0].benchmark: "coding/easy" must be <area>/<level>/<benchmark>',
      "tests[0].repeats: must be greater than 0",
      'tests[0].sandbox: "vm" must be none or docker',
    ]);
  });
});

describe("default labels and agents", () => {
  test("label is <harness>-<model without provider>[+<agent>]; an omp agent file is applied without its front matter", () => {
    fs.writeFileSync(
      path.join(tmp, "reviewer.md"),
      "---\nname: strict-reviewer\nmodel: devdesk-gpu/qwen4-35b-a3b\nthinkingLevel: high\ntools: [read, grep]\nspawns: []\n---\n\nYou review strictly.\n",
    );
    const exp = parse(`
name: e
tests:
  - benchmark: coding/easy/csv-bug
    subjects:
      - { harness: omp, model: devdesk-gpu/qwen4-35b-a3b }
      - { harness: omp, agent: ./reviewer.md }
      - { harness: omp, agent: reviewer.md, model: kiro/grok-4.7, thinking: low }
      - { harness: omp, agent: none, model: kiro/grok-4.7 }
`);
    const [base, withAgent, overridden, explicitNone] = exp.tests[0].subjects;
    expect(base.label).toBe("omp-qwen4-35b-a3b");
    expect(base.agent).toBeNull();
    expect(withAgent.label).toBe("omp-qwen4-35b-a3b+strict-reviewer");
    expect([withAgent.model, withAgent.thinking]).toEqual(["devdesk-gpu/qwen4-35b-a3b", "high"]);
    expect(withAgent.agent_prompt).toBe("You review strictly.");
    expect(withAgent.agent_args).toEqual(["--tools=read,grep"]);
    expect(withAgent.agent?.applied).toEqual(["model", "thinkingLevel", "tools"]);
    expect(withAgent.agent?.not_applied).toEqual(["spawns"]);
    expect(withAgent.agent?.source).toBe(path.join(tmp, "reviewer.md"));
    expect([overridden.label, overridden.model, overridden.thinking]).toEqual(["omp-grok-4.7+strict-reviewer", "kiro/grok-4.7", "low"]);
    expect(overridden.agent?.not_applied).toEqual(["model (the subject sets model)", "thinkingLevel (the subject sets thinking)", "spawns"]);
    expect(explicitNone.agent).toBeNull();
  });
});

describe("selectors", () => {
  const exp = parse(`
name: e
defaults: { subjects: [${QWEN}, ${GROK}] }
tests:
  - benchmark: coding/easy/csv-bug
  - benchmark: coding/hard/refactor
  - benchmark: docs/easy/readme
  - benchmark: workflows/medium/wrr
    enabled: false
    roles: { reviewer: { label: qwen } }
`);
  const run = (sel: Partial<Selectors>, includeDisabled = false) =>
    expandMatrix(exp, catalog, { ...none, ...sel }, { includeDisabled, dockerOk: false }).map((p) => `${p.benchmark.id}:${p.subject.label}`);

  test("OR within one kind, AND across kinds", () => {
    expect(run({ level: ["easy", "hard"], subject: ["grok"] })).toEqual(["coding/easy/csv-bug:grok", "coding/hard/refactor:grok", "docs/easy/readme:grok"]);
    expect(run({ area: ["coding"], tag: ["python"] })).toEqual(["coding/easy/csv-bug:qwen", "coding/easy/csv-bug:grok"]);
    expect(run({ tag: ["docs", "typescript"], subject: ["qwen"] })).toEqual(["coding/hard/refactor:qwen", "docs/easy/readme:qwen"]);
  });

  test("--test takes ids and globs, and * stays inside one path part", () => {
    expect(run({ test: ["coding/*/csv-*"], subject: ["qwen"] })).toEqual(["coding/easy/csv-bug:qwen"]);
    expect(run({ test: ["*/easy/*", "coding/hard/refactor"], subject: ["qwen"] })).toEqual(["coding/easy/csv-bug:qwen", "coding/hard/refactor:qwen", "docs/easy/readme:qwen"]);
    expect(run({ test: ["coding/*"] })).toEqual([]);
  });

  test("enabled: false is skipped unless disabled tests are included", () => {
    expect(run({ area: ["workflows"] })).toEqual([]);
    expect(run({ area: ["workflows"] }, true)).toEqual(["workflows/medium/wrr:qwen", "workflows/medium/wrr:grok"]);
  });
});

describe("matrix with roles", () => {
  test("subjects play the first step's role wherever it recurs; a role list runs every subject in its step", () => {
    const exp = parse(`
name: e
repeats: 2
tests:
  - benchmark: workflows/medium/wrr
    subjects: [${QWEN}]
    env: { T: test }
    roles:
      reviewer:
        - { label: r1, harness: claude, model: sonnet, env: { T: own } }
        - { label: r2, harness: codex, model: openai.gpt-5.4 }
`);
    expect(checkAgainstCatalog(exp, catalog)).toEqual([]);
    const plans = expandMatrix(exp, catalog, none, { includeDisabled: false, dockerOk: false });
    expect(plans.map((p) => p.key)).toEqual(["workflows__medium__wrr/qwen/r1", "workflows__medium__wrr/qwen/r2"]);
    expect(plans[0].steps.map((s) => [s.index, s.role, s.subjects.map((x) => x.label)])).toEqual([
      [1, "author", ["qwen"]],
      [2, "reviewer", ["r1", "r2"]],
      [3, "author", ["qwen"]],
    ]);
    expect(plans[0].steps[1].subjects.map((s) => s.env.T)).toEqual(["own", "test"]);
    expect(plans[0].subject.env).toEqual({ T: "test" });
  });

  test("a role entry { label } refers to a subject of the same test", () => {
    const exp = parse(`
name: e
defaults: { subjects: [${QWEN}, ${GROK}] }
tests:
  - benchmark: workflows/medium/wrr
    roles: { reviewer: { label: grok } }
`);
    const plans = expandMatrix(exp, catalog, none, { includeDisabled: false, dockerOk: false });
    expect(plans.map((p) => p.steps.map((s) => s.subjects[0].label).join(">"))).toEqual(["qwen>grok>qwen", "grok>grok>grok"]);
    expect(parseExperiment(`name: e\ntests: [{ benchmark: workflows/medium/wrr, subjects: [${QWEN}], roles: { reviewer: { label: ghost } } }]`, "x.yaml").problems).toEqual([
      'tests[0].roles.reviewer: no subject labelled "ghost" in this test\'s subjects',
    ]);
  });

  test("roles must fill every later role and must not name the first step's role", () => {
    const exp = parse(`
name: e
tests:
  - benchmark: workflows/medium/wrr
    subjects: [${QWEN}]
    roles: { author: ${GROK}, editor: ${GROK} }
  - benchmark: coding/easy/csv-bug
    subjects: [{ harness: claude, model: sonnet }]
    sandbox: docker
`);
    expect(checkAgainstCatalog(exp, catalog)).toEqual([
      'tests[0] (workflows/medium/wrr): roles.author: "author" is the first step\'s role, which the subjects fill',
      "tests[0] (workflows/medium/wrr): roles.editor: the benchmark has no such role (its later roles: reviewer)",
      'tests[0] (workflows/medium/wrr): role "reviewer" needs a subject in roles',
      'tests[1] (coding/easy/csv-bug): subject "claude-sonnet": sandbox docker supports harness omp and command, not claude',
    ]);
  });

  test("the same benchmark and subject label twice would share a results folder", () => {
    const { problems } = parseExperiment(`name: e\ndefaults: { subjects: [${QWEN}] }\ntests: [{ benchmark: coding/easy/csv-bug }, { benchmark: coding/easy/csv-bug, retries: 1 }]`, "x.yaml");
    expect(problems).toEqual(['tests[1]: runs coding/easy/csv-bug with subject "qwen" like tests[0]; give the subject another label']);
  });
});

describe("the run gate", () => {
  const harnessData: HarnessData = {
    models: async (h) =>
      h === "omp"
        ? { harness: h, models: [{ id: "p/a", name: "a", provider: "p", context_window: null, thinking: ["low", "high"], images: null }], error: null, cached: false }
        : { harness: h, models: [], error: "kiro-cli exited with code 1", cached: false },
    agents: (h) => (h === "kiro" ? [{ id: "k1", name: "k1", description: null, source: "user", file: null, model: null, thinking: null }] : []),
  };
  const validate = (yaml: string, opts: ValidateOptions = {}, cat: Catalog = catalog) =>
    validateExperiment(yaml, path.join(tmp, "gate.yaml"), cat, { dockerOk: false, harnessData, ...opts });
  const codes = (p: Problems, severity: "error" | "warning") => p.items.filter((x) => x.severity === severity && x.code !== "harness-missing").map((x) => [x.code, x.path]);

  test("models, thinking levels, and agents: errors for tests that run, warnings for the others", async () => {
    const { problems } = await validate(`
name: e
defaults:
  subjects:
    - { label: good, harness: omp, model: p/a, thinking: high }
    - { label: bad-model, harness: omp, model: p/zzz }
    - { label: bad-thinking, harness: omp, model: p/a, thinking: medium }
    - { label: kiro, harness: kiro, model: whatever, agent: k2 }
  judges: [{ label: j, harness: omp, model: p/a }]
tests:
  - benchmark: coding/easy/csv-bug
  - benchmark: coding/hard/refactor
    enabled: false
    subjects: [{ label: off, harness: omp, model: p/gone }]
`);
    expect(codes(problems, "error")).toEqual([
      ["unknown-model", "tests[0].subjects[1].model"],
      ["bad-thinking", "tests[0].subjects[2].thinking"],
      ["unknown-agent", "tests[0].subjects[3].agent"],
    ]);
    // The kiro listing failed, so its model is a warning; the disabled test's model is too.
    expect(codes(problems, "warning")).toEqual([
      ["unknown-model", "tests[0].subjects[3].model"],
      ["unknown-model", "tests[1].subjects[0].model"],
      ["judge-on-host", "tests[0].judge_sandbox"],
    ]);
  });

  test("a selection with no runs is an error", async () => {
    const yaml = "name: e\ndefaults: { subjects: [{ label: c, harness: command, command: [echo] }] }\ntests: [{ benchmark: coding/easy/csv-bug }]\n";
    const sel = { ...none, test: ["docs/*/*"] };
    const v = await validate(yaml, { selectors: sel });
    expect(v.selected).toEqual([]);
    expect(codes(v.problems, "error")).toEqual([["no-runs", "tests"]]);
    expect(v.problems.list).toEqual(["no runs to start: the selectors match none of its runs"]);
    const off = await validate(yaml.replace("csv-bug }", "csv-bug, enabled: false }"));
    expect(off.problems.list).toEqual(["no runs to start: every test has enabled: false"]);
    expect((await validate(yaml.replace("csv-bug }", "csv-bug, enabled: false }"), { includeDisabled: true })).problems.empty).toBe(true);
  });

  test("a benchmark with a rubric and no judges is a warning", async () => {
    const rubric = [{ id: "a", name: "A", weight: 1, description: null, guide: "" }];
    const withRubric: Catalog = { ...catalog, benchmarks: catalog.benchmarks.map((b) => (b.id === "coding/easy/csv-bug" ? { ...b, rubric } : b)) };
    const v = await validate("name: e\ndefaults: { subjects: [{ label: c, harness: command, command: [echo] }] }\ntests: [{ benchmark: coding/easy/csv-bug }]\n", {}, withRubric);
    expect(v.problems.empty).toBe(true);
    expect(codes(v.problems, "warning")).toEqual([["no-judges", "tests[0].judges"]]);
  });

  test("existing checks carry stable codes", async () => {
    const { problems } = await validate(`
name: e
colour: red
defaults:
  subjects: [${QWEN}, ${QWEN}]
  scoring: { checks: 0, judge: 0 }
tests:
  - benchmark: coding/easy/nope
`);
    expect(problems.items.map((p) => [p.code, p.severity])).toEqual([
      ["unknown-key", "error"],
      ["scoring-zero", "error"],
      ["duplicate-label", "error"],
    ]);
    const roles = await validate(`name: e\ndefaults: { subjects: [{ label: c, harness: command, command: [echo] }] }\ntests:\n  - benchmark: workflows/medium/wrr\n  - benchmark: coding/easy/nope\n`);
    expect(codes(roles.problems, "error")).toEqual([
      ["role-mismatch", "tests[0].roles.reviewer"],
      ["unknown-benchmark", "tests[1].benchmark"],
    ]);
  });

  test("the revision changes with the text, the selectors, and the options, not with selector order", () => {
    const base = validationRevision("name: e\n", { selectors: { ...none, test: ["a", "b"] } });
    expect(validationRevision("name: e\n", { selectors: { ...none, test: ["b", "a"] } })).toBe(base);
    for (const other of [
      validationRevision("name: f\n", { selectors: { ...none, test: ["a", "b"] } }),
      validationRevision("name: e\n", { selectors: { ...none, test: ["a"] } }),
      validationRevision("name: e\n", { selectors: { ...none, test: ["a", "b"] }, includeDisabled: true }),
      validationRevision("name: e\n", { selectors: { ...none, test: ["a", "b"] }, parallel: 2 }),
    ]) expect(other).not.toBe(base);
  });
});
