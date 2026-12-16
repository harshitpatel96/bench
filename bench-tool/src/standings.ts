// The standings of a project (docs/design/standings.md): models, harnesses, and setups ranked by
// head-to-head win rate inside finished experiment runs, with the stat strip, who met whom, and
// the season series. `computeStandings` is the pure part; `projectStandings` feeds it from the
// results folder through the list-row cache and keeps the answer while no summary changes.
import { resultDirs } from "./results";
import { runsRoot } from "./root";
import type { Harness, RunStatus } from "./types";
import { type ResultStatus, type RowRun, resultRows, rowRuns } from "./ui/report";

export const WINDOWS = ["30d", "90d", "all"] as const;
export type StandingsWindow = (typeof WINDOWS)[number];
const WINDOW_DAYS: Record<StandingsWindow, number | null> = { "30d": 30, "90d": 90, all: null };
const DAY_MS = 86_400_000;
/** A score gap under this many points is a tie: half a win each. */
const TIE_POINTS = 1;

/** A player as the standings see it. */
export interface StandingSubject {
  harness: Harness;
  model: string | null;
  agent: string | null;
  thinking: string | null;
}

/** One experiment run, as the standings need it. */
export interface StandingRun {
  ref: string;
  started_at: string;
  status: ResultStatus;
  /** Subject label → its configuration. */
  subjects: Record<string, StandingSubject>;
  runs: RowRun[];
  cost: { subjects: number | null; judges: number | null };
}

export interface Rival {
  key: string;
  name: string;
  win_rate: number | null;
  w: number;
  l: number;
  t: number;
  mean: number | null;
  provisional: boolean;
}

export interface StandingRow {
  key: string;
  name: string;
  raw_ids: string[];
  rank: number | null;
  provisional: boolean;
  unranked_reason: string | null;
  win_rate: number | null;
  w: number;
  l: number;
  t: number;
  comparisons: number;
  mean: number | null;
  /** Benchmarks with a scored head-to-head: what the minimum to rank counts. */
  benchmarks: number;
  /** Finished experiment runs where it has a score. */
  runs: number;
  /** Connected group of the comparison graph (0 holds the top row); null without comparisons. */
  group: number | null;
  per_benchmark: Record<string, { score: number; runs: number; w: number; l: number; t: number }>;
  experiment_runs: { ref: string; at: string; score: number | null; runs: number }[];
}

export interface ModelRow extends StandingRow {
  /** Keys of its rows in `setups`. */
  setups: string[];
}
export interface SetupRow extends StandingRow {
  harness: Harness;
  model: string | null;
  agent: string;
  thinking: string;
  labels: string[];
}
export interface HarnessRow extends StandingRow {
  /** Mean score difference against the other harness, over its comparisons. */
  effect: number | null;
  /** Models it was paired on. */
  models: number;
}

export interface SeasonLine {
  key: string;
  points: { ref: string; at: string; mean: number }[];
}

export interface Standings {
  window: StandingsWindow;
  stats: {
    experiment_runs: number;
    live: number;
    agent_runs: number;
    spend: { subjects: number | null; judges: number | null };
    live_now: { ref: string; finished: number; total: number } | null;
    best_model: Rival | null;
    worst_model: Rival | null;
    best_harness: Rival | null;
    worst_harness: Rival | null;
    /** Why there is no best harness, when there is none. */
    harness_note: string | null;
  };
  models: ModelRow[];
  harnesses: HarnessRow[];
  setups: SetupRow[];
  met: Record<string, Record<string, { w: number; l: number; t: number }>>;
  season: { models: SeasonLine[]; harnesses: SeasonLine[]; setups: SeasonLine[] };
  benchmarks: { id: string; area: string; level: string | null; name: string }[];
  min_benchmarks: number;
  min_share: number;
}

const REGION = /^(global|us|eu|apac)\./;
const VENDOR = /^(openai|anthropic|zai|meta|mistral|amazon|cohere|ai21|deepseek|qwen|google|moonshot|moonshotai|minimax|xai|writer|nvidia|twelvelabs|stability)\./;

/**
 * A model id without its provider (`<provider>/`), region (`global.`, `us.` …), vendor
 * (`openai.` …), version suffix (`-v1`, `-v1:0`) and Claude Code's context-window suffix
 * (`[1m]`), so that one model served by several providers or harnesses is one model. Claude
 * Code aliases (`opus`) stay as they are.
 */
export function mergedModel(id: string): string {
  return id
    .slice(id.lastIndexOf("/") + 1)
    .replace(/\[[^\]]*\]$/, "")
    .replace(REGION, "")
    .replace(VENDOR, "")
    .replace(/-v\d+(:\d+)?$/, "");
}

/** The fewest benchmarks with a scored head-to-head that rank a row. */
export function minBenchmarks(share: number, benchmarks: number): number {
  return Math.max(2, Math.ceil(share * benchmarks));
}

function mean(xs: number[]): number | null {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
}

function sumOrNull(xs: (number | null)[]): number | null {
  const v = xs.filter((x): x is number => x !== null);
  return v.length ? v.reduce((a, b) => a + b, 0) : null;
}

const STATUS_WORDS: Partial<Record<RunStatus, string>> = { judge_failed: "judge failed", timeout: "timed out", queued: "not run" };

/** What one row is building up while the experiment runs are read. */
class Entity {
  raw = new Set<string>();
  labels = new Set<string>();
  statuses = new Map<RunStatus, number>();
  /** Benchmark → its score in each experiment run, and its scored runs. */
  bench = new Map<string, { scores: number[]; runs: number; w: number; l: number; t: number }>();
  /** Experiment run → its per-benchmark scores and scored runs. */
  exp = new Map<string, { at: string; scores: number[]; runs: number }>();
  w = 0;
  l = 0;
  t = 0;
  met = new Map<string, { w: number; l: number; t: number }>();
  compared = new Set<string>();
  effect: number[] = [];
  models = new Set<string>();
  constructor(
    readonly key: string,
    readonly name: string,
  ) {}

  ran(status: RunStatus, n = 1): void {
    this.statuses.set(status, (this.statuses.get(status) ?? 0) + n);
  }

  scored(ref: string, at: string, benchmark: string, score: number, runs: number): void {
    const b = this.bench.get(benchmark) ?? { scores: [], runs: 0, w: 0, l: 0, t: 0 };
    b.scores.push(score);
    b.runs += runs;
    this.bench.set(benchmark, b);
    const e = this.exp.get(ref) ?? { at, scores: [], runs: 0 };
    e.scores.push(score);
    e.runs += runs;
    this.exp.set(ref, e);
  }

  played(benchmark: string, rival: string, own: number, other: number): void {
    const b = this.bench.get(benchmark)!;
    const m = this.met.get(rival) ?? { w: 0, l: 0, t: 0 };
    const kind = Math.abs(own - other) < TIE_POINTS ? "t" : own > other ? "w" : "l";
    this[kind]++;
    b[kind]++;
    m[kind]++;
    this.met.set(rival, m);
    this.compared.add(benchmark);
  }

  get comparisons(): number {
    return this.w + this.l + this.t;
  }
}

/** The rows of one tab, unsorted, with every count; finishRows ranks them. */
function rankRows<T extends StandingRow>(entities: Map<string, Entity>, noun: string, extra: (e: Entity) => Omit<T, keyof StandingRow>): T[] {
  const base = [...entities.values()]
    // A subject that never ran in a finished experiment run of the window has nothing to show.
    .filter((e) => e.statuses.size > 0)
    .map((e): T => {
    const per: StandingRow["per_benchmark"] = {};
    for (const [id, b] of e.bench) per[id] = { score: mean(b.scores)!, runs: b.runs, w: b.w, l: b.l, t: b.t };
    const scoredRuns = [...e.bench.values()].reduce((a, b) => a + b.runs, 0);
    let reason: string | null = null;
    if (scoredRuns === 0) {
      const total = [...e.statuses.values()].reduce((a, b) => a + b, 0);
      const parts = [...e.statuses].sort((a, b) => b[1] - a[1]).map(([s, n]) => `${n} ${STATUS_WORDS[s] ?? s}`);
      reason = total === 0 ? "never ran" : parts.length === 1 ? `all ${parts[0]}` : `no scored runs: ${parts.join(", ")}`;
    } else if (e.comparisons === 0) reason = `no head-to-head: never met another ${noun}`;
    return {
      key: e.key,
      name: e.name,
      raw_ids: [...e.raw].sort(),
      rank: null,
      provisional: false,
      unranked_reason: reason,
      win_rate: e.comparisons ? (e.w + e.t / 2) / e.comparisons : null,
      w: e.w,
      l: e.l,
      t: e.t,
      comparisons: e.comparisons,
      mean: mean(Object.values(per).map((b) => b.score)),
      benchmarks: e.compared.size,
      runs: e.exp.size,
      group: null,
      per_benchmark: per,
      experiment_runs: [...e.exp]
        .map(([ref, x]) => ({ ref, at: x.at, score: mean(x.scores), runs: x.runs }))
        .sort((a, b) => b.at.localeCompare(a.at) || b.ref.localeCompare(a.ref)),
      ...extra(e),
    } as T;
  });
  return base;
}

/** Sorts rows (ranked by win rate, then mean), numbers the ranks, and marks groups and provisional ranks. */
function finishRows<T extends StandingRow>(rows: T[], entities: Map<string, Entity>, min: number, total: number): T[] {
  const byRate = (a: T, b: T) => (b.win_rate ?? -1) - (a.win_rate ?? -1) || (b.mean ?? -1) - (a.mean ?? -1) || b.comparisons - a.comparisons || a.name.localeCompare(b.name);
  const ranked = rows.filter((r) => r.unranked_reason === null && r.benchmarks >= min).sort(byRate);
  for (const r of rows) if (r.unranked_reason === null && r.benchmarks < min) r.unranked_reason = `ran ${r.benchmarks} of ${total}, needs ${min}`;
  const unranked = rows.filter((r) => !ranked.includes(r)).sort((a, b) => b.comparisons - a.comparisons || byRate(a, b));
  const sorted = [...ranked, ...unranked];
  ranked.forEach((r, i) => (r.rank = i + 1));
  // Connected groups of the comparison graph, numbered in row order.
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    const p = parent.get(k) ?? k;
    if (p === k) return k;
    const root = find(p);
    parent.set(k, root);
    return root;
  };
  for (const e of entities.values()) for (const rival of e.met.keys()) parent.set(find(e.key), find(rival));
  const ids = new Map<string, number>();
  for (const r of sorted) {
    if (!r.comparisons) continue;
    const root = find(r.key);
    if (!ids.has(root)) ids.set(root, ids.size);
    r.group = ids.get(root)!;
  }
  const rankedGroups = new Set(ranked.map((r) => r.group));
  for (const r of ranked) r.provisional = rankedGroups.size > 1;
  return sorted;
}

function rival(r: StandingRow | undefined, other: StandingRow | undefined): Rival | null {
  if (!r) return null;
  return { key: r.key, name: r.name, win_rate: r.win_rate, w: r.w, l: r.l, t: r.t, mean: r.mean, provisional: !!other && other.group !== r.group };
}

function season(rows: StandingRow[], entities: Map<string, Entity>, multi: Set<string>): SeasonLine[] {
  const out: SeasonLine[] = [];
  for (const r of rows) {
    const e = entities.get(r.key)!;
    const points = [...e.exp]
      .filter(([ref]) => multi.has(ref))
      .map(([ref, x]) => ({ ref, at: x.at, mean: mean(x.scores)! }))
      .sort((a, b) => a.at.localeCompare(b.at) || a.ref.localeCompare(b.ref));
    if (points.length) out.push({ key: r.key, points });
  }
  return out;
}

/** Every pair of different keys in `scores` is one comparison on `benchmark`. */
function playAll(entities: Map<string, Entity>, benchmark: string, scores: Map<string, number>): void {
  const keys = [...scores.keys()];
  for (let i = 0; i < keys.length; i++) {
    for (let j = i + 1; j < keys.length; j++) {
      const a = scores.get(keys[i])!;
      const b = scores.get(keys[j])!;
      entities.get(keys[i])!.played(benchmark, keys[j], a, b);
      entities.get(keys[j])!.played(benchmark, keys[i], b, a);
    }
  }
}

function entity(map: Map<string, Entity>, key: string, name = key): Entity {
  let e = map.get(key);
  if (!e) map.set(key, (e = new Entity(key, name)));
  return e;
}

/** The standings of `runs` (every experiment run of a project) for one window. */
export function computeStandings(input: {
  runs: StandingRun[];
  benchmarks: { id: string }[];
  minShare: number;
  window: StandingsWindow;
  now?: number;
}): Standings {
  const now = input.now ?? Date.now();
  const days = WINDOW_DAYS[input.window];
  const inWindow = input.runs.filter((r) => days === null || Date.parse(r.started_at) >= now - days * DAY_MS);
  const finished = inWindow.filter((r) => r.status !== "running");
  const total = input.benchmarks.length;
  const min = minBenchmarks(input.minShare, total);

  const models = new Map<string, Entity>();
  const setups = new Map<string, Entity>();
  const harnesses = new Map<string, Entity>();
  const setupOf = new Map<Entity, { harness: Harness; model: string | null; agent: string; thinking: string }>();
  const modelOfSetup = new Map<Entity, string>();
  const modelSetups = new Map<string, Set<string>>();
  const harnessesSeen = new Set<Harness>();
  const multi = new Set<string>();

  for (const x of finished) {
    if (new Set(x.runs.map((r) => r.subject)).size > 1) multi.add(x.ref);
    // Subjects with the same configuration are one setup, whatever their labels.
    const label = new Map<string, { setup: Entity; model: Entity; harness: Harness; modelKey: string }>();
    for (const [name, s] of Object.entries(x.subjects)) {
      if (s.harness === "command") continue;
      const modelKey = s.model ? mergedModel(s.model) : `${s.harness} default`;
      const agent = s.agent ?? "base";
      const thinking = s.thinking ?? "default";
      const key = [s.harness, modelKey, agent, thinking].join(" · ");
      const setup = entity(setups, key);
      setupOf.set(setup, { harness: s.harness, model: s.model ? modelKey : null, agent, thinking });
      modelOfSetup.set(setup, modelKey);
      setup.labels.add(name);
      const model = entity(models, modelKey);
      if (s.model) {
        setup.raw.add(s.model);
        model.raw.add(s.model);
      }
      model.labels.add(name);
      (modelSetups.get(modelKey) ?? modelSetups.set(modelKey, new Set()).get(modelKey)!).add(key);
      entity(harnesses, s.harness).labels.add(name);
      harnessesSeen.add(s.harness);
      label.set(name, { setup, model, harness: s.harness, modelKey });
    }
    for (const r of x.runs) {
      const l = label.get(r.subject);
      if (!l) continue;
      const scored = r.status === "done" && r.score !== null;
      for (const e of [l.setup, l.model, harnesses.get(l.harness)!]) e.ran(scored ? "done" : r.status);
    }
    const byBenchmark = new Map<string, RowRun[]>();
    for (const r of x.runs) if (r.status === "done" && r.score !== null && label.has(r.subject)) (byBenchmark.get(r.benchmark) ?? byBenchmark.set(r.benchmark, []).get(r.benchmark)!).push(r);
    for (const [benchmark, runs] of byBenchmark) {
      // Setups: the mean of their runs' scores.
      const setupRuns = new Map<Entity, number[]>();
      for (const r of runs) {
        const s = label.get(r.subject)!.setup;
        (setupRuns.get(s) ?? setupRuns.set(s, []).get(s)!).push(r.score!);
      }
      const setupScore = new Map<string, number>();
      for (const [s, scores] of setupRuns) {
        setupScore.set(s.key, mean(scores)!);
        s.scored(x.ref, x.started_at, benchmark, mean(scores)!, scores.length);
      }
      playAll(setups, benchmark, setupScore);
      // Models: the mean over their setups.
      const modelScores = new Map<string, { scores: number[]; runs: number }>();
      const pairs = new Map<string, Map<Harness, { scores: number[]; runs: number }>>();
      for (const [s, scores] of setupRuns) {
        const info = setupOf.get(s)!;
        const mk = modelOfSetup.get(s)!;
        const m = modelScores.get(mk) ?? { scores: [], runs: 0 };
        m.scores.push(mean(scores)!);
        m.runs += scores.length;
        modelScores.set(mk, m);
        const byHarness = pairs.get(mk) ?? new Map<Harness, { scores: number[]; runs: number }>();
        const h = byHarness.get(info.harness) ?? { scores: [], runs: 0 };
        h.scores.push(mean(scores)!);
        h.runs += scores.length;
        byHarness.set(info.harness, h);
        pairs.set(mk, byHarness);
      }
      const modelScore = new Map<string, number>();
      for (const [mk, m] of modelScores) {
        modelScore.set(mk, mean(m.scores)!);
        models.get(mk)!.scored(x.ref, x.started_at, benchmark, mean(m.scores)!, m.runs);
      }
      playAll(models, benchmark, modelScore);
      // Harnesses: only the same model in two harnesses.
      for (const [mk, byHarness] of pairs) {
        if (byHarness.size < 2) continue;
        const score = new Map<string, number>();
        for (const [h, v] of byHarness) {
          const e = harnesses.get(h)!;
          score.set(h, mean(v.scores)!);
          e.scored(x.ref, x.started_at, benchmark, mean(v.scores)!, v.runs);
          e.models.add(mk);
        }
        for (const [h, own] of score) for (const [o, other] of score) if (o !== h) harnesses.get(h)!.effect.push(own - other);
        playAll(harnesses, benchmark, score);
      }
    }
  }

  const setupRows = finishRows(
    rankRows<SetupRow>(setups, "setup", (e) => ({ ...setupOf.get(e)!, labels: [...e.labels].sort() })),
    setups,
    min,
    total,
  );
  const modelRows = finishRows(
    rankRows<ModelRow>(models, "model", (e) => {
      const own = modelSetups.get(e.key) ?? new Set();
      return { setups: setupRows.filter((s) => own.has(s.key)).map((s) => s.key) };
    }),
    models,
    min,
    total,
  );
  // A harness row exists only with a same-model pair.
  const paired = new Map([...harnesses].filter(([, e]) => e.comparisons > 0));
  const harnessRows = finishRows(
    rankRows<HarnessRow>(paired, "harness", (e) => ({ effect: mean(e.effect), models: e.models.size })),
    paired,
    min,
    total,
  );

  const met: Standings["met"] = {};
  for (const r of modelRows) {
    const e = models.get(r.key)!;
    if (e.met.size) met[r.key] = Object.fromEntries(e.met);
  }

  const rankedModels = modelRows.filter((r) => r.rank !== null);
  const rankedHarnesses = harnessRows.filter((r) => r.rank !== null);
  const live = inWindow.filter((r) => r.status === "running").sort((a, b) => b.started_at.localeCompare(a.started_at));
  const harnessNote = rankedHarnesses.length
    ? null
    : harnessesSeen.size <= 1
      ? harnessesSeen.size
        ? `only ${[...harnessesSeen][0]} has run`
        : "nothing has run"
      : harnessRows.length
        ? `no harness has head-to-heads on ${min} benchmarks`
        : "no model ran in two harnesses in the same experiment run";

  return {
    window: input.window,
    stats: {
      experiment_runs: inWindow.length,
      live: live.length,
      agent_runs: inWindow.reduce((a, r) => a + r.runs.length, 0),
      spend: { subjects: sumOrNull(inWindow.map((r) => r.cost.subjects)), judges: sumOrNull(inWindow.map((r) => r.cost.judges)) },
      live_now: live[0] ? { ref: live[0].ref, finished: live[0].runs.filter((r) => r.status !== "queued" && r.status !== "running").length, total: live[0].runs.length } : null,
      best_model: rival(rankedModels[0], rankedModels.at(-1)),
      worst_model: rankedModels.length > 1 ? rival(rankedModels.at(-1), rankedModels[0]) : null,
      best_harness: rival(rankedHarnesses[0], rankedHarnesses.at(-1)),
      worst_harness: rankedHarnesses.length > 1 ? rival(rankedHarnesses.at(-1), rankedHarnesses[0]) : null,
      harness_note: harnessNote,
    },
    models: modelRows,
    harnesses: harnessRows,
    setups: setupRows,
    met,
    season: { models: season(modelRows, models, multi), harnesses: season(harnessRows, paired, multi), setups: season(setupRows, setups, multi) },
    benchmarks: input.benchmarks.map(({ id }) => {
      const parts = id.split("/");
      return { id, area: parts[0], level: parts.length === 3 ? parts[1] : null, name: parts.at(-1)! };
    }),
    min_benchmarks: min,
    min_share: input.minShare,
  };
}

const cache = new Map<string, Standings>();

/**
 * The standings of the current project's results folder, from the list-row cache; the answer is
 * kept while every summary.json keeps its mtime and size and no run changes status.
 */
export function projectStandings(window: StandingsWindow, benchmarks: { id: string }[], minShare: number, now = Date.now()): Standings {
  const root = runsRoot();
  const dirs = resultDirs();
  const rows = resultRows(dirs, root);
  const dirOf = new Map(dirs.map((d) => [`${d.experiment}/${d.timestamp}`, d.dir]));
  const runs: StandingRun[] = [];
  const stamps: string[] = [];
  for (const row of rows) {
    const detail = rowRuns(dirOf.get(row.ref)!);
    if (!detail) continue;
    stamps.push(`${row.ref}:${detail.stamp}:${row.status}`);
    runs.push({
      ref: row.ref,
      started_at: row.started_at,
      status: row.status,
      subjects: Object.fromEntries(Object.entries(row.subject_info).map(([l, s]) => [l, { harness: s.harness, model: s.model, agent: s.agent?.name ?? null, thinking: s.thinking }])),
      runs: detail.runs,
      cost: { subjects: row.subject_cost_usd, judges: row.judge_cost_usd },
    });
  }
  const day = WINDOW_DAYS[window] === null ? "" : String(Math.floor(now / DAY_MS));
  const key = [root, window, minShare, day, benchmarks.map((b) => b.id).join(","), ...stamps].join("\n");
  const hit = cache.get(key);
  if (hit) return hit;
  for (const k of cache.keys()) if (k.startsWith(`${root}\n${window}\n`)) cache.delete(k);
  const out = computeStandings({ runs, benchmarks, minShare, window, now });
  cache.set(key, out);
  return out;
}
