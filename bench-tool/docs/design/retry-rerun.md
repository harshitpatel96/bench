# Retry and rerun

Four actions on an experiment run, each in the UI and the CLI.

| Action | Shown when | Where results go | Runs it does |
|---|---|---|---|
| Retry | the experiment run is not running and has a run that is not `done` (failed, timeout, cancelled, queued, never started) | the same folder | only the runs that are not `done` |
| Edit and retry | same as Retry | the same folder | runs that are not `done`, plus runs whose plan the edit changed |
| Rerun | the experiment run is not running | a new folder | every run, with the same configuration and selection |
| Edit and rerun | same as Rerun | a new folder | every run of the edited configuration |

A failed or cancelled experiment run shows Retry and Edit and retry first, then Rerun. A fully
`done` one shows Rerun and Edit and rerun.

## Source of truth

The experiment run's `experiment.yaml` snapshot (defaults resolved, plus `source` and
`selection`) is what Retry and Rerun repeat, not the current file in `experiments/`, which may
have changed since. For editing, the server turns the snapshot back into an editable experiment
document: `source` and `selection` are dropped from the document and the selection becomes the
run's selectors. The editor then works exactly as on a normal file: same sheet, same YAML view,
same check and gate.

## Retry, in the same folder

`bench run --resume <ref>` (snapshot as is) or `bench run <file.yaml> --resume <ref>` (edited).

- Each run's plan is its resolved configuration: benchmark, repeat, subject (harness, model,
  thinking, agent, label), roles, judges, scoring, sandbox, image, timeout, retries, env. A
  `plan_hash` of it is stored in `run.json` from now on. Runs written before it get their hash
  computed from the old snapshot.
- Kept: runs that are `done` and whose plan hash is unchanged.
- Re-judged only: runs whose subject steps all finished but judging failed, with an unchanged
  plan. The subject is not run again.
- Run again: everything else, including runs added by the edit. Runs removed by the edit are
  dropped from the summary.
- A run that is run again or re-judged has its previous folder moved to
  `retries/<n>/<run key>/` inside the experiment run, where reports never look.
- `experiment.yaml` becomes the edited snapshot. `summary.json` gets
  `retries: [{ at, kept, rejudged, rerun, dropped, edited }]` and is recomputed from all runs.
- Refused with an error when the experiment run is still going (its pid is alive).

## Rerun, in a new folder

`bench run --rerun <ref>` (snapshot as is). Edit and rerun launches the edited document like any
experiment. The new summary records `rerun_of: <ref>`, and its page links to Compare with the
original.

## UI

- Experiment run page: the actions next to the title, plus Retry on a cancelled or failed row of
  the project's run list, and in the Live panel once a run ends cancelled or failed.
- Retry and Rerun ask for confirmation, showing the plan: "Retry ergo-vs-glm 12 Dec: 60 runs
  again, 0 re-judged, 40 kept" or "Rerun: 100 runs in a new folder". Then they launch and go to
  the live page.
- Edit and retry, Edit and rerun open `/p/<id>/run?from=<ref>&mode=retry|rerun`. The header
  names the experiment run being retried or rerun; the stat strip and the Run button show the
  plan from the server's check ("Retry: 12 again · 3 re-judged · 85 kept"). A checkbox "Also
  save these edits to experiments/<file>" is off by default.
- The run gate stays: launch needs the revision of a fresh check, and the check of a retry also
  computes the kept, re-judged and again counts.

## API

| Endpoint | Body | Result |
|---|---|---|
| `GET /api/p/<id>/results/<ref>/editable` | | `{ text, selectors, include_disabled, parallel, source }` |
| `POST /api/p/<id>/experiments/validate` | adds `from: { ref, mode }` | `plan` gains `{ kept, rejudged, again, dropped, total }` |
| `POST /api/p/<id>/launch` | adds `from: { ref, mode }`, `text` instead of `path` when the edit is not saved, and `save: true` to also save it to the source | `{ ref, pid }`; for a retry, `ref` is the same experiment run |
| `GET /api/p/<id>/results`, `.../results/<ref>` | | rows and reports gain `retryable`, `rerun_of`, and `retries` |

Full shapes and error codes: [ui-api.md](ui-api.md).

## As built

Refinements found while building it:

- **The plan hash leaves out where the judges run** (`judge_sandbox`). Its default depends on whether Docker is up, so a retry after Docker went down would otherwise run everything again. An agent counts by name and prompt hash, so an edited agent file makes its runs run again.
- **Re-judging needs the work folder.** bench keeps it (under `$BENCH_WORK`); a run whose work folder is gone runs again instead. Re-judging also needs the checks to have finished, not only the subject steps. The run keeps its steps, checks, diff, and outputs; its `run.json` gets new judges and scores, and its folder is copied back from `retries/<n>/` without `judges/`.
- **Dropped runs move too:** their folders go to `retries/<n>/` like the others, so `runs/` holds only the runs in the summary. The earlier `bench.log` of a retry launched from the UI goes to `retries/<n>/bench.log`.
- **Errors of a retry check:** `from-running` (the `bench run` is alive), `from-renamed` (the edit changed `name`; the folder belongs to it), and `nothing-to-retry` (again + rejudged = 0).
- **The editable document:** a setting that every test has goes to `defaults` with its most common value, and a common `repeats` to the top. Parsing it gives the same plan hashes as the snapshot, so Retry is the editable text launched unedited.
- **`bench run --source <file>`:** an unsaved edit is written to `<results>/<exp>/.launch-<id>.yaml` and parsed as if it were at the source path. Relative agent paths then resolve as before, and the snapshot still names the original file. The temporary file is removed once `bench run` has taken over.
- **Edit and rerun** also records `rerun_of`: the UI launches it with `from: { mode: "rerun" }`, which becomes `bench run <file> --rerun <ref>`.
