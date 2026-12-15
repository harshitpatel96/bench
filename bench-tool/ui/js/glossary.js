// The glossary: what each headline number and table metric measures, shown when you hover its
// label. Each entry is a theme word (def.<key>), so a theme may reword it; the text must match how
// the number is computed on its page.
import { esc, html } from "./format.js";
import { t, tf } from "./theme.js";

const DEFS = {
  // Experiment run.
  best: () => t("def.best", "The subject with the highest final score: the mean of its scored runs over every benchmark and repeat."),
  mean: () => t("def.mean", "The mean of the subjects' final scores, each subject counted once. The small figure is the change from the previous run of this experiment."),
  cost: () => t("def.cost", "Total spend of the experiment run: what the subjects spent plus what the judges spent scoring them."),
  failures: () => t("def.failures", "Runs that failed or timed out, out of all the runs in the experiment run."),
  spread: () => t("def.spread", "How far the judges disagree: on each run, the highest judge score minus the lowest (0–100), averaged over the runs. Needs two or more judges."),
  wall: () => t("def.wall", "Clock time from the start of the experiment run to its finish, with runs going at the given parallel."),
  elapsed: () => t("def.elapsed", "Clock time since the experiment run started."),
  live: () => t("def.live", "Runs finished out of all runs in the experiment run that is going now. Failed, timed-out and cancelled runs count as finished."),
  subjFinal: () => t("def.subjFinal", "The subject's final score: the mean over its scored runs."),
  subjChecks: () => t("def.subjChecks", "The mean checks score over the subject's runs: the weighted share of checks passed, 0–100."),
  subjJudge: () => t("def.subjJudge", "The mean judge score over the subject's runs, 0–100."),
  subjCost: () => t("def.subjCost", "What the subject spent over all its runs, without the judges' spend."),
  tokOut: () => t("def.tokOut", "Output tokens per run, the mean over the subject's runs."),
  timePerRun: () => t("def.timePerRun", "Agent time per run, the mean over the subject's runs. Checks and judging are not counted."),
  judgeGap: () => t("def.judgeGap", "The highest judge score on this run minus the lowest (0–100)."),
  // Home.
  runs30: () => t("def.runs30", "Experiment runs started in the last 30 days, live ones included."),
  agentRuns30: () => t("def.agentRuns30", "Runs (benchmark × subject × repeat) in the experiment runs started in the last 30 days."),
  spend30: () => t("def.spend30", "Total spend of the experiment runs started in the last 30 days: subjects plus judges."),
  // Retry and rerun.
  retry: () => t("def.retry", "Runs again, in the same folder, only the runs that are not done: failed, timed out, cancelled, or never started. Done runs stay."),
  rerun: () => t("def.rerun", "Every run again with the same configuration and selection, in a new folder. The original stays as it is."),
  editRetry: () => t("def.editRetry", "Retry after editing the snapshot: the runs that are not done, plus the runs whose configuration the edit changed."),
  editRerun: () => t("def.editRerun", "Rerun after editing the snapshot: every run of the edited configuration, in a new folder."),
  again: () => t("def.again", "Runs the retry runs from the start: not done, changed by the edit, or added by it."),
  rejudged: () => t("def.rejudged", "Runs whose subject finished but whose judging failed, with an unchanged configuration: only the judges run again."),
  kept: () => t("def.kept", "Runs that are done and whose configuration the edit did not change: their results stay as they are."),
  dropped: () => t("def.dropped", "Runs the edit removed from the plan: they leave the experiment run's summary."),
  // Projects page.
  projects: () => t("def.projects", "Benchmark roots on this machine's project list. Missing or invalid ones are counted too."),
  projectsLive: () => t("def.projectsLive", "Experiment runs going now, across every project."),
  projectExpRuns30: () => t("def.projectExpRuns30", "Experiment runs started in the last 30 days across every project, live ones included. The small figure counts their runs (benchmark × subject × repeat)."),
  projectSpend30: () => t("def.projectSpend30", "Spend of the experiment runs started in the last 30 days, across every project: subjects plus judges."),
  projectLatest: () => t("def.projectLatest", "The project's newest experiment run, its best subject, and that subject's final score."),
  expMean: () => t("def.expMean", "The mean of the subjects' final scores in the latest finished run of this experiment. The small figure is the change from the run before it."),
  meanScore: () => t("def.meanScore", "The mean of the subjects' final scores in the experiment run, each subject counted once."),
  bestRun: () => t("def.bestRun", "The subject with the highest final score in the experiment run."),
  // Compare.
  subjectDelta: () => t("def.subjectDelta", "This subject's final score in the newest run minus its score in the run before it."),
  regressions: (v) => tf("def.regressions", "Benchmark × subject cells whose final score fell by {n} points or more from the run before to the newest run.", v),
  // Runner.
  planned: () => t("def.planned", "Runs the current selection will start: each selected test once per subject and repeat. Workflow tests count once per subject that plays their first role."),
  estCost: () => t("def.estCost", "Expected spend of the selected runs: for each, the mean subject and judge cost of past runs of the same benchmark and subject. Runs with no past run add nothing."),
  estWall: () => t("def.estWall", "Expected clock time: the summed mean time of past runs of each benchmark and subject, divided by the runs going at once."),
  problems: () => t("def.problems", "What the server's check of the file and the current selection found. Errors block the run; warnings do not."),
  fileProblems: () => t("def.fileProblems", "What the server's check of the saved file found, for every enabled test and without the Docker probes. Open the file in Run for the check of your selection."),
  errors: () => t("def.errors", "Problems that stop the run. Run stays off until the server's check of the current file and selection finds none."),
  warnings: () => t("def.warnings", "Problems worth a look that do not stop the run."),
  root: () => t("def.root", "The project folder this bench ui serves: its benchmarks, experiments, and results."),
  liveElapsed: () => t("def.liveElapsed", "Time in the run's current step; in setup, time since the run started."),
  liveScore: () => t("def.liveScore", "The run's final score, 0–100."),
  // Single run.
  final: () => t("def.final", "This run's score, 0–100: the checks and judge scores weighted by the test's scoring. When one is missing, the other is the score."),
  checks: () => t("def.checks", "The weighted share of checks that passed, 0–100."),
  judge: () => t("def.judge", "The mean score of the judges that scored, 0–100. Each judge weights its rubric scores, with 1 as 0 and 5 as 100; ± is half the gap between the judges."),
  duration: () => t("def.duration", "Agent time: the sum of the subject's steps. Checks and judging are not counted."),
  runCost: () => t("def.runCost", "What this run cost: the subject's spend plus the judges' spend on it."),
  tokens: () => t("def.tokens", "Input and output tokens the subject's harness reported, summed over its steps."),
  stepDuration: () => t("def.stepDuration", "How long this step's subject ran."),
  stepCost: () => t("def.stepCost", "What this step's subject spent."),
  // Benchmark.
  bmBest: () => t("def.bmBest", "The subject with the highest final score on this benchmark in the latest finished experiment run that ran it."),
  bmMean: () => t("def.bmMean", "The mean of the subjects' final scores on this benchmark in the latest finished experiment run that ran it."),
  bmRuns: () => t("def.bmRuns", "Runs of this benchmark over every experiment run so far. + live counts the experiment runs with it still going."),
  bmHardest: () => t("def.bmHardest", "The rubric line with the lowest mean judge score (1–5) across subjects in the latest judged experiment run."),
  bmPassRate: () => t("def.bmPassRate", "The share of runs that passed each check over this benchmark's history, averaged with the checks' weights."),
  checkWeight: () => t("def.checkWeight", "The check's weight in the checks score."),
  checkPassRate: () => t("def.checkPassRate", "The share of this benchmark's runs that passed the check."),
  critWeight: () => t("def.critWeight", "The line's weight in each judge's score."),
  // Logs, retention, usage, and failures (docs/design/logs-usage.md).
  judgeFailed: () => t("def.judgeFailed", "Every judge of this run failed, so it has no final score and is left out of means, best, and spread. Its checks score still shows, labelled as checks."),
  checksOnly: () => t("def.checksOnly", "No judge scored these runs, so this is the checks score alone, not a final score."),
  credits: () => t("def.credits", "Kiro credits the harness reported. Kiro bills in credits and reports no tokens or dollars."),
  usageInput: () => t("def.usageInput", "Input tokens the harness reported, summed over every assistant message of the runs."),
  usageOutput: () => t("def.usageOutput", "Output tokens the harness reported, reasoning included, summed over the runs."),
  cacheRead: () => t("def.cacheRead", "Input tokens served from the prompt cache, summed over the runs."),
  cacheWrite: () => t("def.cacheWrite", "Input tokens written to the prompt cache, summed over the runs."),
  cacheHit: () => t("def.cacheHit", "Cache read ÷ (input + cache read + cache write): the share of the prompt the cache served."),
  usageCost: () => t("def.usageCost", "Dollars the harness reported for these runs."),
  peakContext: () => t("def.peakContext", "The largest context size the harness reported in any turn, for models that report no token counts. Not input tokens."),
  notReported: (v) => tf("def.notReported", "Not reported: {harness} gave no value for these runs. Some harnesses never report it (Kiro reports credits, not tokens); runs that failed early report nothing.", v),
  attempts: () => t("def.attempts", "How many times the run started; the small figure counts the waits on rate limits, which do not count as retries."),
  runWall: () => t("def.runWall", "Agent time of the run: the sum of the subject's steps."),
  runError: () => t("def.runError", "Why the run failed or its judges failed, shortened; hover for the whole message."),
  logsUntil: () => t("def.logsUntil", "When cleanup deletes this run's logs: the experiment run's finish plus the retention days. Scores, checks, diffs and final answers stay."),
  xpRuns: () => t("def.xpRuns", "Experiment runs of this experiment in the results folder, running ones included."),
  xpLatest: () => t("def.xpLatest", "Each subject's score in the newest finished experiment run. Marked checks when no judge scored it."),
  xpSpend: () => t("def.xpSpend", "Total spend over every experiment run of this experiment: subjects plus judges, and the Kiro credits."),
  logsDisk: () => t("def.logsDisk", "Disk used by logs: raw streams, transcripts, stderr, bench.log, work folders and retries/. What retention and Delete logs remove."),
  retention: () => t("def.retention", "How many days after an experiment run finishes its logs are kept. Empty keeps them forever."),
  checkModels: () => t("def.checkModels", "Sends one tiny prompt to each distinct harness and model of the selected subjects and judges, to catch expired credentials and missing models before a run. Answers are kept for 10 minutes."),
  problemRuns: () => t("def.problemRuns", "Runs grouped by what went wrong and the error message."),
  // Experiments page: the standings (docs/design/standings.md).
  window: () => t("def.window", "The time span every number and figure on this page covers: experiment runs started in the last 30 or 90 days, or all of them."),
  stExpRuns: () => t("def.stExpRuns", "Experiment runs started in the window, live ones included."),
  stAgentRuns: () => t("def.stAgentRuns", "Runs (benchmark × subject × repeat) in the experiment runs of the window."),
  stSpend: () => t("def.stSpend", "What the experiment runs of the window spent: the subjects plus the judges scoring them."),
  bestModel: () => t("def.bestModel", "The ranked model with the highest head-to-head win rate in the window. Under it: wins-losses-ties and its mean score."),
  worstModel: () => t("def.worstModel", "The ranked model with the lowest head-to-head win rate in the window. Unranked models are never best or worst."),
  bestHarness: () => t("def.bestHarness", "The harness that wins most often when the same model runs in two harnesses, in the same experiment run on the same benchmark."),
  worstHarness: () => t("def.worstHarness", "The harness that loses most often when the same model runs in two harnesses, in the same experiment run on the same benchmark."),
  winRate: () => t("def.winRate", "Head-to-heads won, ties counted as half, out of all. A head-to-head is two rows on one benchmark in one finished experiment run; a gap under 1 point is a tie. Runs that failed or lost their judges count for neither side."),
  wlt: () => t("def.wlt", "Head-to-heads won, lost and tied."),
  comparisons: () => t("def.comparisons", "Head-to-heads counted: each pair of different rows that both scored on one benchmark in one finished experiment run."),
  pairs: () => t("def.pairs", "Head-to-heads of the same model in two harnesses, on one benchmark in one finished experiment run."),
  effect: () => t("def.effect", "The mean score difference of this harness against the other harness on the same model, in points."),
  standMean: () => t("def.standMean", "The mean over benchmarks of the row's score on each, every benchmark counted once, over all experiment runs in the window."),
  benchRuns: () => t("def.benchRuns", "Benchmarks with a score for this row, and the experiment runs they came from."),
  modelsRuns: () => t("def.modelsRuns", "Models that ran in this harness and another, and the experiment runs they came from."),
  provisional: () => t("def.provisional", "Some ranked rows never met, directly or through others, so the order across those groups is a guess from separate comparisons."),
  metGrid: () => t("def.metGrid", "Every pair of models: the row's head-to-heads against the column as wins-losses-ties, or never met."),
  benchGrid: () => t("def.benchGrid", "Every benchmark of the project by area and level, with this row's score on it, weak to strong. Dashed: never run in the window."),
  season: () => t("def.season", "Each line is a row's mean score in each finished experiment run with two or more subjects, oldest first."),
  listJudgeFailed: () => t("def.listJudgeFailed", "Experiment runs with no score at all because their judges failed. One with some judge-failed runs but a score counts as Done."),
  minShare: () => t("def.minShare", "The share of the project's benchmarks a row needs scored head-to-heads on before it is ranked (at least 2)."),
  // Run page: the Log tab's stat strip.
  logElapsed: () => t("def.logElapsed", "Clock time since this run started."),
  logTurns: () => t("def.logTurns", "Turns of the subject in this run's log: each assistant reply with its thinking and tool calls. The prompt is not counted."),
  logToolCalls: () => t("def.logToolCalls", "Tool calls the subject made in this run's log; the small figure counts the errors in the log."),
  logInput: () => t("def.logInput", "Input tokens the harness reported for this run, cache reads and writes left out."),
  logOutput: () => t("def.logOutput", "Output tokens the harness reported for this run, reasoning included."),
  logCacheRead: () => t("def.logCacheRead", "Input tokens of this run served from the prompt cache."),
  logCacheWrite: () => t("def.logCacheWrite", "Input tokens of this run written to the prompt cache."),
};

/** The definition of a glossary key, in the active theme's words; "" when there is none. */
export function def(key, vars = {}) {
  return DEFS[key]?.(vars) ?? "";
}

/** A data-tip for a label: the label in bold, then its definition. `label` is plain text. */
export function defTip(key, label, vars) {
  const d = def(key, vars);
  return d ? `<b>${esc(label)}</b><br><span class="tdef">${esc(d)}</span>` : "";
}

/** A label that shows its definition on hover, with the dotted hover cue. `label` is plain text. */
export function defLabel(key, label, vars) {
  const tip = defTip(key, label, vars);
  return tip ? html`<span class="has-def" data-tip="${tip}">${label}</span>` : label;
}

/** A table header cell whose label shows its definition. */
export function defTh(key, label, cls = "") {
  return html`<th${cls ? html` class="${cls}"` : ""}>${defLabel(key, label)}</th>`;
}
