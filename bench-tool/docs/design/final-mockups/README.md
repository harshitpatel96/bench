# bench UI — final mockups ("Broadsheet", approved D + revisions)

The approved direction from [../mockups/](../mockups/) candidate D, with the owner's three revisions:
criterion matrices in the editorial skin, model tooltips on every subject-coloured mark, and a
benchmark page that every benchmark name links to. Static HTML with inline SVG; fake but consistent
data (quad-eval: qwen · grok · fable · sonnet × 10 benchmarks × 2 repeats, blind two-judge panel).
`index.html` redirects to `experiments.html`.

## Screens

| File | Screen | Content, top to bottom |
|---|---|---|
| `experiments.html` | Home | takeaway line · stat strip (runs 30d, agent runs, spend, quad-eval mean, live) · Fig 1 latest-run leaderboard (bars + prev-run tick) · Fig 2 season slope chart · the record (every experiment run, collapsible, open by default) |
| `experiment.html` | Experiment run | stat strip (best, mean, cost, failures, panel spread, wall) · Fig 1 leaderboard · Fig 2 benchmark field with **dots \| matrix** toggle · Fig 3 cost-vs-score scatter · Fig 4 by-difficulty small multiples · Fig 5 `#criteria` criterion × subject matrix · Fig 6 judge agreement · Fig 7 largest disagreements · collapsed: full score matrix, per-subject totals |
| `compare.html` | Compare 2–4 runs | per-subject delta strip · Fig 1 slope chart · Fig 2 diverging delta bars · Fig 3 regression dumbbells · Fig 4 `#criteria` criterion Δ matrix (diverging) · collapsed: full benchmark × subject delta table |
| `run.html` | Single run | stat strip (final, checks, judge ± spread, duration, cost, tokens) · Fig 1 score anatomy (½ checks + ½ judge, r2 and cell-mean ticks) · Fig 2 per-criterion judge dot pairs (1–5) · Fig 3 checks table · Fig 4 judge reasons · § tabs: transcript / diff / prompt |
| `runner.html` | Run / edit | stat strip (planned, est cost, est wall, problems, live) · Sheet ⇄ Source(YAML) tabs, two-way, errors on the field *and* the line · subjects / judges (BLIND) / tests tables (●/○ enabled, † override, reset) · Execute rail (selectors, parallel, Run held by problems) · live dot grid + active/recent |
| `runner-editor.html` | Editor states | subject editor with the model list open (harness → model → agent → thinking all read from the harness) · add-test catalogue (area → level → benchmark, multi-select) |
| `benchmark.html` | Benchmark (sample: `coding/hard/order-pricing-refactor`) | id + level marker + title + tags + one-line summary · stat strip (best subject, mean, runs so far, hardest criterion, check pass rate) · What it tests (purpose / why / good / bad) + traps · setup + checks with pass rates · rubric with 5/1 guides · Fig 2 score per subject across runs · Fig 3 `#criteria` this benchmark's criterion × subject matrix · collapsed: prompt.md, judge-notes.md (badged **judge only**) |

## Navigation

- Masthead: Experiments · Compare · Run (active page underlined in crimson).
- `experiments.html` → row / "Open the run" → `experiment.html`; slope and record rows are per-run entries.
- **Every benchmark name is a link to `benchmark.html`** (class `a.bm`, dotted underline, crimson on
  hover): experiment Fig 2 row labels (both views), disagreement rows, the collapsed full matrix;
  compare takeaway, dumbbell labels, the collapsed delta table; run.html h1 and meta; runner tests
  table and live active/recent rows; the add-test catalogue ids. In the product the link carries the
  benchmark id; here all point at the one sample page.
- Matrix cells and the experiment's drill-down links → `run.html` (in the product: filtered to that
  benchmark × subject × criterion). Subject "edit" rows → `runner-editor.html`.
- `benchmark.html` → "in quad-eval →" back to `experiment.html`.

## Interaction rules

- **Tooltips**: one shared fixed-position tooltip (`.tip`, ~20 lines of vanilla JS). Any element with
  `data-tip` (HTML allowed) shows it immediately on hover and it follows the cursor, flipping at the
  viewport edge. Every subject-coloured mark carries `data-tip` with *label — harness · model
  [· agent · thinking] + the value in context*: leaderboard and mini bars, dot-plot dots, scatter
  points, slope points, dumbbell ends, divergent bars, judge dots (judge model), matrix cells
  (value ± spread + each judge's score), subject swatches in tables, and the red live-run dots.
  Each SVG mark also carries a `<title>` fallback. `[data-tip]{cursor:pointer}`.
  Judges stay blind in the product; models are shown because this is the owner's results UI.
- **Matrices** (`.mx`): tinted blocks on a 3px paper gap. Sequential scale ochre `#d8a84e` → khaki →
  sage `#55774f` for scores (0–100, or 1–5 for criteria, text flips to paper above ~62%); diverging
  `#b4654f` ← paper → `#6f8f5f` for compare deltas. Cells: serif bold value, small ±spread (sans)
  under it; hover = ink outline + tooltip; click = the filtered run.
- **dots | matrix toggle** (experiment Fig 2): two-button `.mini-toggle` in the figure title driving
  the shared `tab()` switcher; dots is the default; state is per-figure, not persisted.
- **Collapsed detail**: `<details>` with small-caps summaries; the home record is `open` by default,
  heavy tables elsewhere start closed.
- **Demo hooks** (screenshots only, harmless in the product): `?demo=tooltip` pins the tooltip on the
  `[data-demo]` mark (grok's leaderboard bar); `?goto=<id>` shifts the page so that element is at the
  top (`#criteria` anchors exist on experiment, compare, and benchmark pages for normal linking).
- Type floor: body/tables ≥ 15px serif, chart labels ≥ 11px sans, captions ≥ 12.5px.

## Screenshots (`shots/`, 1600×1000, reduced motion)

One per screen (`experiments`, `experiment`, `compare`, `run`, `runner`, `runner-editor`,
`benchmark`), plus `experiment-criteria.png` (the criterion matrix, via `?goto=criteria`) and
`tooltip-demo.png` (pinned model tooltip over grok's bar, via `?demo=tooltip`).
