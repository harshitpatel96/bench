// Builds a fixtures BENCH_ROOT for the UI: copies of the real benchmark areas and of
// experiments/ plus quad-eval.yaml, and synthetic experiment-runs/ — three finished runs of
// quad-eval (4 subjects × 10 benchmarks × 2 repeats, a two-judge panel, failures and a
// timeout), one interrupted run, and one live run whose pid is a sleeper this script leaves.
//   bun bench-tool/ui/dev/make-fixtures.ts /tmp/bench-fixtures
import fs from "node:fs";
import path from "node:path";
import { loadCatalog } from "../../src/catalog";
import { repoRoot } from "../../src/config";
import { meanOf, type Summary, type SummaryRun, timestamp } from "../../src/results";
import type { Benchmark, CheckResult, JudgeResult, RunRecord, RunStatus, Subject } from "../../src/types";

const out = path.resolve(process.argv[2] ?? "/tmp/bench-fixtures");
const real = repoRoot();
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const area of ["coding", "code-review", "docs", "workflows"]) fs.cpSync(path.join(real, area), path.join(out, area), { recursive: true });
fs.cpSync(path.join(real, "experiments"), path.join(out, "experiments"), { recursive: true });

const SUBJECTS: Subject[] = [
  { label: "qwen", harness: "omp", model: "devdesk-gpu/qwen4-35b-a3b", agent: { name: "free-developer", source: "~/.omp/agent/agents/free-developer.md", sha256: "c5d923c6", applied: ["thinkingLevel"], not_applied: [] }, thinking: "high", args: [], command: null, env: {} },
  { label: "grok", harness: "omp", model: "kiro/grok-4.7", agent: { name: "grok", source: "~/.omp/agent/agents/grok.md", sha256: "9a1b22e0", applied: [], not_applied: [] }, thinking: "high", args: [], command: null, env: {} },
  { label: "fable", harness: "omp", model: "bedrock-dual/global.anthropic.claude-fable-5", agent: null, thinking: "auto", args: [], command: null, env: {} },
  { label: "sonnet", harness: "claude", model: "sonnet", agent: null, thinking: "high", args: [], command: null, env: {} },
];
const JUDGES = [
  { label: "fable-j", harness: "omp" as const, model: "bedrock-dual/global.anthropic.claude-fable-5", bias: 0.15 },
  { label: "grok-j", harness: "omp" as const, model: "kiro/grok-4.7", bias: -0.2 },
];
// Ability per subject in each of the three runs: grok climbs, sonnet slips in run 3.
const ABILITY: Record<string, number[]> = { qwen: [0.5, 0.52, 0.54], grok: [0.58, 0.62, 0.72], fable: [0.86, 0.87, 0.86], sonnet: [0.79, 0.83, 0.79] };
const COST: Record<string, number> = { qwen: 0, grok: 0.09, fable: 0.36, sonnet: 0.24 };
const LEVEL_DROP: Record<string, number> = { easy: 0, medium: 0.12, hard: 0.26 };

let seed = 20261211;
function rnd(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const noise = (s: number) => (rnd() + rnd() + rnd() - 1.5) * s;
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const write = (f: string, s: string) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, s);
};

const catalog = loadCatalog(real);
const benchmarks = catalog.benchmarks;

function transcript(bm: Benchmark, subj: Subject, ok: boolean): string {
  const lines = [`# ${bm.id} · ${subj.label}`, "", `→ bash: ls -R . | head -40`, `← ok (1.2k chars)`, "· thinking", `I'll read the task files first, then map every caller before changing anything.`, `→ read: README.md`, `← ok (812 chars)`, `→ bash: grep -rn "def " --include='*.py' . | head`, `← ok (640 chars)`, "· thinking", ok ? `The cause is in one place; fixing it there and adding a regression test that fails before the fix.` : `Trying a narrow patch for the reported input first.`, `→ edit: [src/main.py#A1B2] PUT 12.=18: …`, `← ok (409 chars)`, `→ bash: python3 -m unittest -q`, ok ? `← ok (96 chars)` : `← error: 2 failed, 14 passed`];
  if (bm.steps.length > 1) {
    for (const st of bm.steps.slice(1)) lines.push("", `# ${bm.id} · ${st.role}`, "", `→ read: review.md`, `← ok (2.1k chars)`, `Addressing each point of the review in turn.`);
  }
  lines.push("", ok ? `Done. The fix lives in one function and the new test fails on the old code.` : `Stopped: the remaining failure needs a larger change than the prompt allows.`);
  return lines.join("\n") + "\n";
}

const DIFF = `diff --git a/src/main.py b/src/main.py
index 1c76159..e1264e6 100644
--- a/src/main.py
+++ b/src/main.py
@@ -9,12 +9,14 @@ class Importer:
     def parse(self, line):
-        fields = line.split(",")
-        if fields and fields[0].startswith("\\ufeff"):
-            fields[0] = fields[0][1:]
-        return fields
+        reader = csv.reader([line])
+        return next(reader)
 
     def load(self, path):
-        with open(path, encoding="utf-8") as f:
+        # utf-8-sig drops the BOM that Excel writes.
+        with open(path, encoding="utf-8-sig", newline="") as f:
             return [self.parse(l) for l in f]
diff --git a/tests/test_main.py b/tests/test_main.py
new file mode 100644
index 0000000..3b18e51
--- /dev/null
+++ b/tests/test_main.py
@@ -0,0 +1,8 @@
+import unittest
+from src.main import Importer
+
+
+class TestQuoted(unittest.TestCase):
+    def test_comma_in_quotes(self):
+        self.assertEqual(Importer().parse('"a, b",c'), ["a, b", "c"])
+
`;

interface RunSpec { exp: string; stamp: string; run: number; status: Summary["status"]; pid?: number | null; partial?: number }

function buildRun(spec: RunSpec): void {
  const dir = path.join(out, "experiment-runs", spec.exp, spec.stamp);
  const started = new Date(Date.parse(`${spec.stamp.slice(0, 4)}-${spec.stamp.slice(4, 6)}-${spec.stamp.slice(6, 8)}T${spec.stamp.slice(9, 11)}:${spec.stamp.slice(11, 13)}:${spec.stamp.slice(13, 15)}`));
  let clock = started.getTime();
  const runs: SummaryRun[] = [];
  const records: RunRecord[] = [];
  const total = benchmarks.length * SUBJECTS.length * 2;
  let n = 0;
  for (const bm of benchmarks) {
    for (const subj of SUBJECTS) {
      for (let r = 1; r <= 2; r++) {
        n++;
        const key = `${bm.id.replaceAll("/", "__")}/${subj.label}/r${r}`;
        const ability = clamp(ABILITY[subj.label][spec.run] - (LEVEL_DROP[bm.level] ?? 0.1) * (subj.label === "qwen" ? 1.6 : 1) + noise(0.08), 0.02, 0.98);
        let status: RunStatus = "done";
        if (spec.partial !== undefined && n > spec.partial) status = n <= spec.partial + 3 ? "running" : "queued";
        else if (subj.label === "qwen" && bm.id === "coding/hard/order-pricing-refactor" && r === 2) status = "failed";
        else if (subj.label === "grok" && bm.id === "coding/medium/token-bucket-limiter" && r === 1 && spec.run === 2) status = "timeout";
        const finished = status === "done" || status === "failed" || status === "timeout";
        const duration = Math.round((240 + rnd() * 600 + (bm.level === "hard" ? 500 : 0)) * 1000 * (subj.label === "qwen" ? 1.7 : 1));
        const startAt = clock;
        clock += duration / 4;
        const checks: CheckResult[] = status === "done" ? bm.checks.map((c) => ({ id: c.id, name: c.name, passed: rnd() < ability + 0.15, exit_code: 0, duration_ms: Math.round(50 + rnd() * 4000), weight: c.weight })) : [];
        for (const c of checks) c.exit_code = c.passed ? 0 : 1;
        const wsum = checks.reduce((a, c) => a + c.weight, 0);
        const checks_score = checks.length ? (100 * checks.filter((c) => c.passed).reduce((a, c) => a + c.weight, 0)) / wsum : null;
        const judges: JudgeResult[] = status === "done" ? JUDGES.map((j) => {
          const criteria = bm.rubric.map((c) => ({ id: c.id, score: clamp(Math.round(1 + 4 * ability + j.bias * (subj.label === "qwen" ? -1 : 1) + noise(1.1)), 1, 5), rationale: `${c.name}: ${ability > 0.7 ? "handled in one place, with a test that fails before the fix" : ability > 0.45 ? "mostly right, one path still special-cased" : "patches the reported input only"}.` }));
          const tw = bm.rubric.reduce((a, c) => a + c.weight, 0);
          const score = (100 * criteria.reduce((a, c, i) => a + ((c.score - 1) / 4) * bm.rubric[i].weight, 0)) / tw;
          return { label: j.label, harness: j.harness, model: j.model, status: "done", error: null, score, criteria, summary: `Overall: ${score > 70 ? "a sound fix" : score > 45 ? "a partial fix" : "a symptom patch"} — ${bm.title.toLowerCase()}.`, sandbox: "docker", duration_ms: 60_000, cost_usd: 0.02 };
        }) : [];
        const js = judges.map((j) => j.score!).filter((x) => x !== null);
        const judge_score = js.length ? js.reduce((a, b) => a + b, 0) / js.length : null;
        const judge_spread = js.length > 1 ? Math.max(...js) - Math.min(...js) : null;
        const score = checks_score !== null && judge_score !== null ? 0.5 * checks_score + 0.5 * judge_score : null;
        const cost = finished ? Math.round(COST[subj.label] * (0.6 + rnd() * 0.8) * (bm.level === "hard" ? 1.6 : 1) * 1000) / 1000 : null;
        const criteria: Record<string, number> = {};
        for (const c of bm.rubric) if (judges.length) criteria[c.id] = judges.reduce((a, j) => a + j.criteria.find((x) => x.id === c.id)!.score, 0) / judges.length;
        const rec: RunRecord = {
          key, benchmark: bm.id, subject: subj.label, repeat: r, test: benchmarks.indexOf(bm), status,
          error: status === "failed" ? "subject exited with code 1: model endpoint returned 503" : status === "timeout" ? `subject timed out after ${bm.timeout_sec}s` : null,
          attempts: 1, retried: [], started_at: status === "queued" ? null : new Date(startAt).toISOString(), finished_at: finished ? new Date(startAt + duration).toISOString() : null,
          duration_ms: finished ? duration : null, cost_usd: cost, input_tokens: finished ? Math.round(80_000 + rnd() * 400_000) : null, output_tokens: finished ? Math.round(4000 + rnd() * 20_000) : null,
          sandbox: "none", image: "bench-sandbox:base", judge_sandbox: "docker", work_dir: `~/.local/share/bench-work/${key.replaceAll("/", "-")}`, base_commit: "3613dab", subject_info: subj,
          steps: bm.steps.map((st, i) => ({ step: i + 1, role: st.role, label: i === 0 || st.role === bm.steps[0].role ? subj.label : "qwen", harness: subj.harness, model: subj.model, agent: subj.agent, exit_code: status === "failed" ? 1 : 0, timed_out: status === "timeout", duration_ms: duration / bm.steps.length, cost_usd: cost, input_tokens: null, output_tokens: null, dir: bm.steps.length > 1 ? `steps/${i + 1}-${st.role}-${subj.label}` : "." })),
          outputs: bm.outputs, checks, checks_score, judges, judge_score, judge_spread, score,
        };
        runs.push({ key, benchmark: bm.id, subject: subj.label, repeat: r, status, error: rec.error, score, checks_score, judge_score, judge_spread, duration_ms: rec.duration_ms, cost_usd: cost, criteria });
        if (status === "queued") continue;
        records.push(rec);
        const rd = path.join(dir, "runs", key);
        write(path.join(rd, "run.json"), JSON.stringify(rec, null, 2));
        write(path.join(rd, "prompt.md"), bm.steps[0].text);
        write(path.join(rd, "transcript.md"), status === "running" ? transcript(bm, subj, true).split("\n").slice(0, 9).join("\n") + "\n" : transcript(bm, subj, (score ?? 0) > 60));
        if (!finished) continue;
        write(path.join(rd, "final.md"), "Done.\n");
        write(path.join(rd, "diff.patch"), DIFF);
        write(path.join(rd, "diff.stat"), " src/main.py       | 10 ++++++----\n tests/test_main.py |  8 ++++++++\n 2 files changed, 14 insertions(+), 4 deletions(-)\n");
        for (const c of checks) write(path.join(rd, "checks", `${c.id}.log`), `$ ${bm.checks.find((x) => x.id === c.id)!.run}\n${c.passed ? "Ran 12 tests in 0.041s\n\nOK" : "FAIL: test_comma_in_quotes (test_hidden.TestQuoted)\nAssertionError: ['a', ' b', 'c'] != ['a, b', 'c']\n\nRan 12 tests in 0.038s\n\nFAILED (failures=1)"}\n`);
        for (const j of judges) write(path.join(rd, "judges", `${j.label}.json`), JSON.stringify(j, null, 2));
        if (bm.steps.length > 1) bm.steps.forEach((st, i) => write(path.join(rd, "steps", `${i + 1}-${st.role}-${subj.label}`, "transcript.md"), `# ${bm.id} · ${st.role}\n\nStep ${i + 1}.\n`));
      }
    }
  }
  const labels = SUBJECTS.map((s) => s.label);
  const counts: Partial<Record<RunStatus, number>> = {};
  for (const r of runs) counts[r.status] = (counts[r.status] ?? 0) + 1;
  const summary: Summary & { pid: number | null } = {
    experiment: spec.exp, timestamp: spec.stamp, dir, status: spec.status, started_at: started.toISOString(),
    finished_at: spec.status === "running" || spec.partial !== undefined ? null : new Date(clock + 600_000).toISOString(), parallel: 4, counts,
    subjects: labels.map((label) => ({ label, ...meanOf(runs.filter((r) => r.subject === label)) })),
    benchmarks: benchmarks.map((b) => ({ id: b.id, title: b.title, ...meanOf(runs.filter((r) => r.benchmark === b.id)) })),
    cells: benchmarks.flatMap((b) => labels.map((subject) => ({ benchmark: b.id, subject, ...meanOf(runs.filter((r) => r.benchmark === b.id && r.subject === subject)) }))),
    rubrics: Object.fromEntries(benchmarks.map((b) => [b.id, b.rubric.map(({ id, name, weight }) => ({ id, name, weight }))])),
    runs, pid: spec.pid ?? null,
  };
  write(path.join(dir, "summary.json"), JSON.stringify(summary, null, 2));
  const tests = benchmarks.map((b) => ({ benchmark: b.id, enabled: true, repeats: 2, subjects: SUBJECTS, roles: b.steps.length > 1 ? { reviewer: [SUBJECTS[0]] } : {}, judges: JUDGES.map(({ bias: _b, ...j }) => ({ ...j, agent: null, thinking: null, args: [], command: null, env: {} })), sandbox: "none", image: "bench-sandbox:base", judge_sandbox: "docker", timeout_multiplier: 1, timeout_sec: b.timeout_sec, retries: 0, scoring: { checks: 0.5, judge: 0.5 } }));
  write(path.join(dir, "experiment.yaml"), `# The experiment as it ran, defaults resolved.\n${Bun.YAML.stringify({ name: spec.exp, description: "Qwen, Grok, Fable, and Sonnet across every area.", source: path.join(out, "experiments", `${spec.exp}.yaml`), parallel: 4, tests }, null, 2)}\n`);
}

// Fixed stamps for the finished runs, so screenshot paths stay stable; the live run starts 40 minutes ago.
buildRun({ exp: "quad-eval", stamp: "20261124-091502", run: 0, status: "done" });
buildRun({ exp: "quad-eval", stamp: "20261201-091502", run: 1, status: "done" });
buildRun({ exp: "quad-eval", stamp: "20261208-142233", run: 2, status: "done" });
buildRun({ exp: "quad-eval", stamp: "20261210-063000", run: 2, status: "running", pid: 999_999, partial: 30 });
// The server counts a pid as live only when its argv is a `bench run`; `; true` keeps bash from exec'ing sleep.
const sleeper = Bun.spawn(["bash", "-c", "sleep 7200; true", "bench", "run", "experiments/quad-eval.yaml"], { stdout: "ignore", stderr: "ignore" });
sleeper.unref();
buildRun({ exp: "quad-eval", stamp: timestamp(new Date(Date.now() - 40 * 60_000)), run: 2, status: "running", pid: sleeper.pid, partial: 34 });

write(path.join(out, "experiments", "quad-eval.yaml"), `name: quad-eval
description: Qwen, Grok, Fable, and Sonnet across every area.
parallel: 4
repeats: 2

defaults:
  subjects:
    - { label: qwen, harness: omp, model: devdesk-gpu/qwen4-35b-a3b, agent: free-developer, thinking: high }
    - { label: grok, harness: omp, model: kiro/grok-4.7, agent: grok, thinking: high }
    - { label: fable, harness: omp, model: bedrock-dual/global.anthropic.claude-fable-5 }
    - { label: sonnet, harness: claude, model: sonet, thinking: high }
  judges:
    - { label: fable-j, harness: omp, model: bedrock-dual/global.anthropic.claude-fable-5 }
    - { label: grok-j, harness: omp, model: kiro/grok-4.7 }
  sandbox: none
  timeout_multiplier: 1.0
  retries: 1
  scoring: { checks: 0.5, judge: 0.5 }

tests:
${benchmarks.map((b) => `  - benchmark: ${b.id}${b.id === "coding/hard/order-pricing-refactor" ? "\n    sandbox: docker\n    timeout_multiplier: 2" : ""}${b.id === "docs/easy/python-docstrings" ? "\n    enabled: false" : ""}${b.steps.length > 1 ? "\n    roles:\n      reviewer:\n        - { label: qwen }" : ""}`).join("\n")}
  - benchmark: docs/easy/python-docstring
`);
console.log(`fixtures in ${out}; live sleeper pid ${sleeper.pid}`);
