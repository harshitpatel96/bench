# agent-bench

agent-bench runs your own benchmark tasks against LLMs, coding agent harnesses, agents, and agentic workflows. It helps you decide if a new model or tool works for your workflow. It measures what matters to you: the quality of the code, the documentation, and the code reviews that an agent writes. An LLM judge scores each run first. You then rate the runs yourself in a light web UI.

Status: experimental.

## How it works

```mermaid
flowchart LR
  T[Task<br/>prompt, fixture, checks, rubric] --> R[Run]
  S[Subject<br/>CLI + model, or a workflow script] --> R
  R --> W[Work folder<br/>fixture as a git repo]
  W --> D[Diff, outputs, transcript]
  D --> C[Checks<br/>hidden tests]
  C --> J[LLM judge<br/>rubric scores]
  J --> H[Your rating<br/>scores, verdict, notes]
  H --> L[Leaderboard]
```

- A **task** is a folder in `tasks/<category>/<id>/`. It has a prompt, a starting code base (`fixture/`), automated checks, hidden tests, and a rubric.
- A **subject** is the thing under test, in `subjects/<id>.yaml`. It is a command line, for example Claude Code with Sonnet, Codex with GPT-5.4, Kiro, omp, or a script that chains several agents.
- A **batch** runs a set of tasks against a set of subjects, one or more times each. Each pair is a **run**.
- For each run, agent-bench copies the fixture into a new git repo, runs the subject there with the prompt, and saves the diff, the output files, and a readable transcript. Then it copies in the hidden tests, runs the checks, and asks the judge to score the run against the rubric.
- Runs go on this machine, as your user, `BENCH_CONCURRENCY` at a time (2 by default). The others wait in a queue. Each run has its own folder, `BENCH_HOME/runs/<run-id>/`: the work folder is `repo/`, and the judge works in `judge/`.
- You read the result, rate each rubric line from 1 to 5, and give a verdict: accept, minor edits, major edits, or reject.

## Requirements

- Linux or macOS, with git and bash.
- Bun 1.4 or later. The server has no npm dependencies.
- Python 3.12 for the Python tasks. The checks use only the standard library.
- The CLIs that your subjects use, logged in: `claude`, `codex`, `kiro-cli`, `omp`.

## Run it

```bash
cd software/agent-bench
bun server/main.ts
```

Open http://localhost:7420. To use it from your laptop, forward the port: `ssh -L 7420:127.0.0.1:7420 <dev-host>`, or let VS Code Remote-SSH forward it.

To keep the server running after you close the terminal, run it in tmux with `scripts/serve.sh`. The script starts the server again 2 s after it exits, for example after a crash, and writes its output to `BENCH_HOME/server.log`:

```bash
tmux new-session -d -s agent-bench software/agent-bench/scripts/serve.sh   # start
tmux attach -t agent-bench                                                 # watch it; detach with Ctrl+B, D
tmux kill-session -t agent-bench                                           # stop
```

When the server stops, the runs in progress stop too, and show as cancelled or failed. Queued runs wait and start when the server starts again. So do not stop it while a batch runs. The header shows "Server unreachable, retrying" while the UI cannot reach the server; the UI picks up again when the server answers.

Settings, all optional:

|Variable|Default|What it sets|
|---|---|---|
|`BENCH_PORT`|`7420`|The port of the web UI and API.|
|`BENCH_HOME`|`~/.local/share/agent-bench`|Where the database and the run folders go.|
|`BENCH_CONCURRENCY`|`2`|How many runs go at the same time.|
|`BENCH_JUDGE_TIMEOUT_SEC`|`900`|The time limit for one judge run.|
|`BENCH_TUNNEL_PORTS`|empty|Extra local ports that forward to the server, for example `8080`.|

## Use the web UI

- **Leaderboard**: a bar chart and a table of subjects with the mean score, your score, the judge score, the check pass rate, the accept rate, the cost, and the time. Under them, a heat map of subjects by tasks. Click a cell to compare the runs of that task.
- **Charts**: filter by category and task. Seven charts:
  - Score by category.
  - Quality against cost or agent time.
  - Score over time.
  - Consistency: the spread of scores over repeats.
  - Verdicts.
  - Judge against you: how well the LLM judge agrees with your ratings, with the mean difference and the correlation. Click a point to open the run.
  - Rubric breakdown: the mean score of each rubric line, from the judge or from you.
- **Runs**: a progress bar for each active batch, with counts, time so far, a rough time left, and Cancel batch. Under it, every run, live: its step, the last line that the agent wrote, and a bar of the time it has used against the task's limit. Cancel, rerun, or delete a run. The header shows the queue and one bar for all active batches; click it to see the active runs.
- **New batch**: select tasks, subjects, repeats, and the judge. Then start. **+ New subject** makes a subject from one of your agents without leaving the form. See [Test a specific agent](#test-a-specific-agent).
- **Run page**: the steps of the run (queued, prepare, agent, checks, judge, done), then the transcript (live while the run works), the changes, the output files, the checks, the judge scores (with bars of the judge's score and yours for each rubric line), the prompt, and the **Rate** tab. The Rate tab hides the judge scores until you ask for them, so that they do not steer your rating.
- **Compare**: up to three runs of one task side by side.
- **Tasks** and **Subjects**: read, edit, and add them. The server checks the YAML before it saves.
- **Blind mode** (in the header): hides the subject names on the run and compare pages until you click Reveal.

## Scores

- **Checks**: the weighted share of checks that pass, from 0 to 100.
- **Judge** and **your score**: each rubric line is scored from 1 to 5. A 1 counts as 0 and a 5 as 100. The score is the mean, weighted by the rubric.
- **Score** on the leaderboard: your score for each run where you rated it, and the judge score otherwise. Your rating always wins.
- **Accept rate**: the share of rated runs with the verdict accept or minor edits.

Cost comes from the harness: Claude Code and omp report US dollars. Codex reports tokens only. Kiro reports credits, so its cost stays empty.

## Starter tasks

|Task|Category|What it measures|
|---|---|---|
|`token-bucket-limiter`|code|Adds a feature in a Python package that has clear conventions. Hidden tests check the limiter.|
|`csv-import-bug`|code|Fixes a bug from a user report. A good fix repairs the root cause and adds a regression test.|
|`order-pricing-refactor`|code|Refactors tangled TypeScript, then adds a pricing rule. Hidden tests check that the old behavior stays.|
|`cli-readme`|docs|Writes a README for a CLI. A stale comment in the code is a trap.|
|`python-docstrings`|docs|Documents a Python module in the house style. Checks prove that only docstrings changed.|
|`architecture-doc`|docs|Writes an architecture document with a Mermaid diagram. An unused legacy module is a trap.|
|`python-planted-bugs`|review|Reviews a Python change with planted bugs, such as SQL injection, and bait that is correct.|
|`ts-security`|review|Reviews a TypeScript change with planted security bugs.|
|`clean-change`|review|Reviews a good change. It measures false alarms and if the reviewer can approve.|

## Add a task

1. Make the folder `tasks/<category>/<task-id>/`. Use lowercase kebab-case. The id must be unique in all categories.
2. Write `task.yaml`. The New task form in the UI starts from a template. The keys are:
   - `title`, `prompt`, and `rubric` (required).
   - `tags`, `timeout_sec` (default 1200).
   - `setup`: shell commands that run in the work folder after the first commit. `$BENCH_TASK_DIR` is the task folder. Review tasks use this to put a change on a `feature` branch.
   - `outputs`: the files that the agent must write, for example `REVIEW.md`.
   - `checks`: shell commands that run after the agent stops. Exit code 0 is a pass. `$BENCH_BASE` is the commit that the agent started from, so `git diff --name-only "$BENCH_BASE"` lists the files that the agent changed.
   - `judge_notes`: the ground truth for the judge. The subject never sees it.
3. Put the starting code in `fixture/`, hidden tests in `hidden/`, and a model solution in `reference/`.
4. Prove that the task is sound:

   ```bash
   bun server/cli.ts validate <task-id>
   ```

   It passes when setup works, at least one check fails on the untouched fixture, and all checks pass with `reference/` copied over the fixture.

Write hidden tests only against names and behavior that the fixture has or the prompt states. Otherwise a good agent fails for reasons that have nothing to do with quality.

The runner adds this text to the end of every prompt, the same for every subject:

> You are running unattended for a benchmark. Nobody will answer questions, so make reasonable assumptions and note them. Work only in the current folder. Finish the whole task, then stop.

## Add a subject

Write `subjects/<id>.yaml`, or use New subject in the UI:

```yaml
name: Claude Code · Sonnet
harness: claude          # claude, codex, kiro, omp, or text: the parser for the output
model: sonnet            # a label, and the value of {model}
command: [claude, -p, --model, "{model}", --output-format, stream-json, --verbose, --dangerously-skip-permissions, --no-session-persistence]
env: {}
notes: ""
default_judge: false     # true: the New batch form selects this subject as the judge
```

The command can use these placeholders: `{model}`, `{prompt}`, `{prompt_file}`, `{workdir}`, `{run_dir}`, and `{bench_root}`. If the command has no `{prompt}` or `{prompt_file}`, the prompt goes to stdin. The subject runs in the work folder, with `BENCH_WORKDIR`, `BENCH_RUN_DIR`, `BENCH_PROMPT_FILE`, `BENCH_MODEL`, and `BENCH_ROOT` set.

To test a workflow, point the command at a script and use `harness: text`. `subjects/workflows/claude-codex-review.sh` is an example: Claude Code writes the change, Codex reviews it, and Claude Code answers the review.

Any subject can be the judge. The judge runs in a copy of the final work folder, so it can read files and run tests. It writes its scores to `judgement.json`.

## Test a specific agent

Use **+ New subject** on the New batch page, or **New subject** on the Subjects page. The default mode, Build from an agent, lists the agents installed on this machine:

|Harness|Agents that it lists|How the subject uses the agent|
|---|---|---|
|Claude Code|`~/.claude/agents/*.md`, and the agents of the plugins that are turned on|`--agent <name>`|
|Kiro|`~/.kiro/agents/*.json`|`--agent <name>`|
|Codex|`[profiles.<name>]` in `~/.codex/config.toml`, and `~/.codex/<name>.config.toml`|`--profile <name>`|
|omp|`~/.omp/agent/agents/*.md`|`--append-system-prompt=<agent file>`|

1. Select the harness, the model, and the agent. Use the search box to find an agent by name.
2. Optional, for Claude Code and omp: type custom instructions. The server saves them in `subjects/prompts/<id>.md` and adds them to the system prompt. Use this to test an agent prompt before you install it.
3. Optional: add extra arguments, and change the name or the id.
4. Select Compose to see the YAML. You can edit it. Then select Save.

On the New batch page, the new subject is selected at once, so you only pick the tasks and start. To compare an agent with the plain harness, also select the subject without an agent, for example `Claude Code · Sonnet`.

## Safety

- The subjects run with all permission prompts off, as your user, on your machine. Run only on a dev host that you are willing to give to an agent.
- The work folders are in `BENCH_HOME`, outside this repo. This keeps the repo's `CLAUDE.md`, the hidden tests, and the judge notes out of the agent's view. An agent that searches your home folder can still find them.
- The server listens on 127.0.0.1 only and accepts only `localhost` host names. Each write request needs the `X-Bench: 1` header, which blocks cross-site requests from a browser. The UI has no login, so do not expose the port.
- After a subject exits, the server stops the rest of its process group, for example dev servers that the agent left running.

## Layout

```
server/
  main.ts        HTTP API and static files
  runner.ts      run queue and the steps of a run
  subject.ts     starts a subject and saves its output
  harness.ts     output parsers for each CLI
  workspace.ts   work folder, diff, hidden files, checks
  grading.ts     LLM judge and rubric scores
  catalog.ts     loads and checks tasks and subjects
  agents.ts      finds installed agents and models, and builds subjects from them
  db.ts          SQLite storage
  cli.ts         the validate command
web/             the UI: plain HTML, CSS, and JavaScript, no build step
  js/charts.js   small SVG chart helpers, no library
subjects/        the things under test
tasks/           the benchmark tasks
```

## Develop

```bash
bun install          # only for the type checker: @types/bun and typescript
bun run typecheck
bun run validate     # all tasks
```

## Limits

- One judge scores each run. The judge can favor its own model family. To check, judge a batch again with a judge from another family (Re-judge on the run page).
- Each batch reads tasks and subjects when it starts. A run keeps a copy of both, so an edit later does not change old results. Rerun uses the current files.
- Workflow subjects with `harness: text` report no cost or tokens.
- Runs that were in progress when the server stopped are marked failed. Queued runs continue at the next start.
