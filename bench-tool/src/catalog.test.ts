import { afterAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Problems, loadBenchmark, loadCatalog, parseRubric } from "./catalog";

describe("parseRubric", () => {
  test("reads id, name, weight, and the guide up to the next heading", () => {
    const p = new Problems();
    const rubric = parseRubric(
      [
        "# Rubric",
        "Intro text is not a criterion.",
        "## root-cause: Fixes the cause, not the symptom (weight 3)",
        "5: one place.",
        "### Detail",
        "1: special cases.",
        "## tests: Adds tests (unit) (weight 0.5)",
        "## scope: Scope",
        "5: small.",
      ].join("\n"),
      p,
    );
    expect(p.list).toEqual([]);
    expect(rubric.map((c) => [c.id, c.name, c.weight])).toEqual([
      ["root-cause", "Fixes the cause, not the symptom", 3],
      ["tests", "Adds tests (unit)", 0.5],
      ["scope", "Scope", 1],
    ]);
    expect(rubric[0].guide).toBe("5: one place.\n### Detail\n1: special cases.");
    expect(rubric[2].guide).toBe("5: small.");
  });

  test("ignores headings inside fenced code and ends a guide at a level-1 heading", () => {
    const p = new Problems();
    const rubric = parseRubric(["## a: A", "```md", "## not-a-line: inside a fence", "```", "# Notes", "after"].join("\n"), p);
    expect(p.list).toEqual([]);
    expect(rubric.map((c) => c.id)).toEqual(["a"]);
    expect(rubric[0].guide).toBe("```md\n## not-a-line: inside a fence\n```");
  });

  test("reports bad headings, ids, duplicates, and weights with line numbers", () => {
    const p = new Problems();
    parseRubric(["## no colon here", "## Bad_Id: Name", "## a: A", "## a: Again", "## b: B (weight 0)"].join("\n"), p);
    expect(p.list).toEqual([
      'rubric.md:1: "## no colon here" must read "## <id>: <name> (weight <n>)"',
      'rubric.md:2: rubric id "Bad_Id" must be lowercase kebab-case',
      'rubric.md:4: rubric id "a" is used twice',
      'rubric.md:5: weight "0" must be a number greater than 0',
    ]);
  });

  test("needs at least one rubric line", () => {
    const p = new Problems();
    expect(parseRubric("# Rubric\n\nNothing here.\n", p)).toEqual([]);
    expect(p.list).toEqual(["rubric.md: needs at least one `## <id>: <name> (weight <n>)` heading"]);
  });

  test("reads the Measures line into description and keeps it in the guide", () => {
    const p = new Problems();
    const rubric = parseRubric(["## a: A (weight 2)", "", "Measures: whether the fix removes the cause.", "5: one place.", "1: special cases."].join("\n"), p);
    expect(p.list).toEqual([]);
    expect(rubric[0].description).toBe("whether the fix removes the cause.");
    expect(rubric[0].guide).toBe("Measures: whether the fix removes the cause.\n5: one place.\n1: special cases.");
  });

  test("description is null without a Measures line", () => {
    const p = new Problems();
    const rubric = parseRubric(["## a: A", "5: good.", "## b: B"].join("\n"), p);
    expect(p.list).toEqual([]);
    expect(rubric.map((c) => c.description)).toEqual([null, null]);
  });

  test("reports a misplaced or empty Measures line with its line number", () => {
    const p = new Problems();
    const rubric = parseRubric(
      ["Measures: before any heading.", "## a: A", "5: good.", "Measures: after the score lines.", "## b: B", "Measures:", "## c: C", "Measures: first.", "Measures: second.", "```", "Measures: in a fence is text.", "```"].join("\n"),
      p,
    );
    const misplaced = '"Measures:" must be the first line under its "## <id>: <name>" heading, before the score lines';
    expect(p.list).toEqual([`rubric.md:1: ${misplaced}`, `rubric.md:4: ${misplaced}`, 'rubric.md:6: "Measures:" needs one sentence after it', `rubric.md:9: ${misplaced}`]);
    expect(rubric.map((c) => c.description)).toEqual([null, null, "first."]);
  });
});

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bench-catalog-test-"));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

function makeBenchmark(rel: string, files: Record<string, string>): string {
  const dir = path.join(tmp, rel);
  for (const [name, text] of Object.entries({ "rubric.md": "## a: A\n", "prompts/prompt.md": "Do it.\n", ...files })) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  return dir;
}

describe("loadBenchmark", () => {
  test("defaults: code/ to the work root, one agent step from prompts/prompt.md, start must fail", () => {
    const dir = makeBenchmark("ok/coding/easy/one", { "benchmark.yaml": "title: One\n", "code/x.py": "" });
    const p = new Problems();
    const bm = loadBenchmark(dir, "coding/easy/one", p)!;
    expect(p.list).toEqual([]);
    expect(bm.workspace).toEqual([{ from: "code", to: "." }]);
    expect(bm.steps.map((s) => [s.role, s.prompt, s.text])).toEqual([["agent", "prompts/prompt.md", "Do it."]]);
    expect(bm.start_must_fail).toBe(true);
    expect(bm.timeout_sec).toBe(1200);
  });

  test("reports unknown keys, missing files, private workspace folders, and bad checks", () => {
    const dir = makeBenchmark("bad/coding/easy/two", {
      "benchmark.yaml": [
        "title: Two",
        "colour: blue",
        "workspace: [{ from: hidden, to: . }, { from: nope }]",
        "steps: [{ role: Author, prompt: prompts/missing.md }]",
        "checks: [{ id: t, run: 'true', weight: -1 }, { id: t, run: 'true' }]",
        "validate: { start_must_fail: maybe }",
      ].join("\n"),
      "hidden/t.py": "",
    });
    const p = new Problems();
    expect(loadBenchmark(dir, "coding/easy/two", p)).toBeNull();
    expect(p.list).toEqual([
      'benchmark.yaml: top level: unknown key "colour" (known: title, tags, timeout_sec, workspace, setup, outputs, steps, checks, sandbox, validate)',
      'benchmark.yaml: workspace[0].from: "hidden" is private to the runner and the judge',
      'benchmark.yaml: workspace[1].from: "nope" does not exist in the benchmark folder',
      'benchmark.yaml: steps[0].role: "Author" must be lowercase kebab-case',
      "benchmark.yaml: steps[0].prompt: prompts/missing.md does not exist",
      "benchmark.yaml: checks[0].weight: must be greater than 0",
      'benchmark.yaml: checks[1].id: "t" is used twice',
      "benchmark.yaml: validate.start_must_fail: must be true or false",
    ]);
  });

  test("the catalog rejects levels outside the list and names that are not kebab-case", () => {
    makeBenchmark("cat/coding/easy/fine", { "benchmark.yaml": "title: Fine\n" });
    makeBenchmark("cat/coding/trivial/x", { "benchmark.yaml": "title: X\n" });
    makeBenchmark("cat/coding/easy/Not_Kebab", { "benchmark.yaml": "title: Y\n" });
    fs.mkdirSync(path.join(tmp, "cat", "bench-tool", "easy", "z"), { recursive: true });
    const c = loadCatalog(path.join(tmp, "cat"));
    expect(c.benchmarks.map((b) => b.id)).toEqual(["coding/easy/fine"]);
    expect(c.errors.map((e) => e.id)).toEqual(["coding/easy/Not_Kebab", "coding/trivial"]);
  });
});
