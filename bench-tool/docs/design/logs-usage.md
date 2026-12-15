# Run logs, retention, usage, and failure handling

Approved mockups: `docs/design/mockups/f-logs/` (see its README). Owner decisions below override
the mockups where they differ.

## Owner decisions

1. **Retention:** one global setting on the Settings page (default 7 days). An optional
   per-project override lives on a separate project-level settings page, never on the global
   page. That page says plainly that the override is optional and starts at the default of 7 days.
   An empty value (keep forever) is allowed but shows a warning that storage will keep growing,
   with the project's current log size.
2. **Work folders count as logs:** retention deletes them too.
3. **No deleting single runs.** Deleting a run would change its experiment run's scores. Users can:
   - delete the **logs** of selected runs, of a whole experiment run, or of several experiment
     runs (scores, checks, diffs and final answers stay; scores never change);
   - delete **whole experiment runs** (the folder) from the Experiment page, one or several.
   The Runs table on the experiment run page offers "Delete logs" for selected runs, never "Delete".
4. **A run whose judges all failed** has status `judge_failed` and a blank score. It is left out of
   means, best and spread. Its checks score is still shown and labelled as checks.
5. **Built together with this:** Kiro credits, waiting and retrying on rate limits, the
   `judge_failed` status, a pre-flight model check, and per-model token usage.

## What counts as logs

Logs are deleted by retention or by the user:
- `raw.jsonl`, `transcript.md` and `stderr.log` of each run and each step;
- the same three files of each judge under `judges/<label>/`;
- `bench.log`;
- the run's work folder (`run.json` `work_dir`, under `$BENCH_WORK` or `~/.local/share/bench-work`);
- `retries/`.

Always kept: `run.json`, `summary.json`, `experiment.yaml`, `prompt.md`, `final.md`,
`diff.patch`, `diff.stat`, `checks/` results, and judges' `final.md` and verdict JSON.

`run.json` gets `logs_deleted: { at, by: "retention" | "user" }`. `summary.json` gets the same when
every run's logs are gone. A retry of a run without logs runs it again, because a re-judge needs
the work folder.

## Settings

- **Global:** `<config dir>/settings.json` (beside `projects.json`), holding
  `{ "log_retention_days": 7 }`. `null` means keep forever.
- **Per project:** `logs: { retention_days: N | null }` in the project's `bench.yaml`. When the key
  is absent the global value applies. The UI writes only that key and keeps the rest of the file
  as it is, comments included.
- **Clock:** an experiment run's age is counted from its `finished_at`. Running experiment runs
  are never touched.
- **Cleanup:** runs when the service starts and then hourly, for listed projects.
  `bench logs clean [--dry-run]` does the same for the current root. "Clean up now" in the UI
  shows the dry-run preview (experiment runs and bytes) before deleting.

## Run log

- One normalized event list per run, built from each harness's raw stream: `omp` (JSON events),
  `claude` (stream-json), `codex` (JSON) and `kiro` (stream-json). It falls back to
  `transcript.md`, and for `command` subjects to stdout.
- **Event:** `{ step, role, turn, at_ms, kind, ... }`, where `kind` is one of `prompt`,
  `message`, `thinking`, `tool_call` (name, args, result, is_error, ms), `error` (message,
  retrying), `usage` or `end`.
- **Judges** get the same event list, in their own lane.
- **Live:** while a run is going, the API serves the events after a byte offset, so the page polls
  for new events only and follows the end.

## Usage per model

Per turn where the harness reports it, then summed per run, per subject, per model and for judges:

| Field | omp | claude | codex | kiro |
|---|---|---|---|---|
| input tokens | usage.input | usage.input_tokens | input_tokens | n/a |
| output tokens | usage.output | usage.output_tokens | output_tokens (+ reasoning) | n/a |
| cache read | usage.cacheRead | cache_read_input_tokens | cached_input_tokens | n/a |
| cache write | usage.cacheWrite | cache_creation_input_tokens | n/a | n/a |
| cost USD | usage.cost.total | total_cost_usd | n/a | n/a |
| credits | usage.credits.cost (Kiro models through omp) | n/a | n/a | from its stream |

- Missing values are `null`, not 0, and the UI shows "—" with a hover saying the harness does not
  report it.
- Cache hit rate = cache read / (input + cache read + cache write).
- Each assistant message is counted once (final usage events only, not partial updates).
- [Check] omp reports Kiro models with 0 tokens and a `contextTokens` field. If no real token
  count exists, show the peak context size as its own field, never as input tokens.

## Rate limits

- **Detecting them:** HTTP 429, `ThrottlingException`, `rate_limit_error` or "Too many requests"
  in a subject's or judge's error output.
- **What bench does:** waits and tries that attempt again: 30 s, 60 s, 120 s, 240 s, then 300 s,
  up to 5 times. These waits do not count against `retries`, and are recorded in `run.json`
  (`rate_limited: [{ at, waited_ms, message }]`).
- **If they keep coming:** after the last wait the run fails with
  "rate limited (5 waits)".

## Pre-flight model check

- **The call:** for each distinct `(harness, model)` among the selected subjects and judges, one
  tiny call ("Reply with exactly: ok", 60 s timeout).
- **Result:** a failure is a `model-unreachable` error carrying the harness's message (for
  example `Bedrock HTTP 403: The security token included in the request is invalid`). Results are
  cached for 10 minutes.
- **CLI:** `bench run` checks by default (`--no-preflight` skips it); `bench check --probe` runs it.
- **UI:** the run gate does NOT run it on every edit. The Execute rail has "Check models", and
  launch runs it on the server and refuses on failure.

## Problems banner

The experiment run report gets `problems: [{ kind, count, message, sample_keys, action }]`, with
runs grouped by kind and normalized error message. Actions:

| Kind | Action |
|---|---|
| `judge_failed` | `edit-retry` ("Fix the judge, then Edit and retry") |
| `rate_limited` or other subject failures | `retry` |
| `model-unreachable` | `edit-retry` |

## New screens and endpoints

| Address | Content |
|---|---|
| `/p/<id>/x/<experiment>` | Experiment page: its experiment runs by date. Select to delete whole experiment runs or their logs; a running one cannot be selected. |
| `/p/<id>/e/<exp>/<ts>` | Experiment run page, gaining the Runs table (filters, "Delete logs" for selected runs), the problems banner and usage figure. |
| `/p/<id>/e/<exp>/<ts>/r/<key>` | Run page with Log as its main tab (live while running, expired state once logs are deleted). |
| `/settings` | Global settings. |
| `/p/<id>/settings` | Project settings: the optional override. |

API, all under `/api/p/<id>/` except global settings:
- `GET experiments/<name>/runs` returns the Experiment page rows: ref, status, counts, best,
  cost, credits, logs_bytes, logs_until, logs_deleted.
- `GET results/<ref>/runs/<key>/log?after=<offset>` returns `{ events, offset, done }`, and the
  same for judges with `&judge=<label>`.
- `POST results/delete` with `{ refs }` deletes experiment runs.
- `POST logs/delete` with `{ refs }` or `{ ref, keys }` deletes logs.
- `GET logs/preview` and `POST logs/clean` are the dry run and the cleanup.
- `GET`/`POST settings` is the project override.
- `GET`/`POST /api/settings` is the global settings.
- `POST experiments/probe` runs the pre-flight check for a text and selection.

All writes keep the loopback-Host and X-Bench rules. Deletes refuse while the experiment run is
going.
