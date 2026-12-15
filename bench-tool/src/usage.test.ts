// Usage, rate limits, judge_failed and the run log, with the command harness (no model runs) and
// with omp streams written by hand.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { TOOL_DIR } from "./config";
import { readEvents } from "./events";
import { type SummaryRun, meanOf } from "./results";
import type { RunRecord } from "./types";
import { runProblems } from "./ui/report";

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bench-usage-test-")));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

function write(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function run(status: SummaryRun["status"], score: number | null, checks: number | null, subject = "s"): SummaryRun {
  return { key: `b/${subject}/r1`, benchmark: "b", subject, repeat: 1, status, error: null, score, checks_score: checks, judge_score: null, judge_spread: null, duration_ms: null, cost_usd: null, criteria: {} };
}

describe("means", () => {
  test("judge_failed runs keep their checks but give no score", () => {
    const m = meanOf([run("done", 80, 100), run("judge_failed", null, 50)]);
    expect(m).toMatchObject({ runs: 2, scored: 1, score: 80, checks: 75 });
  });

  test("failed runs count next to a scored done run, as before", () => {
    expect(meanOf([run("done", 80, 100), run("failed", 20, 20)]).score).toBe(50);
  });

  test("a subject with only failed and judge_failed runs has no score, so it cannot be best", () => {
    const m = meanOf([run("failed", 20, 20), run("failed", 25, 25), run("judge_failed", null, 100)]);
    expect(m.score).toBeNull();
    expect(m.scored).toBe(0);
    expect(m.checks).toBeCloseTo(48.33, 1);
  });
});

describe("end to end, with no model calls", () => {
  const root = path.join(tmp, "root");
  const flags = path.join(tmp, "flags");
  const bin = path.join(tmp, "bin");
  const env = {
    ...process.env,
    HOME: path.join(tmp, "home"),
    BENCH_ROOT: root,
    BENCH_WORK: path.join(tmp, "work"),
    BENCH_CONFIG_DIR: path.join(tmp, "config"),
    XDG_CACHE_HOME: path.join(tmp, "cache"),
    BENCH_RATE_WAIT_MS: "0",
    PATH: `${bin}:${process.env.PATH}`,
  };
  const cli = (args: string[]) => Bun.spawnSync([process.execPath, path.join(TOOL_DIR, "src", "cli.ts"), ...args], { cwd: root, env, stdout: "pipe", stderr: "pipe" });

  beforeAll(() => {
    const dir = path.join(root, "t", "easy", "b");
    write(path.join(root, "bench.yaml"), "name: usage\nresults: results\n");
    write(path.join(dir, "benchmark.yaml"), "title: Write out.txt\ntimeout_sec: 60\nchecks:\n  - { id: out, run: test -f out.txt, timeout_sec: 10 }\n");
    write(path.join(dir, "rubric.md"), "## quality: Quality (weight 1)\n5: good.\n1: bad.\n");
    write(path.join(dir, "prompts", "prompt.md"), "Write out.txt.\n");
    write(path.join(dir, "code", "README"), "start\n");
    fs.mkdirSync(flags, { recursive: true });
    // A stand-in omp whose every model call fails the way an expired AWS token does.
    const failing = JSON.stringify({ type: "message_end", message: { role: "assistant", content: [], stopReason: "error", errorMessage: "Bedrock HTTP 403: The security token included in the request is invalid", usage: { input: 0, output: 0, totalTokens: 0 } } });
    write(path.join(bin, "omp"), `#!/bin/sh\necho '${failing}'\nexit 1\n`);
    fs.chmodSync(path.join(bin, "omp"), 0o755);
  });

  test("the model check stops bench run on a model it cannot reach, naming the harness's error", () => {
    const judge = "{ label: j, harness: omp, model: some/model }";
    write(path.join(root, "experiments", "pf.yaml"), `name: pf\nparallel: 0\ndefaults:\n  subjects: [{ label: s, harness: command, command: [sh, -c, "echo hi > out.txt"] }]\n  judges: [${judge}]\n  sandbox: none\n  judge_sandbox: none\ntests:\n  - benchmark: t/easy/b\n`);
    const r = cli(["check", "experiments/pf.yaml", "--probe", "--json"]);
    const out = JSON.parse(r.stdout.toString());
    expect(out.models).toEqual([{ harness: "omp", model: "some/model", ok: false, message: "Bedrock HTTP 403: The security token included in the request is invalid", cached: false }]);
    expect(out.problems.filter((p: { code: string }) => p.code === "model-unreachable").map((p: { path: string }) => p.path)).toEqual(["tests[0].judges[0].model"]);
    const run = cli(["run", "experiments/pf.yaml"]);
    expect(run.exitCode).not.toBe(0);
    expect(`${run.stderr}`).toContain('judge "j" (omp, some/model) cannot reach its model: Bedrock HTTP 403');
    expect(fs.existsSync(path.join(root, "results", "pf"))).toBe(false);
  }, 60_000);

  test("a subject that hits 429 twice waits twice and finishes; a judge with no verdict makes the run judge_failed", () => {
    // Counts its calls in a flag file: the first two print a rate limit and fail.
    const subject = `{ label: s, harness: command, command: [sh, -c, "n=$(cat ${flags}/n 2>/dev/null || echo 0); n=$((n+1)); echo $n > ${flags}/n; if [ $n -le 2 ]; then echo 'HTTP 429 Too many requests' >&2; exit 1; fi; echo hi > out.txt"] }`;
    const judge = `{ label: j, harness: command, command: [sh, -c, "exit 1"] }`;
    write(path.join(root, "experiments", "rl.yaml"), `name: rl\nparallel: 0\ndefaults:\n  subjects: [${subject}]\n  judges: [${judge}]\n  sandbox: none\n  judge_sandbox: none\ntests:\n  - benchmark: t/easy/b\n`);
    cli(["run", "experiments/rl.yaml"]);
    const resDir = path.join(root, "results", "rl");
    const ts = fs.readdirSync(resDir).sort().at(-1)!;
    const rec = JSON.parse(fs.readFileSync(path.join(resDir, ts, "runs", "t__easy__b", "s", "r1", "run.json"), "utf8")) as RunRecord;
    expect(fs.readFileSync(path.join(flags, "n"), "utf8").trim()).toBe("3");
    expect(rec.rate_limited?.map((w) => [w.who, w.message])).toEqual([
      ["subject", "HTTP 429 Too many requests"],
      ["subject", "HTTP 429 Too many requests"],
    ]);
    expect(rec.status).toBe("judge_failed");
    expect(rec.score).toBeNull();
    expect(rec.checks_score).toBe(100);
    const summary = JSON.parse(fs.readFileSync(path.join(resDir, ts, "summary.json"), "utf8"));
    expect(summary.counts).toEqual({ judge_failed: 1 });
    expect(summary.subjects[0]).toMatchObject({ score: null, checks: 100 });
  }, 60_000);
});

describe("problems of an old run", () => {
  test("a failed run whose transcript names a 429 groups as rate_limited with Retry", () => {
    const dir = path.join(tmp, "old");
    const key = "b/s/r1";
    write(path.join(dir, "runs", key, "transcript.md"), "> hi\n! error: Kiro HTTP 429 ThrottlingException: Too many requests\n");
    const r = { ...run("failed", null, 0), error: "the subject exited with code 1" };
    const s = { runs: [r] } as unknown as Parameters<typeof runProblems>[0];
    expect(runProblems(s, new Map(), dir)).toEqual([
      { kind: "rate_limited", count: 1, message: "Kiro HTTP 429 ThrottlingException: Too many requests", sample_keys: [key], action: "retry" },
    ]);
  });
});

describe("run log", () => {
  const assistant = (usage: object, extra: object = {}) =>
    JSON.stringify({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: "ok" }], timestamp: 2000, usage, ...extra } });

  test("reads omp events incrementally, keeps Kiro tokens null, and skips a failed request's zeros", () => {
    const dir = path.join(tmp, "log");
    write(path.join(dir, "run.json"), JSON.stringify({ status: "running", started_at: new Date(1000).toISOString(), steps: [], judges: [] }));
    write(path.join(dir, "prompt.md"), "Do it.\n");
    const kiro = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, tokensMissing: true, contextTokens: 900, credits: { cost: 0.5 } };
    const failed = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { total: 0 } };
    write(path.join(dir, "raw.jsonl"), `${assistant(kiro)}\n${assistant(failed, { stopReason: "error", errorMessage: "boom" })}\n{"type":"mess`);
    const first = readEvents(dir);
    expect(first.done).toBe(false);
    const usage = first.events.filter((e) => e.kind === "usage");
    expect(usage).toHaveLength(1);
    expect(usage[0]).toMatchObject({ input_tokens: null, output_tokens: null, credits: 0.5, context_tokens: 900 });
    expect(first.events[0]).toMatchObject({ kind: "prompt", text: "Do it.\n" });
    // The half-written line finishes; only what follows the offset comes back.
    fs.appendFileSync(path.join(dir, "raw.jsonl"), `age_end","message":{"role":"assistant","content":[{"type":"text","text":"later"}],"timestamp":3000}}\n`);
    const next = readEvents(dir, { after: first.offset });
    expect(next.events.map((e) => e.kind)).toEqual(["message"]);
    expect(next.events[0]).toMatchObject({ text: "later" });
    expect(next.offset).toBeGreaterThan(first.offset);
  });

  test("a missing folder gives no events, never an error", () => {
    expect(readEvents(path.join(tmp, "nope"))).toEqual({ events: [], offset: 0, done: false });
  });
});
