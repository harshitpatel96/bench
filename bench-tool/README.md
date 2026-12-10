# bench-tool

The `bench` CLI and runner for the benchmarks in this repo. It reads an experiment file, runs each selected benchmark against each agent under test, runs the checks, asks one judge or a panel of judges to score the result, and writes everything to `experiment-runs/`.

It started as agent-bench. The runner, the output parsers for each harness, the work-folder handling, and the judge come from there. The old web UI is gone; a new one is being designed in [docs/design/mockups/](docs/design/mockups/).

## Requirements

- Linux or macOS, with git and bash.
- Bun 1.4 or later. No npm dependencies at run time.
- The harness CLIs that your experiments use, logged in: `omp`, `claude`, `codex`, `kiro-cli`.
- Docker, only for tests with `sandbox: docker`.

```bash
cd bench-tool && bun install      # only for the type checker
bun link                          # puts `bench` on your PATH
```

## Experiment files

An experiment file says which benchmarks to run, which agents and models to test, and how to judge them. Top-level `defaults` apply to every test; each test can override any of them.

```yaml
name: qwen-vs-grok                # results go to experiment-runs/<name>/<timestamp>/
description: Free local Qwen4 against Grok 4.7 on everyday coding work.
parallel: 0                       # runs at once; 0 runs one at a time
repeats: 1                        # runs of each (test, subject) pair

defaults:
  subjects:                       # the agents under test. Each test runs once per subject.
    - { label: qwen, harness: omp, model: devdesk-gpu/qwen4-35b-a3b, agent: free-developer, thinking: high }
    - { label: grok, harness: omp, model: kiro/grok-4.7, agent: grok, thinking: high }
  judges:                         # one judge, or several for a panel
    - { label: fable, harness: omp, model: bedrock-dual/global.anthropic.claude-fable-5 }
  sandbox: none                   # none | docker
  image: bench-sandbox:base       # Docker image for sandbox: docker
  timeout_multiplier: 1.0         # scales each benchmark's timeout_sec
  retries: 0                      # reruns when a run crashes or times out; a low score is not retried
  scoring: { checks: 0.5, judge: 0.5 }   # weights of the final score when both exist
  env: {}                         # extra environment for subjects

tests:
  - benchmark: coding/easy/csv-import-bug
  - benchmark: coding/hard/order-pricing-refactor
    sandbox: docker               # this test runs in a container
    timeout_multiplier: 2
  - benchmark: docs/easy/cli-readme
    enabled: false                # kept in the file, skipped by bench run
  - benchmark: code-review/medium/panel-review
    roles:                        # for benchmarks with several steps: who plays each role
      author: { harness: omp, model: kiro/grok-4.7 }
      reviewer:
        - { harness: claude, model: sonnet }
        - { harness: codex, model: openai.gpt-5.4 }
    judges:
      - { harness: omp, model: bedrock-dual/global.anthropic.claude-fable-5 }
      - { harness: codex, model: openai.gpt-5.4 }
```

### Fields

| Field | Where | Meaning |
|---|---|---|
| `name` | top | Experiment id, lowercase kebab-case. Names the results folder. |
| `description` | top | Free text. |
| `parallel` | top | How many runs go at once. `0` (the default) runs one at a time. `--parallel` overrides it. |
| `repeats` | top, test | Runs of each (test, subject) pair. Default 1. |
| `subjects` | defaults, test | List of agents under test. A test runs once per subject. In a benchmark with steps, subjects fill the role of the first step. |
| `roles` | defaults, test | `role: subject` or `role: [subject, ...]`, for the other roles of a benchmark with steps. A list runs every subject in that step, for example several reviewers. |
| `judges` | defaults, test | One judge, or several for a panel. The final judge score is the mean; the spread between judges is reported. |
| `sandbox` | defaults, test | `none` runs the subject and checks on this machine, in a scratch work folder. `docker` runs them in a container that sees only the work folder. |
| `image` | defaults, test | Image for `sandbox: docker`. A benchmark's `sandbox.image` is used when the experiment sets none. |
| `timeout_multiplier` | defaults, test | Scales the benchmark's `timeout_sec`. |
| `retries` | defaults, test | Reruns after a crash or timeout. |
| `scoring` | defaults, test | Weights of `checks` and `judge` in the final score. When one is missing, the other is the score. |
| `env` | defaults, test, subject | Extra environment variables. |
| `enabled` | test | `false` skips the test unless `--include-disabled` is given. Default `true`. |
| `benchmark` | test | Path of the benchmark under the repo root, for example `coding/easy/csv-import-bug`. |

A test's value replaces the default; `env` maps merge.

### Subject fields

| Field | Meaning |
|---|---|
| `harness` | `omp`, `claude`, `codex`, `kiro`, or `command`. |
| `model` | The model as that harness names it, for example `devdesk-gpu/qwen4-35b-a3b` for omp or `sonnet` for claude. |
| `agent` | A custom agent of the harness: an omp agent in `~/.omp/agent/agents/`, a Claude Code agent, a Kiro agent, or a Codex profile. |
| `thinking` | Reasoning effort, for harnesses that take it. |
| `args` | Extra command-line arguments. |
| `label` | Short name in results and charts. Default: `<harness>-<model>[-<agent>]`. |
| `command` | For `harness: command`: the full argv. Placeholders: `{model}`, `{prompt}`, `{prompt_file}`, `{workdir}`, `{run_dir}`. Without `{prompt}` or `{prompt_file}`, the prompt goes to stdin. |
| `env` | Extra environment for this subject. |

## Commands

```bash
bench run <experiment.yaml> [selectors] [--parallel N] [--dry-run] [--include-disabled]
bench list [selectors]                      # benchmarks in the repo, with title, level, and tags
bench validate [benchmark ...]              # prove benchmarks are sound (all when none is named)
bench check <experiment.yaml>               # validate an experiment file without running it
bench results [experiment] [--json]         # past experiment runs, newest first, with mean scores
bench show <run> [--json] [--by benchmark|subject|criterion]
bench compare <run> <run> [...] [--json]    # two or more experiment runs side by side
```

Selectors narrow what runs, and combine with AND:

| Selector | Runs |
|---|---|
| `--area coding` | Benchmarks in one area. |
| `--level hard` | Benchmarks at one level. Repeat it for several. |
| `--test coding/easy/csv-import-bug` | One benchmark. Repeat it for several. Also accepts a glob: `--test 'coding/*/csv-*'`. |
| `--subject qwen` | One subject by label. |
| `--tag python` | Benchmarks with a tag. |

`<run>` is a results folder, `<experiment>/<timestamp>`, or `<experiment>` for its latest run.

`bench run` prints one line per finished run and a summary at the end. `show` and `compare` print tables and bar charts in the terminal. With `--json` they print the same data as JSON, so an agent can read it or draw its own chart.

## Results

```
experiment-runs/<experiment>/<YYYYMMDD-HHMMSS>/
├── experiment.yaml        the experiment as it ran, defaults resolved
├── summary.json           every run with its status and scores, and the means per subject and benchmark
└── runs/<benchmark-id with / as __>/<subject-label>/r<n>/
    ├── run.json           status, times, cost, tokens, check results, each judge's scores, final score
    ├── prompt.md          the prompt as sent
    ├── transcript.md      readable transcript; raw output in raw.jsonl
    ├── diff.patch         the agent's change against the starting commit
    ├── artifacts/         the files listed in outputs
    ├── checks/            output of each check
    └── judges/<label>.json
```

Scores:

- **Checks**: the weighted share of passing checks, 0 to 100.
- **Judge**: each rubric line scored 1 to 5, where 1 counts as 0 and 5 as 100. The mean is weighted by the rubric. With a panel, the mean over judges.
- **Score**: `scoring.checks × checks + scoring.judge × judge`.

Work folders live in `$BENCH_WORK` (default `~/.local/share/bench-work/`), outside this repo, so an agent cannot read hidden tests or judge notes by walking up the tree. `run.json` records where the work folder is.

## Docker sandbox

With `sandbox: docker`, the setup, the subject, and the checks run in a container:

- The work folder is mounted at `/work`; nothing else of this repo is visible.
- The harness binary and its config folders (for omp: the binary and `~/.omp`) are mounted read-only, except for the folders that the harness must write.
- The container uses the host network, so local model endpoints such as `127.0.0.1:8080` still work. The sandbox isolates files, not the network.
- The container runs as your user id, so files in the work folder stay yours.

Build the default images once:

```bash
bench sandbox build        # bench-sandbox:base and bench-sandbox:python from docker/
```

The judge runs on this machine, in a copy of the final work folder.

## Safety

- Subjects run with permission prompts off. With `sandbox: none` they run as your user on this machine. Use `sandbox: docker` for tasks you don't trust an agent with.
- After a subject exits, the runner stops the rest of its process group, for example dev servers that the agent left running.

## Layout

```
src/
  cli.ts          the bench command
  experiment.ts   loads and checks experiment files, resolves defaults, expands the run matrix
  catalog.ts      loads and checks benchmarks (benchmark.yaml, rubric.md, prompts)
  runner.ts       the run queue and the steps of a run
  subject.ts      starts a subject and saves its output
  harness.ts      command templates and output parsers for each harness
  sandbox.ts      runs commands in Docker
  workspace.ts    work folder, diff, hidden files, checks
  grading.ts      the judge and the scores
  results.ts      writes and reads experiment-runs/
  tui.ts          tables and bar charts for the terminal
docker/           Dockerfiles for the sandbox images
docs/design/      UI design: mockups/ (candidates) and final-mockups/ (the chosen one)
```
