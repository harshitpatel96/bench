# bench-tool

The `bench` CLI and runner for coding-agent benchmarks. It reads an experiment file, runs each selected benchmark against each agent under test, runs the checks, asks one judge or a panel of judges to score the result, and writes everything to the results folder of its benchmarks root (in this repo, `experiment-runs/`).

It started as agent-bench. The runner, the output parsers for each harness, the work-folder handling, and the judge come from there. Its web UI is `bench ui` (see [Web UI](#web-ui)), built from the design in [docs/design/](docs/design/).

## Requirements

- Linux or macOS, with git and bash.
- Bun 1.4 or later. No npm dependencies at run time.
- The harness CLIs that your experiments use, logged in: `omp`, `claude`, `codex`, `kiro-cli`.
- Docker, for tests with `sandbox: docker` and for blind judges (see [Blind judging](#blind-judging)).

```bash
cd bench-tool && bun install      # only for the type checker
bun link                          # puts `bench` on your PATH
bun run typecheck && bun test
```

`BENCH_ROOT` points bench at a benchmarks root (see [Benchmarks roots](#benchmarks-roots)). `BENCH_WORK` moves the work folders (default `~/.local/share/bench-work/`).

## Benchmarks roots

A benchmarks root is a folder with a `bench.yaml`. It holds the benchmarks (`<area>/<level>/<name>/`), the experiment files, and the results. This repo is one; `bench init` makes another, for example inside a project.

```yaml
name: benchmarks           # shown in the UI; default: the folder name
results: experiment-runs   # results folder inside the root; default results
experiments: experiments   # experiment files folder inside the root; default experiments
image: bench-sandbox:base  # optional: default Docker image, after a test's and a benchmark's own
logs:
  retention_days: 7        # optional: days to keep run logs, null = forever; default: the UI's global setting (7)
standings:
  min_share: 0.5           # optional: share of the benchmarks a model needs head-to-heads on to rank (at least 2); default 0.5
```

`bench.yaml` is checked strictly: an unknown key, or a `results` or `experiments` that is not one plain folder name, stops every command. Top-level folders that are not areas: the results and experiments folders, `bench-tool`, `node_modules`, and dot-folders.

Run logs are the `raw.jsonl`, `transcript.md`, and `stderr.log` of each run, step, and judge, `bench.log`, `retries/`, and each run's work folder. Scores, checks, diffs, and final answers stay. The bench UI deletes logs older than the retention (counted from the experiment run's end) when it starts and then hourly. The global setting is `settings.json` beside `projects.json`. `bench logs clean [--dry-run]` does the same for the current root, and `bench logs delete <run> [--keys <run key>,...]` deletes the logs of an experiment run or of some of its runs. A running experiment run is never touched.

Every command and `bench ui` find the root the same way:

1. `$BENCH_ROOT`, if set.
2. Else, from the working folder upwards, the first folder that has `bench.yaml`, or whose `benchmarks/` child has one. So bench works from anywhere inside a root, and from the project folder that holds `benchmarks/`.
3. Else the parent of bench-tool. A root without `bench.yaml` (here or through `$BENCH_ROOT`) keeps the layout from before bench.yaml: results in `experiment-runs/`.

`bench init [path] [--name N] [--force]` makes a root. With no path it uses the working folder. A missing or empty folder, or one named `benchmarks`, becomes the root; any other folder gets a `benchmarks/` inside it. It writes:

- `bench.yaml`, with `name` from `--name`, else the folder name (the project's name for `<project>/benchmarks/`).
- `README.md`: how the folder works, for a new engineer or agent.
- `.gitignore` for `results/`, and `results/.gitkeep`.
- `experiments/example.yaml`: one omp subject and one judge, `sandbox: none`, `parallel: 0`, and every other field as a comment. The model is a model that `bench models omp` lists, marked to replace, or `REPLACE-ME` when omp lists none.
- `example/easy/hello-fix/`: a complete sample benchmark (README, benchmark.yaml, rubric.md with Measures lines, prompt, code with a small Python bug and a visible test, a hidden test, the reference fix, judge notes). It passes `bench validate` with python3 alone.

It refuses a folder that already has `bench.yaml` unless `--force`, which rewrites `bench.yaml` only. It never overwrites any other file that exists. Then it adds the root to the bench UI's project list (see [Web UI](#web-ui)) under the chosen name, which it also writes into `bench.yaml`; when a guard stops that (for example a folder outside the home folder), the root is made anyway and init says why it is not listed. It ends with the next steps.

## Experiment files

An experiment file says which benchmarks to run, which agents and models to test, and how to judge them. Top-level `defaults` apply to every test; each test can override any of them.

```yaml
name: qwen-vs-grok                # results go to <results>/<name>/<timestamp>/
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
  judge_sandbox: docker           # docker | none; default docker when Docker is available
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
  - benchmark: workflows/medium/write-review-revise
    roles:                        # for benchmarks with several steps: who plays each later role
      reviewer:
        - { label: qwen }         # a subject of this test, by label
        - { harness: claude, model: sonnet }
```

### Fields

| Field | Where | Meaning |
|---|---|---|
| `name` | top | Experiment id, lowercase kebab-case. Names the results folder. |
| `description` | top | Free text. |
| `parallel` | top | How many runs go at once. `0` (the default) runs one at a time. `--parallel` overrides it. |
| `repeats` | top, test | Runs of each (test, subject) pair. Default 1. |
| `subjects` | defaults, test | List of agents under test. A test runs once per subject. In a benchmark with steps, subjects fill the role of the first step, and of every later step with the same role. |
| `roles` | defaults, test | `role: subject` or `role: [subject, ...]`, for the other roles of a benchmark with steps. A list runs every subject in that step, one after the other, for example several reviewers. `{ label: x }` alone names a subject of the same test. |
| `judges` | defaults, test | One judge, or several for a panel. The final judge score is the mean; the spread between judges is reported. |
| `sandbox` | defaults, test | `none` runs setup, the subject, and the checks on this machine, in a scratch work folder. `docker` runs them in a container that sees only the work folder. |
| `judge_sandbox` | defaults, test | Where the judges run: `docker` (the default when Docker is available and supports every judge's harness) or `none`. See [Blind judging](#blind-judging). |
| `image` | defaults, test | Image for `sandbox: docker` and `judge_sandbox: docker`. Order: the test's `image`, the defaults' `image`, the benchmark's `sandbox.image`, then `bench-sandbox:base`. |
| `timeout_multiplier` | defaults, test | Scales the benchmark's `timeout_sec`, which limits each subject in each step. |
| `retries` | defaults, test | Reruns after a crash (non-zero exit) or timeout of a subject. Each attempt starts from a fresh work folder. |
| `scoring` | defaults, test | Weights of `checks` and `judge` in the final score. A missing weight is 0. When one score is missing, the other is the score. |
| `env` | defaults, test, subject | Extra environment variables for subjects. |
| `enabled` | test | `false` skips the test unless `--include-disabled` is given. Default `true`. |
| `benchmark` | test | Path of the benchmark under the repo root, for example `coding/easy/csv-import-bug`. |

A test's value replaces the default; `env` maps merge (defaults, then test, then subject). Every file is checked strictly: an unknown key, a bad id, or a missing file is an error that names its place in the file.

### Subject fields

| Field | Meaning |
|---|---|
| `harness` | `omp`, `claude`, `codex`, `kiro`, or `command`. |
| `model` | The model as that harness names it, for example `devdesk-gpu/qwen4-35b-a3b` for omp or `sonnet` for claude. `bench models <harness>` lists them. |
| `agent` | The harness's main agent for the run: an agent name, or a path to an agent file (relative to the experiment file, then the repo root) to test an unreleased prompt. Omitted or `none`: the harness's own base agent, with no extra prompt. See [Agents](#agents). |
| `thinking` | Reasoning effort: omp `--thinking`, claude and kiro `--effort`, codex `model_reasoning_effort`. |
| `args` | Extra command-line arguments. |
| `label` | Short name in results and charts. Default: `<harness>-<model without its provider>[+<agent>]`, for example `omp-qwen4-35b-a3b+free-developer`. |
| `command` | For `harness: command`: the full argv. Placeholders: `{model}`, `{prompt}`, `{prompt_file}`, `{workdir}`, `{run_dir}`. Without `{prompt}` or `{prompt_file}`, the prompt goes to stdin. Files written to `{run_dir}` are saved under the run's `run_dir/`. |
| `env` | Extra environment for this subject. |

### Agents

| Harness | `agent: <name>` | `agent: <file>` |
|---|---|---|
| omp | `~/.omp/agent/agents/<name>.md` (or the file whose front matter has that name) | an omp agent Markdown file |
| claude | `--agent <name>` | the file's front matter and body as `--agents` JSON, then `--agent <name>` |
| kiro | `--agent <name>` | not supported |
| codex | `--profile <name>` | not supported |

omp has no flag that picks a main agent, so bench reads the agent file, drops its front matter, saves the body as `agent-prompt.md` in the run folder, and passes it with `--append-system-prompt`. Front matter `model` and `thinkingLevel` become `--model` and `--thinking` unless the subject sets `model` or `thinking`; `tools` becomes `--tools`. Fields no flag covers (such as `spawns`) are listed as not applied. The agent's name, file, the sha256 of the applied prompt, and the applied fields go into `run.json` and the resolved `experiment.yaml`.

To measure what an agent prompt adds, run the same model with and without it:

```yaml
defaults:
  subjects:
    - { harness: omp, model: devdesk-gpu/qwen4-35b-a3b }                         # omp-qwen4-35b-a3b
    - { harness: omp, model: devdesk-gpu/qwen4-35b-a3b, agent: free-developer }  # omp-qwen4-35b-a3b+free-developer
    - { harness: omp, model: devdesk-gpu/qwen4-35b-a3b, agent: ./agents/draft-dev.md, label: qwen-draft }
```

## Commands

```bash
bench run <experiment.yaml> [selectors] [--parallel N] [--dry-run] [--no-preflight] [--include-disabled]
bench run [experiment.yaml] --resume <run> [--parallel N] [--dry-run]   # retry in the same folder
bench run [experiment.yaml] --rerun <run> [--parallel N] [--dry-run]    # rerun in a new folder
bench list [selectors] [--json]             # benchmarks in the root, with title, level, and tags
bench validate [benchmark ...] [--json]     # prove benchmarks are sound (all when none is named)
bench check <experiment.yaml> [selectors] [--include-disabled] [--probe] [--json]   # every check bench run makes, without running; --probe adds the model check
bench results [experiment] [--json]         # past experiment runs, newest first, with mean scores
bench show <run> [--json] [--by benchmark|subject|criterion]
bench compare <run> <run> [...] [--json]    # two or more experiment runs side by side
bench sandbox build                         # build the Docker images in docker/
bench harnesses [--json]                    # each harness: installed or not, version
bench models <harness> [--json]             # models the harness offers, with thinking levels
bench agents <harness> [--json]             # agents installed for the harness, after a "none" base entry
bench ui [--port 7420] [--host 127.0.0.1] [--open] [--foreground]   # the central web UI (see Web UI)
bench init [path] [--name N] [--force]      # make a benchmarks root and list it in the UI (see Benchmarks roots)
bench projects [list] [--json]              # the projects the UI lists: id, name, path, status
bench projects add [path] [--name N]        # list the root found from path (default: here)
bench projects remove <id>                  # take a project off the list; never deletes files
bench service install|uninstall|start|stop|restart|status|logs   # the UI as a user service
bench logs clean [--dry-run] [--json]       # delete logs older than the retention (see Benchmarks roots)
bench logs delete <run> [--keys k,...] [--json]   # delete the logs of an experiment run, or of some runs
```

Selectors narrow what runs. They combine with AND; repeating one kind is an OR:

| Selector | Runs |
|---|---|
| `--area coding` | Benchmarks in one area. |
| `--level hard` | Benchmarks at one level. Repeat it for several. |
| `--test coding/easy/csv-import-bug` | One benchmark. Repeat it for several. Also accepts a glob: `--test 'coding/*/csv-*'`. |
| `--subject qwen` | One subject by label. |
| `--tag python` | Benchmarks with a tag. |

`<run>` is a results folder, `<experiment>/<timestamp>`, or `<experiment>` for its latest run.

`bench run --dry-run` prints the expanded run matrix (add `--json` for JSON). `bench run` prints one line per finished run and a summary table at the end; Ctrl-C stops the active runs (their process groups and containers), marks the rest cancelled, and still writes `summary.json`. `show` prints bar charts of the score per subject and per benchmark, a benchmark × subject heat map, and the runs; `--by criterion` shows the judges' mean per rubric line. `compare` shows each subject's and benchmark's score in every run with the delta to the first. Colors appear only on a terminal and never with `NO_COLOR`. With `--json`, every read command prints the same data as JSON, so an agent can read it or draw its own chart.

Before it starts, `bench run` calls each distinct (harness, model) among the selected subjects and judges once ("Reply with exactly: ok", 60 s), and refuses to start when one cannot be reached (`model-unreachable`, with the harness's own error, such as an expired AWS token). A reachable model is remembered for 10 minutes. `--no-preflight` skips the check, `--dry-run` never makes it, and `bench check --probe` makes it without running anything. A subject or judge that hits a rate limit (HTTP 429, `ThrottlingException`, `rate_limit_error`, "Too many requests") waits 30, 60, 120, 240, then 300 s and tries again; these waits do not count against `retries`, and they are recorded in `run.json`. A run whose subject and checks finished but whose judges all failed is `judge_failed`: it keeps its checks score, gets no score, and stays out of the score means.

### Retry and rerun

An experiment run's `experiment.yaml` snapshot (defaults resolved, plus its `source` file and its `selection`) is what both repeat, not the current experiment file. Design: [docs/design/retry-rerun.md](docs/design/retry-rerun.md).

- `bench run --resume <run>` retries the snapshot in the same folder; `bench run <edited.yaml> --resume <run>` retries an edit of it (same `name`; its selectors and `--include-disabled` then come from the command line). Each run's plan (benchmark, repeat, subject with harness, model, thinking, agent and its prompt hash, label, every step's players, judges, scoring, sandbox, image, timeout, retries, env) has a `plan_hash` in `run.json`; runs written before that get theirs from the old snapshot. A done run with an unchanged plan is kept. One whose subject steps and checks finished, with an unchanged plan, whose judging failed or did not finish, and whose work folder is still there, is only judged again. Every other run runs again, including runs the edit added; runs the edit removed are dropped. The previous folders of the runs that run again, are judged again, or are dropped move to `retries/<n>/<run key>/`. `experiment.yaml` becomes the new snapshot, and `summary.json` gets `retries: [{ at, kept, rejudged, rerun, dropped, edited }]` and is computed again from all runs. A retry is refused while the experiment run's `bench run` is alive, when the edit renames the experiment, and when there is nothing to do. `--dry-run` prints the counts (`--json`: `retry: { kept, rejudged, again, dropped, total }`).
- `bench run --rerun <run>` runs the snapshot again in a new folder, with the same selection; `bench run <edited.yaml> --rerun <run>` runs an edit of it. The new summary records `rerun_of: <experiment>/<timestamp>`.
- `--source <file>` makes `bench run` parse the experiment file as if it were at that path, which the snapshot then names. The UI uses it to launch an unsaved edit.

`bench check`, `bench run`, and the UI's validate and launch make the same checks, in `validateExperiment`. Each problem is an error or a warning and has a stable code (the list is in [docs/design/ui-api.md](docs/design/ui-api.md#experiments)). Errors block a run; warnings do not. The checks cover:

- The file: unknown keys, bad values, duplicate labels within a test, `scoring` weights that sum to 0.
- The benchmarks: unknown or invalid benchmarks, and roles that do not match the benchmark's steps.
- The harnesses: a model that omp or kiro does not list, a thinking level the model does not offer, and an agent that is not installed. These are errors for tests that would run and warnings for the others. A model listing that fails gives a warning instead.
- The selection: selectors and `--include-disabled` that select no run.
- The environment, for the selected runs: Docker, sandbox images, harness CLIs, and the Docker model probes.
- Warnings: a test whose benchmark has a rubric but no judges, and judges that run on this machine.

Both commands print the errors, then the warnings, each with its file line and code, for example `experiments/x.yaml:11: tests[0].subjects[1]: subject "qwen": omp does not list model "p/zzz"; ... [unknown-model]`. `bench run` refuses to start on any error, `--dry-run` included (a dry run skips the Docker probes). `bench check --json` prints `{ file, ok, errors, warnings, problems: [{ path, message, line, severity, code, text }], runs, tests }`.

`bench validate` passes when setup works, at least one check fails on the untouched start, and every check passes with `reference/` copied over it. A benchmark whose checks pass on the untouched start by design (for example, checks that only prove nothing else changed, with quality left to the judge) sets this in benchmark.yaml:

```yaml
validate: { start_must_fail: false }
```

`bench harnesses`, `bench models`, and `bench agents` ask the harnesses themselves (`omp models --json`, `kiro-cli chat --list-models`, the agent folders and Codex profiles) and cache slow listings for 10 minutes in `~/.cache/bench/`. Claude Code and Codex have no model listing, so bench offers their aliases and the model in your config. They are the data source for the harness → model → agent choices of the experiment editor.

## Web UI

```bash
bench ui                  # http://127.0.0.1:7420/: this project's page, or the Projects page
bench ui --open
bench ui --foreground --port 7460   # always serve in this terminal
```

One `bench ui` server serves every project on the machine (design: [docs/design/central-ui.md](docs/design/central-ui.md); API: [docs/design/ui-api.md](docs/design/ui-api.md)). `/` is the Projects page; each project's screens are under `/p/<id>/`. The projects are the entries of `projects.json` in `$BENCH_CONFIG_DIR`, else `$XDG_CONFIG_HOME/bench/`, else `~/.config/bench/`. `bench init` and `bench projects add` add to it (with no `--name` on a terminal they ask for the name and show the default), the UI's Add project does the same, and `bench projects remove` and the UI's Remove take a project off it without touching its files. Another command run inside a root that is not listed prints one line on stderr (on a terminal, never with `--json`) saying so.

`bench ui` first asks the port for `/api/health`. When a bench UI answers, it prints the address: this project's page when the current root is listed, else the Projects page and the `bench projects add` hint. Else, when the service is installed and the port is 7420, it starts the service and waits for it. Else it serves in the foreground. `--foreground` always serves in the foreground; the service runs it.

The server reads the project's folders on each request: `bench.yaml` again (an edit shows at once), the results, the experiments, and the benchmarks, so a run that `bench run` writes in a terminal shows up as it goes. The one cache is each results folder's list row, kept while its `summary.json` keeps its mtime and size. Pages per project: the experiment runs, one experiment run with its criterion matrices, a comparison of 2 to 4 runs, a single run with its transcript and diff, a benchmark with its history, and the experiment editor.

From the editor you can save an experiment file, check it (the same errors and warnings as `bench check`, for the selectors and options you pick), and start it. The server decides whether it may start: a launch must carry the revision of a validation of the saved file with the same selectors and options, and the server validates again and refuses on any error. A run started there is an ordinary `bench run`, detached from the UI: it keeps going when you stop `bench ui`, and its output goes to `bench.log` in its results folder. Cancel sends it SIGINT, as Ctrl-C does. A run whose `bench run` process is gone while its summary still says running shows as interrupted.

There is no login. The server binds 127.0.0.1, answers only requests whose `Host` names `localhost`, `127.0.0.1`, or `[::1]` (any port, so a forwarder that shifts a taken local port still works), and wants the header `X-Bench: 1` on every write. Do not expose the port; reach it from another machine through a port forward. The UI never shows agent prompt files, raw harness output, or the values of `env` (only the names).

### The service

`bench service install` writes a systemd user unit (`~/.config/systemd/user/bench-ui.service`) on Linux or a launchd agent (`~/Library/LaunchAgents/dev.bench.ui.plist`, log in `~/Library/Logs/bench-ui.log`) on macOS and starts it. It runs `<bun> <cli.ts> ui --foreground --port 7420`, restarts on failure, and records the `PATH` and `HOME` of the shell that ran install, because services start with a bare PATH and runs launched from the UI need `omp`, `claude`, `codex`, `kiro`, and `docker`. Run install again after a PATH change. `start`, `stop`, `restart`, `status`, and `logs` (journalctl, or the log file) do what they say; `uninstall` stops it and removes the file. Runs are detached and outlive a restart. On Linux the service survives logout only with lingering on; `status` says when it is off (`loginctl enable-linger $USER`).

## A run, step by step

1. A fresh work folder at `$BENCH_WORK/<random id>/work`: the benchmark's `workspace` folders are copied in and committed.
2. `setup` runs there; whatever it leaves is committed. That commit is `$BENCH_BASE`. Setup may make its own commits, for example a feature branch for a review task.
3. Each step's subject (or each subject of a role list) runs in the same work folder with the step's prompt.
4. bench saves the diff against `$BENCH_BASE` and the `outputs` files, copies the contents of `hidden/` into the work folder root, and runs the checks.
5. Each judge scores a blind copy of the final work folder, then bench writes the scores.

Setup and checks get `BENCH_WORKDIR`, `BENCH_BENCHMARK_DIR` (the benchmark folder; `/benchmark`, read-only, in Docker), and for checks `BENCH_BASE`. Subjects get `BENCH_WORKDIR`, `BENCH_PROMPT_FILE`, `BENCH_RUN_DIR`, and `BENCH_MODEL`, never the benchmark folder. Judges get no `BENCH_*` variable.

## Results

```
<results>/<experiment>/<YYYYMMDD-HHMMSS>/       (in this repo, experiment-runs/…)
├── experiment.yaml        the experiment as it ran, defaults resolved
├── summary.json           every run with its status and scores, the means per subject and benchmark, and the pid of its bench run
├── bench.log              the output of a run started from bench ui
├── retries/<n>/           the run folders (and bench.log) that retry n replaced; reports never read it
└── runs/<benchmark-id with / as __>/<subject-label>/r<n>/
    ├── run.json           status, times, cost, tokens, check results, each judge's scores, final score
    ├── prompt.md          the prompt as sent
    ├── transcript.md      readable transcript; raw output in raw.jsonl
    ├── diff.patch         the agent's change against the starting commit
    ├── artifacts/         the files listed in outputs
    ├── checks/            output of each check
    ├── steps/             per step and subject, for benchmarks with several steps
    └── judges/<label>.json   and judges/<label>/ with the judge's prompt and transcript
```

`summary.json` is rewritten as each run finishes, so a crash mid-experiment leaves usable results. A retry rewrites it from every run, kept, judged again, or run again.

Scores:

- **Checks**: the weighted share of passing checks, 0 to 100.
- **Judge**: each rubric line scored 1 to 5, where 1 counts as 0 and 5 as 100. The mean is weighted by the rubric. With a panel, the mean over judges; the spread is the highest minus the lowest.
- **Score**: `(scoring.checks × checks + scoring.judge × judge) / (scoring.checks + scoring.judge)`.

Work folders live in `$BENCH_WORK` (default `~/.local/share/bench-work/`), outside this repo, so an agent cannot read hidden tests or judge notes by walking up the tree. `run.json` records where the work folder is.

## Blind judging

A judge never learns which harness, model, agent, or subject did the work:

- Its prompt holds only the benchmark's prompts, the rubric, the judge notes, the diff, the output files, the check results, and the agent's final message. Every label, harness name, model id and its parts (such as `qwen` or `claude`), and agent name in the final message is replaced with `[redacted]`. Transcripts, cost, tokens, and times are left out.
- It works in a copy of the final work folder at `$BENCH_WORK/<random id>/work/repo`, with a fresh git history that holds only the starting commit, so the agent's commit messages do not reach it. Harness folders such as `.omp/` and `.claude/` are left out.
- With `judge_sandbox: docker` (the default when Docker is available), the container sees only that copy at `/work` and the judge harness's binary and config. It cannot read the results folder, the experiment file, or `run.json`.
- omp judges and subjects run with long-term memory and learned skills off, so a judge cannot recall notes about the experiment.

`judge_sandbox: none` runs the judge on this machine. Its prompt and folder are still blind, but a judge with shell tools could walk to the results folder and read who did what. Use it only when Docker is not an option, or with a judge harness that Docker cannot run here.

Only `judges/<label>.json` names the judge; that file is for you, not for other judges.

## Docker sandbox

With `sandbox: docker`, the setup, the subject, and the checks run in a container (`docker run --rm --init --network host --user <uid>:<gid>`):

- The work folder is mounted at `/work`; nothing else of this repo is visible. Setup and checks also see the benchmark folder at `/benchmark`, read-only; the subject does not.
- `$HOME` is a fresh scratch folder at the same path as on this machine, so config paths resolve. `/etc/passwd` names your user.
- The container uses the host network, so local model endpoints such as `127.0.0.1:8080` still work. The sandbox isolates files, not the network.
- The container runs as your user id, so files in the work folder stay yours.

What each harness gets, read-only unless noted:

| Harness | Mounts and credentials |
|---|---|
| omp | the `omp` binary at `/opt/bench/bin/omp`; `~/.omp/agent/config.yml`, `~/.omp/agent/agents/`, and `~/.omp/natives/`; a copy of `~/.omp/agent/models.yml` with each `apiKey: "!command"` resolved on this machine (custom providers such as bedrock-dual and devdesk-gpu). The logins of built-in providers (OAuth such as kiro, and stored API keys) come from `omp auth export` and are imported into the scratch home's own `agent.db` before omp starts. |
| omp, AWS-chain models | for `amazon-bedrock/…` and `bedrock-mantle/…` models, also this machine's AWS credentials as environment variables, from `aws configure export-credentials`. |
| command | nothing; the command must exist in the image. |
| claude, codex, kiro | not supported yet: `bench check` rejects them for `sandbox: docker` and `judge_sandbox: docker`, and the default judge sandbox falls back to `none` for them. |

omp writes its databases, logs, and caches to the scratch home. Sessions, memory, skills, MCP servers, browser profiles, and the rest of `~/.omp` stay out. OAuth logins go in without their refresh tokens, so a container can never refresh a login and log this machine out. Before each container starts, bench refreshes a login on this machine (`omp token <provider> --force-refresh`) when it would expire within the container's time limit. A kiro token lasts about an hour, so a step or judge that runs longer than that fails once the token expires. API keys that omp reads from environment variables on this machine do not reach the container; store them with `omp login` or `omp auth import` instead.

Before an experiment starts, `bench run` (and `bench check`, and the UI's validate and launch) checks each distinct harness, model, and image that will run in Docker. The check uses a container set up the way the real run sets it up and makes no model call. omp must list the model there (`omp models`), an AWS-chain model must get credentials, and a command's program must be in the image. A failure names the subject, role player, or judge, the model, and the fix, for example:

```
judge "ghost-judge" (omp, kiro/no-such-model-9) cannot run in the Docker sandbox (bench-sandbox:base): omp does not list it on this machine either. Fix: use a model id from `bench models omp`
```

Build the default images once:

```bash
bench sandbox build        # bench-sandbox:base (Ubuntu 24.04, bash, git, curl, python3) and bench-sandbox:python (adds pip and venv)
```

## Safety

- Subjects run with permission prompts off. With `sandbox: none` they run as your user on this machine. Use `sandbox: docker` for tasks you don't trust an agent with.
- After a subject exits, the runner stops the rest of its process group, for example dev servers that the agent left running. A timeout or Ctrl-C also kills its container.

## Layout

```
src/
  cli.ts          the bench command
  experiment.ts   loads and checks experiment files, resolves defaults, expands the run matrix
  catalog.ts      loads and checks benchmarks (benchmark.yaml, rubric.md, prompts)
  runner.ts       the run queue and the steps of a run
  subject.ts      starts a subject and saves its output
  harness.ts      agents, command templates, and output parsers for each harness
  discover.ts     installed harnesses, their models, and their agents
  sandbox.ts      runs commands on this machine or in Docker
  workspace.ts    work folder, diff, hidden files, checks, the judge's blind copy
  grading.ts      the blind judge and the scores
  results.ts      writes and reads the results folder
  retry.ts        retry and rerun: the snapshot as an editable experiment, plan hashes, keep / re-judge / again / drop
  tui.ts          tables and bar charts for the terminal
  root.ts         finds the benchmarks root and reads bench.yaml
  logs.ts         what counts as run logs, their size, deleting them, and the retention cleanup
  settings.ts     settings: the global settings.json, and bench.yaml's logs.retention_days and standings.min_share
  standings.ts    the Experiments page's standings: merged model ids, setups, head-to-head win rates, season
  probe.ts        the pre-flight model check: one tiny call per harness and model
  events.ts       the run log: one normalized event list per run and judge, from each harness's stream
  init.ts         bench init: a new root with a sample benchmark
  projects.ts     the central UI's project list (projects.json): ids, guards, status
  service.ts      bench service: the systemd unit and launchd plist, and their commands
  uiclient.ts     bench ui: find a running bench UI and the address of this project's page
  config.ts       paths and constants
  types.ts        shapes shared by the modules
  *.test.ts       bun test: parsing and validation edge cases
  ui/             bench ui: server.ts (routing, Host and X-Bench checks, static files), api.ts (the endpoints),
                  report.ts (what the pages show), yaml.ts (YAML writer, line locator), markdown.ts (safe renderer)
ui/               the web app: plain HTML, CSS, and ES modules, no build step
docker/           Dockerfiles for the sandbox images
docs/design/      UI design: mockups/ (candidates), final-mockups/ (the chosen one), ui-api.md (the API contract)
```
