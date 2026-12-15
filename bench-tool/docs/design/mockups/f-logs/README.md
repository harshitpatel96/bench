# bench UI — log management mockups

Static HTML mockups for log management screens, using real data from `ergo-vs-gpt-sol/20261214-185834` (60 runs, 6 failed from Kiro 429 throttling, 54 with judge failures from Bedrock 403).

## Screens

| File | Screen | Content, top to bottom |
|---|---|---|
| `experiment.html` | Experiment | stat strip (experiment runs, latest checks-only score per subject, spend, disk used by logs) · Fig: score per subject across dated runs (checks only) · "Experiment runs" table by date: date link, status, runs done/failed, best subject+score, cost, logs size, retention, delete with confirm |
| `experiment-run.html` | Experiment run | existing top (title, stat strip, Fig 1) · problem banner (no judge scores: Bedrock 403 expired credentials; retry 6 throttled runs) · NEW "Runs" section: 60-run table with filters, bulk delete, retention column, checks-only markers |
| `run-log.html` | Run log | header with status/error · stat strip (wall, turns, tool calls, credits, cost) · step timeline grouped by step then judges: turns with thinking (collapsed), tool calls (expandable), per-turn metrics, minimap |
| `run-log-live.html` | Run log (live) | same structure with live dot, elapsed timer, Cancel button, "following" toggle, streaming last turn |
| `run-log-expired.html` | Run log (expired) | shows what's kept vs what was deleted |
| `settings.html` | Settings | log retention days (default 7, empty=forever) · what counts as logs vs always kept · per-project override table (projects, not experiments) · cleanup now button with preview |

## Navigation

- Masthead: Projects · Experiments · Compare · Run · **Settings** (new link, service-wide)
- Home (experiments.html) experiment name → `experiment.html`
- `experiment.html` date link → `experiment-run.html`
- `experiment-run.html` run row → `run-log.html`
- Live run log shows Cancel; expired shows what remains

## Real data used

- **Experiment run 185834**: done, 54 done · 6 failed, wall 2h 14m (18:58→21:12), gpt-6.2 cost $5.32, ergo $0, judges $0 (all failed), 86 MB on disk
- **Experiment run 185833**: done, 53 done · 7 failed, gpt-6.2 cost $5.34, 84 MB on disk
- **Credits**: 136 total credits (ergo only; Kiro reports credits, not tokens)
- **Scores**: checks only (84.2 ergo / 96.7 gpt-6.2) — no judge scores available

## Interaction

- **Tooltips**: shared fixed-position tooltip (`.tip`), follows cursor, flips at viewport edge. Every metric label gets `data-tip` with definition.
- **Delete confirm**: modal showing counts (runs, MB), cannot be undone warning. Live runs cannot be selected.
- **Expand/collapse**: thinking collapsed by default; tool calls expandable to show full args and result.
- **Filters**: status chips (all · failed · done), subject dropdown, benchmark dropdown, text search.
- **Checks-only marker**: score cells for unjudged runs show the number with a small "checks" badge.

## Screenshots

One per screen at 1600×1000 in `shots/`. Run `shoot.ts` from `bench-tool/ui/dev/`.

## Open questions for owner

1. Global vs per-project retention? Current mockup shows global default + per-project overrides.
2. Should retention delete work folders (e.g. `~/.local/share/bench-work/*`)? Currently shown as included.
3. Should deleting a run be allowed on finished-and-compared runs? Mockup allows with warning that Compare will lose them.
4. Confirm dialog — are the consequences ("2 runs, 4.2 MB; scores in Compare will lose them") clear enough?
5. Should a run whose judges all failed show as "judge failed" instead of "done", and should its score stay checks-only or be blank?
