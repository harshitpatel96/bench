# bench UI: architecture and API contract

The UI is the approved design in [final-mockups/](final-mockups/) (screens, navigation, interaction rules in its README), built for real. One server serves every project on the machine ([central-ui.md](central-ui.md)): a Projects page, and each project's screens over its own benchmarks root (its results folder, its experiments folder, and its benchmark catalog). This file is the contract between the server and the web pages.

The projects are the entries of `projects.json` (see [central-ui.md](central-ui.md)), read on every request that needs them. Each request under `/api/p/<id>/` reads that project's `bench.yaml` again, so an edit shows without a restart. `bench.yaml` names the results and experiments folders (in the benchmarks repo `experiment-runs/` and `experiments/`); below, `<results>/` and `<experiments>/` stand for them.

## Shape

- `bench ui [--port 7420] [--host 127.0.0.1] [--open] [--foreground]` uses the bench UI that already answers on the port, else starts the installed service, else serves in the foreground (see [central-ui.md](central-ui.md)). One Bun process: a JSON API under `/api/` and the static web app. Zero runtime npm dependencies, like the rest of bench-tool.
- The web app is plain HTML, CSS, and ES modules in `bench-tool/ui/`, no build step. The server serves the files of `ui/` at their own addresses (`/css/bench.css`, `/js/app.js`, `/js/pages/*.js`) with the MIME type of their extension, so the app must use absolute asset URLs. `/` and every `/p/<id>/...` path get `ui/index.html` (with status 404 when the id is not listed); a small client router renders the screen. Any other path that names no file is a 404, the old unprefixed routes included.
- Files are the source of truth. The server keeps no database. It reads the project's folders on each request; the one cache is the list row of each `summary.json`, kept while the file's mtime and size stay the same and dropped when it is gone, so a repeat results list reads only the folder entries. The catalog has a short in-memory cache per root, invalidated by mtime and by bench.yaml's settings.
- Runs started from the UI are ordinary `bench run` child processes, detached, in the project's root with `BENCH_ROOT` set to it, so they survive a UI restart. Live progress comes from the files they write (`summary.json`, each `run.json`), polled.

## Client routes

| Route | Screen (mockup file) |
|---|---|
| `/` | Projects |
| `/p/<id>/` | Home (`experiments.html`) |
| `/p/<id>/e/<experiment>/<timestamp>` | Experiment run (`experiment.html`); `#criteria` anchor |
| `/p/<id>/compare?runs=<exp>/<ts>,<exp>/<ts>[,...]` | Compare 2–4 runs (`compare.html`); without `runs`, a picker |
| `/p/<id>/e/<experiment>/<timestamp>/r/<run key>` | Single run (`run.html`); run key as in summary.json, e.g. `coding__easy__csv-import-bug/qwen/r1` |
| `/p/<id>/b/<area>/<level>/<benchmark>` | Benchmark (`benchmark.html`); `#criteria` anchor |
| `/p/<id>/run` and `/p/<id>/run?file=experiments/<name>.yaml` | Run / edit (`runner.html`, `runner-editor.html` states) |

Matrix cells and drill-down links go to the single run. Where a cell holds several runs (repeats), link to the first and show the others in the run page's header as `r1 r2 …` switches.

## Security

- Bind `127.0.0.1` by default. Reject requests whose `Host` name is not `localhost`, `127.0.0.1`, or `[::1]` (blocks DNS rebinding). Any port is accepted, because port forwarders such as Tern and Herdr shift a taken local port.
- Every non-GET request needs the header `X-Bench: 1` (blocks cross-site form posts). No login: do not expose the port.
- Every path parameter is resolved and checked to stay inside its root (`<results>/`, `<experiments>/`, the benchmark folder). No symlink escapes.
- The server never returns anything from the scratch work folders, the agent prompt text (`agent_prompt`), or env values of subjects; env keys only.

## Endpoints

All responses are JSON unless noted; errors are `{ "error": string }` with 4xx/5xx. Types refer to `src/types.ts` and `src/results.ts`.

### Projects (machine-wide)

```ts
GET  /api/health           → { ok: true; service: "bench-ui"; version: string }
GET  /api/projects         → { config: string /* projects.json */; projects: ProjectSummary[] }
POST /api/projects/preview { path: string; name?: string } → AddPlan
POST /api/projects/add     { path: string; name?: string; create?: boolean } → { project: Project; added: boolean; created: boolean; files: string[] }
POST /api/projects/remove  { id: string } → { removed: Project }

interface Project { id: string; name: string; path: string }  // path: the real root folder, with bench.yaml
type ProjectSummary =
  | Project & { status: "ok"; problem: null;
      benchmarks: number; experiments: number;
      latest_run: { ref: string; timestamp: string; best_subject: string | null; score: number | null } | null; // the newest experiment run, any status
      live_runs: number;                                                  // experiment runs running now
      last_30_days: { experiment_runs: number; runs: number; cost_usd: number | null } } // started in the last 30 days; cost: subjects + judges
  | Project & { status: "missing" | "invalid"; problem: string };       // nothing else
interface AddPlan {
  input: string;              // the path as sent
  path: string;               // absolute, ~ expanded
  root: string | null;        // the root found at or above path (bench.yaml there, or in its benchmarks/ child)
  listed: Project | null;     // that root is already listed: add returns it
  name: string;               // the name sent, else the listed name, else bench.yaml's, else init's default
  id: string;                 // the id add would give
  create: boolean;            // no root: add with create: true runs init
  init_dir: string | null;    // where init would write: path when it is missing, empty, or named benchmarks; else path/benchmarks
  files: string[];            // what init would create there, relative to init_dir
  problems: string[];         // guard failures; add refuses with 400 { error, problems } while there are any
}
```

The guards, the same as `bench projects add`: the path is absolute after `~` expansion, exists (for init: its parent exists), is inside the home folder after realpath, and neither lies inside nor contains another listed project. Add without `create: true` where there is no root is a 400. Remove never deletes files; an unknown id is a 404 `{ error, ids }`.

### One project's endpoints

Every endpoint below is served under `/api/p/<id>/` for that project's root: `GET /api/p/<id>/results`, `POST /api/p/<id>/launch`, and so on; the paths below leave out the prefix. An unknown id is a 404 `{ error, ids }`; a project whose status is not ok is a 409 `{ error, status, problem }`. The unprefixed addresses are gone (404).

### Root

`GET /api/root` → `{ name: string; path: string; results: string; experiments: string; readme: { title: string; sections: { heading: string; html: string }[] } | null }`. `name` is `bench.yaml`'s name (default: the folder name). `path` is the absolute root folder. `results` and `experiments` are folder names inside it. `readme` is the root's README.md split and rendered like a benchmark's, or null without one.

### Results

`GET /api/results` → `ResultRow[]`, newest first (served from the list-row cache):

```ts
interface ResultRow {
  ref: string;                 // "<experiment>/<timestamp>"
  experiment: string;
  timestamp: string;
  status: "running" | "done" | "cancelled" | "interrupted"; // interrupted: summary says running but its pid is gone
  started_at: string; finished_at: string | null; wall_ms: number | null;
  counts: Partial<Record<RunStatus, number>>;
  runs: number; benchmarks: number; repeats: number;
  mean: number | null;         // mean of the subjects' scores
  cost_usd: number | null;         // total spend: subject_cost_usd + judge_cost_usd
  subject_cost_usd: number | null; // sum of the runs' cost_usd (the subjects, role players included)
  judge_cost_usd: number | null;   // sum of judges[].cost_usd over the runs, from run.json
  subjects: (Mean & { label: string;
    cost_usd: number | null;       // the subject's own spend, without judging
    judge_cost_usd: number | null; // the judges' spend on this subject's runs
  })[];
  subject_info: Record<string, PublicSubject>; // as in RunReport
  prev: string | null;         // ref of the previous run of the same experiment
  retryable: boolean;          // not running, and some run is not done: Retry applies
  rerun_of: string | null;     // the experiment run this one reruns
  retries: number;             // how many retries this experiment run has had
}
```

`GET /api/results/<exp>/<ts>` → `RunReport`: everything one experiment-run page needs, computed on the server.

```ts
interface RunReport extends Summary {          // Summary from results.ts (rubrics: benchmark id → { id, name, weight, description }[]), plus:
  rerun_of: string | null;                     // the experiment run this one reruns
  retries: { at: string; kept: number; rejudged: number; rerun: number; dropped: number; edited: boolean }[]; // each retry, oldest first; [] without one
  retryable: boolean;                          // as in ResultRow
  status: ResultRow["status"];                 // "interrupted" when summary.json says running but its pid is gone
  ref: string; prev: string | null; wall_ms: number | null;
  cost_usd: number | null; subject_cost_usd: number | null; judge_cost_usd: number | null; // as in ResultRow
  live: boolean; pid: number | null;
  subject_info: Record<string, PublicSubject>;  // label → subject, for tooltips; role players (e.g. a reviewer) included
  judges: { label: string; harness: Harness; model: string | null }[];
  levels: Record<string, string>;               // benchmark id → level (also area)
  areas: Record<string, string>;
  scoring: Scoring | null;                      // { checks, judge } weights shared by every test; null when tests differ
  run_cost: Record<string, number | null>;      // run key → cost_usd of the subject (what a point costs it), without judging
  run_judge_cost: Record<string, number | null>; // run key → the judges' spend on that run
  run_tokens: Record<string, { input: number | null; output: number | null }>; // run key → tokens, from run.json
  run_finished: Record<string, string | null>;  // run key → finished_at, from run.json
  judge_scores: Record<string, Record<string, number | null>>; // run key → judge label → judge score 0–100
  criteria: CriterionCell[];                    // criterion × subject over the whole run (all benchmarks)
  criteria_by_benchmark: (CriterionCell & { benchmark: string })[];
  credits: number | null;                       // Kiro credits, subjects and judges; null when none reported any
  problems: { kind: string /* judge_failed | rate_limited | model-unreachable | failed | timeout | cancelled */; count: number; message: string; sample_keys: string[] /* up to 3 */; action: "retry" | "edit-retry" }[];
  usage: { subjects: Record<string, Usage>; judges: Record<string, Usage>; models: { harness: Harness; model: string | null; role: "subject" | "judge"; runs: number; usage: Usage }[] };
}
interface Usage {                               // null = the harness does not report it (never 0 for "unknown")
  input_tokens: number | null; output_tokens: number | null; cache_read_tokens: number | null; cache_write_tokens: number | null;
  cost_usd: number | null; credits: number | null; peak_context_tokens: number | null;
}
interface PublicSubject {                       // a Subject without agent_prompt/agent_args and without env values
  label: string; harness: Harness; model: string | null;
  agent: { name: string; source: string | null; sha256: string | null; applied: string[] } | null;
  thinking: string | null; args: string[]; command: string[] | null;
  env: string[];                                // env keys only
}
interface CriterionCell {
  criterion: string; name: string; weight: number; subject: string;
  mean: number | null;      // 1–5, mean over runs and judges
  spread: number | null;    // max − min over the per-run means and per-judge scores that went into mean
  judges: Record<string, number | null>; // judge label → that judge's mean 1–5 for this cell
  runs: string[];           // run keys in the cell
}
```

`spread` is null when fewer than two values went into `mean`. Criterion matrices pool rubric lines by criterion id across benchmarks; weight is the mean weight. Include `bench`'s summary means unchanged.

Means (`subjects[]`, `benchmarks[]`, `cells[]`, and `ResultRow.subjects[]`): a `judge_failed` run (the subject and checks finished, every judge failed) has no score and is left out of `score`, `judge` and `spread`, but its checks score counts in `checks`. Failed runs with a score count in `score` as before, but only next to a done run with a score: a subject, benchmark or cell without one has `score: null` and `scored: 0`, so failed runs alone never make it best. The server computes the means again from the runs on every read, and derives `judge_failed` for older runs from their judges.

`problems` groups the runs that did not end done by kind and normalized message. `judge_failed` carries the failed judge's own error line, such as `Bedrock HTTP 403: …`, when its transcript is still there. A failed run counts as `rate_limited` when it waited out its rate limits, or (for older runs) when its transcript or stderr names one. Actions: `judge_failed` and `model-unreachable` take `edit-retry`; everything else takes `retry`.

`description` is the rubric line's `Measures:` sentence (see "rubric.md" in the repo README), or null when the line has none. It is on every rubric line the API returns: `RunReport.rubrics[benchmark][]`, the benchmark detail's `rubric[]`, and the run detail's `judge_details[].criteria[]`. `bench run` writes it into summary.json's `rubrics`. For a summary.json written before that, the server fills it from the current catalog when the benchmark and the criterion id still exist, else null. `CriterionCell` carries no description, since it pools lines across benchmarks: the web app builds a pooled cell's hover from `rubrics` (one text if every benchmark has the same one; otherwise up to 3 `benchmark: text` lines, then "+n more").

`GET /api/results/<exp>/<ts>/runs/<run key>` → `RunRecord` (from `run.json`, with `subject_info` made public as above) plus:

```ts
{ files: { name: string; bytes: number }[];   // prompt.md, transcript.md, diff.patch, diff.stat, final.md, checks/*.log, judges/*.json, artifacts/**, steps/**
  judge_details: { label: string; harness: Harness; model: string | null; score: number | null;
                   summary: string; criteria: { id: string; name: string; weight: number; description: string | null; score: number | null; rationale: string }[] }[];
  cell_mean: number | null;                    // mean score of the same benchmark × subject in this experiment run
  siblings: string[];                          // run keys of the other repeats of this benchmark × subject
  scoring: Scoring | null;                     // { checks, judge } weights of this run's test
}
```

`GET /api/results/<exp>/<ts>/file?key=<run key>&name=<relative path>` → the file as `text/plain; charset=utf-8` (cap 2 MB, then truncated with a marker). Only files under that run's folder.

`GET /api/results/<exp>/<ts>/editable` → `{ text: string; selectors: Selectors /* every key */; include_disabled: boolean; parallel: number; source: string | null }`: the experiment run's `experiment.yaml` snapshot as an experiment document to edit, for Edit and retry and Edit and rerun ([retry-rerun.md](retry-rerun.md)). The tests that ran, with their subjects written out; a setting that every test has goes to `defaults` with its most common value, and a common `repeats` to the top. `source`, `selection`, and the computed `timeout_sec` are left out; the selection comes back as `selectors` and `include_disabled`. `source` is `<experiments>/x.yaml` while the file it ran from is still in the experiments folder, else null. Parsing `text` gives the same runs with the same plan hashes as the snapshot, so a retry of it unedited keeps every done run.

### Standings

`GET /api/standings?window=30d|90d|all` (default `all`; anything else is 400) → the Experiments page's standings, as defined in [standings.md](standings.md):

```ts
interface Standings {
  window: "30d" | "90d" | "all";
  stats: {
    experiment_runs: number; live: number; agent_runs: number;   // every experiment run in the window, live ones included
    spend: { subjects: number | null; judges: number | null };
    live_now: { ref: string; finished: number; total: number } | null; // the newest live experiment run
    best_model: Rival | null; worst_model: Rival | null;          // worst is null with fewer than two ranked rows
    best_harness: Rival | null; worst_harness: Rival | null;
    harness_note: string | null;                                  // why there is no best harness, e.g. "only omp has run"
  };
  models: (Row & { setups: string[] /* keys in setups[] */ })[];
  harnesses: (Row & { effect: number | null; models: number })[]; // only harnesses with a same-model pair
  setups: (Row & { harness: Harness; model: string | null; agent: string /* "base" */; thinking: string /* "default" */; labels: string[] })[];
  met: Record<string, Record<string, { w: number; l: number; t: number }>>; // model × model, from the first's side; only pairs that met
  season: { models: SeasonLine[]; harnesses: SeasonLine[]; setups: SeasonLine[] };   // in row order
  benchmarks: { id: string; area: string; level: string | null; name: string }[];    // every benchmark of the project
  min_benchmarks: number;                                          // max(2, ceil(min_share × benchmarks))
  min_share: number;
}
interface Rival { key: string; name: string; win_rate: number | null; w: number; l: number; t: number; mean: number | null; provisional: boolean }
interface Row {
  key: string; name: string; raw_ids: string[];
  rank: number | null; provisional: boolean; unranked_reason: string | null; // e.g. "ran 4 of 10, needs 5", "all 30 failed"
  win_rate: number | null /* 0–1 */; w: number; l: number; t: number; comparisons: number;
  mean: number | null;      // over benchmarks, each once
  benchmarks: number;       // benchmarks with a scored head-to-head (what the minimum counts)
  runs: number;             // finished experiment runs with a score
  group: number | null;     // connected group of the comparison graph, 0 holding the top row; null without comparisons
  per_benchmark: Record<string, { score: number; runs: number; w: number; l: number; t: number }>;
  experiment_runs: { ref: string; at: string; score: number | null; runs: number }[]; // newest first
}
interface SeasonLine { key: string; points: { ref: string; at: string /* start ISO */; mean: number }[] } // oldest first; no single-subject runs
```

Rows come ranked first (win rate, then mean, then comparisons), then unranked. Only finished experiment runs (any status but running) count toward rows, met and season, while the stats count every experiment run in the window, by start time. A subject that ran no run in a finished experiment run of the window has no row. `command` subjects are left out. The answer is cached per window, keyed by every summary.json's mtime and size, each experiment run's status, the benchmark list and `min_share`.

`min_share` is `standings.min_share` in bench.yaml (above 0, at most 1; default 0.5). `GET /api/settings` (one project's) adds `standings_min_share` (the value that applies), `standings_min_share_set` (bench.yaml has the key) and `benchmarks` (the project's count). `POST /api/settings` takes `{ standings_min_share: 0 < x ≤ 1 }` or `{ reset_standings: true }`, alone or with the retention keys, and writes bench.yaml in place like the retention.

### Live

`GET /api/live` → `{ runs: LiveRun[] }`: every run (queued, active, and finished, for the dot grid) of every experiment run whose status is running:

```ts
interface LiveRun {
  ref: string; key: string; benchmark: string; subject: string; repeat: number;
  status: RunStatus;           // queued, running, done, …; a run being judged is "running" with step "judge"
  step: string | null;         // current step role / "checks" / "judge"; null while queued, in setup, or finished
  started_at: string | null;   // the run's start
  elapsed_ms: number | null;   // active: time in the current step (in setup: since started_at); finished: the run's whole time
  timeout_ms: number | null;   // the current step's limit: the subject's timeout, the checks' summed timeouts, or the judge's
  last_line: string | null;    // last non-empty line of the live transcript, ≤ 200 chars
}
```

The web app polls `/api/live` every 2 s while a live view is on screen, and the open experiment run every 5 s while it is running.

### Catalog

`GET /api/benchmarks` → `{ benchmarks: BenchmarkRow[]; errors: CatalogError[] }`, with `BenchmarkRow = { id, area, level, title, tags, timeout_sec, steps: {role}[], summary: string /* first sentence of "What it measures" */ }`.

`GET /api/benchmarks/<area>/<level>/<id>` →

```ts
{ id, area, level, title, tags, timeout_sec, workspace, setup, outputs, steps, checks, sandbox_image, validate,
  rubric: Criterion[];                         // { id, name, weight, description: string | null, guide }; the guide keeps the Measures line
  readme: { title: string; sections: { heading: string; html: string }[] }; // README.md split on ##, rendered by the server's markdown renderer
  prompts: { file: string; text: string }[];
  judge_notes: string | null;
  history: { ref: string; timestamp: string; subjects: { label: string; score: number | null; checks: number | null; judge: number | null; runs: string[] }[] }[]; // every result run that ran this benchmark, oldest first
  criteria: CriterionCell[];                   // this benchmark × subject, over the latest finished (done or cancelled) result run that judged it; else the latest finished one, then the latest that judged it, then the latest that ran it
  check_pass_rate: Record<string, number | null>; // check id → share of runs that passed it, over history
}
```

The markdown renderer is small and safe: headings, paragraphs, lists, bold/italic, inline code, fenced code, links (http/https and relative only). All other HTML is escaped.

### Harnesses (for the editor dropdowns)

`GET /api/harnesses`, `GET /api/models/<harness>`, `GET /api/agents/<harness>` → the `src/discover.ts` results as they are (`HarnessInfo[]`, `ModelList`, `AgentEntry[]`).

### Experiments

`GET /api/experiments` → `{ file: string /* <experiments>/x.yaml */; name: string | null; description: string | null; tests: number; mtime: string; last_run: string | null; problems: number /* errors */; warnings: number }[]`.

`GET /api/experiments/file?path=<experiments>/x.yaml` → `{ path, text }`. Every experiment `path` in the API starts with the root's experiments folder name, as `GET /api/root` gives it.

`POST /api/experiments/validate` body `{ text: string; selectors?: Selectors; include_disabled?: boolean; parallel?: number; from?: { ref: string /* <exp>/<ts> */; mode: "retry" | "rerun" } }` →

```ts
{ doc: object | null;          // the raw YAML document as plain JSON, for the sheet view: what the file says, not the resolved values
  experiment: object | null;   // resolved (defaults applied), for showing inherited values
  problems: Problem[];
  errors: number;              // problems with severity "error"; any error blocks a launch
  warnings: number;            // problems with severity "warning"; they never block
  revision: string;            // hash of (text, selectors, include_disabled, parallel, from); pass it to POST /api/launch
  plan: { runs: number; per_test: { index: number; benchmark: string; enabled: boolean; runs: number }[];  // the runs these selectors and include_disabled select
          kept: number; rejudged: number; again: number; dropped: number; total: number } | null;    // what launch would do; without from or for a rerun: again = total = runs
  estimate: { cost_usd: number | null;         // subject_cost_usd + judge_cost_usd
              subject_cost_usd: number | null; // the subjects' spend; null when no past run reported one
              judge_cost_usd: number | null;   // the judges' spend on those runs; null when no past run reported one
              wall_ms: number | null; basis: number } | null; // over plan's runs, at the body's parallel (else the file's); basis = how many past runs it used
}
interface Selectors { area?: string[]; level?: string[]; test?: string[]; subject?: string[]; tag?: string[] }
interface Problem {
  path: string;                // like "tests[2].benchmark", "defaults.subjects[0].model"
  message: string;
  line: number | null;         // 1-based in text
  severity: "error" | "warning";
  code: string;                // stable; see below
}
```

The server is the only authority on whether an experiment can run: `bench check`, `bench run`, validate, and launch all call the same `validateExperiment` (src/experiment.ts). `line` comes from a locator that walks the YAML text by indentation and key names; when a path cannot be found, `line` is null. An unknown key's `path` is the key's own path (`paralel`, `defaults.sandboxx`); invalid YAML has path `""`. A path under `tests[i]` whose value the test inherits from `defaults` gets the line of the `defaults` value. A subject that several tests inherit from `defaults` is reported once.

| code | severity | when |
|---|---|---|
| `bad-yaml` | error | the text is not a YAML mapping |
| `unknown-key` | error | a key the file format does not have |
| `invalid` | error | any other bad value: type, range, id format, missing field |
| `unknown-harness` | error | `harness` is not omp, claude, codex, kiro, or command |
| `unknown-benchmark` / `invalid-benchmark` | error | no such benchmark / the benchmark folder has problems |
| `unknown-model` | error | omp or kiro does not list the model (`bench models`); a warning when that listing fails. claude and codex accept models bench does not list, so they are not checked |
| `bad-thinking` | error | the model does not offer that thinking level (claude and codex: the harness's levels; omp also accepts `off`) |
| `unknown-agent` | error | the agent is not installed for its harness (`bench agents`), or the agent file cannot be read |
| `role-mismatch` | error | a later role of the benchmark has no subject, or `roles` names an unknown role or the first step's role |
| `unknown-label` | error | `roles` names a `{ label }` that is not a subject of the test |
| `duplicate-label` | error | two subjects, judges, or role players of one test share a label, or two tests run one benchmark with one label |
| `no-subjects` | error | a test without subjects |
| `scoring-zero` | error | `scoring` weights sum to 0 |
| `docker-harness` | error | `sandbox: docker` or `judge_sandbox: docker` with a harness Docker cannot run |
| `no-runs` | error | the selectors and include_disabled select no run |
| `from-running` | error | retry: that experiment run's `bench run` is still alive |
| `from-renamed` | error | retry: the edit changed `name`; the results folder belongs to the name |
| `nothing-to-retry` | error | retry: every run is done and unchanged (again + rejudged = 0) |
| `docker-down` | error | a selected run needs Docker and `docker info` fails |
| `image-missing` | error | a selected run's sandbox image is not on this machine |
| `harness-missing` | error | a selected run's harness CLI is not on PATH |
| `model-unreachable-in-sandbox` | error | the Docker probe: the harness in the sandbox image cannot reach the model |
| `model-unreachable` | error | the pre-flight model check: one tiny call ("Reply with exactly: ok", 60 s) to the model failed; the message carries the harness's error |
| `no-judges` | warning | the benchmark has a rubric but the test has no judges |
| `judge-on-host` | warning | judges run on this machine, so they are not blind to the results folder |

Model, thinking, and agent problems are errors for a player in a test that would run and warnings for one that plays only in tests that would not (disabled or not selected). The environment checks (Docker, images, harness CLIs, probes) cover the selected runs only.

`POST /api/experiments/probe` takes the validate body and returns `{ results: { harness, model, ok, message, cached }[]; problems; errors; warnings }`. It runs the pre-flight model check ("Check models"): one call per distinct (harness, model) among the selected subjects and judges, skipping `command` players and harnesses missing from PATH. The check runs only when the validation has no other errors (otherwise `results` is `[]`). A reachable model is cached for 10 minutes, in the cache folder shared with `bench run`. A failure is never cached, so a fix shows at the next check. Validate never runs this check.

`POST /api/experiments/render` body `{ doc: object }` → `{ text: string }`: YAML from the sheet's document. Key order: name, description, parallel, repeats, defaults (subjects, judges, then the rest), tests. Flow style `{ … }` for subjects and judges that fit in 100 columns. Comments in the previous text are not kept; the sheet says so.

`PUT /api/experiments/file` body `{ path: "experiments/x.yaml", text, create?: boolean }` → `{ path }`. Refuses text that is not valid YAML; saves text with problems (the sheet shows them). `create: true` refuses to overwrite.

### Launch

`POST /api/launch` body `{ path?: "<experiments>/x.yaml"; text?: string; save?: boolean; from?: { ref, mode }; revision: string; selectors?: Selectors; parallel?: number; include_disabled?: boolean }` → `{ ref, pid }`. Exactly one of `path` (a saved file) and `text` (an unsaved edit). Starts `bench run` detached, in the root with `BENCH_ROOT` set to it, with stdout/stderr to `<results>/<exp>/<ts>/bench.log`. The run writes its `pid` into `summary.json`.

- `text`: written to `<results>/<exp>/.launch-<id>.yaml` for `bench run`, which parses it as the snapshot's source (`--source`), so relative agent paths resolve as before and the new snapshot still names the original file. The temporary file is removed once `bench run` has taken over. With `save: true` (only with `text` and `from`), the text is first saved over that source; refused when `editable` would give `source: null`.
- `from: { mode: "retry" }`: `bench run --resume`, in the same folder; `ref` is that experiment run. The answer comes once its summary names the new pid; the earlier `bench.log` moves to `retries/<n>/bench.log`.
- `from: { mode: "rerun" }`: `bench run --rerun`, a new folder whose summary has `rerun_of`.

The gate: the server reads the saved file (or takes the text), validates it again with the body's selectors, options, and from, and computes their revision. It refuses with 409 `{ error, stale, revision, problems, errors, warnings }` (`revision` is the fresh one, `problems` the fresh validation's) when:

- `revision` is missing, or differs from the fresh one (`stale: true`): the file, the selectors, or the options changed since the client validated. Save, validate the saved text with the same inputs, then launch with that revision.
- the fresh validation has errors (`stale: false`), even when the revision matches. With a matching revision this validation includes the pre-flight model check, so an unreachable model refuses the launch with `model-unreachable` problems. The started `bench run` gets `--no-preflight`, since the server just checked.

Warnings never block. The client never decides on its own that a launch is allowed; `bench run` re-validates as well.

`POST /api/launch/cancel` body `{ ref }` → `{ ok: true }`: SIGINT to the run's pid (the CLI already cancels cleanly on SIGINT).

## Files

```
src/ui/server.ts      Bun.serve, routing, security checks, static files
src/ui/api.ts         the endpoint handlers, using results.ts, catalog.ts, experiment.ts, discover.ts
src/ui/logs-api.ts    log endpoints (logs-usage.md): experiment rows, run log, deletes, retention, settings
src/ui/report.ts      RunReport, criterion cells, benchmark history, estimates
src/ui/yaml.ts        YAML writer for the sheet, and the path → line locator
src/ui/markdown.ts    the safe markdown renderer
ui/index.html         the shell: masthead, <main>, tooltip element
ui/css/bench.css      the Broadsheet styles, from final-mockups
ui/js/app.js          router, page lifecycle, polling
ui/js/api.js          fetch wrappers (X-Bench on writes)
ui/js/tooltip.js      the shared tooltip (data-tip)
ui/js/charts.js       SVG figures: bars with prev ticks, dot plot, matrix (sequential and diverging), scatter, slope, dumbbell, small multiples, dot pairs, score anatomy, dot grid
ui/js/format.js       numbers, dates, durations, subject colours
ui/js/pages/*.js      home, experiment, compare, run, benchmark, runner
```

Subject colours: a stable palette in the Broadsheet ink colours, assigned by subject label in first-seen order across the page, so a subject keeps its colour on one screen and across compared runs.
