// Retry and rerun, end to end with the command harness: subjects and judges are shell commands,
// so no model runs. Flag files steer them: `slow` makes the "slow" subject sleep, `judge-ok`
// makes the judge write a verdict (without it the judge fails).
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { TOOL_DIR } from "./config";
import type { Summary } from "./results";
import type { RunRecord } from "./types";
import { createHandler } from "./ui/server";

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bench-retry-test-")));
const home = path.join(tmp, "home");
const root = path.join(home, "root");
const flags = path.join(tmp, "flags");
const CLI = path.join(TOOL_DIR, "src", "cli.ts");
const saved = { HOME: process.env.HOME, BENCH_CONFIG_DIR: process.env.BENCH_CONFIG_DIR, BENCH_ROOT: process.env.BENCH_ROOT, BENCH_WORK: process.env.BENCH_WORK };
const env = { ...process.env, HOME: home, BENCH_ROOT: root, BENCH_WORK: path.join(tmp, "work"), BENCH_CONFIG_DIR: path.join(tmp, "config") };

function write(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function bench(id: string): void {
  const dir = path.join(root, ...id.split("/"));
  write(path.join(dir, "benchmark.yaml"), "title: Write out.txt\ntimeout_sec: 60\nchecks:\n  - { id: out, run: test -f out.txt, timeout_sec: 10 }\n");
  write(path.join(dir, "rubric.md"), "## quality: Quality (weight 1)\n5: good.\n1: bad.\n");
  write(path.join(dir, "prompts", "prompt.md"), "Write out.txt.\n");
  write(path.join(dir, "code", "README"), "start\n");
}

const verdict = JSON.stringify({ criteria: [{ id: "quality", score: 4, rationale: "ok" }], summary: "fine" });
const FAST = `{ label: fast, harness: command, command: [sh, -c, "echo hi > out.txt"] }`;
const slow = (extra = "") => `{ label: slow, harness: command, command: [sh, -c, "if [ -f ${flags}/slow ]; then sleep 30; fi; echo hi > out.txt"]${extra} }`;
// The verdict lives in a file: JSON inside the YAML string would need escaping.
const JUDGE = `{ label: j, harness: command, command: [sh, -c, "if [ -f ${flags}/judge-ok ]; then cp ${flags}/verdict.json judgement.json; fi"] }`;

function experiment(name: string, tests: string[], subjects = [FAST, slow()]): string {
  return `name: ${name}\nparallel: 0\ndefaults:\n  subjects: [${subjects.join(", ")}]\n  judges: [${JUDGE}]\n  sandbox: none\n  judge_sandbox: none\ntests:\n${tests.map((t) => `  - benchmark: ${t}\n`).join("")}`;
}

function run(args: string[]) {
  const r = Bun.spawnSync([process.execPath, CLI, ...args], { cwd: root, env, stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: `${r.stdout.toString()}${r.stderr.toString()}` };
}

function only(exp: string): string {
  const dir = path.join(root, "results", exp);
  const stamps = fs.readdirSync(dir).filter((s) => fs.existsSync(path.join(dir, s, "summary.json"))).sort();
  return path.join(dir, stamps.at(-1)!);
}

const summaryOf = (dir: string): Summary => JSON.parse(fs.readFileSync(path.join(dir, "summary.json"), "utf8"));
const recordOf = (dir: string, key: string): RunRecord => JSON.parse(fs.readFileSync(path.join(dir, "runs", key, "run.json"), "utf8"));
const statuses = (s: Summary) => Object.fromEntries(s.runs.map((r) => [r.key, r.status]));

/**
 * Waits for a condition that a separate `bench run` process makes true by writing files. The
 * process gives no event to await, so this polls its files; fake timers cannot reach another
 * process.
 */
async function until<T>(check: () => T | null, ms = 30_000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const v = check();
    if (v !== null) return v;
    if (Date.now() > deadline) throw new Error("timed out waiting for bench run");
    await Bun.sleep(50);
  }
}

beforeAll(() => {
  write(path.join(root, "bench.yaml"), "name: retry\nresults: results\n");
  for (const id of ["t/easy/b", "t/easy/c", "t/easy/d"]) bench(id);
  write(path.join(root, "experiments", "gate.yaml"), experiment("gate", ["t/easy/b", "t/easy/c"]));
  fs.mkdirSync(flags, { recursive: true });
  fs.writeFileSync(path.join(flags, "judge-ok"), "");
  fs.writeFileSync(path.join(flags, "verdict.json"), verdict);
});

afterAll(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe("retry in the same folder", () => {
  test("a cancelled run: refused while it runs; then only the runs that are not done run again", async () => {
    fs.writeFileSync(path.join(flags, "slow"), "");
    const child = Bun.spawn([process.execPath, CLI, "run", "experiments/gate.yaml"], { cwd: root, env, stdout: "pipe", stderr: "pipe" });
    const dir = await until(() => {
      try {
        const d = only("gate");
        return summaryOf(d).runs.find((r) => r.key === "t__easy__b/slow/r1")?.status === "running" ? d : null;
      } catch {
        return null; // No results folder yet.
      }
    });
    const refused = run(["run", "--resume", "gate"]);
    expect(refused.code).toBe(1);
    expect(refused.out).toContain("still running");
    child.kill("SIGINT");
    await child.exited;
    const before = summaryOf(dir);
    expect(before.status).toBe("cancelled");
    expect(statuses(before)).toEqual({ "t__easy__b/fast/r1": "done", "t__easy__b/slow/r1": "cancelled", "t__easy__c/fast/r1": "cancelled", "t__easy__c/slow/r1": "cancelled" });
    const kept = recordOf(dir, "t__easy__b/fast/r1");
    expect(kept.plan_hash).toMatch(/^[0-9a-f]{20}$/);

    fs.rmSync(path.join(flags, "slow"));
    const dry = JSON.parse(run(["run", "--resume", "gate", "--dry-run", "--json"]).out);
    expect(dry.retry).toEqual({ kept: 1, rejudged: 0, again: 3, dropped: 0, total: 4 });
    const r = run(["run", "--resume", "gate"]);
    expect(r.code).toBe(0);
    const after = summaryOf(dir);
    expect(after.status).toBe("done");
    expect(Object.values(statuses(after))).toEqual(["done", "done", "done", "done"]);
    expect(after.retries).toMatchObject([{ kept: 1, rejudged: 0, rerun: 3, dropped: 0, edited: false }]);
    expect(recordOf(dir, "t__easy__b/fast/r1").started_at).toBe(kept.started_at);
    expect(JSON.parse(fs.readFileSync(path.join(dir, "retries", "1", "t__easy__b/slow/r1", "run.json"), "utf8")).status).toBe("cancelled");
    expect(fs.existsSync(path.join(dir, "retries", "1", "t__easy__b/fast/r1"))).toBe(false);
    expect(run(["run", "--resume", "gate"]).out).toContain("nothing to retry");
  }, 120_000);

  test("after an edit: a changed subject runs again, the unchanged are kept, a removed test is dropped, an added one runs", () => {
    const dir = only("gate");
    write(path.join(root, "experiments", "gate-edit.yaml"), experiment("gate", ["t/easy/b", "t/easy/d"], [FAST, slow(", model: other")]));
    const dry = JSON.parse(run(["run", "experiments/gate-edit.yaml", "--resume", "gate", "--dry-run", "--json"]).out);
    expect(dry.retry).toEqual({ kept: 1, rejudged: 0, again: 3, dropped: 2, total: 4 });
    expect(run(["run", "experiments/gate-edit.yaml", "--resume", "gate"]).code).toBe(0);
    const s = summaryOf(dir);
    expect(Object.keys(statuses(s)).sort()).toEqual(["t__easy__b/fast/r1", "t__easy__b/slow/r1", "t__easy__d/fast/r1", "t__easy__d/slow/r1"]);
    expect(s.retries?.[1]).toMatchObject({ kept: 1, rerun: 3, dropped: 2, edited: true });
    expect(fs.existsSync(path.join(dir, "retries", "2", "t__easy__c/fast/r1", "run.json"))).toBe(true);
    expect(fs.existsSync(path.join(dir, "runs", "t__easy__c"))).toBe(false);
    const snap = fs.readFileSync(path.join(dir, "experiment.yaml"), "utf8");
    expect(snap).toContain("t/easy/d");
    expect(snap).not.toContain("t/easy/c");
  }, 120_000);

  test("re-judge only: a run whose subject finished but whose judge failed", () => {
    write(path.join(root, "experiments", "judged.yaml"), experiment("judged", ["t/easy/b"], [FAST]));
    fs.rmSync(path.join(flags, "judge-ok"));
    expect(run(["run", "experiments/judged.yaml"]).code).toBe(0);
    const dir = only("judged");
    const first = recordOf(dir, "t__easy__b/fast/r1");
    expect(first.judges[0].status).toBe("failed");
    fs.writeFileSync(path.join(flags, "judge-ok"), "");
    expect(JSON.parse(run(["run", "--resume", "judged", "--dry-run", "--json"]).out).retry).toEqual({ kept: 0, rejudged: 1, again: 0, dropped: 0, total: 1 });
    expect(run(["run", "--resume", "judged"]).code).toBe(0);
    const rec = recordOf(dir, "t__easy__b/fast/r1");
    expect(rec.judges.map((j) => [j.status, j.score])).toEqual([["done", 75]]);
    expect(rec.started_at).toBe(first.started_at);
    expect(rec.steps).toEqual(first.steps);
    expect(fs.existsSync(path.join(dir, "runs", "t__easy__b/fast/r1", "diff.patch"))).toBe(true);
    expect(fs.existsSync(path.join(dir, "retries", "1", "t__easy__b/fast/r1", "judges"))).toBe(true);
    expect(summaryOf(dir).runs[0].judge_score).toBe(75);
  }, 120_000);
});

describe("rerun in a new folder", () => {
  test("the snapshot again, with rerun_of", () => {
    const original = only("judged");
    expect(run(["run", "--rerun", "judged"]).code).toBe(0);
    const dir = only("judged");
    expect(dir).not.toBe(original);
    const s = summaryOf(dir);
    expect(s.rerun_of).toBe(`judged/${path.basename(original)}`);
    expect(Object.values(statuses(s))).toEqual(["done"]);
    expect(fs.readFileSync(path.join(dir, "experiment.yaml"), "utf8")).toContain(`source: ${path.join(root, "experiments", "judged.yaml")}`);
    // A run.json written before plan_hash: its hash comes from the snapshot, so the done run counts as kept.
    const file = path.join(dir, "runs", "t__easy__b/fast/r1", "run.json");
    const { plan_hash: _, ...old } = JSON.parse(fs.readFileSync(file, "utf8"));
    fs.writeFileSync(file, JSON.stringify(old));
    expect(run(["run", "--resume", `judged/${path.basename(dir)}`, "--dry-run"]).out).toContain("nothing to retry");
  }, 120_000);
});

describe("the API: editable, validate with from, launch with text", () => {
  beforeAll(() => {
    Object.assign(process.env, { HOME: home, BENCH_CONFIG_DIR: env.BENCH_CONFIG_DIR, BENCH_WORK: env.BENCH_WORK });
    delete process.env.BENCH_ROOT;
    write(path.join(tmp, "config", "projects.json"), JSON.stringify({ projects: [{ id: "r", name: "retry", path: root }] }));
  });
  const handle = createHandler({ port: 7467, uiDir: path.join(tmp, "ui") });
  const call = async (p: string, body?: unknown) => {
    const res = await handle(new Request(`http://127.0.0.1:7467${p}`, { method: body === undefined ? "GET" : "POST", headers: { host: "127.0.0.1:7467", "x-bench": "1" }, body: body === undefined ? undefined : JSON.stringify(body) }));
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };

  test("editable gives the snapshot as a document; validate with from counts the plan; a launch of an unsaved edit retries in place", async () => {
    const dir = only("gate");
    const ref = `gate/${path.basename(dir)}`;
    const ed = (await call(`/api/p/r/results/${ref}/editable`)).body as { text: string; selectors: Record<string, string[]>; include_disabled: boolean; source: string | null };
    expect(ed.source).toBe("experiments/gate-edit.yaml");
    expect(ed.text).toContain("t/easy/d");
    expect(ed.text).not.toContain("timeout_sec");
    const from = { ref, mode: "retry" };
    const same = await call("/api/p/r/experiments/validate", { text: ed.text, selectors: ed.selectors, from });
    expect((same.body.plan as Record<string, number>).again).toBe(0);
    expect((same.body.problems as { code: string }[]).map((p) => p.code)).toContain("nothing-to-retry");
    const edited = ed.text.replaceAll("label: fast", "label: quick");
    const v = await call("/api/p/r/experiments/validate", { text: edited, selectors: ed.selectors, from });
    expect(v.body.plan).toMatchObject({ kept: 2, rejudged: 0, again: 2, dropped: 2, total: 4 });
    expect(v.body.errors).toBe(0);
    const plain = await call("/api/p/r/experiments/validate", { text: edited, selectors: ed.selectors });
    expect(plain.body.revision).not.toBe(v.body.revision);
    expect((await call("/api/p/r/launch", { text: edited, selectors: ed.selectors, from, revision: plain.body.revision })).status).toBe(409);
    const rerun = await call("/api/p/r/experiments/validate", { text: edited, selectors: ed.selectors, from: { ref, mode: "rerun" } });
    expect(rerun.body.plan).toMatchObject({ kept: 0, again: 4, total: 4 });

    const launched = await call("/api/p/r/launch", { text: edited, selectors: ed.selectors, from, revision: v.body.revision });
    expect(launched.status).toBe(200);
    expect(launched.body.ref).toBe(ref);
    await until(() => (summaryOf(dir).status === "running" ? null : true));
    const s = summaryOf(dir);
    expect(s.status).toBe("done");
    expect(s.retries).toHaveLength(3);
    expect(Object.keys(statuses(s)).sort()).toEqual(["t__easy__b/quick/r1", "t__easy__b/slow/r1", "t__easy__d/quick/r1", "t__easy__d/slow/r1"]);
    expect(fs.readFileSync(path.join(dir, "experiment.yaml"), "utf8")).toContain(`source: ${path.join(root, "experiments", "gate-edit.yaml")}`);
    expect(fs.readdirSync(path.join(root, "results", "gate")).filter((n) => n.startsWith(".launch-"))).toEqual([]);
    expect(fs.existsSync(path.join(dir, "bench.log"))).toBe(true);
    const rows = (await handle(new Request("http://127.0.0.1:7467/api/p/r/results", { headers: { host: "127.0.0.1" } })).then((r) => r.json())) as { ref: string; retryable: boolean; retries: number }[];
    expect(rows.find((r) => r.ref === ref)).toMatchObject({ retryable: false, retries: 3 });
  }, 120_000);
});
