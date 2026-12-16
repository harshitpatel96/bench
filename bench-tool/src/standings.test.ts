import { describe, expect, test } from "bun:test";
import type { RowRun } from "./ui/report";
import { type StandingRun, type StandingSubject, computeStandings, mergedModel, minBenchmarks } from "./standings";

const NOW = Date.parse("2026-12-15T00:00:00Z");
const daysAgo = (d: number) => new Date(NOW - d * 86_400_000).toISOString();

const omp = (model: string, extra: Partial<StandingSubject> = {}): StandingSubject => ({ harness: "omp", model, agent: null, thinking: "high", ...extra });

/** An experiment run: `cells` are [benchmark, subject label, score] (a number for a done run, or a status). */
function xr(ref: string, subjects: Record<string, StandingSubject>, cells: [string, string, number | RowRun["status"]][], opts: { at?: string; status?: StandingRun["status"] } = {}): StandingRun {
  return {
    ref,
    started_at: opts.at ?? daysAgo(1),
    status: opts.status ?? "done",
    subjects,
    runs: cells.map(([benchmark, subject, v]) => ({ benchmark, subject, status: typeof v === "number" ? "done" : v, score: typeof v === "number" ? v : null })),
    cost: { subjects: 1, judges: 2 },
  };
}

const bms = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `a/easy/b${i}` }));
const run = (runs: StandingRun[], opts: { benchmarks?: number; minShare?: number; window?: "30d" | "90d" | "all" } = {}) =>
  computeStandings({ runs, benchmarks: bms(opts.benchmarks ?? 2), minShare: opts.minShare ?? 0.5, window: opts.window ?? "all", now: NOW });

describe("model ids", () => {
  test("provider, region, vendor and version suffixes go; aliases stay", () => {
    expect(mergedModel("bedrock-dual/global.openai.gpt-6.2-sol")).toBe("gpt-6.2-sol");
    expect(mergedModel("amazon-bedrock/us.openai.gpt-6.2-sol")).toBe("gpt-6.2-sol");
    expect(mergedModel("kiro/amazon-ergo")).toBe("amazon-ergo");
    expect(mergedModel("amazon-bedrock/global.anthropic.claude-fable-5-v1:0")).toBe("claude-fable-5");
    expect(mergedModel("global.anthropic.claude-opus-5-5[1m]")).toBe(mergedModel("bedrock-dual/global.anthropic.claude-opus-5-5"));
    expect(mergedModel("opus")).toBe("opus");
  });

  test("one model served by two providers is one row with both raw ids", () => {
    const s = run([
      xr("e/1", { a: omp("bedrock-dual/global.openai.gpt-6.2-sol"), b: omp("kiro/grok-4.7") }, [["a/easy/b0", "a", 90], ["a/easy/b0", "b", 80]]),
      xr("e/2", { c: omp("amazon-bedrock/us.openai.gpt-6.2-sol"), b: omp("kiro/grok-4.7") }, [["a/easy/b1", "c", 90], ["a/easy/b1", "b", 80]]),
    ]);
    const gpt = s.models.find((m) => m.key === "gpt-6.2-sol")!;
    expect(gpt.raw_ids).toEqual(["amazon-bedrock/us.openai.gpt-6.2-sol", "bedrock-dual/global.openai.gpt-6.2-sol"]);
    expect([gpt.rank, gpt.w, gpt.l, gpt.t, gpt.benchmarks, gpt.runs]).toEqual([1, 2, 0, 0, 2, 2]);
    // Same harness, model, agent and thinking: labels a and c are one setup.
    expect(s.setups.find((x) => x.model === "gpt-6.2-sol")!.labels).toEqual(["a", "c"]);
    expect(s.met).toEqual({ "gpt-6.2-sol": { "grok-4.7": { w: 2, l: 0, t: 0 } }, "grok-4.7": { "gpt-6.2-sol": { w: 0, l: 2, t: 0 } } });
  });
});

describe("head to head", () => {
  test("a gap under 1 point is a tie, half a win; the mean counts each benchmark once", () => {
    const s = run([
      xr("e/1", { a: omp("m/a"), b: omp("m/b") }, [["a/easy/b0", "a", 80], ["a/easy/b0", "b", 80.6], ["a/easy/b1", "a", 90], ["a/easy/b1", "b", 70]]),
      xr("e/2", { a: omp("m/a"), b: omp("m/b") }, [["a/easy/b1", "a", 70], ["a/easy/b1", "b", 75]]),
    ]);
    const a = s.models.find((m) => m.key === "a")!;
    expect([a.w, a.l, a.t, a.comparisons, a.win_rate]).toEqual([1, 1, 1, 3, 0.5]);
    // b0: 80; b1: mean of 90 and 70 over the two experiment runs.
    expect(a.mean).toBe((80 + 80) / 2);
    expect(a.per_benchmark["a/easy/b1"]).toEqual({ score: 80, runs: 2, w: 1, l: 1, t: 0 });
  });

  test("failed, judge_failed, timeout and cancelled runs are neither wins nor losses", () => {
    const s = run([
      xr("e/1", { a: omp("m/a"), b: omp("m/b") }, [
        ["a/easy/b0", "a", 90],
        ["a/easy/b0", "b", "failed"],
        ["a/easy/b1", "a", "judge_failed"],
        ["a/easy/b1", "b", 60],
      ]),
    ]);
    expect(s.models.map((m) => [m.key, m.comparisons, m.unranked_reason])).toEqual([
      ["a", 0, "no head-to-head: never met another model"],
      ["b", 0, "no head-to-head: never met another model"],
    ]);
  });

  test("a model that only failed is listed unranked with its reason", () => {
    const s = run([xr("e/1", { a: omp("m/a"), g: omp("m/glm") }, [["a/easy/b0", "a", 90], ["a/easy/b0", "g", "failed"], ["a/easy/b1", "g", "failed"]])]);
    expect(s.models.find((m) => m.key === "glm")!.unranked_reason).toBe("all 2 failed");
  });

  test("runs of an experiment run still going do not count, but the stats show it live", () => {
    const s = run([xr("e/1", { a: omp("m/a"), b: omp("m/b") }, [["a/easy/b0", "a", 90], ["a/easy/b0", "b", 80], ["a/easy/b1", "a", "running"]], { status: "running" })]);
    expect(s.models).toEqual([]);
    expect(s.stats).toMatchObject({ experiment_runs: 1, live: 1, agent_runs: 3, live_now: { ref: "e/1", finished: 2, total: 3 }, best_model: null });
  });
});

describe("ranking", () => {
  test("two pairs that never met are ranked provisionally, in two groups", () => {
    const s = run([
      xr("e/1", { a: omp("m/a"), b: omp("m/b") }, [["a/easy/b0", "a", 90], ["a/easy/b0", "b", 50], ["a/easy/b1", "a", 90], ["a/easy/b1", "b", 50]]),
      xr("e/2", { c: omp("m/c"), d: omp("m/d") }, [["a/easy/b0", "c", 80], ["a/easy/b0", "d", 40], ["a/easy/b1", "c", 70], ["a/easy/b1", "d", 40]]),
    ]);
    // Equal win rates order by mean.
    expect(s.models.map((m) => [m.key, m.rank, m.group, m.provisional])).toEqual([
      ["a", 1, 0, true],
      ["c", 2, 1, true],
      ["b", 3, 0, true],
      ["d", 4, 1, true],
    ]);
    expect(s.stats.best_model).toMatchObject({ key: "a", provisional: true });
    expect(s.stats.worst_model).toMatchObject({ key: "d", provisional: true });
    expect(s.met.a).toEqual({ b: { w: 2, l: 0, t: 0 } });
  });

  test("the minimum is max(2, ceil(share × benchmarks)); below it a row is unranked and never best", () => {
    expect([minBenchmarks(0.5, 10), minBenchmarks(0.5, 3), minBenchmarks(0.25, 1), minBenchmarks(0.3, 0)]).toEqual([5, 2, 2, 2]);
    const cells: [string, string, number][] = [];
    for (let i = 0; i < 4; i++) cells.push([`a/easy/b${i}`, "a", 90], [`a/easy/b${i}`, "b", 50]);
    const s = run([xr("e/1", { a: omp("m/a"), b: omp("m/b") }, cells)], { benchmarks: 10 });
    expect(s.min_benchmarks).toBe(5);
    expect(s.models.map((m) => [m.rank, m.unranked_reason])).toEqual([
      [null, "ran 4 of 10, needs 5"],
      [null, "ran 4 of 10, needs 5"],
    ]);
    expect(s.stats.best_model).toBeNull();
    expect(run([xr("e/1", { a: omp("m/a"), b: omp("m/b") }, cells)], { benchmarks: 10, minShare: 0.4 }).stats.best_model).toMatchObject({ key: "a" });
  });
});

describe("harnesses", () => {
  test("only the same model in two harnesses makes a pair; the effect is the mean difference", () => {
    const claude = (model: string): StandingSubject => ({ harness: "claude", model, agent: null, thinking: null });
    const s = run([
      xr("e/1", { o: omp("bedrock-dual/global.anthropic.claude-opus-5"), c: claude("us.anthropic.claude-opus-5-v1:0"), x: omp("m/x") }, [
        ["a/easy/b0", "o", 90],
        ["a/easy/b0", "c", 80],
        ["a/easy/b0", "x", 10],
        ["a/easy/b1", "o", 70],
        ["a/easy/b1", "c", 74],
      ]),
    ]);
    expect(s.harnesses.map((h) => [h.key, h.rank, h.w, h.l, h.effect, h.models])).toEqual([
      ["omp", 1, 1, 1, 3, 1],
      ["claude", 2, 1, 1, -3, 1],
    ]);
    expect(s.stats.harness_note).toBeNull();
    const single = run([xr("e/1", { a: omp("m/a"), b: omp("m/b") }, [["a/easy/b0", "a", 90], ["a/easy/b0", "b", 80]])]);
    expect([single.harnesses, single.stats.harness_note]).toEqual([[], "only omp has run"]);
  });
});

describe("window and season", () => {
  test("30d leaves out older experiment runs; the season skips single-subject runs", () => {
    const runs = [
      xr("e/old", { a: omp("m/a"), b: omp("m/b") }, [["a/easy/b0", "a", 60], ["a/easy/b0", "b", 90], ["a/easy/b1", "a", 60], ["a/easy/b1", "b", 90]], { at: daysAgo(40) }),
      xr("e/new", { a: omp("m/a"), b: omp("m/b") }, [["a/easy/b0", "a", 90], ["a/easy/b0", "b", 60], ["a/easy/b1", "a", 90], ["a/easy/b1", "b", 60]], { at: daysAgo(2) }),
      xr("smoke/1", { a: omp("m/a") }, [["a/easy/b0", "a", 100]], { at: daysAgo(1) }),
    ];
    const month = run(runs, { window: "30d" });
    expect(month.stats.experiment_runs).toBe(2);
    expect(month.models.map((m) => [m.key, m.w, m.l])).toEqual([
      ["a", 2, 0],
      ["b", 0, 2],
    ]);
    const all = run(runs);
    expect(all.models.map((m) => [m.key, m.w, m.l])).toEqual([
      ["a", 2, 2],
      ["b", 2, 2],
    ]);
    expect(all.season.models.find((l) => l.key === "a")!.points.map((p) => [p.ref, p.mean])).toEqual([
      ["e/old", 60],
      ["e/new", 90],
    ]);
    expect(all.stats.spend).toEqual({ subjects: 3, judges: 6 });
  });
});
