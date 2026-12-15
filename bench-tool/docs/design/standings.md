# Experiments page: the standings

Approved mockups: `docs/design/mockups/g-experiments/`, its README, and the owner's choices
below. Where they differ, this file wins.

## Owner decisions

- **Stat strip:** Experiment runs · Agent runs · Spend (subjects / judges) · Live now · Best
  model · Worst model · Best harness · Worst harness. The latest-experiment mean goes.
- **Time window:** all time by default; a 30 d / 90 d / all switch applies to every number and
  figure on the page. The choice is kept in the URL (`?window=30d`).
- **Fig. 1 and Fig. 2** have tabs Models · Harnesses · Setups; Fig. 2 follows Fig. 1's tab.
- **Ranking:** models (and setups, and harnesses) are ranked by head-to-head win rate, with the
  mean beside it.
- **Model names:** merged across providers. Strip the provider (`<provider>/`), the region
  (`global.`, `us.`, `eu.`, `apac.`), the vendor (`openai.`, `anthropic.`, `zai.`, `meta.`, …)
  and version suffixes like `-v1` or `-v1:0`. Claude Code aliases (`opus`) stay as they are.
  The raw ids are listed on hover and in the model's panel.

## Definitions

- **Where comparisons come from:** inside one finished experiment run (same judges), on the same
  benchmark. Runs of experiment runs that are still going do not count.
- **A setup's score on a benchmark:** the mean of its runs' final scores. Runs that are
  `judge_failed`, `failed`, `timeout` or `cancelled`, or have a null score, are left out (they
  are neither wins nor losses).
- **Setup:** harness + merged model + agent + thinking. Subjects whose configuration is identical
  but whose labels differ merge into one setup.
- **Models:** per experiment run and benchmark, a model's score is the mean over its setups there.
  Every pair of different models on that benchmark is one comparison: the higher score wins, and
  a gap under 1 point is a tie (half a win). Win rate = (wins + ties / 2) / comparisons. The mean
  beside it is the mean over benchmarks of the model's per-benchmark score across all experiment
  runs, each benchmark counted once.
- **Harnesses:** only pairs of the same merged model in two harnesses, in the same experiment run
  and on the same benchmark. Harness win rate is computed the same way; the effect is the mean
  score difference.
- **Minimum to rank:** scored head-to-heads on at least `max(2, ceil(rank_min_share × the project's
  benchmark count))` benchmarks. `rank_min_share` is a project setting (`standings.min_share` in
  bench.yaml, default 0.5), edited on the project settings page next to log retention.
  - Below the minimum the row is listed as "unranked: ran 4 of 10, needs 5" and is never best or
    worst.
  - A model with no scored runs is listed as unranked with its reason, for example "all 60
    failed".
- **Provisional ranks:** build the comparison graph, where two models are linked when they met at
  least once. If the ranked models are not all in one connected group, the ranks across groups
  are provisional:
  - Fig. 1 marks them with a hover explaining which models never met.
  - The takeaway line only claims orderings between models that met directly.
  - Best and worst model note "provisional" when they come from different groups.
- **Who met whom:** under *See all*, a grid of model × model with W–L–T in each cell, or "never
  met".
- **Fig. 2, the season:** one line per row of the active tab, giving its mean score per finished
  experiment run in time order. Experiment runs with a single subject are left out. The top 5
  show by default; the rest can be toggled on.

## A model's panel (click a row)

- **Its setups:** harness, agent, thinking, mean, win rate, W–L–T, runs. Clicking a setup row
  lists its experiment runs.
- **Benchmarks:** an area × level grid of all the project's benchmarks with this model's score,
  colored weak to strong.
  - Benchmarks it never ran show dashed and muted, labelled "not run".
  - The header reads "6 of 10 run (60%)".
  - Hover shows its runs and how it did against the others there; clicking opens the benchmark
    page.
  - Several benchmarks in one cell stack; past 3 the cell shows "+N more".
  - Ids that don't follow `area/level/name` fall back to one row per area.
- **Experiment runs:** a short list, one per line: date, experiment name (link), run count and
  this model's score there.
- **Raw ids merged:** listed at the bottom.

## Experiment-runs list (bottom of the page)

- **Filters:**
  - Chips with counts: All (default), Live, Done, Judge failed, Failed or cancelled.
  - An experiment picker, a from–to date range and search (run, subject, model).
  - Filters live in the URL.
- **Order:** 25 rows, then *Show more*. Live experiment runs are pinned on top whatever the
  filter.
- **Judge failed** means the whole experiment run has no score. An experiment run with some
  judge-failed runs but a score counts as Done.

## API

`GET /api/p/<id>/standings?window=30d|90d|all` returns:

```
{ window, stats: { experiment_runs, live, agent_runs, spend: { subjects, judges }, live_now, best_model, worst_model, best_harness, worst_harness },
  models:    [ { key, name, raw_ids, rank | null, provisional, unranked_reason, win_rate, w, l, t, comparisons, mean, benchmarks, runs, group,
                 setups: [...], per_benchmark: { <id>: { score, runs } }, experiment_runs: [ { ref, score, runs } ] } ],
  harnesses: [ ... same shape; empty when no pairs ... ],
  setups:    [ ... same shape ... ],
  met:       { <model key>: { <model key>: { w, l, t } } },
  season:    { models: [ { key, points: [ { ref, at, mean } ] } ], harnesses: [...], setups: [...] },
  benchmarks: [ { id, area, level, name } ],
  min_benchmarks }
```

The figures are computed from the summaries on each request, using the list-row cache and
caching per window keyed by the summary files' modification times.
