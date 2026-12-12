# benchmarks

Benchmarks for coding agents, harnesses, and models on tasks that matter to my work, and the tool that runs them.

You pick benchmarks and the agents to test in an experiment file, run it with the `bench` CLI, and get scores from automated checks and an LLM judge (or a panel of judges).

## Layout

```
benchmarks/
├── README.md               this file
├── bench.yaml              marks this folder as the benchmarks root: its name, results and experiments folders
├── bench-tool/             the bench CLI, runner, and web UI. Not a benchmark.
├── experiments/            experiment files: which benchmarks to run, with which agents and models
├── experiment-runs/        results, one folder per run of an experiment (git-ignored)
└── <area>/                 every other top-level folder is a benchmark area
    └── <level>/            difficulty or horizon: easy, medium, hard, very-hard, short-horizon, long-horizon
        └── <benchmark>/    one benchmark
```

bench finds this root from any folder inside it (or through `$BENCH_ROOT`). To start benchmarks for another project, run `bench init` in that project: it makes `benchmarks/` there, with its own `bench.yaml`, an example experiment, and a sample benchmark (see [bench-tool/README.md](bench-tool/README.md#benchmarks-roots)).

An **area** is the kind of work under test, for example `coding`, `docs`, or `code-review`. A **level** says how hard or how long the work is. Use `easy`, `medium`, `hard`, and `very-hard` for difficulty, or `short-horizon` and `long-horizon` for tasks that differ mainly in length. A benchmark's id is its path, for example `coding/easy/csv-import-bug`.

## A benchmark folder

```
coding/easy/csv-import-bug/
├── README.md         what the benchmark measures, why, and the traps in it. The agent never sees it.
├── benchmark.yaml    settings: title, timeout, what the agent starts with, steps, checks
├── rubric.md         how the judge scores the result
├── prompts/
│   └── prompt.md     the task as the agent reads it. More files when the benchmark has several steps.
├── code/             the code the agent starts from (optional)
├── docs/             documents the agent starts with (optional)
├── hidden/           tests copied in after the agent finishes, before the checks (optional)
├── reference/        a model solution that `bench validate` uses to prove the checks (optional)
└── judge-notes.md    ground truth for the judge only: the bugs planted, the traps (optional)
```

Add any other folder a benchmark needs, such as `data/` or `change/`. `benchmark.yaml` says which folders go into the agent's work folder; by default only `code/` goes in.

The agent works in a fresh git repo outside this repo, so it cannot read `hidden/`, `reference/`, `rubric.md`, or `judge-notes.md`.

### benchmark.yaml

```yaml
title: Fix CSV import bugs with quoted fields and BOM
tags: [python, bug-fix]
timeout_sec: 900

# What the agent starts with: folders of this benchmark copied into the work folder.
# Default: [{ from: code, to: . }]
workspace:
  - { from: code, to: . }
  - { from: docs, to: docs }

setup: []        # shell commands run after the starting files are committed, with $BENCH_BENCHMARK_DIR set;
                 # what they leave is committed too, and that commit is $BENCH_BASE, where the agent starts
outputs: []      # globs of files the agent must write; saved with the results

# Default: one step, role "agent", prompt prompts/prompt.md.
# Several steps make a workflow; each step names a role that the experiment fills with a model.
steps:
  - { role: agent, prompt: prompts/prompt.md }

checks:          # run in the work folder after the agent finishes; $BENCH_BASE is the starting commit
  - id: hidden-tests
    name: Hidden CSV parsing tests
    run: python3 -m unittest discover -s tests_hidden -v
    weight: 3
    timeout_sec: 60

sandbox:         # used when an experiment runs this benchmark in Docker
  image: bench-sandbox:python
```

### rubric.md

Each `##` heading is one rubric line: `## <id>: <name> (weight <n>)`. Under it, a `Measures:` line says in one sentence what the line measures; the UI shows it when you hover the criterion anywhere. The score lines after it tell the judge what a 5 and a 1 look like. The judge scores each line from 1 to 5 and sees the whole text.

```markdown
# Rubric

## root-cause: Fixes the cause, not the symptom (weight 3)
Measures: whether the fix removes the reason the import fails, rather than patching each reported input.
5: the parser handles quoted fields and the BOM in one place, with no special cases per bug report.
1: patches each reported input separately, or breaks valid files.

## regression-test: Adds a regression test (weight 1)
Measures: whether each reported bug gets a test that would have caught it.
5: a test for each reported bug that fails before the fix.
1: no new test.
```

## Add a benchmark

1. Pick the area and level, and make `<area>/<level>/<benchmark-id>/`. The id is lowercase kebab-case.
2. Write `prompts/prompt.md` as a user would ask for the work. Don't hint at the traps.
3. Put the starting code in `code/`, the hidden tests in `hidden/`, and a model solution in `reference/`.
4. Write `benchmark.yaml` with the checks, and `rubric.md` with what the checks cannot measure.
5. Write `README.md`: what this measures, why it matters, and what a good and a bad result look like.
6. Prove the benchmark is sound:

   ```bash
   bench validate coding/easy/csv-import-bug
   ```

   It passes when setup works, at least one check fails on the untouched `code/`, and every check passes with `reference/` copied over it. A benchmark whose checks only guard scope, such as "only docstrings changed", passes on the untouched code by design; set `validate: { start_must_fail: false }` in its `benchmark.yaml`.

Write hidden tests only against names and behavior that the code or the prompt states. Otherwise a good agent fails for reasons that have nothing to do with quality.

## Run benchmarks

Write an experiment file in `experiments/` (see [bench-tool/README.md](bench-tool/README.md) for every field), check it, then run it:

```bash
bench check experiments/qwen-vs-grok.yaml               # every check bench run makes: errors block, warnings don't
bench run experiments/qwen-vs-grok.yaml                 # every enabled test
bench run experiments/qwen-vs-grok.yaml --level easy    # only easy benchmarks
bench run experiments/qwen-vs-grok.yaml --test coding/easy/csv-import-bug
bench results                                           # past runs, newest first
bench show <run>                                        # scores and charts in the terminal
bench compare <run> <run> ...
```

Results go to `experiment-runs/<experiment>/<timestamp>/` (the `results` folder of `bench.yaml`). Add `--json` to any read command for output that an agent can parse or chart.

One bench UI serves every project on this machine at http://127.0.0.1:7420/: a Projects page, and each project's runs, benchmarks, and experiment editor under `/p/<id>/`. Run `bench ui` to open it (it starts the `bench service` when that is installed, else it serves in the terminal). `bench init` lists a new root there; `bench projects add` lists an existing one, such as this repo. See [bench-tool/README.md](bench-tool/README.md#web-ui).
