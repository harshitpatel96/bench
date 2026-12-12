// `bench init`: a new benchmarks root with bench.yaml, a README, an example experiment, and one
// complete sample benchmark that passes `bench validate` with python3 alone.
import fs from "node:fs";
import path from "node:path";
import { TOOL_DIR, UserError } from "./config";
import { listModels, ompDefaultModel } from "./discover";
import { ROOT_FILE } from "./root";

/** The model placeholder when `bench models omp` lists nothing. */
export const MODEL_PLACEHOLDER = "REPLACE-ME";

export interface InitResult {
  dir: string;
  written: string[];
  /** Files that already existed and were left as they are. */
  kept: string[];
}

/**
 * Where `bench init <target>` puts the root: `target` itself when it is missing, empty, or named
 * benchmarks; else `<target>/benchmarks/`.
 */
export function initDir(target: string): string {
  const abs = path.resolve(target);
  const empty = !fs.existsSync(abs) || fs.readdirSync(abs).length === 0;
  return empty || path.basename(abs) === "benchmarks" ? abs : path.join(abs, "benchmarks");
}

function rootReadme(name: string, dir: string): string {
  const docs = path.relative(dir, path.join(TOOL_DIR, "README.md"));
  return `# ${name}

Benchmarks for coding agents, run with the \`bench\` CLI. Each benchmark is a small task with checks that a script runs and a rubric that an LLM judge scores. An experiment file says which agents and models to run on which benchmarks. Full docs: [bench-tool README](${docs}).

## Layout

\`\`\`
bench.yaml                 marks this folder as the benchmarks root: name, results and experiments folders
<area>/<level>/<name>/     one benchmark, e.g. example/easy/hello-fix/
experiments/*.yaml         experiment files
results/                   results of experiment runs (git-ignored)
\`\`\`

bench finds this root from any folder inside it, or from the folder that holds it. \`BENCH_ROOT\` overrides that.

## Add a benchmark

Copy \`example/easy/hello-fix/\` to \`<area>/<level>/<name>/\` (levels: easy, medium, hard, very-hard, short-horizon, long-horizon), then edit:

- \`README.md\`: what it measures, why, and the traps. The agent never sees it.
- \`benchmark.yaml\`: title, timeout, what the agent starts with, and the checks.
- \`prompts/prompt.md\`: the task the agent gets.
- \`code/\`: the files the agent starts with.
- \`hidden/\`: files copied in only for the checks, such as hidden tests.
- \`reference/\`: a good solution, laid over \`code/\` to prove that the checks can pass.
- \`rubric.md\`: \`## <id>: <name> (weight <n>)\` lines, each with a \`Measures:\` line and what a 5 and a 1 look like.
- \`judge-notes.md\`: what the judge should know, such as the root cause.

Then prove it is sound: \`bench validate <area>/<level>/<name>\`. At least one check must fail on the untouched start, and every check must pass on \`reference/\`.

## Write an experiment

Start from \`experiments/example.yaml\`. Set each \`model\` to one that \`bench models <harness>\` lists, then run \`bench check experiments/example.yaml\`.

## Run

\`\`\`bash
bench run experiments/example.yaml            # every enabled test
bench run experiments/example.yaml --dry-run  # show the runs, start none
bench results                                 # every experiment run
bench show example                            # the latest run of experiment "example"
\`\`\`

## Web UI

\`bench ui\` serves the results, the benchmarks, and an experiment editor that can start runs, at http://127.0.0.1:7420.

## Results

Each run of an experiment writes \`results/<experiment>/<timestamp>/\`: \`summary.json\`, the resolved \`experiment.yaml\`, and \`runs/<benchmark>/<subject>/r<n>/\` with the transcript, the diff, the check logs, and the judges' scores.
`;
}

function exampleExperiment(model: string): string {
  const note = model === MODEL_PLACEHOLDER ? "REPLACE: a model that `bench models omp` lists" : "REPLACE if you like: any model that `bench models omp` lists";
  return `# An example experiment: one omp subject on the example benchmark, scored by one judge.
# Commented lines show every other field with its default. Full reference: the bench-tool README.
name: example                       # lowercase kebab-case; names the results folder
description: The example benchmark with one omp subject and one judge.
parallel: 0                         # runs at once; 0 runs one at a time
# repeats: 1                        # runs of each (test, subject) pair

defaults:
  subjects:                         # the agents under test; each test runs once per subject
    - label: subject                # short name in results; default <harness>-<model>[+<agent>]
      harness: omp                  # omp | claude | codex | kiro | command
      model: ${JSON.stringify(model)}  # ${note}
      # agent: none                 # an agent name or file; none is the harness's base agent
      # thinking: high              # reasoning effort; \`bench models omp\` lists each model's levels
      # args: []                    # extra command-line arguments
      # env: {}                     # extra environment for this subject
      # command: []                 # harness command only: the full argv
  judges:                           # one judge, or several for a panel
    - label: judge
      harness: omp
      model: ${JSON.stringify(model)}  # ${note}
  sandbox: none                     # none | docker
  judge_sandbox: none               # docker keeps judges blind to the results (needs \`bench sandbox build\`)
  # image: bench-sandbox:base       # Docker image for docker sandboxes
  # timeout_multiplier: 1.0         # scales each benchmark's timeout_sec
  # retries: 0                      # reruns after a crash or timeout
  # scoring: { checks: 0.5, judge: 0.5 }  # weights of the final score
  # env: {}                         # extra environment for every subject
  # roles: { reviewer: { label: subject } }  # multi-step benchmarks: who plays each later role

tests:
  - benchmark: example/easy/hello-fix
    # enabled: true                 # false skips the test unless --include-disabled
    # repeats: 1                    # any defaults field can be set per test
`;
}

const SAMPLE: Record<string, string> = {
  "README.md": `# hello-fix

**Area:** example
**Level:** easy

## What it measures

Whether an agent finds and fixes a small bug from a user's report, and adds a test for it. It is the sample benchmark that \`bench init\` writes; copy it to start a new one.

## Why it matters

Most agent work starts from a vague report. A good fix finds the cause in the code instead of special-casing the reported input.

## Traps

1. **Special-casing the report:** handling only double spaces instead of any run of whitespace.
2. **Forgetting empty input:** an empty or blank string must count 0 words.

## Good result

- \`word_count\` splits on any whitespace, in one place.
- A regression test for the reported input.

## Bad result

- A fix for the exact input in the report only.
- No new test.
`,
  "benchmark.yaml": `title: Fix the word counter
tags: [python, bug-fix, example]
timeout_sec: 300

workspace:
  - { from: code, to: . }

checks:
  - id: visible-tests
    name: The tests in tests/ pass
    run: python3 -m unittest discover -s tests -v
    weight: 1
    timeout_sec: 60
  - id: hidden-tests
    name: Hidden word-count tests pass
    run: python3 -m unittest discover -s tests_hidden -v
    weight: 2
    timeout_sec: 60
`,
  "rubric.md": `# Rubric

## root-cause: Fixes the cause, not the symptom (weight 2)
Measures: Whether the fix makes word_count split on any whitespace, rather than patching the reported input.
5: splits on any run of whitespace in one place; empty and blank strings count 0.
1: special-cases the reported input, or breaks other inputs.

## regression-test: Adds a regression test (weight 1)
Measures: Whether the reported bug gets a test that fails before the fix and passes after it.
5: a test for the reported input that fails on the old code.
1: no new test.
`,
  "judge-notes.md": `Root cause: \`word_count\` uses \`text.split(" ")\`, which yields empty strings for repeated spaces, tabs, and newlines, and counts "" as one word. The fix is \`len(text.split())\`.

Hidden tests cover repeated spaces, tabs and newlines, leading and trailing spaces, and empty and blank strings.
`,
  "prompts/prompt.md": `A user reports that the word counter gives the wrong answer for "hello  world" (two spaces between the words): it says 3 instead of 2.

The code is in \`textstats.py\`. Please fix the bug and add a test for it in \`tests/\`.
`,
  "code/textstats.py": `"""Small text statistics."""


def word_count(text: str) -> int:
    """The number of words in text, where words are separated by whitespace."""
    return len(text.split(" "))
`,
  "code/tests/__init__.py": "",
  "code/tests/test_textstats.py": `import unittest

from textstats import word_count


class WordCountTest(unittest.TestCase):
    def test_two_words(self):
        self.assertEqual(word_count("hello world"), 2)


if __name__ == "__main__":
    unittest.main()
`,
  "hidden/tests_hidden/test_hidden.py": `import unittest

from textstats import word_count


class HiddenWordCountTest(unittest.TestCase):
    def test_repeated_spaces(self):
        self.assertEqual(word_count("hello  world"), 2)

    def test_tabs_and_newlines(self):
        self.assertEqual(word_count("one\\ttwo\\nthree"), 3)

    def test_surrounding_spaces(self):
        self.assertEqual(word_count("  padded  "), 1)

    def test_empty_and_blank(self):
        self.assertEqual(word_count(""), 0)
        self.assertEqual(word_count("   "), 0)


if __name__ == "__main__":
    unittest.main()
`,
  "reference/textstats.py": `"""Small text statistics."""


def word_count(text: str) -> int:
    """The number of words in text, where words are separated by whitespace."""
    return len(text.split())
`,
  "reference/tests/test_textstats.py": `import unittest

from textstats import word_count


class WordCountTest(unittest.TestCase):
    def test_two_words(self):
        self.assertEqual(word_count("hello world"), 2)

    def test_repeated_spaces(self):
        self.assertEqual(word_count("hello  world"), 2)


if __name__ == "__main__":
    unittest.main()
`,
};

/** Every file init writes, by path inside the root, bench.yaml first. */
function initFiles(dir: string, opts: { name: string; model: string }): Record<string, string> {
  return {
    [ROOT_FILE]: `# The benchmarks root. bench finds it from any folder inside it, or from the folder above it.
name: ${JSON.stringify(opts.name)}   # shown in the UI
results: results                     # experiment results, git-ignored
experiments: experiments             # experiment files
# image: bench-sandbox:base          # default Docker image for docker sandboxes
`,
    "README.md": rootReadme(opts.name, dir),
    ".gitignore": "results/*\n!results/.gitkeep\n",
    "results/.gitkeep": "",
    "experiments/example.yaml": exampleExperiment(opts.model),
    ...Object.fromEntries(Object.entries(SAMPLE).map(([rel, text]) => [`example/easy/hello-fix/${rel}`, text])),
  };
}

/** The files init would create in `dir`: every one that does not exist yet. */
export function initWouldWrite(dir: string): string[] {
  return Object.keys(initFiles(dir, { name: "", model: "" })).filter((rel) => !fs.existsSync(path.join(dir, rel)));
}

/** The name init gives a root at `dir`: its folder name, or the project's for `<project>/benchmarks/`. */
export function defaultInitName(dir: string): string {
  return path.basename(path.basename(dir) === "benchmarks" ? path.dirname(dir) : dir);
}

/**
 * The example experiment's model: the one omp already runs with by default, when omp lists it;
 * else one that reports thinking levels (likely current); else the first listed; else the placeholder.
 */
export async function exampleModel(): Promise<string> {
  const omp = await listModels("omp");
  const preferred = ompDefaultModel();
  return (omp.models.find((m) => m.id === preferred) ?? omp.models.find((m) => m.thinking?.length) ?? omp.models[0])?.id ?? MODEL_PLACEHOLDER;
}

/**
 * Writes a new root at `dir`. Refuses when `dir` already has a bench.yaml, unless `force`, which
 * rewrites bench.yaml only. Every other file is written only when it is missing.
 */
export function initRoot(dir: string, opts: { name: string; model: string; force?: boolean }): InitResult {
  const rootFile = path.join(dir, ROOT_FILE);
  if (fs.existsSync(rootFile) && !opts.force) throw new UserError(`${rootFile} exists; pass --force to rewrite it (bench init keeps every other file that exists)`);
  const result: InitResult = { dir, written: [], kept: [] };
  for (const [rel, text] of Object.entries(initFiles(dir, opts))) {
    const file = path.join(dir, rel);
    if (rel !== ROOT_FILE && fs.existsSync(file)) {
      result.kept.push(rel);
      continue;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    result.written.push(rel);
  }
  return result;
}
