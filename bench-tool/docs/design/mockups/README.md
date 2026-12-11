# bench UI — design mockups

Candidate directions for the web UI over `experiment-runs/`. Each candidate covers the same six
screens with the same fake data (quad-eval: qwen · grok · fable · sonnet × 10 benchmarks × 2 repeats,
a blind two-judge panel, one run live): **Experiments** home, **Experiment run** detail, **Compare**
(three runs), **Single run** (transcript / diff / checks / judges), **Run/edit** (graphical experiment
editor with two-way form ⇄ YAML, validation, selectors, live progress), and **Editor states** (the
subject editor with its harness-dependent model dropdown open, and the area → level → benchmark
add-test browser). Everything is self-contained HTML/CSS with inline SVG charts; the only JavaScript
is a 10-line tab switcher. Screenshots (1600×1000) sit in each candidate's `shots/`. Start at
[index.html](index.html).

## D — Broadsheet (`d-broadsheet/`) — the combined direction, built from the review of A–C

C's visual language carrying A's information architecture, with the talking done by data graphics
rather than prose. From **C** it takes the theme the owner liked: paper ground, ink text, serif
display type, small-caps labels, hairline rules, booktabs tables, a masthead across the top, and one
crimson accent — no cards, shadows, pills, gradients, or SaaS palette (what the owner disliked about
A's look, and the "cookie-cutter AI dashboard" feel of B). From **A** it takes the hierarchy the
owner liked: every page opens with the answer — a figure strip of headline numbers (best subject,
mean, cost, failures, panel spread) and a large direct-labeled leaderboard above the fold; breakdowns
follow as numbered, self-contained figures; per-run lists and raw tables are collapsed behind
`<details>` or live one click deeper. Where C talked in ledes and margin notes (the part that didn't
attract the eye), D draws: FT/Economist-style thick bars with previous-run ticks, dot-plot rows for
the benchmark field and rubric criteria, slope charts and regression dumbbells on Compare, a
score-anatomy bar and 1–5 judge dot pairs on the single run, a filling dot grid for live progress —
annotations sit on the charts, and each page keeps at most one short, data-computable takeaway line.
Density sits at A's level, body and table text at 15–15.5px on the paper ground.

## A — Metrics (`a-dashboard/`) — analytics dashboard

A light SaaS-style dashboard: sidebar nav, KPI cards, card grid, pill-shaped scores, soft red→green
heat maps, and subject colors that persist across every chart. The idea is zero learning curve — it
reads like the tools an engineer already lives in (Grafana/Linear territory), and each card answers
one question so screens stay calm despite density. Strengths: the most approachable of the three;
the form-based run editor feels natural here (real inputs, segmented controls, error banners); heat
maps and delta matrices carry the most color information. Weaknesses: it is the least distinctive —
it can drift generic if the details slacken; vertical card stacking means the experiment detail page
scrolls past one screen; whitespace costs it density compared to B.

## B — Console (`b-console/`) — terminal-dense

A dark, all-monospace TUI in the browser: a `bench ▸` command-line header showing the equivalent CLI
invocation, panels with titles set into their borders, block-character bars, ANSI accent colors, a
keybinding status bar, and `F1 form / F2 yaml` tabs in the editor. The idea: the UI is a lens on the
same data the CLI prints, so the web page and `bench show` speak one language. Strengths: by far the
densest — the full experiment detail (leaderboard, matrix, levels, criteria, cost scatter, judge
agreement) fits one 1600×1000 screen with no scroll; live progress looks exactly like `bench run`
output; power-user chrome (key hints, glyph toggles) rewards daily use. Weaknesses: the aesthetic is
a commitment — small type and low-contrast dims punish bad monitors; form controls (dropdowns,
toggles) are the hardest to make obviously clickable; charts beyond bars/scatter fight the mono grid.

## C — Field Report (`c-journal/`) — editorial

A paper-and-ink lab report: serif headings, numbered sections, booktabs tables, Tufte-style charts
with direct labels, margin notes that editorialize ("suspect the harness, not the model"), and a
written lede that summarizes each run in prose. The run editor becomes "Compose": a spec sheet with
proof-marks for validation errors, daggers (†) for overridden tests, and the YAML as Appendix A
beside the sheet. Strengths: the most pleasant to actually read — results become narrative, which
suits the owner's real workflow (reading one report carefully, deciding what to change); regressions
and judge disagreements get prose context no dashboard gives; completely distinctive. Weaknesses:
prose ledes and margin notes must be generated from data and can ring hollow or wrong; least suited
to rapid monitoring (the live-run view is the weakest of the three); lowest information density per
scroll on list-heavy screens.

## Recommendation

**D (Broadsheet)** — it is the synthesis the owner asked for after reviewing A–C: A's
answer-first hierarchy in C's editorial skin, with charts doing the work. Among the originals the
earlier recommendation was B for its density and CLI kinship; the owner found B too dense and
generic, liked A's hierarchy and C's theme, and D folds both preferences in.

## Themed (for fun) — E–H

Four skins over one shared data/chart core (same fake data, same hierarchy: takeaway → stat strip →
hero → breakdowns; matrices, model tooltips, and benchmark links kept). Inspired-by only — no real
league, promotion, or artist marks. Three screens each: season home, main event, rematch.

**E — Face-off (`e-faceoff/`).** An ice-hockey night: rink white and ice blue with a red centre
line, a navy scoreboard stat strip with amber numerals, a centre-ice circle behind the top-two
versus card, levels as periods, checks as shots on goal, and a penalty box listing runs that took a
check failure with a "2:00" call each. The most legible of the four — the ice palette keeps the
sequential matrix close to a normal blue ramp.

**F — Showdown (`f-showdown/`).** A title match in a dark arena: gold-framed stat plates, skewed
block headlines, a tale-of-the-tape card (weight class = level, finisher = best criterion), a
champion's badge on the leader, and rope lines under the VS. Loudest contrast; the dark ground costs
a little matrix legibility at the low end.

**G — Dance-off (`g-danceoff/`).** The grand final on a lit stage: a dotted marquee of stage lights,
italic serif headlines, rounds for levels, segmented crowd-meter bars, and the blind panel as a
judges' table raising paddles — one pair per subject, split (Δ) printed under them. Classiest of the
four; sequins stay implied.

**H — The Cypher (`h-rapbattle/`).** A battle flyer on kraft paper: black sticker blocks with a
slight rotation, stencil-mono labels, round cards for levels, crowd-reaction segments in the bars,
judges' scorecards with their splits, and a mic-drop mark on the decisive 10–0 head-to-head. The
ink-density matrix (tan → black) is the most striking of the set.
