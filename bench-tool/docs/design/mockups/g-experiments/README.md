# bench UI — reworked Experiments page (project home)

Static mockups of `/p/benchmarks/` reworked into all-time standings. Look and masthead copied from the live app: CSS is `ui/css/bench.css` + `ui/css/themes/broadsheet.css` inlined into each page, masthead markup taken from the live page. Numbers are real, computed from `experiment-runs/*/*/summary.json`, each `experiment.yaml` snapshot and each `runs/*/run.json` (judge spend, judge-failed status) on 15 Dec, while `ergo-vs-gpt-sol/20261214-185834` was live (36 of 60). The Harnesses tab is the one exception: its figures are invented and labelled **Sample**.

Open at http://127.0.0.1:7431/mockups/g-experiments/.

## Screens

| File | Screen | Content, top to bottom |
|---|---|---|
| `experiments.html` | Experiments, Models tab | header with window switch (30 d · 90 d · all, default all) · takeaway · 8-stat strip · tabs Models · Harnesses · Setups · Fig. 1 model ranking (top 5) · Fig. 2 season · Experiment runs list |
| `experiments-model-open.html` | Model row open | qwen4-35b-a3b expanded: its two setups (omp · base · default vs omp · free-developer · high) with mean, win rate, W-L-T, click a setup for its experiment runs · per-benchmark means · experiment runs · raw ids merged · "See all" on, so the unranked glm-5.4 row shows |
| `experiments-harnesses.html` | Harnesses tab | real empty state ("No experiment has run one model in two harnesses yet …") above a hatched box labelled Sample with invented ranking (win rate, W-L-T, pairs, effect) and season |
| `experiments-setups.html` | Setups tab | setup ranking (harness + model + agent + thinking; grok and grok-author merge into one setup) · season by setup |
| `experiments-runs-list.html` | Experiment runs list, filtered | "Judge failed" chip on: the 2 judge-failed runs show, and the live run stays pinned on top |

Shots in `shots/`, 1600×1000, taken with `bench-tool/ui/dev/shoot.ts` from `shots.json`:

```
cd bench-tool && bun ui/dev/shoot.ts --base http://127.0.0.1:7431 --out docs/design/mockups/g-experiments/shots docs/design/mockups/g-experiments/shots.json
```

`experiments-model-open-all.png` is the same page scrolled to the "See all" state and the runs list.

## Navigation and interaction

- **Window switch** (header, right): 30 d · 90 d · all. Applies to every number and figure. In the mockup it relabels the kicker; all 10 experiment runs started 10–14 Dec, so the numbers are the same in every window today.
- **Tabs** (Models · Harnesses · Setups) set both Fig. 1 and Fig. 2.
- **Fig. 1 row** click: a model opens inline to its setups; a setup row (in the model's panel or on the Setups tab) opens to its experiment runs and benchmarks. "See all N" shows the rest, including unranked rows (ran, never scored).
- **Fig. 2**: one line per row of the active tab, experiment runs in time order, top 5 on; the chips above toggle lines. Hover a point for name, value and experiment run.
- **Experiment runs list**: status chips with counts (All · Live · Done · Judge failed · Failed or cancelled), experiment picker, date range, search; 25 rows then Show more (disabled today: 10 rows). Live rows stay on top under every filter. Experiment name → experiment page; timestamp → experiment run page; Retry as today.
- Every metric label has a hover definition; every swatch, point and name shows its name; benchmark names are links.

## Definitions (as in the hovers)

- Comparisons happen only inside one experiment run (same judges) on the same benchmark. Per benchmark, a setup's score = mean of its runs' final scores; runs with status judge_failed, failed, timeout, cancelled or no score are left out.
- **Models**: per experiment run × benchmark, a model's score = mean over its setups there. Each pair of different models on that benchmark is one comparison; higher wins, a gap under 1 point is a tie (half a win). Win rate = (wins + ties/2) / comparisons. Mean = mean over benchmarks of the model's per-benchmark score across all experiment runs, each benchmark once. Under 3 benchmarks → "few runs", never best or worst.
- **Model ids merge** across providers: provider prefix (`bedrock-dual/`, `amazon-bedrock/`, `kiro/`, `devdesk-gpu/` …), region prefix (`global.`, `us.`, `eu.`, `apac.`), the vendor segment after it (`openai.`, `zai.`, `anthropic.`) and `-v1`-style suffixes are stripped; Claude Code aliases stay as they are.
- **Harnesses**: only pairs where the same merged model ran in two harnesses in the same experiment run on the same benchmark. Effect = mean score difference.
- **Setups**: harness + merged model + agent + thinking; labels with an identical config merge. Same head-to-head and mean, between setups.

## Real numbers used

Stat strip (all time): **10** experiment runs (1 live) · **341** agent runs · **$40.94** spend (subjects $13.42, judges $27.52) · live now **36 of 60** (ergo-vs-gpt-sol/20261214-185834) · best model **gpt-6.2-sol** 75% · worst model **amazon-ergo** 25% · best/worst harness **—** (no same-model pairs; only omp has run).

| # | Model | Win rate | W-L-T | Comparisons | Mean | Benchmarks · runs |
|---|---|---|---|---|---|---|
| 1 | gpt-6.2-sol | 75% | 4-1-1 | 6 | 91.1 | 6 · 1 |
| 2 | qwen4-35b-a3b | 70% | 5-1-4 | 10 | 94.2 | 6 · 5 |
| 3 | grok-4.7 | 30% | 1-5-4 | 10 | 83.1 | 7 · 2 |
| 4 | amazon-ergo | 25% | 1-4-1 | 6 | 88.7 | 6 · 1 |
| – | glm-5.4 | unranked | | | | ran once (ergo-vs-glm/20261212-031051), all 60 runs failed |

| # | Setup | Win rate | W-L-T | Mean |
|---|---|---|---|---|
| 1 | omp · gpt-6.2-sol · base · high | 75% | 4-1-1 | 91.1 |
| 2 | omp · qwen4-35b-a3b · base · default (qwen-base) | 72% | 9-1-8 | 95.1 |
| 3 | omp · qwen4-35b-a3b · free-developer · high (qwen) | 45% | 3-5-11 | 93.4 |
| 4 | omp · grok-4.7 · grok · high (grok, grok-author) | 34% | 2-8-9 | 83.1 |
| 5 | omp · amazon-ergo · base · high (amazon-ergo, subject-1) | 25% | 1-4-1 | 88.7 |

Every scored gpt-6.2-sol and amazon-ergo comparison comes from the live run: both earlier ergo runs are judge failed.

## Open questions

- **Tie threshold**: is 1 point right? 4 of qwen4-35b-a3b's 10 comparisons with grok are ties, and the free-developer qwen setup ties 11 of its 19.
- **Failed runs in head-to-head**: should a failed or timed-out run count as a loss to the rival that scored, rather than being left out? Today glm-5.4 failed all 60 and simply does not rank.
- **Minimum 3 benchmarks** for best/worst: enough? Every model has 6–7 today, but each has met only one rival.
- **Live runs**: count their partial scores (as here; gpt-6.2-sol's whole record is from the live run) or wait until the run finishes?
- **Ranking ties**: sort equal win rates by mean (as here) or by comparisons?
- **Mean across benchmarks of different difficulty**: the mean beside the win rate mixes easy and hard benchmarks; fine as a secondary figure?
- **Smoke runs** (one subject, no rival) add points to the season but no comparisons. Hide experiments with one subject from the season?
- **Setups that differ only in label** (grok vs grok-author: same config, different role set) merge into one setup. Right?
- **Judge-failed in the runs list** means "no score in the whole experiment run"; a run with some judge-failed rows but a score still counts as Done.

## Changes from the brief

- The stat strip shows the live run's experiment name under "Live now" and W-L-T · mean under best/worst model, so the strip carries the evidence for its claims.
- glm-5.4 appears as an **unranked** row under "See all" instead of being hidden, so a model that only failed is still visible.
- A second shot (`experiments-model-open-all.png`) shows the "See all" state, which is below the fold of the 1600×1000 model-open shot.
- The model-id merge also strips the vendor segment (`openai.`, `zai.`) so `bedrock-dual/global.openai.gpt-6.2-sol` becomes `gpt-6.2-sol`; the brief listed only provider and region prefixes.
