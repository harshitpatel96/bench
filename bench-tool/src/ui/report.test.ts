import { afterAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type ResultEntry, type Summary, type SummaryRun, criterionMeans, fillDescriptions } from "../results";
import type { JudgeResult, RunRecord } from "../types";
import { benchmarkCriteria, criterionCells, estimateRuns, isBenchRun, pastRuns, resultRow, resultStatus, runDetail, runReport } from "./report";

const A = "coding/easy/a";
const B = "docs/hard/b";

function judge(label: string, criteria: Record<string, number>, status: JudgeResult["status"] = "done"): JudgeResult {
  return {
    label, harness: "omp", model: `m-${label}`, status, error: null, score: 50, summary: "", sandbox: "none", duration_ms: 1, cost_usd: null,
    criteria: Object.entries(criteria).map(([id, score]) => ({ id, score, rationale: "" })),
  };
}

function mean(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

/** A run and its run.json; the summary's criteria are the means over the judges that scored, as bench writes them. */
function run(benchmark: string, subject: string, repeat: number, judges: JudgeResult[]): { run: SummaryRun; rec: RunRecord } {
  const key = `${benchmark.replaceAll("/", "__")}/${subject}/r${repeat}`;
  const ids = [...new Set(judges.flatMap((j) => j.criteria.map((c) => c.id)))];
  const done = judges.filter((j) => j.status === "done");
  const criteria = Object.fromEntries(ids.map((id) => [id, mean(done.flatMap((j) => j.criteria.filter((c) => c.id === id).map((c) => c.score)))]));
  return {
    run: { key, benchmark, subject, repeat, status: "done", error: null, score: 80, checks_score: 100, judge_score: 60, judge_spread: null, duration_ms: 1000, cost_usd: 0.5, criteria },
    rec: {
      key, benchmark, subject, repeat, status: "done", steps: [], judges, input_tokens: 10, output_tokens: 20, finished_at: "2026-12-11T00:10:00.000Z",
      subject_info: { label: subject, harness: "omp", model: "m", agent: null, thinking: null, args: [], command: null, env: { SECRET: "v" } },
    } as unknown as RunRecord,
  };
}

const fixture = [
  run(A, "s1", 1, [judge("j1", { correctness: 5, tests: 4 }), judge("j2", { correctness: 3, tests: 4 })]),
  run(A, "s1", 2, [judge("j1", { correctness: 4, tests: 2 }), judge("j2", { correctness: 1, tests: 1 }, "failed")]),
  run(B, "s1", 1, [judge("j1", { correctness: 2 }), judge("j2", { correctness: 2 })]),
  run(A, "s2", 1, [judge("j1", { correctness: 5, tests: 3 }), judge("j2", { correctness: 5, tests: 5 })]),
  run(B, "s2", 1, [judge("j1", { correctness: 3 })]),
];

const nullMean = { runs: 0, scored: 0, score: null, checks: null, judge: null, spread: null };
const summary: Summary = {
  experiment: "e",
  timestamp: "20261211-000000",
  dir: "/nowhere",
  status: "done",
  started_at: "2026-12-11T00:00:00.000Z",
  finished_at: "2026-12-11T00:20:00.000Z",
  parallel: 0,
  counts: { done: 5 },
  subjects: [{ label: "s1", ...nullMean }, { label: "s2", ...nullMean }],
  benchmarks: [{ id: A, title: "a", ...nullMean }, { id: B, title: "b", ...nullMean }],
  cells: [],
  rubrics: {
    [A]: [{ id: "correctness", name: "Correct", weight: 3, description: "Whether the result is right." }, { id: "tests", name: "Tests", weight: 2, description: null }],
    [B]: [{ id: "correctness", name: "Correctness", weight: 1, description: null }],
  },
  runs: fixture.map((f) => f.run),
};
const records = new Map(fixture.map((f) => [f.rec.key, f.rec]));
const cells = criterionCells(summary, records, ["j1", "j2"]);
function find<T extends { criterion: string; subject: string; benchmark?: string }>(list: T[], criterion: string, subject: string, benchmark?: string): T | undefined {
  return list.find((c) => c.criterion === criterion && c.subject === subject && c.benchmark === benchmark);
}

describe("criterion cells", () => {
  test("per benchmark: bench's summary means, per-judge means, and the spread over runs and judges", () => {
    expect(find(cells.by_benchmark, "correctness", "s1", A)).toEqual({
      benchmark: A, criterion: "correctness", name: "Correct", weight: 3, subject: "s1",
      mean: 4, // runs 4 (5, 3) and 4 (j1 only: j2 failed)
      spread: 2, // 5 − 3
      judges: { j1: 4.5, j2: 3 },
      runs: [`${A.replaceAll("/", "__")}/s1/r1`, `${A.replaceAll("/", "__")}/s1/r2`],
    });
    for (const m of criterionMeans(summary)) expect(find(cells.by_benchmark, m.criterion, m.subject, m.benchmark)?.mean).toBe(m.mean);
  });

  test("over the run: rubric lines pool by id across benchmarks with their mean weight", () => {
    const c = find(cells.criteria, "correctness", "s1")!;
    expect(c.weight).toBe(2);
    expect(c.name).toBe("Correct");
    expect(c.mean).toBeCloseTo((4 + 4 + 2) / 3);
    expect(c.spread).toBe(3); // 5 − 2
    expect(c.judges.j1).toBeCloseTo((5 + 4 + 2) / 3);
    expect(c.judges.j2).toBe(2.5);
    expect(c.runs).toHaveLength(3);
    // `tests` exists only in A, so B's runs stay out of it.
    expect(find(cells.criteria, "tests", "s1")).toMatchObject({ weight: 2, mean: 3, spread: 2, runs: [`${A.replaceAll("/", "__")}/s1/r1`, `${A.replaceAll("/", "__")}/s1/r2`] });
    expect(find(cells.criteria, "correctness", "s2")).toMatchObject({ mean: 4, spread: 2, judges: { j1: 4, j2: 5 } });
  });

  test("spread is null with one score, and 0 when two judges agree", () => {
    expect(find(cells.by_benchmark, "correctness", "s2", B)).toMatchObject({ mean: 3, spread: null, judges: { j1: 3, j2: null } });
    expect(find(cells.by_benchmark, "correctness", "s2", A)).toMatchObject({ mean: 5, spread: 0 });
  });

  test("the report carries the cells, judge scores, tokens, levels, and a shared scoring", () => {
    const r = runReport({
      entry: { experiment: "e", timestamp: summary.timestamp, dir: "/nowhere", summary },
      status: "done",
      prev: "e/20261210-000000",
      records,
      tests: [
        { benchmark: A, judges: [{ label: "j1", harness: "omp", model: "m-j1" } as never], scoring: { checks: 1, judge: 1 } },
        { benchmark: B, scoring: { checks: 1, judge: 1 } },
      ],
    });
    expect(r.criteria).toEqual(cells.criteria);
    expect(r.judges.map((j) => j.label)).toEqual(["j1", "j2"]);
    expect(r.levels).toEqual({ [A]: "easy", [B]: "hard" });
    expect(r.areas).toEqual({ [A]: "coding", [B]: "docs" });
    expect(r.scoring).toEqual({ checks: 1, judge: 1 });
    expect(r.wall_ms).toBe(20 * 60_000);
    expect(r.cost_usd).toBe(2.5);
    expect(r.run_tokens[fixture[0].rec.key]).toEqual({ input: 10, output: 20 });
    expect(r.judge_scores[fixture[1].rec.key]).toEqual({ j1: 50, j2: 50 });
    expect(r.pid).toBeNull();
    expect(r.subject_info.s1.env).toEqual(["SECRET"]);
    expect(JSON.stringify(r)).not.toContain('"v"');
    expect(r.rubrics[A][0].description).toBe("Whether the result is right.");
  });

  test("run detail criteria carry the rubric description", () => {
    const d = runDetail(summary, fixture[0].rec, [], []);
    expect(d.judge_details[0].criteria.map((c) => [c.id, c.description])).toEqual([["correctness", "Whether the result is right."], ["tests", null]]);
  });
});

describe("rubric descriptions of old summaries", () => {
  const old = { ...summary, rubrics: { [A]: [{ id: "correctness", name: "Correct", weight: 3 }, { id: "gone", name: "Gone", weight: 1 }], [B]: [{ id: "correctness", name: "C", weight: 1, description: null }], "x/y/z": [{ id: "a", name: "A", weight: 1 }] } } as unknown as Summary;
  const catalog = [
    { id: A, rubric: [{ id: "correctness", name: "Correct", weight: 3, description: "From the catalog.", guide: "" }] },
    { id: B, rubric: [{ id: "correctness", name: "C", weight: 1, description: "Newer text.", guide: "" }] },
  ];

  test("fills a missing description from the catalog when the benchmark and id still exist, else null", () => {
    const s = fillDescriptions(old, catalog);
    expect(s.rubrics[A].map((c) => c.description)).toEqual(["From the catalog.", null]);
    expect(s.rubrics["x/y/z"][0].description).toBeNull();
  });

  test("keeps a recorded description, null included", () => {
    expect(fillDescriptions(old, catalog).rubrics[B][0].description).toBeNull();
    expect(fillDescriptions(summary, catalog).rubrics[A][0].description).toBe("Whether the result is right.");
  });
});

describe("result status", () => {
  const running: Summary = { ...summary, status: "running", finished_at: null };

  test("interrupted when the summary says running but its pid is gone", () => {
    expect(resultStatus({ ...running, pid: 123 }, () => false)).toBe("interrupted");
    expect(resultStatus({ ...running, pid: 123 }, () => true)).toBe("running");
    expect(resultStatus(running, () => false)).toBe("running");
    expect(resultStatus({ ...summary, pid: 123 }, () => false)).toBe("done");
  });

  test("a gone process, or a live process that is not bench run, does not count as the run", async () => {
    const gone = Bun.spawn(["true"]);
    await gone.exited;
    expect(isBenchRun(gone.pid)).toBe(false);
    expect(resultStatus({ ...running, pid: gone.pid })).toBe("interrupted");
    expect(isBenchRun(process.pid)).toBe(false);
    // A bash with a `bench run` argv. It prints once it runs, and the test reads that line instead of
    // waiting a fixed time; on SIGTERM it stops its sleep too.
    const script = 'sleep 30 >/dev/null & trap "kill $!; exit" TERM; echo up; wait';
    const bench = Bun.spawn(["bash", "-c", script, "bench", "run", "experiments/x.yaml"], { stdout: "pipe" });
    try {
      await bench.stdout.getReader().read();
      expect(isBenchRun(bench.pid)).toBe(true);
      expect(resultStatus({ ...running, pid: bench.pid })).toBe("running");
    } finally {
      bench.kill();
      await bench.exited;
    }
    expect(resultStatus({ ...running, pid: bench.pid })).toBe("interrupted");
  });
});

test("estimates sum each planned run's past mean and divide wall time by the runs at once", () => {
  const past = [
    { id: "x#1", benchmark: A, subject: "s1", subject_cost_usd: 1, judge_cost_usd: 0.5, wall_ms: 100 },
    { id: "x#2", benchmark: A, subject: "s1", subject_cost_usd: 3, judge_cost_usd: null, wall_ms: 300 },
    { id: "x#3", benchmark: A, subject: "s2", subject_cost_usd: null, judge_cost_usd: null, wall_ms: 50 },
  ];
  const plans = [{ benchmark: A, subject: "s1" }, { benchmark: A, subject: "s1" }, { benchmark: B, subject: "s1" }];
  // Each s1 run: subject mean 2, judge mean 0.5 (one judge cost reported); B has no past run.
  expect(estimateRuns(plans, 2, past)).toEqual({ cost_usd: 5, subject_cost_usd: 4, judge_cost_usd: 1, wall_ms: 200, basis: 2 });
  expect(estimateRuns([{ benchmark: A, subject: "s2" }], 0, past)).toEqual({ cost_usd: null, subject_cost_usd: null, judge_cost_usd: null, wall_ms: 50, basis: 1 });
  expect(estimateRuns(plans.slice(2), 1, past)).toEqual({ cost_usd: null, subject_cost_usd: null, judge_cost_usd: null, wall_ms: null, basis: 0 });
});

describe("spend", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bench-report-test-"));
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const paid = (j: JudgeResult, cost: number | null): JudgeResult => ({ ...j, cost_usd: cost });
  const made = [
    run(A, "s1", 1, [paid(judge("j1", { correctness: 4 }), 0.4), paid(judge("j2", { correctness: 4 }), 0)]),
    run(A, "s2", 1, [paid(judge("j1", { correctness: 3 }), 0.6), paid(judge("j2", { correctness: 3 }), null)]),
    run(B, "s2", 1, []),
  ];
  const subjectCost = [0, null, 1.5];
  const runs = made.map((m, i) => ({ ...m.run, cost_usd: subjectCost[i] }));
  const recs = new Map(made.map((m, i) => [m.rec.key, { ...m.rec, cost_usd: subjectCost[i] }]));
  const entry: ResultEntry = { experiment: "e", timestamp: summary.timestamp, dir: tmp, summary: { ...summary, runs } };
  for (const rec of recs.values()) {
    fs.mkdirSync(path.join(tmp, "runs", rec.key), { recursive: true });
    fs.writeFileSync(path.join(tmp, "runs", rec.key, "run.json"), JSON.stringify(rec));
  }

  test("the total adds the judges' spend; each subject keeps its own spend apart from its judging", () => {
    const row = resultRow(entry, [entry], "done", {}, recs);
    expect(row.subject_cost_usd).toBe(1.5);
    expect(row.judge_cost_usd).toBeCloseTo(1);
    expect(row.cost_usd).toBeCloseTo(2.5);
    expect(row.subjects.map(({ label, cost_usd, judge_cost_usd }) => ({ label, cost_usd, judge_cost_usd }))).toEqual([
      { label: "s1", cost_usd: 0, judge_cost_usd: 0.4 },
      { label: "s2", cost_usd: 1.5, judge_cost_usd: 0.6 },
    ]);
  });

  test("the report has the same totals, run_cost of the subject alone, and run_judge_cost apart", () => {
    const r = runReport({ entry, status: "done", prev: null, records: recs, tests: [] });
    expect([r.cost_usd, r.subject_cost_usd, r.judge_cost_usd].map((x) => Math.round(x! * 100) / 100)).toEqual([2.5, 1.5, 1]);
    expect(r.run_cost).toEqual({ [runs[0].key]: 0, [runs[1].key]: null, [runs[2].key]: 1.5 });
    expect(r.run_judge_cost).toEqual({ [runs[0].key]: 0.4, [runs[1].key]: 0.6, [runs[2].key]: null });
  });

  test("past runs for estimates cost the subject plus its judges", () => {
    expect(pastRuns([entry]).map((p) => [p.subject_cost_usd, p.judge_cost_usd])).toEqual([[0, 0.4], [null, 0.6], [1.5, null]]);
    const est = estimateRuns([{ benchmark: A, subject: "s1" }, { benchmark: A, subject: "s2" }], 1, pastRuns([entry]));
    expect([est.cost_usd, est.subject_cost_usd, est.judge_cost_usd]).toEqual([1, 0, 1]);
  });

  test("no cost anywhere stays null", () => {
    const none = new Map([...recs].map(([k, rec]) => [k, { ...rec, judges: rec.judges.map((j) => paid(j, null)) }]));
    const row = resultRow({ ...entry, summary: { ...entry.summary, runs: runs.map((r) => ({ ...r, cost_usd: null })) } }, [], "done", {}, none);
    expect([row.cost_usd, row.subject_cost_usd, row.judge_cost_usd]).toEqual([null, null, null]);
  });
});

test("a benchmark's criteria come from the latest finished run that judged it, not a live or interrupted one", () => {
  const entry = (timestamp: string, status: Summary["status"], pid: number | undefined, judged: boolean): ResultEntry => ({
    experiment: "e",
    timestamp,
    dir: "/nowhere",
    summary: { ...summary, timestamp, status, pid, runs: summary.runs.map((r) => (judged ? r : { ...r, criteria: {} })) },
  });
  const alive = (pid: number) => pid === 1;
  const pick = (entries: ResultEntry[]) => benchmarkCriteria(entries, A, alive).find((c) => c.criterion === "correctness" && c.subject === "s1")?.mean ?? null;
  const live = entry("20261211-000300", "running", 1, true);
  const interrupted = entry("20261211-000200", "running", 2, true);
  const unjudged = entry("20261211-000100", "cancelled", undefined, false);
  const done = entry("20261211-000000", "done", undefined, true);
  expect(pick([live, interrupted, unjudged, done])).toBe(4);
  // No finished run judged it: the latest finished one, though its cells are empty.
  expect(pick([live, interrupted, unjudged])).toBeNull();
  expect(benchmarkCriteria([live, interrupted, unjudged], A, alive).length).toBeGreaterThan(0);
  // No finished run at all: the latest that judged it.
  expect(pick([live, interrupted])).toBe(4);
  expect(pick([])).toBeNull();
});
