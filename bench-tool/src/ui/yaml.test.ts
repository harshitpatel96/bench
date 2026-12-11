import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { TOOL_DIR } from "../config";
import { lineLocator, renderExperiment } from "./yaml";

const EXPERIMENTS = path.join(TOOL_DIR, "..", "experiments");

describe("renderExperiment", () => {
  for (const name of fs.readdirSync(EXPERIMENTS).filter((n) => n.endsWith(".yaml"))) {
    test(`round-trips experiments/${name}`, () => {
      const doc = Bun.YAML.parse(fs.readFileSync(path.join(EXPERIMENTS, name), "utf8"));
      expect(Bun.YAML.parse(renderExperiment(doc))).toEqual(doc);
    });
  }

  test("orders keys, puts short subjects and judges in flow style, and long ones in block style", () => {
    const text = renderExperiment({
      tests: [{ subjects: [{ model: "m", label: "a", harness: "omp" }], benchmark: "coding/easy/x" }],
      defaults: { sandbox: "none", judges: [{ harness: "omp", label: "j" }], subjects: [{ label: "long", harness: "omp", model: "x".repeat(90) }] },
      name: "e",
    });
    expect(text).toBe(
      [
        "name: e",
        "",
        "defaults:",
        "  subjects:",
        "    - label: long",
        "      harness: omp",
        `      model: ${"x".repeat(90)}`,
        "  judges:",
        "    - { label: j, harness: omp }",
        "  sandbox: none",
        "",
        "tests:",
        "  - benchmark: coding/easy/x",
        "    subjects:",
        "      - { label: a, harness: omp, model: m }",
        "",
      ].join("\n"),
    );
  });

  test("quotes what would read back as something else, and keeps multi-line text", () => {
    const tricky = ["yes", "no", "true", "null", "~", "1.0", "0x10", "012", "", " lead", "a: b", "a #b", "#c", "- x", "-", "[x]", "{x}", "a,b", "it's", 'say "hi"', "é ☃", "--tools=read", "@x", "*a", "&a", "!t", "%p", "`c`", "a:"];
    const doc = {
      name: "e",
      description: "first line\nsecond line\n",
      tests: [
        {
          benchmark: "a/b/c",
          subjects: [{ label: "q", harness: "omp", args: tricky, env: Object.fromEntries(tricky.map((v, i) => [`K${i}`, v])) }],
          roles: { reviewer: { label: "q" }, tester: [{ label: "t", harness: "command", command: ["sh", "-c", "echo {prompt}"] }] },
          notes: ["no trailing newline\nhere", "two trailing\n\n", "\nleading newline"],
        },
      ],
      parallel: 0,
      repeats: 2,
      "odd key": { "1": true, "a b": null, nested: [[1, 2], [], {}] },
    };
    const text = renderExperiment(doc);
    expect(Bun.YAML.parse(text)).toEqual(doc);
    expect(text).toContain("description: |\n  first line\n  second line\n");
  });

  test("rejects a document that is not a mapping", () => {
    expect(() => renderExperiment([1])).toThrow("must be a mapping");
  });
});

describe("lineLocator", () => {
  const text = `# comment line
name: e   # trailing comment
defaults:
  subjects:
    - label: qwen
      harness: omp
    - { label: grok, harness: omp, model: kiro/grok-4.7, env: { A: "x: y" } }
  scoring: { checks: 1,
             judge: 3 }
  "quoted key": 1
tests:
  - benchmark: coding/easy/x
    description: |
      text: that looks like a key
      - and an item
    roles:
      reviewer: { label: qwen }
  -
    benchmark: docs/easy/y
    judges: [{ label: j, harness: omp }, { label: k,
      harness: kiro }]
  - benchmark: 'workflows/medium/z'
    subjects:
    - label: a
`;
  const at = lineLocator(text);

  test("finds keys and items in nested block mappings and lists", () => {
    expect(at("name")).toBe(2);
    expect(at("defaults")).toBe(3);
    expect(at("defaults.subjects")).toBe(4);
    expect(at("defaults.subjects[0]")).toBe(5);
    expect(at("defaults.subjects[0].harness")).toBe(6);
    expect(at("tests[0].benchmark")).toBe(12);
    expect(at("tests[0].roles")).toBe(16);
    expect(at("tests[1]")).toBe(18);
    expect(at("tests[1].benchmark")).toBe(19);
    expect(at("tests[2].benchmark")).toBe(22);
    expect(at("tests[2].subjects[0].label")).toBe(24);
    expect(at("quoted key")).toBeNull();
    expect(at("defaults.quoted key")).toBe(10);
  });

  test("finds keys inside flow mappings and lists, also across lines", () => {
    expect(at("defaults.subjects[1]")).toBe(7);
    expect(at("defaults.subjects[1].model")).toBe(7);
    expect(at("defaults.subjects[1].env.A")).toBe(7);
    expect(at("defaults.scoring.checks")).toBe(8);
    expect(at("defaults.scoring.judge")).toBe(9);
    expect(at("tests[0].roles.reviewer.label")).toBe(17);
    expect(at("tests[1].judges[0].label")).toBe(20);
    expect(at("tests[1].judges[1]")).toBe(20);
    expect(at("tests[1].judges[1].harness")).toBe(21);
  });

  test("reads [0] of a single mapping where a list is allowed as that mapping", () => {
    expect(at("tests[0].roles.reviewer[0]")).toBe(17);
    expect(at("tests[0].roles.reviewer[0].label")).toBe(17);
    expect(at("tests[0].roles.reviewer[1]")).toBeNull();
  });

  test("skips block scalars and comments, and gives null for what is not there", () => {
    expect(at("tests[0].description")).toBe(13);
    expect(at("tests[0].text")).toBeNull();
    expect(at("tests[3]")).toBeNull();
    expect(at("defaults.subjects[0].model")).toBeNull();
    expect(at("")).toBeNull();
    expect(at("tests[x]")).toBeNull();
    expect(lineLocator("a: [unclosed")("a")).toBe(1);
    expect(lineLocator(":::")("a")).toBeNull();
  });
});
