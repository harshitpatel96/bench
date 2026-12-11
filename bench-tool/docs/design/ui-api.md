# bench UI: architecture and API contract

The UI is the approved design in [final-mockups/](final-mockups/) (screens, navigation, interaction rules in its README), built for real over `experiment-runs/`, `experiments/`, and the benchmark catalog. This file is the contract between the server and the web pages.

## Shape

- `bench ui [--port 7420] [--host 127.0.0.1] [--open]` starts one Bun process: a JSON API under `/api/` and the static web app. Zero runtime npm dependencies, like the rest of bench-tool.
- The web app is plain HTML, CSS, and ES modules in `bench-tool/ui/`, no build step. The server serves the files of `ui/` at `/` (`/css/bench.css`, `/js/app.js`, `/js/pages/*.js`) with the MIME type of their extension, and `ui/index.html` for every other non-`/api/` path; a small client router renders the screen. A path with an extension that names no file is a 404.
- Files are the source of truth. The server keeps no database; it reads `experiment-runs/` on each request (summaries are small) and the catalog with a short in-memory cache invalidated by mtime.
- Runs started from the UI are ordinary `bench run` child processes, detached, so they survive a UI restart. Live progress comes from the files they write (`summary.json`, each `run.json`), polled.

## Client routes

| Route | Screen (mockup file) |
|---|---|
| `/` | Home (`experiments.html`) |
| `/e/<experiment>/<timestamp>` | Experiment run (`experiment.html`); `#criteria` anchor |
| `/compare?runs=<exp>/<ts>,<exp>/<ts>[,...]` | Compare 2–4 runs (`compare.html`); without `runs`, a picker |
| `/e/<experiment>/<timestamp>/r/<run key>` | Single run (`run.html`); run key as in summary.json, e.g. `coding__easy__csv-import-bug/qwen/r1` |
| `/b/<area>/<level>/<benchmark>` | Benchmark (`benchmark.html`); `#criteria` anchor |
| `/run` and `/run?file=experiments/<name>.yaml` | Run / edit (`runner.html`, `runner-editor.html` states) |

Matrix cells and drill-down links go to the single run. Where a cell holds several runs (repeats), link to the first and show the others in the run page's header as `r1 r2 …` switches.

## Security

- Bind `127.0.0.1` by default. Reject requests whose `Host` name is not `localhost`, `127.0.0.1`, or `[::1]` (blocks DNS rebinding). Any port is accepted, because port forwarders such as Tern and Herdr shift a taken local port.
- Every non-GET request needs the header `X-Bench: 1` (blocks cross-site form posts). No login: do not expose the port.
- Every path parameter is resolved and checked to stay inside its root (`experiment-runs/`, `experiments/`, the benchmark folder). No symlink escapes.
- The server never returns anything from the scratch work folders, the agent prompt text (`agent_prompt`), or env values of subjects; env keys only.

## Endpoints

All responses are JSON unless noted; errors are `{ "error": string }` with 4xx/5xx. Types refer to `src/types.ts` and `src/results.ts`.

### Results

`GET /api/results` → `ResultRow[]`, newest first:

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
}
```

`GET /api/results/<exp>/<ts>` → `RunReport`: everything one experiment-run page needs, computed on the server.

```ts
interface RunReport extends Summary {          // Summary from results.ts (rubrics: benchmark id → { id, name, weight, description }[]), plus:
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

`GET /api/experiments` → `{ file: string /* experiments/x.yaml */; name: string | null; description: string | null; tests: number; mtime: string; last_run: string | null; problems: number }[]`.

`GET /api/experiments/file?path=experiments/x.yaml` → `{ path, text }`.

`POST /api/experiments/validate` body `{ text: string }` →

```ts
{ doc: object | null;          // the raw YAML document as plain JSON, for the sheet view: what the file says, not the resolved values
  experiment: object | null;   // resolved (defaults applied), for showing inherited values
  problems: { path: string; message: string; line: number | null }[]; // path like "tests[2].benchmark", "defaults.subjects[0].model"; line is 1-based in text
  plan: { runs: number; per_test: { index: number; benchmark: string; enabled: boolean; runs: number }[] } | null;
  estimate: { cost_usd: number | null;         // subject_cost_usd + judge_cost_usd
              subject_cost_usd: number | null; // the subjects' spend; null when no past run reported one
              judge_cost_usd: number | null;   // the judges' spend on those runs; null when no past run reported one
              wall_ms: number | null; basis: number } | null; // from past runs of the same benchmark × subject label; basis = how many past runs it used
}
```

Problems include the catalog checks (unknown benchmark, sandbox not supported by a harness, Docker down for `sandbox: docker`, a harness CLI not on PATH). `line` comes from a locator that walks the YAML text by indentation and key names; when a path cannot be found, `line` is null. An unknown key's `path` is the key's own path (`paralel`, `defaults.sandboxx`); invalid YAML has path `""`. A path under `tests[i]` whose value the test inherits from `defaults` gets the line of the `defaults` value.

`POST /api/experiments/render` body `{ doc: object }` → `{ text: string }`: YAML from the sheet's document. Key order: name, description, parallel, repeats, defaults (subjects, judges, then the rest), tests. Flow style `{ … }` for subjects and judges that fit in 100 columns. Comments in the previous text are not kept; the sheet says so.

`PUT /api/experiments/file` body `{ path: "experiments/x.yaml", text, create?: boolean }` → `{ path }`. Refuses text that is not valid YAML; saves text with problems (the sheet shows them). `create: true` refuses to overwrite.

### Launch

`POST /api/launch` body `{ path: "experiments/x.yaml", selectors: { area?: string[]; level?: string[]; test?: string[]; subject?: string[]; tag?: string[] }, parallel?: number, include_disabled?: boolean }` → `{ ref, pid }`. Starts `bench run` detached with stdout/stderr to `experiment-runs/<exp>/<ts>/bench.log`. The run writes its `pid` into `summary.json`. Refuses when validation has problems: 422 with `{ error, problems }` (problems as in validate).

`POST /api/launch/cancel` body `{ ref }` → `{ ok: true }`: SIGINT to the run's pid (the CLI already cancels cleanly on SIGINT).

## Files

```
src/ui/server.ts      Bun.serve, routing, security checks, static files
src/ui/api.ts         the endpoint handlers, using results.ts, catalog.ts, experiment.ts, discover.ts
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
