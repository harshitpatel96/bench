# bench UI — design mockups

Three candidate directions for the web UI over `experiment-runs/`. Each candidate covers the same six
screens with the same fake data (quad-eval: qwen · grok · fable · sonnet × 10 benchmarks × 2 repeats,
a blind two-judge panel, one run live): **Experiments** home, **Experiment run** detail, **Compare**
(three runs), **Single run** (transcript / diff / checks / judges), **Run/edit** (graphical experiment
editor with two-way form ⇄ YAML, validation, selectors, live progress), and **Editor states** (the
subject editor with its harness-dependent model dropdown open, and the area → level → benchmark
add-test browser). Everything is self-contained HTML/CSS with inline SVG charts; the only JavaScript
is a 10-line tab switcher. Screenshots (1600×1000) sit in each candidate's `shots/`. Start at
[index.html](index.html).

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

**B (Console) as the base, stealing C's judge-reason presentation for the single-run page.** The
owner is one engineer who already drives everything through the `bench` CLI; B mirrors that mental
model, fits whole answers on one screen, and its live-run view is genuinely better than a progress
widget. C is the best *reading* experience and A the safest, but B is the one a power user enjoys
daily.
